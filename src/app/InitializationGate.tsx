import type { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '../components/ui';
import { useAppInit } from './AppInitProvider';

/**
 * Full-screen boot gate. Real database-dependent content is withheld until
 * initialization completes: while initializing we show a small loading screen,
 * on failure a recoverable error screen with Retry, and once ready (or in
 * browser preview) the application shell renders.
 */
export function InitializationGate({ children }: { children: ReactNode }) {
  const { status, error, retry, runningInsideTauri } = useAppInit();

  if (status === 'ready' || status === 'browser_preview') {
    return <>{children}</>;
  }

  if (status === 'failed') {
    return (
      <BootScreen>
        <div
          role="alert"
          className="w-full max-w-md rounded-xl border border-pos-danger/35 bg-pos-danger/5 p-8 text-center"
        >
          <h1 className="text-lg font-semibold text-pos-text">Local database unavailable</h1>
          <p className="mt-2 text-sm leading-6 text-pos-muted">
            {error?.message ?? 'The local database could not be initialized.'}
          </p>
          {!runningInsideTauri && (
            <p className="mt-3 text-xs leading-5 text-pos-muted">
              You are viewing a browser preview. Native database features require the desktop app.
            </p>
          )}
          <Button className="mt-6" variant="primary" onClick={retry}>
            Retry
          </Button>
        </div>
      </BootScreen>
    );
  }

  // idle / initializing
  return (
    <BootScreen>
      <div
        role="status"
        aria-live="polite"
        className="flex flex-col items-center text-pos-muted"
      >
        <Loader2 className="mb-4 animate-spin text-pos-accent" size={28} />
        <p className="text-sm font-medium">Preparing local database…</p>
      </div>
    </BootScreen>
  );
}

function BootScreen({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-pos-bg p-6 text-pos-text">
      {children}
    </div>
  );
}
