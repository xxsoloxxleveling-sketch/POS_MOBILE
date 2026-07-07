import { ChevronsLeft, ChevronsRight } from 'lucide-react';
import type { MouseEvent } from 'react';
import { useState } from 'react';
import { IconButton } from './ui';
import { cn } from '../lib/utils';
import type { AppRoute } from '../routes/routes';

interface SidebarProps {
  activePath: string;
  routes: AppRoute[];
  onNavigate: (path: string) => void;
}

export function Sidebar({ activePath, routes, onNavigate }: SidebarProps) {
  const [collapsed, setCollapsed] = useState(false);

  const handleLinkClick = (event: MouseEvent<HTMLAnchorElement>, path: string) => {
    event.preventDefault();
    onNavigate(path);
  };

  return (
    <aside
      className={cn(
        'hidden h-screen shrink-0 flex-col border-r border-pos-border bg-pos-surface transition-[width] duration-200 md:flex',
        collapsed ? 'w-[76px]' : 'w-64',
      )}
      aria-label="Primary navigation"
    >
      <div className="flex h-16 items-center gap-3 border-b border-pos-border px-4">
        <a
          href="/"
          onClick={(event) => handleLinkClick(event, '/')}
          aria-label="Go to dashboard"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-pos-accent text-lg font-bold text-pos-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus focus-visible:ring-offset-2 focus-visible:ring-offset-pos-bg"
        >
          M
        </a>
        {!collapsed && (
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-pos-text">Spare Parts POS</p>
            <p className="truncate text-xs text-pos-muted">Desktop terminal</p>
          </div>
        )}
      </div>

      <nav className="flex flex-1 flex-col gap-1 px-3 py-4">
        {routes.map((route) => {
          const Icon = route.icon;
          const isActive = activePath === route.path;

          return (
            <a
              key={route.id}
              href={route.path}
              onClick={(event) => handleLinkClick(event, route.path)}
              aria-current={isActive ? 'page' : undefined}
              title={collapsed ? route.label : undefined}
              className={cn(
                'flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus focus-visible:ring-offset-2 focus-visible:ring-offset-pos-bg',
                isActive
                  ? 'bg-pos-accent text-pos-bg'
                  : 'text-pos-muted hover:bg-pos-panel hover:text-pos-text',
                collapsed && 'justify-center px-0',
              )}
            >
              <Icon size={20} strokeWidth={isActive ? 2.5 : 2} aria-hidden="true" />
              {!collapsed && <span>{route.label}</span>}
            </a>
          );
        })}
      </nav>

      <div className="border-t border-pos-border p-3">
        <IconButton
          label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={() => setCollapsed((value) => !value)}
          className={cn('w-full', collapsed && 'w-10')}
        >
          {collapsed ? <ChevronsRight size={18} /> : <ChevronsLeft size={18} />}
        </IconButton>
      </div>
    </aside>
  );
}
