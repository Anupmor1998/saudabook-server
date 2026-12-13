require("dotenv").config();

const prisma = require("../src/config/prisma");
const { syncPendingPaymentAmounts } = require("../src/utils/payments");
const {
  roundCurrency,
  computeLiveProgressCommissionAmount,
  computeLiveProgressManufacturerCommissionAmount,
} = require("../src/utils/commission");
const { ORDER_ACTIVITY_ACTIONS, recordOrderActivity } = require("../src/utils/orderActivity");

function round2(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function parseArgs(argv) {
  const args = {
    email: "",
    customer: "",
    fy: null,
    orderNo: null,
    limit: 50,
    apply: false,
    includePaid: false,
    includeManufacturer: false,
    json: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];

    if (token === "--email") {
      args.email = String(argv[index + 1] || "").trim().toLowerCase();
      index += 1;
      continue;
    }
    if (token === "--customer") {
      args.customer = String(argv[index + 1] || "").trim().toLowerCase();
      index += 1;
      continue;
    }
    if (token === "--fy") {
      const fy = Number(argv[index + 1]);
      args.fy = Number.isInteger(fy) ? fy : null;
      index += 1;
      continue;
    }
    if (token === "--order-no") {
      const orderNo = Number(argv[index + 1]);
      args.orderNo = Number.isInteger(orderNo) ? orderNo : null;
      index += 1;
      continue;
    }
    if (token === "--limit") {
      const limit = Number(argv[index + 1]);
      args.limit = Number.isInteger(limit) && limit > 0 ? limit : args.limit;
      index += 1;
      continue;
    }
    if (token === "--apply") {
      args.apply = true;
      continue;
    }
    if (token === "--include-paid") {
      args.includePaid = true;
      continue;
    }
    if (token === "--include-manufacturer") {
      args.includeManufacturer = true;
      continue;
    }
    if (token === "--json") {
      args.json = true;
    }
  }

  return args;
}

function buildUserWhere(args) {
  if (!args.email) {
    return {};
  }
  return { email: args.email };
}

function buildOrderWhere(args, userId) {
  const where = {
    userId,
    status: { not: "CANCELLED" },
  };

  if (args.fy !== null) {
    where.fyStartYear = args.fy;
  }
  if (args.orderNo !== null) {
    where.orderNo = args.orderNo;
  }

  return where;
}

function hasCustomerPayments(order) {
  return (
    (order.pendingPayment?.paymentAllocations || []).length > 0 ||
    (order.paymentOrderAllocations || []).length > 0
  );
}

function buildPreviewRow(order, expectedCommission, expectedMfrCommission) {
  const storedCommission = roundCurrency(order.commissionAmount);
  const storedMfrCommission = roundCurrency(order.manufacturerCommissionAmount);
  const processedMeter = Number(order.processedMeter || 0);
  const processedQuantity = Number(order.processedQuantity || 0);

  return {
    userEmail: order.user.email,
    fyStartYear: order.fyStartYear,
    orderNo: order.orderNo,
    orderId: order.id,
    status: order.status,
    customer: order.customer?.firmName || order.customer?.name || "-",
    manufacturer: order.manufacturer?.firmName || order.manufacturer?.name || "-",
    processedMeter,
    processedQuantity,
    meter: order.meter === null || order.meter === undefined ? null : Number(order.meter),
    storedCommission,
    expectedCommission,
    diff: round2(storedCommission - expectedCommission),
    storedManufacturerCommission: storedMfrCommission,
    expectedManufacturerCommission: expectedMfrCommission,
    manufacturerDiff: round2(storedMfrCommission - expectedMfrCommission),
    hasPayments: hasCustomerPayments(order),
    pendingPaymentId: order.pendingPayment?.id || null,
    pendingPaymentSerialNo: order.pendingPayment?.serialNo || null,
    pendingPaymentAmountDue:
      order.pendingPayment?.amountDue === null || order.pendingPayment?.amountDue === undefined
        ? null
        : Number(order.pendingPayment.amountDue),
  };
}

async function repairOrder(tx, order, { includeManufacturer = false, includePaid = false } = {}) {
  const paid = hasCustomerPayments(order);
  const expectedCommission = computeLiveProgressCommissionAmount(order);
  const storedCommission = roundCurrency(order.commissionAmount);
  const shouldUpdateCustomer = (!paid || includePaid) && storedCommission !== expectedCommission;

  const expectedMfrCommission = includeManufacturer
    ? computeLiveProgressManufacturerCommissionAmount({
        ...order,
        lotMeters: Number(order.lotMeters || 0) > 0 ? order.lotMeters : 1450,
      })
    : roundCurrency(order.manufacturerCommissionAmount);
  const storedMfrCommission = roundCurrency(order.manufacturerCommissionAmount);
  const shouldUpdateManufacturer =
    includeManufacturer && storedMfrCommission !== expectedMfrCommission;

  if (!shouldUpdateCustomer && !shouldUpdateManufacturer) {
    return {
      storedCommission,
      expectedCommission,
      updated: false,
    };
  }

  const updateData = {};
  if (shouldUpdateCustomer) {
    updateData.commissionAmount = expectedCommission;
  }
  if (shouldUpdateManufacturer) {
    updateData.manufacturerCommissionAmount = expectedMfrCommission;
  }

  await tx.order.update({
    where: { id: order.id },
    data: updateData,
  });

  if (shouldUpdateCustomer && order.pendingPayment?.id) {
    await tx.pendingPayment.update({
      where: { id: order.pendingPayment.id },
      data: { amountDue: expectedCommission },
    });
    await syncPendingPaymentAmounts(tx, order.pendingPayment.id);
  }

  await recordOrderActivity(tx, {
    userId: order.userId,
    orderId: order.id,
    action: ORDER_ACTIVITY_ACTIONS.UPDATED,
    beforeData: {
      id: order.id,
      orderNo: order.orderNo,
      commissionAmount: storedCommission,
      manufacturerCommissionAmount: storedMfrCommission,
    },
    afterData: {
      id: order.id,
      orderNo: order.orderNo,
      commissionAmount: shouldUpdateCustomer ? expectedCommission : storedCommission,
      manufacturerCommissionAmount: shouldUpdateManufacturer
        ? expectedMfrCommission
        : storedMfrCommission,
    },
    metadata: {
      changedFields: [
        ...(shouldUpdateCustomer ? ["commissionAmount"] : []),
        ...(shouldUpdateManufacturer ? ["manufacturerCommissionAmount"] : []),
      ],
      source: "LIVE_COMMISSION_REPAIR_SCRIPT",
    },
  });

  return {
    storedCommission,
    expectedCommission,
    updated: true,
  };
}

async function run() {
  const args = parseArgs(process.argv.slice(2));
  const users = await prisma.user.findMany({
    where: buildUserWhere(args),
    select: { id: true, email: true },
    orderBy: { email: "asc" },
  });

  if (!users.length) {
    console.log("No matching users found.");
    return;
  }

  const mismatches = [];
  let totalScanned = 0;
  let skippedPaid = 0;

  for (const user of users) {
    const orders = await prisma.order.findMany({
      where: buildOrderWhere(args, user.id),
      include: {
        user: { select: { email: true } },
        customer: {
          select: {
            firmName: true,
            name: true,
            commissionBase: true,
            commissionPercent: true,
            commissionLotRate: true,
          },
        },
        manufacturer: {
          select: {
            firmName: true,
            name: true,
            commissionBase: true,
            commissionPercent: true,
            commissionLotRate: true,
          },
        },
        pendingPayment: {
          select: {
            id: true,
            serialNo: true,
            amountDue: true,
            paymentAllocations: { select: { id: true }, take: 1 },
          },
        },
        paymentOrderAllocations: {
          select: { id: true },
          take: 1,
        },
      },
      orderBy: [{ fyStartYear: "desc" }, { orderNo: "desc" }],
    });

    for (const order of orders) {
      if (args.customer) {
        const custLabel = `${order.customer?.firmName || ""} ${order.customer?.name || ""}`.toLowerCase();
        if (!custLabel.includes(args.customer)) {
          continue;
        }
      }

      totalScanned += 1;
      const paid = hasCustomerPayments(order);
      const expectedCommission = computeLiveProgressCommissionAmount(order);
      const storedCommission = roundCurrency(order.commissionAmount);
      const customerMismatch = storedCommission !== expectedCommission;

      const expectedMfrCommission = args.includeManufacturer
        ? computeLiveProgressManufacturerCommissionAmount({
            ...order,
            lotMeters: Number(order.lotMeters || 0) > 0 ? order.lotMeters : 1450,
          })
        : roundCurrency(order.manufacturerCommissionAmount);
      const mfrMismatch =
        args.includeManufacturer &&
        roundCurrency(order.manufacturerCommissionAmount) !== expectedMfrCommission;

      if (customerMismatch && paid && !args.includePaid && !mfrMismatch) {
        skippedPaid += 1;
        continue;
      }

      if (customerMismatch || mfrMismatch) {
        mismatches.push(buildPreviewRow(order, expectedCommission, expectedMfrCommission));
      }
    }
  }

  let repairedCount = 0;
  if (args.apply && mismatches.length) {
    for (const item of mismatches) {
      const latestOrder = await prisma.order.findUnique({
        where: { id: item.orderId },
        include: {
          user: { select: { email: true } },
          customer: {
            select: {
              firmName: true,
              name: true,
              commissionBase: true,
              commissionPercent: true,
              commissionLotRate: true,
            },
          },
          manufacturer: {
            select: {
              firmName: true,
              name: true,
              commissionBase: true,
              commissionPercent: true,
              commissionLotRate: true,
            },
          },
          pendingPayment: {
            select: {
              id: true,
              paymentAllocations: { select: { id: true }, take: 1 },
            },
          },
          paymentOrderAllocations: {
            select: { id: true },
            take: 1,
          },
        },
      });

      if (!latestOrder) {
        continue;
      }

      const res = await prisma.$transaction(async (tx) => {
        return repairOrder(tx, latestOrder, {
          includeManufacturer: args.includeManufacturer,
          includePaid: args.includePaid,
        });
      });
      if (res?.updated) {
        repairedCount += 1;
      }
    }
  }

  const result = {
    mode: args.apply ? "apply" : "dry-run",
    filters: {
      email: args.email || null,
      customer: args.customer || null,
      fyStartYear: args.fy,
      orderNo: args.orderNo,
      includePaid: args.includePaid,
      includeManufacturer: args.includeManufacturer,
    },
    scanned: {
      users: users.length,
      orders: totalScanned,
    },
    summary: {
      commissionMismatches: mismatches.length,
      skippedPaidOrders: skippedPaid,
      repairedOrders: args.apply ? repairedCount : 0,
    },
    commissionMismatches: mismatches.slice(0, args.limit),
    notes: [
      "Uses the shared live commission helper (src/utils/commission.js) matching orderController.js.",
      "Skips orders with existing payments/allocations by default (pass --include-paid to override).",
      "On apply, updates order.commissionAmount, linked pendingPayment.amountDue, and logs OrderActivity.",
    ],
  };

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log(`Live commission repair (${result.mode})`);
  console.log("==================================");
  console.log(`Users scanned: ${result.scanned.users}`);
  console.log(`Orders scanned: ${result.scanned.orders}`);
  console.log(`Commission mismatches: ${result.summary.commissionMismatches}`);
  console.log(`Skipped (already have payments): ${result.summary.skippedPaidOrders}`);
  if (args.apply) {
    console.log(`Orders repaired: ${result.summary.repairedOrders}`);
  }
  console.log("");

  if (mismatches.length) {
    console.log("Sample mismatches");
    console.log("-----------------");
    for (const item of mismatches.slice(0, args.limit)) {
      console.log(
        [
          item.userEmail,
          `FY ${item.fyStartYear}`,
          `Order ${item.orderNo}`,
          item.customer,
          `processedMeter=${item.processedMeter}`,
          `stored=${item.storedCommission}`,
          `expected=${item.expectedCommission}`,
          `diff=${item.diff}`,
          ...(args.includeManufacturer
            ? [`mfrStored=${item.storedManufacturerCommission}`, `mfrExpected=${item.expectedManufacturerCommission}`]
            : []),
        ].join(" | ")
      );
    }
    console.log("");
  } else {
    console.log("No commission mismatches found for the selected scope.");
    console.log("");
  }

  console.log("Notes");
  console.log("-----");
  for (const note of result.notes) {
    console.log(`- ${note}`);
  }
}

if (require.main === module) {
  run()
    .catch((error) => {
      console.error("Live commission repair failed.");
      console.error(error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect().catch(() => {});
    });
}

module.exports = { run };
