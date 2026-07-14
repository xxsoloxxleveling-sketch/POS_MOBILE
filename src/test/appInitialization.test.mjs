import assert from 'node:assert/strict';
import test from 'node:test';
import {
  INIT_STATUS,
  initReducer,
  initialInitState,
  performInitialization,
} from '../lib/tauriClientCore.mjs';

/**
 * Build a mock of the centralized client boundary. Every command records its
 * call order so we can assert the initialization sequence, and browser-mode
 * tests can assert that none were called at all.
 */
const makeMockClient = (overrides = {}) => {
  const calls = [];
  const record = (name, value) => async () => {
    calls.push(name);
    return value;
  };
  return {
    calls,
    initializeDatabase: overrides.initializeDatabase ?? record('initializeDatabase', undefined),
    getApplicationInfo:
      overrides.getApplicationInfo ??
      record('getApplicationInfo', {
        applicationName: 'Mobile Spare Parts POS',
        applicationVersion: '1.0.0',
        operatingSystem: 'windows',
        mode: 'production',
        runningInsideTauri: true,
      }),
    getDatabaseHealth:
      overrides.getDatabaseHealth ??
      record('getDatabaseHealth', {
        healthy: true,
        schemaVersion: 6,
        foreignKeysEnabled: true,
        integrityOk: true,
      }),
    getSchemaVersion: overrides.getSchemaVersion ?? record('getSchemaVersion', 6),
    getStoreSettings:
      overrides.getStoreSettings ??
      record('getStoreSettings', {
        storeName: 'Downtown Mobile',
        currencyCode: 'PKR',
        locale: 'en-PK',
        timezone: 'Asia/Karachi',
        taxEnabled: false,
        defaultTaxRateBasisPoints: 0,
        dailySalesTargetMinor: 0,
        receiptFooter: null,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      }),
  };
};

test('browser-preview initialization never touches the client', async () => {
  const client = makeMockClient();
  const result = await performInitialization({ runningInsideTauri: false, client });

  assert.equal(result.mode, INIT_STATUS.browserPreview);
  assert.equal(result.applicationInfo.runningInsideTauri, false);
  assert.deepEqual(client.calls, [], 'no invoke-backed command runs in browser mode');
});

test('successful Tauri initialization returns confirmed results', async () => {
  const client = makeMockClient();
  const result = await performInitialization({ runningInsideTauri: true, client });

  assert.equal(result.mode, INIT_STATUS.ready);
  assert.equal(result.applicationInfo.applicationName, 'Mobile Spare Parts POS');
  assert.equal(result.databaseHealth.schemaVersion, 6);
  assert.equal(result.schemaVersion, 6);
  assert.equal(result.storeSettings.currencyCode, 'PKR');
});

test('initialization runs commands in the required order', async () => {
  const client = makeMockClient();
  await performInitialization({ runningInsideTauri: true, client });

  assert.deepEqual(client.calls, [
    'initializeDatabase',
    'getApplicationInfo',
    'getDatabaseHealth',
    'getSchemaVersion',
    'getStoreSettings',
  ]);
});

test('a failing command rejects and stops the sequence', async () => {
  const client = makeMockClient({
    getDatabaseHealth: async () => {
      throw { code: 'database_connection_error', message: 'The database is unavailable.' };
    },
  });

  await assert.rejects(
    () => performInitialization({ runningInsideTauri: true, client }),
    (error) => error.code === 'database_connection_error',
  );
  // Store settings must not be requested after an earlier failure.
  assert.ok(!client.calls.includes('getStoreSettings'));
});

test('an unhealthy database rejects instead of reporting ready', async () => {
  const client = makeMockClient({
    getDatabaseHealth: async () =>
      ({ healthy: false, schemaVersion: 6, foreignKeysEnabled: true, integrityOk: false }),
  });

  await assert.rejects(
    () => performInitialization({ runningInsideTauri: true, client }),
    (error) => error.code === 'database_unhealthy',
  );
  // A failed health check must not go on to read store settings.
  assert.ok(!client.calls.includes('getStoreSettings'));
});

test('foreign keys disabled rejects initialization', async () => {
  const client = makeMockClient({
    getDatabaseHealth: async () =>
      ({ healthy: false, schemaVersion: 6, foreignKeysEnabled: false, integrityOk: true }),
  });

  await assert.rejects(
    () => performInitialization({ runningInsideTauri: true, client }),
    (error) => error.code === 'database_unhealthy',
  );
});

test('an unexpected schema version rejects initialization', async () => {
  const client = makeMockClient({
    getDatabaseHealth: async () =>
      ({ healthy: true, schemaVersion: 3, foreignKeysEnabled: true, integrityOk: true }),
    getSchemaVersion: async () => 2,
  });

  await assert.rejects(
    () => performInitialization({ runningInsideTauri: true, client }),
    (error) => error.code === 'database_unhealthy',
  );
});

test('a schema version above this build rejects initialization', async () => {
  const client = makeMockClient({
    getDatabaseHealth: async () =>
      ({ healthy: false, schemaVersion: 7, foreignKeysEnabled: true, integrityOk: true }),
    getSchemaVersion: async () => 7,
  });

  await assert.rejects(
    () => performInitialization({ runningInsideTauri: true, client }),
    (error) => error.code === 'database_unhealthy',
  );
});

test('reducer: START moves idle to initializing', () => {
  const next = initReducer(initialInitState, { type: 'START' });
  assert.equal(next.status, INIT_STATUS.initializing);
  assert.equal(next.error, null);
});

test('reducer: START is ignored while already initializing (duplicate prevention)', () => {
  const initializing = { status: INIT_STATUS.initializing, data: null, error: null };
  const next = initReducer(initializing, { type: 'START' });
  assert.strictEqual(next, initializing, 'no new attempt begins while one is in flight');
});

test('reducer: START is ignored once ready', () => {
  const ready = { status: INIT_STATUS.ready, data: { applicationInfo: {} }, error: null };
  assert.strictEqual(initReducer(ready, { type: 'START' }), ready);
});

test('reducer: READY and BROWSER_PREVIEW expose data', () => {
  const ready = initReducer(initialInitState, { type: 'READY', data: { schemaVersion: 6 } });
  assert.equal(ready.status, INIT_STATUS.ready);
  assert.deepEqual(ready.data, { schemaVersion: 6 });

  const preview = initReducer(initialInitState, {
    type: 'BROWSER_PREVIEW',
    data: { applicationInfo: {} },
  });
  assert.equal(preview.status, INIT_STATUS.browserPreview);
});

test('reducer: FAILED records a recoverable error and can retry back to initializing', () => {
  const failed = initReducer(
    { status: INIT_STATUS.initializing, data: null, error: null },
    { type: 'FAILED', error: { code: 'migration_error', message: 'x', recoverable: true } },
  );
  assert.equal(failed.status, INIT_STATUS.failed);
  assert.equal(failed.error.code, 'migration_error');

  // Retry: from a failed state START is allowed again.
  const retried = initReducer(failed, { type: 'START' });
  assert.equal(retried.status, INIT_STATUS.initializing);
});
