/**
 * Educat's icons.
 *
 * Import icons from here, not from "lucide-react". Everything lucide has is available, and
 * the names below are swapped for Educat's own drawings: an outline with a patch of color
 * sitting slightly off it, which slides into place on hover (see `.ic` in index.css).
 * The color follows LOGO_COLORS, so an icon's color always carries the same meaning.
 */
import { forwardRef } from "react";
import type { LucideIcon, LucideProps } from "lucide-react";

export * from "lucide-react";

type Tint = "learn" | "go" | "alert" | "check" | "note";
type Glyph = { line: string; patch?: string; tint?: Tint };

const GLYPHS = {
  learn: {
    line: "M12 6.5C10 5 7 4.6 3.5 5v13c3.5-.4 6.5 0 8.5 1.5 2-1.5 5-1.9 8.5-1.5V5C17 4.6 14 5 12 6.5zM12 6.5v13",
    patch: "M12 6.5c2-1.5 5-1.9 8.5-1.5v13c-3.5-.4-6.5 0-8.5 1.5z",
    tint: "learn",
  },
  map: {
    line: "M4.9 9.5h2.2a1.4 1.4 0 0 1 1.4 1.4v2.2a1.4 1.4 0 0 1 -1.4 1.4h-2.2a1.4 1.4 0 0 1 -1.4 -1.4v-2.2a1.4 1.4 0 0 1 1.4 -1.4zM16.9 4h2.2a1.4 1.4 0 0 1 1.4 1.4v2.2a1.4 1.4 0 0 1 -1.4 1.4h-2.2a1.4 1.4 0 0 1 -1.4 -1.4v-2.2a1.4 1.4 0 0 1 1.4 -1.4zM16.9 15h2.2a1.4 1.4 0 0 1 1.4 1.4v2.2a1.4 1.4 0 0 1 -1.4 1.4h-2.2a1.4 1.4 0 0 1 -1.4 -1.4v-2.2a1.4 1.4 0 0 1 1.4 -1.4zM8.5 12h3.5M15.5 6.5H13a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h2.5",
    patch: "M4.9 9.5h2.2a1.4 1.4 0 0 1 1.4 1.4v2.2a1.4 1.4 0 0 1 -1.4 1.4h-2.2a1.4 1.4 0 0 1 -1.4 -1.4v-2.2a1.4 1.4 0 0 1 1.4 -1.4z",
    tint: "learn",
  },
  topics: {
    line: "M3.4 6a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0zM15.4 9a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0zM6.4 18a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0zM8.5 6.7l6.9 1.7M6.6 8.6l1.8 6.8M10.9 16.1l5.3-5.2",
    patch: "M3.4 6a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0zM15.4 9a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0zM6.4 18a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0z",
    tint: "check",
  },
  practice: {
    line: "M6 4.5h12a2.5 2.5 0 0 1 2.5 2.5v10a2.5 2.5 0 0 1 -2.5 2.5h-12a2.5 2.5 0 0 1 -2.5 -2.5v-10a2.5 2.5 0 0 1 2.5 -2.5zM9.5 9.5L7 12l2.5 2.5M14.5 9.5L17 12l-2.5 2.5",
    patch: "M6 4.5h12a2.5 2.5 0 0 1 2.5 2.5v10a2.5 2.5 0 0 1 -2.5 2.5h-12a2.5 2.5 0 0 1 -2.5 -2.5v-10a2.5 2.5 0 0 1 2.5 -2.5z",
    tint: "go",
  },
  recall: {
    line: "M8 7V5.5a2 2 0 0 1 2-2h8.5a2 2 0 0 1 2 2V14a2 2 0 0 1-2 2H17M5.7 7.5h8.6a2.2 2.2 0 0 1 2.2 2.2v8.6a2.2 2.2 0 0 1 -2.2 2.2h-8.6a2.2 2.2 0 0 1 -2.2 -2.2v-8.6a2.2 2.2 0 0 1 2.2 -2.2zM7.3 14.2l2 2 3.7-4",
    patch: "M5.7 7.5h8.6a2.2 2.2 0 0 1 2.2 2.2v8.6a2.2 2.2 0 0 1 -2.2 2.2h-8.6a2.2 2.2 0 0 1 -2.2 -2.2v-8.6a2.2 2.2 0 0 1 2.2 -2.2z",
    tint: "alert",
  },
  layers: {
    line: "M12 3.5l8.5 4.5-8.5 4.5L3.5 8zM3.5 12l8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5",
    patch: "M12 3.5l8.5 4.5-8.5 4.5L3.5 8z",
    tint: "learn",
  },
  lab: {
    line: "M9.5 3.5v6L4.6 18a1.7 1.7 0 0 0 1.5 2.5h11.8a1.7 1.7 0 0 0 1.5-2.5L14.5 9.5v-6M8 3.5h8M7.2 14.5h9.6",
    patch: "M7.2 14.5h9.6l2.6 3.5a1.7 1.7 0 0 1-1.5 2.5H6.1A1.7 1.7 0 0 1 4.6 18z",
    tint: "go",
  },
  bug: {
    line: "M12 8a4.5 4.5 0 0 1 4.5 4.5v3a4.5 4.5 0 0 1-9 0v-3A4.5 4.5 0 0 1 12 8zM12 12v8M9.5 8.3a2.5 2.5 0 0 1 5 0M7.5 12.5L4 11M16.5 12.5L20 11M7.6 16.5l-3.1 2M16.4 16.5l3.1 2M9.3 6L7.5 3.5M14.7 6l1.8-2.5",
    patch: "M12 8a4.5 4.5 0 0 1 4.5 4.5v3a4.5 4.5 0 0 1-9 0v-3A4.5 4.5 0 0 1 12 8z",
    tint: "go",
  },
  boss: {
    line: "M4 8l4 3.5L12 5l4 6.5L20 8l-1.5 9.5h-13zM5.8 20.5h12.4",
    patch: "M4 8l4 3.5L12 5l4 6.5L20 8l-1.5 9.5h-13z",
    tint: "check",
  },
  review: {
    line: "M4 10.5a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0 -13 0zM15.3 15.3l5.2 5.2M8 9.3h5M8 12h3",
    patch: "M4 10.5a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0 -13 0z",
    tint: "go",
  },
  test: {
    line: "M7.2 4h9.6a3.2 3.2 0 0 1 3.2 3.2v9.6a3.2 3.2 0 0 1 -3.2 3.2h-9.6a3.2 3.2 0 0 1 -3.2 -3.2v-9.6a3.2 3.2 0 0 1 3.2 -3.2zM8.2 12.2l2.7 2.7 5-5.6",
    patch: "M7.2 4h9.6a3.2 3.2 0 0 1 3.2 3.2v9.6a3.2 3.2 0 0 1 -3.2 3.2h-9.6a3.2 3.2 0 0 1 -3.2 -3.2v-9.6a3.2 3.2 0 0 1 3.2 -3.2z",
    tint: "check",
  },
  blind: {
    line: "M3 12s3.3-6 9-6 9 6 9 6-3.3 6-9 6-9-6-9-6zM9.4 12a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0zM4.5 4.5l15 15",
    patch: "M3 12s3.3-6 9-6 9 6 9 6-3.3 6-9 6-9-6-9-6z",
    tint: "check",
  },
  note: {
    line: "M6.5 3.5h8L19 8v11a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1.5-1.5zM14 3.7V8.5h4.8M8.5 13h7M8.5 16.5h4.5",
    patch: "M6.5 3.5h8L19 8v11a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1.5-1.5z",
    tint: "note",
  },
  key: {
    line: "M4 15.5a4 4 0 1 0 8 0a4 4 0 1 0 -8 0zM10.9 12.7L19.5 4M16 7.5l2.8 2.8M13.6 9.9l1.9 1.9",
    patch: "M4 15.5a4 4 0 1 0 8 0a4 4 0 1 0 -8 0z",
    tint: "check",
  },
  computer: {
    line: "M5.5 4.5h13a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM9 20h6M12 15.5V20",
    patch: "M5.5 4.5h13a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z",
    tint: "go",
  },
  search: {
    line: "M4 10.5a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0 -13 0zM15.3 15.3l5.2 5.2",
    patch: "M4 10.5a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0 -13 0z",
    tint: "note",
  },
  bell: {
    line: "M6 9a6 6 0 0 1 12 0c0 6 2.5 8 2.5 8h-17S6 15 6 9zM10.2 20.3a2 2 0 0 0 3.6 0",
    patch: "M6 9a6 6 0 0 1 12 0c0 6 2.5 8 2.5 8h-17S6 15 6 9z",
    tint: "alert",
  },
  set: {
    line: "M20.5 6.5H13M8 6.5H3.5M20.5 17.5H16M11 17.5H3.5M8 6.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0zM11 17.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0z",
    patch: "M8 6.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0zM11 17.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0z",
    tint: "learn",
  },
  voice: {
    line: "M12 3.5h0a3 3 0 0 1 3 3v5a3 3 0 0 1 -3 3h0a3 3 0 0 1 -3 -3v-5a3 3 0 0 1 3 -3zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5M9 20.5h6",
    patch: "M12 3.5h0a3 3 0 0 1 3 3v5a3 3 0 0 1 -3 3h0a3 3 0 0 1 -3 -3v-5a3 3 0 0 1 3 -3z",
    tint: "alert",
  },
  hint: {
    line: "M12 3.5a6 6 0 0 1 3.6 10.8c-.6.5-.9 1-.9 1.7v1H9.3v-1c0-.7-.3-1.2-.9-1.7A6 6 0 0 1 12 3.5zM9.7 19h4.6M10.7 21h2.6",
    patch: "M12 3.5a6 6 0 0 1 3.6 10.8c-.6.5-.9 1-.9 1.7v1H9.3v-1c0-.7-.3-1.2-.9-1.7A6 6 0 0 1 12 3.5z",
    tint: "check",
  },
  image: {
    line: "M6 4.5h12a2.5 2.5 0 0 1 2.5 2.5v10a2.5 2.5 0 0 1 -2.5 2.5h-12a2.5 2.5 0 0 1 -2.5 -2.5v-10a2.5 2.5 0 0 1 2.5 -2.5zM7 9.3a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0zM4 17l5-4.5 3.5 3 3-2.5 4.8 4",
    patch: "M6 4.5h12a2.5 2.5 0 0 1 2.5 2.5v10a2.5 2.5 0 0 1 -2.5 2.5h-12a2.5 2.5 0 0 1 -2.5 -2.5v-10a2.5 2.5 0 0 1 2.5 -2.5z",
    tint: "note",
  },
  warn: {
    line: "M12 4l9 15.5H3zM12 10v4.2M12 16.8v.1",
    patch: "M12 4l9 15.5H3z",
    tint: "alert",
  },
  info: {
    line: "M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0 -17 0zM12 7.8v4.7M12 16v.1",
    patch: "M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0 -17 0z",
    tint: "alert",
  },
  clock: {
    line: "M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0 -17 0zM12 7.2V12l3.2 2",
    patch: "M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0 -17 0z",
    tint: "go",
  },
  play: {
    line: "M8 5.3v13.4c0 .7.7 1 1.2.7l10.3-6.7a.85.85 0 0 0 0-1.4L9.2 4.6C8.7 4.3 8 4.6 8 5.3z",
    patch: "M8 5.3v13.4c0 .7.7 1 1.2.7l10.3-6.7a.85.85 0 0 0 0-1.4L9.2 4.6C8.7 4.3 8 4.6 8 5.3z",
    tint: "learn",
  },
  reset: {
    line: "M4.5 12a7.5 7.5 0 1 0 2.4-5.5L4.5 8.7M4.5 4.2v4.5H9",
  },
  plus: {
    line: "M5 12h14M12 5v14",
  },
  check: {
    line: "M19.5 6.5L9.5 17 4.5 12",
  },
  arrow: {
    line: "M5 12h14M12.5 5.5L19 12l-6.5 6.5",
  },
  back: {
    line: "M19 12H5M11.5 5.5L5 12l6.5 6.5",
  },
  down: {
    line: "M6 9.5l6 6 6-6",
  },
  export: {
    line: "M12 14.5V3.5M8 7.2l4-3.7 4 3.7M4.5 12.5v6a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-6",
  },
  dash: {
    line: "M5.3 3.5h3.9a1.8 1.8 0 0 1 1.8 1.8v5.4a1.8 1.8 0 0 1 -1.8 1.8h-3.9a1.8 1.8 0 0 1 -1.8 -1.8v-5.4a1.8 1.8 0 0 1 1.8 -1.8zM15.8 3.5h2.9a1.8 1.8 0 0 1 1.8 1.8v1.4a1.8 1.8 0 0 1 -1.8 1.8h-2.9a1.8 1.8 0 0 1 -1.8 -1.8v-1.4a1.8 1.8 0 0 1 1.8 -1.8zM15.8 11.5h2.9a1.8 1.8 0 0 1 1.8 1.8v5.4a1.8 1.8 0 0 1 -1.8 1.8h-2.9a1.8 1.8 0 0 1 -1.8 -1.8v-5.4a1.8 1.8 0 0 1 1.8 -1.8zM5.3 15.5h3.9a1.8 1.8 0 0 1 1.8 1.8v1.4a1.8 1.8 0 0 1 -1.8 1.8h-3.9a1.8 1.8 0 0 1 -1.8 -1.8v-1.4a1.8 1.8 0 0 1 1.8 -1.8z",
    patch: "M5.3 3.5h3.9a1.8 1.8 0 0 1 1.8 1.8v5.4a1.8 1.8 0 0 1 -1.8 1.8h-3.9a1.8 1.8 0 0 1 -1.8 -1.8v-5.4a1.8 1.8 0 0 1 1.8 -1.8z",
    tint: "learn",
  },
  cap: {
    line: "M12 4.5L21.5 9 12 13.5 2.5 9zM6.5 11v4.8c0 1.3 2.5 2.7 5.5 2.7s5.5-1.4 5.5-2.7V11M21.5 9v5.5",
    patch: "M12 4.5L21.5 9 12 13.5 2.5 9z",
    tint: "learn",
  },
  okay: {
    line: "M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0 -17 0zM8.2 12.3l2.6 2.6 5-5.4",
    patch: "M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0 -17 0z",
    tint: "go",
  },
  nope: {
    line: "M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0 -17 0zM9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6",
    patch: "M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0 -17 0z",
    tint: "alert",
  },
  lock: {
    line: "M7.2 10.5h9.6a2.2 2.2 0 0 1 2.2 2.2v5.6a2.2 2.2 0 0 1 -2.2 2.2h-9.6a2.2 2.2 0 0 1 -2.2 -2.2v-5.6a2.2 2.2 0 0 1 2.2 -2.2zM8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2.2",
    patch: "M7.2 10.5h9.6a2.2 2.2 0 0 1 2.2 2.2v5.6a2.2 2.2 0 0 1 -2.2 2.2h-9.6a2.2 2.2 0 0 1 -2.2 -2.2v-5.6a2.2 2.2 0 0 1 2.2 -2.2z",
    tint: "check",
  },
  list: {
    line: "M4.5 4.5h1.5a1 1 0 0 1 1 1v1.5a1 1 0 0 1 -1 1h-1.5a1 1 0 0 1 -1 -1v-1.5a1 1 0 0 1 1 -1zM4.5 10.25h1.5a1 1 0 0 1 1 1v1.5a1 1 0 0 1 -1 1h-1.5a1 1 0 0 1 -1 -1v-1.5a1 1 0 0 1 1 -1zM4.5 16h1.5a1 1 0 0 1 1 1v1.5a1 1 0 0 1 -1 1h-1.5a1 1 0 0 1 -1 -1v-1.5a1 1 0 0 1 1 -1zM10.5 6.25h10M10.5 12h10M10.5 17.75h10",
    patch: "M4.5 4.5h1.5a1 1 0 0 1 1 1v1.5a1 1 0 0 1 -1 1h-1.5a1 1 0 0 1 -1 -1v-1.5a1 1 0 0 1 1 -1z",
    tint: "go",
  },
  trash: {
    line: "M4.5 6.5h15M9.5 6.5V4.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2M6.5 6.5l.8 12.2a1.9 1.9 0 0 0 1.9 1.8h5.6a1.9 1.9 0 0 0 1.9-1.8l.8-12.2M10.2 10.5v6M13.8 10.5v6",
    patch: "M6.5 6.5h11l-.8 12.2a1.9 1.9 0 0 1-1.9 1.8H9.2a1.9 1.9 0 0 1-1.9-1.8z",
    tint: "alert",
  },
} satisfies Record<string, Glyph>;

function icon(name: keyof typeof GLYPHS): LucideIcon {
  const { line, patch, tint }: Glyph = GLYPHS[name];
  const Icon = forwardRef<SVGSVGElement, LucideProps>(
    ({ size = 24, strokeWidth = 1.8, absoluteStrokeWidth: _, color, className = "", ...rest }, ref) => (
      <svg
        ref={ref}
        aria-hidden="true"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color ?? "currentColor"}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        {...rest}
        className={`ic ${className}`}
      >
        {patch && <path className={`ic-patch ic-${tint}`} d={patch} stroke="none" />}
        <path d={line} />
      </svg>
    )
  );
  Icon.displayName = name;
  return Icon;
}

export const BookOpen = icon("learn");
export const GitBranch = icon("map");
export const Network = icon("map");
export const FolderKanban = icon("topics");
export const Code2 = icon("practice");
export const FileCode2 = icon("practice");
export const Brain = icon("recall");
export const Layers = icon("layers");
export const FlaskConical = icon("lab");
export const Bug = icon("bug");
export const Swords = icon("boss");
export const Trophy = icon("boss");
export const Award = icon("boss");
export const GitPullRequest = icon("review");
export const ShieldCheck = icon("review");
export const ClipboardCheck = icon("test");
export const BlindSpot = icon("blind");
export const NotePage = icon("note");
export const KeyRound = icon("key");
export const Monitor = icon("computer");
export const Search = icon("search");
export const Bell = icon("bell");
export const BellRing = icon("bell");
export const Settings = icon("set");
export const Settings2 = icon("set");
export const Sliders = icon("set");
export const Mic = icon("voice");
export const Lightbulb = icon("hint");
export const Image = icon("image");
export const ImagePlus = icon("image");
export const AlertTriangle = icon("warn");
export const AlertCircle = icon("info");
export const Clock = icon("clock");
export const History = icon("clock");
export const Play = icon("play");
export const RotateCcw = icon("reset");
export const Plus = icon("plus");
export const Check = icon("check");
export const ArrowRight = icon("arrow");
export const ArrowLeft = icon("back");
export const ChevronDown = icon("down");
export const Download = icon("export");
export const LayoutDashboard = icon("dash");
export const GraduationCap = icon("cap");
export const CheckCircle2 = icon("okay");
export const XCircle = icon("nope");
export const Lock = icon("lock");
export const List = icon("list");
export const Trash2 = icon("trash");

/** Three sprinkles from the logo. They hop while something is working. */
export const Loader2: LucideIcon = forwardRef<SVGSVGElement, LucideProps>(
  ({ size = 24, strokeWidth: _w, absoluteStrokeWidth: _a, color: _c, className = "", ...rest }, ref) => (
    <svg
      ref={ref}
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      {...rest}
      className={`sprinkle-loader ${className.replace("animate-spin", "")}`}
    >
      <rect className="ic-learn" x="2" y="6" width="5" height="13" rx="2.5" />
      <rect className="ic-check" x="9.5" y="6" width="5" height="13" rx="2.5" />
      <rect className="ic-go" x="17" y="6" width="5" height="13" rx="2.5" />
    </svg>
  )
);
Loader2.displayName = "Loader2";

/** The logo's burst of sprinkles, for anything the tutor makes or suggests. */
export const Sparkles: LucideIcon = forwardRef<SVGSVGElement, LucideProps>(
  ({ size = 24, strokeWidth = 1.6, absoluteStrokeWidth: _, color, className = "", ...rest }, ref) => (
    <svg
      ref={ref}
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      stroke={color ?? "currentColor"}
      strokeWidth={strokeWidth}
      {...rest}
      className={`ic ${className}`}
    >
      <rect className="ic-check" x="3.5" y="2.5" width="6" height="10.5" rx="3" transform="rotate(14 6.5 7.75)" />
      <rect className="ic-go" x="13.5" y="4" width="6" height="10.5" rx="3" transform="rotate(44 16.5 9.25)" />
      <rect className="ic-learn" x="5.5" y="15.5" width="10.5" height="6" rx="3" transform="rotate(-10 10.75 18.5)" />
    </svg>
  )
);
Sparkles.displayName = "Sparkles";
