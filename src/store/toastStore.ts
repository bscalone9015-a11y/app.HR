import { create } from 'zustand';
import { native } from '../lib/native';

export type ToastKind = 'success' | 'error' | 'warning' | 'info';

export interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  message?: string;
}

interface ToastState {
  toasts: Toast[];
  push: (kind: ToastKind, title: string, message?: string) => void;
  dismiss: (id: number) => void;
}

let seq = 0;

export const useToasts = create<ToastState>((set, get) => ({
  toasts: [],
  push: (kind, title, message) => {
    const id = ++seq;
    native.haptic(kind === 'info' ? 'light' : kind);
    set((s) => ({ toasts: [...s.toasts.slice(-4), { id, kind, title, message }] }));
    setTimeout(() => get().dismiss(id), kind === 'error' || kind === 'warning' ? 7000 : 4000);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

/** Utilizzabile anche fuori dai componenti React (es. azioni dello store) */
export const toast = {
  success: (t: string, m?: string) => useToasts.getState().push('success', t, m),
  error: (t: string, m?: string) => useToasts.getState().push('error', t, m),
  warning: (t: string, m?: string) => useToasts.getState().push('warning', t, m),
  info: (t: string, m?: string) => useToasts.getState().push('info', t, m),
};
