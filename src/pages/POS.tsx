import { Banknote, CreditCard, ScanBarcode, ShoppingCart } from 'lucide-react';
import { Badge, Button, EmptyState, SearchInput } from '../components/ui';

export function POS() {
  return (
    <div className="mx-auto grid h-full w-full max-w-[1600px] gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
      <section className="flex min-h-[520px] flex-col rounded-lg border border-pos-border bg-pos-surface">
        <div className="border-b border-pos-border p-5">
          <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <Badge tone="warning">Checkout disabled</Badge>
              <h2 className="mt-2 text-xl font-semibold text-pos-text">Point of sale</h2>
            </div>
            <Button disabled variant="primary" icon={<ScanBarcode size={18} />}>
              Scan item
            </Button>
          </div>
          <SearchInput
            label="Search products"
            placeholder="Search and barcode lookup will connect to inventory in Phase 2"
            disabled
          />
        </div>

        <div className="flex flex-1 items-center justify-center p-5">
          <EmptyState
            className="w-full border-pos-border"
            icon={<ShoppingCart size={22} />}
            title="Cart is waiting for inventory"
            description="Product lookup, sale lines, split payments, receipts, and checkout will be implemented only after the backend transaction boundary and inventory source of truth exist."
          />
        </div>
      </section>

      <aside className="flex min-h-[520px] flex-col rounded-lg border border-pos-border bg-pos-surface">
        <div className="border-b border-pos-border p-5">
          <h2 className="text-lg font-semibold text-pos-text">Current order</h2>
          <p className="mt-1 text-sm text-pos-muted">No active sale.</p>
        </div>

        <div className="flex-1 p-5">
          <EmptyState
            className="min-h-full"
            title="No items selected"
            description="Totals remain empty until real inventory and sale commands are available."
          />
        </div>

        <div className="border-t border-pos-border bg-pos-ink p-5">
          <div className="mb-4 space-y-2 text-sm">
            <div className="flex justify-between text-pos-muted">
              <span>Subtotal</span>
              <span>Not calculated</span>
            </div>
            <div className="flex justify-between text-pos-muted">
              <span>Total</span>
              <span>Not calculated</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Button disabled icon={<Banknote size={18} />}>
              Cash
            </Button>
            <Button disabled variant="primary" icon={<CreditCard size={18} />}>
              Card
            </Button>
          </div>
        </div>
      </aside>
    </div>
  );
}
