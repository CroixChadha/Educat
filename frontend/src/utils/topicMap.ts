import type { Concept, Module, Session, TopicDetail } from "../types/api";
import { lessonConcept, orderConcepts } from "./concepts";

/** Where a concept stands on the way through a topic. */
export type Place = "learned" | "next" | "ready" | "later";

export const PLACES: Record<Place, { label: string; square: string }> = {
  learned: { label: "Learned", square: "bg-learn" },
  next: { label: "Up next", square: "bg-ink" },
  ready: { label: "Ready", square: "bg-go" },
  later: { label: "Later", square: "border-dashed" },
};

/** Up next is the lesson "Continue" opens. Ready means everything it builds on is learned. */
export function placeConcepts(
  topic: TopicDetail,
  activeConceptId: string | null,
  sessions: Session[]
): Map<string, Place> {
  const nextId = lessonConcept(topic, activeConceptId, sessions)?.id;
  const learned = new Set(
    topic.concepts.filter((c) => c.mastery_level === "mastered").map((c) => c.id)
  );
  const waiting = new Set(
    topic.edges.filter((e) => !learned.has(e.from_concept_id)).map((e) => e.to_concept_id)
  );
  return new Map(
    topic.concepts.map(({ id }) => [
      id,
      learned.has(id) ? "learned" : id === nextId ? "next" : waiting.has(id) ? "later" : "ready",
    ])
  );
}

/** Modules in order, each with its concepts in order. */
export function groupByModule(topic: TopicDetail): { module: Module; concepts: Concept[] }[] {
  const ordered = orderConcepts(topic);
  return [...topic.modules]
    .sort((a, b) => a.order_index - b.order_index)
    .map((module) => ({ module, concepts: ordered.filter((c) => c.module_id === module.id) }))
    .filter((group) => group.concepts.length > 0);
}

export const BOX = { width: 218, height: 94 };
const GAP_X = 56;
const GAP_Y = 24;
/** Room for a module's name and progress above its first concept. */
const HEAD = 70;

export interface MapLayout {
  width: number;
  height: number;
  columns: { module: Module; concepts: Concept[]; x: number }[];
  boxes: Map<string, { x: number; y: number }>;
  lines: { from: string; to: string; path: string }[];
}

/** One column per module, read from top to bottom and then to the right. */
export function layOutMap(topic: TopicDetail): MapLayout {
  const { width: w, height: h } = BOX;
  const spots = new Map<string, { x: number; y: number; col: number; row: number }>();
  const columns = groupByModule(topic).map(({ module, concepts }, col) => {
    const x = col * (w + GAP_X);
    concepts.forEach((c, row) => spots.set(c.id, { x, y: HEAD + row * (h + GAP_Y), col, row }));
    return { module, concepts, x };
  });
  const rows = Math.max(1, ...columns.map((c) => c.concepts.length));

  const lines = topic.edges.flatMap(({ from_concept_id: from, to_concept_id: to }) => {
    const a = spots.get(from);
    const b = spots.get(to);
    if (!a || !b || from === to) return [];
    return [{ from, to, path: a.col === b.col ? within(a, b) : across(a, b, rows) }];
  });

  return {
    width: columns.length * (w + GAP_X) - GAP_X,
    height: HEAD + rows * (h + GAP_Y) - GAP_Y,
    columns,
    boxes: spots,
    lines,
  };
}

interface Spot {
  x: number;
  y: number;
  col: number;
  row: number;
}

function within(a: Spot, b: Spot): string {
  const [top, bottom] = a.row < b.row ? [a, b] : [b, a];
  if (bottom.row === top.row + 1) {
    return `M${top.x + BOX.width / 2} ${top.y + BOX.height}V${bottom.y}`;
  }
  // Past the concepts in between, along the right side
  const x = top.x + BOX.width;
  const from = top.y + BOX.height * 0.62;
  const to = bottom.y + BOX.height * 0.25;
  return `M${x} ${from}C${x + 30} ${from} ${x + 30} ${to} ${x} ${to}`;
}

function across(a: Spot, b: Spot, rows: number): string {
  const [left, right] = a.col < b.col ? [a, b] : [b, a];
  const x1 = left.x + BOX.width;
  const y1 = left.y + BOX.height / 2;
  const x2 = right.x;
  const y2 = right.y + BOX.height / 2;
  if (right.col === left.col + 1) return bend(x1, y1, x2, y2, true);
  // Between two rows, so the line never runs behind the columns it passes
  const gap = Math.min(rows - 1, Math.max(1, Math.round((left.row + right.row + 1) / 2)));
  const y = rows === 1 ? HEAD + BOX.height + GAP_Y / 2 : HEAD + gap * (BOX.height + GAP_Y) - GAP_Y / 2;
  return `${bend(x1, y1, x1 + GAP_X, y, true)}H${x2 - GAP_X}${bend(x2 - GAP_X, y, x2, y2, false)}`;
}

function bend(x1: number, y1: number, x2: number, y2: number, move: boolean): string {
  const middle = (x1 + x2) / 2;
  return `${move ? `M${x1} ${y1}` : ""}C${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`;
}
