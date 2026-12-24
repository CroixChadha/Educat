import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  Brain,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Code2,
  FolderOpen,
  ImagePlus,
  Layers,
  Lightbulb,
  Loader2,
  Lock,
  MessageSquarePlus,
  Mic,
  Play,
  Save,
  Send,
  Sparkles,
  Terminal,
  X,
  XCircle,
} from "lucide-react";
import { ApiError, api, backendAssetUrl, buildWsUrl } from "../api/client";
import { CardSuggestModal } from "../components/CardSuggestModal";
import { InteractiveCodeEditor } from "../components/InteractiveCodeEditor";
import { LabStarter } from "../components/LabStarter";
import { MasteryHint } from "../components/MasteryHint";
import { MessageContent } from "../components/MessageContent";
import { PrerequisiteBanner } from "../components/PrerequisiteBanner";
import { VoiceControlBar } from "../components/VoiceControlBar";
import { useAppStore } from "../stores/useAppStore";
import type {
  ContextEstimate,
  ExerciseFile,
  HintLevel,
  LabLanguage,
  LabSolution,
  Message,
  MessageAttachment,
  RecallCardSource,
  RunTestsResponse,
  SessionWsServerEvent,
  TutorMode,
} from "../types/api";
import {
  EXERCISE_STATUS_META,
  MASTERY_META,
  TUTOR_MODE_META,
  detectMonacoLanguage,
  guessLabLanguage,
  providerName,
} from "../utils/format";

const TUTOR_MODES: TutorMode[] = ["explain", "socratic", "feynman", "lab_coach"];

const ACCEPTED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGES_PER_MESSAGE = 4;
const DEFAULT_IMAGE_PROMPT = "What do you see in this image, and what should I learn from it?";
/** Above this, warn that a local model may take a while to read the prompt. */
const LARGE_PROMPT_TOKENS = 32_000;

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      resolve(result.includes(",") ? result.split(",", 2)[1] : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
}

function formatTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n);
}

const HINT_LEVELS: { level: HintLevel; short: string; label: string; subtitle: string }[] = [
  { level: 1, short: "L1", label: "Conceptual", subtitle: "Mental model & intuition only" },
  { level: 2, short: "L2", label: "Steps", subtitle: "Logical structure & sub-steps" },
  { level: 3, short: "L3", label: "Bug Clue", subtitle: "Pinpoint the failing assumption" },
  { level: 4, short: "L4", label: "Walkthrough", subtitle: "Guided code skeleton" },
];

const QUICK_PROMPTS: Record<TutorMode, string[]> = {
  explain: [
    "Explain the core mental model and one common pitfall.",
    "Give me a minimal concrete example I can trace by hand.",
  ],
  socratic: [
    "Quiz me on this concept with a tricky edge case.",
    "Ask me a question to test whether I truly understand this.",
  ],
  feynman: [
    "I'll explain this concept in my own words—spot any hand-waving.",
    "Challenge my intuition on why this mechanism is needed.",
  ],
  lab_coach: [
    "Help me form a hypothesis for why my lab tests are failing.",
    "Review my approach without giving away the solution.",
  ],
};

export const StudyWorkspace: React.FC = () => {
  const {
    activeTopic,
    activeConceptId,
    providers,
    selectedProvider,
    providerOverride,
    taskProviders,
    tutorMode,
    activeSessionId,
    messages,
    exercises,
    activeExerciseId,
    setActiveConceptId,
    setSelectedProvider,
    setTutorMode,
    setActiveExerciseId,
    setActiveSessionId,
    setMessages,
    appendMessage,
    upsertExercise,
    loadConceptExercises,
    ensureSessionForConcept,
    refreshActiveTopic,
    openCheck,
    labJob,
    labStarterOpen,
    setLabStarterOpen,
    pushToast,
    setNewTopicModalOpen,
  } = useAppStore();

  // Chat state
  const [composerText, setComposerText] = useState("");
  const [sending, setSending] = useState(false);
  const [streamStatus, setStreamStatus] = useState<string | null>(null);
  const [streamingContent, setStreamingContent] = useState("");
  const [handoffBanner, setHandoffBanner] = useState<{ from: string; to: string } | null>(
    null
  );
  const [rateLimitAlert, setRateLimitAlert] = useState<{
    provider: string;
    detail: string;
  } | null>(null);
  const [voiceModeEnabled, setVoiceModeEnabled] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState("");
  const [voiceStreamingReply, setVoiceStreamingReply] = useState("");
  const chatEndRef = useRef<HTMLDivElement>(null);
  const activeWsRef = useRef<WebSocket | null>(null);

  // Phase 3 (1.1): images waiting to be sent with the next message
  const [pendingAttachments, setPendingAttachments] = useState<MessageAttachment[]>([]);
  const [uploadingImages, setUploadingImages] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  // Phase 3 (1.3): high-context mode + token estimate for the next turn
  const [contextEstimate, setContextEstimate] = useState<ContextEstimate | null>(null);
  const [togglingHighContext, setTogglingHighContext] = useState(false);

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
  const [activeHint, setActiveHint] = useState<{ level: number; hint: string } | null>(null);
  const [labMenuOpen, setLabMenuOpen] = useState(false);
  const labMenuRef = useRef<HTMLDivElement>(null);
  // Phase 3 Stage D: Self-writing recall card suggestions modal
  const [suggestCardsSource, setSuggestCardsSource] = useState<RecallCardSource | null>(null);

  // Close Lab Options menu on outside click or Escape
  useEffect(() => {
    if (!labMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (labMenuRef.current && !labMenuRef.current.contains(e.target as Node)) {
        setLabMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLabMenuOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKey);
    };
  }, [labMenuOpen]);

  const activeConcept = useMemo(() => {
    if (!activeTopic || !activeConceptId) return null;
    return activeTopic.concepts.find((c) => c.id === activeConceptId) ?? null;
  }, [activeTopic, activeConceptId]);

  const activeExercise = useMemo(() => {
    if (!activeExerciseId) return null;
    return exercises.find((e) => e.id === activeExerciseId) ?? null;
  }, [exercises, activeExerciseId]);

  const activeFile = useMemo(() => {
    if (!selectedFilePath) return null;
    return files.find((f) => f.path === selectedFilePath) ?? null;
  }, [files, selectedFilePath]);

  // Auto-scroll chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamingContent, voiceTranscript, voiceStreamingReply]);

  // Cleanup WS on unmount
  useEffect(() => {
    return () => {
      if (activeWsRef.current) {
        activeWsRef.current.close();
        activeWsRef.current = null;
      }
    };
  }, []);

  // Ensure session when topic/concept changes
  useEffect(() => {
    if (!activeTopic) return;
    if (!activeSessionId) {
      void ensureSessionForConcept(activeConceptId);
    }
  }, [activeTopic, activeConceptId, activeSessionId, ensureSessionForConcept]);

  const topicText = activeTopic ? `${activeTopic.title} ${activeTopic.goal}` : "";
  useEffect(() => {
    if (topicText) setLabLanguage(guessLabLanguage(topicText));
  }, [topicText]);

  // The starter belongs to the concept it was opened on
  useEffect(() => {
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
      setActiveHint(null);
      return;
    }

    let cancelled = false;
    setTestResult(null);
    setActiveHint(null);
    setSolution(null);
    api
      .getExerciseFiles(activeExerciseId)
      .then((res) => {
        if (cancelled) return;
        setWorkspacePath(res.workspace_path);
        setFiles(res.files);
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

  const handleSelectConcept = async (conceptId: string) => {
    setActiveConceptId(conceptId);
    setHandoffBanner(null);
    setRateLimitAlert(null);
    setVoiceTranscript("");
    setVoiceStreamingReply("");
    await Promise.all([
      loadConceptExercises(conceptId),
      ensureSessionForConcept(conceptId),
    ]);
  };

  const handleVoiceMessagesCommitted = useCallback(
    (userMsg: Message, assistantMsg: Message) => {
      appendMessage(userMsg);
      appendMessage(assistantMsg);
      setVoiceTranscript("");
      setVoiceStreamingReply("");
    },
    [appendMessage]
  );

  const handleVoiceStreamingDelta = useCallback(
    (transcript: string, deltaAccumulated: string) => {
      setVoiceTranscript(transcript);
      setVoiceStreamingReply(deltaAccumulated);
    },
    []
  );

  const handleEnsureVoiceSession = useCallback(async () => {
    const session = await ensureSessionForConcept(activeConceptId);
    return session?.id ?? null;
  }, [ensureSessionForConcept, activeConceptId]);

  const handleNewSession = async () => {
    if (!activeTopic) return;
    try {
      const created = await api.createSession({
        topic_id: activeTopic.id,
        concept_id: activeConceptId,
        provider: selectedProvider,
        mode: tutorMode,
      });
      setActiveSessionId(created.id);
      setMessages([]);
      setHandoffBanner(null);
      setRateLimitAlert(null);
      setVoiceTranscript("");
      setVoiceStreamingReply("");
      pushToast({ kind: "info", title: "Started fresh study session" });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not start session",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  const sendViaRest = useCallback(
    async (
      sessionId: string,
      content: string,
      providerToUse: string,
      attachments: MessageAttachment[] = []
    ) => {
      try {
        const res = await api.sendMessageRest(sessionId, {
          content,
          mode: tutorMode,
          provider: providerToUse,
          editor_context_id: activeExercise?.id ?? null,
          attachments: attachments.map((a) => a.id),
        });
        appendMessage(res.user_message);
        appendMessage(res.assistant_message);
        if (res.handoff_occurred && res.from_provider && res.to_provider) {
          setHandoffBanner({ from: res.from_provider, to: res.to_provider });
          pushToast({
            kind: "info",
            title: `Context handed off: ${providerName(providers, res.from_provider)} → ${providerName(providers, res.to_provider)}`,
          });
        }
      } catch (err) {
        // Unsent text and images go back into the composer so nothing is lost.
        setComposerText((current) => current || content);
        if (attachments.length) setPendingAttachments(attachments);
        if (err instanceof ApiError && err.rateLimited) {
          setRateLimitAlert({ provider: providerToUse, detail: err.detail });
        } else {
          pushToast({
            kind: "error",
            title: "Tutor request failed",
            description: err instanceof Error ? err.message : "Unknown error",
          });
        }
      } finally {
        setSending(false);
        setStreamStatus(null);
        setStreamingContent("");
      }
    },
    [tutorMode, activeExercise?.id, appendMessage, pushToast, providers]
  );

  const handleSendMessage = async (overrideText?: string, overrideProvider?: string) => {
    const attachments = overrideText ? [] : pendingAttachments;
    const text =
      (overrideText ?? composerText).trim() || (attachments.length ? DEFAULT_IMAGE_PROMPT : "");
    if (!text || sending || uploadingImages || !activeTopic) return;

    const providerToUse = overrideProvider ?? selectedProvider;
    setSending(true);
    setRateLimitAlert(null);
    setStreamStatus("Connecting to tutor…");
    setStreamingContent("");
    if (!overrideText) {
      setComposerText("");
      setPendingAttachments([]);
    }

    let sessionId = activeSessionId;
    if (!sessionId) {
      const session = await ensureSessionForConcept(activeConceptId);
      sessionId = session?.id ?? null;
    }
    if (!sessionId) {
      setSending(false);
      setStreamStatus(null);
      return;
    }

    // Attempt WebSocket streaming first, fall back to REST if connection fails before open
    let opened = false;
    let settled = false;

    try {
      const ws = new WebSocket(buildWsUrl(`/ws/sessions/${encodeURIComponent(sessionId)}`));
      activeWsRef.current = ws;

      ws.onopen = () => {
        opened = true;
        setStreamStatus(`Streaming via ${providerName(providers, providerToUse)} (${TUTOR_MODE_META[tutorMode].label})…`);
        ws.send(
          JSON.stringify({
            type: "message",
            content: text,
            mode: tutorMode,
            provider: providerToUse,
            hint_level: null,
            editor_context_id: activeExercise?.id ?? null,
            attachments: attachments.map((a) => a.id),
          })
        );
      };

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data as string) as SessionWsServerEvent;
          if (payload.type === "status") {
            setStreamStatus(payload.detail);
          } else if (payload.type === "handoff") {
            setHandoffBanner({ from: payload.from_provider, to: payload.to_provider });
            pushToast({
              kind: "info",
              title: `Automatic Handoff: ${providerName(providers, payload.from_provider)} → ${providerName(providers, payload.to_provider)}`,
              description: "Carried mastery state, misconceptions, lab progress & recent turns.",
            });
          } else if (payload.type === "delta") {
            setStreamingContent((prev) => prev + payload.content);
          } else if (payload.type === "complete") {
            settled = true;
            appendMessage(payload.user_message);
            appendMessage(payload.assistant_message);
            setStreamingContent("");
            setStreamStatus(null);
            setSending(false);
            ws.close();
          } else if (payload.type === "error") {
            settled = true;
            setComposerText((current) => current || text);
            if (attachments.length) setPendingAttachments(attachments);
            setStreamingContent("");
            setStreamStatus(null);
            setSending(false);
            if (payload.rate_limited) {
              setRateLimitAlert({ provider: providerToUse, detail: payload.detail });
            } else {
              pushToast({
                kind: "error",
                title: "Tutor error",
                description: payload.detail,
              });
            }
            ws.close();
          }
        } catch {
          // ignore malformed frame
        }
      };

      ws.onerror = () => {
        if (!opened && !settled) {
          settled = true;
          ws.close();
          void sendViaRest(sessionId!, text, providerToUse, attachments);
        }
      };

      ws.onclose = () => {
        if (activeWsRef.current === ws) {
          activeWsRef.current = null;
        }
        if (!settled) {
          if (!opened) {
            settled = true;
            void sendViaRest(sessionId!, text, providerToUse, attachments);
          } else {
            setSending(false);
            setStreamStatus(null);
          }
        }
      };
    } catch {
      await sendViaRest(sessionId, text, providerToUse, attachments);
    }
  };

  // ---------------- Phase 3 (1.1): image attachments ----------------
  const voiceProvider = providerOverride ?? taskProviders.voice;
  const selectedProviderInfo = providers.find((p) => p.id === selectedProvider);
  const selectedSupportsVision = Boolean(selectedProviderInfo?.supports_vision);
  const visionProviders = providers.filter(
    (p) => p.supports_vision && p.available && p.id !== "mock"
  );

  const handleImageFiles = async (fileList: FileList | File[]) => {
    const images = Array.from(fileList).filter((f) => ACCEPTED_IMAGE_TYPES.includes(f.type));
    if (images.length === 0) {
      pushToast({ kind: "error", title: "Only PNG, JPEG, GIF or WebP images can be attached" });
      return;
    }
    const room = MAX_IMAGES_PER_MESSAGE - pendingAttachments.length;
    if (room <= 0) {
      pushToast({ kind: "error", title: `At most ${MAX_IMAGES_PER_MESSAGE} images per message` });
      return;
    }
    let sessionId = activeSessionId;
    if (!sessionId) {
      const session = await ensureSessionForConcept(activeConceptId);
      sessionId = session?.id ?? null;
    }
    if (!sessionId) return;

    setUploadingImages(true);
    try {
      for (const file of images.slice(0, room)) {
        if (file.size > MAX_IMAGE_BYTES) {
          pushToast({ kind: "error", title: `${file.name || "Image"} is larger than 8 MB` });
          continue;
        }
        const data_base64 = await readFileAsBase64(file);
        const uploaded = await api.uploadAttachment(sessionId, {
          file_name: file.name || "pasted-image.png",
          mime: file.type,
          data_base64,
        });
        setPendingAttachments((prev) => [...prev, uploaded]);
      }
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not attach image",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setUploadingImages(false);
    }
  };

  const handleComposerPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
    if (files.length) {
      e.preventDefault();
      void handleImageFiles(files);
    }
  };

  // ---------------- Phase 3 (1.2): save a tutor diagram to the concept note ----------------
  const handleSaveDiagram = async (code: string) => {
    if (!activeTopic || !activeConceptId) {
      pushToast({ kind: "error", title: "Pick a concept first to save diagrams to its note" });
      return;
    }
    try {
      const notes = await api.listNotes(activeTopic.id);
      const existing = notes.find((n) => n.concept_id === activeConceptId);
      const conceptTitle =
        activeTopic.concepts.find((c) => c.id === activeConceptId)?.title ?? "Concept";
      const block = "```mermaid\n" + code + "\n```";
      const body = existing?.markdown_body?.trim()
        ? `${existing.markdown_body.trimEnd()}\n\n${block}\n`
        : `${block}\n`;
      await api.saveConceptNote(activeConceptId, {
        title: existing?.title || conceptTitle,
        markdown_body: body,
      });
      pushToast({ kind: "success", title: "Diagram saved to your note" });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not save diagram",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  // ---------------- Phase 3 (1.3): high-context mode ----------------
  const refreshContextEstimate = useCallback(async () => {
    if (!activeSessionId) {
      setContextEstimate(null);
      return;
    }
    try {
      setContextEstimate(
        await api.getContextEstimate(activeSessionId, selectedProvider, tutorMode)
      );
    } catch {
      setContextEstimate(null);
    }
  }, [activeSessionId, selectedProvider, tutorMode]);

  useEffect(() => {
    void refreshContextEstimate();
  }, [refreshContextEstimate, messages.length]);

  const handleToggleHighContext = async () => {
    let sessionId = activeSessionId;
    if (!sessionId) {
      const session = await ensureSessionForConcept(activeConceptId);
      sessionId = session?.id ?? null;
    }
    if (!sessionId || togglingHighContext) return;
    setTogglingHighContext(true);
    try {
      const next = !(contextEstimate?.high_context ?? false);
      await api.updateSession(sessionId, { high_context: next });
      setContextEstimate(await api.getContextEstimate(sessionId, selectedProvider, tutorMode));
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not change context mode",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setTogglingHighContext(false);
    }
  };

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

  const handleRunTests = async () => {
    if (!activeExerciseId || runningTests) return;
    setRunningTests(true);
    setTestResult(null);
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
      if (res.outcome === "inconclusive") {
        pushToast({
          kind: "warning",
          title: "No grade recorded",
          description: "The runner did not report a conclusive result. Check the output and retry.",
        });
        return;
      }
      upsertExercise(res.exercise);
      if (res.passed) {
        pushToast({
          kind: "success",
          title: "All lab tests passed!",
          description: `Completed in ${res.duration_ms}ms. Mastery state updated.`,
        });
        void refreshActiveTopic();
      } else {
        pushToast({
          kind: "warning",
          title: `Tests failed (exit code ${res.exit_code})`,
          description: "Inspect stdout/stderr or use the Hint Ladder / Lab Coach.",
        });
        void refreshActiveTopic();
      }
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

  const handleRequestHint = async (level: HintLevel) => {
    if (!activeExerciseId || loadingHintLevel) return;
    setLoadingHintLevel(level);
    try {
      const res = await api.requestExerciseHint(activeExerciseId, {
        level,
        provider: selectedProvider,
      });
      setActiveHint({ level: res.level, hint: res.hint });
      if (activeExercise) {
        upsertExercise({
          ...activeExercise,
          hints_used: res.hints_used,
          solution_available:
            activeExercise.solution_available ||
            (level === 4 && activeExercise.kind !== "template"),
        });
      }
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Hint request failed",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setLoadingHintLevel(null);
    }
  };

  if (!activeTopic) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-canvas">
        <div className="h-14 w-14 rounded-2xl bg-accent/10 border border-accent/25 flex items-center justify-center mb-4">
          <Code2 className="h-7 w-7 text-accent" />
        </div>
        <h3 className="font-editorial text-xl font-semibold text-ink">Open a Topic to Study</h3>
        <p className="mt-1.5 text-xs text-ink-muted max-w-sm leading-relaxed">
          Create a topic first to unlock the interactive tutor and Monaco coding lab.
        </p>
        <button
          type="button"
          onClick={() => setNewTopicModalOpen(true)}
          className="mt-5 px-4 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
        >
          Create Topic
        </button>
      </div>
    );
  }

  const alternateProviders = providers.filter(
    (p) => p.id !== (rateLimitAlert?.provider ?? selectedProvider) && p.available
  );

  return (
    <div className="h-full flex flex-col overflow-hidden bg-canvas">
      {/* Concept Picker Strip */}
      <div className="shrink-0 border-b border-hairline bg-sidebar/80 flex items-center">
      <div className="flex-1 min-w-0 px-5 py-2.5 flex items-center gap-2 overflow-x-auto">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint shrink-0 mr-1">
          Concept:
        </span>
        {activeTopic.concepts.map((concept) => {
          const isActive = concept.id === activeConceptId;
          const mastery = MASTERY_META[concept.mastery_level];
          return (
            <button
              key={concept.id}
              type="button"
              onClick={() => void handleSelectConcept(concept.id)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-medium border transition-colors ${
                isActive
                  ? "bg-accent/10 border-accent/40 text-accent font-semibold"
                  : "bg-card border-hairline text-ink-muted hover:text-ink hover:bg-elevated"
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${mastery.dotClass}`} />
              <span className="max-w-[180px] truncate">{concept.title}</span>
            </button>
          );
        })}
      </div>
      {activeConcept && (
        <div className="shrink-0 flex items-center gap-2 pl-3 pr-5">
          <MasteryHint concept={activeConcept} compact />
          <button
            type="button"
            onClick={() => openCheck(activeConcept.id)}
            title="Answer three short questions on this concept. The result counts toward mastery."
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg transition-colors"
          >
            <ClipboardCheck className="h-3.5 w-3.5" />
            Test me
          </button>
        </div>
      )}
      </div>

      <PrerequisiteBanner />

      {/* Split Pane: Left Tutor Chat | Right Monaco Coding Lab */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-hairline">
        {/* LEFT PANE: Interactive Tutor */}
        <section
          data-tour="study-tutor-pane"
          className="lg:col-span-5 xl:col-span-5 flex flex-col min-h-0 bg-canvas"
        >
          {/* Tutor Mode Header */}
          <div className="shrink-0 px-5 py-3.5 border-b border-hairline bg-sidebar/60 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                {TUTOR_MODES.map((mode) => {
                  const meta = TUTOR_MODE_META[mode];
                  const active = tutorMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setTutorMode(mode)}
                      title={meta.shortDesc}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                        active
                          ? meta.accentClass
                          : "bg-card border-hairline text-ink-muted hover:text-ink hover:bg-elevated"
                      }`}
                    >
                      {meta.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleToggleHighContext()}
                  disabled={togglingHighContext}
                  title={
                    contextEstimate?.high_context
                      ? "High context is on: the tutor gets the whole session, your notes for this topic and the lab files. Click to turn off."
                      : "Turn on high context: send the whole session, your notes for this topic and the lab files with each message."
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors disabled:opacity-50 ${
                    contextEstimate?.high_context
                      ? "bg-accent/15 border-accent/40 text-accent"
                      : "bg-card border-hairline text-ink-muted hover:text-ink hover:bg-elevated"
                  }`}
                >
                  <Layers className="h-3 w-3" />
                  <span>High context</span>
                </button>

                <button
                  type="button"
                  data-tour="voice-mode-btn"
                  onClick={() => setVoiceModeEnabled((v) => !v)}
                  title={voiceModeEnabled ? "Collapse Speaking Mode" : "Open Speaking Mode (Voice Tutor)"}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                    voiceModeEnabled
                      ? "bg-accent/15 border-accent/40 text-accent"
                      : "bg-card border-hairline text-ink-muted hover:text-ink hover:bg-elevated"
                  }`}
                >
                  <Mic
                    className={`h-3 w-3 ${
                      voiceModeEnabled ? "text-emerald-600 dark:text-emerald-400" : "text-ink-muted"
                    }`}
                  />
                  <span>Voice Mode</span>
                </button>

                {activeConcept && (
                  <button
                    type="button"
                    onClick={() => setSuggestCardsSource("tutor")}
                    title="Draft self-writing recall cards for this concept"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-card border border-hairline text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
                  >
                    <Brain className="h-3 w-3 text-accent" />
                    <span>Suggest Cards</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleNewSession()}
                  title="Start a fresh tutor session for this concept"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-ink-muted hover:text-ink bg-card hover:bg-elevated border border-hairline transition-colors"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  <span>New</span>
                </button>
              </div>
            </div>
            <p className="text-[11px] text-ink-muted">
              {TUTOR_MODE_META[tutorMode].shortDesc}
            </p>
            {contextEstimate && (
              <p
                className={`text-[10px] ${
                  contextEstimate.estimated_tokens > LARGE_PROMPT_TOKENS
                    ? "text-amber-700 dark:text-amber-300"
                    : "text-ink-faint"
                }`}
                title="Rough size of what the next message sends to the model, before your new text"
              >
                Next message sends about {formatTokens(contextEstimate.estimated_tokens)} tokens:{" "}
                {contextEstimate.history_messages} past message
                {contextEstimate.history_messages === 1 ? "" : "s"}
                {contextEstimate.high_context
                  ? `, ${contextEstimate.notes_included} note${contextEstimate.notes_included === 1 ? "" : "s"}, ${contextEstimate.lab_files_included} lab file${contextEstimate.lab_files_included === 1 ? "" : "s"}`
                  : contextEstimate.history_depth
                    ? ` (last ${contextEstimate.history_depth})`
                    : ""}
                {contextEstimate.estimated_tokens > LARGE_PROMPT_TOKENS &&
                  ". Large prompt: a local model may take a minute or more before it starts answering."}
              </p>
            )}
          </div>

          {/* Handoff Banner */}
          {handoffBanner && (
            <div className="shrink-0 mx-4 mt-3 px-3.5 py-2 rounded-xl bg-accent/10 border border-accent/30 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-ink">
                <ArrowRightLeft className="h-3.5 w-3.5 text-accent shrink-0" />
                <span>
                  Handoff complete:{" "}
                  <strong className="text-accent">{providerName(providers, handoffBanner.from)}</strong> →{" "}
                  <strong className="text-accent">{providerName(providers, handoffBanner.to)}</strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setHandoffBanner(null)}
                className="text-ink-faint hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Rate-Limit Alert with 1-Click Provider Switch */}
          {rateLimitAlert && (
            <div className="shrink-0 mx-4 mt-3 p-3.5 rounded-2xl bg-amber-500/15 border border-amber-600/30 dark:border-amber-400/35 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                      {providerName(providers, rateLimitAlert.provider)} hit a rate limit
                    </p>
                    <p className="text-[11px] text-amber-800 dark:text-amber-300/85 mt-0.5">
                      {rateLimitAlert.detail}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setRateLimitAlert(null)}
                  className="text-amber-800/70 dark:text-amber-300/70 hover:text-amber-950 dark:hover:text-amber-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {alternateProviders.length > 0 && (
                <div className="flex items-center flex-wrap gap-1.5 pt-1">
                  <span className="text-[11px] text-amber-900/80 dark:text-amber-200/80">
                    Switch &amp; hand off to:
                  </span>
                  {alternateProviders.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setSelectedProvider(p.id);
                        setRateLimitAlert(null);
                        pushToast({
                          kind: "success",
                          title: `Switched to ${p.name}`,
                          description: "Send your next message to continue with full context.",
                        });
                      }}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-card hover:bg-elevated text-ink border border-hairline transition-colors"
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Messages Feed */}
          <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
            {messages.length === 0 && !streamingContent && !voiceTranscript && !voiceStreamingReply && (
              <div className="rounded-2xl border border-hairline bg-card shadow-sm p-5 space-y-3.5">
                <div className="flex items-center gap-2 font-editorial text-base font-semibold text-ink">
                  <Sparkles className="h-4 w-4 text-accent shrink-0" />
                  {activeConcept ? activeConcept.title : activeTopic.title}
                </div>
                {activeConcept?.summary && (
                  <p className="font-editorial text-[13.5px] text-ink-muted leading-relaxed">
                    {activeConcept.summary}
                  </p>
                )}
                <div className="space-y-2 pt-1">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
                    Try a {TUTOR_MODE_META[tutorMode].label} prompt
                  </p>
                  {QUICK_PROMPTS[tutorMode].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void handleSendMessage(prompt)}
                      className="block w-full text-left px-3.5 py-2.5 rounded-xl text-xs text-ink bg-canvas hover:bg-elevated border border-hairline transition-colors"
                    >
                      “{prompt}”
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg) => {
              const isUser = msg.role === "user";
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
                >
                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className={`mb-1.5 flex flex-wrap gap-1.5 max-w-[92%] ${isUser ? "justify-end" : ""}`}>
                      {msg.attachments.map((att) => (
                        <a
                          key={att.id}
                          href={backendAssetUrl(att.url)}
                          target="_blank"
                          rel="noreferrer"
                          title={att.file_name}
                          className="block rounded-xl overflow-hidden border border-hairline bg-card"
                        >
                          <img
                            src={backendAssetUrl(att.url)}
                            alt={att.file_name}
                            className="h-28 max-w-[220px] object-cover"
                          />
                        </a>
                      ))}
                    </div>
                  )}
                  <div
                    className={`max-w-[92%] rounded-2xl break-words ${
                      isUser
                        ? "whitespace-pre-wrap bg-accent/10 border border-accent/25 text-ink rounded-br-sm px-4 py-2.5 text-[13px] leading-relaxed"
                        : "bg-card border border-hairline text-ink rounded-bl-sm px-4 py-3.5 font-editorial text-[14px] leading-[1.65] shadow-sm"
                    }`}
                  >
                    {isUser ? (
                      msg.content // exactly as typed: "a * b * c" must not turn italic
                    ) : (
                      <MessageContent
                        content={msg.content}
                        onSaveDiagram={(code) => void handleSaveDiagram(code)}
                      />
                    )}
                  </div>
                  <div className="mt-1 px-1 flex items-center gap-2 text-[10px] text-ink-faint">
                    <span>{isUser ? "You" : providerName(providers, msg.provider)}</span>
                    <span>•</span>
                    <span>{TUTOR_MODE_META[msg.mode]?.label ?? msg.mode}</span>
                    {msg.hint_level ? <span>• Hint L{msg.hint_level}</span> : null}
                  </div>
                </div>
              );
            })}

            {(streamingContent || streamStatus) && (
              <div className="flex flex-col items-start">
                <div className="max-w-[92%] rounded-2xl rounded-bl-sm px-4 py-3.5 font-editorial text-[14px] leading-[1.65] break-words bg-card border border-accent/35 text-ink shadow-sm">
                  {streamingContent ? (
                    <MessageContent content={streamingContent} streaming />
                  ) : (
                    <span className="inline-flex items-center gap-2 font-sans text-xs text-ink-muted">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                      {streamStatus}
                    </span>
                  )}
                  {streamingContent && (
                    <span className="inline-block w-1.5 h-3.5 ml-0.5 bg-accent animate-pulse align-middle" />
                  )}
                </div>
                {streamStatus && streamingContent && (
                  <span className="mt-1 px-1 text-[10px] text-accent">
                    {streamStatus}
                  </span>
                )}
              </div>
            )}

            {/* Live Speaking Mode Streaming Transcript & Reply Bubbles */}
            {voiceTranscript && (
              <div className="flex flex-col items-end">
                <div className="max-w-[92%] rounded-2xl rounded-br-sm px-4 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap break-words bg-emerald-500/10 border border-emerald-600/25 dark:border-emerald-400/35 text-ink">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 mr-2">
                    <Mic className="h-3 w-3" />
                    Voice
                  </span>
                  {voiceTranscript}
                </div>
                <span className="mt-1 px-1 text-[10px] text-emerald-700 dark:text-emerald-300">
                  Live transcript…
                </span>
              </div>
            )}

            {voiceStreamingReply && (
              <div className="flex flex-col items-start">
                <div className="max-w-[92%] rounded-2xl rounded-bl-sm px-4 py-3.5 font-editorial text-[14px] leading-[1.65] break-words bg-card border border-accent/35 text-ink shadow-sm">
                  <MessageContent content={voiceStreamingReply} streaming />
                  <span className="inline-block w-1.5 h-3.5 ml-0.5 bg-accent animate-pulse align-middle" />
                </div>
                <span className="mt-1 px-1 text-[10px] text-accent">
                  Speaking via {providerName(providers, voiceProvider)} ({TUTOR_MODE_META[tutorMode].label})…
                </span>
              </div>
            )}

            <div ref={chatEndRef} />
          </div>

          {/* Speaking Mode Control Bar (Phase 2C) */}
          <VoiceControlBar
            sessionId={activeSessionId}
            editorContextId={activeExercise?.id ?? null}
            mode={tutorMode}
            provider={voiceProvider}
            enabled={voiceModeEnabled}
            onEnabledChange={setVoiceModeEnabled}
            onEnsureSession={handleEnsureVoiceSession}
            onVoiceMessagesCommitted={handleVoiceMessagesCommitted}
            onStreamingDelta={handleVoiceStreamingDelta}
          />

          {/* Composer */}
          <div className="shrink-0 p-4 border-t border-hairline bg-sidebar/50">
            {pendingAttachments.length > 0 && !selectedSupportsVision && (
              <div className="mb-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-600/30 text-[11px] text-ink">
                <span>
                  <strong>{selectedProviderInfo?.name ?? selectedProvider}</strong> can't read images.
                </span>
                {visionProviders.length > 0 ? (
                  <span className="inline-flex flex-wrap items-center gap-1.5 ml-1.5">
                    Switch to:
                    {visionProviders.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSelectedProvider(p.id)}
                        className="px-2 py-0.5 rounded-lg bg-card border border-hairline hover:bg-elevated text-accent font-medium"
                      >
                        {p.name}
                      </button>
                    ))}
                  </span>
                ) : (
                  <span className="ml-1">
                    Turn on "Supports images" for a vision model in Settings → Models &amp; Connections.
                  </span>
                )}
              </div>
            )}
            {(pendingAttachments.length > 0 || uploadingImages) && (
              <div className="mb-2 flex flex-wrap items-center gap-2">
                {pendingAttachments.map((att) => (
                  <div
                    key={att.id}
                    className="relative rounded-xl overflow-hidden border border-hairline bg-card"
                    title={att.file_name}
                  >
                    <img
                      src={backendAssetUrl(att.url)}
                      alt={att.file_name}
                      className="h-14 w-20 object-cover"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAttachments((prev) => prev.filter((a) => a.id !== att.id))
                      }
                      title="Remove image"
                      aria-label={`Remove ${att.file_name}`}
                      className="absolute top-0.5 right-0.5 p-0.5 rounded-full bg-canvas/90 border border-hairline text-ink-muted hover:text-ink"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                {uploadingImages && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-ink-muted">
                    <Loader2 className="h-3 w-3 animate-spin" /> Attaching…
                  </span>
                )}
              </div>
            )}
            <div
              onDragOver={(e) => {
                if (Array.from(e.dataTransfer.types).includes("Files")) {
                  e.preventDefault();
                  setDragActive(true);
                }
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                if (e.dataTransfer.files.length) {
                  e.preventDefault();
                  setDragActive(false);
                  void handleImageFiles(e.dataTransfer.files);
                }
              }}
              className={`flex items-end gap-2 rounded-2xl bg-card border focus-within:border-accent shadow-sm px-3.5 py-2.5 ${
                dragActive ? "border-accent border-dashed" : "border-hairline"
              }`}
            >
              <input
                ref={imageInputRef}
                type="file"
                accept={ACCEPTED_IMAGE_TYPES.join(",")}
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) void handleImageFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                disabled={uploadingImages || pendingAttachments.length >= MAX_IMAGES_PER_MESSAGE}
                title="Attach an image (or paste / drop one here)"
                aria-label="Attach image"
                className="p-2 rounded-xl text-ink-muted hover:text-ink hover:bg-elevated disabled:opacity-40 transition-colors shrink-0"
              >
                <ImagePlus className="h-4 w-4" />
              </button>
              <textarea
                rows={2}
                value={composerText}
                onPaste={handleComposerPaste}
                onChange={(e) => setComposerText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleSendMessage();
                  }
                }}
                placeholder={`Ask your ${TUTOR_MODE_META[tutorMode].label} tutor… (Enter to send, paste or drop images)`}
                className="flex-1 bg-transparent text-[13px] text-ink placeholder:text-ink-faint focus:outline-none resize-none max-h-32"
              />
              <button
                type="button"
                disabled={
                  sending ||
                  uploadingImages ||
                  (!composerText.trim() && pendingAttachments.length === 0)
                }
                onClick={() => void handleSendMessage()}
                title="Send message"
                className="p-2 rounded-xl bg-accent hover:bg-accent/90 text-accent-fg disabled:opacity-40 transition-colors shrink-0 shadow-sm"
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>
        </section>

        {/* RIGHT PANE: Hands-On Monaco Coding Lab */}
        <section
          data-tour="study-lab-pane"
          className="lg:col-span-7 xl:col-span-7 flex flex-col min-h-0 bg-canvas"
        >
          {/* Lab Header Bar */}
          <div className="shrink-0 px-5 py-3 border-b border-hairline bg-sidebar/60 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5 min-w-0">
              <Code2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="font-editorial text-sm font-semibold text-ink truncate">
                {activeExercise ? activeExercise.title : "Hands-On Coding Lab"}
              </span>
              {activeExercise && (
                <>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${
                      EXERCISE_STATUS_META[activeExercise.status].badgeClass
                    }`}
                  >
                    {EXERCISE_STATUS_META[activeExercise.status].label}
                  </span>
                  <span className="text-[10px] text-ink-faint font-mono shrink-0">
                    Hints: {activeExercise.hints_used}
                  </span>
                </>
              )}
            </div>

            {activeExercise && (
              <div className="relative flex items-center gap-2" ref={labMenuRef}>
                {!labStarterOpen && (
                  <button
                    type="button"
                    onClick={() => setLabStarterOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-card hover:bg-elevated text-ink border border-hairline transition-colors"
                  >
                    {labJob && labJob.status !== "failed" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 text-accent" />
                    )}
                    {labJob && labJob.status !== "failed" ? "Writing a lab…" : "New lab"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setLabMenuOpen((v) => !v)}
                  title="Switch labs or open the lab folder in Finder"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-card hover:bg-elevated text-ink-muted hover:text-ink border border-hairline transition-colors"
                >
                  <span>Lab Options</span>
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>

                {labMenuOpen && (
                  <div className="absolute right-0 top-full mt-2 z-30 w-72 rounded-2xl bg-card border border-hairline shadow-xl p-3.5 space-y-3">
                    {exercises.length > 1 && (
                      <div className="space-y-1">
                        <label className="block text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
                          Switch Exercise ({exercises.length})
                        </label>
                        <select
                          value={activeExerciseId ?? ""}
                          onChange={(e) => {
                            setActiveExerciseId(e.target.value);
                            setLabStarterOpen(false);
                            setLabMenuOpen(false);
                          }}
                          className="w-full rounded-xl bg-canvas border border-hairline px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:border-accent"
                        >
                          {exercises.map((ex) => (
                            <option key={ex.id} value={ex.id}>
                              {ex.title} ({ex.language})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {activeConcept && (
                      <div className={exercises.length > 1 ? "pt-2 border-t border-hairline" : ""}>
                        <button
                          type="button"
                          onClick={() => {
                            setLabMenuOpen(false);
                            setSuggestCardsSource("lab");
                          }}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-elevated hover:bg-sidebar text-ink border border-hairline transition-colors"
                        >
                          <Brain className="h-3.5 w-3.5 text-accent" />
                          Suggest Recall Cards
                        </button>
                      </div>
                    )}

                    {workspacePath && window.learningDesktop && (
                      <div className="pt-2 border-t border-hairline">
                        <button
                          type="button"
                          onClick={() => {
                            setLabMenuOpen(false);
                            void window.learningDesktop?.openPath(workspacePath);
                          }}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-elevated hover:bg-sidebar text-ink border border-hairline transition-colors"
                        >
                          <FolderOpen className="h-3.5 w-3.5 text-ink-muted" />
                          Open Workspace in Finder
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {!activeExercise || labStarterOpen ? (
            <LabStarter
              language={labLanguage}
              onLanguageChange={setLabLanguage}
              onWarmUp={() => void handleScaffoldLab()}
              warmUpBusy={scaffolding}
              onBack={activeExercise ? () => setLabStarterOpen(false) : undefined}
            />
          ) : (
            <div className="flex-1 min-h-0 flex flex-col">
              {/* File Tabs & Action Buttons */}
              <div className="shrink-0 px-3.5 py-2 border-b border-hairline bg-sidebar flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 overflow-x-auto">
                  {files.map((file) => {
                    const isSelected = file.path === selectedFilePath;
                    const isDirty = Boolean(dirtyPaths[file.path]);
                    return (
                      <button
                        key={file.path}
                        type="button"
                        onClick={() => {
                          setSolution(null);
                          setSelectedFilePath(file.path);
                        }}
                        className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-mono border transition-colors ${
                          isSelected
                            ? "bg-card border-hairline text-ink shadow-sm"
                            : "bg-transparent border-transparent text-ink-muted hover:text-ink hover:bg-elevated/70"
                        }`}
                      >
                        {file.read_only && (
                          <Lock
                            className="h-3 w-3 text-amber-600 dark:text-amber-400"
                            aria-label="Read-only"
                          />
                        )}
                        <span>{file.path === "README.md" ? "Instructions" : file.path}</span>
                        {isDirty && (
                          <span
                            className="h-1.5 w-1.5 rounded-full bg-accent"
                            title="Unsaved changes"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {activeExercise.solution_available && (
                    <button
                      type="button"
                      onClick={() => void handleShowSolution()}
                      className="px-3 py-1.5 rounded-xl text-xs font-medium bg-card hover:bg-elevated text-ink border border-hairline transition-colors"
                    >
                      {solution ? "Hide solution" : "Solution"}
                    </button>
                  )}
                  {activeFile && !activeFile.read_only && (
                    <button
                      type="button"
                      disabled={savingFile || !dirtyPaths[activeFile.path]}
                      onClick={() => void saveCurrentFile()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-card hover:bg-elevated text-ink border border-hairline disabled:opacity-45 transition-colors"
                      title="Save file (Cmd+S / Ctrl+S)"
                    >
                      {savingFile ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5 text-accent" />
                      )}
                      Save
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={runningTests}
                    onClick={() => void handleRunTests()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm disabled:opacity-50 transition-colors"
                  >
                    {runningTests ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5 fill-current" />
                    )}
                    Run Tests
                  </button>
                </div>
              </div>

              {/* Shared Interactive Monaco Editor (Telemetry, Highlights & Inline PR Comments) */}
              <div
                className={`flex-1 min-h-[240px] relative ${
                  solution || activeFile?.path === "README.md" ? "bg-canvas" : "bg-[#1e1e1e]"
                }`}
              >
                {(solution || activeFile?.path === "README.md") && (
                  <div className="absolute inset-0 overflow-y-auto px-6 py-5">
                    <div className="max-w-[70ch] font-editorial text-[14px] leading-[1.65] text-ink">
                      <MessageContent
                        content={
                          solution
                            ? `## One way to solve it\n\n${solution.explanation}\n\n${solution.files
                                .map(
                                  (f) =>
                                    `**${f.path}**\n\n\`\`\`${activeExercise.language}\n${f.content}\n\`\`\``
                                )
                                .join("\n\n")}`
                            : (activeFile?.content ?? "")
                        }
                      />
                    </div>
                  </div>
                )}
                {activeFile && !solution && activeFile.path !== "README.md" && (
                  <InteractiveCodeEditor
                    contextType="lab"
                    contextId={activeExercise.id}
                    filePath={activeFile.path}
                    language={detectMonacoLanguage(activeFile.path)}
                    value={draftContents[activeFile.path] ?? activeFile.content}
                    readOnly={activeFile.read_only}
                    provider={selectedProvider}
                    height="100%"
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

              {/* 4-Level Graduated Hint Ladder */}
              <div className="shrink-0 px-4 py-2.5 border-t border-hairline bg-sidebar/80 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink-muted">
                    <Lightbulb className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    <span>Hint Ladder</span>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {HINT_LEVELS.map((h) => {
                      const isLoading = loadingHintLevel === h.level;
                      return (
                        <button
                          key={h.level}
                          type="button"
                          disabled={loadingHintLevel !== null}
                          onClick={() => void handleRequestHint(h.level)}
                          title={
                            h.level === 4 && activeExercise.kind !== "template"
                              ? `${h.subtitle}. Also opens the solution, so passing afterwards won't count toward "mastered".`
                              : h.subtitle
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-card hover:bg-amber-500/15 hover:text-amber-800 dark:hover:text-amber-300 hover:border-amber-600/30 dark:hover:border-amber-400/35 text-ink-muted border border-hairline disabled:opacity-50 transition-colors"
                        >
                          {isLoading && <Loader2 className="h-3 w-3 animate-spin" />}
                          <span className="font-mono text-[10px] opacity-75">{h.short}</span>
                          <span>{h.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {activeHint && (
                  <div className="rounded-xl bg-amber-500/10 border border-amber-600/25 dark:border-amber-400/30 p-3.5 text-ink leading-relaxed">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                        Hint Level {activeHint.level}
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveHint(null)}
                        className="text-amber-800/70 dark:text-amber-300/70 hover:text-amber-950 dark:hover:text-amber-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="font-editorial text-[13.5px]">
                      <MessageContent content={activeHint.hint} />
                    </div>
                  </div>
                )}
              </div>

              {/* Test Output Terminal Panel */}
              <div className="shrink-0 h-44 border-t border-hairline bg-canvas flex flex-col">
                <div className="px-4 py-1.5 border-b border-hairline bg-sidebar/70 flex items-center justify-between text-[11px]">
                  <div className="flex items-center gap-2">
                    <Terminal className="h-3.5 w-3.5 text-ink-muted" />
                    <span className="font-medium text-ink">Test Runner Output</span>
                    {testResult && (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                          testResult.passed
                            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/30"
                            : "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-600/25 dark:border-rose-400/30"
                        }`}
                      >
                        {testResult.passed ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <XCircle className="h-3 w-3" />
                        )}
                        {testResult.outcome === "inconclusive" ? "UNGRADED" : testResult.passed ? "PASSED" : `FAILED (exit ${testResult.exit_code})`}
                      </span>
                    )}
                    {testResult?.passed && activeConcept && (
                      <button
                        type="button"
                        onClick={() => setSuggestCardsSource("lab")}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent/10 hover:bg-accent/20 text-accent border border-accent/30 transition-colors"
                      >
                        <Brain className="h-3 w-3" />
                        Suggest Cards
                      </button>
                    )}
                  </div>
                  <span className="font-mono text-[10px] text-ink-faint">
                    {testResult
                      ? `${testResult.duration_ms} ms`
                      : ""}
                  </span>
                </div>

                <div className="flex-1 overflow-y-auto p-3.5 font-mono text-[11px] leading-relaxed bg-card/50">
                  {testResult ? (
                    <>
                      {testResult.stdout && (
                        <pre className="text-ink whitespace-pre-wrap break-words">
                          {testResult.stdout}
                        </pre>
                      )}
                      {testResult.stderr && (
                        <pre
                          className={`whitespace-pre-wrap break-words mt-1 ${
                            testResult.passed
                              ? "text-ink-muted"
                              : "text-rose-700 dark:text-rose-300"
                          }`}
                        >
                          {testResult.stderr}
                        </pre>
                      )}
                    </>
                  ) : activeExercise.last_run_output ? (
                    <pre className="text-ink-muted whitespace-pre-wrap break-words">
                      {activeExercise.last_run_output}
                    </pre>
                  ) : (
                    <p className="text-ink-faint">
                      Click{" "}
                      <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                        Run Tests
                      </span>{" "}
                      to check your code. It runs in a locked-down sandbox with no internet.
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      {activeConcept && suggestCardsSource && (
        <CardSuggestModal
          open={true}
          conceptId={activeConcept.id}
          conceptTitle={activeConcept.title}
          source={suggestCardsSource}
          onClose={() => setSuggestCardsSource(null)}
        />
      )}
    </div>
  );
};
