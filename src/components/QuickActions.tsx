import { PackagePlus, Receipt, ShoppingBag, Wrench } from 'lucide-react';
import { Button } from './ui';

const actions = [
  { label: 'New sale', icon: ShoppingBag },
  { label: 'Intake repair', icon: Wrench },
  { label: 'Add expense', icon: Receipt },
  { label: 'Receive stock', icon: PackagePlus },
];

export function QuickActions() {
  return (
    <section className="rounded-lg border border-pos-border bg-pos-surface p-5">
      <h2 className="mb-4 font-semibold text-pos-text">Quick actions</h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {actions.map((action) => {
          const Icon = action.icon;

          return (
            <Button key={action.label} disabled icon={<Icon size={18} />}>
              {action.label}
            </Button>
          );
        })}
      </div>
      <p className="mt-4 text-sm text-pos-muted">Actions are disabled until their backend workflows are implemented.</p>
    </section>
  );
}
