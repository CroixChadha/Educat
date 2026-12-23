import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  GitBranch,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { MasteryHint } from "../components/MasteryHint";
import {
  RoadmapNavigator,
  type RoadmapModuleNavItem,
} from "../components/RoadmapNavigator";
import { useAppStore } from "../stores/useAppStore";
import type { Concept, MasteryLevel } from "../types/api";
import { MASTERY_META } from "../utils/format";

type ConceptNodeData = {
  concept: Concept;
  moduleTitle: string;
  moduleIndex: number;
  isSelected: boolean;
};

type ConceptFlowNode = Node<ConceptNodeData, "concept">;

const MODULE_ACCENTS = [
  "bg-accent/10 text-accent border-accent/25",
  "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-600/25 dark:border-violet-400/30",
  "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/30",
  "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-600/25 dark:border-amber-400/30",
];

const ConceptNode: React.FC<NodeProps<ConceptFlowNode>> = ({ data }) => {
  const { concept, moduleTitle, moduleIndex, isSelected } = data;
  const mastery = MASTERY_META[concept.mastery_level] ?? MASTERY_META.unseen;
  const moduleClass = MODULE_ACCENTS[moduleIndex % MODULE_ACCENTS.length];
  const confidencePct = Math.round(Math.min(1, Math.max(0, concept.confidence_score)) * 100);

  return (
    <div
      className={`w-64 rounded-2xl bg-card border px-4 py-3.5 shadow-sm transition-all ${
        isSelected
          ? "border-accent ring-2 ring-accent/25 shadow-md"
          : `${mastery.ringClass} hover:border-ink-faint`
      }`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!w-2.5 !h-2.5 !bg-card !border-2 !border-ink-faint"
      />

      <div className="flex items-center justify-between gap-2 mb-2">
        <span
          className={`px-2 py-0.5 rounded-md text-[10px] font-medium border truncate max-w-[135px] ${moduleClass}`}
        >
          {moduleTitle}
        </span>
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${mastery.badgeClass}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${mastery.dotClass}`} />
          {mastery.label}
        </span>
      </div>

      <h4 className="font-editorial text-sm font-semibold text-ink leading-snug line-clamp-2">
        {concept.title}
      </h4>
      {concept.summary && (
        <p className="mt-1 text-[11px] text-ink-muted line-clamp-2 leading-relaxed">
          {concept.summary}
        </p>
      )}

      <div className="mt-3 pt-2.5 border-t border-hairline flex items-center justify-between gap-2">
        <span className="text-[10px] text-ink-faint">Confidence</span>
        <div className="flex items-center gap-2 flex-1 max-w-[115px]">
          <div className="h-1.5 flex-1 rounded-full bg-elevated overflow-hidden">
            <div
              className={`h-full rounded-full ${mastery.barClass}`}
              style={{ width: `${confidencePct}%` }}
            />
          </div>
          <span className="text-[10px] font-mono text-ink-muted w-7 text-right">
            {confidencePct}%
          </span>
        </div>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="!w-2.5 !h-2.5 !bg-card !border-2 !border-accent"
      />
    </div>
  );
};

const nodeTypes: NodeTypes = {
  concept: ConceptNode,
};

const MASTERY_LEVELS: MasteryLevel[] = ["unseen", "exposed", "practicing", "mastered"];

const CARD_HALF_WIDTH = 128; // w-64 = 256px
const CARD_HALF_HEIGHT = 69; // approx card height ~138px

const RoadmapCanvas: React.FC = () => {
  const {
    activeTopic,
    activeConceptId,
    loadingTopic,
    setActiveConceptId,
    setActiveView,
    setNewTopicModalOpen,
    regenerateActiveRoadmap,
    updateConceptMastery,
    loadConceptExercises,
    ensureSessionForConcept,
    openCheck,
  } = useAppStore();

  const { setCenter, fitView } = useReactFlow();

  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [updatingMastery, setUpdatingMastery] = useState(false);
  const [flowReady, setFlowReady] = useState(false);
  const lastFocusedKeyRef = useRef<string | null>(null);

  const selectedConcept = useMemo(() => {
    if (!activeTopic || !activeConceptId) return null;
    return activeTopic.concepts.find((c) => c.id === activeConceptId) ?? null;
  }, [activeTopic, activeConceptId]);

  const sortedModules = useMemo(() => {
    if (!activeTopic) return [];
    return [...activeTopic.modules].sort((a, b) => a.order_index - b.order_index);
  }, [activeTopic]);

  const orderedConcepts = useMemo(() => {
    if (!activeTopic) return [] as Concept[];
    const modOrder = new Map(activeTopic.modules.map((m) => [m.id, m.order_index]));
    return [...activeTopic.concepts].sort((a, b) => {
      const ma = modOrder.get(a.module_id) ?? 0;
      const mb = modOrder.get(b.module_id) ?? 0;
      if (ma !== mb) return ma - mb;
      return a.order_index - b.order_index;
    });
  }, [activeTopic]);

  const moduleNavItems = useMemo<RoadmapModuleNavItem[]>(() => {
    if (!activeTopic) return [];
    return sortedModules.map((mod) => {
      const modConcepts = orderedConcepts.filter((c) => c.module_id === mod.id);
      const masteredCount = modConcepts.filter((c) => c.mastery_level === "mastered").length;
      return {
        id: mod.id,
        title: mod.title,
        orderIndex: mod.order_index,
        conceptCount: modConcepts.length,
        masteredCount,
        firstConceptId: modConcepts[0]?.id ?? "",
      };
    });
  }, [activeTopic, sortedModules, orderedConcepts]);

  const { nodes, edges } = useMemo(() => {
    if (!activeTopic) {
      return { nodes: [] as ConceptFlowNode[], edges: [] as Edge[] };
    }

    const moduleMap = new Map(activeTopic.modules.map((m) => [m.id, m]));
    const conceptIds = new Set(activeTopic.concepts.map((c) => c.id));

    // Compute topological depth for each concept
    const incoming = new Map<string, string[]>();
    for (const c of activeTopic.concepts) incoming.set(c.id, []);
    for (const e of activeTopic.edges) {
      if (conceptIds.has(e.from_concept_id) && conceptIds.has(e.to_concept_id)) {
        incoming.get(e.to_concept_id)?.push(e.from_concept_id);
      }
    }

    const depthMemo = new Map<string, number>();
    const visiting = new Set<string>();
    const getDepth = (id: string): number => {
      if (depthMemo.has(id)) return depthMemo.get(id)!;
      if (visiting.has(id)) return 0;
      visiting.add(id);
      const preds = incoming.get(id) ?? [];
      const depth =
        preds.length === 0 ? 0 : Math.max(...preds.map((p) => getDepth(p) + 1));
      visiting.delete(id);
      depthMemo.set(id, depth);
      return depth;
    };

    // Combine module order & topological depth into clean columns
    const columns = new Map<number, Concept[]>();
    for (const concept of activeTopic.concepts) {
      const mod = moduleMap.get(concept.module_id);
      const modCol = mod ? mod.order_index : 0;
      const topoDepth = getDepth(concept.id);
      const col = Math.max(modCol, topoDepth);
      const list = columns.get(col) ?? [];
      list.push(concept);
      columns.set(col, list);
    }

    const sortedCols = [...columns.keys()].sort((a, b) => a - b);
    const colGapX = 330;
    const rowGapY = 185;

    const flowNodes: ConceptFlowNode[] = [];
    sortedCols.forEach((colKey, colVisualIdx) => {
      const colConcepts = (columns.get(colKey) ?? []).sort(
        (a, b) => a.order_index - b.order_index
      );
      const totalHeight = (colConcepts.length - 1) * rowGapY;
      const startY = -totalHeight / 2;

      colConcepts.forEach((concept, rowIdx) => {
        const mod = moduleMap.get(concept.module_id);
        flowNodes.push({
          id: concept.id,
          type: "concept",
          position: {
            x: colVisualIdx * colGapX + 40,
            y: startY + rowIdx * rowGapY + 260,
          },
          data: {
            concept,
            moduleTitle: mod?.title ?? "Module",
            moduleIndex: mod?.order_index ?? 0,
            isSelected: concept.id === activeConceptId,
          },
        });
      });
    });

    const flowEdges: Edge[] = activeTopic.edges
      .filter((e) => conceptIds.has(e.from_concept_id) && conceptIds.has(e.to_concept_id))
      .map((e) => {
        const highlight =
          e.from_concept_id === activeConceptId || e.to_concept_id === activeConceptId;
        return {
          id: `${e.from_concept_id}->${e.to_concept_id}`,
          source: e.from_concept_id,
          target: e.to_concept_id,
          type: "smoothstep",
          animated: highlight,
          style: {
            stroke: highlight ? "#C96442" : "rgba(138, 132, 122, 0.42)",
            strokeWidth: highlight ? 2.2 : 1.5,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: highlight ? "#C96442" : "rgba(138, 132, 122, 0.55)",
            width: 16,
            height: 16,
          },
        };
      });

    return { nodes: flowNodes, edges: flowEdges };
  }, [activeTopic, activeConceptId]);

  const nodeById = useMemo(() => {
    const map = new Map<string, ConceptFlowNode>();
    for (const node of nodes) {
      map.set(node.id, node);
    }
    return map;
  }, [nodes]);

  const nodeByIdRef = useRef(nodeById);
  nodeByIdRef.current = nodeById;

  const focusConceptNode = useCallback(
    (
      conceptId: string,
      opts?: { openInspector?: boolean; zoom?: number; duration?: number }
    ) => {
      setActiveConceptId(conceptId);
      if (opts?.openInspector) {
        setInspectorOpen(true);
      }
      const node = nodeByIdRef.current.get(conceptId);
      if (!node) return;
      void setCenter(
        node.position.x + CARD_HALF_WIDTH,
        node.position.y + CARD_HALF_HEIGHT,
        {
          zoom: opts?.zoom ?? 1.02,
          duration: opts?.duration ?? 420,
        }
      );
    },
    [setActiveConceptId, setCenter]
  );

  const firstConceptId = orderedConcepts[0]?.id ?? null;
  const focusKey =
    activeTopic && firstConceptId ? `${activeTopic.id}:${firstConceptId}` : null;

  useEffect(() => {
    if (!activeTopic) {
      setFlowReady(false);
      lastFocusedKeyRef.current = null;
    }
  }, [activeTopic]);

  const handleFlowInit = useCallback(
    (instance: ReactFlowInstance<ConceptFlowNode, Edge>) => {
      setFlowReady(true);
      if (!firstConceptId) return;
      const node = nodeByIdRef.current.get(firstConceptId);
      if (!node) return;
      setActiveConceptId(firstConceptId);
      void instance.setCenter(
        node.position.x + CARD_HALF_WIDTH,
        node.position.y + CARD_HALF_HEIGHT,
        { zoom: 1.02, duration: 0 }
      );
    },
    [firstConceptId, setActiveConceptId]
  );

  useEffect(() => {
    if (!flowReady || !focusKey || !firstConceptId) return;
    if (lastFocusedKeyRef.current === focusKey) return;
    const node = nodeByIdRef.current.get(firstConceptId);
    if (!node) return;

    const isFirstLoad = lastFocusedKeyRef.current === null;
    lastFocusedKeyRef.current = focusKey;
    setActiveConceptId(firstConceptId);

    const targetX = node.position.x + CARD_HALF_WIDTH;
    const targetY = node.position.y + CARD_HALF_HEIGHT;

    let timerId: number | undefined;
    const rafId = window.requestAnimationFrame(() => {
      void setCenter(targetX, targetY, {
        zoom: 1.02,
        duration: isFirstLoad ? 0 : 420,
      });
      timerId = window.setTimeout(() => {
        void setCenter(targetX, targetY, {
          zoom: 1.02,
          duration: isFirstLoad ? 220 : 260,
        });
      }, 90);
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [flowReady, focusKey, firstConceptId, setActiveConceptId, setCenter]);

  const currentConceptIndex = useMemo(() => {
    if (!selectedConcept) return -1;
    return orderedConcepts.findIndex((c) => c.id === selectedConcept.id);
  }, [orderedConcepts, selectedConcept]);

  const activeModuleId = selectedConcept?.module_id ?? sortedModules[0]?.id ?? null;

  const handleJumpToModule = useCallback(
    (moduleId: string) => {
      const modConcepts = orderedConcepts.filter((c) => c.module_id === moduleId);
      if (modConcepts.length === 0) return;
      const first = modConcepts[0];
      const zoom = modConcepts.length > 1 ? 0.96 : 1.02;
      focusConceptNode(first.id, { zoom, duration: 440 });
    },
    [orderedConcepts, focusConceptNode]
  );

  const handlePrevConcept = useCallback(() => {
    if (orderedConcepts.length === 0) return;
    if (currentConceptIndex <= 0) {
      focusConceptNode(orderedConcepts[0].id, { zoom: 1.02, duration: 420 });
      return;
    }
    const prev = orderedConcepts[currentConceptIndex - 1];
    focusConceptNode(prev.id, { zoom: 1.02, duration: 420 });
  }, [orderedConcepts, currentConceptIndex, focusConceptNode]);

  const handleNextConcept = useCallback(() => {
    if (orderedConcepts.length === 0) return;
    if (currentConceptIndex < 0) {
      focusConceptNode(orderedConcepts[0].id, { zoom: 1.02, duration: 420 });
      return;
    }
    if (currentConceptIndex >= orderedConcepts.length - 1) {
      focusConceptNode(orderedConcepts[orderedConcepts.length - 1].id, {
        zoom: 1.02,
        duration: 420,
      });
      return;
    }
    const next = orderedConcepts[currentConceptIndex + 1];
    focusConceptNode(next.id, { zoom: 1.02, duration: 420 });
  }, [orderedConcepts, currentConceptIndex, focusConceptNode]);

  const handleFitAll = useCallback(() => {
    void fitView({ padding: 0.2, duration: 420 });
  }, [fitView]);

  const handleStartStudying = async (concept: Concept) => {
    setActiveConceptId(concept.id);
    setActiveView("study");
    await Promise.all([
      loadConceptExercises(concept.id),
      ensureSessionForConcept(concept.id),
    ]);
  };

  const handleMasteryChange = async (level: MasteryLevel) => {
    if (!selectedConcept) return;
    setUpdatingMastery(true);
    const defaultConf: Record<MasteryLevel, number> = {
      unseen: 0.0,
      exposed: 0.3,
      practicing: 0.65,
      mastered: 0.95,
    };
    await updateConceptMastery(selectedConcept.id, {
      mastery_level: level,
      confidence_score: Math.max(selectedConcept.confidence_score, defaultConf[level]),
    });
    setUpdatingMastery(false);
  };

  const handleConfidenceChange = async (value: number) => {
    if (!selectedConcept) return;
    await updateConceptMastery(selectedConcept.id, {
      confidence_score: Number((value / 100).toFixed(2)),
    });
  };

  if (!activeTopic) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-canvas">
        <div className="h-14 w-14 rounded-2xl bg-accent/10 border border-accent/25 flex items-center justify-center mb-4">
          <GitBranch className="h-7 w-7 text-accent" />
        </div>
        <h3 className="font-editorial text-xl font-semibold text-ink">No Topic Selected</h3>
        <p className="mt-1.5 text-sm text-ink-muted max-w-md leading-relaxed">
          Create a new learning topic to synthesize a prerequisite DAG roadmap, guided study
          sessions, and hands-on Monaco coding labs.
        </p>
        <button
          type="button"
          onClick={() => setNewTopicModalOpen(true)}
          className="mt-5 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
        >
          <Plus className="h-4 w-4" />
          Create Learning Topic
        </button>
      </div>
    );
  }

  const prerequisites = selectedConcept
    ? activeTopic.edges
        .filter((e) => e.to_concept_id === selectedConcept.id)
        .map((e) => activeTopic.concepts.find((c) => c.id === e.from_concept_id))
        .filter((c): c is Concept => Boolean(c))
    : [];

  const dependents = selectedConcept
    ? activeTopic.edges
        .filter((e) => e.from_concept_id === selectedConcept.id)
        .map((e) => activeTopic.concepts.find((c) => c.id === e.to_concept_id))
        .filter((c): c is Concept => Boolean(c))
    : [];

  const selectedModule = selectedConcept
    ? activeTopic.modules.find((m) => m.id === selectedConcept.module_id)
    : null;

  return (
    <div className="relative h-full w-full flex overflow-hidden bg-canvas">
      {/* Main Interactive DAG Canvas */}
      <div
        className="relative flex-1 h-full bg-canvas"
        data-tour="roadmap-canvas"
      >
        {/* Top Floating Bar */}
        <div className="absolute top-3.5 left-4 right-4 z-10 flex items-center justify-between gap-3 pointer-events-none">
          <div className="pointer-events-auto flex items-center gap-2.5 px-4 py-2 rounded-xl bg-card/95 backdrop-blur-md border border-hairline shadow-sm max-w-2xl">
            <Sparkles className="h-3.5 w-3.5 text-accent shrink-0" />
            <p className="text-xs text-ink-muted truncate">{activeTopic.goal}</p>
          </div>

          <button
            type="button"
            disabled={loadingTopic}
            onClick={() => {
              // Regenerating replaces every concept, which deletes their notes,
              // coding labs, misconceptions, and mastery progress.
              const ok = window.confirm(
                "Regenerate this roadmap?\n\nThis replaces every concept and permanently deletes their notes, coding labs, misconceptions, and mastery progress."
              );
              if (ok) void regenerateActiveRoadmap();
            }}
            title="Ask the active AI provider to rebuild this prerequisite roadmap from your topic goal"
            className="pointer-events-auto flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-card/95 hover:bg-elevated backdrop-blur-md border border-hairline text-ink-muted hover:text-ink shadow-sm disabled:opacity-50 transition-colors shrink-0"
          >
            {loadingTopic ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 text-accent" />
            )}
            Regenerate Roadmap
          </button>
        </div>

        {/* Bottom-Left Stage & Concept Jump Navigator (clear of bottom-right MiniMap) */}
        {orderedConcepts.length > 0 && (
          <div className="absolute bottom-4 left-4 right-[232px] z-10 pointer-events-none flex items-end">
            <div className="pointer-events-auto max-w-full">
              <RoadmapNavigator
                modules={moduleNavItems}
                activeModuleId={activeModuleId}
                currentConceptIndex={currentConceptIndex}
                totalConcepts={orderedConcepts.length}
                currentConceptTitle={selectedConcept?.title ?? null}
                onJumpToModule={handleJumpToModule}
                onPrevConcept={handlePrevConcept}
                onNextConcept={handleNextConcept}
                onFitAll={handleFitAll}
              />
            </div>
          </div>
        )}

        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onInit={handleFlowInit}
          onNodeClick={(_event, node) => {
            setActiveConceptId(node.id);
            setInspectorOpen(true);
          }}
          panOnDrag
          zoomOnScroll
          minZoom={0.35}
          maxZoom={1.5}
          proOptions={{ hideAttribution: true }}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={22}
            size={1.2}
            color="rgba(138, 132, 122, 0.28)"
          />
          <Controls
            position="top-left"
            style={{ top: 60, left: 16, margin: 0 }}
          />
          <MiniMap
            position="bottom-right"
            pannable
            zoomable
            ariaLabel="Full roadmap overview minimap"
            style={{ width: 204, height: 132 }}
            nodeBorderRadius={6}
            nodeStrokeWidth={2}
            nodeColor={(n) => {
              const data = n.data as ConceptNodeData | undefined;
              if (data?.isSelected) return "#C96442";
              const lvl = data?.concept?.mastery_level ?? "unseen";
              return MASTERY_META[lvl]?.hex ?? "#9A958A";
            }}
            nodeStrokeColor={(n) => {
              const data = n.data as ConceptNodeData | undefined;
              return data?.isSelected ? "#9E462A" : "rgba(31, 30, 29, 0.14)";
            }}
            maskColor="rgba(128, 122, 112, 0.22)"
            maskStrokeColor="#C96442"
            maskStrokeWidth={1.5}
            onNodeClick={(_event, node) => {
              focusConceptNode(node.id, { openInspector: true });
            }}
          />
        </ReactFlow>
      </div>

      {/* Side Inspector Drawer */}
      {selectedConcept && inspectorOpen && (
        <aside
          data-tour="roadmap-inspector"
          className="w-80 xl:w-96 shrink-0 h-full border-l border-hairline bg-card flex flex-col overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-hairline flex items-start justify-between gap-2 bg-sidebar/50">
            <div className="min-w-0">
              {selectedModule && (
                <span className="inline-block text-[10px] font-semibold uppercase tracking-wider text-accent mb-1">
                  {selectedModule.title}
                </span>
              )}
              <h3 className="font-editorial text-base font-semibold text-ink leading-snug">
                {selectedConcept.title}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setInspectorOpen(false)}
              title="Close inspector drawer"
              className="p-1.5 rounded-lg text-ink-faint hover:text-ink hover:bg-elevated transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-6">
            {/* Summary */}
            <div>
              <h4 className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint mb-1.5">
                Concept Overview
              </h4>
              <p className="font-editorial text-[13.5px] text-ink-muted leading-relaxed">
                {selectedConcept.summary || "No summary provided yet."}
              </p>
            </div>

            {/* Mastery Quick Update */}
            <div data-tour="roadmap-mastery-controls">
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
                  Mastery Status
                </h4>
                {updatingMastery && (
                  <Loader2 className="h-3 w-3 animate-spin text-accent" />
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {MASTERY_LEVELS.map((lvl) => {
                  const meta = MASTERY_META[lvl];
                  const active = selectedConcept.mastery_level === lvl;
                  return (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => void handleMasteryChange(lvl)}
                      className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium border transition-all ${
                        active
                          ? meta.badgeClass
                          : "bg-canvas border-hairline text-ink-muted hover:text-ink hover:bg-elevated"
                      }`}
                    >
                      <span className={`h-2 w-2 rounded-full ${meta.dotClass}`} />
                      {meta.label}
                      {active && <CheckCircle2 className="h-3.5 w-3.5 ml-auto" />}
                    </button>
                  );
                })}
              </div>

              <div className="mt-2 flex items-center justify-between gap-2">
                <MasteryHint concept={selectedConcept} />
                <button
                  type="button"
                  onClick={() => openCheck(selectedConcept.id)}
                  className="ml-auto shrink-0 inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
                >
                  <ClipboardCheck className="h-3.5 w-3.5" />
                  Test me
                </button>
              </div>

              {/* Confidence Slider */}
              <div className="mt-3.5 rounded-xl bg-sidebar border border-hairline p-3.5">
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="text-ink-muted">Self-assessed confidence</span>
                  <span className="font-mono font-semibold text-accent">
                    {Math.round(selectedConcept.confidence_score * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round(selectedConcept.confidence_score * 100)}
                  onChange={(e) => void handleConfidenceChange(Number(e.target.value))}
                  className="w-full accent-accent cursor-pointer"
                />
              </div>
            </div>

            {/* Prerequisites */}
            {prerequisites.length > 0 && (
              <div>
                <h4 className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint mb-2">
                  Prerequisites ({prerequisites.length})
                </h4>
                <div className="space-y-1.5">
                  {prerequisites.map((pre) => {
                    const meta = MASTERY_META[pre.mastery_level];
                    return (
                      <button
                        key={pre.id}
                        type="button"
                        onClick={() => focusConceptNode(pre.id, { openInspector: true })}
                        className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-canvas hover:bg-elevated border border-hairline text-left transition-colors"
                      >
                        <span className="text-xs text-ink truncate">{pre.title}</span>
                        <span
                          className={`ml-2 px-1.5 py-0.5 rounded-md text-[10px] border shrink-0 ${meta.badgeClass}`}
                        >
                          {meta.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Unlocks */}
            {dependents.length > 0 && (
              <div>
                <h4 className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint mb-2">
                  Unlocks Next ({dependents.length})
                </h4>
                <div className="space-y-1.5">
                  {dependents.map((dep) => (
                    <button
                      key={dep.id}
                      type="button"
                      onClick={() => focusConceptNode(dep.id, { openInspector: true })}
                      className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-canvas hover:bg-elevated border border-hairline text-left transition-colors"
                    >
                      <span className="text-xs text-ink truncate">{dep.title}</span>
                      <ArrowRight className="h-3.5 w-3.5 text-ink-faint shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Drawer CTAs */}
          <div className="p-4 border-t border-hairline space-y-2 bg-sidebar/50">
            <button
              type="button"
              onClick={() => void handleStartStudying(selectedConcept)}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
            >
              Start Studying
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveConceptId(selectedConcept.id);
                setActiveView("notes");
              }}
              className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-medium bg-card hover:bg-elevated text-ink border border-hairline transition-colors"
            >
              <BookOpen className="h-3.5 w-3.5 text-ink-muted" />
              Open Concept Notes
            </button>
          </div>
        </aside>
      )}
    </div>
  );
};

export const RoadmapView: React.FC = () => (
  <ReactFlowProvider>
    <RoadmapCanvas />
  </ReactFlowProvider>
);
