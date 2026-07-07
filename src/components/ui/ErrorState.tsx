import { AlertCircle } from 'lucide-react';
import { Button } from './Button';
import { cn } from '../../lib/utils';

interface ErrorStateProps {
  title?: string;
  message?: string;
  onRetry?: () => void;
  className?: string;
}

export function ErrorState({
  title = 'Something went wrong',
  message = 'The screen could not be loaded. Please try again.',
  onRetry,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        'flex min-h-64 flex-col items-center justify-center rounded-lg border border-pos-danger/35 bg-pos-danger/5 p-8 text-center',
        className,
      )}
    >
      <AlertCircle className="mb-3 text-pos-danger" size={26} />
      <h2 className="text-lg font-semibold text-pos-text">{title}</h2>
      <p className="mt-2 max-w-xl text-sm leading-6 text-pos-muted">{message}</p>
      {onRetry && (
        <Button className="mt-5" variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
