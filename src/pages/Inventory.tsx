import { PackagePlus, PackageSearch } from 'lucide-react';
import { Badge, Button, EmptyState, SearchInput } from '../components/ui';

export function Inventory() {
  return (
    <div className="mx-auto flex h-full w-full max-w-[1600px] flex-col gap-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <Badge tone="warning">Inventory not connected</Badge>
          <h2 className="mt-2 text-2xl font-semibold text-pos-text">Inventory</h2>
          <p className="mt-1 text-sm text-pos-muted">
            Stock quantities will stay read-only until audited stock movements exist.
          </p>
        </div>
        <Button disabled variant="primary" icon={<PackagePlus size={18} />}>
          Add item
        </Button>
      </div>

      <section className="flex min-h-[520px] flex-1 flex-col rounded-lg border border-pos-border bg-pos-surface">
        <div className="grid gap-3 border-b border-pos-border p-4 md:grid-cols-[minmax(0,420px)_180px]">
          <SearchInput
            label="Search inventory"
            placeholder="Search will connect to SQLite inventory in Phase 2"
            disabled
          />
          <select
            aria-label="Inventory category filter"
            disabled
            className="min-h-10 rounded-lg border border-pos-border bg-pos-ink px-3 text-sm text-pos-muted disabled:cursor-not-allowed disabled:opacity-55"
          >
            <option>All categories</option>
          </select>
        </div>

        <div className="flex flex-1 items-center justify-center p-5">
          <EmptyState
            className="w-full"
            icon={<PackageSearch size={22} />}
            title="No inventory source connected"
            description="Brands, models, categories, stock movements, weighted-average cost, and CSV import/export belong to Phase 2 after the SQLite foundation exists."
          />
        </div>
      </section>
    </div>
  );
}
