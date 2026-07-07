export const browserApplicationInfo = Object.freeze({
  applicationName: 'Mobile Spare Parts POS',
  applicationVersion: '0.0.0',
  operatingSystem: 'browser',
  mode: 'development',
  runningInsideTauri: false,
});

export const isTauriRuntime = (runtimeIsTauri, globalScope = globalThis) => {
  if (typeof runtimeIsTauri === 'function' && runtimeIsTauri()) {
    return true;
  }

  return Boolean(globalScope?.window?.__TAURI_INTERNALS__);
};

export const normalizeApplicationInfo = (payload) => {
  return {
    applicationName: String(payload?.applicationName ?? browserApplicationInfo.applicationName),
    applicationVersion: String(payload?.applicationVersion ?? browserApplicationInfo.applicationVersion),
    operatingSystem: String(payload?.operatingSystem ?? 'unknown'),
    mode: payload?.mode === 'production' ? 'production' : 'development',
    runningInsideTauri: payload?.runningInsideTauri === true,
  };
};

export const toTauriBridgeError = (error) => {
  if (error && typeof error === 'object' && 'code' in error && 'message' in error) {
    return {
      code: String(error.code),
      message: String(error.message),
    };
  }

  return {
    code: 'tauri_invoke_failed',
    message: 'The desktop runtime could not complete the request.',
  };
};

