import { BarChart3, PackageSearch, ReceiptText, Wrench } from 'lucide-react';
import { Badge, Button, EmptyState } from '../components/ui';

const summaryCards = [
  {
    title: 'Sales',
    description: 'Use Point of Sale and Sales History for live transaction workflows.',
    icon: ReceiptText,
  },
  {
    title: 'Inventory',
    description: 'Use Inventory and Purchasing for persisted stock operations.',
    icon: PackageSearch,
  },
  {
    title: 'Repairs',
    description: 'Use Repairs for the persisted intake, estimate, parts, and settlement pipeline.',
    icon: Wrench,
  },
  {
    title: 'Reports',
    description: 'Sales history is live; consolidated analytics remain scheduled work.',
    icon: BarChart3,
  },
];

export function Dashboard() {
  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Badge tone="warning">Dashboard pending</Badge>
            <Badge>Operational workflows live</Badge>
          </div>
          <h2 className="text-2xl font-semibold text-pos-text">Operational overview</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-pos-muted">
            Consolidated metrics are intentionally withheld until their report queries reconcile across sales, stock, repairs, credit, and expenses.
          </p>
        </div>
        <Button disabled variant="primary">
          Refresh data
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {summaryCards.map((card) => {
          const Icon = card.icon;

          return (
            <section key={card.title} className="rounded-lg border border-pos-border bg-pos-surface p-5">
              <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg bg-pos-panel text-pos-accent">
                <Icon size={20} aria-hidden="true" />
              </div>
              <h3 className="font-semibold text-pos-text">{card.title}</h3>
              <p className="mt-2 text-sm leading-6 text-pos-muted">{card.description}</p>
            </section>
          );
        })}
      </div>

      <EmptyState
        title="Consolidated metrics are not implemented yet"
        description="Core operational data is persisted in SQLite. Continue through the dedicated workspaces while dashboard totals, profit and loss, and alerts are built from authoritative report queries."
        action={
          <Button disabled variant="secondary">
            Open setup checklist
          </Button>
        }
      />
    </div>
  );
}
