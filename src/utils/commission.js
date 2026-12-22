const AppError = require("./appError");

const QUANTITY_UNITS = {
  TAKKA: "TAKKA",
  LOT: "LOT",
  METER: "METER",
};

const ORDER_STATUS = {
  PENDING: "PENDING",
  COMPLETED: "COMPLETED",
  CANCELLED: "CANCELLED",
  TRANSFERRED: "TRANSFERRED",
};

const TAKKA_PER_LOT = 12;
const GST_RATE = 0.05;
const DEFAULT_COMMISSION_PERCENT = 1;

function round2(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function roundQuarter(value) {
  const num = Number(value || 0);
  return Math.round(num * 4) / 4;
}

function roundCurrency(value) {
  return Math.round(Number(value || 0));
}

function toMeterFromQuantity({ quantity, quantityUnit, lotMeters }) {
  if (quantityUnit === QUANTITY_UNITS.METER) {
    return roundQuarter(quantity);
  }
  if (!Number.isFinite(lotMeters) || lotMeters <= 0) {
    throw new AppError("lot meter value is required for TAKKA/LOT conversion", 400);
  }
  if (quantityUnit === QUANTITY_UNITS.LOT) {
    return roundQuarter(quantity * lotMeters);
  }
  return roundQuarter(quantity * (lotMeters / TAKKA_PER_LOT));
}

function toQuantityFromMeter({ meter, quantityUnit, lotMeters }) {
  if (quantityUnit === QUANTITY_UNITS.METER) {
    return meter;
  }
  if (!Number.isFinite(lotMeters) || lotMeters <= 0) {
    throw new AppError("lot meter value is required for TAKKA/LOT conversion", 400);
  }
  if (quantityUnit === QUANTITY_UNITS.LOT) {
    return meter / lotMeters;
  }
  return meter / (lotMeters / TAKKA_PER_LOT);
}

function toLotQuantity({ quantity, quantityUnit, lotMeters }) {
  if (quantityUnit === QUANTITY_UNITS.LOT) {
    return Math.round(quantity);
  }
  if (quantityUnit === QUANTITY_UNITS.TAKKA) {
    return Math.round(quantity / TAKKA_PER_LOT);
  }
  if (!Number.isFinite(lotMeters) || lotMeters <= 0) {
    throw new AppError("lot meter value is required for METER to LOT conversion", 400);
  }
  return Math.round(quantity / lotMeters);
}

function computeCommissionAmount({
  quantityForCommission,
  rate,
  quantityUnit,
  lotMeters,
  customerCommissionConfig,
  isRr = false,
}) {
  if (!Number.isFinite(quantityForCommission) || quantityForCommission <= 0) {
    return 0;
  }

  const commissionBase = String(customerCommissionConfig?.commissionBase || "PERCENT").toUpperCase();
  const commissionPercent =
    Number(customerCommissionConfig?.commissionPercent) > 0
      ? Number(customerCommissionConfig.commissionPercent)
      : DEFAULT_COMMISSION_PERCENT;
  const commissionLotRate = Number(customerCommissionConfig?.commissionLotRate || 0);

  if (commissionBase === "LOT") {
    const lotQuantity = toLotQuantity({
      quantity: quantityForCommission,
      quantityUnit,
      lotMeters,
    });
    return roundCurrency(lotQuantity * commissionLotRate);
  }

  const meter = toMeterFromQuantity({
    quantity: quantityForCommission,
    quantityUnit,
    lotMeters,
  });
  const baseAmount = meter * rate;
  const gstAmount = isRr ? 0 : baseAmount * GST_RATE;
  return roundCurrency((baseAmount + gstAmount) * (commissionPercent / 100));
}

function computeManufacturerCommissionAmount({
  quantityForCommission,
  rate,
  quantityUnit,
  lotMeters,
  manufacturerCommissionConfig,
  isRr = false,
}) {
  if (!Number.isFinite(quantityForCommission) || quantityForCommission <= 0) {
    return 0;
  }

  const commissionBase = String(
    manufacturerCommissionConfig?.commissionBase || "LOT"
  ).toUpperCase();
  const commissionPercent = Number(
    manufacturerCommissionConfig?.commissionPercent || 0
  );
  const commissionLotRate = Number(
    manufacturerCommissionConfig?.commissionLotRate || 0
  );

  if (commissionBase === "LOT") {
    if (commissionLotRate <= 0) {
      return 0;
    }
    const lotQuantity = toLotQuantity({
      quantity: quantityForCommission,
      quantityUnit,
      lotMeters,
    });
    return roundCurrency(lotQuantity * commissionLotRate);
  }

  if (commissionPercent <= 0) {
    return 0;
  }

  const meter = toMeterFromQuantity({
    quantity: quantityForCommission,
    quantityUnit,
    lotMeters,
  });
  const baseAmount = meter * rate;
  const gstAmount = isRr ? 0 : baseAmount * GST_RATE;
  return roundCurrency((baseAmount + gstAmount) * (commissionPercent / 100));
}

function computeLotBasedProgressCommission({
  order,
  quantity,
  lotMeters,
  commissionLotRate,
}) {
  if (commissionLotRate <= 0) return 0;
  const bookedLots = toLotQuantity({
    quantity,
    quantityUnit: order?.quantityUnit,
    lotMeters,
  });
  const processedQuantity = Number(order?.processedQuantity || 0);
  const processedMeter = Number(order?.processedMeter || 0);

  let deliveredLots = 0;
  const unit = String(order?.quantityUnit || "").toUpperCase();
  if (unit === QUANTITY_UNITS.LOT) {
    deliveredLots = processedQuantity;
  } else if (unit === QUANTITY_UNITS.TAKKA) {
    deliveredLots = processedQuantity / TAKKA_PER_LOT;
  } else if (processedMeter > 0 && Number.isFinite(lotMeters) && lotMeters > 0) {
    deliveredLots = processedMeter / lotMeters;
  } else if (processedQuantity > 0 && Number.isFinite(lotMeters) && lotMeters > 0) {
    deliveredLots = processedQuantity / lotMeters;
  }

  if (deliveredLots <= 0) {
    if (order?.status === ORDER_STATUS.COMPLETED) {
      return roundCurrency(bookedLots * commissionLotRate);
    }
    return 0;
  }

  let effectiveLots = deliveredLots;
  if (deliveredLots >= bookedLots) {
    effectiveLots = Math.max(bookedLots, Math.round(deliveredLots));
  } else {
    const shortfall = bookedLots - deliveredLots;
    if (shortfall <= 1.0) {
      effectiveLots = bookedLots;
    } else {
      effectiveLots = Math.min(bookedLots, Math.round(deliveredLots));
    }
  }

  return roundCurrency(effectiveLots * commissionLotRate);
}

/**
 * Shared proportional helper for PERCENT-based live progress commissions.
 */
function scaleFullCommissionByProgress(order, fullCommissionAmount) {
  if (!Number.isFinite(fullCommissionAmount) || fullCommissionAmount <= 0) {
    return 0;
  }

  const processedMeter = Number(order?.processedMeter || 0);
  const totalMeter = Number(order?.meter || 0);
  if (
    Number.isFinite(processedMeter) &&
    Number.isFinite(totalMeter) &&
    totalMeter > 0
  ) {
    return roundCurrency((fullCommissionAmount * processedMeter) / totalMeter);
  }

  const quantity = Number(order?.quantity || 0);
  if (Number.isFinite(quantity) && quantity > 0) {
    const processedQuantity = Number(order?.processedQuantity || 0);
    return roundCurrency((fullCommissionAmount * processedQuantity) / quantity);
  }

  return roundCurrency(fullCommissionAmount);
}

function computeLiveProgressCommissionAmount(order) {
  const quantity = Number(order?.quantity || 0);
  const rate = Number(order?.rate || 0);
  const lotMeters =
    order?.lotMeters === null || order?.lotMeters === undefined
      ? null
      : Number(order.lotMeters);
  const commissionConfig = order?.customer || null;
  const commissionBase = String(commissionConfig?.commissionBase || "PERCENT").toUpperCase();
  const commissionLotRate = Number(commissionConfig?.commissionLotRate || 0);

  if (commissionBase === "LOT") {
    return computeLotBasedProgressCommission({
      order,
      quantity,
      lotMeters,
      commissionLotRate,
    });
  }

  const fullCommissionAmount = computeCommissionAmount({
    quantityForCommission: quantity,
    rate,
    quantityUnit: order?.quantityUnit,
    lotMeters,
    customerCommissionConfig: commissionConfig,
    isRr: Boolean(order?.isRr),
  });

  return scaleFullCommissionByProgress(order, fullCommissionAmount);
}

function computeLiveProgressManufacturerCommissionAmount(order) {
  const quantity = Number(order?.quantity || 0);
  const rate = Number(order?.rate || 0);
  const lotMeters =
    order?.lotMeters === null || order?.lotMeters === undefined
      ? null
      : Number(order.lotMeters);
  const commissionConfig = order?.manufacturer || null;
  const commissionBase = String(
    commissionConfig?.commissionBase || "LOT"
  ).toUpperCase();
  const commissionLotRate = Number(
    commissionConfig?.commissionLotRate || 0
  );

  if (commissionBase === "LOT") {
    return computeLotBasedProgressCommission({
      order,
      quantity,
      lotMeters,
      commissionLotRate,
    });
  }

  const fullCommissionAmount = computeManufacturerCommissionAmount({
    quantityForCommission: quantity,
    rate,
    quantityUnit: order?.quantityUnit,
    lotMeters,
    manufacturerCommissionConfig: commissionConfig,
    isRr: Boolean(order?.isRr),
  });

  return scaleFullCommissionByProgress(order, fullCommissionAmount);
}

module.exports = {
  QUANTITY_UNITS,
  ORDER_STATUS,
  TAKKA_PER_LOT,
  GST_RATE,
  DEFAULT_COMMISSION_PERCENT,
  round2,
  roundQuarter,
  roundCurrency,
  toMeterFromQuantity,
  toQuantityFromMeter,
  toLotQuantity,
  computeCommissionAmount,
  computeManufacturerCommissionAmount,
  computeLotBasedProgressCommission,
  computeLiveProgressCommissionAmount,
  computeLiveProgressManufacturerCommissionAmount,
};
