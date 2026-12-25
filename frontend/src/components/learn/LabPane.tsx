import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Brain,
  Bug,
  Check,
  FlaskConical,
  FolderOpen,
  Lightbulb,
  Loader2,
  Lock,
  MoreHorizontal,
  Play,
  Plus,
  Save,
  Swords,
} from "../icons";
import { api } from "../../api/client";
import { InteractiveCodeEditor } from "../InteractiveCodeEditor";
import { LabStarter } from "../LabStarter";
import { MessageContent } from "../MessageContent";
import { useOnboarding } from "../../onboarding/store";
import { useAppStore } from "../../stores/useAppStore";
import type {
  Concept,
  Exercise,
  ExerciseFile,
  HintLevel,
  LabLanguage,
  LabSolution,
  RunTestsResponse,
  TopicDetail,
} from "../../types/api";
import { LAB_STATUS, detectMonacoLanguage, guessLabLanguage } from "../../utils/format";
import { usePopover } from "../../utils/usePopover";
import { HintsPanel, TestsPanel, TestsStatus } from "./LabResults";

const README = "README.md";
/** With more hints than this, a pass no longer counts toward Learned (backend: MASTERED_MAX_HINTS). */
export const HINTS_THAT_COUNT = 2;
const LAB_ICONS: Record<string, React.ComponentType<{ className?: string }>> = { boss: Swords, debug: Bug };

/** What passing meant, given how the lab stood just before the run. */
function describePass(lab: Exercise, topic: TopicDetail | null, concept: Concept | null): string {
  if (lab.kind === "template") return "A good warm-up. It doesn’t count toward Learned; a lab on the concept does.";
  if (lab.provider === "mock") return "Passed. The demo tutor wrote this lab, so it’s practice and doesn’t count toward Learned.";
  if (lab.status === "passed") return "Still passing. You had already passed this lab, so nothing new is recorded.";
  const what =
    lab.kind === "boss"
      ? `every concept in ${topic?.modules.find((m) => m.id === lab.module_id)?.title ?? "this module"}`
      : (concept?.title ?? "this concept");
  if (lab.solution_available) return `Passed. It’s practice on ${what} and doesn’t count toward Learned, because the solution was open.`;
  if (lab.hints_used > HINTS_THAT_COUNT) return `Passed. It’s practice on ${what} and doesn’t count toward Learned, because it took more than ${HINTS_THAT_COUNT} hints.`;
  return `That counts. This pass is now evidence for ${what}.`;
}

/** The right half of Learn: a lab with its files, tests and hints, or the choice of a new one. */
export const LabPane: React.FC<{ onSuggestCards: () => void }> = ({ onSuggestCards }) => {
  const {
    activeTopic,
    activeConceptId,
    selectedProvider,
    exercises,
    activeExerciseId,
    setActiveExerciseId,
    upsertExercise,
    refreshActiveTopic,
    labJob,
    labStarterOpen,
    openLabStarter,
    setLabStarterOpen,
    pushToast,
  } = useAppStore();
  const offerTip = useOnboarding((state) => state.offerTip);
  const menu = usePopover();

  // Lab state
  const [labLanguage, setLabLanguage] = useState<LabLanguage>("python");
  const [solution, setSolution] = useState<LabSolution | null>(null);
  const [scaffolding, setScaffolding] = useState(false);
  const [workspacePath, setWorkspacePath] = useState("");
  const [files, setFiles] = useState<ExerciseFile[]>([]);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [draftContents, setDraftContents] = useState<Record<string, string>>({});
  const [dirtyPaths, setDirtyPaths] = useState<Record<string, boolean>>({});
  const [savingFile, setSavingFile] = useState(false);
  const [runningTests, setRunningTests] = useState(false);
  const [testResult, setTestResult] = useState<RunTestsResponse | null>(null);
  const [loadingHintLevel, setLoadingHintLevel] = useState<HintLevel | null>(null);
  // Every hint asked for counts, so the ones already given are kept to look at again
  const [hints, setHints] = useState<Partial<Record<HintLevel, string>>>({});
  const [hintLevel, setHintLevel] = useState<HintLevel | null>(null);
  const [below, setBelow] = useState<"tests" | "hints">("tests");
  const [passNote, setPassNote] = useState<string | null>(null);

  const activeConcept = activeTopic?.concepts.find((c) => c.id === activeConceptId) ?? null;

  const activeExercise = useMemo(() => {
    if (!activeExerciseId) return null;
    return exercises.find((e) => e.id === activeExerciseId) ?? null;
  }, [exercises, activeExerciseId]);

  const activeFile = useMemo(() => {
    if (!selectedFilePath) return null;
    return files.find((f) => f.path === selectedFilePath) ?? null;
  }, [files, selectedFilePath]);

  const topicText = activeTopic ? `${activeTopic.title} ${activeTopic.goal}` : "";
  useEffect(() => {
    if (topicText) setLabLanguage(guessLabLanguage(topicText));
  }, [topicText]);

  // The starter belongs to the concept it was opened on
  const starterConceptRef = useRef(activeConceptId);
  useEffect(() => {
    if (starterConceptRef.current === activeConceptId) return;
    starterConceptRef.current = activeConceptId;
    setLabStarterOpen(false);
  }, [activeConceptId, setLabStarterOpen]);

  // Load files when active exercise changes
  useEffect(() => {
    if (!activeExerciseId) {
      setFiles([]);
      setSelectedFilePath(null);
      setWorkspacePath("");
      setDraftContents({});
      setDirtyPaths({});
      setTestResult(null);
      setHints({});
      setHintLevel(null);
      setPassNote(null);
      setBelow("tests");
      return;
    }

    let cancelled = false;
    setTestResult(null);
    setHints({});
    setHintLevel(null);
    setPassNote(null);
    setBelow("tests");
    setSolution(null);
    api
      .getExerciseFiles(activeExerciseId)
      .then((res) => {
        if (cancelled) return;
        setWorkspacePath(res.workspace_path);
        // Instructions come first, then the files as the lab lists them
        setFiles([...res.files].sort((a, b) => Number(b.path === README) - Number(a.path === README)));
        const initialDrafts: Record<string, string> = {};
        for (const f of res.files) {
          initialDrafts[f.path] = f.content;
        }
        setDraftContents(initialDrafts);
        setDirtyPaths({});
        // A new lab opens on its instructions; one already under way opens on the code.
        const lab = useAppStore.getState().exercises.find((e) => e.id === activeExerciseId);
        const readme = res.files.find((f) => f.path === "README.md");
        const first =
          (lab?.status === "not_started" ? readme : undefined) ??
          res.files.find((f) => !f.read_only) ??
          res.files[0];
        setSelectedFilePath(first?.path ?? null);
      })
      .catch((err) => {
        if (!cancelled) {
          pushToast({
            kind: "error",
            title: "Failed to load lab files",
            description: err instanceof Error ? err.message : "Unknown error",
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeExerciseId, pushToast]);

  // Lab handlers
  const handleScaffoldLab = async () => {
    if (!activeConceptId || scaffolding) return;
    setScaffolding(true);
    try {
      const exercise = await api.scaffoldExercise(activeConceptId, {
        provider: selectedProvider,
        language: labLanguage,
      });
      upsertExercise(exercise);
      setLabStarterOpen(false);
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not create the warm-up lab",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setScaffolding(false);
    }
  };

  const saveCurrentFile = useCallback(async () => {
    if (!activeExerciseId || !selectedFilePath) return;
    const fileMeta = files.find((f) => f.path === selectedFilePath);
    if (!fileMeta || fileMeta.read_only) return;

    const content = draftContents[selectedFilePath] ?? fileMeta.content;
    setSavingFile(true);
    try {
      await api.saveExerciseFile(activeExerciseId, {
        path: selectedFilePath,
        content,
      });
      setFiles((prev) =>
        prev.map((f) => (f.path === selectedFilePath ? { ...f, content } : f))
      );
      setDirtyPaths((prev) => ({ ...prev, [selectedFilePath]: false }));
      pushToast({ kind: "success", title: `Saved ${selectedFilePath}` }, 2200);
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Save failed",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setSavingFile(false);
    }
  }, [activeExerciseId, selectedFilePath, files, draftContents, pushToast]);

  const saveFileRef = useRef(saveCurrentFile);
  useEffect(() => {
    saveFileRef.current = saveCurrentFile;
  }, [saveCurrentFile]);

  const handleShowSolution = async () => {
    if (!activeExerciseId) return;
    if (solution) {
      setSolution(null);
      return;
    }
    try {
      setSolution(await api.getLabSolution(activeExerciseId));
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not open the solution",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  const failedRuns = useRef(0);
  useEffect(() => {
    failedRuns.current = 0;
  }, [activeExerciseId]);

  const handleRunTests = async () => {
    if (!activeExerciseId || runningTests) return;
    // Whether a pass counts depends on how the lab stood before this run
    const before = activeExercise;
    setRunningTests(true);
    setTestResult(null);
    setPassNote(null);
    setBelow("tests");
    try {
      // Save every changed file, not only the open one, or the tests would run old code.
      for (const file of files.filter((f) => !f.read_only && dirtyPaths[f.path])) {
        const content = draftContents[file.path] ?? file.content;
        await api.saveExerciseFile(activeExerciseId, { path: file.path, content });
        setFiles((prev) => prev.map((f) => (f.path === file.path ? { ...f, content } : f)));
        setDirtyPaths((prev) => ({ ...prev, [file.path]: false }));
      }
      const res = await api.runExerciseTests(activeExerciseId);
      if (useAppStore.getState().activeExerciseId !== activeExerciseId) return;
      setTestResult(res);
      if (res.outcome === "inconclusive") return; // nothing is recorded; the panel says so
      upsertExercise(res.exercise);
      failedRuns.current = res.passed ? 0 : failedRuns.current + 1;
      if (failedRuns.current === 2) offerTip("stuck");
      // The warm-up lab doesn't count toward mastery
      if (res.passed && res.exercise.kind !== "template") offerTip("passed");
      if (res.passed && before) setPassNote(describePass(before, activeTopic, activeConcept));
      void refreshActiveTopic();
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Test execution error",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setRunningTests(false);
    }
  };

  const handleHint = async (level: HintLevel) => {
    if (!activeExercise || loadingHintLevel) return;
    if (hints[level]) {
      setHintLevel(level);
      return;
    }
    const exerciseId = activeExercise.id;
    setLoadingHintLevel(level);
    try {
      const res = await api.requestExerciseHint(exerciseId, { level, provider: selectedProvider });
      const current = useAppStore.getState().exercises.find((e) => e.id === exerciseId);
      if (!current || useAppStore.getState().activeExerciseId !== exerciseId) return;
      setHints((prev) => ({ ...prev, [level]: res.hint }));
      setHintLevel(level);
      upsertExercise({
        ...current,
        hints_used: res.hints_used,
        solution_available:
          current.solution_available || (level === 4 && current.kind !== "template"),
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Couldn’t get a hint",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setLoadingHintLevel(null);
    }
  };

  if (!activeExercise || labStarterOpen) {
    return (
      <section aria-label="Lab" className="flex-[1.22] min-w-0 flex flex-col border-l border-hairline">
        <LabStarter
          language={labLanguage}
          onLanguageChange={setLabLanguage}
          onWarmUp={() => void handleScaffoldLab()}
          warmUpBusy={scaffolding}
          onBack={activeExercise ? () => setLabStarterOpen(false) : undefined}
        />
      </section>
    );
  }

  const writing = labJob !== null && labJob.status !== "failed";
  const reading = solution !== null || activeFile?.path === README;
  const unsaved = activeFile && !activeFile.read_only && dirtyPaths[activeFile.path];

  return (
    <section
      aria-label="Lab"
      className="always-dark flex-[1.22] min-w-0 flex flex-col border-l border-hairline bg-canvas text-ink"
    >
      <div
        data-tour="lab-head"
        className="relative z-30 shrink-0 min-h-[58px] pl-5 pr-3 py-1.5 flex items-center gap-3 border-b border-hairline"
      >
        <h2 title={activeExercise.title} className="min-w-0 truncate text-[18px] font-[650]">
          {activeExercise.title}
        </h2>
        <span
          className={`shrink-0 text-[14.5px] ${
            activeExercise.status === "passed"
              ? "px-2 rounded-[5px] bg-learn text-[#46241a] font-semibold"
              : "text-ink-muted"
          }`}
        >
          {LAB_STATUS[activeExercise.status]}
        </span>
        <div ref={menu.ref} className="relative ml-auto shrink-0 flex flex-row-reverse items-center gap-1.5">
          <button
            type="button"
            aria-label="Lab options"
            title="Lab options"
            aria-expanded={menu.open}
            onClick={() => menu.setOpen(!menu.open)}
            className="btn-icon grid place-items-center h-[42px] w-[42px]"
          >
            <MoreHorizontal className="h-[22px] w-[22px]" />
          </button>
          <button
            type="button"
            onClick={() => setLabStarterOpen(true)}
            className={`btn-tool ${writing ? "" : "max-[1180px]:hidden"}`}
          >
            {writing ? <Loader2 className="h-[18px] w-[18px]" /> : <FlaskConical className="h-[18px] w-[18px]" />}
            {writing ? "Writing a lab…" : "New lab"}
          </button>
          {menu.open && (
            <div className="drop-menu right-0 w-[290px]">
              {exercises.length > 1 && (
                <div className="mb-1.5 pb-1.5 max-h-[40vh] overflow-y-auto border-b border-hairline">
                  {exercises.map((lab) => {
                    const Icon = LAB_ICONS[lab.kind ?? ""] ?? FlaskConical;
                    const current = lab.id === activeExerciseId;
                    return (
                      <button
                        key={lab.id}
                        type="button"
                        aria-current={current ? "true" : undefined}
                        onClick={() => {
                          menu.setOpen(false);
                          setActiveExerciseId(lab.id);
                        }}
                        className={`drop-item ${current ? "bg-pick hover:!bg-pick" : ""}`}
                      >
                        <Icon className="h-5 w-5 shrink-0" />
                        <span className="flex-1 min-w-0 truncate">{lab.title}</span>
                        {lab.status === "passed" && <Check className="h-[18px] w-[18px] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
              {[
                { label: "New lab", icon: Plus, onClick: () => setLabStarterOpen(true) },
                { label: "Suggest cards", icon: Brain, onClick: onSuggestCards },
                ...(workspacePath && window.learningDesktop
                  ? [
                      {
                        label: "Open the lab folder",
                        icon: FolderOpen,
                        onClick: () => void window.learningDesktop?.openPath(workspacePath),
                      },
                    ]
                  : []),
              ].map(({ label, icon: Icon, onClick }) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    menu.setOpen(false);
                    onClick();
                  }}
                  className="drop-item"
                >
                  <Icon className="h-5 w-5 shrink-0" />
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="shrink-0 pl-2 pr-3 flex items-center gap-2.5 border-b border-hairline">
        <div role="group" aria-label="Files" className="min-w-0 flex overflow-x-auto no-scrollbar">
          {files.map((file) => (
            <button
              key={file.path}
              type="button"
              aria-pressed={!solution && file.path === selectedFilePath}
              title={file.read_only ? `${file.path}: you can read this file but not change it` : file.path}
              onClick={() => {
                setSolution(null);
                setSelectedFilePath(file.path);
              }}
              className="line-tab"
            >
              {file.read_only && file.path !== README && <Lock className="h-[15px] w-[15px]" />}
              {file.path === README ? "Instructions" : file.path}
              {dirtyPaths[file.path] && (
                <span title="Unsaved changes" className="h-2 w-2 rounded-full bg-alert">
                  <span className="sr-only">Unsaved changes</span>
                </span>
              )}
            </button>
          ))}
          {activeExercise.solution_available && (
            <button
              type="button"
              aria-pressed={solution !== null}
              onClick={() => void handleShowSolution()}
              className="line-tab"
            >
              Solution
            </button>
          )}
        </div>
        <div className="ml-auto shrink-0 py-[7px] flex items-center gap-[7px]">
          {unsaved && (
            <button
              type="button"
              disabled={savingFile}
              onClick={() => void saveCurrentFile()}
              title="Save (Command or Control and S). Run tests also saves."
              className="btn-tool"
            >
              {savingFile ? <Loader2 className="h-[18px] w-[18px]" /> : <Save className="h-[18px] w-[18px]" />}
              Save
            </button>
          )}
          <button
            type="button"
            disabled={runningTests}
            onClick={() => void handleRunTests()}
            className="btn-main btn-cream btn-lg !min-h-[42px] !px-3.5 !pt-[7px] !pb-2.5 !text-[15.5px] whitespace-nowrap disabled:opacity-60"
          >
            {runningTests ? <Loader2 className="h-[18px] w-[18px]" /> : <Play className="h-[18px] w-[18px]" />}
            Run tests
          </button>
        </div>
      </div>

      <div className="relative flex-1 min-h-[140px]">
        {reading && (
          <div className="absolute inset-0 overflow-y-auto px-6 py-[18px]">
            <div className="max-w-[66ch] text-[16.5px] leading-[1.55]">
              <MessageContent
                content={
                  solution
                    ? `## One way to solve it\n\n${solution.explanation}\n\n${solution.files
                        .map(
                          (f) => `**${f.path}**\n\n\`\`\`${activeExercise.language}\n${f.content}\n\`\`\``
                        )
                        .join("\n\n")}`
                    : (activeFile?.content ?? "")
                }
              />
            </div>
          </div>
        )}
        {activeFile && !reading && (
          <InteractiveCodeEditor
            contextType="lab"
            contextId={activeExercise.id}
            filePath={activeFile.path}
            language={detectMonacoLanguage(activeFile.path)}
            value={draftContents[activeFile.path] ?? activeFile.content}
            readOnly={activeFile.read_only}
            provider={selectedProvider}
            height="100%"
            quiet
            fontSize={14.5}
            onChange={(nextVal) => {
              if (activeFile.read_only) return;
              setDraftContents((prev) => ({ ...prev, [activeFile.path]: nextVal }));
              setDirtyPaths((prev) => ({
                ...prev,
                [activeFile.path]: nextVal !== activeFile.content,
              }));
            }}
            onSave={() => void saveFileRef.current()}
          />
        )}
      </div>

      {passNote && (
        <div
          role="status"
          className="shrink-0 pl-5 pr-3.5 py-3 flex flex-wrap items-center gap-x-3.5 gap-y-2.5 bg-learn text-[#46241a]"
        >
          <Check className="h-[22px] w-[22px] shrink-0" strokeWidth={3} />
          <p className="flex-[1_1_210px] text-[16px] leading-snug">
            <strong className="font-[650]">{passNote.slice(0, passNote.indexOf(".") + 1)}</strong>
            {passNote.slice(passNote.indexOf(".") + 1)}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onSuggestCards} className="btn-tool on-color">
              <Brain className="h-[18px] w-[18px]" />
              Suggest cards
            </button>
            {activeConcept && (
              <button
                type="button"
                onClick={() =>
                  void openLabStarter(activeConcept.id, activeExercise.kind === "concept" ? "debug" : "concept")
                }
                className="btn-tool on-color"
              >
                {activeExercise.kind === "concept" ? (
                  <Bug className="h-[18px] w-[18px]" />
                ) : (
                  <FlaskConical className="h-[18px] w-[18px]" />
                )}
                {activeExercise.kind === "concept" ? "Break my code" : "Another lab"}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="shrink-0 h-[252px] [@media(max-height:760px)]:h-[190px] flex flex-col border-t border-hairline">
        <div className="shrink-0 pl-2 pr-4 flex items-center gap-0.5 border-b border-hairline">
          <div role="group" aria-label="Below your code" className="flex">
            <button type="button" aria-pressed={below === "tests"} onClick={() => setBelow("tests")} className="line-tab">
              Tests
            </button>
            <button type="button" aria-pressed={below === "hints"} onClick={() => setBelow("hints")} className="line-tab">
              <Lightbulb className="h-[18px] w-[18px]" />
              Hints
            </button>
          </div>
          <TestsStatus running={runningTests} result={testResult} />
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-5 pt-[13px] pb-3.5">
          {below === "tests" ? (
            <TestsPanel running={runningTests} result={testResult} lastOutput={activeExercise.last_run_output} />
          ) : (
            <HintsPanel
              lab={activeExercise}
              hints={hints}
              level={hintLevel}
              loading={loadingHintLevel}
              limit={HINTS_THAT_COUNT}
              onHint={(level) => void handleHint(level)}
            />
          )}
        </div>
      </div>
    </section>
  );
};
