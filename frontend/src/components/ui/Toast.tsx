'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { CheckCircle2, AlertTriangle, Info, XCircle, X } from 'lucide-react';
import { cn } from '@/lib/cn';

type ToastTone = 'success' | 'error' | 'warning' | 'info';

interface Toast {
  id: number;
  tone: ToastTone;
  title: string;
  description?: string;
}

interface ToastContextValue {
  success: (title: string, description?: string) => void;
  error: (title: string, description?: string) => void;
  warning: (title: string, description?: string) => void;
  info: (title: string, description?: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TONE_STYLES: Record<ToastTone, { bar: string; icon: ReactNode }> = {
  success: {
    bar: 'bg-success-500',
    icon: <CheckCircle2 size={18} className="text-success-600" />,
  },
  error: {
    bar: 'bg-danger-500',
    icon: <XCircle size={18} className="text-danger-600" />,
  },
  warning: {
    bar: 'bg-warning-500',
    icon: <AlertTriangle size={18} className="text-warning-600" />,
  },
  info: {
    bar: 'bg-info-500',
    icon: <Info size={18} className="text-info-600" />,
  },
};

const AUTO_DISMISS_MS = 5000;

/**
 * App-wide toast notifications.
 *
 * Every save, delete, and failed request funnels through this so staff always
 * get an unambiguous confirmation instead of a silent screen.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const push = useCallback((tone: ToastTone, title: string, description?: string) => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, tone, title, description }]);
  }, []);

  const value = useMemo<ToastContextValue>(
    () => ({
      success: (title, description) => push('success', title, description),
      error: (title, description) => push('error', title, description),
      warning: (title, description) => push('warning', title, description),
      info: (title, description) => push('info', title, description),
    }),
    [push]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0"
        role="region"
        aria-label="Notifications"
      >
        {toasts.map((toast) => (
          <ToastCard key={toast.id} toast={toast} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastCard({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  useEffect(() => {
    const timer = setTimeout(() => onDismiss(toast.id), AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [toast.id, onDismiss]);

  const { bar, icon } = TONE_STYLES[toast.tone];

  return (
    <div
      role="status"
      className="pointer-events-auto flex overflow-hidden rounded-xl border border-ink-200 bg-white shadow-popover animate-slide-up"
    >
      <span className={cn('w-1 shrink-0', bar)} aria-hidden />
      <div className="flex flex-1 items-start gap-3 p-3.5">
        <span className="mt-0.5 shrink-0">{icon}</span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink-900">{toast.title}</p>
          {toast.description && (
            <p className="mt-0.5 text-sm text-ink-500">{toast.description}</p>
          )}
        </div>
        <button
          type="button"
          onClick={() => onDismiss(toast.id)}
          className="btn-icon h-7 w-7 -mr-1 -mt-1"
          aria-label="Dismiss notification"
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used inside a <ToastProvider>');
  }
  return context;
}
