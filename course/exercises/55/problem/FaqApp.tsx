import { useEffect, useReducer, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AnswerText, CitationList } from "./citations.tsx";
import { INITIAL, reduceAnswer, streamAnswer } from "./stream.ts";

export const MAX_QUESTION = 500;
const STAGE_TEXT = { retrieving: "Searching approved answers…", checking: "Checking the answer against its sources…" } as const;

/**
 * The Northbank FAQ: ask a question, watch the checked answer stream in, read its sources. One live region announces
 * progress; errors use role="alert"; focus moves to the result when it is complete.
 */
export function FaqApp({ fetchFn, url = "/api/answer" }: { fetchFn: typeof fetch; url?: string }): ReactNode {
  // TODO: state: the question text and useReducer(reduceAnswer, INITIAL). Render <main aria-labelledby="faq-title"> with <h1 id="faq-title">
  // TODO: Northbank Support</h1>; a form with <label htmlFor="question">Ask a question</label>, a textarea (id question, maxLength
  // TODO: MAX_QUESTION, aria-describedby="question-hint"), the hint paragraph, and a submit button "Ask" ("Answering…" while busy),
  // TODO: disabled while loading or streaming or when the trimmed question is empty. On submit: abort any previous request, dispatch
  // TODO: start, and streamAnswer(fetchFn, url, question, dispatch-unless-aborted, signal). A role="status" aria-live="polite" div shows
  // TODO: STAGE_TEXT[stage] while loading. Errors: role="alert" with the message and a "Try again" button that re-asks the last
  // TODO: question. Streaming or answered: <section aria-labelledby="answer-heading" aria-busy={streaming}> with <h2 id="answer-heading"
  // TODO: tabIndex={-1}>Answer</h2>, AnswerText (citations only once answered) and CitationList when answered. Abstained: <h2>No approved
  // TODO: answer found</h2>, the answer text and "Try rephrasing your question, or contact Northbank Support." Focus the result heading
  // TODO: when the answer is complete; abort the request on unmount.
  throw new Error("Not implemented: FaqApp");
}
