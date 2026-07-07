import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { IconButton } from './IconButton';

interface DialogProps {
  open: boolean;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
}

export function Dialog({ open, title, children, footer, onClose }: DialogProps) {
  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" role="presentation">
      <section
        aria-modal="true"
        role="dialog"
        aria-labelledby="dialog-title"
        className="max-h-[calc(100vh-2rem)] w-full max-w-lg overflow-hidden rounded-lg border border-pos-border bg-pos-surface shadow-xl"
      >
        <div className="flex items-center justify-between gap-4 border-b border-pos-border px-5 py-4">
          <h2 id="dialog-title" className="text-lg font-semibold text-pos-text">
            {title}
          </h2>
          <IconButton label="Close dialog" onClick={onClose}>
            <X size={18} />
          </IconButton>
        </div>
        <div className="max-h-[70vh] overflow-y-auto p-5">{children}</div>
        {footer && <div className="border-t border-pos-border bg-pos-ink px-5 py-4">{footer}</div>}
      </section>
    </div>
  );
}
