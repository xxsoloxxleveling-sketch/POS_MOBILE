import { CreditCard, UserPlus } from 'lucide-react';
import { Badge, Button, EmptyState, SearchInput } from '../components/ui';

export function Udhaar() {
  return (
    <div className="mx-auto flex h-full w-full max-w-[1600px] flex-col gap-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <Badge tone="warning">Credit ledger pending</Badge>
          <h2 className="mt-2 text-2xl font-semibold text-pos-text">Customer credit</h2>
          <p className="mt-1 text-sm text-pos-muted">
            Udhaar balances must come from the append-only backend ledger in a later phase.
          </p>
        </div>
        <Button disabled variant="primary" icon={<UserPlus size={18} />}>
          New account
        </Button>
      </div>

      <section className="grid min-h-[520px] flex-1 gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="rounded-lg border border-pos-border bg-pos-surface">
          <div className="border-b border-pos-border p-4">
            <SearchInput label="Search customers" placeholder="Customer search will connect in Phase 4" disabled />
          </div>
          <div className="p-5">
            <EmptyState
              icon={<CreditCard size={22} />}
              title="No credit ledger connected"
              description="Credit sales, repair credit, and partial repayments will be shown only after authoritative ledger entries exist."
            />
          </div>
        </div>

        <aside className="rounded-lg border border-pos-border bg-pos-surface p-5">
          <EmptyState
            className="min-h-full"
            title="No customer selected"
            description="Payment collection is disabled until credit balances can be reconciled to source records."
            action={
              <Button disabled variant="success">
                Record payment
              </Button>
            }
          />
        </aside>
      </section>
    </div>
  );
}
