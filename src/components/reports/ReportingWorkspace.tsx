import { useCallback, useEffect, useState } from 'react';
import { BarChart3, CreditCard, PackageSearch, RefreshCw } from 'lucide-react';
import { Badge, Button, EmptyState, ErrorState, Input, LoadingState } from '../ui';
import { reportsClient, type ExportFormat, type ExportReport, type InventoryValuationReport, type PaymentReconciliationReport, type ProfitLossReport, type ReportDateRange, type InventoryMovementReport, type SlowMovingInventoryReport, type InventoryTurnoverReport } from '../../lib/reportsClient';
import { salesClient, type CreditAgingRow, type CreditSummaryReport, type OutstandingCreditRow } from '../../lib/salesClient';
import { isRunningInsideTauri, type ClientError } from '../../lib/tauriClient';

const isoDate = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const initialRange = (): ReportDateRange => {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - 29);
  return { startDate: isoDate(start), endDate: isoDate(end) };
};

const money = (amount: number, currency = 'PKR') =>
  new Intl.NumberFormat('en-PK', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount / 100);

const label = (value: string) => value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());

interface ReportData {
  profit: ProfitLossReport;
  payments: PaymentReconciliationReport;
  inventory: InventoryValuationReport;
  creditSummary: CreditSummaryReport | null;
  outstanding: OutstandingCreditRow[];
  aging: CreditAgingRow[];
  movement: InventoryMovementReport;
  slowMoving: SlowMovingInventoryReport;
  turnover: InventoryTurnoverReport;
}

function Metric({ name, value, tone = 'default' }: { name: string; value: string; tone?: 'default' | 'success' | 'danger' }) {
  return (
    <div className="rounded-lg border border-pos-border bg-pos-ink p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-pos-muted">{name}</p>
      <p className={`mt-2 text-xl font-semibold ${tone === 'success' ? 'text-pos-success' : tone === 'danger' ? 'text-pos-danger' : 'text-pos-text'}`}>
        {value}
      </p>
    </div>
  );
}

export function ReportingWorkspace() {
  const desktopEnabled = isRunningInsideTauri();
  const [draftRange, setDraftRange] = useState(initialRange);
  const [range, setRange] = useState(initialRange);
  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [validation, setValidation] = useState<string | null>(null);
  const [exportReport, setExportReport] = useState<ExportReport>('profit_loss');
  const [exportBusy, setExportBusy] = useState<ExportFormat | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [profit, payments, inventory, creditSummary, outstanding, aging, movement, slowMoving, turnover] = await Promise.all([
        reportsClient.getProfitLoss(range),
        reportsClient.getPaymentReconciliation(range),
        reportsClient.getInventoryValuation(),
        salesClient.getCustomerCreditSummaryReport(),
        salesClient.getOutstandingCreditReport(),
        salesClient.getCreditAgingReport(),
        reportsClient.getInventoryMovementReconciliation({ range, limit: 25, offset: 0 }),
        reportsClient.getSlowMovingInventory({ range, limit: 25, offset: 0 }),
        reportsClient.getInventoryTurnover({ range, limit: 25, offset: 0 }),
      ]);
      setData({ profit, payments, inventory, creditSummary, outstanding, aging, movement, slowMoving, turnover });
    } catch (reason) {
      const clientError = reason as ClientError;
      setError(clientError.message || 'Reports could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    void load();
  }, [load]);

  const applyRange = () => {
    if (!draftRange.startDate || !draftRange.endDate || draftRange.startDate > draftRange.endDate) {
      setValidation('Choose a valid start date on or before the end date.');
      return;
    }
    setValidation(null);
    setRange(draftRange);
  };

  const runExport = async (format: ExportFormat) => {
    if (!desktopEnabled || exportBusy) return;
    setExportBusy(format);
    setExportMessage(null);
    try {
      const result = await reportsClient.exportReport({
        report: exportReport,
        format,
        range: ['profit_loss', 'payment_reconciliation', 'inventory_movement_reconciliation', 'slow_moving_inventory', 'inventory_turnover', 'purchases', 'repairs', 'expenses', 'stock_movements'].includes(exportReport) ? range : undefined,
      });
      if (result.status === 'saved') setExportMessage(`Exported ${result.fileName ?? 'report file'}.`);
    } catch (reason) {
      const clientError = reason as ClientError;
      setExportMessage(clientError.message || 'The report could not be exported.');
    } finally {
      setExportBusy(null);
    }
  };

  if (loading && !data) return <LoadingState label="Loading authoritative reports" />;
  if (error && !data) return <ErrorState title="Reports unavailable" message={error} onRetry={() => void load()} />;

  const profit = data?.profit;
  const hasFinancialActivity = Boolean(profit && (profit.grossSalesMinor !== 0 || profit.expenseTotalMinor !== 0));
  const hasPaymentActivity = Boolean(data?.payments.rows.some((row) => row.totalIncomingMinor !== 0 || row.totalOutgoingMinor !== 0));

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex flex-wrap gap-2">
              <Badge tone={desktopEnabled ? 'success' : 'warning'}>{desktopEnabled ? 'Authoritative SQLite reports' : 'Read-only browser preview'}</Badge>
              <Badge>UTC stored-date boundaries</Badge>
            </div>
            <h2 className="mt-2 text-xl font-semibold text-pos-text">Financial reporting</h2>
            <p className="mt-1 text-sm text-pos-muted">Inclusive date range, limited to 366 days by the backend.</p>
          </div>
          <div className="grid gap-3 md:grid-cols-2 md:items-end xl:grid-cols-[160px_160px_auto_auto]">
            <Input label="Start date" type="date" value={draftRange.startDate} onChange={(event) => setDraftRange((current) => ({ ...current, startDate: event.target.value }))} />
            <Input label="End date" type="date" value={draftRange.endDate} onChange={(event) => setDraftRange((current) => ({ ...current, endDate: event.target.value }))} />
            <Button variant="primary" onClick={applyRange} disabled={loading}>Apply range</Button>
              <Button icon={<RefreshCw size={17} aria-hidden="true" />} onClick={() => void load()} disabled={loading}>Refresh</Button>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-pos-border pt-4">
            <label className="flex min-w-56 flex-col gap-2 text-sm text-pos-muted">
              <span>Export report</span>
              <select aria-label="Export report" value={exportReport} onChange={(event) => setExportReport(event.target.value as ExportReport)} disabled={!desktopEnabled || Boolean(exportBusy)} className="min-h-10 rounded-lg border border-pos-border bg-pos-ink px-3 text-pos-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus disabled:opacity-55">
                <option value="profit_loss">Profit and loss</option>
                <option value="payment_reconciliation">Payment reconciliation</option>
                <option value="inventory_valuation">Inventory valuation</option>
                <option value="customer_credit_summary">Customer-credit summary</option>
                <option value="customer_credit_outstanding">Customer-credit outstanding</option>
                <option value="customer_credit_aging">Customer-credit aging</option>
                <option value="inventory_movement_reconciliation">Inventory movement reconciliation</option>
                <option value="slow_moving_inventory">Slow-moving inventory</option>
                <option value="inventory_turnover">Inventory turnover and velocity</option>
                <option value="purchases">Purchases</option>
                <option value="repairs">Repairs</option>
                <option value="expenses">Expenses</option>
                <option value="stock_movements">Stock movements</option>
              </select>
            </label>
            <Button aria-label="Export selected report as CSV" onClick={() => void runExport('csv')} disabled={!desktopEnabled || Boolean(exportBusy)}>CSV</Button>
            <Button aria-label="Export selected report as PDF" onClick={() => void runExport('pdf')} disabled={!desktopEnabled || Boolean(exportBusy)}>PDF</Button>
            {!desktopEnabled && <span className="pb-2 text-xs text-pos-muted">Exports are available in the desktop app.</span>}
            {exportBusy && <span role="status" className="pb-2 text-xs text-pos-muted">Preparing {exportBusy.toUpperCase()} export…</span>}
            {exportMessage && <span role="status" className="basis-full text-sm text-pos-success">{exportMessage}</span>}
          </div>
        {validation && <p role="alert" className="mt-3 text-sm text-pos-danger">{validation}</p>}
        {error && <p role="alert" className="mt-3 rounded-lg border border-pos-danger/35 bg-pos-danger/5 p-3 text-sm text-pos-danger">{error}</p>}
        {loading && <p role="status" className="mt-3 text-sm text-pos-muted">Refreshing report data…</p>}
      </section>

      {!hasFinancialActivity ? (
        <EmptyState icon={<BarChart3 size={22} />} title="No financial activity in this range" description="Completed sales, finalized repairs, returns, and expenses will appear here. Browser preview never fabricates report values." />
      ) : profit ? (
        <section aria-labelledby="profit-heading" className="rounded-lg border border-pos-border bg-pos-surface p-4">
          <h3 id="profit-heading" className="font-semibold text-pos-text">Profit and loss</h3>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
            <Metric name="Gross sales" value={money(profit.grossSalesMinor, profit.currencyCode)} />
            <Metric name="Returns" value={money(profit.returnDeductionsMinor, profit.currencyCode)} tone="danger" />
            <Metric name="Net sales" value={money(profit.netSalesMinor, profit.currencyCode)} />
            <Metric name="COGS" value={money(profit.cogsMinor, profit.currencyCode)} />
            <Metric name="Gross profit" value={money(profit.grossProfitMinor, profit.currencyCode)} />
            <Metric name="Expenses" value={money(profit.expenseTotalMinor, profit.currencyCode)} tone="danger" />
            <Metric name="Net profit" value={money(profit.netProfitMinor, profit.currencyCode)} tone={profit.netProfitMinor >= 0 ? 'success' : 'danger'} />
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-pos-border bg-pos-ink p-4 text-sm">
              <h4 className="font-semibold text-pos-text">Revenue and cost sources</h4>
              {([
                ['Retail sales', profit.saleRevenueMinor],
                ['Finalized repairs', profit.repairRevenueMinor],
                ['Retail COGS', profit.saleCogsMinor],
                ['Repair COGS', profit.repairCogsMinor],
                ['Returned COGS reversal', -profit.returnedCogsMinor],
              ] satisfies [string, number][]).map(([name, amount]) => <div key={name} className="mt-2 flex justify-between gap-3 text-pos-muted"><span>{name}</span><span>{money(amount, profit.currencyCode)}</span></div>)}
            </div>
            <div className="rounded-lg border border-pos-border bg-pos-ink p-4 text-sm">
              <h4 className="font-semibold text-pos-text">Expenses by category</h4>
              {profit.expenseCategories.length === 0 ? <p className="mt-2 text-pos-muted">No expenses in this range.</p> : profit.expenseCategories.map((category) => <div key={category.categoryId} className="mt-2 flex justify-between gap-3 text-pos-muted"><span>{category.categoryName}</span><span>{money(category.amountMinor, profit.currencyCode)}</span></div>)}
            </div>
          </div>
        </section>
      ) : null}

      <section aria-labelledby="payments-heading" className="rounded-lg border border-pos-border bg-pos-surface p-4">
        <h3 id="payments-heading" className="font-semibold text-pos-text">Payment reconciliation</h3>
        <p className="mt-1 text-sm text-pos-muted">Collections are cash activity, not revenue. Incoming and outgoing amounts remain separate.</p>
        {!hasPaymentActivity ? <EmptyState className="mt-4 min-h-48" icon={<CreditCard size={22} />} title="No payment activity" description="Tender and refund rows will appear for the selected range." /> : (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-[900px] w-full text-left text-sm">
              <thead className="text-xs uppercase text-pos-muted"><tr><th className="px-3 py-2">Method</th><th className="px-3 py-2 text-right">Sales</th><th className="px-3 py-2 text-right">Repairs</th><th className="px-3 py-2 text-right">Credit collections</th><th className="px-3 py-2 text-right">Credit issued</th><th className="px-3 py-2 text-right">Incoming</th><th className="px-3 py-2 text-right">Outgoing</th><th className="px-3 py-2 text-right">Net</th></tr></thead>
              <tbody className="divide-y divide-pos-border">{data.payments.rows.map((row) => <tr key={row.method}><th className="px-3 py-3 font-medium text-pos-text">{label(row.method)}</th><td className="px-3 py-3 text-right text-pos-muted">{money(row.saleIncomingMinor, data.payments.currencyCode)}</td><td className="px-3 py-3 text-right text-pos-muted">{money(row.repairIncomingMinor, data.payments.currencyCode)}</td><td className="px-3 py-3 text-right text-pos-muted">{money(row.creditCollectionIncomingMinor, data.payments.currencyCode)}</td><td className="px-3 py-3 text-right text-pos-muted">{money(row.creditIssuedMinor, data.payments.currencyCode)}</td><td className="px-3 py-3 text-right text-pos-success">{money(row.totalIncomingMinor, data.payments.currencyCode)}</td><td className="px-3 py-3 text-right text-pos-danger">{money(row.totalOutgoingMinor, data.payments.currencyCode)}</td><td className="px-3 py-3 text-right font-semibold text-pos-text">{money(row.netMinor, data.payments.currencyCode)}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="inventory-heading" className="rounded-lg border border-pos-border bg-pos-surface p-4">
        <h3 id="inventory-heading" className="flex items-center gap-2 font-semibold text-pos-text"><PackageSearch size={18} aria-hidden="true" /> Current inventory valuation</h3>
        {data?.inventory && <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Metric name="Value at weighted cost" value={money(data.inventory.inventoryValueMinor, data.inventory.currencyCode)} /><Metric name="Positive tracked units" value={String(data.inventory.positiveQuantityUnits)} /><Metric name="Zero-stock items" value={String(data.inventory.zeroQuantityItemCount)} /><Metric name="Negative-stock warnings" value={String(data.inventory.negativeQuantityItemCount)} tone={data.inventory.negativeQuantityItemCount ? 'danger' : 'default'} /></div>}
      </section>

      <section aria-labelledby="inventory-movement-heading" className="rounded-lg border border-pos-border bg-pos-surface p-4">
        <h3 id="inventory-movement-heading" className="font-semibold text-pos-text">Inventory movement reconciliation</h3>
        <p className="mt-1 text-sm text-pos-muted">Opening + stock in − stock out = closing. Nonzero differences are surfaced as data-quality warnings.</p>
        {!data?.movement.rows.length ? <EmptyState className="mt-4 min-h-32" title="No eligible inventory movements" description="Active tracked non-service items will appear here." /> : <div className="mt-4 overflow-x-auto"><table className="min-w-[900px] w-full text-left text-sm"><thead className="text-xs uppercase text-pos-muted"><tr><th className="px-3 py-2">Item</th><th className="px-3 py-2 text-right">Opening</th><th className="px-3 py-2 text-right">Received</th><th className="px-3 py-2 text-right">Sold</th><th className="px-3 py-2 text-right">Repair use</th><th className="px-3 py-2 text-right">Closing</th><th className="px-3 py-2 text-right">Difference</th></tr></thead><tbody className="divide-y divide-pos-border">{data.movement.rows.map((row) => <tr key={row.itemId}><th className="px-3 py-3 font-medium text-pos-text">{row.itemName}<span className="block text-xs font-normal text-pos-muted">{row.sku}</span></th><td className="px-3 py-3 text-right">{row.openingQuantity}</td><td className="px-3 py-3 text-right">{row.purchaseReceipts}</td><td className="px-3 py-3 text-right">{row.saleQuantity}</td><td className="px-3 py-3 text-right">{row.repairConsumption}</td><td className="px-3 py-3 text-right">{row.closingQuantity}</td><td className={`px-3 py-3 text-right ${row.reconciliationDifference === 0 ? 'text-pos-success' : 'text-pos-danger'}`}>{row.reconciliationDifference}</td></tr>)}</tbody></table></div>}
      </section>
      <section aria-labelledby="slow-moving-heading" className="rounded-lg border border-pos-border bg-pos-surface p-4">
        <h3 id="slow-moving-heading" className="font-semibold text-pos-text">Slow-moving inventory</h3>
        <p className="mt-1 text-sm text-pos-muted">Operational demand age and current valuation; this is not FIFO physical age.</p>
        {!data?.slowMoving.rows.length ? <EmptyState className="mt-4 min-h-32" title="No slow-moving inventory rows" description="The selected range returned no eligible items." /> : <div className="mt-4 overflow-x-auto"><table className="min-w-[820px] w-full text-left text-sm"><thead className="text-xs uppercase text-pos-muted"><tr><th className="px-3 py-2">Item</th><th className="px-3 py-2">Class</th><th className="px-3 py-2 text-right">On hand</th><th className="px-3 py-2 text-right">Value</th><th className="px-3 py-2 text-right">Days since demand</th><th className="px-3 py-2 text-right">Net consumed</th></tr></thead><tbody className="divide-y divide-pos-border">{data.slowMoving.rows.map((row) => <tr key={row.itemId}><th className="px-3 py-3 font-medium text-pos-text">{row.itemName}<span className="block text-xs font-normal text-pos-muted">{row.sku}</span></th><td className="px-3 py-3 text-pos-muted">{row.movementClassification}</td><td className="px-3 py-3 text-right">{row.currentQuantity}</td><td className="px-3 py-3 text-right">{money(row.currentValueMinor)}</td><td className="px-3 py-3 text-right">{row.daysSinceLastDemand ?? '—'}</td><td className="px-3 py-3 text-right">{row.netUnitsConsumed}</td></tr>)}</tbody></table></div>}
      </section>
      <section aria-labelledby="turnover-heading" className="rounded-lg border border-pos-border bg-pos-surface p-4">
        <h3 id="turnover-heading" className="font-semibold text-pos-text">Turnover and velocity</h3>
        <p className="mt-1 text-sm text-pos-muted">Sell-through uses integer basis points. Standard turnover is omitted because historical average inventory value is unavailable.</p>
        {!data?.turnover.rows.length ? <EmptyState className="mt-4 min-h-32" title="No turnover rows" description="The selected range returned no eligible items." /> : <div className="mt-4 overflow-x-auto"><table className="min-w-[760px] w-full text-left text-sm"><thead className="text-xs uppercase text-pos-muted"><tr><th className="px-3 py-2">Item</th><th className="px-3 py-2 text-right">Opening</th><th className="px-3 py-2 text-right">Received</th><th className="px-3 py-2 text-right">Net consumed</th><th className="px-3 py-2 text-right">Closing</th><th className="px-3 py-2 text-right">Sell-through</th></tr></thead><tbody className="divide-y divide-pos-border">{data.turnover.rows.map((row) => <tr key={row.itemId}><th className="px-3 py-3 font-medium text-pos-text">{row.itemName}<span className="block text-xs font-normal text-pos-muted">{row.sku}</span></th><td className="px-3 py-3 text-right">{row.openingQuantity}</td><td className="px-3 py-3 text-right">{row.unitsReceived}</td><td className="px-3 py-3 text-right">{row.netUnitsConsumed}</td><td className="px-3 py-3 text-right">{row.closingQuantity}</td><td className="px-3 py-3 text-right">{(row.sellThroughBasisPoints / 100).toFixed(2)}%</td></tr>)}</tbody></table></div>}
      </section>

      <section aria-labelledby="credit-heading" className="rounded-lg border border-pos-border bg-pos-surface p-4">
        <h3 id="credit-heading" className="font-semibold text-pos-text">Customer credit</h3>
        <p className="mt-1 text-sm text-pos-muted">Current append-only ledger balances and FIFO aging; not limited by the financial date filter.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Metric name="Outstanding" value={money(data?.creditSummary?.totalOutstandingMinor ?? 0)} />
          <Metric name="Customers with balance" value={String(data?.creditSummary?.customersWithBalance ?? 0)} />
          <Metric name="Average balance" value={money(data?.creditSummary?.averageOutstandingMinor ?? 0)} />
          <Metric name="Largest balance" value={money(data?.creditSummary?.largestOutstandingMinor ?? 0)} />
        </div>
        {!data?.outstanding.length ? <p className="mt-4 text-sm text-pos-muted">No outstanding customer balances.</p> : <div className="mt-4 overflow-x-auto"><table className="min-w-[720px] w-full text-left text-sm"><thead className="text-xs uppercase text-pos-muted"><tr><th className="px-3 py-2">Customer</th><th className="px-3 py-2 text-right">Outstanding</th><th className="px-3 py-2 text-right">0–30</th><th className="px-3 py-2 text-right">31–60</th><th className="px-3 py-2 text-right">61–90</th><th className="px-3 py-2 text-right">91+</th></tr></thead><tbody className="divide-y divide-pos-border">{data.outstanding.map((row) => { const aging = data.aging.find((entry) => entry.customerId === row.customerId); return <tr key={row.customerId}><th className="px-3 py-3 font-medium text-pos-text">{row.customerName}<span className="block text-xs font-normal text-pos-muted">{row.phone ?? 'No phone'}</span></th><td className="px-3 py-3 text-right text-pos-text">{money(row.outstandingBalanceMinor)}</td><td className="px-3 py-3 text-right text-pos-muted">{money(aging?.days30Minor ?? 0)}</td><td className="px-3 py-3 text-right text-pos-muted">{money(aging?.days60Minor ?? 0)}</td><td className="px-3 py-3 text-right text-pos-muted">{money(aging?.days90Minor ?? 0)}</td><td className="px-3 py-3 text-right text-pos-muted">{money(aging?.days90PlusMinor ?? 0)}</td></tr>; })}</tbody></table></div>}
      </section>
    </div>
  );
}
