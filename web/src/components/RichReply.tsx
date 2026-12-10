import { useEffect, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import DOMPurify from "dompurify";
import "katex/dist/katex.min.css";

/**
 * Renders an ABI reply: Markdown (GFM), LaTeX math via KaTeX, and figures.
 *
 * Safety: react-markdown never renders raw HTML from the reply. Figures
 * (```svg and ```mermaid blocks) are sanitized with DOMPurify and then shown
 * through an <img> data URL, where SVG cannot run scripts or load anything.
 */

/** Normalise the math delimiters models commonly use into the $ / $$ form remark-math reads. */
export function normaliseMath(text: string): string {
  return text
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, m: string) => `\n$$\n${m.trim()}\n$$\n`)
    .replace(/\\\((.+?)\\\)/g, (_, m: string) => `$${m.trim()}$`);
}

/** Sanitise model-written SVG and return a data URL safe to put in <img src>. */
export function svgToDataUrl(svg: string): string | null {
  const clean = DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    // <style> is kept (Mermaid themes need it); inside an <img> it cannot load or run anything.
    ADD_TAGS: ["style"],
    FORBID_TAGS: ["foreignObject", "image", "use", "a", "script"],
  });
  if (!/^\s*<svg[\s>]/i.test(clean)) return null;
  const withNs = /xmlns=/.test(clean) ? clean : clean.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(withNs)}`;
}

let mermaidSeq = 0;
async function renderMermaid(src: string): Promise<string> {
  const { default: mermaid } = await import("mermaid");
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "neutral",
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    fontFamily: "Inter, system-ui, sans-serif",
  });
  const { svg } = await mermaid.render(`abi-mermaid-${++mermaidSeq}`, src);
  return svg;
}

type FigureKind = "svg" | "mermaid";

function Figure({ kind, source }: { kind: FigureKind; source: string }) {
  const [url, setUrl] = useState<string | null>(kind === "svg" ? svgToDataUrl(source) : null);
  const [failed, setFailed] = useState(kind === "svg" && !url);
  const [zoom, setZoom] = useState(false);

  useEffect(() => {
    if (kind !== "mermaid") return;
    let live = true;
    renderMermaid(source)
      .then((svg) => {
        if (!live) return;
        const u = svgToDataUrl(svg);
        setUrl(u);
        setFailed(!u);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [kind, source]);

  useEffect(() => {
    if (!zoom) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoom(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoom]);

  if (failed) {
    return (
      <div className="figure failed" data-testid="figure-failed">
        <span className="hint">Couldn't draw this figure</span>
        <pre>{source}</pre>
      </div>
    );
  }
  if (!url) return <div className="figure loading" aria-busy="true" />;
  return (
    <>
      <button className="figure" data-testid="figure" onClick={() => setZoom(true)} aria-label="Open figure">
        <img src={url} alt="Figure" draggable={false} />
      </button>
      {zoom && (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label="Figure" onClick={() => setZoom(false)}>
          <img src={url} alt="Figure" />
          <span className="hint">Esc or click to close</span>
        </div>
      )}
    </>
  );
}

const components: Components = {
  pre({ children }) {
    return <>{children}</>;
  },
  code({ className, children }) {
    const lang = /language-(\w+)/.exec(className ?? "")?.[1];
    const text = String(children ?? "").replace(/\n$/, "");
    if (lang === "svg" || (lang === "xml" && /^\s*<svg/i.test(text))) return <Figure kind="svg" source={text} />;
    if (lang === "mermaid") return <Figure kind="mermaid" source={text} />;
    if (lang || text.includes("\n")) return <pre className="code"><code>{text}</code></pre>;
    return <code className="inline">{children}</code>;
  },
  a({ href, children }) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  },
  img({ alt }) {
    // Remote images in replies are not loaded (privacy); show the alt text instead.
    return <span className="hint">[{alt || "image"}]</span>;
  },
  table({ children }) {
    return (
      <div className="table-wrap">
        <table>{children}</table>
      </div>
    );
  },
};

export function RichReply({ text }: { text: string }): ReactNode {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: true }]]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: "ignore", output: "htmlAndMathml" }]]}
        components={components}
      >
        {normaliseMath(text)}
      </ReactMarkdown>
    </div>
  );
}
