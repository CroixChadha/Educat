import React, { useMemo, useState } from "react";
import type { ReviewAxis, ReviewAxisScores } from "../types/api";

export interface SkillRadarAxisConfig {
  key: ReviewAxis;
  label: string;
  shortLabel: string;
}

export const SKILL_RADAR_AXES: SkillRadarAxisConfig[] = [
  { key: "tracing", label: "Tracing", shortLabel: "Tracing" },
  { key: "bug_spotting", label: "Bug Spotting", shortLabel: "Bugs" },
  { key: "edge_cases", label: "Edge Cases", shortLabel: "Edges" },
  { key: "performance_design", label: "Perf & Design", shortLabel: "Perf" },
  { key: "clarity_security", label: "Clarity & Security", shortLabel: "Security" },
];

interface SkillRadarChartProps {
  scores: ReviewAxisScores;
  comparisonScores?: ReviewAxisScores | null;
  size?: number;
  className?: string;
}

const GRID_LEVELS = [25, 50, 75, 100];

function clampScore(val: number | undefined | null): number {
  if (typeof val !== "number" || Number.isNaN(val)) return 0;
  return Math.max(0, Math.min(100, val));
}

export const SkillRadarChart: React.FC<SkillRadarChartProps> = ({
  scores,
  comparisonScores,
  size = 176,
  className = "",
}) => {
  const [hoveredAxis, setHoveredAxis] = useState<ReviewAxis | null>(null);

  // Coordinate system in fixed viewBox for crisp scaling without clipped labels
  const vbWidth = 280;
  const vbHeight = 224;
  const cx = vbWidth / 2;
  const cy = vbHeight / 2 + 4;
  const radius = 66;

  const geometry = useMemo(() => {
    const count = SKILL_RADAR_AXES.length;
    const angleFor = (idx: number) => -Math.PI / 2 + (idx * 2 * Math.PI) / count;

    const pointAt = (idx: number, pct: number) => {
      const a = angleFor(idx);
      const r = (clampScore(pct) / 100) * radius;
      return {
        x: cx + r * Math.cos(a),
        y: cy + r * Math.sin(a),
      };
    };

    const gridPolygons = GRID_LEVELS.map((level) =>
      SKILL_RADAR_AXES.map((_, idx) => {
        const pt = pointAt(idx, level);
        return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
      }).join(" ")
    );

    const spokes = SKILL_RADAR_AXES.map((axis, idx) => {
      const a = angleFor(idx);
      const outer = pointAt(idx, 100);
      const labelR = radius + 24;
      const lx = cx + labelR * Math.cos(a);
      const ly = cy + labelR * Math.sin(a);
      let textAnchor: "start" | "middle" | "end" = "middle";
      if (Math.cos(a) > 0.25) textAnchor = "start";
      else if (Math.cos(a) < -0.25) textAnchor = "end";

      let dy = 0;
      if (idx === 0) dy = -6;
      else if (idx === 2 || idx === 3) dy = 6;

      return {
        axis,
        outer,
        lx,
        ly: ly + dy,
        textAnchor,
      };
    });

    const mainPoints = SKILL_RADAR_AXES.map((axis, idx) => ({
      axis,
      value: Math.round(clampScore(scores[axis.key])),
      ...pointAt(idx, scores[axis.key]),
    }));

    const mainPolygon = mainPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

    const comparisonPoints = comparisonScores
      ? SKILL_RADAR_AXES.map((axis, idx) => ({
          axis,
          value: Math.round(clampScore(comparisonScores[axis.key])),
          ...pointAt(idx, comparisonScores[axis.key]),
        }))
      : null;

    const comparisonPolygon = comparisonPoints
      ? comparisonPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")
      : null;

    return {
      gridPolygons,
      spokes,
      mainPoints,
      mainPolygon,
      comparisonPoints,
      comparisonPolygon,
    };
  }, [scores, comparisonScores, cx, cy]);

  const hoveredConfig = hoveredAxis
    ? SKILL_RADAR_AXES.find((a) => a.key === hoveredAxis) ?? null
    : null;

  return (
    <div
      className={`relative inline-flex items-center justify-center select-none ${className}`}
      style={{ width: Math.round(size * (vbWidth / vbHeight)), height: size }}
    >
      <svg
        viewBox={`0 0 ${vbWidth} ${vbHeight}`}
        className="w-full h-full overflow-visible"
        role="img"
        aria-label="5-Axis Code Review Skill Radar"
      >
        {/* Concentric pentagon grid rings */}
        {geometry.gridPolygons.map((points, idx) => (
          <polygon
            key={GRID_LEVELS[idx]}
            points={points}
            fill={idx === GRID_LEVELS.length - 1 ? "currentColor" : "none"}
            fillOpacity={idx === GRID_LEVELS.length - 1 ? 0.04 : 0}
            stroke="currentColor"
            strokeOpacity={idx === GRID_LEVELS.length - 1 ? 0.28 : 0.18}
            strokeWidth={idx === GRID_LEVELS.length - 1 ? 1.2 : 0.9}
            strokeDasharray={idx === 1 ? "2.5 2.5" : undefined}
            className="text-ink-faint"
          />
        ))}

        {/* Radial spokes & labels */}
        {geometry.spokes.map(({ axis, outer, lx, ly, textAnchor }) => {
          const val = Math.round(clampScore(scores[axis.key]));
          const active = hoveredAxis === axis.key;
          return (
            <g
              key={axis.key}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredAxis(axis.key)}
              onMouseLeave={() => setHoveredAxis(null)}
            >
              <line
                x1={cx}
                y1={cy}
                x2={outer.x}
                y2={outer.y}
                stroke="currentColor"
                strokeOpacity={active ? 0.75 : 0.22}
                strokeWidth={active ? 1.4 : 0.9}
                className={active ? "text-accent" : "text-ink-faint"}
              />
              <text
                x={lx}
                y={ly}
                textAnchor={textAnchor}
                fill="currentColor"
                className={`text-[10px] font-medium transition-colors ${
                  active ? "text-accent" : "text-ink-muted"
                }`}
              >
                {axis.label}
              </text>
              <text
                x={lx}
                y={ly + 11.5}
                textAnchor={textAnchor}
                fill="currentColor"
                className={`text-[9.5px] font-mono font-semibold ${
                  active ? "text-emerald-700 dark:text-emerald-300" : "text-ink"
                }`}
              >
                {val}
              </text>
            </g>
          );
        })}

        {/* Optional latest attempt comparison polygon */}
        {geometry.comparisonPolygon && (
          <polygon
            points={geometry.comparisonPolygon}
            fill="currentColor"
            fillOpacity={0.14}
            stroke="currentColor"
            strokeWidth={1.4}
            strokeDasharray="3.5 2.5"
            className="text-emerald-600 dark:text-emerald-400"
          />
        )}

        {/* Primary skill profile polygon */}
        <polygon
          points={geometry.mainPolygon}
          fill="currentColor"
          fillOpacity={0.18}
          stroke="currentColor"
          strokeWidth={1.9}
          strokeLinejoin="round"
          className="text-accent"
        />

        {/* Interactive vertex dots */}
        {geometry.mainPoints.map((pt) => {
          const active = hoveredAxis === pt.axis.key;
          return (
            <g
              key={pt.axis.key}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredAxis(pt.axis.key)}
              onMouseLeave={() => setHoveredAxis(null)}
            >
              <circle
                cx={pt.x}
                cy={pt.y}
                r={active ? 7 : 5}
                fill="transparent"
              />
              <circle
                cx={pt.x}
                cy={pt.y}
                r={active ? 5.2 : 4}
                fill="currentColor"
                className="text-card"
              />
              <circle
                cx={pt.x}
                cy={pt.y}
                r={active ? 3.8 : 2.7}
                fill="currentColor"
                className={
                  active ? "text-emerald-600 dark:text-emerald-400" : "text-accent"
                }
              >
                <title>
                  {pt.axis.label}: {pt.value}/100
                </title>
              </circle>
            </g>
          );
        })}
      </svg>

      {/* Subtle hover tooltip pill */}
      {hoveredConfig && (
        <div className="pointer-events-none absolute -bottom-1 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-lg bg-card border border-hairline shadow-md text-[10px] whitespace-nowrap z-20 flex items-center gap-1.5">
          <span className="font-medium text-ink">{hoveredConfig.label}:</span>
          <span className="font-mono font-semibold text-accent">
            {Math.round(clampScore(scores[hoveredConfig.key]))}/100
          </span>
          {comparisonScores && (
            <span className="font-mono text-emerald-700 dark:text-emerald-300">
              (Attempt {Math.round(clampScore(comparisonScores[hoveredConfig.key]))})
            </span>
          )}
        </div>
      )}
    </div>
  );
};
