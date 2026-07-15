import { useEffect, useState } from 'react';
import { FileText, ReceiptText, RotateCcw, Undo2 } from 'lucide-react';
import { Badge, Button, EmptyState, Input, SearchInput } from '../components/ui';
import { isRunningInsideTauri, type ClientError } from '../lib/tauriClient';
import { salesClient, type SaleDetail } from '../lib/salesClient';
import { ReportingWorkspace } from '../components/reports/ReportingWorkspace';

const formatMoney = (amount: number, currency = 'PKR') =>
  new Intl.NumberFormat('en-PK', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount / 100);

const toMinor = (value: string) => Math.max(0, Math.round(Number(value || '0') * 100));

function SalesWorkspace() {
  const desktopEnabled = isRunningInsideTauri();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [page, setPage] = useState(0);
  const [sales, setSales] = useState<SaleDetail[]>([]);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<SaleDetail | null>(null);
  const [returnQty, setReturnQty] = useState<Record<number, number>>({});
  const [refundMethod, setRefundMethod] = useState<'cash' | 'card' | 'credit_adjustment'>('cash');
  const [refundAmountMinor, setRefundAmountMinor] = useState(0);
  const [returnKey, setReturnKey] = useState(() => crypto.randomUUID());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSales = async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await salesClient.listSales({
        search,
        status: status || undefined,
        paymentMethod: paymentMethod || undefined,
        limit: 10,
        offset: page * 10,
      });
      setSales(result.items);
      setTotal(result.total);
      if (selected) {
        const refreshed = result.items.find((sale) => sale.id === selected.id);
        if (refreshed) setSelected(refreshed);
      }
    } catch (err) {
      setError((err as ClientError).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSales();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, status, paymentMethod, page]);

  useEffect(() => {
    setReturnKey(crypto.randomUUID());
  }, [selected?.id, returnQty, refundMethod, refundAmountMinor]);

  const submitReturn = async () => {
    if (!selected) return;
    const lines = selected.lines
      .map((line) => ({ saleLineId: line.id, quantity: returnQty[line.id] ?? 0 }))
      .filter((line) => line.quantity > 0);
    if (lines.length === 0) {
      setError('Choose at least one return quantity.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await salesClient.recordReturn({
        saleId: selected.id,
        idempotencyKey: returnKey,
        notes: null,
        lines,
        refunds: [{ method: refundMethod, amountMinor: refundAmountMinor, reference: null }],
      });
      setSelected(result.sale);
      setReturnQty({});
      setRefundAmountMinor(0);
      setReturnKey(crypto.randomUUID());
      await loadSales();
    } catch (err) {
      setError((err as ClientError).message);
    } finally {
      setLoading(false);
    }
  };

  const maxPage = Math.max(0, Math.ceil(total / 10) - 1);

  return (
    <div className="mx-auto grid h-full w-full max-w-[1600px] gap-4 xl:grid-cols-[minmax(0,1fr)_460px]">
      <section className="flex min-h-[620px] flex-col rounded-lg border border-pos-border bg-pos-surface">
        <div className="border-b border-pos-border p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <Badge tone={desktopEnabled ? 'success' : 'warning'}>
                {desktopEnabled ? 'Sales history' : 'Browser preview'}
              </Badge>
              <h2 className="mt-2 text-xl font-semibold text-pos-text">Sales</h2>
            </div>
            <Button icon={<RotateCcw size={18} />} onClick={loadSales} disabled={loading}>
              Retry
            </Button>
          </div>
          <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_180px_180px]">
            <SearchInput
              label="Search receipts, items, or customers"
              value={search}
              onChange={(event) => {
                setPage(0);
                setSearch(event.target.value);
              }}
              placeholder="Receipt, item, or customer"
            />
            <label className="flex flex-col gap-2 text-sm text-pos-muted">
              <span className="sr-only">Sale status</span>
              <select
                value={status}
                onChange={(event) => {
                  setPage(0);
                  setStatus(event.target.value);
                }}
                className="min-h-10 rounded-lg border border-pos-border bg-pos-ink px-3 text-pos-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus"
              >
                <option value="">Any status</option>
                <option value="completed">Completed</option>
                <option value="partially_returned">Partially returned</option>
                <option value="returned">Returned</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </label>
            <label className="flex flex-col gap-2 text-sm text-pos-muted">
              <span className="sr-only">Payment method</span>
              <select
                value={paymentMethod}
                onChange={(event) => {
                  setPage(0);
                  setPaymentMethod(event.target.value);
                }}
                className="min-h-10 rounded-lg border border-pos-border bg-pos-ink px-3 text-pos-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus"
              >
                <option value="">Any method</option>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
              </select>
            </label>
          </div>
        </div>

        {error && <p className="mx-4 mt-4 rounded-lg border border-pos-warning/40 bg-pos-warning/10 p-3 text-sm text-pos-warning">{error}</p>}

        <div className="min-h-0 flex-1 overflow-auto">
          {sales.length === 0 ? (
            <EmptyState
              className="m-4"
              icon={<FileText size={22} />}
              title={loading ? 'Loading sales' : 'No sales found'}
              description="Completed sales will appear here after checkout. Browser preview never fabricates history."
            />
          ) : (
            <div className="divide-y divide-pos-border">
              {sales.map((sale) => (
                <button
                  key={sale.id}
                  type="button"
                  onClick={() => setSelected(sale)}
                  className="grid min-h-16 w-full grid-cols-[1fr_auto] gap-3 px-4 py-3 text-left hover:bg-pos-panel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus"
                >
                  <span>
                    <span className="flex items-center gap-2 font-semibold text-pos-text">
                      {sale.receiptNumber ?? `Sale #${sale.id}`}
                      <Badge tone={sale.status === 'returned' ? 'danger' : sale.status === 'partially_returned' ? 'warning' : 'success'}>
                        {sale.status.replaceAll('_', ' ')}
                      </Badge>
                    </span>
                    <span className="text-xs text-pos-muted">
                      {sale.completedAt ?? sale.updatedAt} - {sale.customerName ?? 'Walk-in'} - {sale.paymentSummary}
                    </span>
                  </span>
                  <span className="text-right">
                    <span className="block font-semibold text-pos-accent">{formatMoney(sale.grandTotalMinor, sale.currencyCodeSnapshot)}</span>
                    <span className="text-xs text-pos-muted">Due {formatMoney(sale.creditDueMinor, sale.currencyCodeSnapshot)}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-pos-border p-4 text-sm text-pos-muted">
          <span>{total} records</span>
          <div className="flex gap-2">
            <Button onClick={() => setPage((value) => Math.max(0, value - 1))} disabled={page === 0 || loading}>
              Previous
            </Button>
            <Button onClick={() => setPage((value) => Math.min(maxPage, value + 1))} disabled={page >= maxPage || loading}>
              Next
            </Button>
          </div>
        </div>
      </section>

      <aside className="flex min-h-[620px] flex-col rounded-lg border border-pos-border bg-pos-surface">
        <div className="border-b border-pos-border p-4">
          <h2 className="text-lg font-semibold text-pos-text">Sale detail</h2>
          <p className="mt-1 text-sm text-pos-muted">{selected?.receiptNumber ?? 'Select a sale'}</p>
        </div>

        {!selected ? (
          <EmptyState className="m-4" icon={<ReceiptText size={22} />} title="No sale selected" description="Open a sale to view receipt data and returns." />
        ) : (
          <div className="min-h-0 flex-1 overflow-auto p-4">
            <div className="rounded-lg border border-pos-border bg-pos-ink p-4">
              <div className="text-center">
                <h3 className="font-semibold text-pos-text">{selected.storeNameSnapshot || 'Store'}</h3>
                <p className="text-sm text-pos-muted">{selected.receiptNumber}</p>
              </div>
              <div className="mt-4 space-y-2">
                {selected.lines.map((line) => (
                  <div key={line.id} className="grid grid-cols-[1fr_auto] gap-3 text-sm">
                    <span>
                      <span className="block text-pos-text">{line.itemNameSnapshot}</span>
                      <span className="text-xs text-pos-muted">
                        Qty {line.quantity} - Returned {line.returnedQuantity}
                      </span>
                    </span>
                    <span className="text-pos-text">{formatMoney(line.lineTotalMinor, selected.currencyCodeSnapshot)}</span>
                  </div>
                ))}
              </div>
              <div className="mt-4 space-y-1 border-t border-pos-border pt-3 text-sm">
                <div className="flex justify-between text-pos-muted"><span>Subtotal</span><span>{formatMoney(selected.subtotalMinor, selected.currencyCodeSnapshot)}</span></div>
                <div className="flex justify-between text-pos-muted"><span>Discounts</span><span>{formatMoney(selected.lineDiscountTotalMinor + selected.saleDiscountMinor, selected.currencyCodeSnapshot)}</span></div>
                <div className="flex justify-between text-pos-muted"><span>Tax</span><span>{formatMoney(selected.taxTotalMinor, selected.currencyCodeSnapshot)}</span></div>
                <div className="flex justify-between font-semibold text-pos-text"><span>Total</span><span>{formatMoney(selected.grandTotalMinor, selected.currencyCodeSnapshot)}</span></div>
                <div className="flex justify-between text-pos-muted"><span>Paid</span><span>{formatMoney(selected.amountPaidMinor, selected.currencyCodeSnapshot)}</span></div>
                <div className="flex justify-between text-pos-muted"><span>Credit due</span><span>{formatMoney(selected.creditDueMinor, selected.currencyCodeSnapshot)}</span></div>
              </div>
              {selected.receiptFooterSnapshot && <p className="mt-3 text-center text-xs text-pos-muted">{selected.receiptFooterSnapshot}</p>}
            </div>

            <div className="mt-4 rounded-lg border border-pos-border p-4">
              <h3 className="mb-3 flex items-center gap-2 font-semibold text-pos-text">
                <Undo2 size={18} /> Return workflow
              </h3>
              <div className="space-y-3">
                {selected.lines.map((line) => {
                  const maxReturn = line.quantity - line.returnedQuantity;
                  return (
                    <Input
                      key={line.id}
                      label={`${line.itemNameSnapshot} return qty`}
                      type="number"
                      min={0}
                      max={maxReturn}
                      disabled={maxReturn === 0 || !desktopEnabled}
                      value={returnQty[line.id] ?? 0}
                      onChange={(event) =>
                        setReturnQty((current) => ({
                          ...current,
                          [line.id]: Math.min(maxReturn, Math.max(0, Number(event.target.value || 0))),
                        }))
                      }
                    />
                  );
                })}
                <label className="flex flex-col gap-2 text-sm text-pos-muted">
                  Refund method
                  <select
                    value={refundMethod}
                    onChange={(event) => setRefundMethod(event.target.value as 'cash' | 'card' | 'credit_adjustment')}
                    disabled={!desktopEnabled}
                    className="min-h-10 rounded-lg border border-pos-border bg-pos-ink px-3 text-pos-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus disabled:opacity-55"
                  >
                    <option value="cash">Cash</option>
                    <option value="card">Card</option>
                    <option value="credit_adjustment">Credit adjustment</option>
                  </select>
                </label>
                <Input
                  label="Refund amount"
                  type="number"
                  min={0}
                  disabled={!desktopEnabled}
                  value={refundAmountMinor / 100}
                  onChange={(event) => setRefundAmountMinor(toMinor(event.target.value))}
                />
                <Button
                  variant="danger"
                  icon={<Undo2 size={18} />}
                  onClick={submitReturn}
                  disabled={!desktopEnabled || loading || selected.status === 'returned'}
                >
                  Record return
                </Button>
                {!desktopEnabled && <p className="text-xs text-pos-muted">Return recording is disabled in browser preview.</p>}
              </div>
            </div>

            <div className="mt-4 rounded-lg border border-pos-border p-4">
              <h3 className="mb-2 font-semibold text-pos-text">Return history</h3>
              {selected.returns.length === 0 ? (
                <p className="text-sm text-pos-muted">No returns recorded.</p>
              ) : (
                <div className="space-y-2">
                  {selected.returns.map((ret) => (
                    <div key={ret.id} className="flex justify-between text-sm text-pos-muted">
                      <span>{ret.returnNumber}</span>
                      <span>{formatMoney(ret.refundTotalMinor, selected.currencyCodeSnapshot)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

export function Reports() {
  const [workspace, setWorkspace] = useState<'financial' | 'sales'>('financial');

  return (
    <div className="mx-auto flex h-full w-full max-w-[1600px] min-w-0 flex-col gap-4">
      <nav aria-label="Report workspaces" className="flex flex-wrap gap-2">
        <Button variant={workspace === 'financial' ? 'primary' : 'secondary'} aria-pressed={workspace === 'financial'} onClick={() => setWorkspace('financial')}>
          Financial reports
        </Button>
        <Button variant={workspace === 'sales' ? 'primary' : 'secondary'} aria-pressed={workspace === 'sales'} onClick={() => setWorkspace('sales')}>
          Sales and returns
        </Button>
      </nav>
      {workspace === 'financial' ? <ReportingWorkspace /> : <SalesWorkspace />}
    </div>
  );
}
