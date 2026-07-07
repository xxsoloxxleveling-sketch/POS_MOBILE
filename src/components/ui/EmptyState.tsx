import type { ReactNode } from 'react';
import { PackageOpen } from 'lucide-react';
import { cn } from '../../lib/utils';

interface EmptyStateProps {
  title: string;
  description: string;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ title, description, icon, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex min-h-64 flex-col items-center justify-center rounded-lg border border-dashed border-pos-border bg-pos-surface p-8 text-center',
        className,
      )}
    >
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-lg border border-pos-border bg-pos-panel text-pos-muted">
        {icon ?? <PackageOpen size={22} />}
      </div>
      <h2 className="text-lg font-semibold text-pos-text">{title}</h2>
      <p className="mt-2 max-w-xl text-sm leading-6 text-pos-muted">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
