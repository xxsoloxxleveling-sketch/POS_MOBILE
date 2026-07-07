import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/utils';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  icon?: ReactNode;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary: 'border-pos-accent bg-pos-accent text-pos-bg hover:bg-pos-accent-strong',
  secondary: 'border-pos-border bg-pos-panel text-pos-text hover:border-pos-border-strong hover:bg-pos-panel-strong',
  ghost: 'border-transparent bg-transparent text-pos-muted hover:bg-pos-panel hover:text-pos-text',
  danger: 'border-pos-danger bg-pos-danger text-white hover:bg-pos-danger/90',
  success: 'border-pos-success bg-pos-success text-pos-bg hover:bg-pos-success/90',
};

export function Button({ className, variant = 'secondary', icon, children, type = 'button', ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus focus-visible:ring-offset-2 focus-visible:ring-offset-pos-bg',
        'disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:bg-inherit',
        variantClasses[variant],
        className,
      )}
      {...props}
    >
      {icon}
      {children}
    </button>
  );
}
