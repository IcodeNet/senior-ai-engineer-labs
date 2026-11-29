// Safe answer and source rendering from step 54. You do not need to change this file.
import type { ReactNode } from "react";

export interface Citation {
  label: string;
  title: string;
  sourceUri: string;
}

/** Hosts whose pages may be linked from an answer. Everything else renders as text. */
export const ALLOWED_HOSTS: readonly string[] = ["support.northbank.example"];

/**
 * A source URL the UI may put in an href, or null. Only https, only allow-listed hosts (exact match), no credentials,
 * no non-default port. The URL is re-serialised, so what is linked is exactly what was checked.
 */
export function safeSourceUrl(raw: string, allowedHosts: readonly string[] = ALLOWED_HOSTS): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password || url.port) return null;
  if (!allowedHosts.includes(url.hostname)) return null;
  return url.href;
}

export type Part = { kind: "text"; text: string } | { kind: "cite"; label: string };

/** Split answer text into plain text and [S1]-style markers. Markers for labels the answer does not cite stay text. */
export function splitAnswer(text: string, labels: readonly string[]): Part[] {
  const parts: Part[] = [];
  let last = 0;
  for (const match of text.matchAll(/\[(S\d+)\]/g)) {
    if (!labels.includes(match[1])) continue;
    if (match.index > last) parts.push({ kind: "text", text: text.slice(last, match.index) });
    parts.push({ kind: "cite", label: match[1] });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}

/** The answer as React text nodes: never HTML. Citation markers become links to the matching source in the list. */
export function AnswerText({ text, citations }: { text: string; citations: Citation[] }): ReactNode {
  const parts = splitAnswer(
    text,
    citations.map((c) => c.label),
  );
  return (
    <p className="answer-text">
      {parts.map((part, i) =>
        part.kind === "text" ? (
          <span key={i}>{part.text}</span>
        ) : (
          <sup key={i}>
            <a href={`#cite-${part.label}`} aria-label={`Source ${part.label.slice(1)}`}>
              {part.label.slice(1)}
            </a>
          </sup>
        ),
      )}
    </p>
  );
}

/** The sources: a numbered list; an allow-listed https link opens in a new tab without an opener, anything else is text. */
export function CitationList({ citations }: { citations: Citation[] }): ReactNode {
  if (citations.length === 0) return null;
  return (
    <section aria-labelledby="sources-heading">
      <h3 id="sources-heading">Sources</h3>
      <ol>
        {citations.map((c) => {
          const href = safeSourceUrl(c.sourceUri);
          return (
            <li key={c.label} id={`cite-${c.label}`}>
              {href ? (
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {c.title}
                </a>
              ) : (
                <span>
                  {c.title} <span className="muted">(link not shown: not an approved Northbank address)</span>
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
