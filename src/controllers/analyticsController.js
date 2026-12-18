const prisma = require("../config/prisma");
const AppError = require("../utils/appError");
const asyncHandler = require("../utils/asyncHandler");
const {
  getFinancialYearStartYear,
  getFinancialYearLabel,
} = require("../utils/financialYear");

function isOrderCommissionEarned(order) {
  const status = String(order?.status || "").toUpperCase();
  if (status === "COMPLETED") return true;
  if (status === "TRANSFERRED") {
    const processedQuantity = Number(order?.processedQuantity || 0);
    const processedMeter = Number(order?.processedMeter || 0);
    const commissionAmount = Number(order?.commissionAmount || 0);
    return (processedQuantity > 0 || processedMeter > 0) && commissionAmount > 0;
  }
  return false;
}

function computeLotValue(order) {
  if (typeof order?._lotValue === "number") {
    return order._lotValue;
  }
  const status = String(order?.status || "").toUpperCase();
  const processedQuantity = Number(order?.processedQuantity || 0);
  const unit = String(order?.quantityUnit || "").toUpperCase();
  const lotMeters = Number(order?.lotMeters || 0);

  if (status === "TRANSFERRED" && processedQuantity > 0) {
    if (unit === "LOT") {
      return Math.round(processedQuantity);
    }
    if (unit === "TAKKA") {
      return Math.round(processedQuantity / 12);
    }
    if (unit === "METER" && lotMeters > 0) {
      return Math.round(processedQuantity / lotMeters);
    }
  }

  if (order?.lot !== null && order?.lot !== undefined && order?.lot !== "") {
    return Math.round(Number(order.lot) || 0);
  }

  const quantity = Number(order?.quantity || 0);
  if (unit === "LOT") {
    return Math.round(quantity);
  }
  if (unit === "TAKKA") {
    return Math.round(quantity / 12);
  }
  if (unit === "METER" && lotMeters > 0) {
    return Math.round(quantity / lotMeters);
  }
  return 0;
}

function getFinancialYearBounds(startYear) {
  const year = Number(startYear);
  if (!Number.isInteger(year)) {
    throw new AppError("selected financial year is invalid", 400);
  }

  return {
    start: new Date(year, 3, 1, 0, 0, 0, 0),
    end: new Date(year + 1, 2, 31, 23, 59, 59, 999),
  };
}

function formatMonthLabel(date) {
  return date.toLocaleString("en-IN", { month: "short", year: "numeric" });
}

function formatMonthKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

function getFinancialYearMonths(startYear) {
  const months = [];
  for (let i = 0; i < 12; i += 1) {
    const d = new Date(startYear, 3 + i, 1);
    const key = formatMonthKey(d);
    const label = formatMonthLabel(d);
    months.push({ key, label });
  }
  return months;
}

function buildTopParties(orders, partyKey, limit = 10) {
  const partyMap = new Map();

  orders.forEach((order) => {
    const party = order[partyKey];
    if (!party) {
      return;
    }

    const partyId = party.id;
    if (!partyMap.has(partyId)) {
      partyMap.set(partyId, {
        id: partyId,
        firmName: party.firmName || "",
        name: party.name || "",
        totalLot: 0,
        totalOrders: 0,
        totalCommission: 0,
      });
    }

    const entry = partyMap.get(partyId);
    entry.totalLot += computeLotValue(order);
    entry.totalOrders += 1;
    if (isOrderCommissionEarned(order)) {
      const comm =
        partyKey === "manufacturer"
          ? Number(order.manufacturerCommissionAmount ?? 0)
          : Number(order.commissionAmount ?? 0);
      entry.totalCommission += Math.round(comm);
    }
  });

  return [...partyMap.values()]
    .sort((a, b) => b.totalLot - a.totalLot)
    .slice(0, limit)
    .map((entry, index) => ({
      ...entry,
      rank: index + 1,
    }));
}

const IST_OFFSET_MS = 330 * 60 * 1000; // Asia/Kolkata is fixed UTC+05:30 (no DST)

function getIstDateParts(dateValue) {
  const ms = dateValue instanceof Date ? dateValue.getTime() : new Date(dateValue).getTime();
  const ist = new Date(ms + IST_OFFSET_MS);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth() + 1,
    day: ist.getUTCDate(),
  };
}

function getFyMonthIndexFromParts(parts, fyStartYear) {
  return (parts.year - fyStartYear) * 12 + (parts.month - 4);
}

function getShortFyLabel(startYear) {
  const y = Number(startYear);
  if (!Number.isInteger(y)) return "";
  return `${String(y).slice(-2)}-${String((y + 1) % 100).padStart(2, "0")}`;
}

function formatDayMonthRangeLabel(fyStartYear, cutoffOffset, cutoffDay, isFullYear) {
  if (isFullYear || (cutoffOffset >= 11 && cutoffDay >= 31)) {
    return `FY ${getFinancialYearLabel(fyStartYear)} (Apr ${fyStartYear} – Mar ${fyStartYear + 1})`;
  }
  const endMonthDate = new Date(fyStartYear, 3 + cutoffOffset, 1);
  const daysInTargetMonth = new Date(
    endMonthDate.getFullYear(),
    endMonthDate.getMonth() + 1,
    0,
  ).getDate();
  const safeDay = Math.min(cutoffDay, daysInTargetMonth);
  const endMonthName = endMonthDate.toLocaleString("en-IN", { month: "short" });
  const endYear = endMonthDate.getFullYear();
  return `1 Apr ${fyStartYear} – ${safeDay} ${endMonthName} ${endYear}`;
}

function aggregateCustomerOrders(orders) {
  const map = new Map();
  orders.forEach((order) => {
    if (!order.customer) {
      return;
    }
    const customerId = order.customerId || order.customer.id;
    if (!customerId) {
      return;
    }
    if (!map.has(customerId)) {
      map.set(customerId, {
        id: customerId,
        firmName: order.customer.firmName || "",
        name: order.customer.name || "",
        lot: 0,
        orders: 0,
      });
    }
    const entry = map.get(customerId);
    entry.lot += computeLotValue(order);
    entry.orders += 1;
  });
  return map;
}

function buildCustomerComparison(currentOrders, previousOrders, yearlyBuckets = []) {
  const currMap = aggregateCustomerOrders(currentOrders);
  const prevMap = aggregateCustomerOrders(previousOrders);
  const aggregatedYearly = yearlyBuckets.map((bucket) => ({
    fyStartYear: bucket.fyStartYear,
    fyLabel: bucket.fyLabel,
    shortLabel: bucket.shortLabel,
    map: aggregateCustomerOrders(bucket.orders || []),
  }));

  const allCustomerIds = new Set([...currMap.keys(), ...prevMap.keys()]);
  const items = [];

  let declinedCount = 0;
  let growthCount = 0;
  let newCount = 0;
  let unchangedCount = 0;

  allCustomerIds.forEach((customerId) => {
    const currEntry = currMap.get(customerId);
    const prevEntry = prevMap.get(customerId);

    const currentLot = currEntry ? currEntry.lot : 0;
    const previousLot = prevEntry ? prevEntry.lot : 0;
    const currentOrdersCount = currEntry ? currEntry.orders : 0;
    const previousOrdersCount = prevEntry ? prevEntry.orders : 0;

    if (currentLot === 0 && previousLot === 0) {
      return;
    }

    const firmName = currEntry?.firmName || prevEntry?.firmName || "";
    const name = currEntry?.name || prevEntry?.name || "";
    const lotDiff = currentLot - previousLot;

    let changeType = "unchanged";
    let changePercent = 0;

    if (previousLot <= 0 && currentLot > 0) {
      changeType = "new";
      changePercent = null;
      newCount += 1;
    } else if (currentLot > previousLot) {
      changeType = "growth";
      changePercent = Math.round(((currentLot - previousLot) / previousLot) * 100);
      growthCount += 1;
    } else if (currentLot < previousLot) {
      changeType = "decline";
      changePercent = Math.round(((previousLot - currentLot) / previousLot) * 100);
      declinedCount += 1;
    } else {
      unchangedCount += 1;
    }

    const yearlyHistory =
      aggregatedYearly.length >= 3
        ? aggregatedYearly.map((yr) => {
            const yrEntry = yr.map.get(customerId);
            return {
              fyStartYear: yr.fyStartYear,
              fyLabel: yr.fyLabel,
              shortLabel: yr.shortLabel,
              lot: yrEntry ? yrEntry.lot : 0,
              orders: yrEntry ? yrEntry.orders : 0,
            };
          })
        : [];

    items.push({
      id: customerId,
      firmName,
      name,
      previousLot,
      currentLot,
      lotDiff,
      previousOrders: previousOrdersCount,
      currentOrders: currentOrdersCount,
      changeType,
      changePercent,
      yearlyHistory,
    });
  });

  items.sort((a, b) => {
    const diffDelta = Math.abs(b.lotDiff) - Math.abs(a.lotDiff);
    if (diffDelta !== 0) return diffDelta;
    const pctDelta = (b.changePercent ?? 0) - (a.changePercent ?? 0);
    if (pctDelta !== 0) return pctDelta;
    return b.currentLot - a.currentLot;
  });

  let totalPreviousLot = 0;
  let totalPreviousOrders = 0;
  prevMap.forEach((entry) => {
    totalPreviousLot += entry.lot;
    totalPreviousOrders += entry.orders;
  });

  let totalCurrentLot = 0;
  let totalCurrentOrders = 0;
  currMap.forEach((entry) => {
    totalCurrentLot += entry.lot;
    totalCurrentOrders += entry.orders;
  });

  const totalLotDiff = totalCurrentLot - totalPreviousLot;
  let overallChangeType = "unchanged";
  let overallChangePercent = 0;

  if (totalPreviousLot <= 0 && totalCurrentLot > 0) {
    overallChangeType = "new";
    overallChangePercent = null;
  } else if (totalCurrentLot > totalPreviousLot) {
    overallChangeType = "growth";
    overallChangePercent = Math.round(
      ((totalCurrentLot - totalPreviousLot) / totalPreviousLot) * 100,
    );
  } else if (totalCurrentLot < totalPreviousLot) {
    overallChangeType = "decline";
    overallChangePercent = Math.round(
      ((totalPreviousLot - totalCurrentLot) / totalPreviousLot) * 100,
    );
  }

  return {
    items,
    summary: {
      totalPreviousLot,
      totalCurrentLot,
      totalLotDiff,
      totalPreviousOrders,
      totalCurrentOrders,
      overallChangeType,
      overallChangePercent,
      declinedCount,
      growthCount,
      newCount,
      unchangedCount,
      hasPreviousData: previousOrders.length > 0,
    },
  };
}

function buildDecliningCustomers(
  currentOrders,
  previousOrders,
  limit = null,
  prevLabel = "",
) {
  if (!previousOrders || previousOrders.length === 0) {
    return [];
  }

  const prevMap = new Map();
  previousOrders.forEach((order) => {
    const customer = order.customer;
    if (!customer) {
      return;
    }

    const customerId = customer.id;
    if (!prevMap.has(customerId)) {
      prevMap.set(customerId, {
        id: customerId,
        firmName: customer.firmName || "",
        name: customer.name || "",
        previousMonthLot: 0,
        previousMonthOrders: 0,
      });
    }

    const entry = prevMap.get(customerId);
    entry.previousMonthLot += computeLotValue(order);
    entry.previousMonthOrders += 1;
  });

  const currMap = new Map();
  currentOrders.forEach((order) => {
    const customer = order.customer;
    if (!customer) {
      return;
    }

    const customerId = customer.id;
    if (!currMap.has(customerId)) {
      currMap.set(customerId, {
        currentMonthLot: 0,
        currentMonthOrders: 0,
      });
    }

    const entry = currMap.get(customerId);
    entry.currentMonthLot += computeLotValue(order);
    entry.currentMonthOrders += 1;
  });

  const declining = [];

  prevMap.forEach((prevEntry, customerId) => {
    if (prevEntry.previousMonthLot <= 0) {
      return;
    }

    const currEntry = currMap.get(customerId) || {
      currentMonthLot: 0,
      currentMonthOrders: 0,
    };

    if (currEntry.currentMonthLot < prevEntry.previousMonthLot) {
      const dropPercent = Math.round(
        ((prevEntry.previousMonthLot - currEntry.currentMonthLot) /
          prevEntry.previousMonthLot) *
          100,
      );

      declining.push({
        id: prevEntry.id,
        firmName: prevEntry.firmName,
        name: prevEntry.name,
        previousMonthLot: prevEntry.previousMonthLot,
        currentMonthLot: currEntry.currentMonthLot,
        previousMonthOrders: prevEntry.previousMonthOrders,
        currentMonthOrders: currEntry.currentMonthOrders,
        dropPercent,
        prevLabel,
      });
    }
  });

  const sorted = declining.sort((a, b) => b.dropPercent - a.dropPercent);
  return limit ? sorted.slice(0, limit) : sorted;
}

function buildCommissionTrend(orders, fyMonths, anchorDate) {
  const bucketMap = new Map();

  fyMonths.forEach((m) => {
    bucketMap.set(m.key, {
      key: m.key,
      label: m.label,
      commission: 0,
      customerCommission: 0,
      manufacturerCommission: 0,
      orders: 0,
      lot: 0,
    });
  });

  orders.forEach((order) => {
    if (!isOrderCommissionEarned(order)) {
      return;
    }
    const orderDate = new Date(order.orderDate);
    const key = formatMonthKey(orderDate);
    const customerCommission = Math.round(Number(order.commissionAmount || 0));
    const manufacturerCommission = Math.round(Number(order.manufacturerCommissionAmount || 0));
    const commission = customerCommission + manufacturerCommission;
    const lot = computeLotValue(order);

    if (bucketMap.has(key)) {
      const bucket = bucketMap.get(key);
      bucket.commission += commission;
      bucket.customerCommission += customerCommission;
      bucket.manufacturerCommission += manufacturerCommission;
      bucket.orders += 1;
      bucket.lot += lot;
    }
  });

  // Filter up to anchorDate
  const anchorKey = formatMonthKey(anchorDate);
  const result = [];
  for (const m of fyMonths) {
    result.push(bucketMap.get(m.key));
    if (m.key === anchorKey) {
      break;
    }
  }

  return result;
}

function buildKeyMetrics(orders) {
  const totalOrders = orders.length;
  const nonCancelledOrders = orders.filter(
    (o) => String(o.status || "").toUpperCase() !== "CANCELLED",
  );
  const completedOrders = orders.filter(
    (o) => String(o.status || "").toUpperCase() === "COMPLETED",
  );

  const completionRate =
    nonCancelledOrders.length > 0
      ? Math.round(
          (completedOrders.length / nonCancelledOrders.length) * 1000,
        ) / 10
      : 0;

  const earnedOrders = orders.filter(isOrderCommissionEarned);
  const customerTotalCommission = earnedOrders.reduce(
    (sum, o) => sum + Math.round(Number(o.commissionAmount || 0)),
    0,
  );
  const manufacturerTotalCommission = earnedOrders.reduce(
    (sum, o) => sum + Math.round(Number(o.manufacturerCommissionAmount || 0)),
    0,
  );
  const totalCommission = customerTotalCommission + manufacturerTotalCommission;
  const avgOrderValue =
    totalOrders > 0 ? Math.round(totalCommission / totalOrders) : 0;

  const customerSet = new Set();
  const customerOrderCount = new Map();
  const manufacturerSet = new Set();

  orders.forEach((order) => {
    if (order.customerId) {
      customerSet.add(order.customerId);
      customerOrderCount.set(
        order.customerId,
        (customerOrderCount.get(order.customerId) || 0) + 1,
      );
    }
    if (order.manufacturerId) {
      manufacturerSet.add(order.manufacturerId);
    }
  });

  const totalCustomersServed = customerSet.size;
  const totalManufacturersUsed = manufacturerSet.size;

  let repeatCustomerCount = 0;
  customerOrderCount.forEach((count) => {
    if (count > 1) {
      repeatCustomerCount += 1;
    }
  });

  const repeatCustomerRate =
    totalCustomersServed > 0
      ? Math.round((repeatCustomerCount / totalCustomersServed) * 1000) / 10
      : 0;

  return {
    completionRate,
    avgOrderValue,
    totalCommission,
    customerTotalCommission,
    manufacturerTotalCommission,
    totalCustomersServed,
    totalManufacturersUsed,
    repeatCustomerRate,
  };
}

const getAnalytics = asyncHandler(async (req, res) => {
  const requestedFyStart = req.query?.fyStartYear
    ? Number(req.query.fyStartYear)
    : req.user.selectedFinancialYearStart ?? getFinancialYearStartYear();

  if (!Number.isInteger(requestedFyStart)) {
    throw new AppError("fyStartYear must be a valid financial year start", 400);
  }

  const fyBounds = getFinancialYearBounds(requestedFyStart);
  const now = new Date();
  const anchorDate =
    now > fyBounds.end
      ? fyBounds.end
      : now < fyBounds.start
        ? fyBounds.start
        : now;

  const orderSelect = {
    id: true,
    fyStartYear: true,
    orderDate: true,
    status: true,
    commissionAmount: true,
    manufacturerCommissionAmount: true,
    lot: true,
    quantity: true,
    processedQuantity: true,
    processedMeter: true,
    quantityUnit: true,
    lotMeters: true,
    customerId: true,
    manufacturerId: true,
  };

  const priorOrderSelect = {
    fyStartYear: true,
    orderDate: true,
    status: true,
    lot: true,
    quantity: true,
    processedQuantity: true,
    quantityUnit: true,
    lotMeters: true,
    customerId: true,
  };

  const [fyOrdersRaw, priorOrdersRaw, customersList, manufacturersList] = await Promise.all([
    prisma.order.findMany({
      where: {
        userId: req.user.userId,
        fyStartYear: requestedFyStart,
        orderDate: {
          gte: fyBounds.start,
          lte: fyBounds.end,
        },
      },
      select: orderSelect,
    }),
    prisma.order.findMany({
      where: {
        userId: req.user.userId,
        fyStartYear: {
          lt: requestedFyStart,
        },
      },
      select: priorOrderSelect,
    }),
    prisma.customer.findMany({
      where: { userId: req.user.userId },
      select: { id: true, firmName: true, name: true },
    }),
    prisma.manufacturer.findMany({
      where: { userId: req.user.userId },
      select: { id: true, firmName: true, name: true },
    }),
  ]);

  const customerMap = new Map(customersList.map((c) => [c.id, c]));
  const manufacturerMap = new Map(manufacturersList.map((m) => [m.id, m]));

  const fyOrders = fyOrdersRaw.map((order) => ({
    ...order,
    _lotValue: computeLotValue(order),
    customer: customerMap.get(order.customerId) || null,
    manufacturer: manufacturerMap.get(order.manufacturerId) || null,
  }));

  for (let i = 0; i < priorOrdersRaw.length; i += 1) {
    const order = priorOrdersRaw[i];
    order._lotValue = computeLotValue(order);
    order.customer = customerMap.get(order.customerId) || null;
  }

  const fyMonths = getFinancialYearMonths(requestedFyStart);

  // Group orders by month key
  const ordersByMonth = new Map();
  fyMonths.forEach((m) => ordersByMonth.set(m.key, []));

  fyOrders.forEach((order) => {
    const key = formatMonthKey(new Date(order.orderDate));
    if (ordersByMonth.has(key)) {
      ordersByMonth.get(key).push(order);
    }
  });

  // Filter months up to anchorDate so future months are not included
  const anchorKey = formatMonthKey(anchorDate);
  const elapsedMonths = [];
  for (const m of fyMonths) {
    elapsedMonths.push(m);
    if (m.key === anchorKey) {
      break;
    }
  }

  // Top Customers for each elapsed month and full year
  const topCustomers = {
    all: buildTopParties(fyOrders, "customer", 10),
  };
  const topManufacturers = {
    all: buildTopParties(fyOrders, "manufacturer", 10),
  };

  elapsedMonths.forEach((m) => {
    const monthOrders = ordersByMonth.get(m.key) || [];
    topCustomers[m.key] = buildTopParties(monthOrders, "customer", 10);
    topManufacturers[m.key] = buildTopParties(monthOrders, "manufacturer", 10);
  });

  // Declining Customers: only for elapsed months from index 1 vs previous month
  const decliningCustomers = {};
  for (let i = 1; i < elapsedMonths.length; i += 1) {
    const curr = elapsedMonths[i];
    const prev = elapsedMonths[i - 1];
    decliningCustomers[curr.key] = buildDecliningCustomers(
      ordersByMonth.get(curr.key) || [],
      ordersByMonth.get(prev.key) || [],
      null,
      prev.label,
    );
  }

  // Group all historical & requested FY orders by fyStartYear and IST FY month index (0=Apr .. 11=Mar)
  const previousFyStart = requestedFyStart - 1;
  const ordersByFy = new Map();
  ordersByFy.set(requestedFyStart, []);
  fyOrders.forEach((order) => {
    const parts = getIstDateParts(order.orderDate);
    const fyIdx = getFyMonthIndexFromParts(parts, requestedFyStart);
    ordersByFy.get(requestedFyStart).push({ order, parts, fyIdx });
  });

  priorOrdersRaw.forEach((order) => {
    const fy = Number(order.fyStartYear);
    if (!Number.isInteger(fy) || fy >= requestedFyStart) return;
    const parts = getIstDateParts(order.orderDate);
    const fyIdx = getFyMonthIndexFromParts(parts, fy);
    if (fyIdx < 0 || fyIdx > 11) return;
    if (!ordersByFy.has(fy)) {
      ordersByFy.set(fy, []);
    }
    ordersByFy.get(fy).push({ order, parts, fyIdx });
  });

  const historyFysSorted = [...ordersByFy.keys()].sort((a, b) => a - b);
  const nowIst = getIstDateParts(now);
  const currentFyIst = nowIst.month >= 4 ? nowIst.year : nowIst.year - 1;
  const isOngoingFy = requestedFyStart === currentFyIst;
  const isFutureFy = requestedFyStart > currentFyIst;

  let ytdCutoffOffset = 11;
  let ytdCutoffDay = 31;
  if (isFutureFy) {
    ytdCutoffOffset = -1;
    ytdCutoffDay = 0;
  } else if (isOngoingFy) {
    ytdCutoffOffset = getFyMonthIndexFromParts(nowIst, requestedFyStart);
    ytdCutoffDay = nowIst.day;
  }

  const filterYtdOrders = (fyEntries) =>
    (fyEntries || [])
      .filter(
        ({ fyIdx, parts }) =>
          fyIdx >= 0 &&
          (fyIdx < ytdCutoffOffset ||
            (fyIdx === ytdCutoffOffset && parts.day <= ytdCutoffDay)),
      )
      .map(({ order }) => order);

  const filterMonthOrders = (fyEntries, targetFyIdx) =>
    (fyEntries || [])
      .filter(({ fyIdx }) => fyIdx === targetFyIdx)
      .map(({ order }) => order);

  const currFyYtdOrders = isOngoingFy
    ? filterYtdOrders(ordersByFy.get(requestedFyStart))
    : fyOrders;
  const prevFyYtdOrders = filterYtdOrders(ordersByFy.get(previousFyStart));
  const prevFyAllOrders = (ordersByFy.get(previousFyStart) || []).map(
    ({ order }) => order,
  );

  const ytdYearlyBuckets = historyFysSorted.map((fy) => ({
    fyStartYear: fy,
    fyLabel: getFinancialYearLabel(fy),
    shortLabel: getShortFyLabel(fy),
    orders:
      fy === requestedFyStart && !isOngoingFy
        ? fyOrders
        : filterYtdOrders(ordersByFy.get(fy)),
  }));

  const fullYearlyBuckets = historyFysSorted.map((fy) => ({
    fyStartYear: fy,
    fyLabel: getFinancialYearLabel(fy),
    shortLabel: getShortFyLabel(fy),
    orders:
      fy === requestedFyStart && isOngoingFy
        ? currFyYtdOrders
        : (ordersByFy.get(fy) || []).map(({ order }) => order),
  }));

  const ytdComparison = buildCustomerComparison(
    currFyYtdOrders,
    prevFyYtdOrders,
    ytdYearlyBuckets,
  );

  const fullPastComparison = buildCustomerComparison(
    currFyYtdOrders,
    prevFyAllOrders,
    fullYearlyBuckets,
  );

  const yoyMonths = elapsedMonths.map((m, idx) => {
    const prevDate = new Date(previousFyStart, 3 + idx, 1);
    const prevMonthLabel = formatMonthLabel(prevDate);
    const currMonthOrders = ordersByMonth.get(m.key) || [];
    const prevMonthOrders = filterMonthOrders(ordersByFy.get(previousFyStart), idx);
    const monthYearlyBuckets = historyFysSorted.map((fy) => ({
      fyStartYear: fy,
      fyLabel: getFinancialYearLabel(fy),
      shortLabel: getShortFyLabel(fy),
      orders: filterMonthOrders(ordersByFy.get(fy), idx),
    }));
    const comparison = buildCustomerComparison(
      currMonthOrders,
      prevMonthOrders,
      monthYearlyBuckets,
    );
    return {
      key: m.key,
      label: `${m.label} (vs ${prevMonthLabel})`,
      currLabel: m.label,
      prevLabel: prevMonthLabel,
      ...comparison,
    };
  });

  const momMonths = [];
  for (let i = 1; i < elapsedMonths.length; i += 1) {
    const curr = elapsedMonths[i];
    const prev = elapsedMonths[i - 1];
    const comparison = buildCustomerComparison(
      ordersByMonth.get(curr.key) || [],
      ordersByMonth.get(prev.key) || [],
      [],
    );
    momMonths.push({
      key: curr.key,
      label: `${curr.label} (vs ${prev.label})`,
      currLabel: curr.label,
      prevLabel: prev.label,
      ...comparison,
    });
  }

  const customerPerformance = {
    isOngoingFy,
    requestedFyStart,
    requestedFyLabel: getFinancialYearLabel(requestedFyStart),
    previousFyStart,
    previousFyLabel: getFinancialYearLabel(previousFyStart),
    hasPreviousFyOrders: prevFyAllOrders.length > 0,
    availableHistoryFys: historyFysSorted.map((fy) => ({
      fyStartYear: fy,
      fyLabel: getFinancialYearLabel(fy),
      shortLabel: getShortFyLabel(fy),
    })),
    ytdWindow: {
      currLabel: isFutureFy
        ? `FY ${getFinancialYearLabel(requestedFyStart)}`
        : formatDayMonthRangeLabel(
            requestedFyStart,
            ytdCutoffOffset,
            ytdCutoffDay,
            !isOngoingFy,
          ),
      prevLabel: isFutureFy
        ? `FY ${getFinancialYearLabel(previousFyStart)}`
        : formatDayMonthRangeLabel(
            previousFyStart,
            ytdCutoffOffset,
            ytdCutoffDay,
            !isOngoingFy,
          ),
      ...ytdComparison,
    },
    fullYearVsPastFull: {
      currLabel: isOngoingFy
        ? formatDayMonthRangeLabel(
            requestedFyStart,
            ytdCutoffOffset,
            ytdCutoffDay,
            false,
          )
        : `FY ${getFinancialYearLabel(requestedFyStart)}`,
      prevLabel: `Full FY ${getFinancialYearLabel(previousFyStart)}`,
      ...fullPastComparison,
    },
    yoyMonths,
    momMonths,
  };

  // Determine default active month key
  const currentMonthKey = formatMonthKey(now);
  let defaultMonthKey = "all";
  if (
    ordersByMonth.has(currentMonthKey) &&
    elapsedMonths.some((m) => m.key === currentMonthKey)
  ) {
    defaultMonthKey = currentMonthKey;
  } else if (elapsedMonths.length > 0) {
    defaultMonthKey = elapsedMonths[elapsedMonths.length - 1].key;
  }

  // Default declining month key: latest elapsed month with a comparison
  const defaultDecliningMonthKey =
    elapsedMonths.length > 1 ? elapsedMonths[elapsedMonths.length - 1].key : "";

  const commissionTrend = buildCommissionTrend(fyOrders, fyMonths, anchorDate);
  const keyMetrics = buildKeyMetrics(fyOrders);

  res.json({
    financialYearStart: requestedFyStart,
    financialYearLabel: getFinancialYearLabel(requestedFyStart),
    availableMonths: [
      {
        key: "all",
        label: `Full Year (${getFinancialYearLabel(requestedFyStart)})`,
      },
      ...elapsedMonths,
    ],
    comparisonMonths: elapsedMonths.slice(1).map((m, idx) => ({
      key: m.key,
      label: `${m.label} (vs ${elapsedMonths[idx].label})`,
      currLabel: m.label,
      prevLabel: elapsedMonths[idx].label,
    })),
    defaultMonthKey,
    defaultDecliningMonthKey,
    topCustomers,
    topManufacturers,
    decliningCustomers,
    customerPerformance,
    commissionTrend,
    keyMetrics,
  });
});

module.exports = {
  getAnalytics,
};
