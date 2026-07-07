import { Building2, Receipt, Save, ShieldCheck } from 'lucide-react';
import { Badge, Button, EmptyState, Input } from '../components/ui';

export function Settings() {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 pb-10">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <Badge tone="warning">Settings persistence pending</Badge>
          <h2 className="mt-2 text-2xl font-semibold text-pos-text">Settings</h2>
          <p className="mt-1 text-sm text-pos-muted">
            Settings will be persisted through backend commands in Phase 1.
          </p>
        </div>
        <Button disabled variant="primary" icon={<Save size={18} />}>
          Save changes
        </Button>
      </div>

      <section className="overflow-hidden rounded-lg border border-pos-border bg-pos-surface">
        <div className="border-b border-pos-border p-6">
          <div className="mb-5 flex items-center gap-3">
            <Building2 className="text-pos-accent" size={20} aria-hidden="true" />
            <h3 className="text-lg font-semibold text-pos-text">Shop profile</h3>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Input label="Store name" placeholder="Configured in Phase 1" disabled />
            <Input label="Phone number" placeholder="Configured in Phase 1" disabled />
            <Input label="Store address" placeholder="Configured in Phase 1" disabled className="md:col-span-2" />
          </div>
        </div>

        <div className="border-b border-pos-border p-6">
          <div className="mb-5 flex items-center gap-3">
            <Receipt className="text-pos-success" size={20} aria-hidden="true" />
            <h3 className="text-lg font-semibold text-pos-text">Receipt and currency</h3>
          </div>
          <EmptyState
            className="min-h-44"
            title="Financial settings are locked"
            description="Currency, tax, receipt, and discount configuration will be validated and stored through backend commands."
          />
        </div>

        <div className="p-6">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 text-pos-muted" size={20} aria-hidden="true" />
            <div>
              <h3 className="text-lg font-semibold text-pos-text">Checkout controls</h3>
              <p className="mt-1 text-sm leading-6 text-pos-muted">
                PIN rules and permissions are planned for later phases. The toggle is intentionally disabled until role and checkout workflows exist.
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
