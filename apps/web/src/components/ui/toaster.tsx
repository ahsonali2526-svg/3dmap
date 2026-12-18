import { CircleAlertIcon, CircleCheckIcon, InfoIcon, XIcon } from 'lucide-react';
import { Toast as ToastPrimitive } from 'radix-ui';
import { useEffect, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { useToastStore, type ToastVariant } from '@/stores/toasts';

const ICONS: Record<ToastVariant, ComponentType<{ className?: string }>> = {
  success: CircleCheckIcon,
  error: CircleAlertIcon,
  info: InfoIcon,
};

const ICON_COLOR: Record<ToastVariant, string> = {
  success: 'text-success',
  error: 'text-destructive',
  info: 'text-muted-foreground',
};

/**
 * Where the toasts must be drawn to be seen. While an element is shown full
 * screen (the map), the browser displays that element and nothing outside it,
 * so the toasts move into it; otherwise they stay where the Toaster is mounted.
 */
function currentFullscreenElement(): Element | null {
  // Not every browser has the property at all (iPhones before iOS 16.4).
  const element: unknown = document.fullscreenElement;
  return element instanceof Element ? element : null;
}

function useFullscreenElement(): Element | null {
  const [element, setElement] = useState<Element | null>(currentFullscreenElement);
  useEffect(() => {
    const update = (): void => {
      setElement(currentFullscreenElement());
    };
    update();
    document.addEventListener('fullscreenchange', update);
    return () => {
      document.removeEventListener('fullscreenchange', update);
    };
  }, []);
  return element;
}

/** Renders the toast queue. Mount once, near the root. */
function Toaster() {
  const { t } = useTranslation();
  const toasts = useToastStore((state) => state.toasts);
  const dismiss = useToastStore((state) => state.dismiss);
  const fullscreenElement = useFullscreenElement();
  const viewport = (
    <ToastPrimitive.Viewport
      data-testid="toast-viewport"
      className={cn(
        'fixed inset-x-0 bottom-0 z-[60] m-0 flex list-none flex-col gap-2 p-3 outline-none',
        'pb-[max(0.75rem,env(safe-area-inset-bottom))]',
        'sm:inset-x-auto sm:end-0 sm:w-[26rem] sm:p-4',
      )}
    />
  );

  return (
    <ToastPrimitive.Provider label={t('toast.regionLabel')} swipeDirection="down">
      {toasts.map((item) => {
        const Icon = ICONS[item.variant];
        return (
          <ToastPrimitive.Root
            key={item.id}
            // Errors interrupt screen readers; everything else waits its turn.
            type={item.variant === 'error' ? 'foreground' : 'background'}
            duration={item.duration}
            onOpenChange={(open) => {
              if (!open) dismiss(item.id);
            }}
            className={cn(
              'grid grid-cols-[auto_1fr_auto] items-start gap-x-3 gap-y-2 rounded-lg border border-border bg-popover p-4 text-popover-foreground shadow-pop',
              'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
              'data-[state=closed]:animate-out data-[state=closed]:fade-out-0',
              'data-[swipe=end]:animate-out data-[swipe=end]:fade-out-0',
            )}
          >
            <Icon className={cn('mt-0.5 size-4 shrink-0', ICON_COLOR[item.variant])} />
            <div className="min-w-0">
              <ToastPrimitive.Title className="text-sm leading-snug font-semibold">
                {item.title}
              </ToastPrimitive.Title>
              {item.description !== undefined && (
                <ToastPrimitive.Description className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  {item.description}
                </ToastPrimitive.Description>
              )}
              {item.action !== undefined && (
                <ToastPrimitive.Action
                  altText={item.action.label}
                  onClick={item.action.onAction}
                  className="mt-3 inline-flex h-9 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                >
                  {item.action.label}
                </ToastPrimitive.Action>
              )}
            </div>
            <ToastPrimitive.Close
              aria-label={t('common.dismiss')}
              className="-me-1.5 -mt-1.5 inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <XIcon className="size-4" aria-hidden="true" />
            </ToastPrimitive.Close>
          </ToastPrimitive.Root>
        );
      })}
      {fullscreenElement === null ? viewport : createPortal(viewport, fullscreenElement)}
    </ToastPrimitive.Provider>
  );
}

export { Toaster };
