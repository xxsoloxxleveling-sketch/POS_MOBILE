import { Archive, PackageSearch, Pencil, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { Badge, EmptyState, ErrorState, IconButton, LoadingState } from '../ui';
import type { ItemListRow } from '../../lib/inventoryClient';
import {
  computeMargin,
  describeStockStatus,
  formatMarginPercent,
  formatMinorUnits,
} from '../../lib/inventoryClientCore.mjs';

interface InventoryTableProps {
  rows: ItemListRow[];
  currencyCode: string;
  supplierNames: Map<number, string>;
  loading: boolean;
  error: boolean;
  disabled: boolean;
  busyItemId: number | null;
  onRetry: () => void;
  onView: (row: ItemListRow) => void;
  onEdit: (row: ItemListRow) => void;
  onAdjust: (row: ItemListRow) => void;
  onArchive: (row: ItemListRow) => void;
  onReactivate: (row: ItemListRow) => void;
}

const badgeTone = {
  success: 'success',
  warning: 'warning',
  danger: 'danger',
  neutral: 'neutral',
} as const;

/**
 * Server-driven inventory table. Rows are rendered in the exact order the
 * backend returned them (ordered by name); React never re-sorts or re-filters
 * the authoritative result set.
 */
export function InventoryTable({
  rows,
  currencyCode,
  supplierNames,
  loading,
  error,
  disabled,
  busyItemId,
  onRetry,
  onView,
  onEdit,
  onAdjust,
  onArchive,
  onReactivate,
}: InventoryTableProps) {
  if (error) {
    return (
      <div className="p-5">
        <ErrorState
          title="Inventory could not be loaded"
          message="The local database could not be reached. Please try again."
          onRetry={onRetry}
        />
      </div>
    );
  }

  if (loading && rows.length === 0) {
    return (
      <div className="p-5">
        <LoadingState label="Loading inventory" />
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="p-5">
        <EmptyState
          icon={<PackageSearch size={22} />}
          title="No items match"
          description="Adjust your search or filters, or add a new item to start tracking stock."
        />
      </div>
    );
  }

  return (
    <div className="overflow-x-auto" aria-busy={loading}>
      <table className="w-full border-collapse text-left text-sm">
        <caption className="sr-only">Inventory items, ordered by name</caption>
        <thead>
          <tr className="border-b border-pos-border text-xs uppercase tracking-wide text-pos-muted">
            <th scope="col" className="px-3 py-2 font-medium">Item</th>
            <th scope="col" className="px-3 py-2 font-medium">Brand</th>
            <th scope="col" className="px-3 py-2 font-medium">Category</th>
            <th scope="col" className="px-3 py-2 font-medium">Part type</th>
            <th scope="col" className="px-3 py-2 font-medium">Supplier</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Stock</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Reorder</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Avg cost</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Sale price</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Margin</th>
            <th scope="col" className="px-3 py-2 font-medium">Status</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const status = describeStockStatus(row);
            const margin = computeMargin(row.salePriceMinor, row.averageCostMinor);
            const supplierName = row.primarySupplierId
              ? supplierNames.get(row.primarySupplierId) ?? `#${row.primarySupplierId}`
              : '—';
            const isBusy = busyItemId === row.id;
            const canAdjust = !row.isService && row.trackStock && row.isActive;

            return (
              <tr key={row.id} className="border-b border-pos-border/60 align-top hover:bg-pos-panel/40">
                <td className="px-3 py-2">
                  <button
                    type="button"
                    onClick={() => onView(row)}
                    className="text-left font-semibold text-pos-text underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus"
                  >
                    {row.name}
                  </button>
                  <div className="text-xs text-pos-muted">
                    SKU {row.sku}
                    {row.barcode ? ` · ${row.barcode}` : ''}
                  </div>
                </td>
                <td className="px-3 py-2 text-pos-muted">{row.brandName ?? '—'}</td>
                <td className="px-3 py-2 text-pos-muted">{row.categoryName}</td>
                <td className="px-3 py-2 text-pos-muted">{row.partTypeName ?? '—'}</td>
                <td className="px-3 py-2 text-pos-muted">{supplierName}</td>
                <td className="px-3 py-2 text-right tabular-nums text-pos-text">
                  {row.isService || !row.trackStock ? '—' : row.onHandQuantity}
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-pos-muted">
                  {row.isService || !row.trackStock ? '—' : row.reorderThreshold}
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-pos-muted">
                  {formatMinorUnits(row.averageCostMinor, currencyCode)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-pos-text">
                  {formatMinorUnits(row.salePriceMinor, currencyCode)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-pos-muted">
                  <div>{formatMinorUnits(margin.amountMinor, currencyCode)}</div>
                  <div className="text-xs">{formatMarginPercent(margin.percent)}</div>
                </td>
                <td className="px-3 py-2">
                  <div className="flex flex-col gap-1">
                    <Badge tone={badgeTone[status.tone as keyof typeof badgeTone]}>{status.label}</Badge>
                    {!row.isActive && <Badge tone="neutral">Archived</Badge>}
                  </div>
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center justify-end gap-1">
                    <IconButton label={`Edit ${row.name}`} onClick={() => onEdit(row)} disabled={disabled || isBusy}>
                      <Pencil size={16} />
                    </IconButton>
                    {canAdjust && (
                      <IconButton
                        label={`Adjust stock for ${row.name}`}
                        onClick={() => onAdjust(row)}
                        disabled={disabled || isBusy}
                      >
                        <SlidersHorizontal size={16} />
                      </IconButton>
                    )}
                    {row.isActive ? (
                      <IconButton
                        label={`Archive ${row.name}`}
                        onClick={() => onArchive(row)}
                        disabled={disabled || isBusy}
                      >
                        <Archive size={16} />
                      </IconButton>
                    ) : (
                      <IconButton
                        label={`Reactivate ${row.name}`}
                        onClick={() => onReactivate(row)}
                        disabled={disabled || isBusy}
                      >
                        <RotateCcw size={16} />
                      </IconButton>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
