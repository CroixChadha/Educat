import React, { useEffect } from "react";
import { ArrowRight, Code2, KeyRound, Layers, Monitor, Play } from "../components/icons";
import type { ProviderSignIn } from "../types/api";
import { Step } from "./parts";
import { useOnboarding, type Choice } from "./store";
import { useFound } from "./useFound";

type IconType = React.ComponentType<{ className?: string }>;

/** Step 2: what is on this Mac already, and the other ways to get a model. */
export const Choose: React.FC = () => {
  const { choice, goTo, update, takeDemo } = useOnboarding();
  const { apps, ollama } = useFound();

  const rows: { id: Choice; icon: IconType; name: string; note: string; ready: boolean; status?: string }[] = [
    { id: "claude", icon: Code2, name: "Claude Code", note: "Uses your Claude plan", ...appStatus(apps.claude) },
    { id: "codex", icon: Code2, name: "Codex", note: "Uses your ChatGPT plan", ...appStatus(apps.codex) },
    {
      id: "ollama",
      icon: Layers,
      name: "Ollama",
      note: "Runs on this Mac, works offline",
      ready: Boolean(ollama?.length),
      status:
        ollama === undefined
          ? undefined
          : ollama === null
            ? "Not running"
            : ollama.length === 0
              ? "Running, no models yet"
              : `Running, ${ollama.length} model${ollama.length === 1 ? "" : "s"}`,
    },
  ];
  // Google moved personal accounts to another app, so this only helps those who already have it
  if (apps.gemini?.installed) {
    rows.push({
      id: "gemini",
      icon: Code2,
      name: "Gemini",
      note: "For Google Cloud plans and API keys",
      ...appStatus(apps.gemini),
    });
  }

  // Once everything has been looked at, suggest the first one that works right away
  const checked = Boolean(apps.claude && apps.codex && ollama !== undefined);
  const suggestion = rows.find((row) => row.ready)?.id;
  useEffect(() => {
    if (checked && suggestion && useOnboarding.getState().choice === null) update({ choice: suggestion });
  }, [checked, suggestion, update]);

  const next = () => {
    // The demo is picked on purpose and has nothing to connect or test
    if (choice === "demo") void takeDemo();
    else if (choice) goTo(3);
  };

  return (
    <Step
      title="Choose who teaches you"
      text="Educat needs an AI model. Here’s what it found on your Mac."
      onBack={() => goTo(1)}
      onSubmit={next}
      actions={
        <button type="submit" disabled={!choice} className="btn-main btn-lg disabled:opacity-50">
          Next
          <ArrowRight className="h-5 w-5" />
        </button>
      }
    >
      <div className="flex flex-col gap-[7px]">
        {rows.map(({ id, icon: Icon, name, note, ready, status }) => (
          <button
            key={id}
            type="button"
            aria-pressed={choice === id}
            onClick={() => update({ choice: id })}
            className="choice"
          >
            <Icon className="h-[25px] w-[25px] shrink-0" />
            <span className="flex-1 min-w-0">
              <span className="block text-[17px] font-[650] leading-tight">{name}</span>
              <span className="block text-[15px]">{note}</span>
            </span>
            <span className="flex items-center gap-2 text-[15px]">
              {status ? (
                <>
                  <span
                    aria-hidden="true"
                    className={`h-[11px] w-[11px] rounded-full border border-ink/60 ${ready ? "bg-go" : ""}`}
                  />
                  {status}
                </>
              ) : (
                <span className="text-ink-muted">Looking…</span>
              )}
            </span>
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-[9px]">
        <h2 className="text-[16px] font-[650]">Other ways</h2>
        <div className="grid grid-cols-3 gap-[9px]">
          <OtherWay id="key" icon={KeyRound} name="Paste an API key" note="OpenRouter, Together and others" />
          <OtherWay id="computer" icon={Monitor} name="Use another computer" note="A model on your own GPU machine" />
          <OtherWay id="demo" icon={Play} name="Try the demo" note="Canned answers, nothing counts" />
        </div>
      </div>
    </Step>
  );
};

function appStatus(app?: ProviderSignIn): { ready: boolean; status?: string } {
  if (!app) return { ready: false };
  if (!app.installed) return { ready: false, status: "Not installed" };
  if (app.signed_in === null) return { ready: true, status: "Installed" };
  return app.signed_in
    ? { ready: true, status: "Signed in" }
    : { ready: false, status: "Not signed in yet" };
}

const OtherWay: React.FC<{ id: Choice; icon: IconType; name: string; note: string }> = ({
  id,
  icon: Icon,
  name,
  note,
}) => {
  const { choice, update } = useOnboarding();
  return (
    <button
      type="button"
      aria-pressed={choice === id}
      onClick={() => update({ choice: id })}
      className="choice min-h-[84px] flex-col items-start justify-center gap-1 px-[15px]"
    >
      <span className="flex items-center gap-2.5 text-[16px] font-[650]">
        <Icon className="h-[23px] w-[23px] shrink-0" />
        {name}
      </span>
      <span className="text-[14.5px] leading-snug">{note}</span>
    </button>
  );
};
