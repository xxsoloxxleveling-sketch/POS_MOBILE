import type { ReactNode } from 'react';

/** Wraps a labeled control with an inline validation error message. */
export function Field({
  children,
  error,
  errorId,
}: {
  children: ReactNode;
  error?: string;
  errorId?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {children}
      {error && (
        <p id={errorId} className="text-xs font-medium text-pos-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
