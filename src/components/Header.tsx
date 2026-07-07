import { Clock, Command, Menu, Search } from 'lucide-react';
import { useMemo } from 'react';
import { IconButton } from './ui';
import { DatabaseStatusBadge } from './DatabaseStatusBadge';

interface HeaderProps {
  title: string;
  breadcrumbs: string[];
}

export function Header({ title, breadcrumbs }: HeaderProps) {
  const timestamp = useMemo(() => {
    return new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());
  }, []);

  return (
    <header className="sticky top-0 z-40 flex min-h-16 shrink-0 items-center justify-between gap-4 border-b border-pos-border bg-pos-surface px-4 md:px-5 xl:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <IconButton label="Mobile navigation is planned for Phase 0 follow-up" disabled className="md:hidden">
          <Menu size={18} />
        </IconButton>
        <div className="min-w-0">
          <nav aria-label="Breadcrumb" className="mb-1 hidden text-xs text-pos-muted sm:block">
            <ol className="flex min-w-0 items-center gap-1">
              {breadcrumbs.map((item, index) => (
                <li key={`${item}-${index}`} className="truncate">
                  {index > 0 && <span className="mx-1 text-pos-muted/70">/</span>}
                  <span>{item}</span>
                </li>
              ))}
            </ol>
          </nav>
          <h1 className="truncate text-lg font-semibold tracking-tight text-pos-text">{title}</h1>
        </div>
      </div>

      <div className="hidden flex-1 justify-center lg:flex">
        <button
          type="button"
          disabled
          className="flex min-h-10 w-full max-w-lg cursor-not-allowed items-center justify-between rounded-lg border border-pos-border bg-pos-ink px-3 text-left text-sm text-pos-muted opacity-80"
          aria-label="Command palette is not implemented yet"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Search size={17} aria-hidden="true" />
            <span className="truncate">Command palette planned for Phase 0 follow-up</span>
          </span>
          <span className="flex items-center gap-1 rounded border border-pos-border px-1.5 py-0.5 text-[10px]">
            <Command size={11} aria-hidden="true" /> K
          </span>
        </button>
      </div>

      <div className="flex items-center justify-end gap-3">
        <div className="hidden sm:inline-flex">
          <DatabaseStatusBadge />
        </div>
        <div className="hidden items-center gap-2 text-sm text-pos-muted md:flex">
          <Clock size={16} aria-hidden="true" />
          <span>{timestamp}</span>
        </div>
        <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-pos-border bg-pos-panel text-xs font-semibold text-pos-text">
          A
        </div>
      </div>
    </header>
  );
}
