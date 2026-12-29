import * as React from 'react';

export interface ToastMessage {
  text: string;
  /** The one thing to do about it; pressing it closes the toast. */
  action?: { label: string; onAction: () => void };
}

interface ToastContextValue {
  showToast: (message: ToastMessage) => void;
  /** Returns what takes the element away again. */
  addFloor: (element: HTMLElement) => () => void;
}

export const ToastContext = React.createContext<ToastContextValue | null>(null);

/** Shows a message over whatever is on screen, in place of the one before it. */
export function useToast(): ToastContextValue['showToast'] {
  const context = React.useContext(ToastContext);
  if (!context) throw new Error('useToast must be used within ToastProvider');
  return context.showToast;
}

/**
 * On a phone, keeps the toast above `element`, which is docked to the bottom of
 * the screen. The latest one counts, and null takes it away.
 */
export function useToastFloor(element: HTMLElement | null): void {
  const addFloor = React.useContext(ToastContext)?.addFloor;
  React.useLayoutEffect(() => {
    if (element) return addFloor?.(element);
  }, [element, addFloor]);
}
