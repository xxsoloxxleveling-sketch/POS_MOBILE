import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Info, PackagePlus } from 'lucide-react';
import { Badge, Button, ConfirmDialog, Select, Toast } from '../components/ui';
import { useAppInit } from '../app/AppInitProvider';
import { INIT_STATUS } from '../lib/tauriClientCore.mjs';
import {
  inventoryClient,
  type InventorySummary,
  type ItemListRow,
} from '../lib/inventoryClient';
import type { ClientError } from '../lib/tauriClient';
import { PAGE_SIZE_OPTIONS, buildItemListParams, emptyItemFilters, resolveReferenceLabel } from '../lib/inventoryClientCore.mjs';
import { SummaryCards } from '../components/inventory/SummaryCards';
import { InventoryFilters, type ItemFilters } from '../components/inventory/InventoryFilters';
import { InventoryTable } from '../components/inventory/InventoryTable';
import { PaginationBar } from '../components/inventory/PaginationBar';
import { ItemFormDrawer } from '../components/inventory/ItemFormDrawer';
import { ItemDetailDrawer } from '../components/inventory/ItemDetailDrawer';
import { StockAdjustDialog } from '../components/inventory/StockAdjustDialog';
import { ReferenceDataManager } from '../components/inventory/ReferenceDataManager';
import { useReferenceOptions } from '../components/inventory/useReferenceOptions';

type Tab = 'items' | 'reference';
type ReferenceKind = 'brands' | 'categories' | 'partTypes' | 'deviceModels' | 'suppliers';

const REFERENCE_TABS: { value: ReferenceKind; label: string }[] = [
  { value: 'brands', label: 'Brands' },
  { value: 'categories', label: 'Categories' },
  { value: 'partTypes', label: 'Part types' },
  { value: 'deviceModels', label: 'Device models' },
  { value: 'suppliers', label: 'Suppliers' },
];

export function Inventory() {
  const { status, data } = useAppInit();
  const canPersist = status === INIT_STATUS.ready;
  const isPreview = status === INIT_STATUS.browserPreview;
  const currencyCode = data?.storeSettings?.currencyCode ?? '';

  const [tab, setTab] = useState<Tab>('items');
  const [referenceKind, setReferenceKind] = useState<ReferenceKind>('brands');

  const references = useReferenceOptions(canPersist);

  // ---- List state (server-driven) ----------------------------------------
  const [rows, setRows] = useState<ItemListRow[]>([]);
  const [total, setTotal] = useState(0);
  const [filters, setFilters] = useState<ItemFilters>({ ...emptyItemFilters });
  const [limit, setLimit] = useState<number>(PAGE_SIZE_OPTIONS[1]);
  const [offset, setOffset] = useState(0);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState(false);

  const [summary, setSummary] = useState<InventorySummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);

  const [busyItemId, setBusyItemId] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // ---- Drawer / dialog state ----------------------------------------------
  const [formOpen, setFormOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<ItemListRow | null>(null);
  const [detailItemId, setDetailItemId] = useState<number | null>(null);
  const [adjustRow, setAdjustRow] = useState<ItemListRow | null>(null);
  const [archiveRow, setArchiveRow] = useState<ItemListRow | null>(null);

  const loadSeq = useRef(0);

  const loadList = useCallback(() => {
    if (!canPersist) {
      return;
    }
    const seq = ++loadSeq.current;
    setListLoading(true);
    setListError(false);
    const params = buildItemListParams(filters, { limit, offset });
    inventoryClient.items
      .list(params)
      .then((page) => {
        if (seq !== loadSeq.current) {
          return;
        }
        setRows(page.items);
        setTotal(page.total);
      })
      .catch(() => {
        if (seq === loadSeq.current) {
          setListError(true);
        }
      })
      .finally(() => {
        if (seq === loadSeq.current) {
          setListLoading(false);
        }
      });
  }, [canPersist, filters, limit, offset]);

  const loadSummary = useCallback(() => {
    if (!canPersist) {
      return;
    }
    setSummaryLoading(true);
    inventoryClient.items
      .summary()
      .then(setSummary)
      .catch(() => setSummary(null))
      .finally(() => setSummaryLoading(false));
  }, [canPersist]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  const refreshAll = useCallback(() => {
    loadList();
    loadSummary();
  }, [loadList, loadSummary]);

  // ---- Filters -------------------------------------------------------------
  const applyFilters = (next: Partial<ItemFilters>) => {
    setFilters((current) => ({ ...current, ...next }));
    setOffset(0);
  };
  const clearFilters = () => {
    setFilters({ ...emptyItemFilters });
    setOffset(0);
  };

  // ---- Supplier name lookup for the table ---------------------------------
  const supplierNames = useMemo(() => {
    const map = new Map<number, string>();
    for (const option of references.suppliers) {
      map.set(Number(option.value), option.label);
    }
    return map;
  }, [references.suppliers]);

  const brandName = useCallback(
    (id: number | null) =>
      id ? references.brands.find((b) => b.value === String(id))?.label ?? `#${id}` : '—',
    [references.brands],
  );
  const supplierNameById = useCallback(
    (id: number | null) => (id ? supplierNames.get(id) ?? `#${id}` : '—'),
    [supplierNames],
  );
  // Category/part-type resolve to readable names from the loaded active
  // reference options; a genuinely unresolvable id shows a safe fallback and
  // never the raw internal id.
  const categoryName = useCallback(
    (id: number | null) => resolveReferenceLabel(references.categories, id),
    [references.categories],
  );
  const partTypeName = useCallback(
    (id: number | null) => resolveReferenceLabel(references.partTypes, id),
    [references.partTypes],
  );

  // ---- Item actions --------------------------------------------------------
  const openCreate = () => {
    setEditingRow(null);
    setFormOpen(true);
  };
  const openEdit = (row: ItemListRow) => {
    setEditingRow(row);
    setFormOpen(true);
  };

  const confirmArchive = async () => {
    if (!archiveRow) {
      return;
    }
    const row = archiveRow;
    setArchiveRow(null);
    setBusyItemId(row.id);
    try {
      await inventoryClient.items.archive(row.id);
      setToast(`Archived ${row.name}.`);
      refreshAll();
    } catch (error) {
      setToast((error as ClientError).message);
    } finally {
      setBusyItemId(null);
    }
  };

  const reactivate = async (row: ItemListRow) => {
    setBusyItemId(row.id);
    try {
      await inventoryClient.items.reactivate(row.id);
      setToast(`Reactivated ${row.name}.`);
      refreshAll();
    } catch (error) {
      setToast((error as ClientError).message);
    } finally {
      setBusyItemId(null);
    }
  };

  return (
    <div className="mx-auto flex h-full w-full max-w-[1600px] flex-col gap-5">
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <Badge tone={isPreview ? 'warning' : 'accent'}>
            {isPreview ? 'Browser preview' : 'Inventory'}
          </Badge>
          <h2 className="mt-2 text-2xl font-semibold text-pos-text">Inventory</h2>
          <p className="mt-1 text-sm text-pos-muted">
            Items, reference data, and audited stock movements backed by SQLite.
          </p>
        </div>
        {tab === 'items' && (
          <Button variant="primary" icon={<PackagePlus size={18} />} disabled={!canPersist} onClick={openCreate}>
            Add item
          </Button>
        )}
      </header>

      {isPreview && (
        <div
          role="note"
          className="flex items-start gap-3 rounded-lg border border-pos-warning/35 bg-pos-warning/10 p-4 text-sm text-pos-text"
        >
          <Info className="mt-0.5 shrink-0 text-pos-warning" size={18} aria-hidden="true" />
          <p className="leading-6">
            You are viewing a browser preview. Inventory is stored only in the desktop application, where SQLite is
            the source of truth. Creating, editing, archiving, and stock adjustments are disabled here.
          </p>
        </div>
      )}

      <div className="flex gap-1 border-b border-pos-border" role="tablist" aria-label="Inventory sections">
        <TabButton active={tab === 'items'} onClick={() => setTab('items')}>
          Items
        </TabButton>
        <TabButton active={tab === 'reference'} onClick={() => setTab('reference')}>
          Reference data
        </TabButton>
      </div>

      {tab === 'items' ? (
        <>
          <SummaryCards summary={summary} currencyCode={currencyCode} loading={summaryLoading} />

          <section className="flex min-h-[420px] flex-1 flex-col rounded-lg border border-pos-border bg-pos-surface">
            <InventoryFilters
              filters={filters}
              references={references}
              disabled={!canPersist}
              onChange={applyFilters}
              onClear={clearFilters}
            />

            {isPreview ? (
              <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-pos-muted">
                Connect the desktop app to load and manage inventory.
              </div>
            ) : (
              <>
                <div className="flex-1">
                  <InventoryTable
                    rows={rows}
                    currencyCode={currencyCode}
                    supplierNames={supplierNames}
                    loading={listLoading}
                    error={listError}
                    disabled={!canPersist}
                    busyItemId={busyItemId}
                    onRetry={loadList}
                    onView={(row) => setDetailItemId(row.id)}
                    onEdit={openEdit}
                    onAdjust={(row) => setAdjustRow(row)}
                    onArchive={(row) => setArchiveRow(row)}
                    onReactivate={reactivate}
                  />
                </div>
                <PaginationBar
                  total={total}
                  limit={limit}
                  offset={offset}
                  disabled={!canPersist || listLoading}
                  onPrev={() => setOffset((current) => Math.max(0, current - limit))}
                  onNext={() => setOffset((current) => current + limit)}
                  onPageSize={(size) => {
                    setLimit(size);
                    setOffset(0);
                  }}
                />
              </>
            )}
          </section>
        </>
      ) : (
        <section className="flex flex-col gap-4 rounded-lg border border-pos-border bg-pos-surface p-4">
          <div className="max-w-xs">
            <Select
              label="Reference type"
              value={referenceKind}
              options={REFERENCE_TABS}
              onChange={(event) => setReferenceKind(event.target.value as ReferenceKind)}
            />
          </div>
          {isPreview ? (
            <p className="text-sm text-pos-muted">
              Reference data is managed in the desktop application. Saving is disabled in the browser preview.
            </p>
          ) : (
            <ReferenceDataManager
              key={referenceKind}
              kind={referenceKind}
              canPersist={canPersist}
              brandOptions={references.brands}
              onChanged={() => {
                references.reload();
                refreshAll();
              }}
            />
          )}
        </section>
      )}

      <ItemFormDrawer
        open={formOpen}
        editing={editingRow}
        references={references}
        canPersist={canPersist}
        onClose={() => setFormOpen(false)}
        onSaved={(detail) => {
          setFormOpen(false);
          setToast(editingRow ? `Updated ${detail.item.name}.` : `Created ${detail.item.name}.`);
          refreshAll();
        }}
      />

      <ItemDetailDrawer
        open={detailItemId !== null}
        itemId={detailItemId}
        currencyCode={currencyCode}
        deviceModels={references.deviceModels}
        brandName={brandName}
        supplierName={supplierNameById}
        categoryName={categoryName}
        partTypeName={partTypeName}
        onClose={() => setDetailItemId(null)}
      />

      <StockAdjustDialog
        open={adjustRow !== null}
        item={adjustRow}
        canPersist={canPersist}
        onClose={() => setAdjustRow(null)}
        onAdjusted={(result) => {
          setAdjustRow(null);
          setToast(`Stock updated to ${result.onHandQuantity}.`);
          refreshAll();
        }}
      />

      <ConfirmDialog
        open={archiveRow !== null}
        title="Archive item"
        message={
          archiveRow
            ? `Archive "${archiveRow.name}"? It keeps its stock and history and can be reactivated later.`
            : ''
        }
        confirmLabel="Archive"
        onConfirm={confirmArchive}
        onClose={() => setArchiveRow(null)}
      />

      {toast && <Toast tone="success" title={toast} />}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus ${
        active
          ? 'border-pos-accent text-pos-text'
          : 'border-transparent text-pos-muted hover:text-pos-text'
      }`}
    >
      {children}
    </button>
  );
}
