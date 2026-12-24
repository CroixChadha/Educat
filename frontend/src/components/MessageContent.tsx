import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { BookmarkPlus, Code2, Loader2 } from "./icons";
import { LOGO_COLORS } from "../stores/useThemeStore";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { useThemeStore } from "../stores/useThemeStore";

/**
 * Renders a tutor reply: Markdown (bold, lists, tables, code) plus live diagrams for
 * fenced ```mermaid blocks. Raw HTML in a reply is shown as text, never run, and remote
 * images are not loaded. Mermaid itself loads only when a diagram first appears.
 */

type MermaidApi = typeof import("mermaid").default;
let mermaidPromise: Promise<MermaidApi> | null = null;
let initializedTheme: string | null = null;
let renderCounter = 0;

function currentTheme(): "dark" | "default" {
  return document.documentElement.classList.contains("dark") ? "dark" : "default";
}

async function loadMermaid(): Promise<MermaidApi> {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid").then((m) => m.default);
  }
  const mermaid = await mermaidPromise;
  const theme = currentTheme();
  if (initializedTheme !== theme) {
    const dark = theme === "dark";
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      themeVariables: {
        darkMode: dark,
        fontFamily: "Bricolage Grotesque Variable, sans-serif",
        background: dark ? "#2D1C16" : "#FFFDF9",
        primaryColor: dark ? "#573B43" : LOGO_COLORS.learn,
        secondaryColor: dark ? "#3A261E" : "#FDEFD3",
        tertiaryColor: dark ? "#3A261E" : "#FBEACB",
        primaryTextColor: dark ? "#FDEFD3" : "#46241A",
        primaryBorderColor: dark ? "#ECB6DC" : "#643A27",
        lineColor: dark ? "#CDB3A0" : "#643A27",
      },
    });
    initializedTheme = theme;
  }
  return mermaid;
}

const MermaidDiagram: React.FC<{
  code: string;
  onSave?: (code: string) => void;
}> = ({ code, onSave }) => {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSource, setShowSource] = useState(false);
  const themeMode = useThemeStore((s) => s.mode);

  useEffect(() => {
    let cancelled = false;
    setSvg(null);
    setError(null);
    loadMermaid()
      .then(async (mermaid) => {
        renderCounter += 1;
        const { svg: rendered } = await mermaid.render(`tutor-mermaid-${renderCounter}`, code);
        if (!cancelled) setSvg(rendered);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [code, themeMode]); // colors are baked into the drawing, so redraw on a theme change

  return (
    <div className="rounded-xl border border-hairline bg-canvas font-sans not-italic">
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-hairline">
        <span className="text-2xs font-semibold uppercase tracking-wider text-ink-faint">
          Diagram
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowSource((v) => !v)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-2xs text-ink-muted hover:bg-elevated"
            title="Show the Mermaid source"
          >
            <Code2 className="h-3 w-3" />
            {showSource ? "Hide source" : "Source"}
          </button>
          {onSave && (
            <button
              type="button"
              onClick={() => onSave(code)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-2xs text-accent hover:bg-elevated"
              title="Append this diagram to the concept's note"
            >
              <BookmarkPlus className="h-3 w-3" />
              Save to note
            </button>
          )}
        </div>
      </div>
      <div className="p-3 overflow-x-auto">
        {error ? (
          <div className="text-1xs text-alert-ink">
            Could not draw this diagram ({error.split("\n")[0]}). Source below.
          </div>
        ) : svg ? (
          <div
            className="flex justify-center [&_svg]:max-w-full [&_svg]:h-auto"
            // Mermaid runs with securityLevel "strict", which sanitizes the SVG.
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : (
          <div className="inline-flex items-center gap-2 text-1xs text-ink-muted">
            <Loader2 className="h-3 w-3 animate-spin" /> Drawing diagram…
          </div>
        )}
        {(showSource || error) && (
          <pre className="mt-2 text-1xs font-mono whitespace-pre overflow-x-auto text-ink-muted">
            {code}
          </pre>
        )}
      </div>
    </div>
  );
};

/** Passed by context so the renderers below keep a stable identity; otherwise every
 *  re-render of the chat would rebuild, and redraw, each diagram. */
const ReplyContext = createContext<{
  streaming: boolean;
  onSaveDiagram?: (code: string) => void;
}>({ streaming: false });

const CodeBlock: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const { streaming, onSaveDiagram } = useContext(ReplyContext);
  const codeElement = React.Children.toArray(children).find(
    (c): c is React.ReactElement<{ className?: string; children?: React.ReactNode }> =>
      React.isValidElement(c)
  );
  const lang = /language-([\w+#-]+)/.exec(codeElement?.props.className ?? "")?.[1] ?? "";
  const code = String(codeElement?.props.children ?? "").replace(/\n$/, "");

  // A half-written diagram can't be drawn, so show its source until the reply is complete.
  if (lang.toLowerCase() === "mermaid" && !streaming) {
    return <MermaidDiagram code={code} onSave={onSaveDiagram} />;
  }
  return (
    <pre className="rounded-xl border border-hairline bg-canvas px-3 py-2 text-[0.88em] leading-relaxed font-mono whitespace-pre overflow-x-auto">
      {lang && (
        <span className="block text-2xs uppercase tracking-wider text-ink-faint mb-1 font-sans">
          {lang}
        </span>
      )}
      <code>{code}</code>
    </pre>
  );
};

const COMPONENTS: Components = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
  img: ({ alt }) => <span className="text-ink-muted">[image{alt ? `: ${alt}` : ""}]</span>,
  table: ({ children }) => (
    <div className="overflow-x-auto">
      <table>{children}</table>
    </div>
  ),
};

const REMARK_PLUGINS = [remarkGfm];

export const MessageContent: React.FC<{
  content: string;
  /** True while the reply is still arriving. */
  streaming?: boolean;
  onSaveDiagram?: (code: string) => void;
}> = ({ content, streaming = false, onSaveDiagram }) => {
  const context = useMemo(() => ({ streaming, onSaveDiagram }), [streaming, onSaveDiagram]);
  return (
    <ReplyContext.Provider value={context}>
      <div className="reply-markdown">
        <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
          {content}
        </ReactMarkdown>
      </div>
    </ReplyContext.Provider>
  );
};
