import { Suspense, useEffect, useMemo, useState } from 'react';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { ErrorState, LoadingState } from './components/ui';
import { RouteErrorBoundary } from './app/RouteErrorBoundary';
import { APP_ROUTES, getRouteByPath } from './routes/routes';

const normalizePath = (pathname: string) => {
  return pathname === '/dashboard' ? '/' : pathname;
};

export default function App() {
  const [path, setPath] = useState(() => normalizePath(window.location.pathname));
  const activeRoute = useMemo(() => getRouteByPath(path), [path]);
  const Page = activeRoute.element;

  useEffect(() => {
    const handlePopState = () => {
      setPath(normalizePath(window.location.pathname));
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const handleNavigate = (nextPath: string) => {
    const normalizedPath = normalizePath(nextPath);

    if (normalizedPath !== path) {
      window.history.pushState({}, '', normalizedPath);
      setPath(normalizedPath);
    }
  };

  return (
    <div className="flex min-h-screen overflow-hidden bg-pos-bg text-pos-text selection:bg-pos-accent selection:text-pos-bg">
      <Sidebar activePath={activeRoute.path} routes={APP_ROUTES} onNavigate={handleNavigate} />

      <div className="flex h-screen min-w-0 flex-1 flex-col">
        <Header title={activeRoute.title} breadcrumbs={activeRoute.breadcrumb} />

        <main id="main-content" className="custom-scrollbar flex-1 overflow-y-auto p-4 md:p-5 xl:p-6">
          <RouteErrorBoundary>
            <Suspense fallback={<LoadingState label="Loading screen" />}>
              {APP_ROUTES.some((route) => route.path === path) || path === '/' ? (
                <Page />
              ) : (
                <ErrorState title="Screen not found" message="The route does not exist in the Phase 0 shell." />
              )}
            </Suspense>
          </RouteErrorBoundary>
        </main>
      </div>
    </div>
  );
}
