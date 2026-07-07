import { BarChart3, PackageSearch, ReceiptText, Wrench } from 'lucide-react';
import { Badge, Button, EmptyState } from '../components/ui';

const summaryCards = [
  {
    title: 'Sales',
    description: 'Waiting for the local SQLite command boundary.',
    icon: ReceiptText,
  },
  {
    title: 'Inventory',
    description: 'Stock totals will appear after Phase 2 inventory work.',
    icon: PackageSearch,
  },
  {
    title: 'Repairs',
    description: 'Repair pipeline metrics will appear after persistence exists.',
    icon: Wrench,
  },
  {
    title: 'Reports',
    description: 'Profit and loss needs authoritative transaction data.',
    icon: BarChart3,
  },
];

export function Dashboard() {
  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Badge tone="warning">Phase 0</Badge>
            <Badge>Frontend shell</Badge>
          </div>
          <h2 className="text-2xl font-semibold text-pos-text">Operational overview</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-pos-muted">
            Dashboard analytics are intentionally empty until the local database and backend commands exist.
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
        title="No live shop data connected yet"
        description="Phase 0 only stabilizes routing, layout, accessibility, shared UI, and responsive behavior. Financial, stock, repair, and report totals will be implemented through backend commands in later phases."
        action={
          <Button disabled variant="secondary">
            Open setup checklist
          </Button>
        }
      />
    </div>
  );
}
