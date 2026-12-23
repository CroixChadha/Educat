import React from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { useAppStore } from "../stores/useAppStore";

const KIND_STYLES = {
  info: {
    border: "border-accent/35",
    icon: Info,
    iconColor: "text-accent",
  },
  success: {
    border: "border-emerald-500/35",
    icon: CheckCircle2,
    iconColor: "text-emerald-600 dark:text-emerald-400",
  },
  warning: {
    border: "border-amber-500/35",
    icon: AlertTriangle,
    iconColor: "text-amber-600 dark:text-amber-400",
  },
  error: {
    border: "border-rose-500/35",
    icon: XCircle,
    iconColor: "text-rose-600 dark:text-rose-400",
  },
};

export const ToastHost: React.FC = () => {
  const { toasts, dismissToast } = useAppStore();

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-96 max-w-[calc(100vw-2rem)] pointer-events-none">
      {toasts.map((toast) => {
        const style = KIND_STYLES[toast.kind];
        const Icon = style.icon;
        return (
          <div
            key={toast.id}
            className={`pointer-events-auto rounded-2xl bg-card/95 backdrop-blur-md border ${style.border} p-3.5 shadow-xl flex items-start gap-3`}
          >
            <Icon className={`h-4 w-4 shrink-0 mt-0.5 ${style.iconColor}`} />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-ink">{toast.title}</p>
              {toast.description && (
                <p className="mt-0.5 text-[11px] text-ink-muted break-words leading-relaxed">
                  {toast.description}
                </p>
              )}
              {toast.action && (
                <button
                  type="button"
                  onClick={() => {
                    toast.action?.onClick();
                    dismissToast(toast.id);
                  }}
                  className="mt-2 inline-flex items-center px-2.5 py-1 rounded-lg text-[11px] font-medium bg-accent/15 hover:bg-accent/20 text-accent border border-accent/30 transition-colors"
                >
                  {toast.action.label}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              className="p-0.5 rounded-md text-ink-faint hover:text-ink transition-colors"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
