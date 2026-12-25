import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRightLeft, X } from "../icons";
import { ApiError, api, buildWsUrl } from "../../api/client";
import { PrerequisiteBanner } from "../PrerequisiteBanner";
import { VoiceControlBar } from "../VoiceControlBar";
import { useAppStore } from "../../stores/useAppStore";
import type {
  ContextEstimate,
  Message,
  MessageAttachment,
  SessionWsServerEvent,
  TopicDetail,
  TutorMode,
} from "../../types/api";
import { providerName } from "../../utils/format";
import { ACCEPTED_IMAGE_TYPES, AnswerBox } from "./AnswerBox";
import { ChatMessage, Incoming, VoiceTurn } from "./ChatFeed";
import { ConceptHead } from "./ConceptHead";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGES_PER_MESSAGE = 4;
const DEFAULT_IMAGE_PROMPT = "What do you see in this image, and what should I learn from it?";
/** One click each, under the latest reply. */
const QUICK_REPLIES = ["Say it more simply", "Another example", "Quiz me"];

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

const QUICK_PROMPTS: Record<TutorMode, string[]> = {
  explain: [
    "Explain the main idea and one common mistake.",
    "Give me a small example I can work through by hand.",
  ],
  socratic: [
    "Quiz me on this concept with a tricky edge case.",
    "Ask me a question to test whether I truly understand this.",
  ],
  feynman: [
    "I'll explain this in my own words. Point out anything I skip.",
    "Ask me why this is needed at all.",
  ],
  lab_coach: [
    "Help me work out why my tests are failing.",
    "Look at my approach without giving away the solution.",
  ],
};

/** The left half of Learn: a chat with the tutor about one concept. */
export const TutorPane: React.FC<{ topic: TopicDetail; onSuggestCards: () => void }> = ({
  topic,
  onSuggestCards,
}) => {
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
    setActiveSessionId,
    setMessages,
    appendMessage,
    loadConceptExercises,
    ensureSessionForConcept,
    pushToast,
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
  // Phase 3 (1.3): high-context mode + token estimate for the next turn
  const [contextEstimate, setContextEstimate] = useState<ContextEstimate | null>(null);
  const [togglingHighContext, setTogglingHighContext] = useState(false);

  const activeConcept = topic.concepts.find((c) => c.id === activeConceptId) ?? null;
  const activeExercise = useMemo(
    () => exercises.find((e) => e.id === activeExerciseId) ?? null,
    [exercises, activeExerciseId]
  );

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
    setStreamStatus("Thinking");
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
        setStreamStatus(`${providerName(providers, providerToUse)} is answering`);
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

  const alternateProviders = providers.filter(
    (p) => p.id !== (rateLimitAlert?.provider ?? selectedProvider) && p.available
  );
  const waiting = Boolean(streamingContent || streamStatus);
  const speaking = Boolean(voiceTranscript || voiceStreamingReply);
  const lastMessage = messages[messages.length - 1];

  return (
    <section aria-label="Tutor" className="flex-1 min-w-0 flex flex-col bg-canvas">
      <ConceptHead
        topic={topic}
        concept={activeConcept}
        highContext={contextEstimate?.high_context ?? false}
        highContextBusy={togglingHighContext}
        onSelectConcept={(id) => void handleSelectConcept(id)}
        onToggleHighContext={() => void handleToggleHighContext()}
        onSuggestCards={onSuggestCards}
        onNewChat={() => void handleNewSession()}
      />

      <div className="flex-1 min-h-0 overflow-y-auto px-6 max-[1180px]:px-4 pt-4 pb-[18px] flex flex-col gap-[15px]">
        <PrerequisiteBanner />

        {messages.length === 0 && !waiting && !speaking && (
          <div className="flex flex-col gap-3">
            {activeConcept?.summary && (
              <p className="max-w-[62ch] text-[16.5px] leading-[1.55]">{activeConcept.summary}</p>
            )}
            <p className="text-[15px] text-ink-muted">Start with one of these, or ask your own question.</p>
            <div className="flex flex-col items-start gap-2">
              {QUICK_PROMPTS[tutorMode].map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void handleSendMessage(prompt)}
                  className="btn-tool text-left"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((message) => (
          <ChatMessage
            key={message.id}
            message={message}
            onSaveDiagram={(code) => void handleSaveDiagram(code)}
          />
        ))}

        {waiting && <Incoming content={streamingContent} status={streamStatus} />}
        {speaking && (
          <VoiceTurn
            transcript={voiceTranscript}
            reply={voiceStreamingReply}
            speaker={providerName(providers, voiceProvider)}
          />
        )}

        {lastMessage?.role === "assistant" && !sending && !speaking && (
          <div className="flex flex-wrap gap-2">
            {QUICK_REPLIES.map((reply) => (
              <button
                key={reply}
                type="button"
                onClick={() => void handleSendMessage(reply)}
                className="btn-tool"
              >
                {reply}
              </button>
            ))}
          </div>
        )}
        <div ref={chatEndRef} />
      </div>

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

      <div className="shrink-0 px-6 max-[1180px]:px-4 pt-3 pb-3.5 flex flex-col gap-2 border-t border-hairline">
        {handoffBanner && (
          <Notice icon={ArrowRightLeft} tint="bg-pick-soft" onClose={() => setHandoffBanner(null)}>
            <strong className="font-[650]">{providerName(providers, handoffBanner.to)}</strong> took over from{" "}
            {providerName(providers, handoffBanner.from)}, and knows what you’ve covered so far.
          </Notice>
        )}
        {rateLimitAlert && (
          <Notice icon={AlertTriangle} tint="bg-check-soft" onClose={() => setRateLimitAlert(null)}>
            <strong className="font-[650]">
              {providerName(providers, rateLimitAlert.provider)} has hit its usage limit.
            </strong>{" "}
            {rateLimitAlert.detail}
            {alternateProviders.length > 0 && (
              <span className="mt-2 flex flex-wrap items-center gap-2">
                Carry on with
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
                        description: "Send your message again to carry on. Nothing is lost.",
                      });
                    }}
                    className="btn-tool min-h-[36px] bg-canvas"
                  >
                    {p.name}
                  </button>
                ))}
              </span>
            )}
          </Notice>
        )}
        {pendingAttachments.length > 0 && !selectedSupportsVision && (
          <Notice icon={AlertTriangle} tint="bg-check-soft">
            <strong className="font-[650]">{selectedProviderInfo?.name ?? selectedProvider}</strong> can’t read
            images.{" "}
            {visionProviders.length > 0 ? (
              <span className="mt-2 flex flex-wrap items-center gap-2">
                Switch to
                {visionProviders.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedProvider(p.id)}
                    className="btn-tool min-h-[36px] bg-canvas"
                  >
                    {p.name}
                  </button>
                ))}
              </span>
            ) : (
              "Turn on “Supports images” for a model that can, under Models & Connections in Settings."
            )}
          </Notice>
        )}
        <AnswerBox
          mode={tutorMode}
          text={composerText}
          onText={setComposerText}
          images={pendingAttachments}
          uploading={uploadingImages}
          maxImages={MAX_IMAGES_PER_MESSAGE}
          onAddImages={(files) => void handleImageFiles(files)}
          onRemoveImage={(id) => setPendingAttachments((prev) => prev.filter((a) => a.id !== id))}
          voiceOn={voiceModeEnabled}
          onToggleVoice={() => setVoiceModeEnabled((on) => !on)}
          estimate={contextEstimate}
          sending={sending}
          onSend={() => void handleSendMessage()}
        />
      </div>
    </section>
  );
};

const Notice: React.FC<{
  icon: React.ComponentType<{ className?: string }>;
  tint: string;
  onClose?: () => void;
  children: React.ReactNode;
}> = ({ icon: Icon, tint, onClose, children }) => (
  <div role="status" className={`py-2.5 pl-3.5 pr-2 flex items-start gap-3 rounded-lg text-[15px] leading-snug ${tint}`}>
    <Icon className="h-[21px] w-[21px] shrink-0" />
    <div className="flex-1 min-w-0">{children}</div>
    {onClose && (
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="btn-icon -my-1 grid place-items-center h-8 w-8 shrink-0"
      >
        <X className="h-[17px] w-[17px]" />
      </button>
    )}
  </div>
);
