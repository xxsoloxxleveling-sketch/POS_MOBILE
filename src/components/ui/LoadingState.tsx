import { Loader2 } from 'lucide-react';
import { cn } from '../../lib/utils';

interface LoadingStateProps {
  label?: string;
  className?: string;
}

export function LoadingState({ label = 'Loading', className }: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'flex min-h-64 flex-col items-center justify-center rounded-lg border border-pos-border bg-pos-surface p-8 text-pos-muted',
        className,
      )}
    >
      <Loader2 className="mb-3 animate-spin text-pos-accent" size={24} />
      <span className="text-sm font-medium">{label}</span>
    </div>
  );
}
