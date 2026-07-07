import type { InputHTMLAttributes } from 'react';
import { Search } from 'lucide-react';
import { cn } from '../../lib/utils';

interface SearchInputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
}

export function SearchInput({ label, className, ...props }: SearchInputProps) {
  return (
    <label className="relative block w-full">
      <span className="sr-only">{label}</span>
      <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-pos-muted" size={18} />
      <input
        type="search"
        className={cn(
          'min-h-10 w-full rounded-lg border border-pos-border bg-pos-ink py-2 pl-10 pr-3 text-sm text-pos-text placeholder:text-pos-muted/75',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus focus-visible:ring-offset-2 focus-visible:ring-offset-pos-bg',
          'disabled:cursor-not-allowed disabled:opacity-55',
          className,
        )}
        {...props}
      />
    </label>
  );
}
