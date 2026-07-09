import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { IconButton } from './IconButton';
import { cn } from '../../lib/utils';

interface DialogProps {
  open: boolean;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  panelClassName?: string;
  bodyClassName?: string;
  initialFocusSelector?: string;
  initialFocusRef?: React.RefObject<HTMLElement>;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

const dialogStack: symbol[] = [];

export function Dialog({ open, title, description, children, footer, onClose, panelClassName, bodyClassName, initialFocusSelector, initialFocusRef }: DialogProps) {
  const panelRef = useRef<HTMLElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const dialogIdRef = useRef(Symbol('dialog'));
  const titleId = useId();
  const descriptionId = useId();
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const dialogId = dialogIdRef.current;
    dialogStack.push(dialogId);
    restoreRef.current = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;

    // Use setTimeout to ensure the DOM is ready if it's a ref that just mounted
    const setInitialFocus = () => {
      if (initialFocusRef?.current) {
        initialFocusRef.current.focus();
      } else {
        const first = initialFocusSelector ? panel?.querySelector<HTMLElement>(initialFocusSelector) : panel?.querySelector<HTMLElement>(FOCUSABLE);
        (first ?? panel)?.focus();
      }
    };

    // We request a short delay so that elements inside children render fully before focus
    requestAnimationFrame(setInitialFocus);

    const onKeyDown = (event: KeyboardEvent) => {
      if (dialogStack.at(-1) !== dialogId) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !panel) {
        return;
      }
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusable.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const firstEl = focusable[0];
      const lastEl = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === firstEl || document.activeElement === panel)) {
        event.preventDefault();
        lastEl.focus();
      } else if (!event.shiftKey && document.activeElement === lastEl) {
        event.preventDefault();
        firstEl.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      const index = dialogStack.lastIndexOf(dialogId);
      if (index >= 0) {
        dialogStack.splice(index, 1);
      }
      restoreRef.current?.focus?.();
    };
  }, [open, initialFocusSelector, initialFocusRef]);

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" role="presentation">
      <section
        ref={panelRef}
        aria-modal="true"
        role="dialog"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={cn(
          'max-h-[calc(100vh-2rem)] w-full max-w-lg overflow-hidden rounded-lg border border-pos-border bg-pos-surface shadow-xl',
          panelClassName,
        )}
      >
        <div className="flex items-center justify-between gap-4 border-b border-pos-border px-5 py-4">
          <div>
            <h2 id={titleId} className="text-lg font-semibold text-pos-text">
              {title}
            </h2>
            {description && (
              <p id={descriptionId} className="mt-1 text-sm text-pos-muted">
                {description}
              </p>
            )}
          </div>
          <IconButton label="Close dialog" onClick={onClose}>
            <X size={18} />
          </IconButton>
        </div>
        <div className={cn('max-h-[70vh] overflow-y-auto p-5', bodyClassName)}>{children}</div>
        {footer && <div className="border-t border-pos-border bg-pos-ink px-5 py-4">{footer}</div>}
      </section>
    </div>
  );
}
