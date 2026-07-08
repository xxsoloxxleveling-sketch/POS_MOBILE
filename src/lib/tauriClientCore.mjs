// Pure, dependency-free core for the centralized Tauri client.
//
// This module contains everything that can be unit tested under `node --test`
// without a DOM, React, or `@tauri-apps/api`: command names, runtime
// detection, response normalization, the frontend error model, and the
// application-initialization state machine. The typed `tauriClient.ts` wrapper
// is the only place that actually calls `invoke`.

/** Backend command names. Centralized so no component hardcodes a string. */
export const COMMANDS = Object.freeze({
  getApplicationInfo: 'get_application_info',
  initializeDatabase: 'initialize_database',
  getDatabaseHealth: 'get_database_health',
  getSchemaVersion: 'get_schema_version',
  getStoreSettings: 'get_store_settings',
  updateStoreSettings: 'update_store_settings',
});

/** Initialization state-machine statuses. */
export const INIT_STATUS = Object.freeze({
  idle: 'idle',
  initializing: 'initializing',
  ready: 'ready',
  failed: 'failed',
  browserPreview: 'browser_preview',
});

/** Local-database status shown in the shell, separate from internet status. */
export const DATABASE_STATUS = Object.freeze({
  initializing: 'initializing',
  ready: 'ready',
  unavailable: 'unavailable',
  browserPreview: 'browser_preview',
});

/** Safe fallback application info used only in browser preview mode. */
export const browserApplicationInfo = Object.freeze({
  applicationName: 'Mobile Spare Parts POS',
  applicationVersion: '0.0.0',
  operatingSystem: 'browser',
  mode: 'development',
  runningInsideTauri: false,
});

/**
 * Detect the Tauri runtime. Prefers the official probe, then falls back to the
 * injected globals so a plain browser (no `__TAURI_INTERNALS__`) never triggers
 * an invoke call.
 */
export const isTauriRuntime = (runtimeIsTauri, globalScope = globalThis) => {
  if (typeof runtimeIsTauri === 'function' && runtimeIsTauri()) {
    return true;
  }

  return Boolean(globalScope?.window?.__TAURI_INTERNALS__);
};

export const normalizeApplicationInfo = (payload) => ({
  applicationName: String(payload?.applicationName ?? browserApplicationInfo.applicationName),
  applicationVersion: String(payload?.applicationVersion ?? browserApplicationInfo.applicationVersion),
  operatingSystem: String(payload?.operatingSystem ?? 'unknown'),
  mode: payload?.mode === 'production' ? 'production' : 'development',
  runningInsideTauri: payload?.runningInsideTauri === true,
});

export const normalizeDatabaseHealth = (payload) => ({
  healthy: payload?.healthy === true,
  schemaVersion: Number.isFinite(payload?.schemaVersion) ? Number(payload.schemaVersion) : 0,
  foreignKeysEnabled: payload?.foreignKeysEnabled === true,
  integrityOk: payload?.integrityOk === true,
});

export const normalizeSchemaVersion = (payload) => (Number.isFinite(payload) ? Number(payload) : 0);

export const normalizeStoreSettings = (payload) => ({
  storeName: String(payload?.storeName ?? ''),
  currencyCode: String(payload?.currencyCode ?? ''),
  locale: String(payload?.locale ?? ''),
  timezone: String(payload?.timezone ?? ''),
  taxEnabled: payload?.taxEnabled === true,
  defaultTaxRateBasisPoints: Number.isFinite(payload?.defaultTaxRateBasisPoints)
    ? Number(payload.defaultTaxRateBasisPoints)
    : 0,
  dailySalesTargetMinor: Number.isFinite(payload?.dailySalesTargetMinor)
    ? Number(payload.dailySalesTargetMinor)
    : 0,
  receiptFooter: payload?.receiptFooter == null ? null : String(payload.receiptFooter),
  createdAt: String(payload?.createdAt ?? ''),
  updatedAt: String(payload?.updatedAt ?? ''),
});

/** Backend error codes that a retry cannot resolve. */
const NON_RECOVERABLE_CODES = new Set(['validation_error', 'not_found']);

/**
 * Map any thrown/rejected value into a stable, frontend-safe error. Only the
 * backend's `code`/`message` (which are static safe strings) are read; raw JS
 * Error objects lack a `code`, so their potentially unsafe `message` is
 * discarded in favor of a generic one. No SQL, paths, debug output, stack
 * traces, or environment values can pass through.
 */
export const toClientError = (error) => {
  if (error && typeof error === 'object' && 'code' in error && 'message' in error) {
    const code = String(error.code);
    return {
      code,
      message: String(error.message),
      recoverable:
        typeof error.recoverable === 'boolean' ? error.recoverable : !NON_RECOVERABLE_CODES.has(code),
    };
  }

  return {
    code: 'tauri_invoke_failed',
    message: 'The desktop runtime could not complete the request.',
    recoverable: true,
  };
};

/** Initial state for the initialization reducer. */
export const initialInitState = Object.freeze({
  status: INIT_STATUS.idle,
  data: null,
  error: null,
});

/**
 * Pure initialization reducer. `START` is ignored while an attempt is already
 * in flight or has completed successfully, which — together with the provider's
 * in-flight ref — prevents duplicate concurrent initialization.
 */
export const initReducer = (state, action) => {
  switch (action.type) {
    case 'START':
      if (state.status === INIT_STATUS.initializing || state.status === INIT_STATUS.ready) {
        return state;
      }
      return { status: INIT_STATUS.initializing, data: null, error: null };
    case 'READY':
      return { status: INIT_STATUS.ready, data: action.data, error: null };
    case 'SET_STORE_SETTINGS':
      // Refresh the confirmed store settings in place after a successful save,
      // without disturbing the rest of the initialization data or status. A
      // no-op if initialization data has not been established yet.
      if (!state.data) {
        return state;
      }
      return {
        ...state,
        data: { ...state.data, storeSettings: action.settings },
      };
    case 'BROWSER_PREVIEW':
      return { status: INIT_STATUS.browserPreview, data: action.data, error: null };
    case 'FAILED':
      return { status: INIT_STATUS.failed, data: null, error: action.error };
    default:
      return state;
  }
};

/**
 * Derive the local-database status from the initialization status. This is
 * deliberately independent of internet connectivity: it never returns an
 * "offline" value.
 */
export const databaseStatusFromInit = (status) => {
  switch (status) {
    case INIT_STATUS.ready:
      return DATABASE_STATUS.ready;
    case INIT_STATUS.browserPreview:
      return DATABASE_STATUS.browserPreview;
    case INIT_STATUS.failed:
      return DATABASE_STATUS.unavailable;
    default:
      return DATABASE_STATUS.initializing;
  }
};

/** Schema version the frontend is built against. Startup rejects any mismatch. */
export const EXPECTED_SCHEMA_VERSION = 3;

/**
 * Run the ordered initialization sequence.
 *
 * In browser mode the client is never touched — no invoke call occurs and no
 * fake database records are created. Inside Tauri the backend is initialized
 * and interrogated in a fixed order. The reported health and schema version are
 * verified before the app is declared ready, so an unhealthy database (foreign
 * keys off, integrity failed, or an unexpected schema version) surfaces as a
 * failed initialization instead of a false "ready" state.
 */
export const performInitialization = async ({ runningInsideTauri, client }) => {
  if (!runningInsideTauri) {
    return { mode: INIT_STATUS.browserPreview, applicationInfo: browserApplicationInfo };
  }

  await client.initializeDatabase();
  const applicationInfo = await client.getApplicationInfo();
  const databaseHealth = await client.getDatabaseHealth();
  const schemaVersion = await client.getSchemaVersion();

  if (
    !databaseHealth?.healthy ||
    !databaseHealth?.foreignKeysEnabled ||
    !databaseHealth?.integrityOk ||
    databaseHealth?.schemaVersion !== EXPECTED_SCHEMA_VERSION ||
    schemaVersion !== EXPECTED_SCHEMA_VERSION
  ) {
    // Sanitized, code-bearing error so toClientError keeps it and the boot gate
    // shows the failed state with retry rather than "Database: Ready".
    throw {
      code: 'database_unhealthy',
      message: 'The local database did not pass its startup health check.',
    };
  }

  const storeSettings = await client.getStoreSettings();

  return {
    mode: INIT_STATUS.ready,
    applicationInfo,
    databaseHealth,
    schemaVersion,
    storeSettings,
  };
};
