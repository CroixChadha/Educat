import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Editor, { type BeforeMount, type OnMount } from "@monaco-editor/react";
import {
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  MessageSquare,
  MessageSquarePlus,
  RotateCcw,
  Sparkles,
  Trash2,
  User,
  Wifi,
  WifiOff,
  X,
} from "./icons";
import { api, buildWsUrl } from "../api/client";
import type {
  EditorComment,
  EditorCommentCategory,
  EditorContextUpdatePayload,
  EditorHighlight,
  EditorHighlightSeverity,
  EditorSelectionRange,
  EditorVisibleRange,
  EditorWsServerEvent,
} from "../types/api";
import { formatRelativeTime } from "../utils/format";

type MonacoCodeEditor = Parameters<OnMount>[0];
type MonacoApi = Parameters<OnMount>[1];
type MonacoDisposable = { dispose: () => void };
type MonacoViewZone = {
  afterLineNumber: number;
  afterColumn?: number;
  suppressMouseDown?: boolean;
  heightInLines?: number;
  heightInPx?: number;
  minWidthInPx?: number;
  domNode: HTMLElement;
  marginDomNode?: HTMLElement | null;
  onDomNodeTop?: (top: number) => void;
  onComputedHeight?: (height: number) => void;
};

const EDITOR_FONT = "'Reddit Mono Variable', 'SF Mono', Menlo, Monaco, monospace";

/** Logo colors on dark chocolate, the same in every app theme so code always reads the same. */
const defineEditorTheme: BeforeMount = (monaco) => {
  monaco.editor.defineTheme("studio", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "", foreground: "F6E6D2" },
      { token: "comment", foreground: "BFA28E" },
      { token: "keyword", foreground: "ECB6DC" },
      { token: "string", foreground: "DDB68B" },
      { token: "number", foreground: "DDB68B" },
      { token: "regexp", foreground: "EA8A9D" },
      { token: "type", foreground: "7AC7EC" },
      { token: "annotation", foreground: "EA8A9D" },
      { token: "tag", foreground: "ECB6DC" },
      { token: "attribute.name", foreground: "7AC7EC" },
      { token: "attribute.value", foreground: "DDB68B" },
      { token: "delimiter", foreground: "E0CBB5" },
    ],
    colors: {
      "editor.background": "#211410",
      "editor.foreground": "#F6E6D2",
      "editor.lineHighlightBackground": "#2D1C16",
      "editor.lineHighlightBorder": "#2D1C16",
      "editor.selectionBackground": "#6B4650",
      "editor.inactiveSelectionBackground": "#4A3036",
      "editorCursor.foreground": "#ECB6DC",
      "editorLineNumber.foreground": "#8D7262",
      "editorLineNumber.activeForeground": "#FDEFD3",
      "editorIndentGuide.background1": "#3A261E",
      "editorWidget.background": "#2D1C16",
      "editorWidget.border": "#4E382E",
      "editorError.foreground": "#EA8A9D",
      "editorWarning.foreground": "#D3A573",
      "editorInfo.foreground": "#7AC7EC",
      "editorBracketMatch.background": "#573B43",
      "editorBracketMatch.border": "#ECB6DC",
    },
  });
};

export interface InteractiveCodeEditorProps {
  contextType: "lab" | "review";
  contextId: string;
  filePath: string;
  language: string;
  value: string;
  readOnly?: boolean;
  provider?: string;
  height?: string;
  onChange?: (value: string) => void;
  onSave?: () => void;
  onLineSelect?: (line: number, endLine: number, selectedText: string) => void;
  onCommentsChange?: (comments: EditorComment[]) => void;
  defaultCommentCategory?: EditorCommentCategory;
  allowAskAgent?: boolean;
  externalHighlights?: EditorHighlight[];
  revealLineRequest?: { line: number; nonce: number } | null;
  injectedComments?: EditorComment[];
  /** Only a few small buttons over the code, instead of the bar above it. */
  quiet?: boolean;
  fontSize?: number;
}

interface ComposerState {
  startLine: number;
  endLine: number;
  category: EditorCommentCategory;
  body: string;
}

type WsStatus = "connecting" | "connected" | "reconnecting" | "offline";

const COMPOSER_CATEGORIES: EditorCommentCategory[] = [
  "question",
  "bug",
  "edge_case",
  "performance",
  "security",
  "style",
];

const CATEGORY_META: Record<
  EditorCommentCategory,
  { label: string; pillClass: string }
> = {
  question: {
    label: "Question",
    pillClass: "bg-pick-soft text-accent border-accent/35",
  },
  bug: {
    label: "Bug",
    pillClass:
      "bg-alert-soft text-alert-ink border-ink/25",
  },
  edge_case: {
    label: "Edge Case",
    pillClass:
      "bg-check-soft text-check-ink border-ink/25",
  },
  performance: {
    label: "Performance",
    pillClass:
      "bg-check-soft text-check-ink border-ink/25",
  },
  security: {
    label: "Security",
    pillClass:
      "bg-alert-soft text-alert-ink border-ink/25",
  },
  style: {
    label: "Style",
    pillClass:
      "bg-go-soft text-go-ink border-ink/25",
  },
  feedback: {
    label: "Feedback",
    pillClass:
      "bg-go-soft text-go-ink border-ink/25",
  },
};

const SEVERITY_LABEL: Record<EditorHighlightSeverity, string> = {
  info: "Info",
  warning: "Warning",
  error: "Error",
  success: "Success",
};

function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}

function matchesFilePath(targetPath: string | undefined | null, currentPath: string): boolean {
  if (!targetPath) return true;
  const a = normalizePath(targetPath);
  const b = normalizePath(currentPath);
  if (!a || !b) return true;
  if (a === b) return true;
  if (b.endsWith(`/${a}`) || a.endsWith(`/${b}`)) return true;
  return false;
}

function upsertComments(list: EditorComment[], incoming: EditorComment[]): EditorComment[] {
  const map = new Map<string, EditorComment>();
  for (const item of list) {
    map.set(item.id, item);
  }
  for (const item of incoming) {
    map.set(item.id, item);
  }
  return Array.from(map.values()).sort((a, b) => {
    if (a.end_line !== b.end_line) return a.end_line - b.end_line;
    return a.created_at.localeCompare(b.created_at);
  });
}

function formatLineRange(startLine: number, endLine: number): string {
  return startLine === endLine ? `Ln ${startLine}` : `Ln ${startLine}–${endLine}`;
}

interface InlineZoneOverlayItemProps {
  line: number;
  contentLeft: number;
  initialTop: number | undefined;
  registerElement: (line: number, el: HTMLDivElement | null) => void;
  onMeasureHeight: (line: number, height: number) => void;
  children: React.ReactNode;
}

const InlineZoneOverlayItem: React.FC<InlineZoneOverlayItemProps> = ({
  line,
  contentLeft,
  initialTop,
  registerElement,
  onMeasureHeight,
  children,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  const setOuterRef = useCallback(
    (node: HTMLDivElement | null) => {
      wrapperRef.current = node;
      registerElement(line, node);
      if (node && initialTop !== undefined) {
        node.style.transform = `translate3d(0, ${initialTop}px, 0)`;
        node.style.visibility = "visible";
      }
    },
    [line, registerElement, initialTop]
  );

  useEffect(() => {
    const inner = contentRef.current;
    if (!inner) return;

    const report = () => {
      const rect = inner.getBoundingClientRect();
      if (rect.height > 0) {
        onMeasureHeight(line, Math.ceil(rect.height) + 12);
      }
    };

    report();

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      report();
    });
    observer.observe(inner);
    return () => {
      observer.disconnect();
    };
  }, [line, onMeasureHeight]);

  return (
    <div
      ref={setOuterRef}
      style={{
        position: "absolute",
        top: 0,
        left: `${Math.max(48, contentLeft)}px`,
        right: "18px",
        paddingTop: "6px",
        paddingBottom: "6px",
        pointerEvents: "auto",
        visibility: initialTop !== undefined ? "visible" : "hidden",
        transform: initialTop !== undefined ? `translate3d(0, ${initialTop}px, 0)` : undefined,
        willChange: "transform",
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div ref={contentRef}>{children}</div>
    </div>
  );
};

export const InteractiveCodeEditor: React.FC<InteractiveCodeEditorProps> = ({
  contextType,
  contextId,
  filePath,
  language,
  value,
  readOnly = false,
  provider,
  height = "100%",
  onChange,
  onSave,
  onLineSelect,
  onCommentsChange,
  defaultCommentCategory = "question",
  allowAskAgent = true,
  externalHighlights,
  revealLineRequest,
  injectedComments,
  quiet = false,
  fontSize = 13,
}) => {
  // Monaco refs
  const editorRef = useRef<MonacoCodeEditor | null>(null);
  const monacoRef = useRef<MonacoApi | null>(null);
  const editorDisposedRef = useRef(true);
  const disposablesRef = useRef<MonacoDisposable[]>([]);
  const highlightDecorationIdsRef = useRef<string[]>([]);
  const glyphDecorationIdsRef = useRef<string[]>([]);

  // ViewZone bookkeeping
  const zoneMetaRef = useRef<Map<number, { zoneId: string; zone: MonacoViewZone; height: number }>>(
    new Map()
  );
  const zoneTopsRef = useRef<Map<number, number>>(new Map());
  const zoneHeightsRef = useRef<Map<number, number>>(new Map());
  const zoneElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());

  // Callback refs so Monaco listeners never close over stale handlers
  const onSaveRef = useRef(onSave);
  const onLineSelectRef = useRef(onLineSelect);
  const onCommentsChangeRef = useRef(onCommentsChange);
  const filePathRef = useRef(filePath);
  const languageRef = useRef(language);
  const commentsRef = useRef<EditorComment[]>([]);

  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);
  useEffect(() => {
    onLineSelectRef.current = onLineSelect;
  }, [onLineSelect]);
  useEffect(() => {
    onCommentsChangeRef.current = onCommentsChange;
  }, [onCommentsChange]);
  useEffect(() => {
    filePathRef.current = filePath;
  }, [filePath]);
  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  // Editor live UI state
  const [editorReady, setEditorReady] = useState(false);
  const [modelVersion, setModelVersion] = useState(0);
  const [contentLeft, setContentLeft] = useState(64);
  const [cursorLine, setCursorLine] = useState(1);
  const [selectionRange, setSelectionRange] = useState<{ startLine: number; endLine: number }>({
    startLine: 1,
    endLine: 1,
  });
  const [hoveredLine, setHoveredLine] = useState<number | null>(null);

  // WS & highlights state
  const [wsStatus, setWsStatus] = useState<WsStatus>("connecting");
  const wsRef = useRef<WebSocket | null>(null);
  const telemetryTimerRef = useRef<number | null>(null);
  const [agentHighlights, setAgentHighlights] = useState<EditorHighlight[]>([]);

  // Comments & inline threads state
  const [comments, setComments] = useState<EditorComment[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [showInlineComments, setShowInlineComments] = useState(true);
  const [showCommentsDrawer, setShowCommentsDrawer] = useState(false);
  const [collapsedLines, setCollapsedLines] = useState<Record<number, boolean>>({});
  const [composer, setComposer] = useState<ComposerState | null>(null);
  const [submittingComment, setSubmittingComment] = useState(false);
  const [busyCommentIds, setBusyCommentIds] = useState<Record<string, boolean>>({});
  const [commentError, setCommentError] = useState<string | null>(null);

  useEffect(() => {
    commentsRef.current = comments;
    onCommentsChangeRef.current?.(comments);
  }, [comments]);

  // Filter comments & highlights for active file (review contexts are single-snippet)
  const fileComments = useMemo(
    () =>
      contextType === "review"
        ? comments
        : comments.filter((c) => matchesFilePath(c.file_path, filePath)),
    [comments, contextType, filePath]
  );

  const openFileCommentCount = useMemo(
    () => fileComments.filter((c) => !c.resolved).length,
    [fileComments]
  );

  const threadsByLine = useMemo(() => {
    const grouped = new Map<number, EditorComment[]>();
    for (const c of fileComments) {
      const anchor = Math.max(1, c.end_line || c.start_line || 1);
      const bucket = grouped.get(anchor);
      if (bucket) {
        bucket.push(c);
      } else {
        grouped.set(anchor, [c]);
      }
    }
    return grouped;
  }, [fileComments]);

  const combinedFileHighlights = useMemo(() => {
    const merged: EditorHighlight[] = [];
    const matchAll = contextType === "review";
    if (externalHighlights) {
      for (const h of externalHighlights) {
        if (matchAll || matchesFilePath(h.file_path, filePath)) merged.push(h);
      }
    }
    for (const h of agentHighlights) {
      if (matchAll || matchesFilePath(h.file_path, filePath)) merged.push(h);
    }
    return merged;
  }, [externalHighlights, agentHighlights, contextType, filePath]);

  const activeZoneLines = useMemo(() => {
    const lines = new Set<number>();
    if (showInlineComments) {
      for (const line of threadsByLine.keys()) {
        if (!collapsedLines[line]) {
          lines.add(line);
        }
      }
    }
    if (composer) {
      lines.add(Math.max(1, composer.endLine));
    }
    return Array.from(lines).sort((a, b) => a - b);
  }, [showInlineComments, threadsByLine, collapsedLines, composer]);

  // Extract a snippet from the active editor model for agent context
  const extractCodeSnippet = useCallback((startLine: number, endLine: number): string => {
    const editor = editorRef.current;
    if (!editor || editorDisposedRef.current) return "";
    const model = editor.getModel();
    if (!model) return "";
    const lineCount = model.getLineCount();
    const from = Math.max(1, Math.min(startLine - 1, lineCount));
    const to = Math.max(from, Math.min(endLine + 1, lineCount));
    const lines: string[] = [];
    for (let ln = from; ln <= to; ln += 1) {
      lines.push(`${ln}: ${model.getLineContent(ln)}`);
    }
    return lines.join("\n").slice(0, 2000);
  }, []);

  // Build & send debounced editor.context_update telemetry
  const sendTelemetryNow = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;

    const editor = editorRef.current;
    let currentCursorLine = 1;
    let selectionPayload: EditorSelectionRange | null = null;
    let visibleRangePayload: EditorVisibleRange | null = null;

    if (editor && !editorDisposedRef.current) {
      const model = editor.getModel();
      const pos = editor.getPosition();
      if (pos) {
        currentCursorLine = pos.lineNumber;
      }
      const sel = editor.getSelection();
      if (sel && !sel.isEmpty() && model) {
        selectionPayload = {
          start_line: sel.startLineNumber,
          start_col: sel.startColumn,
          end_line: sel.endLineNumber,
          end_col: sel.endColumn,
          text: model.getValueInRange(sel).slice(0, 2000),
        };
      }
      const visibleRanges = editor.getVisibleRanges();
      if (visibleRanges.length > 0) {
        visibleRangePayload = {
          start_line: visibleRanges[0].startLineNumber,
          end_line: visibleRanges[visibleRanges.length - 1].endLineNumber,
        };
      }
    }

    const activeCommentIds = commentsRef.current
      .filter(
        (c) =>
          !c.resolved &&
          (contextType === "review" || matchesFilePath(c.file_path, filePathRef.current))
      )
      .map((c) => c.id);

    const payload: EditorContextUpdatePayload = {
      type: "editor.context_update",
      file_path: filePathRef.current,
      language: languageRef.current,
      cursor_line: currentCursorLine,
      selection: selectionPayload,
      visible_range: visibleRangePayload,
      active_comment_ids: activeCommentIds,
    };

    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Ignore send race if socket is closing
    }
  }, []);

  const scheduleTelemetry = useCallback(() => {
    if (telemetryTimerRef.current !== null) {
      window.clearTimeout(telemetryTimerRef.current);
    }
    telemetryTimerRef.current = window.setTimeout(() => {
      telemetryTimerRef.current = null;
      sendTelemetryNow();
    }, 150);
  }, [sendTelemetryNow]);

  // Helper to reveal a line safely in Monaco
  const revealLineSafe = useCallback((line: number) => {
    const editor = editorRef.current;
    if (!editor || editorDisposedRef.current) return;
    try {
      const model = editor.getModel();
      const maxLine = model ? model.getLineCount() : line;
      const clamped = Math.max(1, Math.min(line, maxLine));
      editor.revealLineInCenter(clamped);
    } catch {
      // ignore disposed race
    }
  }, []);

  // Load persisted comments whenever context changes
  useEffect(() => {
    if (!contextId) {
      setComments([]);
      setAgentHighlights([]);
      setComposer(null);
      return;
    }

    let cancelled = false;
    setLoadingComments(true);
    setAgentHighlights([]);
    setComposer(null);
    setCollapsedLines({});
    setCommentError(null);

    api
      .listComments(contextType, contextId)
      .then((data) => {
        if (cancelled) return;
        setComments(upsertComments([], data));
      })
      .catch(() => {
        if (!cancelled) {
          setComments([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingComments(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [contextType, contextId]);

  // Upsert externally injected comments (e.g. post-grade missed defect comments)
  useEffect(() => {
    if (!injectedComments || injectedComments.length === 0) return;
    setComments((prev) => upsertComments(prev, injectedComments));
    setShowInlineComments(true);
    setCollapsedLines((prev) => {
      const next = { ...prev };
      for (const c of injectedComments) {
        next[Math.max(1, c.end_line || c.start_line || 1)] = false;
      }
      return next;
    });
  }, [injectedComments]);

  // Honor programmatic reveal-line requests from parent views (e.g. PR comment or rubric click)
  useEffect(() => {
    if (!revealLineRequest) return;
    const targetLine = Math.max(1, revealLineRequest.line);
    revealLineSafe(targetLine);
    setShowInlineComments(true);
    setCollapsedLines((prev) => ({ ...prev, [targetLine]: false }));
  }, [revealLineRequest, revealLineSafe]);

  // Clean up Monaco ViewZones safely
  const clearAllViewZones = useCallback(() => {
    const editor = editorRef.current;
    if (editor && !editorDisposedRef.current && zoneMetaRef.current.size > 0) {
      try {
        editor.changeViewZones((accessor) => {
          for (const meta of zoneMetaRef.current.values()) {
            accessor.removeZone(meta.zoneId);
          }
        });
      } catch {
        // Editor may already be disposed
      }
    }
    zoneMetaRef.current.clear();
    zoneTopsRef.current.clear();
  }, []);

  // Reset composer & per-file ViewZone caches when switching files
  useEffect(() => {
    setComposer(null);
    setHoveredLine(null);
    setCommentError(null);
    clearAllViewZones();
    zoneHeightsRef.current.clear();
    scheduleTelemetry();
  }, [filePath, language, clearAllViewZones, scheduleTelemetry]);

  // Send telemetry when comments change
  useEffect(() => {
    scheduleTelemetry();
  }, [comments, scheduleTelemetry]);

  // Connect WS /ws/editor/{contextId} with auto-reconnect
  useEffect(() => {
    if (!contextId) {
      setWsStatus("offline");
      return;
    }

    let intentionallyClosed = false;
    let reconnectTimer: number | null = null;
    let reconnectAttempt = 0;

    const connect = () => {
      if (intentionallyClosed) return;
      setWsStatus(reconnectAttempt === 0 ? "connecting" : "reconnecting");

      let ws: WebSocket;
      try {
        ws = new WebSocket(buildWsUrl(`/ws/editor/${encodeURIComponent(contextId)}`));
      } catch {
        setWsStatus("offline");
        return;
      }

      wsRef.current = ws;

      ws.onopen = () => {
        if (intentionallyClosed) {
          ws.close();
          return;
        }
        reconnectAttempt = 0;
        setWsStatus("connected");
        sendTelemetryNow();
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as EditorWsServerEvent;
          if (msg.type === "editor.highlight_range") {
            const incoming: EditorHighlight = {
              start_line: Math.max(1, msg.start_line),
              end_line: Math.max(msg.start_line, msg.end_line),
              severity: msg.severity,
              label: msg.label,
              file_path: msg.file_path,
            };
            setAgentHighlights((prev) => {
              const exists = prev.some(
                (h) =>
                  h.start_line === incoming.start_line &&
                  h.end_line === incoming.end_line &&
                  h.severity === incoming.severity &&
                  h.label === incoming.label &&
                  normalizePath(h.file_path ?? "") === normalizePath(incoming.file_path ?? "")
              );
              return exists ? prev : [...prev, incoming];
            });
            if (contextType === "review" || matchesFilePath(incoming.file_path, filePathRef.current)) {
              revealLineSafe(incoming.start_line);
            }
          } else if (msg.type === "editor.clear_agent_highlights") {
            setAgentHighlights([]);
          } else if (msg.type === "editor.reveal_line") {
            if (contextType === "review" || matchesFilePath(msg.file_path, filePathRef.current)) {
              revealLineSafe(msg.line);
            }
          } else if (msg.type === "editor.add_inline_comment") {
            const c = msg.comment;
            setComments((prev) => upsertComments(prev, [c]));
            setShowInlineComments(true);
            setCollapsedLines((prev) => ({ ...prev, [c.end_line]: false }));
            if (contextType === "review" || matchesFilePath(c.file_path, filePathRef.current)) {
              revealLineSafe(c.end_line);
            }
          }
        } catch {
          // Ignore malformed WS frame
        }
      };

      ws.onerror = () => {
        // onclose will trigger reconnect
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        if (intentionallyClosed) return;
        reconnectAttempt += 1;
        setWsStatus("reconnecting");
        const delay = Math.min(10000, 1000 * Math.pow(2, Math.min(reconnectAttempt - 1, 3)));
        reconnectTimer = window.setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      intentionallyClosed = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (telemetryTimerRef.current !== null) {
        window.clearTimeout(telemetryTimerRef.current);
        telemetryTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [contextId, sendTelemetryNow, revealLineSafe]);

  // Open composer anchored to a line range
  const openComposer = useCallback(
    (startLine: number, endLine: number, category?: EditorCommentCategory) => {
      const safeStart = Math.max(1, Math.min(startLine, endLine));
      const safeEnd = Math.max(safeStart, endLine);
      setCommentError(null);
      setCollapsedLines((prev) => ({ ...prev, [safeEnd]: false }));
      setComposer({
        startLine: safeStart,
        endLine: safeEnd,
        category: category ?? defaultCommentCategory,
        body: "",
      });
      revealLineSafe(safeEnd);
    },
    [defaultCommentCategory, revealLineSafe]
  );

  // Gutter click handler ref so Monaco mouse listener stays fresh
  const handleGutterClickRef = useRef<(line: number) => void>(() => {});
  useEffect(() => {
    handleGutterClickRef.current = (line: number) => {
      const existing = threadsByLine.get(line);
      if (existing && existing.length > 0) {
        if (!showInlineComments) {
          setShowInlineComments(true);
          setCollapsedLines((prev) => ({ ...prev, [line]: false }));
        } else {
          setCollapsedLines((prev) => ({ ...prev, [line]: !prev[line] }));
        }
        return;
      }
      openComposer(line, line);
    };
  }, [threadsByLine, showInlineComments, openComposer]);

  // Clean up Monaco listeners & ViewZones safely on unmount
  useEffect(() => {
    return () => {
      clearAllViewZones();
      editorDisposedRef.current = true;
      for (const d of disposablesRef.current) {
        try {
          d.dispose();
        } catch {
          // ignore
        }
      }
      disposablesRef.current = [];
      editorRef.current = null;
      monacoRef.current = null;
    };
  }, [clearAllViewZones]);

  // Register overlay DOM nodes & dynamic ViewZone height updates
  const registerZoneElement = useCallback((line: number, el: HTMLDivElement | null) => {
    if (el) {
      zoneElementsRef.current.set(line, el);
    } else {
      zoneElementsRef.current.delete(line);
    }
  }, []);

  const handleMeasureZoneHeight = useCallback((line: number, nextHeight: number) => {
    const clampedHeight = Math.max(48, Math.min(nextHeight, 540));
    const prevSaved = zoneHeightsRef.current.get(line);
    zoneHeightsRef.current.set(line, clampedHeight);

    const editor = editorRef.current;
    const meta = zoneMetaRef.current.get(line);
    if (!editor || editorDisposedRef.current || !meta) return;
    if (prevSaved !== undefined && Math.abs(meta.height - clampedHeight) <= 2) return;

    meta.height = clampedHeight;
    meta.zone.heightInPx = clampedHeight;
    try {
      editor.changeViewZones((accessor) => {
        accessor.layoutZone(meta.zoneId);
      });
    } catch {
      // ignore if editor is mid-dispose
    }
  }, []);

  // Reconcile Monaco ViewZones whenever activeZoneLines or filePath changes
  useEffect(() => {
    const editor = editorRef.current;
    if (!editorReady || !editor || editorDisposedRef.current) return;

    const model = editor.getModel();
    const maxLine = model ? Math.max(1, model.getLineCount()) : 1;
    const wanted = new Set(activeZoneLines);

    try {
      editor.changeViewZones((accessor) => {
        // Remove stale zones
        for (const [line, meta] of Array.from(zoneMetaRef.current.entries())) {
          if (!wanted.has(line)) {
            accessor.removeZone(meta.zoneId);
            zoneMetaRef.current.delete(line);
            zoneTopsRef.current.delete(line);
          }
        }

        // Add or re-layout active zones
        for (const line of activeZoneLines) {
          const clampedLine = Math.max(1, Math.min(line, maxLine));
          const existing = zoneMetaRef.current.get(line);
          if (existing) {
            if (existing.zone.afterLineNumber !== clampedLine) {
              existing.zone.afterLineNumber = clampedLine;
              accessor.layoutZone(existing.zoneId);
            }
            continue;
          }

          const spacer = document.createElement("div");
          spacer.style.pointerEvents = "none";
          const initialHeight = zoneHeightsRef.current.get(line) ?? 136;

          const zone: MonacoViewZone = {
            afterLineNumber: clampedLine,
            heightInPx: initialHeight,
            domNode: spacer,
            onDomNodeTop: (top: number) => {
              zoneTopsRef.current.set(line, top);
              const el = zoneElementsRef.current.get(line);
              if (el) {
                el.style.transform = `translate3d(0, ${top}px, 0)`;
                el.style.visibility = "visible";
              }
            },
          };

          const zoneId = accessor.addZone(zone);
          zoneMetaRef.current.set(line, { zoneId, zone, height: initialHeight });
        }
      });
    } catch {
      // Guard against unmount race
    }
  }, [editorReady, modelVersion, activeZoneLines, filePath, value]);

  // Apply Monaco Agent & External Highlight Decorations
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editorReady || !editor || !monaco || editorDisposedRef.current) return;

    const model = editor.getModel();
    if (!model) return;
    const lineCount = Math.max(1, model.getLineCount());

    const decorations: Parameters<MonacoCodeEditor["deltaDecorations"]>[1] = [];

    for (const h of combinedFileHighlights) {
      const start = Math.max(1, Math.min(h.start_line, lineCount));
      const end = Math.max(start, Math.min(h.end_line, lineCount));
      const sevLabel = SEVERITY_LABEL[h.severity] ?? "Info";

      decorations.push({
        range: new monaco.Range(start, 1, end, 1),
        options: {
          isWholeLine: true,
          className: `editor-agent-highlight-${h.severity}`,
          linesDecorationsClassName: `editor-agent-highlight-margin-${h.severity}`,
          hoverMessage: {
            value: `**${sevLabel}:** ${h.label}`,
          },
        },
      });

      if (h.label) {
        const startLineMaxCol = model.getLineMaxColumn(start);
        decorations.push({
          range: new monaco.Range(start, startLineMaxCol, start, startLineMaxCol),
          options: {
            after: {
              content: `  // ${h.label}`,
              inlineClassName: `editor-agent-highlight-label-${h.severity}`,
            },
          },
        });
      }
    }

    try {
      highlightDecorationIdsRef.current = editor.deltaDecorations(
        highlightDecorationIdsRef.current,
        decorations
      );
    } catch {
      // ignore if editor disposed
    }
  }, [editorReady, modelVersion, combinedFileHighlights, filePath, value]);

  // Apply Monaco Gutter Comment & Hover "+" Decorations
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editorReady || !editor || !monaco || editorDisposedRef.current) return;

    const model = editor.getModel();
    if (!model) return;
    const lineCount = Math.max(1, model.getLineCount());

    const decorations: Parameters<MonacoCodeEditor["deltaDecorations"]>[1] = [];

    for (const [line, items] of threadsByLine.entries()) {
      const clamped = Math.max(1, Math.min(line, lineCount));
      const openCount = items.filter((c) => !c.resolved).length;
      const allResolved = openCount === 0;
      decorations.push({
        range: new monaco.Range(clamped, 1, clamped, 1),
        options: {
          glyphMarginClassName: allResolved
            ? "editor-comment-glyph-resolved"
            : "editor-comment-glyph",
          glyphMarginHoverMessage: {
            value: `${items.length} comment${items.length === 1 ? "" : "s"} (${openCount} open) — click to toggle`,
          },
        },
      });
    }

    if (hoveredLine !== null && hoveredLine >= 1 && hoveredLine <= lineCount) {
      if (!threadsByLine.has(hoveredLine)) {
        decorations.push({
          range: new monaco.Range(hoveredLine, 1, hoveredLine, 1),
          options: {
            glyphMarginClassName: "editor-add-comment-glyph",
            glyphMarginHoverMessage: {
              value: `Add inline comment on line ${hoveredLine}`,
            },
          },
        });
      }
    }

    try {
      glyphDecorationIdsRef.current = editor.deltaDecorations(
        glyphDecorationIdsRef.current,
        decorations
      );
    } catch {
      // ignore if disposed
    }
  }, [editorReady, modelVersion, threadsByLine, hoveredLine, filePath, value]);

  // Monaco mount handler
  const handleEditorMount: OnMount = (editor, monaco) => {
    // Monaco measures letters once. Measure again when the bundled font is ready,
    // or the cursor drifts away from the text.
    void document.fonts.load(`13px ${EDITOR_FONT}`).then(() => monaco.editor.remeasureFonts());

    // Clean up any previous disposables
    for (const d of disposablesRef.current) {
      try {
        d.dispose();
      } catch {
        // ignore
      }
    }
    disposablesRef.current = [];
    highlightDecorationIdsRef.current = [];
    glyphDecorationIdsRef.current = [];
    zoneMetaRef.current.clear();
    zoneTopsRef.current.clear();

    editorRef.current = editor;
    monacoRef.current = monaco;
    editorDisposedRef.current = false;

    const layoutInfo = editor.getLayoutInfo();
    setContentLeft(layoutInfo.contentLeft);

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      onSaveRef.current?.();
    });

    disposablesRef.current.push(
      editor.onDidLayoutChange((info) => {
        setContentLeft(info.contentLeft);
      }),
      editor.onDidChangeModel(() => {
        highlightDecorationIdsRef.current = [];
        glyphDecorationIdsRef.current = [];
        setModelVersion((v) => v + 1);
        scheduleTelemetry();
      }),
      editor.onDidChangeCursorPosition((e) => {
        setCursorLine(e.position.lineNumber);
        scheduleTelemetry();
      }),
      editor.onDidChangeCursorSelection((e) => {
        const sel = e.selection;
        setSelectionRange({
          startLine: sel.startLineNumber,
          endLine: sel.endLineNumber,
        });
        const model = editor.getModel();
        const selectedText = model && !sel.isEmpty() ? model.getValueInRange(sel) : "";
        onLineSelectRef.current?.(sel.startLineNumber, sel.endLineNumber, selectedText);
        scheduleTelemetry();
      }),
      editor.onDidScrollChange(() => {
        scheduleTelemetry();
      }),
      editor.onMouseMove((e) => {
        const lineNum = e.target.position?.lineNumber ?? null;
        setHoveredLine((prev) => (prev === lineNum ? prev : lineNum));
      }),
      editor.onMouseLeave(() => {
        setHoveredLine(null);
      }),
      editor.onMouseDown((e) => {
        const targetType = e.target.type;
        if (
          targetType === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN ||
          targetType === monaco.editor.MouseTargetType.GUTTER_LINE_DECORATIONS
        ) {
          const lineNum = e.target.position?.lineNumber;
          if (lineNum) {
            handleGutterClickRef.current(lineNum);
          }
        }
      }),
      editor.onDidDispose(() => {
        editorDisposedRef.current = true;
        zoneMetaRef.current.clear();
        zoneTopsRef.current.clear();
      })
    );

    setEditorReady(true);
    scheduleTelemetry();
  };

  // Comment CRUD handlers
  const handleCreateComment = async (askAgent: boolean) => {
    if (!composer || !composer.body.trim() || submittingComment) return;
    setSubmittingComment(true);
    setCommentError(null);
    try {
      const codeSnippet = extractCodeSnippet(composer.startLine, composer.endLine);
      const res = await api.createComment({
        context_type: contextType,
        context_id: contextId,
        file_path: filePath,
        start_line: composer.startLine,
        end_line: composer.endLine,
        body: composer.body.trim(),
        category: composer.category,
        author: "user",
        ask_agent: askAgent,
        provider,
        code_snippet: codeSnippet || undefined,
      });

      const incoming: EditorComment[] = [res.comment];
      if (res.agent_reply) {
        incoming.push(res.agent_reply);
      }
      setComments((prev) => upsertComments(prev, incoming));
      setShowInlineComments(true);
      setCollapsedLines((prev) => ({ ...prev, [res.comment.end_line]: false }));
      setComposer(null);
    } catch (err) {
      setCommentError(err instanceof Error ? err.message : "Failed to save comment");
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleAskAgentOnComment = async (comment: EditorComment) => {
    if (busyCommentIds[comment.id]) return;
    setBusyCommentIds((prev) => ({ ...prev, [comment.id]: true }));
    setCommentError(null);
    try {
      const codeSnippet = extractCodeSnippet(comment.start_line, comment.end_line);
      const res = await api.createComment({
        context_type: contextType,
        context_id: contextId,
        file_path: comment.file_path,
        start_line: comment.start_line,
        end_line: comment.end_line,
        body: `Can you review and answer my note above: "${comment.body.slice(0, 140)}"`,
        category: comment.category,
        author: "user",
        ask_agent: true,
        provider,
        code_snippet: codeSnippet || undefined,
      });
      const incoming: EditorComment[] = [res.comment];
      if (res.agent_reply) {
        incoming.push(res.agent_reply);
      }
      setComments((prev) => upsertComments(prev, incoming));
      setShowInlineComments(true);
      setCollapsedLines((prev) => ({ ...prev, [comment.end_line]: false }));
    } catch (err) {
      setCommentError(err instanceof Error ? err.message : "Agent request failed");
    } finally {
      setBusyCommentIds((prev) => {
        const next = { ...prev };
        delete next[comment.id];
        return next;
      });
    }
  };

  const handleToggleResolve = async (comment: EditorComment) => {
    if (busyCommentIds[comment.id]) return;
    setBusyCommentIds((prev) => ({ ...prev, [comment.id]: true }));
    try {
      const updated = await api.updateComment(comment.id, { resolved: !comment.resolved });
      setComments((prev) => upsertComments(prev, [updated]));
    } catch {
      // ignore
    } finally {
      setBusyCommentIds((prev) => {
        const next = { ...prev };
        delete next[comment.id];
        return next;
      });
    }
  };

  const handleDeleteComment = async (comment: EditorComment) => {
    if (busyCommentIds[comment.id]) return;
    setBusyCommentIds((prev) => ({ ...prev, [comment.id]: true }));
    try {
      await api.deleteComment(comment.id);
      setComments((prev) => prev.filter((c) => c.id !== comment.id));
    } catch {
      // ignore
    } finally {
      setBusyCommentIds((prev) => {
        const next = { ...prev };
        delete next[comment.id];
        return next;
      });
    }
  };

  const wsBadgeMeta: Record<WsStatus, { dot: string; text: string }> = {
    connected: { dot: "bg-go", text: "Live sync" },
    connecting: { dot: "bg-check animate-pulse", text: "Connecting…" },
    reconnecting: { dot: "bg-check animate-pulse", text: "Reconnecting…" },
    offline: { dot: "bg-ink-faint", text: "Offline" },
  };

  const composerTargetLabel = formatLineRange(
    selectionRange.startLine || cursorLine,
    selectionRange.endLine || cursorLine
  );

  return (
    <div className="flex flex-col w-full h-full min-h-0 bg-[#211410]" style={{ height }}>
      {/* Subtle Live Sync, Highlights & Comment Action Strip */}
      {!quiet && (
      <div className="shrink-0 px-3.5 py-2 border-b border-hairline bg-sidebar flex items-center justify-between gap-2 flex-wrap text-1xs">
        <div className="flex items-center gap-2.5 min-w-0">
          {/* WS Telemetry Status */}
          <span
            className="inline-flex items-center gap-1.5 text-ink-muted shrink-0"
            title={`Editor WebSocket telemetry (${contextType}:${contextId})`}
          >
            {wsStatus === "offline" ? (
              <WifiOff className="h-3 w-3 text-ink-faint" />
            ) : (
              <Wifi
                className={`h-3 w-3 ${
                  wsStatus === "connected"
                    ? "text-go-ink"
                    : "text-check-ink"
                }`}
              />
            )}
            <span className={`h-1.5 w-1.5 rounded-full ${wsBadgeMeta[wsStatus].dot}`} />
            <span className="text-2xs font-medium text-ink-muted">
              {wsBadgeMeta[wsStatus].text}
            </span>
          </span>

          <span className="text-ink-faint">•</span>

          {/* Cursor / Selection indicator */}
          <span className="font-mono text-2xs text-ink-muted shrink-0">
            {composerTargetLabel}
          </span>

          {/* Active highlights badge & clear button */}
          {combinedFileHighlights.length > 0 && (
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-pick-soft border border-accent/30 text-accent">
              <Sparkles className="h-3 w-3" />
              <span className="text-2xs font-medium">
                {combinedFileHighlights.length} highlight
                {combinedFileHighlights.length === 1 ? "" : "s"}
              </span>
              {agentHighlights.length > 0 && (
                <button
                  type="button"
                  onClick={() => setAgentHighlights([])}
                  className="ml-0.5 text-2xs text-accent hover:underline"
                  title="Clear live agent highlights"
                >
                  Clear
                </button>
              )}
            </div>
          )}

          {readOnly && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-check-soft border border-ink/25 text-2xs font-medium text-check-ink shrink-0">
              <Lock className="h-2.5 w-2.5" />
              Read-only
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Toggle inline threads visibility */}
          {fileComments.length > 0 && (
            <button
              type="button"
              onClick={() => setShowInlineComments((v) => !v)}
              className="btn-second inline-flex items-center gap-1 px-2 py-1 text-2xs font-medium"
              title={showInlineComments ? "Hide inline comment cards" : "Show inline comment cards"}
            >
              {showInlineComments ? (
                <Eye className="h-3 w-3 text-accent" />
              ) : (
                <EyeOff className="h-3 w-3 text-ink-faint" />
              )}
              <span>Inline</span>
            </button>
          )}

          {/* Comment thread drawer button */}
          <button
            type="button"
            onClick={() => setShowCommentsDrawer((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-2xs font-medium border transition-colors ${
              showCommentsDrawer
                ? "bg-pick-soft text-accent border-accent/35"
                : "bg-card hover:bg-elevated text-ink-muted hover:text-ink border-hairline"
            }`}
            title="Toggle comment threads list"
          >
            <MessageSquare className="h-3 w-3 text-accent" />
            <span>
              {loadingComments
                ? "…"
                : `${openFileCommentCount}/${fileComments.length}`}
            </span>
          </button>

          {/* + Add comment on active line/selection */}
          <button
            type="button"
            onClick={() =>
              openComposer(
                selectionRange.startLine || cursorLine,
                selectionRange.endLine || cursorLine
              )
            }
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-2xs font-medium bg-pick-soft hover:bg-pick text-accent border border-accent/35 transition-colors"
            title="Add inline PR-style comment at cursor or selection"
          >
            <MessageSquarePlus className="h-3 w-3" />
            <span>+ Comment {composerTargetLabel}</span>
          </button>
        </div>
      </div>
      )}

      {/* Main Editor Viewport + ViewZone-Synced Inline Comment Overlay */}
      <div className="flex-1 min-h-0 relative overflow-hidden">
        {quiet && (
          <div className="always-dark absolute top-1.5 right-4 z-30 flex items-center gap-1 text-ink">
            {(wsStatus === "offline" || wsStatus === "reconnecting") && (
              <span
                title="Your tutor can’t point at lines in your code until this is back. Your code is still saved."
                className="px-2 text-[14px] text-ink-muted"
              >
                {wsBadgeMeta[wsStatus].text}
              </span>
            )}
            {agentHighlights.length > 0 && (
              <button type="button" onClick={() => setAgentHighlights([])} className="btn-tool min-h-[36px] bg-canvas">
                Clear highlights
              </button>
            )}
            {fileComments.length > 0 && (
              <button
                type="button"
                aria-pressed={showCommentsDrawer}
                onClick={() => setShowCommentsDrawer((v) => !v)}
                title="All comments on this file"
                className="btn-tool min-h-[36px] bg-canvas"
              >
                <MessageSquare className="h-[17px] w-[17px]" />
                {fileComments.length}
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                openComposer(selectionRange.startLine || cursorLine, selectionRange.endLine || cursorLine)
              }
              title={`Comment on ${composerTargetLabel}`}
              aria-label={`Comment on ${composerTargetLabel}`}
              className="btn-icon grid place-items-center h-9 w-9 bg-canvas"
            >
              <MessageSquarePlus className="h-[19px] w-[19px]" />
            </button>
          </div>
        )}
        <Editor
          path={`${contextId}/${filePath}`}
          height="100%"
          theme="studio"
          beforeMount={defineEditorTheme}
          language={language}
          value={value}
          onMount={handleEditorMount}
          onChange={(nextVal) => {
            if (readOnly) return;
            // Switching to a read-only file makes the library fire a change event for the
            // NEW file while this handler still belongs to the OLD one. Without this check
            // the locked file's text would replace the learner's code in the old file.
            const openPath = editorRef.current?.getModel()?.uri.path;
            if (openPath && decodeURIComponent(openPath) !== `/${contextId}/${filePath}`) return;
            onChange?.(nextVal ?? "");
          }}
          loading={
            <div className="always-dark h-full flex items-center justify-center gap-2 text-xs text-ink-muted bg-[#211410]">
              <Loader2 className="h-4 w-4 animate-spin text-accent" />
              Loading Monaco Editor…
            </div>
          }
          options={{
            readOnly,
            glyphMargin: true,
            minimap: { enabled: false },
            fontSize,
            lineHeight: Math.round(fontSize * 1.55),
            fontFamily: EDITOR_FONT,
            scrollBeyondLastLine: false,
            automaticLayout: true,
            tabSize: 4,
            padding: { top: 12, bottom: 12 },
            renderLineHighlight: "all",
            folding: true,
            lineNumbersMinChars: 3,
          }}
        />

        {/* ViewZone-backed interactive React overlay layer (kept dark-harmonized inside vs-dark Monaco) */}
        {activeZoneLines.length > 0 && (
          <div className="absolute inset-0 pointer-events-none overflow-hidden z-20">
            {activeZoneLines.map((line) => {
              const threadComments = showInlineComments ? threadsByLine.get(line) ?? [] : [];
              const hasComposerHere = composer !== null && composer.endLine === line;
              const allResolved =
                threadComments.length > 0 && threadComments.every((c) => c.resolved);

              return (
                <InlineZoneOverlayItem
                  key={`${filePath}:${line}`}
                  line={line}
                  contentLeft={contentLeft}
                  initialTop={zoneTopsRef.current.get(line)}
                  registerElement={registerZoneElement}
                  onMeasureHeight={handleMeasureZoneHeight}
                >
                  <div className="always-dark space-y-2 max-w-[680px]">
                    {/* Existing Comment Thread Card */}
                    {threadComments.length > 0 && !collapsedLines[line] && (
                      <div
                        className={`editor-inline-comment-card overflow-hidden ${
                          allResolved ? "editor-inline-comment-card-resolved opacity-85" : ""
                        }`}
                      >
                        <div className="px-3 py-1.5 border-b border-ink/[0.08] bg-ink/[0.03] flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-1xs">
                            <MessageSquare className="h-3 w-3 text-accent" />
                            <span className="font-mono text-ink">
                              {formatLineRange(
                                Math.min(...threadComments.map((c) => c.start_line)),
                                line
                              )}
                            </span>
                            <span className="text-2xs text-ink-muted">
                              {threadComments.length} comment
                              {threadComments.length === 1 ? "" : "s"}
                            </span>
                            {allResolved && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full text-2xs bg-go-soft text-go-ink border border-ink/25">
                                <CheckCircle2 className="h-2.5 w-2.5" />
                                Resolved
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1">
                            {!hasComposerHere && (
                              <button
                                type="button"
                                onClick={() =>
                                  openComposer(
                                    Math.min(...threadComments.map((c) => c.start_line)),
                                    line
                                  )
                                }
                                className="px-1.5 py-0.5 rounded text-2xs font-medium text-accent hover:bg-pick transition-colors"
                              >
                                + Reply
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setCollapsedLines((prev) => ({ ...prev, [line]: true }))
                              }
                              title="Collapse thread"
                              className="p-0.5 rounded text-ink-muted hover:text-ink hover:bg-ink/[0.06]"
                            >
                              <ChevronUp className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="divide-y divide-white/[0.06] max-h-60 overflow-y-auto">
                          {threadComments.map((comment) => {
                            const isAgent = comment.author === "agent";
                            const catMeta =
                              CATEGORY_META[comment.category] ?? CATEGORY_META.question;
                            const isBusy = Boolean(busyCommentIds[comment.id]);

                            return (
                              <div
                                key={comment.id}
                                className={`px-3 py-2 space-y-1.5 ${
                                  comment.resolved ? "opacity-65" : ""
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span
                                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-2xs font-semibold ${
                                        isAgent
                                          ? "bg-learn-soft text-learn-ink border border-ink/25"
                                          : "bg-pick text-ink border border-accent/40"
                                      }`}
                                    >
                                      {isAgent ? (
                                        <Bot className="h-2.5 w-2.5" />
                                      ) : (
                                        <User className="h-2.5 w-2.5" />
                                      )}
                                      {isAgent ? "AI Tutor" : "You"}
                                    </span>

                                    <span
                                      className={`px-1.5 py-0.5 rounded text-2xs font-medium border ${catMeta.pillClass}`}
                                    >
                                      {catMeta.label}
                                    </span>

                                    <span className="text-2xs text-ink-muted">
                                      {formatRelativeTime(comment.created_at)}
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-1">
                                    {allowAskAgent && !isAgent && (
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => void handleAskAgentOnComment(comment)}
                                        title="Ask AI Tutor about this comment"
                                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-2xs font-medium text-learn-ink hover:bg-learn-soft disabled:opacity-45 transition-colors"
                                      >
                                        {isBusy ? (
                                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                        ) : (
                                          <Sparkles className="h-2.5 w-2.5" />
                                        )}
                                        Ask Agent
                                      </button>
                                    )}

                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => void handleToggleResolve(comment)}
                                      title={comment.resolved ? "Reopen comment" : "Resolve comment"}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-2xs font-medium text-ink-muted hover:bg-ink/[0.08] disabled:opacity-45 transition-colors"
                                    >
                                      {comment.resolved ? (
                                        <>
                                          <RotateCcw className="h-2.5 w-2.5 text-check-ink" />
                                          Reopen
                                        </>
                                      ) : (
                                        <>
                                          <Check className="h-2.5 w-2.5 text-go-ink" />
                                          Resolve
                                        </>
                                      )}
                                    </button>

                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => void handleDeleteComment(comment)}
                                      title="Delete comment"
                                      className="p-1 rounded text-ink-muted hover:text-alert-ink hover:bg-alert-soft disabled:opacity-45 transition-colors"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  </div>
                                </div>

                                <p className="text-xs text-ink leading-relaxed whitespace-pre-wrap break-words">
                                  {comment.body}
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Inline Comment Composer Card */}
                    {hasComposerHere && composer && (
                      <div className="editor-inline-composer-card p-3 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-1xs">
                            <MessageSquarePlus className="h-3.5 w-3.5 text-accent" />
                            <span className="font-semibold text-ink">
                              New Comment on{" "}
                              <span className="font-mono text-accent">
                                {formatLineRange(composer.startLine, composer.endLine)}
                              </span>
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setComposer(null);
                              setCommentError(null);
                            }}
                            className="p-0.5 rounded text-ink-muted hover:text-ink hover:bg-ink/[0.08]"
                            title="Close composer (Esc)"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        {/* Category selector */}
                        <div className="flex items-center gap-1 flex-wrap">
                          {COMPOSER_CATEGORIES.map((cat) => {
                            const meta = CATEGORY_META[cat];
                            const selected = composer.category === cat;
                            return (
                              <button
                                key={cat}
                                type="button"
                                onClick={() =>
                                  setComposer((prev) => (prev ? { ...prev, category: cat } : prev))
                                }
                                className={`px-2 py-0.5 rounded text-2xs font-medium border transition-colors ${
                                  selected
                                    ? meta.pillClass
                                    : "bg-canvas border-ink/[0.1] text-ink-muted hover:text-ink"
                                }`}
                              >
                                {meta.label}
                              </button>
                            );
                          })}
                        </div>

                        {/* Comment textarea */}
                        <textarea
                          autoFocus
                          rows={2}
                          value={composer.body}
                          onChange={(e) =>
                            setComposer((prev) =>
                              prev ? { ...prev, body: e.target.value } : prev
                            )
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.preventDefault();
                              setComposer(null);
                              setCommentError(null);
                            } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                              e.preventDefault();
                              void handleCreateComment(false);
                            }
                          }}
                          placeholder="Leave a PR review note, spot a bug, or ask a question about these lines… (Cmd/Ctrl+Enter to post)"
                          className="w-full rounded-lg bg-canvas border border-ink/[0.12] focus:border-accent px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-faint focus:outline-none resize-y min-h-[54px]"
                        />

                        {commentError && (
                          <p className="text-1xs text-alert-ink">{commentError}</p>
                        )}

                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={submittingComment}
                            onClick={() => {
                              setComposer(null);
                              setCommentError(null);
                            }}
                            className="px-2.5 py-1 rounded-md text-1xs font-medium text-ink-muted hover:text-ink hover:bg-ink/[0.06] transition-colors"
                          >
                            Cancel
                          </button>

                          <button
                            type="button"
                            disabled={submittingComment || !composer.body.trim()}
                            onClick={() => void handleCreateComment(false)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-1xs font-medium bg-elevated hover:bg-hairline text-ink border border-ink/[0.12] disabled:opacity-45 transition-colors"
                          >
                            {submittingComment && <Loader2 className="h-3 w-3 animate-spin" />}
                            Post Comment
                          </button>

                          {allowAskAgent && (
                            <button
                              type="button"
                              disabled={submittingComment || !composer.body.trim()}
                              onClick={() => void handleCreateComment(true)}
                              className="btn-main inline-flex items-center gap-1.5 px-2.5 py-1 text-1xs font-semibold disabled:opacity-45"
                            >
                              {submittingComment ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Sparkles className="h-3 w-3" />
                              )}
                              Ask Agent
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </InlineZoneOverlayItem>
              );
            })}
          </div>
        )}
      </div>

      {/* Collapsible Comment Threads Summary Drawer */}
      {showCommentsDrawer && (
        <div className="shrink-0 max-h-48 border-t border-hairline bg-sidebar flex flex-col">
          <div className="px-3.5 py-2 border-b border-hairline flex items-center justify-between text-1xs">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-3.5 w-3.5 text-accent" />
              <span className="font-semibold text-ink">
                Inline Comment Threads ({fileComments.length})
              </span>
              <span className="text-2xs text-ink-faint">
                {openFileCommentCount} open
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowCommentsDrawer(false)}
              className="p-0.5 rounded text-ink-muted hover:text-ink"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-hairline bg-card/60">
            {fileComments.length === 0 ? (
              <div className="px-3 py-4 text-center text-1xs text-ink-faint">
                No comments on <span className="font-mono text-ink-muted">{filePath}</span> yet.
                Click the gutter margin or{" "}
                <button
                  type="button"
                  onClick={() =>
                    openComposer(
                      selectionRange.startLine || cursorLine,
                      selectionRange.endLine || cursorLine
                    )
                  }
                  className="text-accent hover:underline font-medium"
                >
                  + Comment {composerTargetLabel}
                </button>{" "}
                to start a thread.
              </div>
            ) : (
              fileComments.map((c) => {
                const catMeta = CATEGORY_META[c.category] ?? CATEGORY_META.question;
                return (
                  <div
                    key={c.id}
                    className="px-3.5 py-2 flex items-start justify-between gap-3 hover:bg-elevated/60 cursor-pointer transition-colors"
                    onClick={() => {
                      setShowInlineComments(true);
                      setCollapsedLines((prev) => ({ ...prev, [c.end_line]: false }));
                      revealLineSafe(c.start_line);
                    }}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-2xs font-semibold text-accent">
                          {formatLineRange(c.start_line, c.end_line)}
                        </span>
                        <span className="text-2xs font-semibold text-ink">
                          {c.author === "agent" ? "AI Tutor" : "You"}
                        </span>
                        <span
                          className={`px-1.5 py-0 rounded text-2xs font-medium border ${catMeta.pillClass}`}
                        >
                          {catMeta.label}
                        </span>
                        {c.resolved && (
                          <span className="text-2xs text-go-ink font-medium">
                            Resolved
                          </span>
                        )}
                      </div>
                      <p className="text-1xs text-ink-muted truncate">{c.body}</p>
                    </div>

                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => void handleToggleResolve(c)}
                        className="px-2 py-0.5 rounded text-2xs text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
                      >
                        {c.resolved ? "Reopen" : "Resolve"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteComment(c)}
                        className="p-1 rounded text-ink-faint hover:text-alert-ink transition-colors"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
