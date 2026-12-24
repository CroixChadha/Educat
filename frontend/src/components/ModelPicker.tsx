import React, { useEffect } from "react";
import { Check, ChevronDown, Settings } from "./icons";
import { useAppStore } from "../stores/useAppStore";
import { providerName } from "../utils/format";
import { usePopover } from "../utils/usePopover";

/** Which model answers, and a way to change it for this session. */
export const ModelPicker: React.FC = () => {
  const {
    activeView,
    providers,
    selectedProvider: tutorProvider,
    providerOverride,
    taskProviders,
    refreshProviders,
    setActiveView,
    setSelectedProvider,
  } = useAppStore();
  const { open, setOpen, ref } = usePopover();

  // Models reached over SSH only become available once their tunnel is up, which can be
  // after the first check. Keep checking while any of them is still missing.
  const waiting = providers.some((p) => p.id.startsWith("endpoint:") && !p.available);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => void refreshProviders(), 10_000);
    return () => window.clearInterval(timer);
  }, [waiting, refreshProviders]);

  const currentId =
    providerOverride ?? (activeView === "review" ? taskProviders.review : tutorProvider);
  const name = providerName(providers, currentId);
  const available = providers.find((p) => p.id === currentId)?.available ?? false;

  const choose = (id: string) => {
    setSelectedProvider(id);
    setOpen(false);
  };

  return (
    <div ref={ref} className="relative app-no-drag" data-tour="provider-selector">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Model: ${name}, ${available ? "available" : "not available"}`}
        title={`${name} (${available ? "available" : "not available"}). Click to change the model.`}
        onClick={() => {
          if (!open) void refreshProviders();
          setOpen(!open);
        }}
        className="btn-tool"
      >
        <StatusDot on={available} />
        <span className="truncate max-w-[104px] min-[1180px]:max-w-[190px]">{name}</span>
        <ChevronDown className="h-4 w-4 shrink-0" />
      </button>

      {open && (
        <div className="drop-menu right-0 w-[330px]">
          <p className="px-2.5 pt-1.5 pb-2 text-[14.5px] leading-snug text-ink-muted">
            The model you pick is used for everything until you close the app.
          </p>
          <div className="max-h-[50vh] overflow-y-auto">
            <button
              type="button"
              aria-pressed={providerOverride === null}
              onClick={() => choose("")}
              className="drop-item"
            >
              <span className="flex-1">Use my task settings</span>
              {providerOverride === null && <Check className="h-[18px] w-[18px] shrink-0" />}
            </button>
            {providers.map((provider) => (
              <button
                key={provider.id}
                type="button"
                aria-pressed={provider.id === providerOverride}
                title={provider.notes || undefined}
                onClick={() => choose(provider.id)}
                className="drop-item"
              >
                <StatusDot on={provider.available} />
                <span className="flex-1 min-w-0">
                  <span className="block truncate">{provider.name}</span>
                  {!provider.available && (
                    <span className="block text-xs font-normal text-ink-muted">Not available</span>
                  )}
                </span>
                {provider.id === providerOverride && (
                  <Check className="h-[18px] w-[18px] shrink-0" />
                )}
              </button>
            ))}
          </div>
          <div className="mt-1.5 pt-1.5 border-t border-hairline">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setActiveView("settings");
              }}
              className="drop-item"
            >
              <Settings className="h-5 w-5 shrink-0" />
              Set up models
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

const StatusDot: React.FC<{ on: boolean }> = ({ on }) => (
  <span
    aria-hidden="true"
    className={`h-[11px] w-[11px] shrink-0 rounded-full border border-ink/60 ${on ? "bg-go" : "bg-transparent"}`}
  />
);
