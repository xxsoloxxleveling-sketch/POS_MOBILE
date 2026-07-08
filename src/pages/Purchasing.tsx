import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, FilePlus2, Info, PackageCheck, Plus, Trash2, XCircle } from 'lucide-react';
import { useAppInit } from '../app/AppInitProvider';
import { Badge, Button, ConfirmDialog, EmptyState, ErrorState, Input, Select, Toast } from '../components/ui';
import { Field } from '../components/inventory/Field';
import { QuickCreateReferenceDialog } from '../components/inventory/QuickCreateReferenceDialog';
import { useReferenceOptions } from '../components/inventory/useReferenceOptions';
import { inventoryClient, type ItemListRow } from '../lib/inventoryClient';
import { INIT_STATUS } from '../lib/tauriClientCore.mjs';
import { formatMinorUnits } from '../lib/inventoryClientCore.mjs';
import { majorToMinor, minorToMajor } from '../lib/storeSettingsFormCore.mjs';
import {
  PURCHASE_PAGE_SIZE_OPTIONS,
  beginCreatePurchaseEditorState,
  buildPurchaseActionIntent,
  buildPurchaseListParams,
  buildPurchaseSaveIntent,
  emptyPurchaseFilters,
  lineTotalMinor,
  purchaseDetailActionVisibility,
  purchaseToastForClientError,
  purchaseTotalMinor,
  shouldAutoSelectPurchaseRow,
  submitPurchase,
  validatePurchaseDate,
  validatePurchaseForm,
} from '../lib/purchasingClientCore.mjs';
import {
  EMPTY_PURCHASE_ITEM_MESSAGE,
  applyCreatedSupplierToPurchaseForm,
  buildPurchaseSupplierOptions,
  isCreateSupplierSelection,
  purchaseItemPlaceholder,
  supplierPlaceholder,
} from '../lib/purchasingDraftCore.mjs';
import { purchasingClient, type PurchaseDetail, type PurchaseStatus, type PurchaseSummary } from '../lib/purchasingClient';
import type { ClientError } from '../lib/tauriClient';

interface PurchaseFilters {
  search: string;
  supplierId: string;
  status: '' | PurchaseStatus;
}

interface LineForm {
  itemId: string;
  quantity: string;
  unitCostMajor: string;
  notes: string;
}

interface PurchaseForm {
  supplierId: string;
  invoiceReference: string;
  purchaseDate: string;
  notes: string;
  lines: LineForm[];
}

type EditorMode = 'view' | 'create' | 'edit';
type ToastState = { tone: 'success' | 'danger'; title: string };

const todayIso = () => new Date().toISOString().slice(0, 10);

const emptyLine = (): LineForm => ({ itemId: '', quantity: '1', unitCostMajor: '0.00', notes: '' });
const emptyForm = (): PurchaseForm => ({
  supplierId: '',
  invoiceReference: '',
  purchaseDate: todayIso(),
  notes: '',
  lines: [emptyLine()],
});

const statusTone: Record<PurchaseStatus, 'neutral' | 'success' | 'warning' | 'danger'> = {
  draft: 'warning',
  received: 'success',
  cancelled: 'danger',
};

export function Purchasing() {
  const { status, data } = useAppInit();
  const canPersist = status === INIT_STATUS.ready;
  const isPreview = status === INIT_STATUS.browserPreview;
  const canOpenDraft = canPersist || isPreview;
  const currencyCode = data?.storeSettings?.currencyCode ?? '';
  const references = useReferenceOptions(canPersist);

  const [items, setItems] = useState<ItemListRow[]>([]);
  const itemOptions = useMemo(
    () =>
      items
        .filter((item) => item.isActive && item.trackStock && !item.isService)
        .map((item) => ({ value: String(item.id), label: `${item.sku} · ${item.name}` })),
    [items],
  );

  const [filters, setFilters] = useState<PurchaseFilters>({ ...emptyPurchaseFilters });
  const [limit, setLimit] = useState(PURCHASE_PAGE_SIZE_OPTIONS[0]);
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<PurchaseSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<PurchaseDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(false);
  const [editorMode, setEditorMode] = useState<EditorMode>('view');
  const [form, setForm] = useState<PurchaseForm>(() => emptyForm());
  const [formErrors, setFormErrors] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);
  const [busyAction, setBusyAction] = useState<'receive' | 'cancel' | null>(null);
  const [confirmReceive, setConfirmReceive] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [createSupplierOpen, setCreateSupplierOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const loadSeq = useRef(0);
  const detailSeq = useRef(0);
  const editorModeRef = useRef<EditorMode>('view');
  const selectedIdRef = useRef<number | null>(null);
  const saveInFlight = useRef(false);
  const actionInFlight = useRef(false);

  useEffect(() => {
    editorModeRef.current = editorMode;
  }, [editorMode]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  const loadItems = useCallback(() => {
    if (!canPersist) return;
    inventoryClient.items
      .list({ status: 'active', limit: 200, offset: 0 })
      .then((page) => setItems(page.items))
      .catch(() => setItems([]));
  }, [canPersist]);

  const loadList = useCallback(() => {
    if (!canPersist) return;
    const seq = ++loadSeq.current;
    setListLoading(true);
    setListError(false);
    purchasingClient
      .list(buildPurchaseListParams(filters, { limit, offset }))
      .then((page) => {
        if (seq !== loadSeq.current) return;
        setRows(page.items);
        setTotal(page.total);
        if (shouldAutoSelectPurchaseRow({
          editorMode: editorModeRef.current,
          selectedId: selectedIdRef.current,
          firstRowId: page.items[0]?.id ?? null,
        })) {
          setSelectedId(page.items[0].id);
        }
      })
      .catch(() => {
        if (seq === loadSeq.current) setListError(true);
      })
      .finally(() => {
        if (seq === loadSeq.current) setListLoading(false);
      });
  }, [canPersist, filters, limit, offset]);

  const loadDetail = useCallback((id: number | null = selectedId) => {
    if (!canPersist || !id) {
      setDetailLoading(false);
      return;
    }
    const seq = ++detailSeq.current;
    setDetailLoading(true);
    setDetailError(false);
    purchasingClient
      .get(id)
      .then((purchase) => {
        if (seq !== detailSeq.current || editorModeRef.current !== 'view' || selectedIdRef.current !== id) return;
        setDetail(purchase);
        if (purchase.status !== 'draft') {
          setEditorMode('view');
          setFormErrors({});
        }
        setForm(detailToForm(purchase));
      })
      .catch(() => {
        if (seq === detailSeq.current && editorModeRef.current === 'view' && selectedIdRef.current === id) {
          setDetailError(true);
        }
      })
      .finally(() => {
        if (seq === detailSeq.current) setDetailLoading(false);
      });
  }, [canPersist, selectedId]);

  useEffect(() => {
    loadItems();
  }, [loadItems]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    loadDetail(selectedId);
  }, [loadDetail, selectedId]);

  const refreshAfterReceive = useCallback((id: number) => {
    loadList();
    loadDetail(id);
    loadItems();
    void inventoryClient.items.summary().catch(() => null);
    for (const line of detail?.lines ?? []) {
      void inventoryClient.items.get(line.itemId).catch(() => null);
      void inventoryClient.items.listMovements(line.itemId, { limit: 25, offset: 0 }).catch(() => null);
    }
  }, [detail?.lines, loadDetail, loadItems, loadList]);

  const startNew = () => {
    const next = beginCreatePurchaseEditorState();
    editorModeRef.current = next.editorMode as EditorMode;
    selectedIdRef.current = next.selectedId;
    detailSeq.current += 1;
    setEditorMode(next.editorMode as EditorMode);
    setSelectedId(next.selectedId);
    setDetail(next.detail);
    setDetailLoading(false);
    setDetailError(false);
    setForm(emptyForm());
    setFormErrors({});
  };

  const startEdit = () => {
    if (!detail || detail.status !== 'draft') return;
    editorModeRef.current = 'edit';
    setEditorMode('edit');
    setForm(detailToForm(detail));
    setFormErrors({});
  };

  const saveDraft = async () => {
    if (saveInFlight.current) return;
    saveInFlight.current = true;
    const intent = buildPurchaseSaveIntent({
      editorMode,
      persistedId: detail?.id ?? null,
      persistedStatus: detail?.status ?? null,
    });
    if (!intent.ok) {
      saveInFlight.current = false;
      setToast({ tone: 'danger', title: 'This purchase is no longer a draft. Refresh it before continuing.' });
      if (detail?.id) loadDetail(detail.id);
      return;
    }
    setSaving(true);
    const result = await submitPurchase({
      canPersist,
      saving,
      values: form,
      mode: intent.mode,
      id: intent.id,
      status: detail?.status ?? null,
      client: purchasingClient,
    });
    setSaving(false);
    saveInFlight.current = false;
    if (result.status === 'invalid') {
      setFormErrors(result.errors as Record<string, unknown>);
      return;
    }
    if (result.status === 'error') {
      const nextToast = purchaseToastForClientError(result.error as ClientError);
      setToast({ tone: nextToast.tone, title: nextToast.title });
      if (nextToast.refreshSelectedPurchase && detail?.id) loadDetail(detail.id);
      return;
    }
    if (result.status === 'saved') {
      setFormErrors({});
      editorModeRef.current = 'view';
      selectedIdRef.current = result.record.id;
      setEditorMode('view');
      setDetail(result.record);
      setSelectedId(result.record.id);
      setToast({ tone: 'success', title: 'Draft saved.' });
      loadList();
    }
  };

  const receive = async () => {
    if (!detail || busyAction || actionInFlight.current) return;
    const intent = buildPurchaseActionIntent({ action: 'receive', persistedId: detail.id, persistedStatus: detail.status });
    if (!intent.ok) {
      setConfirmReceive(false);
      setToast({ tone: 'danger', title: 'This purchase is no longer a draft. Refresh it before continuing.' });
      loadDetail(detail.id);
      return;
    }
    actionInFlight.current = true;
    setConfirmReceive(false);
    setBusyAction('receive');
    try {
      const result = await purchasingClient.receive(intent.id);
      editorModeRef.current = 'view';
      selectedIdRef.current = result.purchase.id;
      setDetail(result.purchase);
      setSelectedId(result.purchase.id);
      setEditorMode('view');
      setFormErrors({});
      setToast({ tone: 'success', title: `Received ${result.movementCount} stock movement${result.movementCount === 1 ? '' : 's'}.` });
      refreshAfterReceive(result.purchase.id);
    } catch (error) {
      const nextToast = purchaseToastForClientError(error as ClientError);
      setToast({ tone: nextToast.tone, title: nextToast.title });
      if (nextToast.refreshSelectedPurchase) loadDetail(intent.id);
    } finally {
      setBusyAction(null);
      actionInFlight.current = false;
    }
  };

  const cancel = async () => {
    if (!detail || busyAction || actionInFlight.current) return;
    const intent = buildPurchaseActionIntent({ action: 'cancel', persistedId: detail.id, persistedStatus: detail.status });
    if (!intent.ok) {
      setConfirmCancel(false);
      setToast({ tone: 'danger', title: 'This purchase is no longer a draft. Refresh it before continuing.' });
      loadDetail(detail.id);
      return;
    }
    actionInFlight.current = true;
    setConfirmCancel(false);
    setBusyAction('cancel');
    try {
      const cancelled = await purchasingClient.cancel(intent.id);
      editorModeRef.current = 'view';
      selectedIdRef.current = cancelled.id;
      setDetail(cancelled);
      setSelectedId(cancelled.id);
      setEditorMode('view');
      setFormErrors({});
      setToast({ tone: 'success', title: 'Purchase cancelled.' });
      loadList();
      loadDetail(cancelled.id);
    } catch (error) {
      const nextToast = purchaseToastForClientError(error as ClientError);
      setToast({ tone: nextToast.tone, title: nextToast.title });
      if (nextToast.refreshSelectedPurchase) loadDetail(intent.id);
    } finally {
      setBusyAction(null);
      actionInFlight.current = false;
    }
  };

  const handleSupplierCreated = (record: { id: number; name: string }) => {
    references.addReference('suppliers', record);
    references.reload();
    setForm((current) => applyCreatedSupplierToPurchaseForm(current, record));
    setFormErrors((current) => {
      const next = { ...current };
      delete next.supplierId;
      return next;
    });
    setCreateSupplierOpen(false);
  };

  const formPreview = validatePurchaseForm(form);
  const previewLines = formPreview.valid ? formPreview.request.lines : [];
  const previewTotal = purchaseTotalMinor(previewLines) ?? 0;

  return (
    <div className="mx-auto flex h-full w-full max-w-[1600px] flex-col gap-5">
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <Badge tone={isPreview ? 'warning' : 'accent'}>{isPreview ? 'Browser preview' : 'Purchasing'}</Badge>
          <h2 className="mt-2 text-2xl font-semibold text-pos-text">Purchasing</h2>
          <p className="mt-1 text-sm text-pos-muted">Supplier purchase drafts, receiving, and audited stock intake.</p>
        </div>
        <Button variant="primary" icon={<FilePlus2 size={18} />} disabled={!canOpenDraft || saving} onClick={startNew}>
          New purchase
        </Button>
      </header>

      {isPreview && (
        <div role="note" className="flex items-start gap-3 rounded-lg border border-pos-warning/35 bg-pos-warning/10 p-4 text-sm text-pos-text">
          <Info className="mt-0.5 shrink-0 text-pos-warning" size={18} aria-hidden="true" />
          <p className="leading-6">Purchasing saves and receiving are available only in the desktop app. No Tauri commands run in browser preview.</p>
        </div>
      )}

      <div className="grid min-h-0 flex-1 gap-4 xl:grid-cols-[minmax(420px,0.95fr)_minmax(520px,1.05fr)]">
        <section className="flex min-h-[520px] flex-col rounded-lg border border-pos-border bg-pos-surface">
          <div className="grid gap-3 border-b border-pos-border p-3 md:grid-cols-[1fr_180px]">
            <Input
              aria-label="Search purchases"
              value={filters.search}
              placeholder="Search supplier or invoice"
              disabled={!canPersist}
              onChange={(event) => {
                setFilters((current) => ({ ...current, search: event.target.value }));
                setOffset(0);
              }}
            />
            <Select
              aria-label="Filter purchase status"
              value={filters.status}
              placeholder="All statuses"
              disabled={!canPersist}
              options={[
                { value: 'draft', label: 'Draft' },
                { value: 'received', label: 'Received' },
                { value: 'cancelled', label: 'Cancelled' },
              ]}
              onChange={(event) => {
                setFilters((current) => ({ ...current, status: event.target.value as '' | PurchaseStatus }));
                setOffset(0);
              }}
            />
          </div>
          {isPreview ? (
            <EmptyState title="Desktop data unavailable" description="Open the desktop app to load purchase history." />
          ) : listError ? (
            <ErrorState title="Purchase history unavailable" message="The purchase list could not be loaded." onRetry={loadList} />
          ) : rows.length === 0 && !listLoading ? (
            <EmptyState title="No purchases yet" description="Create a draft purchase, add supplier lines, then receive it when stock arrives." />
          ) : (
            <div className="custom-scrollbar min-h-0 flex-1 overflow-auto">
              <table className="w-full min-w-[680px] text-left text-sm">
                <thead className="sticky top-0 z-10 bg-pos-panel text-xs uppercase tracking-wide text-pos-muted">
                  <tr>
                    <th className="px-3 py-2 font-medium">Date</th>
                    <th className="px-3 py-2 font-medium">Supplier</th>
                    <th className="px-3 py-2 font-medium">Reference</th>
                    <th className="px-3 py-2 text-right font-medium">Total</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pos-border">
                  {rows.map((row) => (
                    <tr
                      key={row.id}
                      className={`cursor-pointer hover:bg-pos-panel/70 ${selectedId === row.id ? 'bg-pos-panel' : ''}`}
                      onClick={() => {
                        editorModeRef.current = 'view';
                        selectedIdRef.current = row.id;
                        setSelectedId(row.id);
                        setDetail(null);
                        setEditorMode('view');
                        setFormErrors({});
                      }}
                    >
                      <td className="px-3 py-3 text-pos-text">{row.purchaseDate}</td>
                      <td className="px-3 py-3 text-pos-text">{row.supplierName}</td>
                      <td className="px-3 py-3 text-pos-muted">{row.invoiceReference ?? 'No reference'}</td>
                      <td className="px-3 py-3 text-right font-semibold text-pos-text">{formatMinorUnits(row.totalMinor, currencyCode)}</td>
                      <td className="px-3 py-3"><Badge tone={statusTone[row.status]}>{row.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-col gap-3 border-t border-pos-border p-3 text-sm text-pos-muted sm:flex-row sm:items-center sm:justify-between">
            <span>{total === 0 ? 'No records' : `${offset + 1}-${Math.min(offset + limit, total)} of ${total}`}</span>
            <div className="flex items-center gap-2">
              <Select
                aria-label="Purchase page size"
                value={String(limit)}
                options={PURCHASE_PAGE_SIZE_OPTIONS.map((size) => ({ value: String(size), label: `${size} rows` }))}
                onChange={(event) => {
                  setLimit(Number(event.target.value));
                  setOffset(0);
                }}
              />
              <Button disabled={!canPersist || offset === 0 || listLoading} onClick={() => setOffset(Math.max(0, offset - limit))}>Prev</Button>
              <Button disabled={!canPersist || offset + limit >= total || listLoading} onClick={() => setOffset(offset + limit)}>Next</Button>
            </div>
          </div>
        </section>

        <section className="min-h-[520px] rounded-lg border border-pos-border bg-pos-surface p-4">
          {detailError ? (
            <ErrorState title="Purchase unavailable" message="The selected purchase could not be loaded." onRetry={() => loadDetail()} />
          ) : detailLoading ? (
            <div className="flex min-h-64 items-center justify-center text-sm text-pos-muted">Loading purchase...</div>
          ) : editorMode === 'create' || editorMode === 'edit' ? (
            <DraftEditor
              form={form}
              errors={formErrors}
              canPersist={canPersist}
              saving={saving}
              supplierOptions={references.suppliers}
              itemOptions={itemOptions}
              currencyCode={currencyCode}
              previewTotal={previewTotal}
              onCreateSupplier={() => setCreateSupplierOpen(true)}
              onChange={setForm}
              onCancel={() => {
                editorModeRef.current = 'view';
                setEditorMode('view');
                setFormErrors({});
                setForm(detail ? detailToForm(detail) : emptyForm());
              }}
              onSave={saveDraft}
            />
          ) : detail ? (
            <PurchaseDetailPanel
              detail={detail}
              currencyCode={currencyCode}
              busyAction={busyAction}
              onEdit={startEdit}
              onReceive={() => setConfirmReceive(true)}
              onCancel={() => setConfirmCancel(true)}
            />
          ) : (
            <EmptyState
              title="Select or create a purchase"
              description="Draft purchases can be edited until they are received. Received purchases are locked to preserve stock history."
              action={<Button icon={<Plus size={18} />} disabled={!canOpenDraft} onClick={startNew}>New purchase</Button>}
            />
          )}
        </section>
      </div>

      <ConfirmDialog
        open={confirmReceive}
        title="Receive purchase"
        message="Receive this draft and update inventory stock and weighted-average costs? This cannot be edited as a draft afterward."
        confirmLabel="Receive"
        onConfirm={receive}
        onClose={() => setConfirmReceive(false)}
      />
      <ConfirmDialog
        open={confirmCancel}
        title="Cancel purchase"
        message="Cancel this draft purchase? No stock movement will be created."
        confirmLabel="Cancel purchase"
        onConfirm={cancel}
        onClose={() => setConfirmCancel(false)}
      />
      <QuickCreateReferenceDialog
        open={createSupplierOpen}
        kind="suppliers"
        canPersist={canPersist}
        brandOptions={references.brands}
        onClose={() => setCreateSupplierOpen(false)}
        onReferenceCreated={(kind, record) => {
          if (kind === 'suppliers') {
            references.addReference('suppliers', record);
          }
        }}
        onCreated={handleSupplierCreated}
      />
      {toast && <Toast tone={toast.tone} title={toast.title} />}
    </div>
  );
}

function DraftEditor({
  form,
  errors,
  canPersist,
  saving,
  supplierOptions,
  itemOptions,
  currencyCode,
  previewTotal,
  onCreateSupplier,
  onChange,
  onCancel,
  onSave,
}: {
  form: PurchaseForm;
  errors: Record<string, unknown>;
  canPersist: boolean;
  saving: boolean;
  supplierOptions: { value: string; label: string }[];
  itemOptions: { value: string; label: string }[];
  currencyCode: string;
  previewTotal: number;
  onCreateSupplier: () => void;
  onChange: (form: PurchaseForm) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const setField = (field: keyof PurchaseForm, value: string) => onChange({ ...form, [field]: value });
  const selectSupplier = (value: string) => {
    if (isCreateSupplierSelection(value)) {
      onCreateSupplier();
      return;
    }
    setField('supplierId', value);
  };
  const updateLine = (index: number, patch: Partial<LineForm>) =>
    onChange({ ...form, lines: form.lines.map((line, i) => (i === index ? { ...line, ...patch } : line)) });
  const removeLine = (index: number) => onChange({ ...form, lines: form.lines.filter((_, i) => i !== index) });
  const lineErrors = Array.isArray(errors.lineErrors) ? errors.lineErrors : [];
  const supplierError = typeof errors.supplierId === 'string' ? errors.supplierId : undefined;
  const supplierErrorId = supplierError ? 'purchase-supplier-error' : undefined;
  const supplierSelectOptions = buildPurchaseSupplierOptions(supplierOptions);
  const itemEmpty = itemOptions.length === 0;
  const itemSelectDisabled = !canPersist || itemEmpty;

  return (
    <div className="flex h-full flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-pos-text">Draft purchase</h3>
          <p className="text-sm text-pos-muted">Totals are checked in the backend from quantity and unit cost.</p>
        </div>
        <Badge tone="accent">{formatMinorUnits(previewTotal, currencyCode)}</Badge>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <Field error={supplierError} errorId={supplierErrorId}>
          <div className="flex flex-col gap-2">
            <Select
              label="Supplier"
              name="purchaseSupplierId"
              value={form.supplierId}
              placeholder={supplierPlaceholder(supplierOptions)}
              options={supplierSelectOptions}
              disabled={!canPersist}
              onChange={(e) => selectSupplier(e.target.value)}
              aria-invalid={Boolean(supplierError)}
              aria-describedby={supplierErrorId}
            />
            <Button
              variant="secondary"
              type="button"
              icon={<Plus size={16} />}
              disabled={!canPersist}
              onClick={onCreateSupplier}
              className="w-fit"
            >
              Create supplier
            </Button>
            {!canPersist && (
              <p className="text-xs text-pos-muted" role="note">
                Suppliers can only be saved in the desktop application.
              </p>
            )}
          </div>
        </Field>
        <Input label="Purchase date" type="date" value={form.purchaseDate} disabled={!canPersist} onChange={(e) => setField('purchaseDate', e.target.value)} />
        <Input label="Invoice/reference" value={form.invoiceReference} disabled={!canPersist} onChange={(e) => setField('invoiceReference', e.target.value)} />
        <Input label="Notes" value={form.notes} disabled={!canPersist} onChange={(e) => setField('notes', e.target.value)} />
      </div>
      <FormError errors={errors} />
      <div className="custom-scrollbar min-h-0 flex-1 overflow-auto rounded-lg border border-pos-border">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-pos-panel text-xs uppercase tracking-wide text-pos-muted">
            <tr>
              <th className="px-3 py-2 font-medium">Item</th>
              <th className="px-3 py-2 font-medium">Qty</th>
              <th className="px-3 py-2 font-medium">Unit cost</th>
              <th className="px-3 py-2 text-right font-medium">Line total</th>
              <th className="px-3 py-2 font-medium">Notes</th>
              <th className="px-3 py-2"><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pos-border">
            {form.lines.map((line, index) => {
              const cost = majorToMinor(line.unitCostMajor);
              const qty = Number.parseInt(line.quantity, 10);
              const total = cost == null ? null : lineTotalMinor(qty, cost);
              const rowError = lineErrors[index] as Record<string, string> | undefined;
              return (
                <tr key={index}>
                  <td className="px-3 py-2">
                    <Select
                      aria-label={`Line ${index + 1} item`}
                      value={line.itemId}
                      placeholder={purchaseItemPlaceholder(itemOptions)}
                      options={itemOptions}
                      disabled={itemSelectDisabled}
                      onChange={(e) => updateLine(index, { itemId: e.target.value })}
                    />
                    {itemEmpty && canPersist && <p className="mt-1 text-xs text-pos-muted">{EMPTY_PURCHASE_ITEM_MESSAGE}</p>}
                    {rowError?.itemId && <p className="mt-1 text-xs text-pos-danger">{rowError.itemId}</p>}
                  </td>
                  <td className="px-3 py-2"><Input aria-label={`Line ${index + 1} quantity`} value={line.quantity} disabled={!canPersist} onChange={(e) => updateLine(index, { quantity: e.target.value })} /></td>
                  <td className="px-3 py-2"><Input aria-label={`Line ${index + 1} unit cost`} value={line.unitCostMajor} disabled={!canPersist} onChange={(e) => updateLine(index, { unitCostMajor: e.target.value })} /></td>
                  <td className="px-3 py-2 text-right font-semibold text-pos-text">{total == null ? 'Invalid' : formatMinorUnits(total, currencyCode)}</td>
                  <td className="px-3 py-2"><Input aria-label={`Line ${index + 1} notes`} value={line.notes} disabled={!canPersist} onChange={(e) => updateLine(index, { notes: e.target.value })} /></td>
                  <td className="px-3 py-2">
                    <Button variant="ghost" aria-label={`Remove line ${index + 1}`} disabled={!canPersist || form.lines.length === 1} onClick={() => removeLine(index)} icon={<Trash2 size={16} />} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-between">
        <Button variant="secondary" icon={<Plus size={18} />} disabled={!canPersist} onClick={() => onChange({ ...form, lines: [...form.lines, emptyLine()] })}>Add line</Button>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onCancel}>Close</Button>
          <Button variant="primary" icon={<CheckCircle2 size={18} />} disabled={!canPersist || saving} onClick={onSave}>{saving ? 'Saving...' : 'Save draft'}</Button>
        </div>
      </div>
    </div>
  );
}

function PurchaseDetailPanel({
  detail,
  currencyCode,
  busyAction,
  onEdit,
  onReceive,
  onCancel,
}: {
  detail: PurchaseDetail;
  currencyCode: string;
  busyAction: 'receive' | 'cancel' | null;
  onEdit: () => void;
  onReceive: () => void;
  onCancel: () => void;
}) {
  const actions = purchaseDetailActionVisibility(detail.status);
  return (
    <div className="flex h-full flex-col gap-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
        <div>
          <Badge tone={statusTone[detail.status]}>{detail.status}</Badge>
          <h3 className="mt-2 text-xl font-semibold text-pos-text">{detail.supplierName}</h3>
          <p className="text-sm text-pos-muted">{detail.purchaseDate} · {detail.invoiceReference ?? 'No reference'}</p>
        </div>
        <div className="text-right">
          <p className="text-xs uppercase tracking-wide text-pos-muted">Total</p>
          <p className="text-2xl font-semibold text-pos-text">{formatMinorUnits(detail.totalMinor, currencyCode)}</p>
        </div>
      </div>
      {detail.notes && <p className="rounded-lg border border-pos-border bg-pos-ink p-3 text-sm text-pos-muted">{detail.notes}</p>}
      <div className="custom-scrollbar min-h-0 flex-1 overflow-auto rounded-lg border border-pos-border">
        <table className="w-full min-w-[620px] text-left text-sm">
          <thead className="bg-pos-panel text-xs uppercase tracking-wide text-pos-muted">
            <tr>
              <th className="px-3 py-2 font-medium">Item</th>
              <th className="px-3 py-2 text-right font-medium">Qty</th>
              <th className="px-3 py-2 text-right font-medium">Cost</th>
              <th className="px-3 py-2 text-right font-medium">Line total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pos-border">
            {detail.lines.map((line) => (
              <tr key={line.id}>
                <td className="px-3 py-3 text-pos-text">{line.itemSku} · {line.itemName}</td>
                <td className="px-3 py-3 text-right text-pos-text">{line.quantity}</td>
                <td className="px-3 py-3 text-right text-pos-muted">{formatMinorUnits(line.unitCostMinor, currencyCode)}</td>
                <td className="px-3 py-3 text-right font-semibold text-pos-text">{formatMinorUnits(line.lineTotalMinor, currencyCode)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(actions.showEdit || actions.showCancel || actions.showReceive) && (
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          {actions.showEdit && <Button variant="secondary" disabled={Boolean(busyAction)} onClick={onEdit}>Edit draft</Button>}
          {actions.showCancel && <Button variant="danger" icon={<XCircle size={18} />} disabled={Boolean(busyAction)} onClick={onCancel}>{busyAction === 'cancel' ? 'Cancelling...' : 'Cancel draft'}</Button>}
          {actions.showReceive && <Button variant="success" icon={<PackageCheck size={18} />} disabled={Boolean(busyAction)} onClick={onReceive}>{busyAction === 'receive' ? 'Receiving...' : 'Receive stock'}</Button>}
        </div>
      )}
    </div>
  );
}

function FormError({ errors }: { errors: Record<string, unknown> }) {
  const messages = [
    errors.supplierId,
    errors.purchaseDate,
    errors.lines,
  ].filter(Boolean) as string[];
  if (messages.length === 0) return null;
  return (
    <div role="alert" className="rounded-lg border border-pos-danger/35 bg-pos-danger/10 p-3 text-sm text-pos-danger">
      {messages.join(' ')}
    </div>
  );
}

function detailToForm(detail: PurchaseDetail): PurchaseForm {
  return {
    supplierId: String(detail.supplierId),
    invoiceReference: detail.invoiceReference ?? '',
    purchaseDate: validatePurchaseDate(detail.purchaseDate) ?? todayIso(),
    notes: detail.notes ?? '',
    lines: detail.lines.map((line) => ({
      itemId: String(line.itemId),
      quantity: String(line.quantity),
      unitCostMajor: minorToMajor(line.unitCostMinor) ?? '0.00',
      notes: line.notes ?? '',
    })),
  };
}
