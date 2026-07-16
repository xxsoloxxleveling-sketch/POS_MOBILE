import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { AlertTriangle, CreditCard, PackageSearch, RefreshCw, ReceiptText, Wrench } from 'lucide-react';
import { Badge, Button, ErrorState, Input, LoadingState } from '../components/ui';
import { reportsClient, type DashboardSummary, type ReportDateRange } from '../lib/reportsClient';
import { isRunningInsideTauri, type ClientError } from '../lib/tauriClient';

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

const presetRange = (preset: string): ReportDateRange => {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - (preset === 'today' ? 0 : preset === '7' ? 6 : 29));
  return { startDate: isoDate(start), endDate: isoDate(end) };
};

const money = (amount: number, currency = 'PKR') =>
  new Intl.NumberFormat('en-PK', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount / 100);

const navigate = (path: string) => {
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
};

function Metric({ name, value, tone = 'default', hint }: { name: string; value: string; tone?: 'default' | 'success' | 'danger' | 'warning'; hint?: string }) {
  const color = tone === 'success' ? 'text-pos-success' : tone === 'danger' ? 'text-pos-danger' : tone === 'warning' ? 'text-pos-warning' : 'text-pos-text';
  return (
    <div className="rounded-lg border border-pos-border bg-pos-ink p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-pos-muted">{name}</p>
      <p className={`mt-2 text-xl font-semibold ${color}`}>{value}</p>
      {hint && <p className="mt-1 text-xs text-pos-muted">{hint}</p>}
    </div>
  );
}

function QuickLink({ path, icon, title, description }: { path: string; icon: ReactNode; title: string; description: string }) {
  return (
    <a href={path} onClick={(event) => { event.preventDefault(); navigate(path); }} className="rounded-lg border border-pos-border bg-pos-surface p-4 transition-colors hover:border-pos-border-strong hover:bg-pos-panel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus">
      <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-lg bg-pos-panel text-pos-accent">{icon}</div>
      <h3 className="font-semibold text-pos-text">{title}</h3>
      <p className="mt-1 text-sm leading-5 text-pos-muted">{description}</p>
    </a>
  );
}

export function Dashboard() {
  const desktopEnabled = isRunningInsideTauri();
  const [draftRange, setDraftRange] = useState(initialRange);
  const [range, setRange] = useState(initialRange);
  const [preset, setPreset] = useState('30');
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(desktopEnabled);
  const [error, setError] = useState<string | null>(null);
  const [validation, setValidation] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!desktopEnabled) return;
    setLoading(true);
    setError(null);
    try {
      const summary = await reportsClient.getDashboardSummary(range);
      if (summary) setData(summary);
    } catch (reason) {
      const clientError = reason as ClientError;
      setError(clientError.message || 'Dashboard data could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [desktopEnabled, range]);

  useEffect(() => { void load(); }, [load]);

  const applyRange = () => {
    if (!draftRange.startDate || !draftRange.endDate || draftRange.startDate > draftRange.endDate) {
      setValidation('Choose a valid start date on or before the end date.');
      return;
    }
    setValidation(null);
    setPreset('custom');
    setRange(draftRange);
  };

  const applyPreset = (value: string) => {
    setPreset(value);
    const next = presetRange(value);
    setDraftRange(next);
    setValidation(null);
    setRange(next);
  };

  if (!desktopEnabled) {
    return (
      <div className="flex min-w-0 flex-col gap-5">
        <section className="rounded-lg border border-pos-border bg-pos-surface p-5">
          <Badge tone="warning">Read-only browser preview</Badge>
          <h2 className="mt-3 text-2xl font-semibold text-pos-text">Operational overview</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-pos-muted">Native dashboard metrics are unavailable in the browser preview. Open the desktop app to view persisted sales, profit, credit, payment, and inventory data.</p>
        </section>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <QuickLink path="/pos" icon={<ReceiptText size={19} aria-hidden="true" />} title="Point of Sale" description="Start a real counter sale." />
          <QuickLink path="/inventory" icon={<PackageSearch size={19} aria-hidden="true" />} title="Inventory" description="Search persisted stock." />
          <QuickLink path="/repairs" icon={<Wrench size={19} aria-hidden="true" />} title="Repairs" description="Open the repair pipeline." />
          <QuickLink path="/reports" icon={<CreditCard size={19} aria-hidden="true" />} title="Reports" description="Review authoritative reports." />
        </div>
      </div>
    );
  }

  if (loading && !data) return <LoadingState label="Loading authoritative dashboard" />;
  if (error && !data) return <ErrorState title="Dashboard unavailable" message={error} onRetry={() => void load()} />;

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4">
      <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex flex-wrap gap-2"><Badge tone="success">Authoritative SQLite metrics</Badge><Badge>UTC stored-date boundaries</Badge></div>
            <h2 className="mt-2 text-2xl font-semibold text-pos-text">Operational overview</h2>
            <p className="mt-1 text-sm text-pos-muted">Period metrics use the selected inclusive report dates. Inventory value and outstanding credit are current-state values.</p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex min-w-40 flex-col gap-2 text-sm text-pos-muted"><span>Period</span><select aria-label="Dashboard period" value={preset} onChange={(event) => applyPreset(event.target.value)} className="min-h-10 rounded-lg border border-pos-border bg-pos-ink px-3 text-pos-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus"><option value="today">Current report day</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="custom">Custom range</option></select></label>
            <Button icon={<RefreshCw size={17} aria-hidden="true" />} onClick={() => void load()} disabled={loading} aria-busy={loading}>{loading ? 'Refreshing…' : 'Refresh'}</Button>
          </div>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[160px_160px_auto]">
          <Input label="Start date" type="date" value={draftRange.startDate} onChange={(event) => setDraftRange((current) => ({ ...current, startDate: event.target.value }))} />
          <Input label="End date" type="date" value={draftRange.endDate} onChange={(event) => setDraftRange((current) => ({ ...current, endDate: event.target.value }))} />
          <Button className="self-end" variant="secondary" onClick={applyRange} disabled={loading}>Apply custom range</Button>
        </div>
        {validation && <p role="alert" className="mt-3 text-sm text-pos-danger">{validation}</p>}
        {error && <p role="alert" className="mt-3 rounded-lg border border-pos-danger/35 bg-pos-danger/5 p-3 text-sm text-pos-danger">{error}</p>}
        {loading && <p role="status" className="mt-3 text-sm text-pos-muted">Refreshing dashboard data…</p>}
      </section>

      {data && <>
        <section aria-labelledby="financial-heading" className="rounded-lg border border-pos-border bg-pos-surface p-4"><h3 id="financial-heading" className="font-semibold text-pos-text">Financial summary · selected period</h3><div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Metric name="Net sales" value={money(data.netSalesMinor, data.currencyCode)} /><Metric name="Gross profit" value={money(data.grossProfitMinor, data.currencyCode)} tone="success" /><Metric name="Expenses" value={money(data.expenseTotalMinor, data.currencyCode)} tone="danger" /><Metric name="Net profit" value={money(data.netProfitMinor, data.currencyCode)} tone={data.netProfitMinor >= 0 ? 'success' : 'danger'} /></div></section>
        <section aria-labelledby="health-heading" className="rounded-lg border border-pos-border bg-pos-surface p-4"><h3 id="health-heading" className="font-semibold text-pos-text">Current operational health</h3><div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5"><Metric name="Current inventory value" value={money(data.inventoryValueMinor, data.currencyCode)} hint="Weighted-average cost" /><Metric name="Low-stock items" value={String(data.lowStockCount)} tone={data.lowStockCount ? 'warning' : 'default'} /><Metric name="Out-of-stock items" value={String(data.outOfStockCount)} tone={data.outOfStockCount ? 'danger' : 'default'} /><Metric name="Outstanding credit now" value={money(data.credit.totalOutstandingMinor, data.currencyCode)} tone={data.credit.totalOutstandingMinor ? 'warning' : 'default'} /><Metric name="91+ day credit" value={money(data.highRiskAgingMinor, data.currencyCode)} tone={data.highRiskAgingMinor ? 'danger' : 'default'} hint={`${data.credit.customersWithBalance} customers with balance`} /></div><p className="mt-3 text-xs text-pos-muted">Slow/no-demand inventory in selected period: {data.slowOrNoDemandCount}. Current values do not represent historical end-date valuation.</p></section>
        <section aria-labelledby="payments-heading" className="rounded-lg border border-pos-border bg-pos-surface p-4"><h3 id="payments-heading" className="font-semibold text-pos-text">Payment activity · selected period</h3><p className="mt-1 text-sm text-pos-muted">Collections are cash activity, not revenue. Credit issued and credit collected remain distinct in the authoritative reconciliation.</p>{data.payments.length === 0 ? <p className="mt-4 text-sm text-pos-muted">No payment activity in this period.</p> : <div className="mt-3 overflow-x-auto"><table className="min-w-[620px] w-full text-left text-sm"><thead className="text-xs uppercase text-pos-muted"><tr><th className="px-3 py-2">Method</th><th className="px-3 py-2 text-right">Incoming</th><th className="px-3 py-2 text-right">Outgoing</th><th className="px-3 py-2 text-right">Net activity</th></tr></thead><tbody className="divide-y divide-pos-border">{data.payments.map((row) => <tr key={row.method}><th className="px-3 py-3 font-medium text-pos-text">{row.method.replaceAll('_', ' ')}</th><td className="px-3 py-3 text-right text-pos-success">{money(row.totalIncomingMinor, data.currencyCode)}</td><td className="px-3 py-3 text-right text-pos-danger">{money(row.totalOutgoingMinor, data.currencyCode)}</td><td className="px-3 py-3 text-right font-semibold text-pos-text">{money(row.netMinor, data.currencyCode)}</td></tr>)}</tbody></table></div>}</section>
        <section aria-labelledby="attention-heading" className="rounded-lg border border-pos-border bg-pos-surface p-4"><h3 id="attention-heading" className="flex items-center gap-2 font-semibold text-pos-text"><AlertTriangle size={18} aria-hidden="true" />Operational attention</h3><div className="mt-3 grid gap-4 lg:grid-cols-2"><div><div className="flex items-center justify-between"><h4 className="text-sm font-semibold text-pos-text">Highest outstanding credit</h4><a href="/udhaar" onClick={(event) => { event.preventDefault(); navigate('/udhaar'); }} className="text-xs text-pos-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus">Open credit</a></div>{data.outstandingAttention.length === 0 ? <p className="mt-2 text-sm text-pos-muted">No outstanding customer balances.</p> : <ul className="mt-2 divide-y divide-pos-border">{data.outstandingAttention.map((row) => <li key={row.customerId} className="flex justify-between gap-3 py-2 text-sm"><span className="text-pos-text">{row.customerName}<span className="block text-xs text-pos-muted">{row.phone ?? 'No phone'}</span></span><span className="font-semibold text-pos-warning">{money(row.outstandingBalanceMinor, data.currencyCode)}</span></li>)}</ul>}</div><div><div className="flex items-center justify-between"><h4 className="text-sm font-semibold text-pos-text">Slow/no-demand inventory</h4><a href="/reports" onClick={(event) => { event.preventDefault(); navigate('/reports'); }} className="text-xs text-pos-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus">Open reports</a></div>{data.slowMovingAttention.length === 0 ? <p className="mt-2 text-sm text-pos-muted">No slow or no-demand items in this period.</p> : <ul className="mt-2 divide-y divide-pos-border">{data.slowMovingAttention.map((row) => <li key={row.itemId} className="flex justify-between gap-3 py-2 text-sm"><span className="text-pos-text">{row.itemName}<span className="block text-xs text-pos-muted">{row.sku} · {row.movementClassification}</span></span><span className="text-pos-muted">{row.currentQuantity} units</span></li>)}</ul>}</div></div></section>
      </>}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"><QuickLink path="/pos" icon={<ReceiptText size={19} aria-hidden="true" />} title="Point of Sale" description="Start a counter sale." /><QuickLink path="/inventory" icon={<PackageSearch size={19} aria-hidden="true" />} title="Inventory" description="Review stock and reorder status." /><QuickLink path="/repairs" icon={<Wrench size={19} aria-hidden="true" />} title="Repairs" description="Open the repair pipeline." /><QuickLink path="/reports" icon={<CreditCard size={19} aria-hidden="true" />} title="Reports" description="Open detailed reconciled reports." /></div>
    </div>
  );
}
