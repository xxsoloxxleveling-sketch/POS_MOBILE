import assert from 'node:assert/strict';
import test from 'node:test';
import { createSalesClient, SALES_COMMANDS } from '../lib/salesClientCore.mjs';

test('sales command names stay aligned with the backend', () => {
  assert.deepEqual(SALES_COMMANDS, {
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
});

test('desktop client sends expected argument shapes', async () => {
  const calls = [];
  const client = createSalesClient({
    runningInsideTauri: true,
    toClientError: (error) => error,
    invoke: async (command, args) => {
      calls.push([command, args]);
      return command === SALES_COMMANDS.listHeldSales ? [] : { items: [], total: 0, limit: 10, offset: 0 };
    },
  });

  await client.searchItems({ search: 'lcd', limit: 10, offset: 0 });
  await client.lookupBarcode('123');
  await client.searchCustomers({ search: 'ali', limit: 10, offset: 0 });
  await client.createCustomer({ name: 'Ali', phone: '03001234567', email: null, address: null, notes: null });
  await client.listSales({ status: 'completed', limit: 10, offset: 0 });
  await client.listHeld();
  await client.quote({ saleDiscountMinor: 0, lines: [{ itemId: 1, quantity: 1, lineDiscountMinor: 0 }] });

  assert.deepEqual(calls, [
    [SALES_COMMANDS.searchPosItems, { params: { search: 'lcd', limit: 10, offset: 0 } }],
    [SALES_COMMANDS.lookupBarcode, { barcode: '123' }],
    [SALES_COMMANDS.searchSaleCustomers, { params: { search: 'ali', limit: 10, offset: 0 } }],
    [SALES_COMMANDS.createCustomer, { request: { name: 'Ali', phone: '03001234567', email: null, address: null, notes: null } }],
    [SALES_COMMANDS.listSales, { params: { status: 'completed', limit: 10, offset: 0 } }],
    [SALES_COMMANDS.listHeldSales, undefined],
    [SALES_COMMANDS.quoteSale, { request: { saleDiscountMinor: 0, lines: [{ itemId: 1, quantity: 1, lineDiscountMinor: 0 }] } }],
  ]);
});

test('browser preview performs no invoke and rejects persistent writes', async () => {
  const calls = [];
  const client = createSalesClient({
    runningInsideTauri: false,
    toClientError: (error) => error,
    invoke: async (command, args) => {
      calls.push([command, args]);
      throw new Error('must not invoke');
    },
  });

  assert.deepEqual(await client.searchItems({ search: 'lcd' }), { items: [], total: 0, limit: 50, offset: 0 });
  assert.equal(await client.lookupBarcode('123'), null);
  assert.equal((await client.quote({ saleDiscountMinor: 0, lines: [] })).previewUnavailable, true);
  await assert.rejects(
    () => client.checkout({ lines: [], payments: [] }),
    (error) => error.code === 'browser_preview_disabled',
  );
  await assert.rejects(
    () => client.createCustomer({ name: 'Ali' }),
    (error) => error.code === 'browser_preview_disabled',
  );
  await assert.rejects(
    () => client.recordReturn({ saleId: 1, lines: [], refunds: [] }),
    (error) => error.code === 'browser_preview_disabled',
  );
  assert.deepEqual(calls, []);
});
