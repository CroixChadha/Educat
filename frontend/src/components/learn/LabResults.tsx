import React from "react";
import { Loader2 } from "../icons";
import { MessageContent } from "../MessageContent";
import type { Exercise, HintLevel, RunTestsResponse } from "../../types/api";

type Outcome = "passed" | "failed" | "unclear";

const OUTCOMES: Record<Outcome, { label: string; square: string }> = {
  passed: { label: "Tests passed", square: "bg-learn" },
  failed: { label: "Tests failed", square: "bg-alert" },
  unclear: { label: "No clear result", square: "bg-check" },
};

const outcomeOf = (result: RunTestsResponse): Outcome =>
  result.outcome === "inconclusive" ? "unclear" : result.passed ? "passed" : "failed";

/** How the last run went, at the end of the bar whichever tab is open. */
export const TestsStatus: React.FC<{ running: boolean; result: RunTestsResponse | null }> = ({
  running,
  result,
}) => (
  <span role="status" className="ml-auto inline-flex items-center gap-[9px] text-[15.5px] font-semibold">
    {running ? (
      <>
        <Loader2 className="h-[18px] w-[18px]" />
        Running your tests
      </>
    ) : (
      result && (
        <>
          <span aria-hidden="true" className={`h-[13px] w-[13px] rounded-[3px] ${OUTCOMES[outcomeOf(result)].square}`} />
          {OUTCOMES[outcomeOf(result)].label}
          <span className="text-[14.5px] font-normal text-ink-muted">{result.duration_ms} ms</span>
        </>
      )
    )}
  </span>
);

export const TestsPanel: React.FC<{
  running: boolean;
  result: RunTestsResponse | null;
  lastOutput?: string | null;
}> = ({ running, result, lastOutput }) => {
  if (running) return null;
  if (result) {
    const output = [result.stdout, result.stderr].filter((text) => text.trim()).join("\n");
    return (
      <div className="flex flex-col gap-2.5">
        {result.outcome === "inconclusive" && (
          <p className="text-[15px] leading-snug">
            The tests didn’t finish with a clear result, so nothing was recorded. Check the output, then run
            them again.
          </p>
        )}
        <Output text={output || "The tests printed nothing."} />
      </div>
    );
  }
  if (lastOutput) {
    return (
      <div className="flex flex-col gap-2.5">
        <p className="text-[14.5px] text-ink-muted">From your last run</p>
        <Output text={lastOutput} />
      </div>
    );
  }
  return (
    <p className="max-w-[62ch] text-[15.5px] leading-normal text-ink-muted">
      Run the tests whenever you like. Your code runs in a locked-down sandbox with no internet.
    </p>
  );
};

/** The runner's own words, with the parts that say what went wrong picked out. */
const Output: React.FC<{ text: string }> = ({ text }) => (
  <pre className="font-mono text-[14px] leading-[1.6] whitespace-pre-wrap break-words">
    {text.split(/(\b(?:FAIL|FAILED|ERROR|\w+Error)\b)/).map((part, i) =>
      i % 2 ? (
        <span key={i} className="font-semibold text-alert-ink">
          {part}
        </span>
      ) : (
        part
      )
    )}
  </pre>
);

const HINTS: { level: HintLevel; name: string; what: string }[] = [
  { level: 1, name: "Idea", what: "Only the way to think about it" },
  { level: 2, name: "Steps", what: "The steps to take, without code" },
  { level: 3, name: "Clue", what: "Where the problem is" },
  { level: 4, name: "Walkthrough", what: "The whole way through" },
];

export const HintsPanel: React.FC<{
  lab: Exercise;
  /** Hints already given for this lab. Looking at one again doesn't use another. */
  hints: Partial<Record<HintLevel, string>>;
  level: HintLevel | null;
  loading: HintLevel | null;
  limit: number;
  onHint: (level: HintLevel) => void;
}> = ({ lab, hints, level, loading, limit, onHint }) => {
  const used = `${lab.hints_used} ${lab.hints_used === 1 ? "hint" : "hints"} used.`;
  const note =
    lab.status === "passed"
      ? used
      : lab.kind === "template" || lab.provider === "mock"
        ? `${used} This lab is practice, so it doesn’t count toward Learned.`
        : lab.solution_available
          ? "The solution is open, so passing now won’t count toward Learned."
          : `${used} Passing with up to ${limit} counts toward Learned. The walkthrough also opens the solution, and then it won’t.`;

  return (
    <div className="flex flex-col gap-[13px]">
      <div
        role="group"
        aria-label="Hints, from a nudge to a full walkthrough"
        className="grid grid-cols-4 gap-[7px]"
      >
        {HINTS.map(({ level: n, name, what }) => (
          <button
            key={n}
            type="button"
            title={what}
            aria-pressed={level === n}
            disabled={loading !== null}
            onClick={() => onHint(n)}
            className="hint-step"
          >
            {loading === n ? (
              <Loader2 className="h-[17px] w-[17px] shrink-0" />
            ) : (
              <span className="font-mono text-[13.5px]">{n}</span>
            )}
            {name}
          </button>
        ))}
      </div>
      <div aria-live="polite" className="max-w-[66ch] text-[16px] leading-[1.55]">
        {loading !== null ? (
          <p>Your tutor is reading your code…</p>
        ) : level !== null && hints[level] ? (
          <MessageContent content={hints[level]} />
        ) : (
          <p>Stuck is fine. Start with 1: it’s only a nudge.</p>
        )}
      </div>
      <p className="text-[14.5px] leading-[1.45] text-ink-muted">{note}</p>
    </div>
  );
};
