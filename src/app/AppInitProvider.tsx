import { createContext, useCallback, useContext, useEffect, useReducer, useRef } from 'react';
import type { ReactNode } from 'react';
import {
  DATABASE_STATUS,
  INIT_STATUS,
  databaseStatusFromInit,
  initReducer,
  initialInitState,
  toClientError,
} from '../lib/tauriClientCore.mjs';
import {
  initializeApplication,
  isRunningInsideTauri,
  type ApplicationInfo,
  type ClientError,
  type DatabaseHealth,
  type StoreSettings,
} from '../lib/tauriClient';

export type InitStatus = 'idle' | 'initializing' | 'ready' | 'failed' | 'browser_preview';
export type DatabaseStatus = 'initializing' | 'ready' | 'unavailable' | 'browser_preview';

/** Confirmed data exposed to React once initialization resolves. */
export interface AppInitData {
  applicationInfo: ApplicationInfo;
  databaseHealth: DatabaseHealth | null;
  schemaVersion: number | null;
  storeSettings: StoreSettings | null;
}

export interface AppInitContextValue {
  status: InitStatus;
  databaseStatus: DatabaseStatus;
  runningInsideTauri: boolean;
  data: AppInitData | null;
  error: ClientError | null;
  retry: () => void;
  /** Replace the confirmed store settings after a successful save. */
  applyStoreSettings: (settings: StoreSettings) => void;
}

const AppInitContext = createContext<AppInitContextValue | null>(null);

export function AppInitProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(initReducer, initialInitState);
  // Guards against duplicate concurrent initialization (e.g. StrictMode's
  // double-invoked effect, or a retry pressed mid-flight).
  const inFlight = useRef(false);

  const runInitialization = useCallback(async () => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    dispatch({ type: 'START' });

    try {
      const result = await initializeApplication();

      if (result.mode === INIT_STATUS.browserPreview) {
        dispatch({
          type: 'BROWSER_PREVIEW',
          data: {
            applicationInfo: result.applicationInfo,
            databaseHealth: null,
            schemaVersion: null,
            storeSettings: null,
          },
        });
      } else {
        dispatch({
          type: 'READY',
          data: {
            applicationInfo: result.applicationInfo,
            databaseHealth: result.databaseHealth,
            schemaVersion: result.schemaVersion,
            storeSettings: result.storeSettings,
          },
        });
      }
    } catch (error) {
      dispatch({ type: 'FAILED', error: toClientError(error) as ClientError });
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    void runInitialization();
  }, [runInitialization]);

  const applyStoreSettings = useCallback((settings: StoreSettings) => {
    dispatch({ type: 'SET_STORE_SETTINGS', settings });
  }, []);

  const value: AppInitContextValue = {
    status: state.status as InitStatus,
    databaseStatus: databaseStatusFromInit(state.status) as DatabaseStatus,
    runningInsideTauri: isRunningInsideTauri(),
    data: state.data as AppInitData | null,
    error: state.error as ClientError | null,
    retry: () => {
      void runInitialization();
    },
    applyStoreSettings,
  };

  return <AppInitContext.Provider value={value}>{children}</AppInitContext.Provider>;
}

export function useAppInit(): AppInitContextValue {
  const context = useContext(AppInitContext);
  if (!context) {
    throw new Error('useAppInit must be used within an AppInitProvider.');
  }
  return context;
}

export { DATABASE_STATUS, INIT_STATUS };
