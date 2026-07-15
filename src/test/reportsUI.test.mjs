import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

const reportsPage = await readFile(new URL('../pages/Reports.tsx', import.meta.url), 'utf8');
const workspace = await readFile(new URL('../components/reports/ReportingWorkspace.tsx', import.meta.url), 'utf8');

test('Reports preserves sales and returns while adding financial navigation', () => {
  assert.match(reportsPage, /Financial reports/);
  assert.match(reportsPage, /Sales and returns/);
  assert.match(reportsPage, /<ReportingWorkspace \/>/);
  assert.match(reportsPage, /<SalesWorkspace \/>/);
});

test('report UI connects authoritative backend and all existing credit reports', () => {
  assert.match(workspace, /reportsClient\.getProfitLoss\(range\)/);
  assert.match(workspace, /reportsClient\.getPaymentReconciliation\(range\)/);
  assert.match(workspace, /reportsClient\.getInventoryValuation\(\)/);
  assert.match(workspace, /salesClient\.getCustomerCreditSummaryReport\(\)/);
  assert.match(workspace, /salesClient\.getOutstandingCreditReport\(\)/);
  assert.match(workspace, /salesClient\.getCreditAgingReport\(\)/);
});

test('report UI exposes date, loading, empty, error, retry, and browser-preview states', () => {
  assert.match(workspace, /label="Start date"/);
  assert.match(workspace, /label="End date"/);
  assert.match(workspace, /LoadingState/);
  assert.match(workspace, /EmptyState/);
  assert.match(workspace, /ErrorState/);
  assert.match(workspace, /onRetry/);
  assert.match(workspace, /Read-only browser preview/);
});

test('React displays backend totals and does not derive profit or payment totals', () => {
  assert.match(workspace, /profit\.netProfitMinor/);
  assert.match(workspace, /row\.totalIncomingMinor/);
  assert.match(workspace, /row\.totalOutgoingMinor/);
  assert.match(workspace, /row\.netMinor/);
  assert.doesNotMatch(workspace, /grossSalesMinor\s*-/);
  assert.doesNotMatch(workspace, /totalIncomingMinor\s*-/);
});

test('report exports use the typed backend client and are disabled in browser preview', () => {
  assert.match(workspace, /reportsClient\.exportReport/);
  assert.match(workspace, /runExport\('csv'\)/);
  assert.match(workspace, /runExport\('pdf'\)/);
  assert.match(workspace, /disabled={!desktopEnabled/);
  assert.match(workspace, /Boolean\(exportBusy\)/);
  assert.match(workspace, /Export selected report as CSV/);
  assert.match(workspace, /Export selected report as PDF/);
});
