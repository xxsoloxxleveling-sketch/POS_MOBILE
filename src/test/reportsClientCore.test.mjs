import assert from 'node:assert/strict';
import test from 'node:test';
import { createReportsClient, REPORT_COMMANDS } from '../lib/reportsClientCore.mjs';

test('report command names stay aligned with the backend', () => {
  assert.deepEqual(REPORT_COMMANDS, {
    getProfitLossReport: 'get_profit_loss_report',
    getDashboardSummary: 'get_dashboard_summary',
    getPaymentReconciliationReport: 'get_payment_reconciliation_report',
    getInventoryValuationReport: 'get_inventory_valuation_report',
    getInventoryMovementReconciliationReport: 'get_inventory_movement_reconciliation_report',
    getSlowMovingInventoryReport: 'get_slow_moving_inventory_report',
    getInventoryTurnoverReport: 'get_inventory_turnover_report',
    exportReport: 'export_report',
  });
});

test('desktop report client sends typed argument shapes', async () => {
  const calls = [];
  const client = createReportsClient({
    runningInsideTauri: true,
    toClientError: (error) => error,
    invoke: async (command, args) => {
      calls.push([command, args]);
      return {};
    },
  });
  const range = { startDate: '2026-07-01', endDate: '2026-07-31' };
  await client.getProfitLoss(range);
  await client.getDashboardSummary(range);
  await client.getPaymentReconciliation(range);
  await client.getInventoryValuation();
  await client.getInventoryMovementReconciliation({ range, limit: 25, offset: 0 });
  await client.getSlowMovingInventory({ range, limit: 25, offset: 0 });
  await client.getInventoryTurnover({ range, limit: 25, offset: 0 });
  await client.exportReport({ report: 'profit_loss', format: 'csv', range });
  assert.deepEqual(calls, [
    [REPORT_COMMANDS.getProfitLossReport, { range }],
    [REPORT_COMMANDS.getDashboardSummary, { range }],
    [REPORT_COMMANDS.getPaymentReconciliationReport, { range }],
    [REPORT_COMMANDS.getInventoryValuationReport, undefined],
    [REPORT_COMMANDS.getInventoryMovementReconciliationReport, { request: { range, limit: 25, offset: 0 } }],
    [REPORT_COMMANDS.getSlowMovingInventoryReport, { request: { range, limit: 25, offset: 0 } }],
    [REPORT_COMMANDS.getInventoryTurnoverReport, { request: { range, limit: 25, offset: 0 } }],
    [REPORT_COMMANDS.exportReport, { request: { report: 'profit_loss', format: 'csv', range } }],
  ]);
});

test('browser preview returns empty read-only reports without invoking', async () => {
  const calls = [];
  const client = createReportsClient({
    runningInsideTauri: false,
    toClientError: (error) => error,
    invoke: async (...args) => calls.push(args),
  });
  const range = { startDate: '2026-07-01', endDate: '2026-07-31' };
  assert.equal((await client.getProfitLoss(range)).grossSalesMinor, 0);
  assert.deepEqual((await client.getPaymentReconciliation(range)).rows, []);
  assert.equal((await client.getInventoryValuation()).inventoryValueMinor, 0);
  assert.equal(await client.getDashboardSummary(range), null);
  assert.deepEqual(calls, []);
});

test('browser export is a safe no-op cancellation', async () => {
  const calls = [];
  const client = createReportsClient({ runningInsideTauri: false, invoke: async (...args) => calls.push(args), toClientError: (error) => error });
  assert.deepEqual(await client.exportReport({ report: 'payment_reconciliation', format: 'pdf', range: { startDate: '2026-07-01', endDate: '2026-07-31' } }), { status: 'cancelled', fileName: null });
  assert.deepEqual(calls, []);
});

test('backend report failures are mapped through the safe client boundary', async () => {
  const client = createReportsClient({
    runningInsideTauri: true,
    invoke: async () => { throw new Error('raw SQL detail'); },
    toClientError: () => ({ code: 'internal_error', message: 'The application could not complete the request.' }),
  });
  await assert.rejects(
    () => client.getProfitLoss({ startDate: '2026-07-01', endDate: '2026-07-31' }),
    (error) => error.code === 'internal_error' && !error.message.includes('SQL'),
  );
});
