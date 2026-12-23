import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Keyboard,
  Loader2,
  Mic,
  MicOff,
  Radio,
  Send,
  Settings2,
  Square,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { api, buildWsUrl } from "../api/client";
import type {
  Message,
  TutorMode,
  VoiceEngineInfo,
  VoiceSettings,
  VoiceStatus,
  VoiceWsServerEvent,
} from "../types/api";

// Minimal Web Speech API declarations for strict TS compilation
interface BrowserSpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: BrowserSpeechRecognitionResult;
  };
}

interface BrowserSpeechRecognitionErrorEvent {
  error: string;
  message?: string;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognition;

interface PlaybackQueueItem {
  seq: number;
  format: "wav" | "text_only";
  audioBase64: string;
  text: string;
  generation: number;
}

export interface VoiceControlBarProps {
  sessionId: string | null;
  editorContextId: string | null;
  mode: TutorMode;
  provider: string;
  onVoiceMessagesCommitted: (userMsg: Message, assistantMsg: Message) => void;
  onStreamingDelta?: (transcript: string, deltaAccumulated: string) => void;
  /** Optional controlled open/enabled state (used when toggled from StudyWorkspace header). */
  enabled?: boolean;
  onEnabledChange?: (enabled: boolean) => void;
  /** Optional helper to ensure a session exists before opening WS. */
  onEnsureSession?: () => Promise<string | null>;
}

const DEFAULT_SETTINGS: VoiceSettings = {
  stt_engine: "browser",
  tts_engine: "browser",
  tts_voice: "default",
  vad_enabled: false,
  auto_speak: true,
  speech_rate: 1.0,
};

const WAVEFORM_BAR_COUNT = 14;
const VAD_SPEECH_START_RMS = 0.045;
const VAD_BARGE_IN_RMS = 0.085;
const VAD_SILENCE_CONTINUE_RMS = 0.025;
const VAD_ONSET_HOLD_MS = 100;
const VAD_BARGE_IN_HOLD_MS = 140;
const VAD_TRAILING_SILENCE_MS = 1100;
const VAD_MIN_RECORDING_MS = 450;

function getSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionCtor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function pickSupportedRecorderMime(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return "";
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = window.atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export const VoiceControlBar: React.FC<VoiceControlBarProps> = ({
  sessionId,
  editorContextId,
  mode,
  provider,
  onVoiceMessagesCommitted,
  onStreamingDelta,
  enabled: controlledEnabled,
  onEnabledChange,
  onEnsureSession,
}) => {
  const [internalEnabled, setInternalEnabled] = useState(false);
  const isControlled = controlledEnabled !== undefined;
  const enabled = isControlled ? controlledEnabled : internalEnabled;

  const setEnabled = useCallback(
    (next: boolean) => {
      if (!isControlled) {
        setInternalEnabled(next);
      }
      onEnabledChange?.(next);
    },
    [isControlled, onEnabledChange]
  );

  // Voice status & settings
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null);
  const [settings, setSettings] = useState<VoiceSettings>(DEFAULT_SETTINGS);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Connection & runtime UI state
  const [wsState, setWsState] = useState<"disconnected" | "connecting" | "connected" | "error">(
    "disconnected"
  );
  const [micAvailable, setMicAvailable] = useState(false);
  const [micNotice, setMicNotice] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [statusText, setStatusText] = useState("Ready");
  const [liveCaption, setLiveCaption] = useState("");
  const [errorBanner, setErrorBanner] = useState<{ detail: string; rateLimited?: boolean } | null>(
    null
  );
  const [showTextFallback, setShowTextFallback] = useState(false);
  const [fallbackPrompt, setFallbackPrompt] = useState("");

  // Refs synced with latest props/state for async callbacks & rAF loops
  const enabledRef = useRef(enabled);
  const sessionIdRef = useRef(sessionId);
  const editorContextIdRef = useRef(editorContextId);
  const modeRef = useRef(mode);
  const providerRef = useRef(provider);
  const settingsRef = useRef(settings);
  const voiceStatusRef = useRef(voiceStatus);
  const micAvailableRef = useRef(micAvailable);
  const wsConnectedRef = useRef(false);
  const isRecordingRef = useRef(false);
  const isProcessingRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const onVoiceMessagesCommittedRef = useRef(onVoiceMessagesCommitted);
  const onStreamingDeltaRef = useRef(onStreamingDelta);
  const onEnsureSessionRef = useRef(onEnsureSession);

  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);
  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);
  useEffect(() => {
    editorContextIdRef.current = editorContextId;
  }, [editorContextId]);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  useEffect(() => {
    providerRef.current = provider;
  }, [provider]);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  useEffect(() => {
    voiceStatusRef.current = voiceStatus;
  }, [voiceStatus]);
  useEffect(() => {
    micAvailableRef.current = micAvailable;
  }, [micAvailable]);
  useEffect(() => {
    onVoiceMessagesCommittedRef.current = onVoiceMessagesCommitted;
  }, [onVoiceMessagesCommitted]);
  useEffect(() => {
    onStreamingDeltaRef.current = onStreamingDelta;
  }, [onStreamingDelta]);
  useEffect(() => {
    onEnsureSessionRef.current = onEnsureSession;
  }, [onEnsureSession]);

  // Hardware, WS, Recognition & Playback refs
  const wsRef = useRef<WebSocket | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recorderMimeRef = useRef<string>("");
  const hadAudioChunksRef = useRef(false);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const finalTranscriptRef = useRef("");
  const interimTranscriptRef = useRef("");
  const liveTranscriptRef = useRef("");
  const streamingReplyRef = useRef("");

  // Audio playback queue & barge-in refs
  const playbackQueueRef = useRef<PlaybackQueueItem[]>([]);
  const isDrainingQueueRef = useRef(false);
  const playbackGenRef = useRef(0);
  const suppressAudioUntilNextCommitRef = useRef(false);
  const activeAudioSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const activePlaybackResolveRef = useRef<(() => void) | null>(null);

  // VAD & PTT timing refs
  const pttKeyHeldRef = useRef(false);
  const speechOnsetTsRef = useRef<number | null>(null);
  const recordingStartTsRef = useRef<number>(0);
  const lastSpeechTsRef = useRef<number>(0);
  const rafIdRef = useRef<number | null>(null);

  // DOM refs for waveform bars & settings popover
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const popoverRef = useRef<HTMLDivElement>(null);
  const gearButtonRef = useRef<HTMLButtonElement>(null);

  const shouldUseBrowserStt = useCallback((): boolean => {
    const curSettings = settingsRef.current;
    if (curSettings.stt_engine === "browser") return true;
    const engines = voiceStatusRef.current?.stt_engines ?? [];
    if (engines.length === 0) return true;
    const selected = engines.find((e) => e.id === curSettings.stt_engine);
    return !selected || !selected.available;
  }, []);

  // Fetch initial voice status/settings
  const loadVoiceStatus = useCallback(async () => {
    try {
      const status = await api.getVoiceStatus();
      setVoiceStatus(status);
      setSettings(status.settings);
    } catch {
      // Backend voice endpoints may still be booting; keep defaults
    }
  }, []);

  useEffect(() => {
    void loadVoiceStatus();
  }, [loadVoiceStatus]);

  useEffect(() => {
    if (enabled) {
      void loadVoiceStatus();
    }
  }, [enabled, loadVoiceStatus]);

  // Close settings popover on outside click or Escape
  useEffect(() => {
    if (!settingsOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        popoverRef.current &&
        !popoverRef.current.contains(target) &&
        gearButtonRef.current &&
        !gearButtonRef.current.contains(target)
      ) {
        setSettingsOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSettingsOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKey);
    };
  }, [settingsOpen]);

  // Ensure an AudioContext is available for playback
  const ensureAudioContext = useCallback(async (): Promise<AudioContext | null> => {
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;
    if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
      audioCtxRef.current = new Ctor();
    }
    if (audioCtxRef.current.state === "suspended") {
      try {
        await audioCtxRef.current.resume();
      } catch {
        // Autoplay policy may wait for next user gesture
      }
    }
    return audioCtxRef.current;
  }, []);

  // Stop all active audio playback and optionally send WS barge-in
  const stopPlayback = useCallback((sendWsBargeIn: boolean) => {
    playbackGenRef.current += 1;
    playbackQueueRef.current = [];
    isDrainingQueueRef.current = false;

    if (sendWsBargeIn) {
      suppressAudioUntilNextCommitRef.current = true;
    }

    if (activeAudioSourceRef.current) {
      try {
        activeAudioSourceRef.current.onended = null;
        activeAudioSourceRef.current.stop();
        activeAudioSourceRef.current.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      activeAudioSourceRef.current = null;
    }

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore synthesis cancel errors
      }
    }

    if (activePlaybackResolveRef.current) {
      const resolve = activePlaybackResolveRef.current;
      activePlaybackResolveRef.current = null;
      resolve();
    }

    isSpeakingRef.current = false;
    setIsSpeaking(false);

    if (sendWsBargeIn) {
      isProcessingRef.current = false;
      setIsProcessing(false);
      liveTranscriptRef.current = "";
      streamingReplyRef.current = "";
      setLiveCaption("");
      onStreamingDeltaRef.current?.("", "");
      setStatusText("Interrupted — listening ready");
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        try {
          wsRef.current.send(JSON.stringify({ type: "voice.barge_in" }));
        } catch {
          // Ignore send errors
        }
      }
    }
  }, []);

  const speakWithBrowserTts = useCallback((text: string, generation: number): Promise<void> => {
    return new Promise((resolve) => {
      if (
        !text.trim() ||
        generation !== playbackGenRef.current ||
        suppressAudioUntilNextCommitRef.current ||
        typeof window === "undefined" ||
        !("speechSynthesis" in window)
      ) {
        resolve();
        return;
      }

      const finish = () => {
        if (activePlaybackResolveRef.current === finish) {
          activePlaybackResolveRef.current = null;
        }
        resolve();
      };
      activePlaybackResolveRef.current = finish;

      try {
        const utterance = new SpeechSynthesisUtterance(text);
        const rate = settingsRef.current.speech_rate || 1.0;
        utterance.rate = Math.min(2.0, Math.max(0.5, rate));
        utterance.onend = finish;
        utterance.onerror = finish;
        window.speechSynthesis.speak(utterance);
      } catch {
        finish();
      }
    });
  }, []);

  const playWavChunk = useCallback(
    async (audioBase64: string, fallbackText: string, generation: number): Promise<void> => {
      if (generation !== playbackGenRef.current || suppressAudioUntilNextCommitRef.current) {
        return;
      }
      const ctx = await ensureAudioContext();
      if (!ctx) {
        if (fallbackText.trim()) {
          await speakWithBrowserTts(fallbackText, generation);
        }
        return;
      }

      try {
        const arrayBuf = base64ToArrayBuffer(audioBase64);
        const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        if (generation !== playbackGenRef.current || suppressAudioUntilNextCommitRef.current) {
          return;
        }

        await new Promise<void>((resolve) => {
          const finish = () => {
            if (activePlaybackResolveRef.current === finish) {
              activePlaybackResolveRef.current = null;
            }
            if (activeAudioSourceRef.current === source) {
              activeAudioSourceRef.current = null;
            }
            resolve();
          };

          const source = ctx.createBufferSource();
          source.buffer = decoded;
          const rate = settingsRef.current.speech_rate || 1.0;
          source.playbackRate.value = Math.min(2.0, Math.max(0.5, rate));
          source.connect(ctx.destination);
          source.onended = finish;

          activeAudioSourceRef.current = source;
          activePlaybackResolveRef.current = finish;

          try {
            source.start(0);
          } catch {
            finish();
          }
        });
      } catch {
        // Fallback to browser SpeechSynthesis if WAV decode fails
        if (
          fallbackText.trim() &&
          generation === playbackGenRef.current &&
          !suppressAudioUntilNextCommitRef.current
        ) {
          await speakWithBrowserTts(fallbackText, generation);
        }
      }
    },
    [ensureAudioContext, speakWithBrowserTts]
  );

  const drainPlaybackQueue = useCallback(async () => {
    if (isDrainingQueueRef.current) return;
    isDrainingQueueRef.current = true;

    try {
      while (playbackQueueRef.current.length > 0) {
        const item = playbackQueueRef.current.shift()!;
        if (
          item.generation !== playbackGenRef.current ||
          suppressAudioUntilNextCommitRef.current ||
          !settingsRef.current.auto_speak
        ) {
          continue;
        }

        isSpeakingRef.current = true;
        setIsSpeaking(true);
        setStatusText("Tutor speaking…");

        if (item.format === "wav" && item.audioBase64) {
          await playWavChunk(item.audioBase64, item.text, item.generation);
        } else if (item.text.trim()) {
          await speakWithBrowserTts(item.text, item.generation);
        }
      }
    } finally {
      isDrainingQueueRef.current = false;
      if (playbackQueueRef.current.length === 0) {
        isSpeakingRef.current = false;
        setIsSpeaking(false);
        if (!isRecordingRef.current && !isProcessingRef.current) {
          setStatusText(settingsRef.current.vad_enabled ? "Hands-free listening" : "Ready");
        }
      }
    }
  }, [playWavChunk, speakWithBrowserTts]);

  const enqueueAudioChunk = useCallback(
    (seq: number, format: "wav" | "text_only", audioBase64: string, text: string) => {
      if (!settingsRef.current.auto_speak || suppressAudioUntilNextCommitRef.current) {
        return;
      }
      const item: PlaybackQueueItem = {
        seq,
        format,
        audioBase64,
        text,
        generation: playbackGenRef.current,
      };
      playbackQueueRef.current.push(item);
      // Preserve seq ordering if chunks ever arrive slightly out of order while queued
      playbackQueueRef.current.sort((a, b) => a.seq - b.seq);
      void drainPlaybackQueue();
    },
    [drainPlaybackQueue]
  );

  // Persist voice settings updates
  const handleUpdateSettings = useCallback(
    async (patch: Partial<VoiceSettings>) => {
      setSettings((prev) => ({ ...prev, ...patch }));
      if (patch.auto_speak === false && isSpeakingRef.current) {
        stopPlayback(false);
      }
      setSavingSettings(true);
      try {
        const updated = await api.updateVoiceSettings(patch);
        setVoiceStatus(updated);
        setSettings(updated.settings);
      } catch {
        // Keep optimistic UI update even if offline
      } finally {
        setSavingSettings(false);
      }
    },
    [stopPlayback]
  );

  // Commit a spoken turn (from mic recording or typed fallback)
  const commitVoiceTurn = useCallback((transcript: string | null, mimeType: string | null) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setErrorBanner({ detail: "Voice WebSocket is not connected yet." });
      return;
    }

    suppressAudioUntilNextCommitRef.current = false;
    isProcessingRef.current = true;
    setIsProcessing(true);
    setErrorBanner(null);

    const cleanedTranscript = transcript && transcript.trim() ? transcript.trim() : null;
    liveTranscriptRef.current = cleanedTranscript ?? "";
    streamingReplyRef.current = "";

    if (cleanedTranscript) {
      setLiveCaption(cleanedTranscript);
      setStatusText("Thinking…");
      onStreamingDeltaRef.current?.(cleanedTranscript, "");
    } else {
      setStatusText("Transcribing audio…");
    }

    ws.send(
      JSON.stringify({
        type: "audio.commit",
        transcript: cleanedTranscript,
        editor_context_id: editorContextIdRef.current,
        mode: modeRef.current,
        provider: providerRef.current,
        mime_type: mimeType,
      })
    );
  }, []);

  // Start capturing microphone audio + optional parallel browser SpeechRecognition
  const startRecording = useCallback(() => {
    if (!enabledRef.current || isRecordingRef.current) return;
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      setErrorBanner({ detail: "Connecting voice channel… try again in a moment." });
      return;
    }

    // If AI is currently speaking or streaming, interrupt immediately (Barge-In)
    if (isSpeakingRef.current || isProcessingRef.current) {
      stopPlayback(true);
    }

    suppressAudioUntilNextCommitRef.current = false;
    setErrorBanner(null);
    finalTranscriptRef.current = "";
    interimTranscriptRef.current = "";
    hadAudioChunksRef.current = false;
    setLiveCaption("");

    try {
      wsRef.current.send(JSON.stringify({ type: "audio.clear" }));
    } catch {
      // Ignore
    }

    const now = performance.now();
    recordingStartTsRef.current = now;
    lastSpeechTsRef.current = now;
    speechOnsetTsRef.current = null;

    isRecordingRef.current = true;
    setIsRecording(true);
    setStatusText("Listening…");

    // Start MediaRecorder if mic stream is available
    const stream = mediaStreamRef.current;
    if (stream && typeof MediaRecorder !== "undefined") {
      try {
        const mime = pickSupportedRecorderMime();
        recorderMimeRef.current = mime || "audio/webm";
        const recorder = mime
          ? new MediaRecorder(stream, { mimeType: mime })
          : new MediaRecorder(stream);

        recorder.ondataavailable = (ev: BlobEvent) => {
          if (ev.data && ev.data.size > 0) {
            hadAudioChunksRef.current = true;
            if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
              wsRef.current.send(ev.data);
            }
          }
        };
        mediaRecorderRef.current = recorder;
        recorder.start(250);
      } catch {
        mediaRecorderRef.current = null;
      }
    }

    // Run parallel Browser SpeechRecognition when using browser STT or as fallback
    const useBrowserStt = shouldUseBrowserStt() || !stream;
    const SpeechRecCtor = getSpeechRecognitionCtor();
    if (useBrowserStt && SpeechRecCtor) {
      try {
        const rec = new SpeechRecCtor();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = typeof navigator !== "undefined" ? navigator.language || "en-US" : "en-US";

        rec.onresult = (event: BrowserSpeechRecognitionEvent) => {
          let finalPart = "";
          let interimPart = "";
          for (let i = 0; i < event.results.length; i += 1) {
            const result = event.results[i];
            const piece = result[0]?.transcript ?? "";
            if (result.isFinal) {
              finalPart += `${piece} `;
            } else {
              interimPart += piece;
            }
          }
          finalTranscriptRef.current = finalPart.trim();
          interimTranscriptRef.current = interimPart.trim();
          const combined = `${finalTranscriptRef.current} ${interimTranscriptRef.current}`.trim();
          if (combined) {
            setLiveCaption(combined);
            onStreamingDeltaRef.current?.(combined, "");
            lastSpeechTsRef.current = performance.now();
          }
        };

        rec.onerror = (ev: BrowserSpeechRecognitionErrorEvent) => {
          if (ev.error !== "aborted" && ev.error !== "no-speech") {
            setMicNotice(`Browser speech recognition: ${ev.error}`);
          }
        };

        recognitionRef.current = rec;
        rec.start();
      } catch {
        recognitionRef.current = null;
      }
    } else if (!stream) {
      // Neither mic stream nor SpeechRecognition available -> open text fallback input
      isRecordingRef.current = false;
      setIsRecording(false);
      setShowTextFallback(true);
      setStatusText("Mic unavailable — type a voice prompt");
    }
  }, [shouldUseBrowserStt, stopPlayback]);

  // Stop capturing and commit audio + transcript
  const stopRecordingAndCommit = useCallback(
    async (cancelOnly = false) => {
      if (!isRecordingRef.current) return;
      isRecordingRef.current = false;
      setIsRecording(false);
      speechOnsetTsRef.current = null;

      // Stop SpeechRecognition
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      if (rec) {
        try {
          if (cancelOnly) {
            rec.abort();
          } else {
            rec.stop();
          }
        } catch {
          // Ignore stop errors
        }
      }

      // Stop MediaRecorder and wait for final chunk flush
      const recorder = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      if (recorder && recorder.state !== "inactive") {
        await new Promise<void>((resolve) => {
          const timeoutId = window.setTimeout(resolve, 450);
          recorder.onstop = () => {
            window.clearTimeout(timeoutId);
            resolve();
          };
          try {
            recorder.stop();
          } catch {
            window.clearTimeout(timeoutId);
            resolve();
          }
        });
      }

      if (cancelOnly) {
        setLiveCaption("");
        setStatusText(settingsRef.current.vad_enabled ? "Hands-free listening" : "Ready");
        onStreamingDeltaRef.current?.("", "");
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          try {
            wsRef.current.send(JSON.stringify({ type: "audio.clear" }));
          } catch {
            // Ignore
          }
        }
        return;
      }

      // Give SpeechRecognition a tiny beat to emit any trailing final result
      if (rec) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 140));
      }

      const transcript = `${finalTranscriptRef.current} ${interimTranscriptRef.current}`.trim();
      const useBrowser = shouldUseBrowserStt();

      if (useBrowser && !transcript && !hadAudioChunksRef.current) {
        setStatusText("No speech detected");
        setLiveCaption("");
        return;
      }

      if (useBrowser && !transcript) {
        // Send audio frames anyway so backend fallback/STT can handle or respond gracefully
        commitVoiceTurn(null, recorderMimeRef.current || "audio/webm");
        return;
      }

      // When local Whisper is active & available, send transcript: null so backend transcribes audio
      const transcriptToSend = useBrowser ? transcript : null;
      commitVoiceTurn(transcriptToSend, recorderMimeRef.current || "audio/webm");
    },
    [commitVoiceTurn, shouldUseBrowserStt]
  );

  // Keep refs to start/stop for rAF VAD and global Alt+Space shortcut
  const startRecordingRef = useRef(startRecording);
  const stopRecordingRef = useRef(stopRecordingAndCommit);
  const stopPlaybackRef = useRef(stopPlayback);
  useEffect(() => {
    startRecordingRef.current = startRecording;
  }, [startRecording]);
  useEffect(() => {
    stopRecordingRef.current = stopRecordingAndCommit;
  }, [stopRecordingAndCommit]);
  useEffect(() => {
    stopPlaybackRef.current = stopPlayback;
  }, [stopPlayback]);

  // Teardown all voice hardware & connections cleanly
  const teardownVoice = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }

    pttKeyHeldRef.current = false;
    speechOnsetTsRef.current = null;

    if (isRecordingRef.current) {
      isRecordingRef.current = false;
      setIsRecording(false);
    }

    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // Ignore
      }
      recognitionRef.current = null;
    }

    if (mediaRecorderRef.current) {
      try {
        if (mediaRecorderRef.current.state !== "inactive") {
          mediaRecorderRef.current.ondataavailable = null;
          mediaRecorderRef.current.onstop = null;
          mediaRecorderRef.current.stop();
        }
      } catch {
        // Ignore
      }
      mediaRecorderRef.current = null;
    }

    stopPlayback(false);

    if (micSourceRef.current) {
      try {
        micSourceRef.current.disconnect();
      } catch {
        // Ignore
      }
      micSourceRef.current = null;
    }
    analyserRef.current = null;

    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
      mediaStreamRef.current = null;
    }

    if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }

    if (wsRef.current) {
      try {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onerror = null;
        wsRef.current.onclose = null;
        wsRef.current.close();
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }

    wsConnectedRef.current = false;
    setWsState("disconnected");
    setMicAvailable(false);
    setIsProcessing(false);
    isProcessingRef.current = false;
    setLiveCaption("");
    liveTranscriptRef.current = "";
    streamingReplyRef.current = "";
    onStreamingDeltaRef.current?.("", "");
  }, [stopPlayback]);

  // Initialize Microphone + AudioContext Analyser when enabled
  useEffect(() => {
    if (!enabled) {
      teardownVoice();
      return;
    }

    let cancelled = false;

    const initMic = async () => {
      setMicNotice(null);

      // macOS Electron native mic permission check
      if (window.learningDesktop?.requestMicrophonePermission) {
        try {
          const granted = await window.learningDesktop.requestMicrophonePermission();
          if (cancelled) return;
          if (!granted) {
            setMicAvailable(false);
            setMicNotice("macOS microphone permission denied — using text/speech fallback.");
            setShowTextFallback(true);
            return;
          }
        } catch {
          // Continue to browser getUserMedia attempt
        }
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        if (!cancelled) {
          setMicAvailable(false);
          setMicNotice("Microphone API unavailable — use typed voice prompt.");
          setShowTextFallback(true);
        }
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        mediaStreamRef.current = stream;

        const ctx = await ensureAudioContext();
        if (cancelled) return;
        if (ctx) {
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.78;
          source.connect(analyser);
          micSourceRef.current = source;
          analyserRef.current = analyser;
        }

        setMicAvailable(true);
        setMicNotice(null);
      } catch (err) {
        if (cancelled) return;
        setMicAvailable(false);
        const detail =
          err instanceof Error ? err.message : "Microphone unavailable or permission denied";
        setMicNotice(`Mic unavailable (${detail}) — typed voice prompt ready.`);
        setShowTextFallback(true);
      }
    };

    void initMic();

    return () => {
      cancelled = true;
      teardownVoice();
    };
  }, [enabled, ensureAudioContext, teardownVoice]);

  // Connect WebSocket /ws/voice/{sessionId} whenever enabled & sessionId available
  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;

    const connect = async () => {
      let targetSessionId = sessionId;
      if (!targetSessionId && onEnsureSessionRef.current) {
        targetSessionId = await onEnsureSessionRef.current();
      }
      if (cancelled) return;
      if (!targetSessionId) {
        setWsState("disconnected");
        setStatusText("Waiting for study session…");
        return;
      }

      // Close previous WS if switching sessions
      if (wsRef.current) {
        try {
          wsRef.current.onclose = null;
          wsRef.current.close();
        } catch {
          // Ignore
        }
        wsRef.current = null;
      }

      setWsState("connecting");
      setStatusText("Connecting voice channel…");
      setErrorBanner(null);

      const ws = new WebSocket(buildWsUrl(`/ws/voice/${encodeURIComponent(targetSessionId)}`));
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled || wsRef.current !== ws) return;
        wsConnectedRef.current = true;
        setWsState("connected");
        setStatusText(settingsRef.current.vad_enabled ? "Hands-free listening" : "Ready (Alt+Space)");
      };

      ws.onmessage = (event) => {
        if (cancelled || wsRef.current !== ws) return;
        if (typeof event.data !== "string") return;
        try {
          const payload = JSON.parse(event.data) as VoiceWsServerEvent;
          switch (payload.type) {
            case "status":
              setStatusText(payload.detail);
              break;
            case "stt.transcript":
              liveTranscriptRef.current = payload.text;
              setLiveCaption(payload.text);
              onStreamingDeltaRef.current?.(payload.text, streamingReplyRef.current);
              break;
            case "assistant.delta":
              streamingReplyRef.current += payload.content;
              onStreamingDeltaRef.current?.(liveTranscriptRef.current, streamingReplyRef.current);
              break;
            case "editor.action":
              // Backend also pushes editor actions over /ws/editor/{context_id}; note briefly
              break;
            case "tts.audio_chunk":
              enqueueAudioChunk(
                payload.seq,
                payload.format,
                payload.audio_base64,
                payload.text
              );
              break;
            case "turn.complete":
              isProcessingRef.current = false;
              setIsProcessing(false);
              liveTranscriptRef.current = "";
              streamingReplyRef.current = "";
              setLiveCaption("");
              onStreamingDeltaRef.current?.("", "");
              onVoiceMessagesCommittedRef.current(payload.user_message, payload.assistant_message);
              if (!isSpeakingRef.current) {
                setStatusText(
                  settingsRef.current.vad_enabled ? "Hands-free listening" : "Ready (Alt+Space)"
                );
              }
              break;
            case "barge_in.ack":
              isProcessingRef.current = false;
              setIsProcessing(false);
              liveTranscriptRef.current = "";
              streamingReplyRef.current = "";
              setLiveCaption("");
              onStreamingDeltaRef.current?.("", "");
              setStatusText("Interrupted — ready");
              break;
            case "error":
              isProcessingRef.current = false;
              setIsProcessing(false);
              liveTranscriptRef.current = "";
              streamingReplyRef.current = "";
              onStreamingDeltaRef.current?.("", "");
              setErrorBanner({ detail: payload.detail, rateLimited: payload.rate_limited });
              setStatusText("Voice error");
              break;
          }
        } catch {
          // Ignore malformed JSON frames
        }
      };

      ws.onerror = () => {
        if (cancelled || wsRef.current !== ws) return;
        wsConnectedRef.current = false;
        setWsState("error");
        setStatusText("Voice connection error");
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
          wsConnectedRef.current = false;
          if (!cancelled && enabledRef.current) {
            setWsState("disconnected");
            setStatusText("Disconnected");
          }
        }
      };
    };

    void connect();

    return () => {
      cancelled = true;
      if (wsRef.current) {
        try {
          wsRef.current.onopen = null;
          wsRef.current.onmessage = null;
          wsRef.current.onerror = null;
          wsRef.current.onclose = null;
          wsRef.current.close();
        } catch {
          // Ignore
        }
        wsRef.current = null;
        wsConnectedRef.current = false;
      }
    };
  }, [enabled, sessionId, enqueueAudioChunk]);

  // Global Alt+Space Push-to-Talk keyboard shortcut
  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.code === "Space" && !e.repeat) {
        e.preventDefault();
        pttKeyHeldRef.current = true;
        startRecordingRef.current();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (!pttKeyHeldRef.current) return;
      if (e.code === "Space" || e.key === "Alt") {
        e.preventDefault();
        pttKeyHeldRef.current = false;
        void stopRecordingRef.current(false);
      }
    };

    const handleBlur = () => {
      if (pttKeyHeldRef.current) {
        pttKeyHeldRef.current = false;
        void stopRecordingRef.current(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
    };
  }, [enabled]);

  // Real-time Waveform + Hands-Free VAD rAF Loop
  useEffect(() => {
    if (!enabled) return;

    const timeData = new Uint8Array(512);
    const freqData = new Uint8Array(256);

    const tick = (now: number) => {
      const analyser = analyserRef.current;
      let rms = 0;

      if (analyser) {
        analyser.getByteTimeDomainData(timeData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i += 1) {
          const norm = (timeData[i] - 128) / 128;
          sumSq += norm * norm;
        }
        rms = Math.sqrt(sumSq / timeData.length);
        analyser.getByteFrequencyData(freqData);
      }

      // Hands-Free VAD state machine
      if (
        settingsRef.current.vad_enabled &&
        micAvailableRef.current &&
        wsConnectedRef.current &&
        !pttKeyHeldRef.current &&
        analyser
      ) {
        if (isSpeakingRef.current) {
          // Automatic Barge-In when user starts speaking above threshold while TTS plays
          if (rms >= VAD_BARGE_IN_RMS) {
            if (speechOnsetTsRef.current === null) {
              speechOnsetTsRef.current = now;
            } else if (now - speechOnsetTsRef.current >= VAD_BARGE_IN_HOLD_MS) {
              speechOnsetTsRef.current = null;
              stopPlaybackRef.current(true);
              startRecordingRef.current();
            }
          } else {
            speechOnsetTsRef.current = null;
          }
        } else if (!isRecordingRef.current && !isProcessingRef.current) {
          // Speech onset detection
          if (rms >= VAD_SPEECH_START_RMS) {
            if (speechOnsetTsRef.current === null) {
              speechOnsetTsRef.current = now;
            } else if (now - speechOnsetTsRef.current >= VAD_ONSET_HOLD_MS) {
              speechOnsetTsRef.current = null;
              startRecordingRef.current();
            }
          } else {
            speechOnsetTsRef.current = null;
          }
        } else if (isRecordingRef.current) {
          // Trailing silence detection -> auto-commit after ~1.1s
          if (rms >= VAD_SILENCE_CONTINUE_RMS) {
            lastSpeechTsRef.current = now;
          } else if (
            now - lastSpeechTsRef.current >= VAD_TRAILING_SILENCE_MS &&
            now - recordingStartTsRef.current >= VAD_MIN_RECORDING_MS
          ) {
            void stopRecordingRef.current(false);
          }
        }
      }

      // Drive 14 waveform bar heights directly on DOM nodes for zero-jank 60fps
      const t = now * 0.0055;
      for (let i = 0; i < WAVEFORM_BAR_COUNT; i += 1) {
        const el = barRefs.current[i];
        if (!el) continue;

        let heightPct = 18;
        if (isRecordingRef.current) {
          if (analyser) {
            const bin = Math.min(freqData.length - 1, 2 + i * 3);
            const freqNorm = freqData[bin] / 255;
            const energy = Math.min(1, rms * 5.2 + freqNorm * 0.65);
            const shape = 0.72 + 0.28 * Math.sin(t * 1.4 + i * 0.65);
            heightPct = Math.max(18, Math.min(100, Math.round(energy * shape * 100)));
          } else {
            heightPct = Math.round(35 + 45 * Math.abs(Math.sin(t + i * 0.55)));
          }
        } else if (isSpeakingRef.current) {
          const wave =
            0.5 +
            0.35 * Math.sin(t * 1.35 + i * 0.55) +
            0.15 * Math.cos(t * 2.1 - i * 0.8);
          heightPct = Math.max(20, Math.min(96, Math.round(wave * 92)));
        } else if (isProcessingRef.current) {
          const wave = 0.35 + 0.25 * Math.sin(t * 0.95 + i * 0.5);
          heightPct = Math.round(wave * 75);
        } else if (settingsRef.current.vad_enabled && analyser) {
          const ambient = Math.min(0.65, rms * 4.0);
          heightPct = Math.max(16, Math.round(16 + ambient * 55));
        }

        el.style.height = `${heightPct}%`;
      }

      rafIdRef.current = requestAnimationFrame(tick);
    };

    rafIdRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [enabled]);

  // Final cleanup on unmount
  useEffect(() => {
    return () => {
      teardownVoice();
    };
  }, [teardownVoice]);

  const handleToggleMicButton = () => {
    if (isRecording) {
      void stopRecordingAndCommit(false);
    } else {
      startRecording();
    }
  };

  const handleSubmitFallbackPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    const text = fallbackPrompt.trim();
    if (!text || isProcessing) return;
    if (isSpeaking) {
      stopPlayback(true);
    }
    setFallbackPrompt("");
    commitVoiceTurn(text, null);
  };

  const sttEngines: VoiceEngineInfo[] = useMemo(
    () =>
      voiceStatus?.stt_engines ?? [
        { id: "browser", name: "Browser SpeechRecognition", available: true },
      ],
    [voiceStatus]
  );

  const ttsEngines: VoiceEngineInfo[] = useMemo(
    () =>
      voiceStatus?.tts_engines ?? [
        { id: "browser", name: "Browser SpeechSynthesis", available: true },
      ],
    [voiceStatus]
  );

  const selectedSttInfo = sttEngines.find((e) => e.id === settings.stt_engine);
  const selectedTtsInfo = ttsEngines.find((e) => e.id === settings.tts_engine);

  // If used uncontrolled and collapsed, render a compact activation pill
  if (!enabled) {
    if (isControlled) return null;
    return (
      <div className="shrink-0 px-3.5 py-2 border-t border-hairline bg-sidebar/70 flex items-center justify-between">
        <button
          type="button"
          onClick={() => setEnabled(true)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-medium bg-accent/10 hover:bg-accent/15 text-accent border border-accent/30 transition-colors"
        >
          <Mic className="h-3.5 w-3.5" />
          Enable Speaking Mode
        </button>
        <span className="text-[10px] text-ink-faint">Push-to-Talk &amp; Hands-Free VAD</span>
      </div>
    );
  }

  const barColorClass = isRecording
    ? "bg-emerald-600 dark:bg-emerald-400"
    : isSpeaking
      ? "bg-accent"
      : isProcessing
        ? "bg-amber-500 dark:bg-amber-400"
        : settings.vad_enabled && micAvailable
          ? "bg-emerald-600/50 dark:bg-emerald-400/50"
          : "bg-ink-faint/50";

  return (
    <div className="relative shrink-0 px-3.5 py-2.5 border-t border-accent/30 bg-sidebar space-y-2">
      {/* Main Compact Control Row */}
      <div className="flex items-center gap-2">
        {/* Push-to-Talk / Record Toggle Button */}
        <button
          type="button"
          onClick={handleToggleMicButton}
          disabled={wsState !== "connected"}
          title={
            isRecording
              ? "Click to stop & send (or release Alt+Space)"
              : "Click to talk, or hold Alt+Space (Push-to-Talk)"
          }
          className={`relative shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold border transition-all disabled:opacity-45 ${
            isRecording
              ? "bg-emerald-500/15 border-emerald-600/40 dark:border-emerald-400/50 text-emerald-800 dark:text-emerald-200 shadow-sm"
              : "bg-accent hover:bg-accent/90 border-accent text-accent-fg shadow-sm"
          }`}
        >
          {isRecording ? (
            <>
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-600 dark:bg-emerald-400" />
              </span>
              <span>Listening</span>
            </>
          ) : micAvailable ? (
            <>
              <Mic className="h-3.5 w-3.5" />
              <span>Talk</span>
            </>
          ) : (
            <>
              <MicOff className="h-3.5 w-3.5" />
              <span>No Mic</span>
            </>
          )}
        </button>

        {/* Live 14-Bar Waveform Visualizer */}
        <div
          className="h-7 px-2 rounded-xl bg-card border border-hairline flex items-center gap-[3px] shrink-0"
          aria-label="Live voice waveform"
        >
          {Array.from({ length: WAVEFORM_BAR_COUNT }).map((_, idx) => (
            <span
              key={idx}
              ref={(el) => {
                barRefs.current[idx] = el;
              }}
              style={{ height: "18%" }}
              className={`w-[2.5px] rounded-full transition-colors duration-150 ${barColorClass}`}
            />
          ))}
        </div>

        {/* Status / Caption Strip */}
        <div className="min-w-0 flex-1 flex items-center gap-1.5">
          {wsState === "connecting" || isProcessing ? (
            <Loader2 className="h-3 w-3 animate-spin text-accent shrink-0" />
          ) : wsState === "connected" ? (
            <Wifi className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : (
            <WifiOff className="h-3 w-3 text-rose-600 dark:text-rose-400 shrink-0" />
          )}
          <span className="text-[11px] text-ink-muted truncate" title={liveCaption || statusText}>
            {liveCaption ? `“${liveCaption}”` : statusText}
          </span>
        </div>

        {/* Instant Barge-In / Stop Speaking Button */}
        {(isSpeaking || isProcessing) && (
          <button
            type="button"
            onClick={() => stopPlayback(true)}
            title="Stop speaking immediately (Barge-In)"
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-200 border border-rose-600/30 dark:border-rose-400/40 transition-colors"
          >
            <Square className="h-2.5 w-2.5 fill-current" />
            <span>Stop</span>
          </button>
        )}

        {/* Hands-Free VAD Pill */}
        <button
          type="button"
          onClick={() => void handleUpdateSettings({ vad_enabled: !settings.vad_enabled })}
          title="Toggle Hands-Free Voice Activity Detection (auto barge-in & silence commit)"
          className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold border transition-colors ${
            settings.vad_enabled
              ? "bg-emerald-500/15 border-emerald-600/35 dark:border-emerald-400/45 text-emerald-800 dark:text-emerald-300"
              : "bg-card border-hairline text-ink-muted hover:text-ink hover:bg-elevated"
          }`}
        >
          <Radio className="h-3 w-3" />
          <span>VAD</span>
        </button>

        {/* Auto-Speak Mute Toggle */}
        <button
          type="button"
          onClick={() => void handleUpdateSettings({ auto_speak: !settings.auto_speak })}
          title={settings.auto_speak ? "Auto-speak ON (click to mute)" : "Auto-speak OFF"}
          className={`shrink-0 p-1.5 rounded-lg border transition-colors ${
            settings.auto_speak
              ? "bg-card border-hairline text-accent hover:bg-elevated"
              : "bg-card border-hairline text-ink-faint hover:text-ink"
          }`}
        >
          {settings.auto_speak ? (
            <Volume2 className="h-3.5 w-3.5" />
          ) : (
            <VolumeX className="h-3.5 w-3.5" />
          )}
        </button>

        {/* Typed Voice Prompt Fallback Toggle */}
        <button
          type="button"
          onClick={() => setShowTextFallback((v) => !v)}
          title="Type a simulated voice turn"
          className={`shrink-0 p-1.5 rounded-lg border transition-colors ${
            showTextFallback
              ? "bg-accent/10 border-accent/35 text-accent"
              : "bg-card border-hairline text-ink-muted hover:text-ink hover:bg-elevated"
          }`}
        >
          <Keyboard className="h-3.5 w-3.5" />
        </button>

        {/* Voice Settings Popover Trigger */}
        <button
          ref={gearButtonRef}
          type="button"
          onClick={() => setSettingsOpen((v) => !v)}
          title="Voice & Audio Settings"
          className={`shrink-0 p-1.5 rounded-lg border transition-colors ${
            settingsOpen
              ? "bg-accent/10 border-accent/35 text-accent"
              : "bg-card border-hairline text-ink-muted hover:text-ink hover:bg-elevated"
          }`}
        >
          <Settings2 className="h-3.5 w-3.5" />
        </button>

        {/* Close / Disable Speaking Mode */}
        <button
          type="button"
          onClick={() => setEnabled(false)}
          title="Disable Speaking Mode"
          className="shrink-0 p-1 rounded-lg text-ink-faint hover:text-ink hover:bg-elevated transition-colors"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Non-blocking Mic Notice or Voice Error */}
      {errorBanner && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-rose-500/10 border border-rose-600/25 dark:border-rose-400/35 text-[11px] text-rose-700 dark:text-rose-200">
          <div className="flex items-center gap-1.5 min-w-0">
            <AlertCircle className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
            <span className="truncate">
              {errorBanner.rateLimited ? "Rate limit: " : ""}
              {errorBanner.detail}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-rose-600/70 dark:text-rose-300/70 hover:text-rose-800 dark:hover:text-rose-100 shrink-0"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {micNotice && !errorBanner && (
        <div className="flex items-center justify-between gap-2 px-3 py-1 rounded-lg bg-amber-500/15 border border-amber-600/25 dark:border-amber-400/30 text-[10px] text-amber-900 dark:text-amber-200">
          <span className="truncate">{micNotice}</span>
          <button
            type="button"
            onClick={() => setMicNotice(null)}
            className="text-amber-800/70 dark:text-amber-300/70 hover:text-amber-950 dark:hover:text-amber-100 shrink-0"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Optional Typed / Simulated Voice Prompt Input */}
      {showTextFallback && (
        <form onSubmit={handleSubmitFallbackPrompt} className="flex items-center gap-1.5">
          <input
            type="text"
            value={fallbackPrompt}
            onChange={(e) => setFallbackPrompt(e.target.value)}
            placeholder="Send a simulated spoken prompt over /ws/voice…"
            className="flex-1 rounded-xl bg-card border border-hairline focus:border-accent px-3 py-1.5 text-[11px] text-ink placeholder:text-ink-faint focus:outline-none"
          />
          <button
            type="submit"
            disabled={!fallbackPrompt.trim() || wsState !== "connected" || isProcessing}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-medium bg-accent hover:bg-accent/90 text-accent-fg disabled:opacity-40 transition-colors"
          >
            <Send className="h-3 w-3" />
            Speak
          </button>
        </form>
      )}

      {/* Voice Settings Popover (opens upward cleanly) */}
      {settingsOpen && (
        <div
          ref={popoverRef}
          className="absolute bottom-full right-3 mb-2 z-40 w-80 rounded-2xl bg-card border border-hairline shadow-xl p-4 space-y-3.5"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Settings2 className="h-3.5 w-3.5 text-accent" />
              <span className="font-editorial text-sm font-semibold text-ink">
                Speaking Mode Settings
              </span>
            </div>
            {savingSettings && <Loader2 className="h-3 w-3 animate-spin text-accent" />}
          </div>

          {/* STT Engine Selector + Availability Badges */}
          <div className="space-y-1.5">
            <label className="block text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
              Speech-to-Text (STT)
            </label>
            <select
              value={settings.stt_engine}
              onChange={(e) => void handleUpdateSettings({ stt_engine: e.target.value })}
              className="w-full rounded-xl bg-canvas border border-hairline px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:border-accent"
            >
              {sttEngines.map((eng) => (
                <option key={eng.id} value={eng.id}>
                  {eng.name} {eng.available ? "(Available)" : "(Not installed)"}
                </option>
              ))}
            </select>
            <div className="flex flex-wrap gap-1">
              {sttEngines.map((eng) => (
                <span
                  key={eng.id}
                  title={eng.notes || eng.name}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium border ${
                    eng.available
                      ? "bg-emerald-500/10 border-emerald-600/25 dark:border-emerald-400/30 text-emerald-700 dark:text-emerald-300"
                      : "bg-elevated border-hairline text-ink-faint"
                  }`}
                >
                  {eng.available && <Check className="h-2.5 w-2.5" />}
                  {eng.id}
                </span>
              ))}
            </div>
            {selectedSttInfo?.notes && (
              <p className="text-[10px] text-ink-muted leading-snug">{selectedSttInfo.notes}</p>
            )}
          </div>

          {/* TTS Engine Selector + Availability Badges */}
          <div className="space-y-1.5">
            <label className="block text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
              Text-to-Speech (TTS)
            </label>
            <select
              value={settings.tts_engine}
              onChange={(e) => void handleUpdateSettings({ tts_engine: e.target.value })}
              className="w-full rounded-xl bg-canvas border border-hairline px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:border-accent"
            >
              {ttsEngines.map((eng) => (
                <option key={eng.id} value={eng.id}>
                  {eng.name} {eng.available ? "(Available)" : "(Not installed)"}
                </option>
              ))}
            </select>
            <div className="flex flex-wrap gap-1">
              {ttsEngines.map((eng) => (
                <span
                  key={eng.id}
                  title={eng.notes || eng.name}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium border ${
                    eng.available
                      ? "bg-emerald-500/10 border-emerald-600/25 dark:border-emerald-400/30 text-emerald-700 dark:text-emerald-300"
                      : "bg-elevated border-hairline text-ink-faint"
                  }`}
                >
                  {eng.available && <Check className="h-2.5 w-2.5" />}
                  {eng.id}
                </span>
              ))}
            </div>
            {selectedTtsInfo?.notes && (
              <p className="text-[10px] text-ink-muted leading-snug">{selectedTtsInfo.notes}</p>
            )}
          </div>

          {/* Toggles: Auto-Speak & Hands-Free VAD */}
          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => void handleUpdateSettings({ auto_speak: !settings.auto_speak })}
              className={`flex items-center justify-between px-2.5 py-2 rounded-xl border text-[11px] font-medium transition-colors ${
                settings.auto_speak
                  ? "bg-accent/10 border-accent/35 text-accent"
                  : "bg-canvas border-hairline text-ink-muted"
              }`}
            >
              <span>Auto-speak</span>
              <span
                className={`h-2 w-2 rounded-full ${
                  settings.auto_speak ? "bg-accent" : "bg-ink-faint"
                }`}
              />
            </button>

            <button
              type="button"
              onClick={() => void handleUpdateSettings({ vad_enabled: !settings.vad_enabled })}
              className={`flex items-center justify-between px-2.5 py-2 rounded-xl border text-[11px] font-medium transition-colors ${
                settings.vad_enabled
                  ? "bg-emerald-500/10 border-emerald-600/30 dark:border-emerald-400/40 text-emerald-700 dark:text-emerald-300"
                  : "bg-canvas border-hairline text-ink-muted"
              }`}
            >
              <span>Hands-Free VAD</span>
              <span
                className={`h-2 w-2 rounded-full ${
                  settings.vad_enabled ? "bg-emerald-600 dark:bg-emerald-400" : "bg-ink-faint"
                }`}
              />
            </button>
          </div>

          {/* Speech Rate Slider (0.8x - 1.4x) */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-ink-muted font-medium">Speech Rate</span>
              <span className="font-mono font-semibold text-accent">
                {(settings.speech_rate || 1.0).toFixed(2)}x
              </span>
            </div>
            <input
              type="range"
              min={0.8}
              max={1.4}
              step={0.05}
              value={settings.speech_rate || 1.0}
              onChange={(e) =>
                void handleUpdateSettings({ speech_rate: parseFloat(e.target.value) })
              }
              className="w-full accent-accent cursor-pointer"
            />
            <div className="flex justify-between text-[9px] text-ink-faint font-mono">
              <span>0.8x</span>
              <span>1.0x</span>
              <span>1.4x</span>
            </div>
          </div>

          <p className="text-[10px] text-ink-faint pt-2 border-t border-hairline leading-relaxed">
            Tip: Hold{" "}
            <kbd className="px-1.5 py-0.5 rounded bg-elevated border border-hairline text-ink font-mono">
              Alt
            </kbd>{" "}
            +{" "}
            <kbd className="px-1.5 py-0.5 rounded bg-elevated border border-hairline text-ink font-mono">
              Space
            </kbd>{" "}
            for Push-to-Talk, or enable Hands-Free VAD for automatic barge-in.
          </p>
        </div>
      )}
    </div>
  );
};
