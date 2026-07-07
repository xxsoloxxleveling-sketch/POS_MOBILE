import type { ReactNode } from 'react';
import { CheckCircle2, Info, TriangleAlert, XCircle } from 'lucide-react';
import { cn } from '../../lib/utils';

type ToastTone = 'info' | 'success' | 'warning' | 'danger';

interface ToastProps {
  title: string;
  message?: string;
  tone?: ToastTone;
  action?: ReactNode;
}

const toneIcon = {
  info: Info,
  success: CheckCircle2,
  warning: TriangleAlert,
  danger: XCircle,
};

const toneClass = {
  info: 'text-pos-muted',
  success: 'text-pos-success',
  warning: 'text-pos-warning',
  danger: 'text-pos-danger',
};

export function Toast({ title, message, tone = 'info', action }: ToastProps) {
  const Icon = toneIcon[tone];

  return (
    <div
      role="status"
      className="fixed bottom-4 right-4 z-50 max-w-sm rounded-lg border border-pos-border bg-pos-surface p-4 shadow-xl"
    >
      <div className="flex gap-3">
        <Icon className={cn('mt-0.5 shrink-0', toneClass[tone])} size={18} />
        <div>
          <p className="text-sm font-semibold text-pos-text">{title}</p>
          {message && <p className="mt-1 text-sm text-pos-muted">{message}</p>}
          {action && <div className="mt-3">{action}</div>}
        </div>
      </div>
    </div>
  );
}
