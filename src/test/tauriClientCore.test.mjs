import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DATABASE_STATUS,
  INIT_STATUS,
  browserApplicationInfo,
  databaseStatusFromInit,
  isTauriRuntime,
  normalizeApplicationInfo,
  normalizeDatabaseHealth,
  normalizeSchemaVersion,
  normalizeStoreSettings,
  EXPECTED_SCHEMA_VERSION,
  toClientError,
} from '../lib/tauriClientCore.mjs';

test('Tauri runtime detection prefers the official runtime probe', () => {
  assert.equal(isTauriRuntime(() => true, {}), true);
});

test('browser runtime is detected when Tauri internals are absent', () => {
  assert.equal(isTauriRuntime(() => false, { window: {} }), false);
  assert.equal(isTauriRuntime(() => false, {}), false);
});

test('Tauri runtime detection falls back to injected globals', () => {
  assert.equal(isTauriRuntime(() => false, { window: { __TAURI_INTERNALS__: {} } }), true);
});

test('browser fallback returns safe application info', () => {
  assert.deepEqual(browserApplicationInfo, {
    applicationName: 'Mobile Spare Parts POS',
    applicationVersion: '0.0.0',
    operatingSystem: 'browser',
    mode: 'development',
    runningInsideTauri: false,
  });
});

test('application-information payloads map to typed safe values', () => {
  assert.deepEqual(
    normalizeApplicationInfo({
      applicationName: 'Mobile Spare Parts POS',
      applicationVersion: '1.2.3',
      operatingSystem: 'windows',
      mode: 'production',
      runningInsideTauri: true,
    }),
    {
      applicationName: 'Mobile Spare Parts POS',
      applicationVersion: '1.2.3',
      operatingSystem: 'windows',
      mode: 'production',
      runningInsideTauri: true,
    },
  );
  // Unknown/garbage payloads fall back to safe defaults.
  assert.equal(normalizeApplicationInfo(null).mode, 'development');
  assert.equal(normalizeApplicationInfo({ mode: 'weird' }).runningInsideTauri, false);
});

test('database-health payloads map to typed safe values', () => {
  assert.deepEqual(
    normalizeDatabaseHealth({
      healthy: true,
      schemaVersion: 6,
      foreignKeysEnabled: true,
      integrityOk: true,
    }),
    { healthy: true, schemaVersion: 6, foreignKeysEnabled: true, integrityOk: true },
  );
  assert.deepEqual(normalizeDatabaseHealth(undefined), {
    healthy: false,
    schemaVersion: 0,
    foreignKeysEnabled: false,
    integrityOk: false,
  });
});

test('schema version normalizes to a finite integer', () => {
  assert.equal(EXPECTED_SCHEMA_VERSION, 6);
  assert.equal(normalizeSchemaVersion(6), 6);
  assert.equal(normalizeSchemaVersion(undefined), 0);
  assert.equal(normalizeSchemaVersion('nope'), 0);
});

test('store-settings payloads map to typed safe values', () => {
  assert.deepEqual(
    normalizeStoreSettings({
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
    }),
    {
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
    },
  );
  // A null footer is preserved; missing numbers default to 0.
  const defaults = normalizeStoreSettings({ receiptFooter: null });
  assert.equal(defaults.receiptFooter, null);
  assert.equal(defaults.defaultTaxRateBasisPoints, 0);
  assert.equal(defaults.dailySalesTargetMinor, 0);
});

test('backend errors map to safe recoverable frontend errors', () => {
  assert.deepEqual(toClientError({ code: 'migration_error', message: 'The database could not be prepared.' }), {
    code: 'migration_error',
    message: 'The database could not be prepared.',
    recoverable: true,
  });
  // Validation and not_found are not resolved by a retry.
  assert.equal(toClientError({ code: 'validation_error', message: 'x' }).recoverable, false);
  assert.equal(toClientError({ code: 'not_found', message: 'x' }).recoverable, false);
});

test('raw Error objects never leak their message', () => {
  const mapped = toClientError(new Error('SELECT * FROM secret -- C:/db/path'));
  assert.equal(mapped.code, 'tauri_invoke_failed');
  assert.equal(mapped.message, 'The desktop runtime could not complete the request.');
  assert.equal(mapped.recoverable, true);
});

test('database status derives from init status and is never offline', () => {
  assert.equal(databaseStatusFromInit(INIT_STATUS.ready), DATABASE_STATUS.ready);
  assert.equal(databaseStatusFromInit(INIT_STATUS.failed), DATABASE_STATUS.unavailable);
  assert.equal(databaseStatusFromInit(INIT_STATUS.browserPreview), DATABASE_STATUS.browserPreview);
  assert.equal(databaseStatusFromInit(INIT_STATUS.initializing), DATABASE_STATUS.initializing);
  assert.equal(databaseStatusFromInit(INIT_STATUS.idle), DATABASE_STATUS.initializing);
  // Database status is independent of internet connectivity.
  const all = Object.values(DATABASE_STATUS);
  assert.ok(!all.includes('offline'));
});
