  import type { FC,ReactNode } from "react";
  import { createContext,forwardRef,useCallback,useContext,useState } from "react";
  import { AnimatePresence,motion,useReducedMotion } from "framer-motion";
  import { T } from "./constants.js";
  import { Button } from "./components/Button.js";
  import { AlertTriangle,CheckCircle,Clipboard,Info,X } from "./icons";

// TOAST CONTEXT — app-wide snackbar system
type ToastType = "info" | "success" | "warning" | "error" | "clipboard";

interface ToastAction {
  label: string;
  fn: () => void;
}

interface ToastOptions {
  type?: ToastType;
  duration?: number;
  action?: ToastAction | null;
}

interface ToastItem {
  id: number;
  message: string;
  type: ToastType;
  action: ToastAction | null;
}

export interface ToastApi {
  info: (message: string, options?: Omit<ToastOptions, "type">) => number;
  success: (message: string, options?: Omit<ToastOptions, "type">) => number;
  warning: (message: string, options?: Omit<ToastOptions, "type">) => number;
  error: (message: string, options?: Omit<ToastOptions, "type">) => number;
  clipboard: (message: string, options?: Omit<ToastOptions, "type">) => number;
}

interface ToastProviderProps {
  children?: ReactNode;
}

interface ToastContainerProps {
  toasts: ToastItem[];
  onRemove: (id: number) => void;
}

interface ToastProps {
  toast: ToastItem;
  onRemove: () => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within ToastProvider");
  return ctx;
}

export function ToastProvider({ children }: ToastProviderProps) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const MAX_TOASTS = 5;

  const addToast = useCallback((message: string, { type = "info", duration = 3000, action = null }: ToastOptions = {}) => {
    const id = Date.now() + Math.random();
    setToasts(prev => {
      const next = [...prev, { id, message, type, action }];
      return next.length > MAX_TOASTS ? next.slice(next.length - MAX_TOASTS) : next;
    });
    if (duration > 0) setTimeout(() => removeToast(id), duration);
    return id;
  }, []);

  const removeToast = useCallback((id: number) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const api: ToastApi = {
    info: (msg, opts) => addToast(msg, { type: "info", ...opts }),
    success: (msg, opts) => addToast(msg, { type: "success", ...opts }),
    warning: (msg, opts) => addToast(msg, { type: "warning", ...opts }),
    error: (msg, opts) => addToast(msg, { type: "error", ...opts }),
    clipboard: (msg, opts) => addToast(msg, { type: "clipboard", ...opts }),
  };

  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastContainer toasts={toasts} onRemove={removeToast} />
    </ToastContext.Provider>
  );
}

const ICONS = {
  info: { Icon: Info, color: T.accent.primary, bg: T.accent.primaryDim },
  success: { Icon: CheckCircle, color: T.status.green, bg: T.status.greenDim },
  warning: { Icon: AlertTriangle, color: T.status.amber, bg: T.status.amberDim },
  error: { Icon: AlertTriangle, color: T.status.red, bg: T.status.redDim },
  clipboard: { Icon: Clipboard, color: T.accent.emerald, bg: T.accent.emeraldDim },
};

const ToastContainer: FC<ToastContainerProps> = ({ toasts, onRemove }) => {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="false"
      aria-label="Notifications"
      style={{
        position: "fixed",
        top: `calc(env(safe-area-inset-top, 12px) + 8px)`,
        left: 16,
        right: 16,
        zIndex: T.zIndex.tooltip,
        display: "flex",
        flexDirection: "column",
        gap: 8,
        pointerEvents: "none",
      }}
    >
      <AnimatePresence initial={false} mode="popLayout">
        {toasts.map(t => (
          <Toast key={t.id} toast={t} onRemove={() => onRemove(t.id)} />
        ))}
      </AnimatePresence>
    </div>
  );
};

const Toast = forwardRef<HTMLDivElement, ToastProps>(function Toast({ toast, onRemove }, ref) {
  const reduceMotion = useReducedMotion();
  const { Icon, color, bg } = ICONS[toast.type] || ICONS.info;

  return (
    <motion.div
      ref={ref}
      layout="position"
      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.985 }}
      transition={{ duration: (reduceMotion ? T.motion.instantMs : T.motion.baseMs) / 1000, ease: [0.16, 1, 0.3, 1], layout: { duration: T.motion.baseMs / 1000 } }}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "12px 14px",
        borderRadius: 14,
        background: T.bg.elevated,
        border: `1px solid ${color}25`,
        boxShadow: `0 8px 32px rgba(0,0,0,0.4), 0 0 0 1px ${T.border.subtle}`,
        backdropFilter: "blur(20px)",
        WebkitBackdropFilter: "blur(20px)",
        pointerEvents: "auto",
      }}
    >
      <div
        style={{
          width: 28,
          height: 28,
          borderRadius: 8,
          flexShrink: 0,
          background: bg,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon size={14} color={color} strokeWidth={2.5} />
      </div>
      <span style={{ flex: 1, fontSize: 12, fontWeight: 600, color: T.text.primary, lineHeight: 1.4 }}>
        {toast.message}
      </span>
      {toast.action && (
        <Button
          variant="secondary"
          size="small"
          data-ui-control="toast-action"
          onClick={toast.action.fn}
          style={{
            padding: "0 12px",
            borderRadius: 10,
            border: `1px solid ${color}30`,
            background: bg,
            color,
            fontSize: 11,
            fontWeight: 700,
            whiteSpace: "nowrap",
          }}
        >
          {toast.action.label}
        </Button>
      )}
      <Button
        variant="icon"
        size="small"
        aria-label="Dismiss notification"
        onClick={onRemove}
        icon={<X size={14} />}
        style={{ border: "none", background: "transparent", color: T.text.muted, flexShrink: 0 }}
      />
    </motion.div>
  );
});
