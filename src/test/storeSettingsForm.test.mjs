import assert from 'node:assert/strict';
import test from 'node:test';
import { INIT_STATUS, initReducer } from '../lib/tauriClientCore.mjs';
import {
  SETTINGS_FORM_MODE,
  basisPointsToPercent,
  deriveSettingsFormMode,
  majorToMinor,
  minorToMajor,
  normalizeCurrencyCode,
  percentToBasisPoints,
  storeSettingsToFormValues,
  submitStoreSettings,
  validateStoreSettingsForm,
} from '../lib/storeSettingsFormCore.mjs';

const CONFIRMED_SETTINGS = Object.freeze({
  storeName: 'Downtown Mobile',
  currencyCode: 'PKR',
  locale: 'en-PK',
  timezone: 'Asia/Karachi',
  taxEnabled: true,
  defaultTaxRateBasisPoints: 750,
  dailySalesTargetMinor: 500000,
  receiptFooter: 'Thank you',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
});

const VALID_FORM_VALUES = Object.freeze({
  storeName: 'Downtown Mobile',
  currencyCode: 'pkr',
  locale: 'en-PK',
  timezone: 'Asia/Karachi',
  taxEnabled: true,
  defaultTaxRatePercent: '7.50',
  dailySalesTargetMajor: '5000.00',
  receiptFooter: 'Thank you',
});

/**
 * Mock the centralized client boundary. Records the update call so tests can
 * assert whether persistence was attempted, and returns the confirmed row.
 */
const makeMockClient = (overrides = {}) => {
  const calls = [];
  return {
    calls,
    updateStoreSettings:
      overrides.updateStoreSettings ??
      (async (request) => {
        calls.push(request);
        return { ...CONFIRMED_SETTINGS, ...request };
      }),
  };
};

test('persisted settings populate the form as display strings', () => {
  const values = storeSettingsToFormValues(CONFIRMED_SETTINGS);
  assert.equal(values.storeName, 'Downtown Mobile');
  assert.equal(values.currencyCode, 'PKR');
  assert.equal(values.taxEnabled, true);
  assert.equal(values.defaultTaxRatePercent, '7.50');
  assert.equal(values.dailySalesTargetMajor, '5000.00');
  assert.equal(values.receiptFooter, 'Thank you');
});

test('a null receipt footer becomes an empty string for the textarea', () => {
  const values = storeSettingsToFormValues({ ...CONFIRMED_SETTINGS, receiptFooter: null });
  assert.equal(values.receiptFooter, '');
});

test('form mode derives loading, ready, preview, and error from init status', () => {
  assert.equal(deriveSettingsFormMode({ status: INIT_STATUS.ready }), SETTINGS_FORM_MODE.ready);
  assert.equal(deriveSettingsFormMode({ status: INIT_STATUS.browserPreview }), SETTINGS_FORM_MODE.preview);
  assert.equal(deriveSettingsFormMode({ status: INIT_STATUS.failed }), SETTINGS_FORM_MODE.error);
  assert.equal(deriveSettingsFormMode({ status: INIT_STATUS.initializing }), SETTINGS_FORM_MODE.loading);
  assert.equal(deriveSettingsFormMode({ status: INIT_STATUS.idle }), SETTINGS_FORM_MODE.loading);
});

test('store name is required', () => {
  const result = validateStoreSettingsForm({ ...VALID_FORM_VALUES, storeName: '   ' });
  assert.equal(result.valid, false);
  assert.ok(result.errors.storeName);
  assert.equal(result.request, undefined);
});

test('currency code is normalized to uppercase', () => {
  assert.equal(normalizeCurrencyCode('  pkr '), 'PKR');
  const result = validateStoreSettingsForm(VALID_FORM_VALUES);
  assert.equal(result.valid, true);
  assert.equal(result.request.currencyCode, 'PKR');
});

test('malformed currency codes are rejected, not silently changed', () => {
  for (const currencyCode of ['US', 'USDD', 'U1D', '$$$', '']) {
    const result = validateStoreSettingsForm({ ...VALID_FORM_VALUES, currencyCode });
    assert.equal(result.valid, false, `expected ${JSON.stringify(currencyCode)} to be rejected`);
    assert.ok(result.errors.currencyCode);
  }
});

test('locale and timezone are required', () => {
  const noLocale = validateStoreSettingsForm({ ...VALID_FORM_VALUES, locale: '' });
  assert.ok(noLocale.errors.locale);
  const noTimezone = validateStoreSettingsForm({ ...VALID_FORM_VALUES, timezone: '  ' });
  assert.ok(noTimezone.errors.timezone);
});

test('tax percentage converts to basis points without float error', () => {
  assert.equal(percentToBasisPoints('7.5'), 750);
  assert.equal(percentToBasisPoints('2.35'), 235);
  assert.equal(percentToBasisPoints('0'), 0);
  assert.equal(percentToBasisPoints('100'), 10000);
  // The classic float trap: 0.1 + 0.2 style. 10.10% must be exactly 1010 bp.
  assert.equal(percentToBasisPoints('10.10'), 1010);
});

test('basis points convert back to a percentage display string', () => {
  assert.equal(basisPointsToPercent(750), '7.50');
  assert.equal(basisPointsToPercent(235), '2.35');
  assert.equal(basisPointsToPercent(0), '0.00');
  assert.equal(basisPointsToPercent(10000), '100.00');
});

test('malformed or out-of-range tax percentages are rejected', () => {
  assert.equal(percentToBasisPoints('7.555'), null); // too many decimals
  assert.equal(percentToBasisPoints('abc'), null);
  assert.equal(percentToBasisPoints('-1'), null);
  const tooHigh = validateStoreSettingsForm({ ...VALID_FORM_VALUES, defaultTaxRatePercent: '100.01' });
  assert.equal(tooHigh.valid, false);
  assert.ok(tooHigh.errors.defaultTaxRatePercent);
  const inclusive = validateStoreSettingsForm({ ...VALID_FORM_VALUES, defaultTaxRatePercent: '100' });
  assert.equal(inclusive.valid, true);
});

test('currency display converts to integer minor units', () => {
  assert.equal(majorToMinor('5000.00'), 500000);
  assert.equal(majorToMinor('0.05'), 5);
  assert.equal(majorToMinor('12.30'), 1230);
  assert.equal(majorToMinor('0'), 0);
});

test('integer minor units convert back to a currency display string', () => {
  assert.equal(minorToMajor(500000), '5000.00');
  assert.equal(minorToMajor(5), '0.05');
  assert.equal(minorToMajor(1230), '12.30');
  assert.equal(minorToMajor(0), '0.00');
});

test('negative or malformed daily targets are rejected', () => {
  assert.equal(majorToMinor('-1'), null);
  const negative = validateStoreSettingsForm({ ...VALID_FORM_VALUES, dailySalesTargetMajor: '-10.00' });
  assert.equal(negative.valid, false);
  assert.ok(negative.errors.dailySalesTargetMajor);
});

test('a valid form produces an integer backend request', () => {
  const result = validateStoreSettingsForm(VALID_FORM_VALUES);
  assert.equal(result.valid, true);
  assert.deepEqual(result.request, {
    storeName: 'Downtown Mobile',
    currencyCode: 'PKR',
    locale: 'en-PK',
    timezone: 'Asia/Karachi',
    taxEnabled: true,
    defaultTaxRateBasisPoints: 750,
    dailySalesTargetMinor: 500000,
    receiptFooter: 'Thank you',
  });
});

test('a blank receipt footer persists as null', () => {
  const result = validateStoreSettingsForm({ ...VALID_FORM_VALUES, receiptFooter: '   ' });
  assert.equal(result.valid, true);
  assert.equal(result.request.receiptFooter, null);
});

test('a successful save calls the client and returns the confirmed settings', async () => {
  const client = makeMockClient();
  const result = await submitStoreSettings({
    client,
    canPersist: true,
    saving: false,
    values: VALID_FORM_VALUES,
  });
  assert.equal(result.status, 'saved');
  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].defaultTaxRateBasisPoints, 750);
  assert.equal(result.settings.currencyCode, 'PKR');
});

test('the confirmed response refreshes provider store settings in place', () => {
  const ready = {
    status: INIT_STATUS.ready,
    data: { applicationInfo: {}, storeSettings: CONFIRMED_SETTINGS },
    error: null,
  };
  const updated = { ...CONFIRMED_SETTINGS, storeName: 'Uptown Mobile' };
  const next = initReducer(ready, { type: 'SET_STORE_SETTINGS', settings: updated });
  assert.equal(next.status, INIT_STATUS.ready);
  assert.equal(next.data.storeSettings.storeName, 'Uptown Mobile');
  assert.equal(next.data.applicationInfo, ready.data.applicationInfo, 'other init data is untouched');
});

test('SET_STORE_SETTINGS is a no-op before initialization data exists', () => {
  const idle = { status: INIT_STATUS.idle, data: null, error: null };
  assert.strictEqual(initReducer(idle, { type: 'SET_STORE_SETTINGS', settings: CONFIRMED_SETTINGS }), idle);
});

test('client-side validation failure never touches the client', async () => {
  const client = makeMockClient();
  const result = await submitStoreSettings({
    client,
    canPersist: true,
    saving: false,
    values: { ...VALID_FORM_VALUES, storeName: '' },
  });
  assert.equal(result.status, 'invalid');
  assert.ok(result.errors.storeName);
  assert.equal(client.calls.length, 0);
});

test('a backend validation failure surfaces as a safe error, keeping values', async () => {
  const client = makeMockClient({
    updateStoreSettings: async () => {
      throw { code: 'validation_error', message: 'The store settings are invalid.', recoverable: false };
    },
  });
  const result = await submitStoreSettings({
    client,
    canPersist: true,
    saving: false,
    values: VALID_FORM_VALUES,
  });
  assert.equal(result.status, 'error');
  assert.equal(result.error.code, 'validation_error');
});

test('a backend connection failure surfaces as an error', async () => {
  const client = makeMockClient({
    updateStoreSettings: async () => {
      throw { code: 'database_connection_error', message: 'The database is unavailable.', recoverable: true };
    },
  });
  const result = await submitStoreSettings({
    client,
    canPersist: true,
    saving: false,
    values: VALID_FORM_VALUES,
  });
  assert.equal(result.status, 'error');
  assert.equal(result.error.code, 'database_connection_error');
});

test('a save already in flight is blocked (no duplicate submission)', async () => {
  const client = makeMockClient();
  const result = await submitStoreSettings({
    client,
    canPersist: true,
    saving: true,
    values: VALID_FORM_VALUES,
  });
  assert.equal(result.status, 'blocked');
  assert.equal(client.calls.length, 0);
});

test('browser preview blocks persistence and reports no success', async () => {
  const client = makeMockClient();
  const result = await submitStoreSettings({
    client,
    canPersist: false,
    saving: false,
    values: VALID_FORM_VALUES,
  });
  assert.equal(result.status, 'blocked');
  assert.notEqual(result.status, 'saved');
  assert.equal(client.calls.length, 0, 'no fake backend record is created in preview');
});
