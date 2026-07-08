import type { SelectHTMLAttributes } from 'react';
import { cn } from '../../lib/utils';

export interface SelectOption {
  value: string;
  label: string;
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  options: SelectOption[];
  placeholder?: string;
}

/**
 * Labeled select matching the design system. Renders an optional placeholder
 * as the first (empty-value) option so optional references can be cleared.
 */
export function Select({ label, id, className, options, placeholder, ...props }: SelectProps) {
  const selectId = id ?? props.name;

  return (
    <label className="flex w-full flex-col gap-2 text-sm font-medium text-pos-muted">
      {label && <span>{label}</span>}
      <select
        id={selectId}
        className={cn(
          'min-h-10 rounded-lg border border-pos-border bg-pos-ink px-3 py-2 text-sm text-pos-text',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus focus-visible:ring-offset-2 focus-visible:ring-offset-pos-bg',
          'disabled:cursor-not-allowed disabled:opacity-55',
          className,
        )}
        {...props}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
