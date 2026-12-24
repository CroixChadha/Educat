import type { Concept, Session, TopicDetail } from "../types/api";

/** A topic's concepts in the order they are learned: by module, then within the module. */
export function orderConcepts(topic: Pick<TopicDetail, "modules" | "concepts">): Concept[] {
  const moduleOrder = new Map(topic.modules.map((m) => [m.id, m.order_index]));
  return [...topic.concepts].sort(
    (a, b) =>
      (moduleOrder.get(a.module_id) ?? 0) - (moduleOrder.get(b.module_id) ?? 0) ||
      a.order_index - b.order_index
  );
}

/** Where the learner is in a topic: the concept they studied last or, once that one is
 *  learned, the first one that isn't. Null when everything is learned.
 *  `sessions` must be newest first, as the backend sends them. */
export function currentConcept(
  topic: Pick<TopicDetail, "modules" | "concepts">,
  sessions: Session[]
): Concept | null {
  const ordered = orderConcepts(topic);
  const lastId = sessions.find((s) => s.concept_id)?.concept_id;
  const last = ordered.find((c) => c.id === lastId);
  if (last && last.mastery_level !== "mastered") return last;
  return ordered.find((c) => c.mastery_level !== "mastered") ?? null;
}

/** The concept "Continue" opens: the one on screen last, unless it's learned by now. */
export function lessonConcept(
  topic: Pick<TopicDetail, "modules" | "concepts">,
  activeConceptId: string | null,
  sessions: Session[]
): Concept | null {
  const open = topic.concepts.find((c) => c.id === activeConceptId);
  return open && open.mastery_level !== "mastered" ? open : currentConcept(topic, sessions);
}
