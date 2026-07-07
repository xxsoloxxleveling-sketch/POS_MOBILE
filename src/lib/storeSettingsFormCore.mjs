// Pure, dependency-free core for the Store Settings form.
//
// Everything here is unit-testable under `node --test` without a DOM, React, or
// `@tauri-apps/api`: integer-safe conversions, field validation, the render-mode
// derivation, and the save orchestrator. The React page in `pages/Settings.tsx`
// only wires this to controlled inputs and the centralized client boundary.
//
// Money and tax rates are integers end to end. Conversions use string
// decomposition (never `parseFloat(x) * 100`) so no JavaScript floating-point
// rounding error can reach a persisted value.

import { INIT_STATUS } from './tauriClientCore.mjs';

/** Backend upper bound: 100% expressed in basis points. */
const MAX_TAX_RATE_BASIS_POINTS = 10_000;

/**
 * Parse a non-negative decimal string with at most two fractional digits into a
 * scaled integer (value * 100), by decomposing the string rather than doing
 * floating-point arithmetic. Returns null for any malformed input so callers
 * reject it instead of silently changing it.
 */
const parseTwoDecimalToScaledInt = (raw) => {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    return null;
  }
  // Optional integer part, optional up-to-two-digit fractional part. No sign,
  // no exponent, no thousands separators.
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) {
    return null;
  }
  const whole = match[1];
  const fraction = (match[2] ?? '').padEnd(2, '0');
  // Safe: base-10 string → integer, no float step involved.
  return Number.parseInt(whole, 10) * 100 + Number.parseInt(fraction, 10);
};

/**
 * Render a scaled integer (value * 100) back into a two-decimal display string,
 * again without floating-point division.
 */
const formatScaledIntToTwoDecimals = (value) => {
  if (!Number.isInteger(value) || value < 0) {
    return null;
  }
  const whole = Math.trunc(value / 100);
  const fraction = value % 100;
  return `${whole}.${String(fraction).padStart(2, '0')}`;
};

/** Tax percentage display string → basis points, or null if malformed. */
export const percentToBasisPoints = (raw) => {
  // A percentage with two decimals scaled by 100 is exactly its basis points
  // (1% = 100 bp), so the parsed scaled integer is already the basis points.
  return parseTwoDecimalToScaledInt(raw);
};

/** Basis points → tax percentage display string. */
export const basisPointsToPercent = (basisPoints) =>
  formatScaledIntToTwoDecimals(basisPoints);

/** Currency display string (major units) → integer minor units, or null. */
export const majorToMinor = (raw) => {
  // Major units scaled by 100 are exactly the minor units (2 decimal places).
  return parseTwoDecimalToScaledInt(raw);
};

/** Integer minor units → currency display string (major units). */
export const minorToMajor = (minor) => formatScaledIntToTwoDecimals(minor);

/** Trim and uppercase a currency code without otherwise altering it. */
export const normalizeCurrencyCode = (raw) => String(raw ?? '').trim().toUpperCase();

/**
 * Map confirmed backend settings (basis points / minor units) into the
 * user-facing display strings the form binds to. Null footer becomes an empty
 * string for the textarea.
 */
export const storeSettingsToFormValues = (settings) => ({
  storeName: String(settings?.storeName ?? ''),
  currencyCode: String(settings?.currencyCode ?? ''),
  locale: String(settings?.locale ?? ''),
  timezone: String(settings?.timezone ?? ''),
  taxEnabled: settings?.taxEnabled === true,
  defaultTaxRatePercent: basisPointsToPercent(Number(settings?.defaultTaxRateBasisPoints ?? 0)) ?? '0.00',
  dailySalesTargetMajor: minorToMajor(Number(settings?.dailySalesTargetMinor ?? 0)) ?? '0.00',
  receiptFooter: settings?.receiptFooter == null ? '' : String(settings.receiptFooter),
});

/** Blank form values used to seed browser-preview mode (no confirmed backend data). */
export const emptyStoreSettingsFormValues = Object.freeze({
  storeName: '',
  currencyCode: 'PKR',
  locale: 'en-PK',
  timezone: 'Asia/Karachi',
  taxEnabled: false,
  defaultTaxRatePercent: '0.00',
  dailySalesTargetMajor: '0.00',
  receiptFooter: '',
});

/**
 * Validate the form's display values and, when valid, build the backend
 * `UpdateStoreSettingsRequest` (integers computed here). Returns per-field error
 * messages so the page can render them beside each control. Currency is
 * normalized to uppercase as part of validation.
 */
export const validateStoreSettingsForm = (values) => {
  const errors = {};

  const storeName = String(values?.storeName ?? '').trim();
  if (storeName === '') {
    errors.storeName = 'Store name is required.';
  }

  const currencyCode = normalizeCurrencyCode(values?.currencyCode);
  if (!/^[A-Z]{3}$/.test(currencyCode)) {
    errors.currencyCode = 'Currency code must be exactly three letters.';
  }

  const locale = String(values?.locale ?? '').trim();
  if (locale === '') {
    errors.locale = 'Locale is required.';
  }

  const timezone = String(values?.timezone ?? '').trim();
  if (timezone === '') {
    errors.timezone = 'Timezone is required.';
  }

  const basisPoints = percentToBasisPoints(values?.defaultTaxRatePercent);
  if (basisPoints === null) {
    errors.defaultTaxRatePercent = 'Enter a tax percentage with up to two decimals.';
  } else if (basisPoints > MAX_TAX_RATE_BASIS_POINTS) {
    errors.defaultTaxRatePercent = 'Tax percentage must be between 0 and 100.';
  }

  const dailyTargetMinor = majorToMinor(values?.dailySalesTargetMajor);
  if (dailyTargetMinor === null) {
    // parseTwoDecimalToScaledInt rejects negatives and non-numbers alike.
    errors.dailySalesTargetMajor = 'Daily sales target must be zero or a positive amount.';
  }

  const rawFooter = String(values?.receiptFooter ?? '').trim();
  const receiptFooter = rawFooter === '' ? null : rawFooter;

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: {},
    request: {
      storeName,
      currencyCode,
      locale,
      timezone,
      taxEnabled: values?.taxEnabled === true,
      defaultTaxRateBasisPoints: basisPoints,
      dailySalesTargetMinor: dailyTargetMinor,
      receiptFooter,
    },
  };
};

/** Form render modes derived purely from initialization state. */
export const SETTINGS_FORM_MODE = Object.freeze({
  loading: 'loading',
  ready: 'ready',
  preview: 'preview',
  error: 'error',
});

/**
 * Decide how the Settings page should render from the initialization status and
 * runtime. Browser preview is a distinct, non-persisting mode; a failed init is
 * an error; anything still in progress is loading.
 */
export const deriveSettingsFormMode = ({ status }) => {
  switch (status) {
    case INIT_STATUS.ready:
      return SETTINGS_FORM_MODE.ready;
    case INIT_STATUS.browserPreview:
      return SETTINGS_FORM_MODE.preview;
    case INIT_STATUS.failed:
      return SETTINGS_FORM_MODE.error;
    default:
      return SETTINGS_FORM_MODE.loading;
  }
};

/**
 * Orchestrate a save. Mirrors `performInitialization`: pure control flow around
 * the injected client boundary so it is fully testable.
 *
 * - `blocked`  — duplicate submit in flight, or persistence unavailable (browser
 *   preview). Never reports success, never touches the client.
 * - `invalid`  — client-side validation failed; field errors returned.
 * - `saved`    — backend confirmed persistence; the confirmed settings returned.
 * - `error`    — the client rejected; a safe ClientError returned.
 */
export const submitStoreSettings = async ({ client, canPersist, saving, values }) => {
  if (saving) {
    return { status: 'blocked', reason: 'saving' };
  }
  if (!canPersist) {
    return { status: 'blocked', reason: 'not_persistable' };
  }

  const validation = validateStoreSettingsForm(values);
  if (!validation.valid) {
    return { status: 'invalid', errors: validation.errors };
  }

  try {
    const settings = await client.updateStoreSettings(validation.request);
    return { status: 'saved', settings };
  } catch (error) {
    return { status: 'error', error };
  }
};
