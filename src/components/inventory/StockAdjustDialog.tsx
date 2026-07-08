import { useEffect, useState } from 'react';
import { Button, Dialog, Input, Select } from '../ui';
import { Field } from './Field';
import {
  inventoryClient,
  type AdjustmentReasonValue,
  type ItemListRow,
  type StockAdjustmentResult,
} from '../../lib/inventoryClient';
import type { ClientError } from '../../lib/tauriClient';
import {
  ADJUSTMENT_REASONS,
  previewResultingQuantity,
  validateStockAdjustment,
} from '../../lib/inventoryClientCore.mjs';

interface StockAdjustDialogProps {
  open: boolean;
  item: ItemListRow | null;
  canPersist: boolean;
  onClose: () => void;
  onAdjusted: (result: StockAdjustmentResult) => void;
}

type FieldErrors = Partial<Record<string, string>>;

const REASON_OPTIONS = ADJUSTMENT_REASONS.map((reason: { value: string; label: string }) => ({
  value: reason.value,
  label: reason.label,
}));

/**
 * Manual stock-adjustment dialog. Enforces the same rules as the backend before
 * any invoke (tracked/non-service only, non-zero delta, sign per reason,
 * non-negative resulting balance), shows a live resulting-quantity preview and a
 * confirmation step, and reports success only after the transaction commits.
 */
export function StockAdjustDialog({ open, item, canPersist, onClose, onAdjusted }: StockAdjustDialogProps) {
  const [reason, setReason] = useState<string>(ADJUSTMENT_REASONS[0].value);
  const [quantityDelta, setQuantityDelta] = useState('');
  const [note, setNote] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (open) {
      setReason(ADJUSTMENT_REASONS[0].value);
      setQuantityDelta('');
      setNote('');
      setFieldErrors({});
      setBanner(null);
      setConfirming(false);
    }
  }, [open]);

  if (!item) {
    return null;
  }

  const current = item.onHandQuantity;
  const preview = previewResultingQuantity(current, quantityDelta);

  const runValidation = (): {
    valid: boolean;
    errors: FieldErrors;
    request?: { quantityDelta: number; reason: string; note: string | null };
  } =>
    validateStockAdjustment({
      reason,
      quantityDelta,
      currentQuantity: current,
      trackStock: item.trackStock,
      isService: item.isService,
      note,
    }) as {
      valid: boolean;
      errors: FieldErrors;
      request?: { quantityDelta: number; reason: string; note: string | null };
    };

  const handleReview = () => {
    setBanner(null);
    const validation = runValidation();
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      return;
    }
    setFieldErrors({});
    setConfirming(true);
  };

  const handleConfirm = async () => {
    if (saving || !canPersist) {
      return;
    }
    const validation = runValidation();
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      setConfirming(false);
      return;
    }
    setSaving(true);
    setBanner(null);
    try {
      const request = validation.request;
      if (!request) {
        setSaving(false);
        return;
      }
      const result = await inventoryClient.items.adjustStock({
        itemId: item.id,
        quantityDelta: request.quantityDelta,
        reason: request.reason as AdjustmentReasonValue,
        note: request.note,
      });
      onAdjusted(result);
    } catch (error) {
      const clientError = error as ClientError;
      setBanner(
        clientError.code === 'validation_error'
          ? 'The adjustment was rejected. Check the quantity, sign, and resulting balance.'
          : clientError.message,
      );
      setConfirming(false);
    } finally {
      setSaving(false);
    }
  };

  const errorId = (field: string) => (fieldErrors[field] ? `adjust-${field}-error` : undefined);
  const disabled = !canPersist || saving;

  return (
    <Dialog
      open={open}
      title={`Adjust stock — ${item.name}`}
      onClose={onClose}
      footer={
        <div className="flex items-center justify-end gap-3">
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          {confirming ? (
            <Button variant="success" onClick={handleConfirm} disabled={disabled}>
              {saving ? 'Applying…' : 'Confirm adjustment'}
            </Button>
          ) : (
            <Button variant="primary" onClick={handleReview} disabled={disabled}>
              Review
            </Button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {banner && (
          <div role="alert" className="rounded-lg border border-pos-danger/35 bg-pos-danger/5 p-3 text-sm text-pos-text">
            {banner}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <div className="text-xs font-medium text-pos-muted">Current quantity</div>
            <div className="mt-0.5 text-lg font-semibold tabular-nums text-pos-text">{current}</div>
          </div>
          <div>
            <div className="text-xs font-medium text-pos-muted">Resulting quantity</div>
            <div
              className={`mt-0.5 text-lg font-semibold tabular-nums ${
                preview !== null && preview < 0 ? 'text-pos-danger' : 'text-pos-text'
              }`}
              aria-live="polite"
            >
              {preview === null ? '—' : preview}
            </div>
          </div>
        </div>

        <fieldset disabled={disabled || confirming} className="contents">
          <Field error={fieldErrors.item}>
            <Select
              label="Reason"
              name="reason"
              value={reason}
              options={REASON_OPTIONS}
              onChange={(e) => {
                setReason(e.target.value);
                setFieldErrors({});
                setBanner(null);
              }}
            />
          </Field>

          <Field error={fieldErrors.quantityDelta} errorId={errorId('quantityDelta')}>
            <Input
              label="Quantity change (use a negative number to reduce)"
              name="quantityDelta"
              value={quantityDelta}
              onChange={(e) => {
                setQuantityDelta(e.target.value);
                setFieldErrors((current) => ({ ...current, quantityDelta: undefined }));
                setBanner(null);
              }}
              inputMode="numeric"
              placeholder="e.g. 5 or -2"
              aria-invalid={Boolean(fieldErrors.quantityDelta)}
              aria-describedby={errorId('quantityDelta')}
              autoComplete="off"
            />
          </Field>

          <Field>
            <label className="flex w-full flex-col gap-2 text-sm font-medium text-pos-muted">
              <span>Note (optional)</span>
              <textarea
                name="note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={2}
                className="min-h-16 rounded-lg border border-pos-border bg-pos-ink px-3 py-2 text-sm text-pos-text placeholder:text-pos-muted/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus disabled:cursor-not-allowed disabled:opacity-55"
              />
            </label>
          </Field>
        </fieldset>

        {confirming && (
          <p className="rounded-lg border border-pos-warning/35 bg-pos-warning/10 p-3 text-sm text-pos-text">
            Confirm changing stock from <strong>{current}</strong> to <strong>{preview}</strong>. This records an
            audited stock movement.
          </p>
        )}
      </div>
    </Dialog>
  );
}
