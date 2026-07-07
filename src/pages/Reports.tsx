import { Download, FileText } from 'lucide-react';
import { Badge, Button, EmptyState } from '../components/ui';

const reportTypes = ['Sales', 'Profit and loss', 'Inventory aging', 'Customer credit', 'Expenses', 'Payment reconciliation'];

export function Reports() {
  return (
    <div className="mx-auto flex h-full w-full max-w-[1600px] flex-col gap-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <Badge tone="warning">Reports pending data</Badge>
          <h2 className="mt-2 text-2xl font-semibold text-pos-text">Reports</h2>
          <p className="mt-1 text-sm text-pos-muted">
            Report totals will be generated from backend calculations after transaction persistence exists.
          </p>
        </div>
        <Button disabled icon={<Download size={18} />}>
          Export unavailable
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {reportTypes.map((report) => (
          <section key={report} className="rounded-lg border border-pos-border bg-pos-surface p-5">
            <FileText className="mb-4 text-pos-accent" size={22} aria-hidden="true" />
            <h3 className="font-semibold text-pos-text">{report}</h3>
            <p className="mt-2 text-sm leading-6 text-pos-muted">No persisted data source connected yet.</p>
          </section>
        ))}
      </div>

      <EmptyState
        title="No report data available"
        description="PDF and CSV exports are disabled until reports can reconcile to sales, returns, purchases, stock movements, expenses, repairs, and credit ledger entries."
      />
    </div>
  );
}
