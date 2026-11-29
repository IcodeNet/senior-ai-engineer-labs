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
  // TODO: parse with new URL (failure → null); require https:, no username, password or port, and an exact host in allowedHosts;
  // TODO: return url.href.
  throw new Error("Not implemented: safeSourceUrl");
}

export type Part = { kind: "text"; text: string } | { kind: "cite"; label: string };

/** Split answer text into plain text and [S1]-style markers. Markers for labels the answer does not cite stay text. */
export function splitAnswer(text: string, labels: readonly string[]): Part[] {
  // TODO: walk the [S<n>] markers: a label in labels becomes { kind: "cite" }, the text around it { kind: "text" };
  // TODO: markers for other labels stay inside the text.
  throw new Error("Not implemented: splitAnswer");
}

/** The answer as React text nodes: never HTML. Citation markers become links to the matching source in the list. */
export function AnswerText({ text, citations }: { text: string; citations: Citation[] }): ReactNode {
  // TODO: a <p className="answer-text">: text parts as <span>, cite parts as <sup><a href="#cite-S1" aria-label="Source 1">1</a></sup>.
  // TODO: Text only: no dangerouslySetInnerHTML.
  throw new Error("Not implemented: AnswerText");
}

/** The sources: a numbered list; an allow-listed https link opens in a new tab without an opener, anything else is text. */
export function CitationList({ citations }: { citations: Citation[] }): ReactNode {
  // TODO: nothing for no citations; else <section aria-labelledby="sources-heading"><h3 id="sources-heading">Sources</h3><ol>…
  // TODO: one <li id="cite-<label>"> per citation: a link (target _blank, rel "noopener noreferrer") when safeSourceUrl allows it,
  // TODO: otherwise the title as text plus "(link not shown: not an approved Northbank address)".
  throw new Error("Not implemented: CitationList");
}
