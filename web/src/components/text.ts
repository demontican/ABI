/** Text helpers shared by the reply renderer and the activity feed (no DOM, no CSS). */

/** Normalise the math delimiters models commonly use into the $ / $$ form remark-math reads. */
export function normaliseMath(text: string): string {
  return text
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, m: string) => `\n$$\n${m.trim()}\n$$\n`)
    .replace(/\\\((.+?)\\\)/g, (_, m: string) => `$${m.trim()}$`);
}

/** One-line plain text for feeds and previews: no Markdown marks, figures or raw LaTeX. */
export function plainText(text: string): string {
  return normaliseMath(text)
    .replace(/```(svg|mermaid)[\s\S]*?(```|$)/g, " [figure] ")
    .replace(/```[\s\S]*?(```|$)/g, " [code] ")
    .replace(/\$\$[\s\S]*?(\$\$|$)/g, " [equation] ")
    .replace(/\$([^$\n]+)\$/g, (_, m: string) =>
      m
        .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "($1)/($2)")
        .replace(/\\(tag)\{[^}]*\}/g, "")
        .replace(/\\([a-zA-Z]+)/g, "$1")
        .replace(/[{}]/g, "")
        .replace(/\\,/g, " "),
    )
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/(^|\s)[*_]([^*_\n]+)[*_]/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

