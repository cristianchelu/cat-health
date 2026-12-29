import * as React from 'react';
import { createPortal } from 'react-dom';
import { Toast as ToastPrimitive } from 'radix-ui';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { ToastContext, type ToastMessage } from '@/hooks/context/useToast';
import './Toast.css';

const SHOWN_FOR_MS = 8000;

/**
 * One message at a time, over the whole window: the page, a popup and its scrim
 * included. On a phone it stands on the last element `useToastFloor` gave it.
 * Wraps the app once.
 */
const ToastProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { t } = useTranslation();
  const viewportRef = React.useRef<HTMLOListElement>(null);
  const [toast, setToast] = React.useState<
    (ToastMessage & { id: number }) | null
  >(null);

  const [context] = React.useState(() => {
    const floors: HTMLElement[] = [];
    const settle = () => {
      const height = floors.at(-1)?.offsetHeight ?? 0;
      viewportRef.current?.style.setProperty('--toast-floor', `${height}px`);
    };
    return {
      showToast: (message: ToastMessage) =>
        setToast((last) => ({ ...message, id: (last?.id ?? 0) + 1 })),
      addFloor: (element: HTMLElement) => {
        const observer = new ResizeObserver(settle);
        observer.observe(element);
        floors.push(element);
        settle();
        return () => {
          observer.disconnect();
          floors.splice(floors.indexOf(element), 1);
          settle();
        };
      },
    };
  });

  return (
    <ToastContext value={context}>
      <ToastPrimitive.Provider
        label={t('common.notification')}
        duration={SHOWN_FOR_MS}
      >
        {children}
        {toast && (
          <ToastPrimitive.Root
            key={toast.id}
            className="toast-message"
            // Radix writes `none` here once a popup opens after the toast.
            style={{ pointerEvents: 'auto' }}
          >
            <ToastPrimitive.Title>{toast.text}</ToastPrimitive.Title>
            {toast.action && (
              <ToastPrimitive.Action asChild altText={toast.action.label}>
                <Button
                  type="button"
                  variant="ghost"
                  className="toast-action"
                  onClick={toast.action.onAction}
                >
                  {toast.action.label}
                </Button>
              </ToastPrimitive.Action>
            )}
          </ToastPrimitive.Root>
        )}
        {/* `aria-live` is what keeps an open popup from hiding the toast from a
            screen reader; the words themselves are announced by Radix. */}
        {createPortal(
          <ToastPrimitive.Viewport
            ref={viewportRef}
            className="toast"
            label={t('common.notification')}
            aria-live="off"
          />,
          document.body,
        )}
      </ToastPrimitive.Provider>
    </ToastContext>
  );
};

export { ToastProvider };
