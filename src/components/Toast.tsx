// In-window toasts: a dark pill at the bottom centre of the content, one at a time, 2.4 s.
// An optional action (e.g. Undo) makes the pill clickable and keeps it up longer (5 s).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

export type ToastTone = "default" | "success" | "danger";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

interface ToastItem {
  id: number;
  text: string;
  tone: ToastTone;
  icon?: ReactNode;
  action?: ToastAction;
}

interface ToastApi {
  show: (text: string, opts?: { tone?: ToastTone; icon?: ReactNode; ms?: number; action?: ToastAction }) => void;
}

const ToastContext = createContext<ToastApi>({ show: () => {} });

export function useToast(): ToastApi {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [item, setItem] = useState<ToastItem | null>(null);
  const [leaving, setLeaving] = useState(false);
  const timers = useRef<number[]>([]);
  const nextId = useRef(1);

  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };

  const show = useCallback<ToastApi["show"]>((text, opts) => {
    clearTimers();
    setLeaving(false);
    setItem({ id: nextId.current++, text, tone: opts?.tone ?? "default", icon: opts?.icon, action: opts?.action });
    const ms = opts?.ms ?? (opts?.action ? 5000 : 2400);
    timers.current.push(window.setTimeout(() => setLeaving(true), ms));
    timers.current.push(window.setTimeout(() => setItem(null), ms + 200));
  }, []);

  const dismiss = useCallback(() => {
    clearTimers();
    setLeaving(true);
    timers.current.push(window.setTimeout(() => setItem(null), 200));
  }, []);

  useEffect(() => clearTimers, []);
  const api = useMemo<ToastApi>(() => ({ show }), [show]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-layer" aria-live="polite">
        {item && (
          <ToastView
            key={item.id}
            text={item.text}
            tone={item.tone}
            icon={item.icon}
            leaving={leaving}
            action={
              item.action && {
                label: item.action.label,
                onClick: () => {
                  item.action?.onClick();
                  dismiss();
                },
              }
            }
          />
        )}
      </div>
    </ToastContext.Provider>
  );
}

/** One toast as drawn (the provider shows it; the parts gallery draws it in place). The text wraps; the
 *  action never does. */
export function ToastView({
  text,
  tone = "default",
  icon,
  action,
  leaving,
}: {
  text: ReactNode;
  tone?: ToastTone;
  icon?: ReactNode;
  action?: ToastAction;
  leaving?: boolean;
}) {
  return (
    <div className={`toast toast--${tone} ${leaving ? "is-leaving" : ""}`}>
      {icon && <span className="toast__icon">{icon}</span>}
      <span className="toast__text">{text}</span>
      {action && (
        <button type="button" className="toast__action" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  );
}
