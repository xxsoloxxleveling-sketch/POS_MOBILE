export const SALES_COMMANDS = Object.freeze({
  searchPosItems: 'search_pos_items',
  lookupBarcode: 'lookup_barcode',
  searchSaleCustomers: 'search_sale_customers',
  createCustomer: 'create_customer',
  listHeldSales: 'list_held_sales',
  createHeldSale: 'create_held_sale',
  updateHeldSale: 'update_held_sale',
  cancelHeldSale: 'cancel_held_sale',
  quoteSale: 'quote_sale',
  checkoutSale: 'checkout_sale',
  listSales: 'list_sales',
  getSale: 'get_sale',
  getSaleReceipt: 'get_sale_receipt',
  recordSaleReturn: 'record_sale_return',
  recordCustomerCreditPayment: 'record_customer_credit_payment',
  getCustomerCreditStatement: 'get_customer_credit_statement',
  getCustomerCreditSummary: 'get_customer_credit_summary',
  getCustomerCreditPaymentReceipt: 'get_customer_credit_payment_receipt',
  getOutstandingCreditReport: 'get_outstanding_credit_report',
  getCreditAgingReport: 'get_credit_aging_report',
  getCustomerCreditSummaryReport: 'get_customer_credit_summary_report',
});

const emptyPage = (limit = 50, offset = 0) => ({ items: [], total: 0, limit, offset });

const browserWriteError = () => ({
  code: 'browser_preview_disabled',
  message: 'Persistent sales actions are disabled in browser preview.',
});

const browserQuoteUnavailable = (request = {}) => ({
  lines: (request.lines ?? []).map((line) => ({
    itemId: line.itemId,
    quantity: line.quantity,
    unitPriceMinor: 0,
    lineDiscountMinor: line.lineDiscountMinor ?? 0,
    saleDiscountAllocatedMinor: 0,
    lineSubtotalMinor: 0,
    lineTaxableMinor: 0,
    lineTaxMinor: 0,
    lineTotalMinor: 0,
  })),
  subtotalMinor: 0,
  lineDiscountTotalMinor: 0,
  saleDiscountMinor: request.saleDiscountMinor ?? 0,
  taxableAmountMinor: 0,
  taxEnabled: false,
  taxRateBasisPoints: 0,
  taxTotalMinor: 0,
  grandTotalMinor: 0,
  previewUnavailable: true,
});

const invokeOrPreview = async ({ invoke, runningInsideTauri, toClientError }, command, args, fallback, write = false) => {
  if (!runningInsideTauri) {
    if (write) {
      throw toClientError(browserWriteError());
    }
    return fallback;
  }
  try {
    return await invoke(command, args);
  } catch (error) {
    throw toClientError(error);
  }
};

export const createSalesClient = (deps) => ({
  searchItems: (params = {}) =>
    invokeOrPreview(
      deps,
      SALES_COMMANDS.searchPosItems,
      { params },
      emptyPage(params.limit, params.offset),
    ),
  lookupBarcode: (barcode) =>
    invokeOrPreview(deps, SALES_COMMANDS.lookupBarcode, { barcode }, null),
  searchCustomers: (params = {}) =>
    invokeOrPreview(
      deps,
      SALES_COMMANDS.searchSaleCustomers,
      { params },
      emptyPage(params.limit, params.offset),
    ),
  createCustomer: (request) =>
    invokeOrPreview(deps, SALES_COMMANDS.createCustomer, { request }, null, true),
  listHeld: () => invokeOrPreview(deps, SALES_COMMANDS.listHeldSales, undefined, []),
  createHeld: (request) =>
    invokeOrPreview(deps, SALES_COMMANDS.createHeldSale, { request }, null, true),
  updateHeld: (id, request) =>
    invokeOrPreview(deps, SALES_COMMANDS.updateHeldSale, { id, request }, null, true),
  cancelHeld: (id) =>
    invokeOrPreview(deps, SALES_COMMANDS.cancelHeldSale, { id }, null, true),
  quote: (request) =>
    invokeOrPreview(deps, SALES_COMMANDS.quoteSale, { request }, browserQuoteUnavailable(request)),
  checkout: (request) =>
    invokeOrPreview(deps, SALES_COMMANDS.checkoutSale, { request }, null, true),
  listSales: (params = {}) =>
    invokeOrPreview(deps, SALES_COMMANDS.listSales, { params }, emptyPage(params.limit, params.offset)),
  getSale: (id) => invokeOrPreview(deps, SALES_COMMANDS.getSale, { id }, null),
  getReceipt: (id) => invokeOrPreview(deps, SALES_COMMANDS.getSaleReceipt, { id }, null),
  recordReturn: (request) =>
    invokeOrPreview(deps, SALES_COMMANDS.recordSaleReturn, { request }, null, true),
  recordCustomerCreditPayment: (request) =>
    invokeOrPreview(deps, SALES_COMMANDS.recordCustomerCreditPayment, { request }, null, true),
  getCustomerCreditStatement: (customerId, page, limit) =>
    invokeOrPreview(deps, SALES_COMMANDS.getCustomerCreditStatement, { customerId, page, limit }, null),
  getCustomerCreditSummary: (customerId) =>
    invokeOrPreview(deps, SALES_COMMANDS.getCustomerCreditSummary, { customerId }, null),
  getCustomerCreditPaymentReceipt: (paymentId) =>
    invokeOrPreview(deps, SALES_COMMANDS.getCustomerCreditPaymentReceipt, { paymentId }, null),
  getOutstandingCreditReport: () =>
    invokeOrPreview(deps, SALES_COMMANDS.getOutstandingCreditReport, undefined, []),
  getCreditAgingReport: () =>
    invokeOrPreview(deps, SALES_COMMANDS.getCreditAgingReport, undefined, []),
  getCustomerCreditSummaryReport: () =>
    invokeOrPreview(deps, SALES_COMMANDS.getCustomerCreditSummaryReport, undefined, null),
});
