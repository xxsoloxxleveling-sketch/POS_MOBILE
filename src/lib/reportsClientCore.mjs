export const REPORT_COMMANDS = Object.freeze({
  getProfitLossReport: 'get_profit_loss_report',
  getPaymentReconciliationReport: 'get_payment_reconciliation_report',
  getInventoryValuationReport: 'get_inventory_valuation_report',
  exportReport: 'export_report',
});

const emptyProfitLoss = (range) => ({
  range,
  currencyCode: 'PKR',
  saleRevenueMinor: 0,
  repairRevenueMinor: 0,
  grossSalesMinor: 0,
  returnDeductionsMinor: 0,
  netSalesMinor: 0,
  saleCogsMinor: 0,
  repairCogsMinor: 0,
  returnedCogsMinor: 0,
  cogsMinor: 0,
  grossProfitMinor: 0,
  expenseTotalMinor: 0,
  netProfitMinor: 0,
  expenseCategories: [],
});

const emptyPayments = (range) => ({ range, currencyCode: 'PKR', rows: [] });
const emptyInventory = () => ({
  currencyCode: 'PKR',
  includedItemCount: 0,
  positiveQuantityUnits: 0,
  inventoryValueMinor: 0,
  zeroQuantityItemCount: 0,
  negativeQuantityItemCount: 0,
  negativeQuantityUnits: 0,
  excludedInactiveItemCount: 0,
});

const invokeOrPreview = async (deps, command, args, fallback) => {
  if (!deps.runningInsideTauri) return fallback;
  try {
    return await deps.invoke(command, args);
  } catch (error) {
    throw deps.toClientError(error);
  }
};

export const createReportsClient = (deps) => ({
  getProfitLoss: (range) =>
    invokeOrPreview(deps, REPORT_COMMANDS.getProfitLossReport, { range }, emptyProfitLoss(range)),
  getPaymentReconciliation: (range) =>
    invokeOrPreview(deps, REPORT_COMMANDS.getPaymentReconciliationReport, { range }, emptyPayments(range)),
  getInventoryValuation: () =>
    invokeOrPreview(deps, REPORT_COMMANDS.getInventoryValuationReport, undefined, emptyInventory()),
  exportReport: (request) =>
    invokeOrPreview(deps, REPORT_COMMANDS.exportReport, { request }, { status: 'cancelled', fileName: null }),
});
