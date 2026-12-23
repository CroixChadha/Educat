import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Check,
  Code2,
  FolderKanban,
  GitBranch,
  GraduationCap,
  MousePointerClick,
  PenLine,
  Plus,
  ShieldCheck,
  Sparkles,
  Target,
  X,
} from "lucide-react";
import { useAppStore } from "../stores/useAppStore";
import { useThemeStore } from "../stores/useThemeStore";
import type { NavView } from "../types/api";

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

type PreferredSide = "right" | "left" | "bottom" | "top";

interface TourStage {
  id: string;
  shortLabel: string;
  title: string;
  blurb: string;
  tip: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Primary element selector, with fallbacks if an inner panel isn't mounted yet */
  selectors: string[];
  /** Automatically switch the live workspace view when entering this stage */
  view?: NavView;
  /** True for stages that guide inside NewTopicModal */
  requiresModal?: boolean;
  /** True when the spotlighted element is a text input (places cursor unobtrusively at right edge) */
  isInputTarget?: boolean;
  /** Subtle live hint badge shown when the stage automatically reacts to user clicks */
  reactiveHint?: string;
  preferredSide?: PreferredSide;
}

export const TOUR_STAGES: TourStage[] = [
  {
    id: "start",
    shortLabel: "Start",
    title: "Create Your First Topic",
    blurb:
      "Click **+ New Topic** to create your first learning track—the tutorial will step inside with you.",
    tip: "Click the highlighted button directly, or press Next to open the modal now.",
    icon: Plus,
    selectors: ['[data-tour="new-topic-btn"]'],
    view: "roadmap",
    preferredSide: "right",
    reactiveHint: "Auto-advances when you click + New Topic",
  },
  {
    id: "modal-title",
    shortLabel: "Title",
    title: "Title & Quick Presets",
    blurb:
      "Name your subject here—or click **Python Fundamentals (Beginner)** above to auto-fill a starter track.",
    tip: "Picking any Quick Preset fills both Title & Goal and jumps straight to Create.",
    icon: PenLine,
    selectors: [
      '[data-tour="modal-topic-title"]',
      '[data-tour="new-topic-modal"]',
    ],
    requiresModal: true,
    isInputTarget: true,
    preferredSide: "right",
    reactiveHint: "Click a Quick Preset to skip ahead to Create",
  },
  {
    id: "modal-goal",
    shortLabel: "Goal",
    title: "Define Your Learning Goal",
    blurb:
      "Describe what you want to build or understand. The AI tailors your roadmap modules around this goal.",
    tip: "Concrete outcomes like 'build an async crawler' generate sharper labs and checkpoints.",
    icon: Target,
    selectors: [
      '[data-tour="modal-topic-goal"]',
      '[data-tour="new-topic-modal"]',
    ],
    requiresModal: true,
    isInputTarget: true,
    preferredSide: "right",
  },
  {
    id: "modal-create",
    shortLabel: "Create",
    title: "Provider & Generate Roadmap",
    blurb:
      "Keep **Mock** for instant offline testing (or pick a local CLI) and click **Create Topic** to generate your roadmap.",
    tip: "You can switch providers anytime later—context hands off automatically.",
    icon: Sparkles,
    selectors: [
      '[data-tour="modal-topic-submit"]',
      '[data-tour="modal-topic-provider"]',
      '[data-tour="new-topic-modal"]',
    ],
    requiresModal: true,
    preferredSide: "right",
    reactiveHint: "Auto-advances once your topic is created",
  },
  {
    id: "topics",
    shortLabel: "Topics",
    title: "Your Topics & Projects Hub",
    blurb:
      "Every subject you create lives here in **Topics**. Switch roadmaps anytime from here or the top-bar dropdown, or delete a topic cleanly.",
    tip: "Click **Open Roadmap** on any topic card (or Roadmap in the sidebar) to continue.",
    icon: FolderKanban,
    selectors: [
      '[data-tour="nav-topics"]',
      '[data-tour="topic-switcher"]',
      '[data-tour="topics-hub"]',
    ],
    view: "topics",
    preferredSide: "right",
    reactiveHint: "Auto-advances when you open a Roadmap",
  },
  {
    id: "roadmap",
    shortLabel: "Roadmap",
    title: "Focused Visual Roadmap",
    blurb:
      "Your roadmap focuses right on Foundations #1. Click a stage button below to glide between phases, or **click any concept card** to inspect and advance its mastery.",
    tip: "Drag to pan, scroll to zoom, or use the bottom-right MiniMap for full-graph orientation.",
    icon: GitBranch,
    selectors: [
      '[data-tour="roadmap-navigator"]',
      '[data-tour="roadmap-canvas"]',
      '[data-tour="nav-roadmap"]',
    ],
    view: "roadmap",
    preferredSide: "top",
    reactiveHint: "Click any concept card to inspect mastery controls",
  },
  {
    id: "study-voice",
    shortLabel: "Study & Voice",
    title: "Study Studio, Voice & Labs",
    blurb:
      "Chat in Explain, Socratic, Feynman, or Lab Coach mode—or toggle **Voice Mode** (`Alt + Space`) to talk hands-free while coding in locked Monaco labs on the right.",
    tip: "Hover any code line gutter (`+`) to ask the AI about that exact line, and use L1–L4 hints when stuck.",
    icon: Code2,
    selectors: [
      '[data-tour="study-tutor-pane"]',
      '[data-tour="voice-mode-btn"]',
      '[data-tour="nav-study"]',
    ],
    view: "study",
    preferredSide: "right",
  },
  {
    id: "review-arena",
    shortLabel: "Review Arena",
    title: "Code Review Arena",
    blurb:
      "Generate realistic buggy snippets across 6 languages in Guided Quiz or Freeform PR mode to train your bug-spotting ELO and 5-axis Skill Radar.",
    tip: "Every missed bug turns into a 1-click Roadmap recommendation.",
    icon: ShieldCheck,
    selectors: ['[data-tour="review-generator"]', '[data-tour="nav-review"]'],
    view: "review",
    preferredSide: "bottom",
  },
  {
    id: "retain-replay",
    shortLabel: "Retain & Replay",
    title: "Retain, Customize & Replay",
    blurb:
      "Track searchable notes in Notes & Ledger, schedule macOS Menu Bar study nudges here, customize themes in Appearance, and reopen this guide anytime via **Tutorial**.",
    tip: "Press `Cmd + R` or click **Send Test Notification** in Reminders to test native alerts.",
    icon: Bell,
    selectors: ['[data-tour="tutorial-toggle-btn"]'],
    view: "reminders",
    preferredSide: "bottom",
  },
];

const CARD_WIDTH = 320;
const DEFAULT_CARD_HEIGHT = 278;
const VIEWPORT_MARGIN = 16;
const SPOTLIGHT_PAD = 8;
const CARD_GAP = 16;

function findVisibleTarget(selectors: string[]): HTMLElement | null {
  for (const selector of selectors) {
    const el = document.querySelector<HTMLElement>(selector);
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width > 8 && rect.height > 8) {
      return el;
    }
  }
  return null;
}

function clampSpotlight(raw: DOMRect): SpotlightRect {
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  const maxW = vw - 24;
  const maxH = vh - 24;

  const left = Math.max(8, raw.left - SPOTLIGHT_PAD);
  const top = Math.max(8, raw.top - SPOTLIGHT_PAD);
  const width = Math.min(maxW, Math.max(36, raw.width + SPOTLIGHT_PAD * 2));
  const height = Math.min(maxH, Math.max(32, raw.height + SPOTLIGHT_PAD * 2));

  return { top, left, width, height };
}

function measureRect(el: HTMLElement | null): SpotlightRect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width <= 8 || r.height <= 8) return null;
  return {
    top: r.top,
    left: r.left,
    width: r.width,
    height: r.height,
  };
}

function rectsEqual(
  a: SpotlightRect | null,
  b: SpotlightRect | null
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.top - b.top) < 1 &&
    Math.abs(a.left - b.left) < 1 &&
    Math.abs(a.width - b.width) < 1 &&
    Math.abs(a.height - b.height) < 1
  );
}

function overlapArea(a: SpotlightRect, b: SpotlightRect): number {
  const xOverlap = Math.max(
    0,
    Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)
  );
  const yOverlap = Math.max(
    0,
    Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top)
  );
  return xOverlap * yOverlap;
}

function clampToViewport(
  left: number,
  top: number,
  cardHeight: number,
  vw: number,
  vh: number
): { left: number; top: number } {
  return {
    left: Math.min(
      Math.max(VIEWPORT_MARGIN, left),
      Math.max(VIEWPORT_MARGIN, vw - CARD_WIDTH - VIEWPORT_MARGIN)
    ),
    top: Math.min(
      Math.max(VIEWPORT_MARGIN, top),
      Math.max(VIEWPORT_MARGIN, vh - cardHeight - VIEWPORT_MARGIN)
    ),
  };
}

function computeCardPosition(
  spotlightRect: SpotlightRect | null,
  obstacleRect: SpotlightRect | null,
  preferredSide: PreferredSide,
  cardHeight: number,
  vw: number,
  vh: number
): { top: number; left: number } {
  const effectiveHeight = Math.min(
    Math.max(210, cardHeight),
    Math.max(210, vh - VIEWPORT_MARGIN * 2)
  );

  if (!spotlightRect && !obstacleRect) {
    return {
      left: Math.max(VIEWPORT_MARGIN, Math.round((vw - CARD_WIDTH) / 2)),
      top: Math.max(VIEWPORT_MARGIN, Math.round((vh - effectiveHeight) / 2)),
    };
  }

  const fitsViewport = (pos: { left: number; top: number }): boolean =>
    pos.left >= VIEWPORT_MARGIN - 1 &&
    pos.left + CARD_WIDTH <= vw - VIEWPORT_MARGIN + 1 &&
    pos.top >= VIEWPORT_MARGIN - 1 &&
    pos.top + effectiveHeight <= vh - VIEWPORT_MARGIN + 1;

  const toCardRect = (pos: { left: number; top: number }): SpotlightRect => ({
    left: pos.left,
    top: pos.top,
    width: CARD_WIDTH,
    height: effectiveHeight,
  });

  // When an obstacle (such as the open NewTopicModal or Roadmap Inspector Drawer)
  // is present, place the callout completely OUTSIDE that obstacle first!
  if (obstacleRect) {
    const alignY = spotlightRect
      ? spotlightRect.top + spotlightRect.height / 2 - effectiveHeight / 2
      : obstacleRect.top + 16;

    const clampedAlignY = clampToViewport(
      VIEWPORT_MARGIN,
      alignY,
      effectiveHeight,
      vw,
      vh
    ).top;

    const preferredLeftFirst = preferredSide === "left";

    const rawCandidates: Array<{ left: number; top: number }> = [
      ...(preferredLeftFirst
        ? [
            // Left of obstacle (ideal for right-side inspector drawer)
            {
              left: obstacleRect.left - CARD_WIDTH - CARD_GAP,
              top: clampedAlignY,
            },
            // Right of obstacle
            {
              left: obstacleRect.left + obstacleRect.width + CARD_GAP,
              top: clampedAlignY,
            },
          ]
        : [
            // Right of obstacle (ideal for centered NewTopicModal)
            {
              left: obstacleRect.left + obstacleRect.width + CARD_GAP,
              top: clampedAlignY,
            },
            // Left of obstacle
            {
              left: obstacleRect.left - CARD_WIDTH - CARD_GAP,
              top: clampedAlignY,
            },
          ]),
      // Docked corners (bottom-right, top-right, bottom-left, top-left)
      {
        left: vw - CARD_WIDTH - VIEWPORT_MARGIN,
        top: vh - effectiveHeight - VIEWPORT_MARGIN,
      },
      {
        left: vw - CARD_WIDTH - VIEWPORT_MARGIN,
        top: VIEWPORT_MARGIN,
      },
      {
        left: VIEWPORT_MARGIN,
        top: vh - effectiveHeight - VIEWPORT_MARGIN,
      },
      {
        left: VIEWPORT_MARGIN,
        top: VIEWPORT_MARGIN,
      },
      // Above / below obstacle if viewport is very narrow & tall
      {
        left: clampToViewport(
          obstacleRect.left + obstacleRect.width / 2 - CARD_WIDTH / 2,
          VIEWPORT_MARGIN,
          effectiveHeight,
          vw,
          vh
        ).left,
        top: obstacleRect.top - effectiveHeight - CARD_GAP,
      },
      {
        left: clampToViewport(
          obstacleRect.left + obstacleRect.width / 2 - CARD_WIDTH / 2,
          VIEWPORT_MARGIN,
          effectiveHeight,
          vw,
          vh
        ).left,
        top: obstacleRect.top + obstacleRect.height + CARD_GAP,
      },
    ];

    // 1. Prefer first candidate that fits inside viewport with ZERO overlap against obstacle & spotlight
    for (const candidate of rawCandidates) {
      if (!fitsViewport(candidate)) continue;
      const cardRect = toCardRect(candidate);
      const hitsObstacle = overlapArea(cardRect, obstacleRect) > 0;
      const hitsSpotlight = spotlightRect
        ? overlapArea(cardRect, spotlightRect) > 0
        : false;
      if (!hitsObstacle && !hitsSpotlight) {
        return {
          left: Math.round(candidate.left),
          top: Math.round(candidate.top),
        };
      }
    }

    // 2. Narrow-viewport fallback: NEVER cover the active spotlighted input/button,
    //    and minimize any overlap with the rest of the modal
    const dockCandidates = [
      {
        left: vw - CARD_WIDTH - VIEWPORT_MARGIN,
        top: vh - effectiveHeight - VIEWPORT_MARGIN,
      },
      {
        left: vw - CARD_WIDTH - VIEWPORT_MARGIN,
        top: VIEWPORT_MARGIN,
      },
      {
        left: VIEWPORT_MARGIN,
        top: vh - effectiveHeight - VIEWPORT_MARGIN,
      },
      {
        left: VIEWPORT_MARGIN,
        top: VIEWPORT_MARGIN,
      },
    ].map((c) => clampToViewport(c.left, c.top, effectiveHeight, vw, vh));

    let bestPos = dockCandidates[0];
    let bestScore = Number.POSITIVE_INFINITY;

    for (const pos of dockCandidates) {
      const cardRect = toCardRect(pos);
      const spotlightPenalty = spotlightRect
        ? overlapArea(cardRect, spotlightRect) * 1000
        : 0;
      const obstaclePenalty = overlapArea(cardRect, obstacleRect);
      const score = spotlightPenalty + obstaclePenalty;
      if (score < bestScore) {
        bestScore = score;
        bestPos = pos;
      }
    }

    return { left: Math.round(bestPos.left), top: Math.round(bestPos.top) };
  }

  // Standard placement around spotlightRect (no obstacle)
  if (!spotlightRect) {
    return {
      left: Math.max(VIEWPORT_MARGIN, Math.round((vw - CARD_WIDTH) / 2)),
      top: Math.max(VIEWPORT_MARGIN, Math.round((vh - effectiveHeight) / 2)),
    };
  }
  const rect = spotlightRect;
  const sideOrder: PreferredSide[] = [
    preferredSide,
    "right",
    "bottom",
    "left",
    "top",
  ];
  const uniqueSides = Array.from(new Set(sideOrder));

  for (const side of uniqueSides) {
    let rawLeft = rect.left;
    let rawTop = rect.top;

    if (side === "right") {
      rawLeft = rect.left + rect.width + CARD_GAP;
      rawTop = rect.top + Math.min(18, rect.height * 0.2);
    } else if (side === "left") {
      rawLeft = rect.left - CARD_WIDTH - CARD_GAP;
      rawTop = rect.top + Math.min(18, rect.height * 0.2);
    } else if (side === "bottom") {
      rawLeft = rect.left + rect.width / 2 - CARD_WIDTH / 2;
      rawTop = rect.top + rect.height + CARD_GAP;
    } else {
      rawLeft = rect.left + rect.width / 2 - CARD_WIDTH / 2;
      rawTop = rect.top - effectiveHeight - CARD_GAP;
    }

    const clamped = clampToViewport(rawLeft, rawTop, effectiveHeight, vw, vh);
    const cardRect = toCardRect(clamped);

    if (fitsViewport(clamped) && overlapArea(cardRect, rect) === 0) {
      return { left: Math.round(clamped.left), top: Math.round(clamped.top) };
    }
  }

  // Fallback for full-bleed targets: pick corner with smallest overlap
  const corners = [
    {
      left: vw - CARD_WIDTH - VIEWPORT_MARGIN,
      top: vh - effectiveHeight - VIEWPORT_MARGIN,
    },
    {
      left: vw - CARD_WIDTH - VIEWPORT_MARGIN,
      top: VIEWPORT_MARGIN + 56,
    },
    {
      left: VIEWPORT_MARGIN,
      top: vh - effectiveHeight - VIEWPORT_MARGIN,
    },
  ].map((c) => clampToViewport(c.left, c.top, effectiveHeight, vw, vh));

  let bestCorner = corners[0];
  let smallestOverlap = Number.POSITIVE_INFINITY;
  for (const corner of corners) {
    const area = overlapArea(toCardRect(corner), rect);
    if (area < smallestOverlap) {
      smallestOverlap = area;
      bestCorner = corner;
    }
  }

  return {
    left: Math.round(bestCorner.left),
    top: Math.round(bestCorner.top),
  };
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  if (target.closest(".monaco-editor")) {
    return true;
  }
  return false;
}

/** Renders simple **bold** and `inline code` tokens for crisp editorial callout copy */
function renderRichText(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-ink">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1 py-0.5 rounded bg-elevated border border-hairline font-mono text-[10px] text-ink"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const OnboardingTutorial: React.FC = () => {
  const {
    tutorialOpen,
    tutorialStageIndex,
    completedTutorialStages,
    activeView,
    newTopicModalOpen,
    topics,
    activeTopic,
    activeConceptId,
    closeTutorial,
    setTutorialStage,
    markTutorialStageComplete,
    setActiveView,
    setNewTopicModalOpen,
  } = useAppStore();

  const { mode } = useThemeStore();

  const safeIndex = Math.max(
    0,
    Math.min(tutorialStageIndex, TOUR_STAGES.length - 1)
  );
  const stage = TOUR_STAGES[safeIndex];
  const StageIcon = stage.icon;
  const isFirst = safeIndex === 0;
  const isLast = safeIndex === TOUR_STAGES.length - 1;

  // Stage 5 (Roadmap) click-reactive sub-state: shifts spotlight to mastery controls
  const [stage5Inspected, setStage5Inspected] = useState(false);

  const [spotlight, setSpotlight] = useState<SpotlightRect | null>(null);
  const [obstacleRect, setObstacleRect] = useState<SpotlightRect | null>(null);
  const [cardHeight, setCardHeight] = useState<number>(DEFAULT_CARD_HEIGHT);
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number }>({
    x: 180,
    y: 120,
  });
  const [rippleKey, setRippleKey] = useState(0);
  const [viewport, setViewport] = useState({
    w: typeof window !== "undefined" ? window.innerWidth : 1280,
    h: typeof window !== "undefined" ? window.innerHeight : 800,
  });

  const cardRef = useRef<HTMLDivElement | null>(null);
  const activePillRef = useRef<HTMLButtonElement | null>(null);
  const rippleTimerRef = useRef<number | null>(null);
  const presetAdvanceTimerRef = useRef<number | null>(null);

  // Refs for accurate state-transition detection without stale closures or false triggers
  const prevTutorialOpenRef = useRef<boolean>(tutorialOpen);
  const prevStageIndexRef = useRef<number>(safeIndex);
  const prevModalOpenRef = useRef<boolean>(newTopicModalOpen);
  const prevTopicCountRef = useRef<number>(topics.length);
  const prevActiveViewRef = useRef<NavView>(activeView);
  const prevConceptIdRef = useRef<string | null>(activeConceptId);
  const suppressCancelCheckRef = useRef<boolean>(false);
  const stage5HadMasteryOnEnterRef = useRef<boolean>(false);

  // Unified stage jumper: keeps NewTopicModal & activeView synchronized cleanly
  const jumpToStage = useCallback(
    (
      targetIndex: number,
      options?: { markExtraCompleted?: number[] }
    ): void => {
      const clamped = Math.max(0, Math.min(targetIndex, TOUR_STAGES.length - 1));
      const targetStage = TOUR_STAGES[clamped];

      if (options?.markExtraCompleted) {
        for (const idx of options.markExtraCompleted) {
          markTutorialStageComplete(idx);
        }
      }

      if (targetStage.requiresModal) {
        if (!newTopicModalOpen) {
          setNewTopicModalOpen(true);
        }
      } else if (newTopicModalOpen) {
        suppressCancelCheckRef.current = true;
        setNewTopicModalOpen(false);
      }

      if (targetStage.view && activeView !== targetStage.view) {
        setActiveView(targetStage.view);
      }

      setTutorialStage(clamped);
    },
    [
      activeView,
      markTutorialStageComplete,
      newTopicModalOpen,
      setActiveView,
      setNewTopicModalOpen,
      setTutorialStage,
    ]
  );

  // Sync modal & view when tutorial opens or stage changes (without fighting user navigation)
  useEffect(() => {
    const justOpened = tutorialOpen && !prevTutorialOpenRef.current;
    const stageChanged = safeIndex !== prevStageIndexRef.current;
    prevTutorialOpenRef.current = tutorialOpen;
    prevStageIndexRef.current = safeIndex;

    if (!tutorialOpen) return;

    if (justOpened) {
      if (stage.requiresModal && !newTopicModalOpen) {
        setNewTopicModalOpen(true);
      } else if (
        !stage.requiresModal &&
        stage.view &&
        activeView !== stage.view
      ) {
        setActiveView(stage.view);
      }
      prevTopicCountRef.current = topics.length;
      prevModalOpenRef.current = stage.requiresModal
        ? true
        : newTopicModalOpen;
      prevActiveViewRef.current = stage.view ?? activeView;
      return;
    }

    if (stageChanged && !stage.requiresModal && stage.view && activeView !== stage.view) {
      setActiveView(stage.view);
    }
  }, [
    tutorialOpen,
    safeIndex,
    stage.requiresModal,
    stage.view,
    activeView,
    newTopicModalOpen,
    topics.length,
    setActiveView,
    setNewTopicModalOpen,
  ]);

  // Reset Stage 5 sub-state whenever entering or leaving Stage 5
  useEffect(() => {
    if (!tutorialOpen || safeIndex !== 5) {
      setStage5Inspected(false);
      stage5HadMasteryOnEnterRef.current = false;
      return;
    }
    setStage5Inspected(false);
    stage5HadMasteryOnEnterRef.current = Boolean(
      findVisibleTarget(['[data-tour="roadmap-mastery-controls"]'])
    );
    prevConceptIdRef.current = activeConceptId;
  }, [tutorialOpen, safeIndex]); // eslint-disable-line react-hooks/exhaustive-deps

  // Click-reactive transitions for Stage 0 (modal open), Stages 1-3 (topic created / modal cancelled)
  useEffect(() => {
    const prevModalOpen = prevModalOpenRef.current;
    const prevTopicCount = prevTopicCountRef.current;

    prevModalOpenRef.current = newTopicModalOpen;
    prevTopicCountRef.current = topics.length;

    if (!tutorialOpen) {
      suppressCancelCheckRef.current = false;
      return;
    }

    // Stage 0 -> Stage 1: user clicked "+ New Topic" directly!
    if (safeIndex === 0 && newTopicModalOpen && !prevModalOpen) {
      markTutorialStageComplete(0);
      setTutorialStage(1);
      return;
    }

    // Stages 1-3 -> Stage 4: user created a new topic and modal closed!
    if (
      safeIndex >= 1 &&
      safeIndex <= 3 &&
      topics.length > prevTopicCount &&
      !newTopicModalOpen
    ) {
      suppressCancelCheckRef.current = false;
      markTutorialStageComplete(1);
      markTutorialStageComplete(2);
      markTutorialStageComplete(3);
      setActiveView("topics");
      setTutorialStage(4);
      return;
    }

    // Graceful Cancel Handling: user closed NewTopicModal during Stages 1-3 without creating a topic
    if (stage.requiresModal && prevModalOpen && !newTopicModalOpen) {
      if (suppressCancelCheckRef.current) {
        suppressCancelCheckRef.current = false;
        return;
      }
      if (topics.length > 0) {
        setActiveView("topics");
        setTutorialStage(4);
      } else {
        setActiveView("roadmap");
        setTutorialStage(0);
      }
      return;
    }

    if (!newTopicModalOpen) {
      suppressCancelCheckRef.current = false;
    }
  }, [
    tutorialOpen,
    safeIndex,
    stage.requiresModal,
    newTopicModalOpen,
    topics.length,
    markTutorialStageComplete,
    setActiveView,
    setTutorialStage,
  ]);

  // Click-reactive preset detection on Stage 1 (and Stage 2):
  // Clicking any Quick Preset auto-fills Title & Goal -> jump straight to Stage 3 (Create)!
  useEffect(() => {
    if (
      !tutorialOpen ||
      !newTopicModalOpen ||
      (safeIndex !== 1 && safeIndex !== 2)
    ) {
      return;
    }

    const onDocumentClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const presetBtn = target.closest<HTMLElement>(
        '[data-tour="modal-topic-presets"] button'
      );
      if (!presetBtn) return;

      if (presetAdvanceTimerRef.current !== null) {
        window.clearTimeout(presetAdvanceTimerRef.current);
      }
      presetAdvanceTimerRef.current = window.setTimeout(() => {
        markTutorialStageComplete(1);
        markTutorialStageComplete(2);
        setTutorialStage(3);
      }, 60);
    };

    document.addEventListener("click", onDocumentClick, true);
    return () => {
      document.removeEventListener("click", onDocumentClick, true);
      if (presetAdvanceTimerRef.current !== null) {
        window.clearTimeout(presetAdvanceTimerRef.current);
        presetAdvanceTimerRef.current = null;
      }
    };
  }, [
    tutorialOpen,
    newTopicModalOpen,
    safeIndex,
    markTutorialStageComplete,
    setTutorialStage,
  ]);

  // Click-reactive view transitions:
  // - Stage 4 (Topics) -> Stage 5 (Roadmap) when user opens a roadmap
  // - Stage 5 (Roadmap) -> Stage 6 (Study & Voice) when user clicks "Start Studying"
  useEffect(() => {
    const prevView = prevActiveViewRef.current;
    prevActiveViewRef.current = activeView;

    if (!tutorialOpen) return;

    if (safeIndex === 4 && prevView === "topics" && activeView === "roadmap") {
      markTutorialStageComplete(4);
      setTutorialStage(5);
      return;
    }

    if (safeIndex === 5 && prevView === "roadmap" && activeView === "study") {
      markTutorialStageComplete(5);
      setTutorialStage(6);
    }
  }, [
    tutorialOpen,
    safeIndex,
    activeView,
    markTutorialStageComplete,
    setTutorialStage,
  ]);

  // Stage 5 (Roadmap): Detect concept card click / inspector drawer mastery controls
  useEffect(() => {
    if (!tutorialOpen || safeIndex !== 5 || stage5Inspected) return;

    // 1. Detect concept change while on Stage 5 (when mastery controls are visible)
    if (
      activeConceptId &&
      prevConceptIdRef.current !== null &&
      activeConceptId !== prevConceptIdRef.current &&
      findVisibleTarget(['[data-tour="roadmap-mastery-controls"]'])
    ) {
      setStage5Inspected(true);
      prevConceptIdRef.current = activeConceptId;
      return;
    }
    prevConceptIdRef.current = activeConceptId;

    // 2. Detect clicking a concept card or clicking inside inspector controls
    const onRoadmapClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(".react-flow__node") ||
        target.closest('[data-tour="roadmap-mastery-controls"]')
      ) {
        window.setTimeout(() => {
          if (findVisibleTarget(['[data-tour="roadmap-mastery-controls"]'])) {
            setStage5Inspected(true);
          }
        }, 60);
      }
    };

    // 3. Detect newly mounted mastery controls (when inspector drawer was previously closed)
    const pollInterval = window.setInterval(() => {
      const visibleNow = Boolean(
        findVisibleTarget(['[data-tour="roadmap-mastery-controls"]'])
      );
      if (!stage5HadMasteryOnEnterRef.current && visibleNow) {
        setStage5Inspected(true);
      } else if (stage5HadMasteryOnEnterRef.current && !visibleNow) {
        // User closed the inspector drawer; if they re-open it by clicking a node, trigger sub-tip!
        stage5HadMasteryOnEnterRef.current = false;
      }
    }, 220);

    document.addEventListener("click", onRoadmapClick, true);
    return () => {
      document.removeEventListener("click", onRoadmapClick, true);
      window.clearInterval(pollInterval);
    };
  }, [tutorialOpen, safeIndex, stage5Inspected, activeConceptId]);

  // Compute effective selectors, preferred side, and copy (handling Stage 5 inspected sub-state)
  const effectiveSelectors = useMemo<string[]>(() => {
    if (safeIndex === 5 && stage5Inspected) {
      return [
        '[data-tour="roadmap-mastery-controls"]',
        '[data-tour="roadmap-inspector"]',
        '[data-tour="roadmap-navigator"]',
        '[data-tour="roadmap-canvas"]',
      ];
    }
    return stage.selectors;
  }, [safeIndex, stage5Inspected, stage.selectors]);

  const effectivePreferredSide: PreferredSide = useMemo(() => {
    if (safeIndex === 5 && stage5Inspected) {
      return "left";
    }
    return stage.preferredSide ?? "right";
  }, [safeIndex, stage5Inspected, stage.preferredSide]);

  const effectiveTitle =
    safeIndex === 5 && stage5Inspected
      ? "Advance Concept Mastery"
      : stage.title;

  const effectiveBlurb =
    safeIndex === 5 && stage5Inspected
      ? "Nice! Mark concepts Exposed → Practicing → Mastered here, or click **Start Studying** to jump into Study Studio."
      : stage.blurb;

  const effectiveTip =
    safeIndex === 5 && stage5Inspected
      ? "Click **Start Studying** below to launch Study Studio—the tutorial follows you there."
      : stage.tip;

  const effectiveReactiveHint =
    safeIndex === 5 && stage5Inspected
      ? "Auto-advances when you click Start Studying"
      : stage.reactiveHint;

  // Measure target spotlight, obstacle rect (modal or inspector drawer), and card height
  const measureAll = useCallback(() => {
    if (!tutorialOpen) return;

    // 1. Measure active spotlight target
    const targetEl = findVisibleTarget(effectiveSelectors);
    const nextSpotlight = targetEl
      ? clampSpotlight(targetEl.getBoundingClientRect())
      : null;

    setSpotlight((prev) =>
      rectsEqual(prev, nextSpotlight) ? prev : nextSpotlight
    );

    if (nextSpotlight) {
      let targetX: number;
      let targetY: number;

      if (stage.isInputTarget) {
        // Keep simulated cursor gracefully at right edge of inputs so typed text stays clear
        targetX = nextSpotlight.left + Math.max(24, nextSpotlight.width - 22);
        targetY = nextSpotlight.top + Math.min(26, nextSpotlight.height * 0.52);
      } else if (nextSpotlight.width > 380) {
        targetX =
          nextSpotlight.left + Math.min(130, nextSpotlight.width * 0.24);
        targetY =
          nextSpotlight.top + Math.min(64, nextSpotlight.height * 0.24);
      } else {
        targetX = nextSpotlight.left + nextSpotlight.width * 0.68;
        targetY = nextSpotlight.top + nextSpotlight.height * 0.56;
      }

      setCursorPos((prev) =>
        Math.abs(prev.x - targetX) < 1 && Math.abs(prev.y - targetY) < 1
          ? prev
          : { x: targetX, y: targetY }
      );
    }

    // 2. Measure obstacle rect so callout card NEVER covers the open modal or active drawer
    let nextObstacle: SpotlightRect | null = null;
    if (newTopicModalOpen) {
      const modalEl = findVisibleTarget(['[data-tour="new-topic-modal"]']);
      nextObstacle = measureRect(modalEl);
    } else if (safeIndex === 5 && stage5Inspected) {
      const inspectorEl = findVisibleTarget([
        '[data-tour="roadmap-inspector"]',
      ]);
      nextObstacle = measureRect(inspectorEl);
    }

    setObstacleRect((prev) =>
      rectsEqual(prev, nextObstacle) ? prev : nextObstacle
    );

    // 3. Measure actual callout card height for exact viewport/obstacle collision avoidance
    if (cardRef.current) {
      const h = Math.round(cardRef.current.getBoundingClientRect().height);
      if (h > 120) {
        setCardHeight((prev) => (Math.abs(prev - h) < 2 ? prev : h));
      }
    }
  }, [
    tutorialOpen,
    effectiveSelectors,
    stage.isInputTarget,
    newTopicModalOpen,
    safeIndex,
    stage5Inspected,
  ]);

  useLayoutEffect(() => {
    if (!tutorialOpen) return;
    measureAll();
    const t1 = window.setTimeout(measureAll, 60);
    const t2 = window.setTimeout(measureAll, 190);
    const t3 = window.setTimeout(measureAll, 380);

    if (rippleTimerRef.current !== null) {
      window.clearTimeout(rippleTimerRef.current);
    }
    rippleTimerRef.current = window.setTimeout(() => {
      setRippleKey((k) => k + 1);
    }, 560);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      if (rippleTimerRef.current !== null) {
        window.clearTimeout(rippleTimerRef.current);
        rippleTimerRef.current = null;
      }
    };
  }, [
    tutorialOpen,
    safeIndex,
    activeView,
    newTopicModalOpen,
    stage5Inspected,
    activeTopic?.id,
    activeConceptId,
    measureAll,
  ]);

  // Auto-scroll active pill into view inside the horizontal pill strip
  useEffect(() => {
    if (!tutorialOpen) return;
    activePillRef.current?.scrollIntoView({
      behavior: "smooth",
      inline: "center",
      block: "nearest",
    });
  }, [tutorialOpen, safeIndex]);

  // Track resize, scroll, and DOM mutations (modal height changes, drawer mounting, etc.)
  useEffect(() => {
    if (!tutorialOpen) return;

    let rafId: number | null = null;
    const scheduleMeasure = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        measureAll();
      });
    };

    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      scheduleMeasure();
    };

    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", scheduleMeasure, true);

    const observer = new MutationObserver(() => {
      scheduleMeasure();
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style", "data-tour"],
    });

    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", scheduleMeasure, true);
      observer.disconnect();
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [tutorialOpen, measureAll]);

  // Keyboard shortcuts — strictly guarded so typing inside inputs/textareas/selects/Monaco is NEVER intercepted!
  useEffect(() => {
    if (!tutorialOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        isEditableElement(e.target) ||
        isEditableElement(document.activeElement)
      ) {
        return;
      }

      if (e.key === "Escape") {
        closeTutorial();
      } else if (e.key === "ArrowRight" && !isLast) {
        e.preventDefault();
        jumpToStage(safeIndex + 1);
      } else if (e.key === "ArrowLeft" && !isFirst) {
        e.preventDefault();
        jumpToStage(safeIndex - 1);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tutorialOpen, safeIndex, isFirst, isLast, closeTutorial, jumpToStage]);

  const cardPos = useMemo(
    () =>
      computeCardPosition(
        spotlight,
        obstacleRect,
        effectivePreferredSide,
        cardHeight,
        viewport.w,
        viewport.h
      ),
    [
      spotlight,
      obstacleRect,
      effectivePreferredSide,
      cardHeight,
      viewport.w,
      viewport.h,
    ]
  );

  if (!tutorialOpen) return null;

  const handleFinish = () => {
    markTutorialStageComplete(safeIndex);
    closeTutorial();
  };

  const backdropFill =
    mode === "dark" ? "rgba(20, 18, 16, 0.56)" : "rgba(20, 18, 16, 0.42)";

  const beaconX = spotlight
    ? spotlight.width > 360
      ? spotlight.left + 26
      : spotlight.left + spotlight.width - 6
    : viewport.w / 2;
  const beaconY = spotlight ? spotlight.top + 10 : viewport.h / 2;

  return (
    <div
      className="fixed inset-0 z-[70] pointer-events-none select-none"
      role="dialog"
      aria-label="Interactive App Walkthrough"
    >
      {/* 1. Soft SVG Spotlight Cutout Overlay (completely click-through) */}
      <svg
        className="fixed inset-0 w-full h-full pointer-events-none transition-all duration-300"
        width={viewport.w}
        height={viewport.h}
      >
        <defs>
          <mask id="tour-spotlight-mask">
            <rect
              x="0"
              y="0"
              width={viewport.w}
              height={viewport.h}
              fill="white"
            />
            {spotlight && (
              <rect
                x={spotlight.left}
                y={spotlight.top}
                width={spotlight.width}
                height={spotlight.height}
                rx="12"
                ry="12"
                fill="black"
                style={{
                  transition: "all 400ms cubic-bezier(0.22, 1, 0.36, 1)",
                }}
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width={viewport.w}
          height={viewport.h}
          fill={backdropFill}
          mask="url(#tour-spotlight-mask)"
        />
      </svg>

      {/* 2. Glowing Accent Spotlight Frame + Pulsing Concentric Beacon Circles */}
      {spotlight && (
        <>
          <div
            className="fixed z-[72] rounded-xl border-2 border-accent/90 tour-spotlight-ring pointer-events-none"
            style={{
              top: spotlight.top,
              left: spotlight.left,
              width: spotlight.width,
              height: spotlight.height,
              transition: "all 400ms cubic-bezier(0.22, 1, 0.36, 1)",
            }}
          />

          <div
            className="fixed z-[73] pointer-events-none"
            style={{
              left: beaconX,
              top: beaconY,
              transition: "all 400ms cubic-bezier(0.22, 1, 0.36, 1)",
            }}
          >
            <span className="absolute left-0 top-0 h-7 w-7 rounded-full border-2 border-accent/90 tour-beacon-circle" />
            <span className="absolute left-0 top-0 h-7 w-7 rounded-full border-2 border-emerald-500/75 tour-beacon-circle-delayed" />
            <span className="absolute left-0 top-0 -translate-x-1/2 -translate-y-1/2 h-2.5 w-2.5 rounded-full bg-accent shadow-md" />
          </div>
        </>
      )}

      {/* 3. Smooth Gliding Simulated Cursor + Click Ripple */}
      {spotlight && (
        <div
          className="fixed top-0 left-0 z-[75] pointer-events-none"
          style={{
            transform: `translate3d(${Math.round(cursorPos.x)}px, ${Math.round(cursorPos.y)}px, 0)`,
            transition: "transform 580ms cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        >
          {rippleKey > 0 && (
            <span
              key={rippleKey}
              className="absolute left-0 top-0 h-9 w-9 rounded-full border-2 border-accent/80 bg-accent/15 tour-click-ripple"
            />
          )}

          <div className="tour-cursor-bob -translate-x-[3px] -translate-y-[2px] drop-shadow-[0_6px_14px_rgba(0,0,0,0.42)]">
            <svg width="24" height="24" viewBox="0 0 26 26" fill="none">
              <path
                d="M4.5 3.5L21.5 11.2L13.8 14.1L10.8 21.8L4.5 3.5Z"
                fill="rgb(var(--lh-accent))"
                stroke="#ffffff"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        </div>
      )}

      {/* 4. Compact Obstacle-Aware Editorial Callout Card (pointer-events-auto at z-[80]) */}
      <div
        ref={cardRef}
        className="fixed z-[80] pointer-events-auto rounded-2xl bg-card/95 backdrop-blur-md border border-accent/35 shadow-2xl overflow-hidden"
        style={{
          width: CARD_WIDTH,
          left: cardPos.left,
          top: cardPos.top,
          transition:
            "left 360ms cubic-bezier(0.22, 1, 0.36, 1), top 360ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-accent/10 border-b border-hairline">
          <div className="flex items-center gap-2 min-w-0">
            <GraduationCap className="h-3.5 w-3.5 text-accent shrink-0" />
            <span className="text-[11px] font-semibold text-ink shrink-0">
              Step {safeIndex + 1} of {TOUR_STAGES.length}
            </span>
            <span className="text-[10px] text-ink-muted truncate">
              • {stage.shortLabel}
            </span>
          </div>
          <button
            type="button"
            onClick={closeTutorial}
            title="Close guide (reopen anytime via Tutorial in Top Bar)"
            aria-label="Close tutorial"
            className="p-1 rounded-md text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Clickable 9-Stage Pills */}
        <div className="flex items-center gap-1 px-2.5 py-2 border-b border-hairline bg-sidebar/70 overflow-x-auto">
          {TOUR_STAGES.map((s, idx) => {
            const active = idx === safeIndex;
            const done = completedTutorialStages.includes(idx);
            return (
              <button
                key={s.id}
                ref={active ? activePillRef : undefined}
                type="button"
                onClick={() => jumpToStage(idx)}
                title={`${idx + 1}. ${s.title}`}
                className={`px-2 py-0.5 rounded-md text-[10px] font-medium whitespace-nowrap transition-all shrink-0 ${
                  active
                    ? "bg-accent text-accent-fg shadow-sm"
                    : done
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25"
                    : "bg-elevated text-ink-muted hover:text-ink"
                }`}
              >
                {idx + 1}. {s.shortLabel}
              </button>
            );
          })}
        </div>

        {/* Bite-Sized Editorial Copy */}
        <div className="p-3.5 space-y-2.5">
          <div className="flex items-center gap-2.5">
            <div className="h-7 w-7 rounded-lg bg-accent/15 border border-accent/25 flex items-center justify-center shrink-0">
              <StageIcon className="h-3.5 w-3.5 text-accent" />
            </div>
            <h3 className="font-editorial text-sm font-semibold text-ink leading-tight">
              {effectiveTitle}
            </h3>
          </div>

          <p className="text-xs text-ink-muted leading-relaxed">
            {renderRichText(effectiveBlurb)}
          </p>

          <div className="flex items-start gap-2 rounded-xl bg-canvas border border-hairline px-2.5 py-2">
            <Sparkles className="h-3.5 w-3.5 text-amber-500 shrink-0 mt-0.5" />
            <p className="text-[11px] text-ink-muted leading-snug">
              {renderRichText(effectiveTip)}
            </p>
          </div>

          {effectiveReactiveHint && (
            <div className="flex items-center gap-1.5 text-[10px] font-medium text-accent pt-0.5">
              <MousePointerClick className="h-3 w-3 shrink-0" />
              <span className="truncate">{effectiveReactiveHint}</span>
            </div>
          )}
        </div>

        {/* Footer Controls */}
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-t border-hairline bg-sidebar/70">
          <button
            type="button"
            onClick={closeTutorial}
            className="text-[11px] font-medium text-ink-faint hover:text-ink transition-colors"
          >
            Skip
          </button>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={isFirst}
              onClick={() => jumpToStage(safeIndex - 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-card hover:bg-elevated text-ink border border-hairline disabled:opacity-35 transition-colors"
            >
              <ArrowLeft className="h-3 w-3" />
              Back
            </button>

            {isLast ? (
              <button
                type="button"
                onClick={handleFinish}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
              >
                <Check className="h-3 w-3" />
                Got It
              </button>
            ) : (
              <button
                type="button"
                onClick={() => jumpToStage(safeIndex + 1)}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-[11px] font-semibold bg-accent hover:bg-accent/90 text-accent-fg transition-colors"
              >
                Next
                <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
