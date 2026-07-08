import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Drawer, LoadingState } from '../ui';
import {
  inventoryClient,
  type DeviceModel,
  type ItemDetail,
  type StockMovement,
} from '../../lib/inventoryClient';
import type { ClientError } from '../../lib/tauriClient';
import {
  buildPageInfo,
  computeMargin,
  describeStockStatus,
  formatMarginPercent,
  formatMinorUnits,
} from '../../lib/inventoryClientCore.mjs';

interface ItemDetailDrawerProps {
  open: boolean;
  itemId: number | null;
  currencyCode: string;
  deviceModels: DeviceModel[];
  brandName: (id: number | null) => string;
  supplierName: (id: number | null) => string;
  categoryName: (id: number | null) => string;
  partTypeName: (id: number | null) => string;
  onClose: () => void;
}

const MOVEMENT_PAGE_SIZE = 10;

const MOVEMENT_LABELS: Record<string, string> = {
  opening_balance: 'Opening balance',
  manual_increase: 'Manual increase',
  manual_decrease: 'Manual decrease',
  correction: 'Correction',
  damage: 'Damage',
  internal_use: 'Internal use',
};

const movementLabel = (type: string) => MOVEMENT_LABELS[type] ?? type;

/**
 * Read-only item detail drawer. Loads the confirmed item, resolves reference
 * names, and paginates the audited stock-movement history. Values shown are
 * exactly what the backend returned.
 */
export function ItemDetailDrawer({
  open,
  itemId,
  currencyCode,
  deviceModels,
  brandName,
  supplierName,
  categoryName,
  partTypeName,
  onClose,
}: ItemDetailDrawerProps) {
  const [detail, setDetail] = useState<ItemDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [movementTotal, setMovementTotal] = useState(0);
  const [movementOffset, setMovementOffset] = useState(0);
  const [movementLoading, setMovementLoading] = useState(false);

  const modelName = useCallback(
    (id: number) => deviceModels.find((model) => model.id === id)?.name ?? `#${id}`,
    [deviceModels],
  );

  useEffect(() => {
    if (!open || itemId === null) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(false);
    setDetail(null);
    setMovementOffset(0);
    inventoryClient.items
      .get(itemId)
      .then((result) => {
        if (!cancelled) {
          setDetail(result);
        }
      })
      .catch((_error: ClientError) => {
        if (!cancelled) {
          setError(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, itemId]);

  useEffect(() => {
    if (!open || itemId === null) {
      return;
    }
    let cancelled = false;
    setMovementLoading(true);
    inventoryClient.items
      .listMovements(itemId, { limit: MOVEMENT_PAGE_SIZE, offset: movementOffset })
      .then((page) => {
        if (!cancelled) {
          setMovements(page.items);
          setMovementTotal(page.total);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMovements([]);
          setMovementTotal(0);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setMovementLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, itemId, movementOffset]);

  const item = detail?.item ?? null;
  const status = item ? describeStockStatus(item) : null;
  const margin = item ? computeMargin(item.salePriceMinor, item.averageCostMinor) : null;
  const movementInfo = buildPageInfo({ total: movementTotal, limit: MOVEMENT_PAGE_SIZE, offset: movementOffset });

  return (
    <Drawer open={open} title={item ? item.name : 'Item details'} onClose={onClose}>
      {loading && <LoadingState label="Loading item" />}
      {error && !loading && (
        <p role="alert" className="text-sm text-pos-danger">
          The item could not be loaded.
        </p>
      )}

      {item && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2">
            {status && <Badge tone={status.tone as 'success' | 'warning' | 'danger' | 'neutral'}>{status.label}</Badge>}
            <Badge tone={item.isActive ? 'accent' : 'neutral'}>{item.isActive ? 'Active' : 'Archived'}</Badge>
            {item.trackStock ? <Badge tone="neutral">Tracked</Badge> : <Badge tone="neutral">Untracked</Badge>}
            {item.isService && <Badge tone="neutral">Service</Badge>}
          </div>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <Detail label="SKU" value={item.sku} />
            <Detail label="Barcode" value={item.barcode ?? '—'} />
            <Detail label="Brand" value={brandName(item.brandId)} />
            <Detail label="Category" value={categoryName(item.categoryId)} />
            <Detail label="Part type" value={partTypeName(item.partTypeId)} />
            <Detail label="Supplier" value={supplierName(item.primarySupplierId)} />
            <Detail
              label="Current stock"
              value={item.isService || !item.trackStock ? '—' : String(item.onHandQuantity)}
            />
            <Detail label="Reorder threshold" value={String(item.reorderThreshold)} />
            <Detail label="Average cost" value={formatMinorUnits(item.averageCostMinor, currencyCode)} />
            <Detail label="Sale price" value={formatMinorUnits(item.salePriceMinor, currencyCode)} />
            <Detail
              label="Margin"
              value={
                margin
                  ? `${formatMinorUnits(margin.amountMinor, currencyCode)} · ${formatMarginPercent(margin.percent)}`
                  : '—'
              }
            />
            <Detail label="Created" value={item.createdAt} />
            <Detail label="Updated" value={item.updatedAt} />
          </dl>

          <div>
            <h3 className="mb-2 text-sm font-semibold text-pos-text">Compatible device models</h3>
            {detail && detail.compatibleDeviceModelIds.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {detail.compatibleDeviceModelIds.map((id) => (
                  <Badge key={id} tone="neutral">
                    {modelName(id)}
                  </Badge>
                ))}
              </div>
            ) : (
              <p className="text-sm text-pos-muted">No compatible models recorded.</p>
            )}
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-pos-text">Stock movement history</h3>
              <span className="text-xs text-pos-muted" aria-live="polite">
                {movementInfo.total === 0 ? 'No movements' : `${movementInfo.from}–${movementInfo.to} of ${movementInfo.total}`}
              </span>
            </div>
            {movementLoading && movements.length === 0 ? (
              <p className="text-sm text-pos-muted">Loading movements…</p>
            ) : movements.length === 0 ? (
              <p className="text-sm text-pos-muted">No stock movements recorded yet.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-pos-border">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-pos-border text-xs uppercase tracking-wide text-pos-muted">
                      <th scope="col" className="px-3 py-2 font-medium">Date</th>
                      <th scope="col" className="px-3 py-2 font-medium">Type</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">Δ Qty</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">Unit cost</th>
                      <th scope="col" className="px-3 py-2 font-medium">Note / source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {movements.map((movement) => (
                      <tr key={movement.id} className="border-b border-pos-border/60">
                        <td className="px-3 py-2 text-pos-muted">{movement.createdAt}</td>
                        <td className="px-3 py-2 text-pos-text">{movementLabel(movement.movementType)}</td>
                        <td
                          className={`px-3 py-2 text-right tabular-nums ${
                            movement.quantityDelta < 0 ? 'text-pos-danger' : 'text-pos-success'
                          }`}
                        >
                          {movement.quantityDelta > 0 ? `+${movement.quantityDelta}` : movement.quantityDelta}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-pos-muted">
                          {movement.unitCostMinor == null ? '—' : formatMinorUnits(movement.unitCostMinor, currencyCode)}
                        </td>
                        <td className="px-3 py-2 text-pos-muted">
                          {movement.note ?? '—'}
                          {movement.sourceType ? ` (${movement.sourceType}${movement.sourceId ? ` #${movement.sourceId}` : ''})` : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {movementInfo.pageCount > 1 && (
              <div className="mt-3 flex items-center justify-end gap-2">
                <Button
                  variant="secondary"
                  disabled={!movementInfo.hasPrev || movementLoading}
                  onClick={() => setMovementOffset((current) => Math.max(0, current - MOVEMENT_PAGE_SIZE))}
                >
                  Prev
                </Button>
                <Button
                  variant="secondary"
                  disabled={!movementInfo.hasNext || movementLoading}
                  onClick={() => setMovementOffset((current) => current + MOVEMENT_PAGE_SIZE)}
                >
                  Next
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </Drawer>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-medium text-pos-muted">{label}</dt>
      <dd className="mt-0.5 text-pos-text">{value}</dd>
    </div>
  );
}
