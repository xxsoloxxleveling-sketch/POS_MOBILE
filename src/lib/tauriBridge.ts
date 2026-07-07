import { invoke, isTauri } from '@tauri-apps/api/core';
import {
  browserApplicationInfo,
  isTauriRuntime,
  normalizeApplicationInfo,
  toTauriBridgeError,
} from './tauriBridgeCore.mjs';

export type ApplicationMode = 'development' | 'production';

export interface ApplicationInfo {
  applicationName: string;
  applicationVersion: string;
  operatingSystem: string;
  mode: ApplicationMode;
  runningInsideTauri: boolean;
}

export interface TauriBridgeError {
  code: string;
  message: string;
}

export type ApplicationInfoResult =
  | { ok: true; value: ApplicationInfo }
  | { ok: false; error: TauriBridgeError };

export const isRunningInsideTauri = () => isTauriRuntime(isTauri, globalThis);

const toApplicationInfo = (payload: unknown): ApplicationInfo => normalizeApplicationInfo(payload) as ApplicationInfo;

export const getApplicationInfo = async (): Promise<ApplicationInfoResult> => {
  if (!isRunningInsideTauri()) {
    return {
      ok: true,
      value: browserApplicationInfo,
    };
  }

  try {
    const payload = await invoke<unknown>('get_application_info');

    return {
      ok: true,
      value: toApplicationInfo(payload),
    };
  } catch (error) {
    return {
      ok: false,
      error: toTauriBridgeError(error),
    };
  }
};
