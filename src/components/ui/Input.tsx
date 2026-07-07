import type { InputHTMLAttributes } from 'react';
import { cn } from '../../lib/utils';

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
}

export function Input({ label, id, className, ...props }: InputProps) {
  const inputId = id ?? props.name;

  return (
    <label className="flex w-full flex-col gap-2 text-sm font-medium text-pos-muted">
      {label && <span>{label}</span>}
      <input
        id={inputId}
        className={cn(
          'min-h-10 rounded-lg border border-pos-border bg-pos-ink px-3 py-2 text-sm text-pos-text placeholder:text-pos-muted/75',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus focus-visible:ring-offset-2 focus-visible:ring-offset-pos-bg',
          'disabled:cursor-not-allowed disabled:opacity-55',
          className,
        )}
        {...props}
      />
    </label>
  );
}
