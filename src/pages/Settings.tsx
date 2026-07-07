import { useEffect, useState } from 'react';
import { Building2, Info, Receipt, Save } from 'lucide-react';
import { Badge, Button, ErrorState, Input, LoadingState, Toast } from '../components/ui';
import { useAppInit } from '../app/AppInitProvider';
import { tauriClient, type ClientError } from '../lib/tauriClient';
import {
  SETTINGS_FORM_MODE,
  deriveSettingsFormMode,
  emptyStoreSettingsFormValues,
  storeSettingsToFormValues,
  submitStoreSettings,
} from '../lib/storeSettingsFormCore.mjs';

type FormValues = ReturnType<typeof storeSettingsToFormValues>;
type FieldErrors = Partial<Record<keyof FormValues, string>>;

export function Settings() {
  const { status, data, retry, applyStoreSettings } = useAppInit();
  const mode = deriveSettingsFormMode({ status });
  const settings = data?.storeSettings ?? null;

  const [values, setValues] = useState<FormValues>(() =>
    settings ? storeSettingsToFormValues(settings) : { ...emptyStoreSettingsFormValues },
  );
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [backendError, setBackendError] = useState<ClientError | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  // Re-seed the form whenever confirmed backend settings arrive or change
  // (including after a successful save, which refreshes the provider data).
  useEffect(() => {
    if (settings) {
      setValues(storeSettingsToFormValues(settings));
    }
  }, [settings]);

  if (mode === SETTINGS_FORM_MODE.loading) {
    return (
      <div className="mx-auto w-full max-w-4xl pb-10">
        <LoadingState label="Loading store settings" />
      </div>
    );
  }

  if (mode === SETTINGS_FORM_MODE.error) {
    return (
      <div className="mx-auto w-full max-w-4xl pb-10">
        <ErrorState
          title="Store settings unavailable"
          message="The local database could not be reached. Please try again."
          onRetry={retry}
        />
      </div>
    );
  }

  const isPreview = mode === SETTINGS_FORM_MODE.preview;
  const canPersist = mode === SETTINGS_FORM_MODE.ready;

  const clearTransientState = () => {
    setBackendError(null);
    setSaved(false);
  };

  const updateField = <K extends keyof FormValues>(field: K, value: FormValues[K]) => {
    setValues((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => {
      if (!current[field]) {
        return current;
      }
      const next = { ...current };
      delete next[field];
      return next;
    });
    clearTransientState();
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) {
      return;
    }
    setBackendError(null);
    setSaved(false);
    setSaving(true);

    const result = await submitStoreSettings({
      client: tauriClient,
      canPersist,
      saving: false,
      values,
    });

    switch (result.status) {
      case 'saved':
        applyStoreSettings(result.settings);
        setValues(storeSettingsToFormValues(result.settings));
        setFieldErrors({});
        setSaved(true);
        break;
      case 'invalid':
        setFieldErrors(result.errors);
        break;
      case 'error':
        setBackendError(result.error as ClientError);
        break;
      default:
        // 'blocked' — no persistence attempted; never reports success.
        break;
    }

    setSaving(false);
  };

  const errorId = (field: keyof FormValues) =>
    fieldErrors[field] ? `settings-${field}-error` : undefined;

  return (
    <form onSubmit={handleSubmit} className="mx-auto flex w-full max-w-4xl flex-col gap-5 pb-10" noValidate>
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <Badge tone={isPreview ? 'warning' : 'accent'}>
            {isPreview ? 'Browser preview' : 'Store settings'}
          </Badge>
          <h2 className="mt-2 text-2xl font-semibold text-pos-text">Settings</h2>
          <p className="mt-1 text-sm text-pos-muted">
            Configure your store profile, currency, tax, and receipt details.
          </p>
        </div>
        <Button type="submit" disabled={!canPersist || saving} variant="primary" icon={<Save size={18} />}>
          {saving ? 'Saving…' : 'Save changes'}
        </Button>
      </div>

      {isPreview && (
        <div
          role="note"
          className="flex items-start gap-3 rounded-lg border border-pos-warning/35 bg-pos-warning/10 p-4 text-sm text-pos-text"
        >
          <Info className="mt-0.5 shrink-0 text-pos-warning" size={18} aria-hidden="true" />
          <p className="leading-6">
            You are viewing a browser preview. Saving is disabled here — store settings are persisted only
            in the desktop application, where SQLite is the source of truth.
          </p>
        </div>
      )}

      {backendError && (
        <div
          role="alert"
          className="rounded-lg border border-pos-danger/35 bg-pos-danger/5 p-4 text-sm text-pos-text"
        >
          {backendError.message}
        </div>
      )}

      <section className="overflow-hidden rounded-lg border border-pos-border bg-pos-surface">
        <fieldset disabled={isPreview} className="contents">
          <div className="border-b border-pos-border p-6">
            <div className="mb-5 flex items-center gap-3">
              <Building2 className="text-pos-accent" size={20} aria-hidden="true" />
              <h3 className="text-lg font-semibold text-pos-text">Store profile</h3>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field error={fieldErrors.storeName} errorId={errorId('storeName')}>
                <Input
                  label="Store name"
                  name="storeName"
                  value={values.storeName}
                  onChange={(e) => updateField('storeName', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.storeName)}
                  aria-describedby={errorId('storeName')}
                  autoComplete="off"
                />
              </Field>
              <Field error={fieldErrors.currencyCode} errorId={errorId('currencyCode')}>
                <Input
                  label="Currency code"
                  name="currencyCode"
                  value={values.currencyCode}
                  onChange={(e) => updateField('currencyCode', e.target.value.toUpperCase())}
                  maxLength={3}
                  placeholder="PKR"
                  aria-invalid={Boolean(fieldErrors.currencyCode)}
                  aria-describedby={errorId('currencyCode')}
                  autoCapitalize="characters"
                  autoComplete="off"
                />
              </Field>
              <Field error={fieldErrors.locale} errorId={errorId('locale')}>
                <Input
                  label="Locale"
                  name="locale"
                  value={values.locale}
                  onChange={(e) => updateField('locale', e.target.value)}
                  placeholder="en-PK"
                  aria-invalid={Boolean(fieldErrors.locale)}
                  aria-describedby={errorId('locale')}
                  autoComplete="off"
                />
              </Field>
              <Field error={fieldErrors.timezone} errorId={errorId('timezone')}>
                <Input
                  label="Timezone"
                  name="timezone"
                  value={values.timezone}
                  onChange={(e) => updateField('timezone', e.target.value)}
                  placeholder="Asia/Karachi"
                  aria-invalid={Boolean(fieldErrors.timezone)}
                  aria-describedby={errorId('timezone')}
                  autoComplete="off"
                />
              </Field>
            </div>
          </div>

          <div className="border-b border-pos-border p-6">
            <div className="mb-5 flex items-center gap-3">
              <Receipt className="text-pos-success" size={20} aria-hidden="true" />
              <h3 className="text-lg font-semibold text-pos-text">Tax, targets, and receipt</h3>
            </div>

            <label className="mb-4 flex items-center gap-3 text-sm font-medium text-pos-text">
              <input
                type="checkbox"
                name="taxEnabled"
                checked={values.taxEnabled}
                onChange={(e) => updateField('taxEnabled', e.target.checked)}
                className="h-4 w-4 rounded border-pos-border bg-pos-ink text-pos-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus focus-visible:ring-offset-2 focus-visible:ring-offset-pos-bg"
              />
              Charge tax on sales
            </label>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field error={fieldErrors.defaultTaxRatePercent} errorId={errorId('defaultTaxRatePercent')}>
                <Input
                  label="Default tax percentage"
                  name="defaultTaxRatePercent"
                  value={values.defaultTaxRatePercent}
                  onChange={(e) => updateField('defaultTaxRatePercent', e.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                  aria-invalid={Boolean(fieldErrors.defaultTaxRatePercent)}
                  aria-describedby={errorId('defaultTaxRatePercent')}
                  autoComplete="off"
                />
              </Field>
              <Field error={fieldErrors.dailySalesTargetMajor} errorId={errorId('dailySalesTargetMajor')}>
                <Input
                  label="Daily sales target"
                  name="dailySalesTargetMajor"
                  value={values.dailySalesTargetMajor}
                  onChange={(e) => updateField('dailySalesTargetMajor', e.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                  aria-invalid={Boolean(fieldErrors.dailySalesTargetMajor)}
                  aria-describedby={errorId('dailySalesTargetMajor')}
                  autoComplete="off"
                />
              </Field>
            </div>

            <label className="mt-4 flex w-full flex-col gap-2 text-sm font-medium text-pos-muted">
              <span>Receipt footer</span>
              <textarea
                name="receiptFooter"
                value={values.receiptFooter}
                onChange={(e) => updateField('receiptFooter', e.target.value)}
                rows={3}
                placeholder="Shown at the bottom of printed receipts (optional)."
                className="min-h-20 rounded-lg border border-pos-border bg-pos-ink px-3 py-2 text-sm text-pos-text placeholder:text-pos-muted/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus focus-visible:ring-offset-2 focus-visible:ring-offset-pos-bg disabled:cursor-not-allowed disabled:opacity-55"
              />
            </label>
          </div>
        </fieldset>
      </section>

      {saved && !isPreview && (
        <Toast tone="success" title="Settings saved" message="Your store settings were persisted." />
      )}
    </form>
  );
}

function Field({
  children,
  error,
  errorId,
}: {
  children: React.ReactNode;
  error?: string;
  errorId?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {children}
      {error && (
        <p id={errorId} className="text-xs font-medium text-pos-danger">
          {error}
        </p>
      )}
    </div>
  );
}
