// Centralized, typed Tauri client. This is the ONLY module that calls
// `invoke`; every command name, request, and response type lives here or in
// the pure `tauriClientCore.mjs` it delegates to. Components must go through
// this boundary rather than importing `@tauri-apps/api` directly.

import { invoke, isTauri } from '@tauri-apps/api/core';
import {
  COMMANDS,
  browserApplicationInfo,
  isTauriRuntime,
  normalizeApplicationInfo,
  normalizeDatabaseHealth,
  normalizeSchemaVersion,
  normalizeStoreSettings,
  performInitialization,
  toClientError,
} from './tauriClientCore.mjs';

export type ApplicationMode = 'development' | 'production';

export interface ApplicationInfo {
  applicationName: string;
  applicationVersion: string;
  operatingSystem: string;
  mode: ApplicationMode;
  runningInsideTauri: boolean;
}

export interface DatabaseHealth {
  healthy: boolean;
  schemaVersion: number;
  foreignKeysEnabled: boolean;
  integrityOk: boolean;
}

export interface StoreSettings {
  storeName: string;
  currencyCode: string;
  locale: string;
  timezone: string;
  taxEnabled: boolean;
  defaultTaxRateBasisPoints: number;
  dailySalesTargetMinor: number;
  receiptFooter: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Editable store-settings fields sent to the backend `update_store_settings`. */
export interface UpdateStoreSettingsRequest {
  storeName: string;
  currencyCode: string;
  locale: string;
  timezone: string;
  taxEnabled: boolean;
  defaultTaxRateBasisPoints: number;
  dailySalesTargetMinor: number;
  receiptFooter: string | null;
}

/** Stable, frontend-safe error surfaced to the UI. */
export interface ClientError {
  code: string;
  message: string;
  recoverable: boolean;
}

/** Confirmed results of a successful in-Tauri initialization. */
export interface InitializationData {
  applicationInfo: ApplicationInfo;
  databaseHealth: DatabaseHealth;
  schemaVersion: number;
  storeSettings: StoreSettings;
}

/** Result of running the initialization sequence. */
export type InitializationResult =
  | { mode: 'browser_preview'; applicationInfo: ApplicationInfo }
  | ({ mode: 'ready' } & InitializationData);

/** The command surface consumed by the initialization orchestrator. */
export interface TauriClient {
  initializeDatabase: () => Promise<void>;
  getApplicationInfo: () => Promise<ApplicationInfo>;
  getDatabaseHealth: () => Promise<DatabaseHealth>;
  getSchemaVersion: () => Promise<number>;
  getStoreSettings: () => Promise<StoreSettings>;
  updateStoreSettings: (request: UpdateStoreSettingsRequest) => Promise<StoreSettings>;
}

/** True only when running inside the Tauri desktop runtime. */
export const isRunningInsideTauri = (): boolean => isTauriRuntime(isTauri, globalThis);

/** Development-only initialization tracing. Silent in production builds. */
const isDev = Boolean(import.meta.env?.DEV);
const traceStart = (step: string): void => {
  if (isDev) {
    console.debug(`[init] ${step}: start`);
  }
};
const traceSuccess = (step: string): void => {
  if (isDev) {
    console.debug(`[init] ${step}: success`);
  }
};
const traceFailure = (step: string, error: unknown): void => {
  if (isDev) {
    // Dev console only — the raw error never reaches the production UI, which
    // sees the sanitized ClientError below.
    console.error(`[init] ${step}: FAILED`, error);
  }
};

/**
 * Invoke a backend command, mapping any rejection into a safe {@link ClientError}
 * before it can reach the UI. This is the single place invoke rejections are
 * sanitized. In development the exact failing command is traced to the console.
 */
async function call<T>(
  command: string,
  mapper: (payload: unknown) => T,
  args?: Record<string, unknown>,
): Promise<T> {
  traceStart(command);
  try {
    const payload = await invoke<unknown>(command, args);
    traceSuccess(command);
    return mapper(payload);
  } catch (error) {
    traceFailure(command, error);
    throw toClientError(error) as ClientError;
  }
}

/** The concrete client backed by real invoke calls. */
export const tauriClient: TauriClient = {
  initializeDatabase: () => call(COMMANDS.initializeDatabase, () => undefined),
  getApplicationInfo: () =>
    call(COMMANDS.getApplicationInfo, (payload) => normalizeApplicationInfo(payload) as ApplicationInfo),
  getDatabaseHealth: () =>
    call(COMMANDS.getDatabaseHealth, (payload) => normalizeDatabaseHealth(payload) as DatabaseHealth),
  getSchemaVersion: () => call(COMMANDS.getSchemaVersion, (payload) => normalizeSchemaVersion(payload)),
  getStoreSettings: () =>
    call(COMMANDS.getStoreSettings, (payload) => normalizeStoreSettings(payload) as StoreSettings),
  updateStoreSettings: (request) =>
    call(COMMANDS.updateStoreSettings, (payload) => normalizeStoreSettings(payload) as StoreSettings, {
      request,
    }),
};

/**
 * Run initialization against the real client. Browser mode short-circuits to a
 * safe preview without touching invoke.
 */
export const initializeApplication = (): Promise<InitializationResult> => {
  const runningInsideTauri = isRunningInsideTauri();
  if (isDev) {
    console.debug(`[init] runtime detection: ${runningInsideTauri ? 'tauri' : 'browser'}`);
  }
  return performInitialization({
    runningInsideTauri,
    client: tauriClient,
  }) as Promise<InitializationResult>;
};

export { browserApplicationInfo, toClientError };
