import { useEffect, useMemo, useState } from 'react';
import { Plus, Save } from 'lucide-react';
import { Button, Drawer, Input, Select } from '../ui';
import { Field } from './Field';
import { QuickCreateReferenceDialog, type QuickCreateKind } from './QuickCreateReferenceDialog';
import type { ReferenceOptions } from './useReferenceOptions';
import {
  inventoryClient,
  type CreateItemRequest,
  type DeviceModel,
  type ItemDetail,
  type ItemListRow,
  type UpdateItemRequest,
} from '../../lib/inventoryClient';
import type { ClientError } from '../../lib/tauriClient';
import {
  emptyItemFormValues,
  itemDetailToFormValues,
  submitEntity,
  validateItemForm,
} from '../../lib/inventoryClientCore.mjs';
import {
  applyCreatedReferenceToForm,
  buildReferenceSelectOptions,
  isQuickCreateSelection,
  referencePlaceholder,
} from '../../lib/quickCreateReferenceCore.mjs';

type FormValues = {
  name: string;
  sku: string;
  barcode: string;
  brandId: string;
  categoryId: string;
  partTypeId: string;
  primarySupplierId: string;
  compatibleDeviceModelIds: number[];
  description: string;
  imagePath: string;
  salePriceMajor: string;
  averageCostMajor: string;
  openingStock: string;
  reorderThreshold: string;
  trackStock: boolean;
  isService: boolean;
};
type FieldErrors = Partial<Record<string, string>>;

/** Item-form field cleared when a given reference kind is quick-created. */
const quickCreateFieldByKind: Record<QuickCreateKind, string> = {
  categories: 'categoryId',
  brands: 'brandId',
  partTypes: 'partTypeId',
  suppliers: 'primarySupplierId',
  deviceModels: 'compatibleDeviceModelIds',
};

interface ItemFormDrawerProps {
  open: boolean;
  /** The row being edited, or null when creating. */
  editing: ItemListRow | null;
  references: ReferenceOptions;
  canPersist: boolean;
  onClose: () => void;
  onSaved: (detail: ItemDetail) => void;
}

/** Map a backend ClientError code to a human sentence for the form banner. */
const bannerFor = (error: ClientError): string => {
  switch (error.code) {
    case 'conflict':
      return 'That SKU or barcode is already in use by another item.';
    case 'validation_error':
      return 'Some fields are invalid. Please review and try again.';
    case 'not_found':
      return 'A selected brand, category, part type, supplier, or model no longer exists.';
    default:
      return error.message;
  }
};

/**
 * Accessible create/edit item drawer. Loads the full item detail on edit (so
 * existing compatibility selections populate), keeps entered values after a
 * failed save, prevents duplicate submission, and reports success only after the
 * backend confirms. Stock is never edited here — opening stock exists on create
 * only.
 */
export function ItemFormDrawer({
  open,
  editing,
  references,
  canPersist,
  onClose,
  onSaved,
}: ItemFormDrawerProps) {
  const mode = editing ? 'edit' : 'create';
  const [values, setValues] = useState<FormValues>({ ...emptyItemFormValues });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [quickCreateKind, setQuickCreateKind] = useState<QuickCreateKind | null>(null);

  // Seed the form when opened. On edit, fetch the confirmed detail so
  // compatibility and reference ids load explicitly (never inferred from labels).
  useEffect(() => {
    if (!open) {
      return;
    }
    setFieldErrors({});
    setBanner(null);
    if (!editing) {
      setValues({ ...emptyItemFormValues });
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    setValues(itemDetailToFormValues({ item: editing, compatibleDeviceModelIds: [] }));
    inventoryClient.items
      .get(editing.id)
      .then((detail) => {
        if (!cancelled) {
          setValues(itemDetailToFormValues(detail));
        }
      })
      .catch((error: ClientError) => {
        if (!cancelled) {
          setBanner(bannerFor(error));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingDetail(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, editing]);

  // Device-model options relevant to the chosen brand (falls back to all when no
  // brand is selected), plus any already-selected models so edits never lose a
  // compatibility whose brand differs.
  const modelOptions = useMemo(() => {
    const brandId = Number(values.brandId);
    const selected = new Set(values.compatibleDeviceModelIds);
    return references.deviceModels
      .filter((model) => selected.has(model.id) || !brandId || model.brandId === brandId)
      .map((model) => ({ id: model.id, name: model.name }));
  }, [references.deviceModels, values.brandId, values.compatibleDeviceModelIds]);

  const update = <K extends keyof FormValues>(field: K, value: FormValues[K]) => {
    setValues((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => {
      if (!current[field as string]) {
        return current;
      }
      const next = { ...current };
      delete next[field as string];
      return next;
    });
    setBanner(null);
  };

  const toggleModel = (id: number) => {
    setValues((current) => {
      const has = current.compatibleDeviceModelIds.includes(id);
      return {
        ...current,
        compatibleDeviceModelIds: has
          ? current.compatibleDeviceModelIds.filter((value) => value !== id)
          : [...current.compatibleDeviceModelIds, id],
      };
    });
    setBanner(null);
  };

  // A reference select changed. Selecting the "+ Create …" sentinel opens the
  // quick-create dialog instead of writing a value; any real id is stored as-is.
  const onReferenceSelect = (field: keyof FormValues, kind: QuickCreateKind, value: string) => {
    if (isQuickCreateSelection(value)) {
      setQuickCreateKind(kind);
      return;
    }
    update(field, value as FormValues[typeof field]);
  };

  // A quick-create dialog confirmed a new record: keep every other item-form
  // value, add the record to the live options, and select it. The parent drawer
  // is never closed by opening or resolving the dialog.
  const handleReferenceCreated = (kind: QuickCreateKind, record: { id: number; name: string }) => {
    if (kind === 'deviceModels') {
      references.addDeviceModel(record as unknown as DeviceModel);
    } else {
      references.addReference(kind, record);
    }
  };

  const handleQuickCreated = (kind: QuickCreateKind, record: { id: number; name: string }) => {
    setValues((current) => applyCreatedReferenceToForm(current, kind, record));
    setFieldErrors((current) => {
      const next = { ...current };
      delete next[quickCreateFieldByKind[kind]];
      return next;
    });
    setBanner(null);
    setQuickCreateKind(null);
    references.reload();
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBanner(null);
    setSaving(true);

    const result = await submitEntity({
      canPersist,
      saving: false,
      values,
      validate: (formValues: FormValues) => validateItemForm(formValues, mode),
      perform: (request: CreateItemRequest | UpdateItemRequest) =>
        editing
          ? inventoryClient.items.update(editing.id, request as UpdateItemRequest)
          : inventoryClient.items.create(request as CreateItemRequest),
    });

    switch (result.status) {
      case 'saved':
        onSaved(result.record as ItemDetail);
        break;
      case 'invalid':
        setFieldErrors(result.errors);
        break;
      case 'error':
        setBanner(bannerFor(result.error as ClientError));
        break;
      default:
        break;
    }
    setSaving(false);
  };

  const errorId = (field: string) => (fieldErrors[field] ? `item-${field}-error` : undefined);
  const disabled = !canPersist || saving;

  return (
    <Drawer
      open={open}
      title={editing ? 'Edit item' : 'New item'}
      description={
        canPersist
          ? 'Item details are validated and persisted by the desktop database.'
          : 'Browser preview — saving is disabled here.'
      }
      onClose={onClose}
      footer={
        <div className="flex items-center justify-end gap-3">
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon={<Save size={16} />}
            disabled={disabled}
            onClick={() => {
              const form = document.getElementById('item-form') as HTMLFormElement | null;
              form?.requestSubmit();
            }}
          >
            {saving ? 'Saving…' : editing ? 'Save changes' : 'Create item'}
          </Button>
        </div>
      }
    >
      <form id="item-form" onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        {banner && (
          <div role="alert" className="rounded-lg border border-pos-danger/35 bg-pos-danger/5 p-3 text-sm text-pos-text">
            {banner}
          </div>
        )}
        {loadingDetail && <p className="text-sm text-pos-muted">Loading item details…</p>}

        <fieldset disabled={disabled} className="contents">
          <Field error={fieldErrors.name} errorId={errorId('name')}>
            <Input
              label="Name"
              name="name"
              value={values.name}
              onChange={(e) => update('name', e.target.value)}
              aria-invalid={Boolean(fieldErrors.name)}
              aria-describedby={errorId('name')}
              autoComplete="off"
            />
          </Field>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field error={fieldErrors.sku} errorId={errorId('sku')}>
              <Input
                label="SKU"
                name="sku"
                value={values.sku}
                onChange={(e) => update('sku', e.target.value)}
                aria-invalid={Boolean(fieldErrors.sku)}
                aria-describedby={errorId('sku')}
                autoComplete="off"
              />
            </Field>
            <Field>
              <Input
                label="Barcode (optional)"
                name="barcode"
                value={values.barcode}
                onChange={(e) => update('barcode', e.target.value)}
                autoComplete="off"
              />
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field error={fieldErrors.categoryId} errorId={errorId('categoryId')}>
              <Select
                label="Category"
                name="categoryId"
                value={values.categoryId}
                placeholder={referencePlaceholder('categories', {
                  isEmpty: references.categories.length === 0,
                })}
                options={buildReferenceSelectOptions(references.categories, 'categories')}
                onChange={(e) => onReferenceSelect('categoryId', 'categories', e.target.value)}
                aria-invalid={Boolean(fieldErrors.categoryId)}
                aria-describedby={errorId('categoryId')}
              />
            </Field>
            <Field error={fieldErrors.brandId} errorId={errorId('brandId')}>
              <Select
                label="Brand (optional)"
                name="brandId"
                value={values.brandId}
                placeholder={referencePlaceholder('brands', {
                  isEmpty: references.brands.length === 0,
                })}
                options={buildReferenceSelectOptions(references.brands, 'brands')}
                onChange={(e) => onReferenceSelect('brandId', 'brands', e.target.value)}
              />
            </Field>
            <Field error={fieldErrors.partTypeId} errorId={errorId('partTypeId')}>
              <Select
                label="Part type (optional)"
                name="partTypeId"
                value={values.partTypeId}
                placeholder={referencePlaceholder('partTypes', {
                  isEmpty: references.partTypes.length === 0,
                })}
                options={buildReferenceSelectOptions(references.partTypes, 'partTypes')}
                onChange={(e) => onReferenceSelect('partTypeId', 'partTypes', e.target.value)}
              />
            </Field>
            <Field error={fieldErrors.primarySupplierId} errorId={errorId('primarySupplierId')}>
              <Select
                label="Primary supplier (optional)"
                name="primarySupplierId"
                value={values.primarySupplierId}
                placeholder={referencePlaceholder('suppliers', {
                  isEmpty: references.suppliers.length === 0,
                })}
                options={buildReferenceSelectOptions(references.suppliers, 'suppliers')}
                onChange={(e) => onReferenceSelect('primarySupplierId', 'suppliers', e.target.value)}
              />
            </Field>
          </div>

          <fieldset className="rounded-lg border border-pos-border p-3">
            <div className="flex items-center justify-between gap-3">
              <legend className="px-1 text-sm font-medium text-pos-muted">Compatible device models</legend>
              <Button
                variant="ghost"
                type="button"
                icon={<Plus size={14} />}
                disabled={disabled}
                onClick={() => setQuickCreateKind('deviceModels')}
                className="min-h-8 px-2 py-1 text-xs"
              >
                Create device model
              </Button>
            </div>
            {modelOptions.length === 0 ? (
              <p className="text-sm text-pos-muted">
                {references.deviceModels.length === 0
                  ? 'No device models yet — use “Create device model” to add one.'
                  : 'No models for the selected brand. Use “Create device model” to add one.'}
              </p>
            ) : (
              <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
                {modelOptions.map((model) => {
                  const checked = values.compatibleDeviceModelIds.includes(model.id);
                  return (
                    <label
                      key={model.id}
                      className="inline-flex items-center gap-2 rounded-lg border border-pos-border bg-pos-ink px-2.5 py-1.5 text-sm text-pos-text"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleModel(model.id)}
                        className="h-4 w-4 rounded border-pos-border bg-pos-ink text-pos-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus"
                      />
                      {model.name}
                    </label>
                  );
                })}
              </div>
            )}
            {fieldErrors.compatibleDeviceModelIds && (
              <p className="mt-2 text-xs font-medium text-pos-danger" role="alert">
                {fieldErrors.compatibleDeviceModelIds}
              </p>
            )}
          </fieldset>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field error={fieldErrors.salePriceMajor} errorId={errorId('salePriceMajor')}>
              <Input
                label="Sale price"
                name="salePriceMajor"
                value={values.salePriceMajor}
                onChange={(e) => update('salePriceMajor', e.target.value)}
                inputMode="decimal"
                placeholder="0.00"
                aria-invalid={Boolean(fieldErrors.salePriceMajor)}
                aria-describedby={errorId('salePriceMajor')}
                autoComplete="off"
              />
            </Field>
            <Field error={fieldErrors.averageCostMajor} errorId={errorId('averageCostMajor')}>
              <Input
                label="Average cost"
                name="averageCostMajor"
                value={values.averageCostMajor}
                onChange={(e) => update('averageCostMajor', e.target.value)}
                inputMode="decimal"
                placeholder="0.00"
                aria-invalid={Boolean(fieldErrors.averageCostMajor)}
                aria-describedby={errorId('averageCostMajor')}
                autoComplete="off"
              />
            </Field>
            <Field error={fieldErrors.reorderThreshold} errorId={errorId('reorderThreshold')}>
              <Input
                label="Reorder threshold"
                name="reorderThreshold"
                value={values.reorderThreshold}
                onChange={(e) => update('reorderThreshold', e.target.value)}
                inputMode="numeric"
                aria-invalid={Boolean(fieldErrors.reorderThreshold)}
                aria-describedby={errorId('reorderThreshold')}
                autoComplete="off"
              />
            </Field>
            {!editing && (
              <Field error={fieldErrors.openingStock} errorId={errorId('openingStock')}>
                <Input
                  label="Opening stock"
                  name="openingStock"
                  value={values.openingStock}
                  onChange={(e) => update('openingStock', e.target.value)}
                  inputMode="numeric"
                  placeholder="0"
                  disabled={disabled || values.isService || !values.trackStock}
                  aria-invalid={Boolean(fieldErrors.openingStock)}
                  aria-describedby={errorId('openingStock')}
                  autoComplete="off"
                />
              </Field>
            )}
          </div>

          <div className="flex flex-wrap gap-6">
            <label className="flex items-center gap-2 text-sm font-medium text-pos-text">
              <input
                type="checkbox"
                checked={values.trackStock}
                onChange={(e) => update('trackStock', e.target.checked)}
                className="h-4 w-4 rounded border-pos-border bg-pos-ink text-pos-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus"
              />
              Track stock
            </label>
            <label className="flex items-center gap-2 text-sm font-medium text-pos-text">
              <input
                type="checkbox"
                checked={values.isService}
                onChange={(e) => update('isService', e.target.checked)}
                className="h-4 w-4 rounded border-pos-border bg-pos-ink text-pos-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus"
              />
              Service item
            </label>
          </div>

          <Field>
            <label className="flex w-full flex-col gap-2 text-sm font-medium text-pos-muted">
              <span>Description (optional)</span>
              <textarea
                name="description"
                value={values.description}
                onChange={(e) => update('description', e.target.value)}
                rows={3}
                className="min-h-20 rounded-lg border border-pos-border bg-pos-ink px-3 py-2 text-sm text-pos-text placeholder:text-pos-muted/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus disabled:cursor-not-allowed disabled:opacity-55"
              />
            </label>
          </Field>

          <Field>
            <Input
              label="Image path (optional)"
              name="imagePath"
              value={values.imagePath}
              onChange={(e) => update('imagePath', e.target.value)}
              placeholder="Local image reference"
              autoComplete="off"
            />
          </Field>
        </fieldset>
      </form>

      <QuickCreateReferenceDialog
        open={quickCreateKind !== null}
        kind={quickCreateKind ?? 'categories'}
        canPersist={canPersist}
        brandOptions={references.brands}
        itemFormBrandId={values.brandId}
        onClose={() => setQuickCreateKind(null)}
        onReferenceCreated={handleReferenceCreated}
        onCreated={(record) => {
          if (quickCreateKind) {
            handleQuickCreated(quickCreateKind, record);
          }
        }}
      />
    </Drawer>
  );
}
