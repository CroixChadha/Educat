import React, { useState } from "react";
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  ClipboardCheck,
  FlaskConical,
  GitBranch,
  GitPullRequest,
  RotateCcw,
} from "../components/icons";
import { useAppStore } from "../stores/useAppStore";
import type { ProviderTestResponse } from "../types/api";
import { providerName } from "../utils/format";
import { CommandLine, Step, Waiting } from "./parts";
import { useOnboarding } from "./store";

const SIGN_IN: Record<string, string> = {
  claude: "claude auth login",
  codex: "codex login",
  gemini: "gemini",
};

/** What went wrong, in words that say what to do about it. */
function explain(cause: ProviderTestResponse["cause"], name: string): { text: string; change?: string } {
  switch (cause) {
    case "sign_in":
      return { text: `${name} is installed, but it isn’t signed in.` };
    case "bad_key":
      return { text: "The service didn’t accept that key.", change: "Change the key" };
    case "no_model":
      return { text: "The service doesn’t have a model by that name for you.", change: "Pick another model" };
    case "limit":
      return { text: "You’ve reached a limit or run out of credit for this model." };
    case "unreachable":
      return { text: "Nothing answered. Check that the model is running and you’re online.", change: "Change the details" };
    case "slow":
      return { text: "It’s taking very long. Big models need time to load, so the next try may be quicker." };
    default:
      return { text: `${name} answered with an error.`, change: "Change the details" };
  }
}

/** Step 4: the model really says hello, or we say why it can't. */
export const CheckModel: React.FC = () => {
  const { goTo, providerId, runTest, test, update } = useOnboarding();
  const { providers, topics } = useAppStore();
  const [details, setDetails] = useState(false);
  const result = test.status === "done" ? test.result : null;
  const name = result?.ok || providerId?.startsWith("endpoint:")
    ? (providers.find((p) => p.id === providerId)?.name ?? "Your model")
    : providerName(providers, providerId);
  const problem = result && !result.ok ? explain(result.cause, name) : null;

  const back = () => {
    useOnboarding.setState({ test: { status: "idle" }, providerId: null });
    goTo(3);
  };

  const picture = (
    <div aria-live="polite" className="w-full px-8 flex flex-col gap-3.5">
      <p className="self-end max-w-[340px] px-[17px] py-[13px] rounded-xl border border-ink/60 bg-canvas text-[16.5px] leading-snug">
        Say hello to a new learner in one short, friendly sentence.
      </p>
      {result?.ok ? (
        <>
          <p className="self-start max-w-[340px] px-[17px] py-[13px] rounded-xl border border-ink/60 bg-pick text-[16.5px] leading-snug">
            {result.reply}
          </p>
          <p className="flex items-center gap-2 text-[15px]">
            <ClipboardCheck className="h-[21px] w-[21px] shrink-0" />
            Answered in {(result.latency_ms / 1000).toFixed(1)} seconds
          </p>
        </>
      ) : problem ? (
        <p className="self-start max-w-[340px] px-[17px] py-[13px] rounded-xl border border-dashed border-ink/60 text-[16.5px]">
          No answer
        </p>
      ) : (
        <div className="self-start px-5 py-4 rounded-xl border border-ink/60 bg-pick">
          <Waiting>Thinking</Waiting>
        </div>
      )}
    </div>
  );

  if (problem && result) {
    return (
      <Step
        title="Almost there"
        text={problem.text}
        picture={picture}
        pictureClass="bg-alert-soft"
        onBack={back}
        onSubmit={() => void runTest()}
        actions={
          <button type="submit" className="btn-main btn-lg">
            <RotateCcw className="h-5 w-5" />
            Test again
          </button>
        }
      >
        {result.cause === "sign_in" && providerId && SIGN_IN[providerId] && (
          <div className="flex flex-col gap-2.5">
            <p className="text-[16px] leading-normal">Open Terminal, paste this and follow the steps. Then come back.</p>
            <CommandLine command={SIGN_IN[providerId]} />
          </div>
        )}
        <div className="flex flex-wrap gap-2.5">
          {problem.change && (
            <button type="button" onClick={back} className="btn-tool">
              {problem.change}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              useOnboarding.setState({ test: { status: "idle" }, providerId: null });
              goTo(2);
            }}
            className="btn-tool"
          >
            Choose another model
          </button>
        </div>
        {result.detail && (
          <div>
            <button
              type="button"
              aria-expanded={details}
              onClick={() => setDetails(!details)}
              className="btn-icon -ml-2 min-h-10 px-2 flex items-center gap-2 text-[15px] font-semibold"
            >
              Show details
              <ChevronDown className={`h-[17px] w-[17px] transition-transform ${details ? "rotate-180" : ""}`} />
            </button>
            {details && (
              <pre className="mt-1 max-h-40 overflow-auto px-3.5 py-3 rounded-lg bg-sidebar font-mono text-[14px] whitespace-pre-wrap break-words">
                {result.detail}
              </pre>
            )}
          </div>
        )}
      </Step>
    );
  }

  const next = () => {
    update({ step: 5 });
    // Someone finishing setup later already has a topic
    if (topics.length > 0) useOnboarding.getState().finish();
  };

  return (
    <Step
      title={result ? `${name} is ready` : "Let’s say hello"}
      text={
        result
          ? "It answered, so you’re connected. You can change models any time."
          : "Waiting for a real answer. A big model on your own computer can take a minute to load."
      }
      picture={picture}
      pictureClass="bg-go-soft"
      onBack={back}
      onSubmit={() => result && next()}
      actions={
        <button type="submit" disabled={!result} className="btn-main btn-lg disabled:opacity-50">
          {topics.length > 0 ? "Done" : "Next"}
          <ArrowRight className="h-5 w-5" />
        </button>
      }
    >
      {result && (
        <div className="pt-4 flex flex-col gap-3 border-t border-hairline">
          <h2 className="text-[17px] font-[650]">Used for everything</h2>
          <ul className="flex flex-wrap gap-x-[22px] gap-y-2.5 text-[15.5px] font-[550]">
            {[
              { icon: BookOpen, name: "Lessons" },
              { icon: GitBranch, name: "Maps" },
              { icon: FlaskConical, name: "Labs" },
              { icon: GitPullRequest, name: "Reviews" },
            ].map(({ icon: Icon, name: job }) => (
              <li key={job} className="flex items-center gap-2">
                <Icon className="h-[21px] w-[21px]" />
                {job}
              </li>
            ))}
          </ul>
          <p className="text-[15px] text-ink-muted">Settings can give each job a model of its own.</p>
        </div>
      )}
    </Step>
  );
};
