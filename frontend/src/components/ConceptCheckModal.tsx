import React, { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, ClipboardCheck, Loader2, Plus, X, XCircle } from "lucide-react";
import { api } from "../api/client";
import { useAppStore } from "../stores/useAppStore";
import type { ConceptCheck } from "../types/api";
import { MASTERY_META } from "../utils/format";

const pct = (score: number) => `${Math.round(score * 100)}%`;

/** Phase 3 Stage B: the "Test me" check. Three short answers, graded, recorded as evidence. */
export const ConceptCheckModal: React.FC = () => {
  const { checkTarget, closeCheck } = useAppStore();
  if (!checkTarget) return null;
  // Keyed, so starting a check on another concept always begins from a clean state.
  return (
    <CheckDialog
      key={`${checkTarget.conceptId}:${checkTarget.kind}`}
      conceptId={checkTarget.conceptId}
      kind={checkTarget.kind}
      onClose={closeCheck}
    />
  );
};

const CheckDialog: React.FC<{
  conceptId: string;
  kind: "quick" | "prereq";
  onClose: () => void;
}> = ({ conceptId, kind, onClose }) => {
  const { activeTopic, providers, selectedProvider, refreshActiveTopic, pushToast } = useAppStore();
  const concept = activeTopic?.concepts.find((c) => c.id === conceptId);

  const [provider, setProvider] = useState(selectedProvider);
  const [check, setCheck] = useState<ConceptCheck | null>(null);
  const [answers, setAnswers] = useState<string[]>([]);
  const [busy, setBusy] = useState<"creating" | "grading" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [logged, setLogged] = useState<string[]>([]);
  const started = useRef(false);

  const graded = check?.status === "graded";
  const hasUnsentAnswers = !graded && answers.some((a) => a.trim());
  const providerName = providers.find((p) => p.id === provider)?.name ?? provider;

  const createCheck = useCallback(async () => {
    setBusy("creating");
    setError(null);
    try {
      const created = await api.createCheck(conceptId, { kind, provider });
      setCheck(created);
      setAnswers(created.questions.map(() => ""));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not write the questions");
    } finally {
      setBusy(null);
    }
  }, [conceptId, kind, provider]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void createCheck();
  }, [createCheck]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Never throw away typed answers on a stray Escape.
      if (e.key === "Escape" && busy !== "grading" && !hasUnsentAnswers) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, hasUnsentAnswers, onClose]);

  const submit = async () => {
    if (!check || busy) return;
    setBusy("grading");
    setError(null);
    try {
      setCheck(await api.submitCheck(check.id, { answers, provider }));
      await refreshActiveTopic();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not grade your answers");
    } finally {
      setBusy(null);
    }
  };

  const logMisconception = async (description: string) => {
    try {
      await api.createMisconception(conceptId, { description });
      setLogged((prev) => [...prev, description]);
      await refreshActiveTopic();
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not add misconception",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  const providerSelect = (
    <label className="inline-flex items-center gap-2 text-[11px] text-ink-muted min-w-0">
      {check ? "Graded by" : "Written by"}
      <select
        value={provider}
        disabled={busy !== null}
        onChange={(e) => setProvider(e.target.value)}
        className="min-w-0 max-w-[220px] rounded-lg bg-canvas border border-hairline px-2 py-1 text-[11px] text-ink focus:outline-none focus:border-accent"
      >
        {providers
          .filter((p) => p.available || p.id === provider)
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.available ? "" : " (unavailable)"}
            </option>
          ))}
      </select>
    </label>
  );

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/45 dark:bg-black/70 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="concept-check-title"
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl bg-card border border-hairline shadow-2xl overflow-hidden"
      >
        <div className="shrink-0 flex items-center justify-between gap-3 px-5 py-4 border-b border-hairline bg-sidebar/50">
          <div className="flex items-center gap-2.5 min-w-0">
            <ClipboardCheck className="h-5 w-5 text-accent shrink-0" />
            <div className="min-w-0">
              <h3
                id="concept-check-title"
                className="font-editorial text-base font-semibold text-ink truncate"
              >
                {concept?.title ?? "Concept check"}
              </h3>
              <p className="text-[11px] text-ink-muted">
                {kind === "prereq" ? "Prerequisite check" : "Quick check"}: answer from memory, in
                your own words
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy === "grading"}
            aria-label="Close check"
            className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-elevated disabled:opacity-40 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {busy === "creating" && (
            <p className="inline-flex items-center gap-2 text-xs text-ink-muted">
              <Loader2 className="h-4 w-4 animate-spin text-accent" />
              {providerName} is writing three questions…
            </p>
          )}

          {check && check.question_source === "offline" && !graded && (
            <p className="text-[11px] text-ink-muted">
              These are general questions
              {check.provider === "mock"
                ? ", because the offline mock tutor is selected."
                : ", because the model's reply couldn't be used."}
            </p>
          )}

          {graded && check && (
            <div
              role="status"
              className={`rounded-xl border px-4 py-3 ${
                check.passed
                  ? "bg-emerald-500/10 border-emerald-600/30"
                  : "bg-amber-500/10 border-amber-600/30"
              }`}
            >
              <p className="flex items-center gap-2 text-sm font-semibold text-ink">
                {check.passed ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <XCircle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                )}
                {check.passed ? "Passed" : "Not yet"}: {pct(check.score ?? 0)}
                <span className="font-normal text-ink-muted">
                  (pass is {pct(check.pass_score)})
                </span>
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                {check.evidence_level &&
                  `The evidence now says ${MASTERY_META[check.evidence_level].label}. `}
                {check.evidence_level === "practicing" &&
                  "Mastered needs a lab passed with at most 2 hints, checks passed on 2 different days, and no open misconceptions."}
                {check.grader === "offline" &&
                  " Graded offline by matching keywords, so treat the score as rough."}
              </p>
            </div>
          )}

          {check?.questions.map((q) => {
            const result = graded ? check.results.find((r) => r.index === q.index) : undefined;
            return (
              <div key={q.index} className="space-y-2">
                <label
                  htmlFor={`check-answer-${q.index}`}
                  className="block font-editorial text-[14px] leading-relaxed text-ink"
                >
                  {q.index + 1}. {q.question}
                </label>
                <textarea
                  id={`check-answer-${q.index}`}
                  rows={3}
                  autoFocus={q.index === 0}
                  readOnly={graded || busy === "grading"}
                  value={answers[q.index] ?? ""}
                  onChange={(e) =>
                    setAnswers((prev) => prev.map((a, i) => (i === q.index ? e.target.value : a)))
                  }
                  className="w-full px-3 py-2 rounded-xl bg-canvas border border-hairline text-[13px] text-ink focus:outline-none focus:border-accent read-only:opacity-75"
                />
                {result && (
                  <div className="text-xs text-ink-muted space-y-1">
                    <p>
                      <span className="font-mono font-semibold text-ink">{pct(result.score)}</span>{" "}
                      {result.feedback}
                    </p>
                    {result.expected_points.length > 0 && (
                      <p className="text-ink-faint">
                        A full answer covers: {result.expected_points.join("; ")}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {graded && check && check.suggested_misconceptions.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-ink">
                Possible misconceptions. Add the ones that are true for you:
              </p>
              {check.suggested_misconceptions.map((m) => (
                <div
                  key={m}
                  className="flex items-center justify-between gap-3 rounded-xl border border-hairline bg-canvas px-3 py-2"
                >
                  <span className="text-xs text-ink-muted">{m}</span>
                  <button
                    type="button"
                    disabled={logged.includes(m)}
                    onClick={() => void logMisconception(m)}
                    className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-accent border border-hairline hover:bg-elevated disabled:opacity-50 transition-colors"
                  >
                    {!logged.includes(m) && <Plus className="h-3 w-3" />}
                    {logged.includes(m) ? "Added" : "Add to ledger"}
                  </button>
                </div>
              ))}
            </div>
          )}

          {error && (
            <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">
              {error}
            </p>
          )}
        </div>

        <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-t border-hairline bg-sidebar/50">
          {graded ? <span /> : providerSelect}
          {graded ? (
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg transition-colors"
            >
              Done
            </button>
          ) : check ? (
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy !== null || !answers.some((a) => a.trim())}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg disabled:opacity-40 transition-colors"
            >
              {busy === "grading" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {busy === "grading" ? "Grading…" : "Grade my answers"}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void createCheck()}
              disabled={busy !== null}
              className="px-4 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg disabled:opacity-40 transition-colors"
            >
              Try again
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
