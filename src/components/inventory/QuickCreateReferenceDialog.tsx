import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { Button, Input, Select, type SelectOption } from '../ui';
import { Field } from './Field';
import { inventoryClient } from '../../lib/inventoryClient';
import type { ClientError } from '../../lib/tauriClient';
import {
  QUICK_CREATE_OPTION_VALUE,
  buildReferenceSelectOptions,
  isQuickCreateSelection,
  mergeReferenceOption,
  quickCreateConfig,
  referencePlaceholder,
  resolveDeviceModelInitialBrand,
  seedQuickCreateValues,
  submitQuickCreate,
} from '../../lib/quickCreateReferenceCore.mjs';

export type QuickCreateKind =
  | 'categories'
  | 'brands'
  | 'partTypes'
  | 'suppliers'
  | 'deviceModels';

interface CreatedRecord {
  id: number;
  name: string;
}

interface QuickCreateReferenceDialogProps {
  open: boolean;
  kind: QuickCreateKind;
  canPersist: boolean;
  /** Active brands, used to populate (and preselect) the device-model brand field. */
  brandOptions: SelectOption[];
  /** The item-form brand id, preselected when creating a device model. */
  itemFormBrandId?: string;
  /** Nesting depth guard; the device-model brand field may open one nested brand dialog. */
  depth?: number;
  onClose: () => void;
  /** Confirmed record; the parent selects it into the item form. */
  onCreated: (record: CreatedRecord) => void;
  /** Any reference created (including a nested brand) so the parent can refresh options. */
  onReferenceCreated?: (kind: QuickCreateKind, record: CreatedRecord) => void;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

const bannerFor = (error: ClientError, singular: string): string => {
  switch (error.code) {
    case 'conflict':
      return `A ${singular} with that name already exists. Choose a different name.`;
    case 'validation_error':
      return 'Please correct the highlighted fields.';
    case 'unavailable':
      return 'Reference data can only be saved in the desktop application.';
    default:
      return error.message;
  }
};

/**
 * One reusable inline quick-create dialog for every reference kind (category,
 * brand, part type, supplier, device model). Opened from a select inside the
 * item form, it persists a new record through the existing typed client, waits
 * for confirmed backend success, then hands the record back so the item form
 * selects it — without ever closing the parent drawer or touching its other
 * values. Escape closes only this dialog; focus is trapped while open and
 * restored to the originating control on close.
 */
export function QuickCreateReferenceDialog({
  open,
  kind,
  canPersist,
  brandOptions,
  itemFormBrandId,
  depth = 0,
  onClose,
  onCreated,
  onReferenceCreated,
}: QuickCreateReferenceDialogProps) {
  const config = quickCreateConfig(kind);

  const [values, setValues] = useState<Record<string, string>>(
    () => seedQuickCreateValues(kind) as Record<string, string>,
  );
  const [brandId, setBrandId] = useState('');
  const [localBrandOptions, setLocalBrandOptions] = useState<SelectOption[]>(brandOptions);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [nestedBrandOpen, setNestedBrandOpen] = useState(false);

  const panelRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const titleId = `quick-create-${kind}-${depth}-title`;

  // Seed fresh state each time the dialog opens; preserve nothing from a prior run.
  useEffect(() => {
    if (!open) {
      return;
    }
    setValues(seedQuickCreateValues(kind) as Record<string, string>);
    setBrandId(config.hasBrand ? resolveDeviceModelInitialBrand(itemFormBrandId) : '');
    setLocalBrandOptions(brandOptions);
    setFieldErrors({});
    setBanner(null);
    setSaving(false);
    setNestedBrandOpen(false);
  }, [open, kind, config.hasBrand, itemFormBrandId, brandOptions]);

  // Focus the first field on open; restore focus to the originating control on close.
  useEffect(() => {
    if (!open) {
      return;
    }
    restoreRef.current = document.activeElement as HTMLElement | null;
    const first = panelRef.current?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panelRef.current)?.focus();
    return () => {
      restoreRef.current?.focus?.();
    };
  }, [open]);

  // Escape closes only this dialog (never the parent drawer) and Tab is trapped
  // inside the panel. A capture-phase listener with stopImmediatePropagation runs
  // before the drawer's own document handler. When a nested brand dialog is open,
  // this instance ignores keys so the nested dialog handles them first.
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (nestedBrandOpen) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab') {
        return;
      }
      const panel = panelRef.current;
      if (!panel) {
        return;
      }
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusable.length === 0) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      const firstEl = focusable[0];
      const lastEl = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && active === firstEl) {
        event.preventDefault();
        event.stopImmediatePropagation();
        lastEl.focus();
      } else if (!event.shiftKey && active === lastEl) {
        event.preventDefault();
        event.stopImmediatePropagation();
        firstEl.focus();
      } else if (!panel.contains(active as Node)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        firstEl.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [open, nestedBrandOpen, onClose]);

  const brandSelectOptions = useMemo(
    () => buildReferenceSelectOptions(localBrandOptions, 'brands'),
    [localBrandOptions],
  );

  const setField = (name: string, value: string) => {
    setValues((current) => ({ ...current, [name]: value }));
    setFieldErrors((current) => ({ ...current, [name]: undefined }));
    setBanner(null);
  };

  const formValues = useMemo(
    () => (config.hasBrand ? { ...values, brandId } : values),
    [config.hasBrand, values, brandId],
  );

  const submit = useCallback(async () => {
    setBanner(null);
    setSaving(true);
    const result = await submitQuickCreate({
      canPersist,
      saving: false,
      values: formValues,
      kind,
      client: inventoryClient,
    });
    switch (result.status) {
      case 'saved': {
        const record = result.record as CreatedRecord;
        onReferenceCreated?.(kind, record);
        onCreated(record);
        break;
      }
      case 'invalid':
        setFieldErrors(result.errors as Record<string, string>);
        break;
      case 'error':
        setBanner(bannerFor(result.error as ClientError, config.singular));
        break;
      default:
        // Blocked (browser preview / duplicate submit): never a false success.
        break;
    }
    setSaving(false);
  }, [canPersist, formValues, kind, onCreated, onReferenceCreated, config.singular]);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !canPersist) {
      return;
    }
    void submit();
  };

  const handleBrandChange = (value: string) => {
    if (isQuickCreateSelection(value)) {
      setNestedBrandOpen(true);
      return;
    }
    setBrandId(value);
    setFieldErrors((current) => ({ ...current, brandId: undefined }));
    setBanner(null);
  };

  if (!open) {
    return null;
  }

  const submitDisabled = !canPersist || saving;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
      role="presentation"
      onMouseDown={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-lg border border-pos-border bg-pos-surface shadow-xl outline-none motion-safe:transition-transform"
      >
        <form onSubmit={handleSubmit} className="flex flex-col" noValidate>
          <div className="border-b border-pos-border px-5 py-4">
            <h2 id={titleId} className="text-lg font-semibold text-pos-text">
              {config.dialogTitle}
            </h2>
          </div>

          <div className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto p-5">
            {!canPersist && (
              <p
                role="note"
                className="rounded-lg border border-pos-warning/35 bg-pos-warning/10 p-3 text-sm text-pos-text"
              >
                Reference data can only be saved in the desktop application. Creating is disabled in
                the browser preview.
              </p>
            )}

            {banner && (
              <div
                role="alert"
                className="rounded-lg border border-pos-danger/35 bg-pos-danger/5 p-3 text-sm text-pos-text"
              >
                {banner}
              </div>
            )}

            <fieldset disabled={submitDisabled} className="contents">
              {config.hasBrand && (
                <Field error={fieldErrors.brandId}>
                  <Select
                    label="Brand"
                    name="brandId"
                    value={brandId}
                    placeholder={referencePlaceholder('brands', {
                      isEmpty: localBrandOptions.length === 0,
                    })}
                    options={brandSelectOptions}
                    onChange={(event) => handleBrandChange(event.target.value)}
                    aria-invalid={Boolean(fieldErrors.brandId)}
                  />
                </Field>
              )}

              {config.textFields.map((field) => (
                <Field key={field.name} error={fieldErrors[field.name]}>
                  <Input
                    label={field.label}
                    name={field.name}
                    value={values[field.name] ?? ''}
                    onChange={(event) => setField(field.name, event.target.value)}
                    aria-invalid={Boolean(fieldErrors[field.name])}
                    autoComplete="off"
                  />
                </Field>
              ))}
            </fieldset>
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-pos-border bg-pos-ink px-5 py-4">
            <Button variant="ghost" onClick={onClose} disabled={saving} type="button">
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              disabled={submitDisabled}
              icon={saving ? <Loader2 size={16} className="motion-safe:animate-spin" /> : <Plus size={16} />}
            >
              {saving ? 'Saving…' : config.dialogTitle}
            </Button>
          </div>
        </form>
      </div>

      {/* One nested level: create a brand for a device model without losing the
          model fields already entered. */}
      {config.hasBrand && depth === 0 && (
        <QuickCreateReferenceDialog
          open={nestedBrandOpen}
          kind="brands"
          canPersist={canPersist}
          brandOptions={localBrandOptions}
          depth={depth + 1}
          onClose={() => setNestedBrandOpen(false)}
          onCreated={(record) => {
            setLocalBrandOptions((current) => mergeReferenceOption(current, record));
            setBrandId(String(record.id));
            setFieldErrors((current) => ({ ...current, brandId: undefined }));
            setNestedBrandOpen(false);
          }}
          onReferenceCreated={onReferenceCreated}
        />
      )}
    </div>
  );
}
