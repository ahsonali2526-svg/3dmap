import { create } from 'zustand';

export type ToastVariant = 'success' | 'error' | 'info';

export interface ToastMessage {
  id: string;
  variant: ToastVariant;
  title: string;
  description?: string;
  /** Milliseconds before it closes by itself. Errors stay longer. */
  duration: number;
  action?: { label: string; onAction: () => void };
}

export type ToastInput = Pick<ToastMessage, 'title'> &
  Partial<Pick<ToastMessage, 'variant' | 'description' | 'duration' | 'action'>>;

interface ToastState {
  toasts: readonly ToastMessage[];
  push: (toast: ToastInput) => string;
  dismiss: (id: string) => void;
}

const DEFAULT_DURATION: Record<ToastVariant, number> = {
  success: 5_000,
  info: 6_000,
  error: 10_000,
};

/** Never show more than this many at once; the oldest is dropped. */
const MAX_VISIBLE = 4;

let sequence = 0;

export const useToastStore = create<ToastState>()((set) => ({
  toasts: [],
  push: (input) => {
    sequence += 1;
    const variant = input.variant ?? 'info';
    const toast: ToastMessage = {
      id: `toast-${sequence}`,
      variant,
      title: input.title,
      duration: input.duration ?? DEFAULT_DURATION[variant],
      ...(input.description === undefined ? {} : { description: input.description }),
      ...(input.action === undefined ? {} : { action: input.action }),
    };
    set((state) => ({ toasts: [...state.toasts, toast].slice(-MAX_VISIBLE) }));
    return toast.id;
  },
  dismiss: (id) => {
    set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
  },
}));

/** Show a toast from anywhere (components, mutation callbacks). Returns its id. */
export function toast(input: ToastInput): string {
  return useToastStore.getState().push(input);
}
