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
  const [question, setQuestion] = useState("");
  const [state, dispatch] = useReducer(reduceAnswer, INITIAL);
  const lastQuestion = useRef("");
  const controller = useRef<AbortController | null>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const busy = state.phase === "loading" || state.phase === "streaming";
  const trimmed = question.trim();

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (state.phase === "answered" || state.phase === "abstained") resultHeading.current?.focus();
  }, [state.phase]);

  const ask = (text: string) => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    lastQuestion.current = text;
    dispatch({ type: "start" });
    void streamAnswer(fetchFn, url, text, (event) => {
      if (!current.signal.aborted) dispatch(event);
    }, current.signal);
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (trimmed && trimmed.length <= MAX_QUESTION && !busy) ask(trimmed);
  };

  return (
    <main aria-labelledby="faq-title">
      <h1 id="faq-title">Northbank Support</h1>
      <form onSubmit={onSubmit}>
        <label htmlFor="question">Ask a question</label>
        <textarea id="question" value={question} maxLength={MAX_QUESTION} aria-describedby="question-hint" onChange={(e) => setQuestion(e.target.value)} />
        <p id="question-hint">Answers come only from Northbank's approved help pages, with sources. Up to {MAX_QUESTION} characters.</p>
        <button type="submit" disabled={busy || trimmed === ""}>
          {busy ? "Answering…" : "Ask"}
        </button>
      </form>

      <div role="status" aria-live="polite">
        {state.phase === "loading" ? STAGE_TEXT[state.stage ?? "retrieving"] : ""}
      </div>

      {state.phase === "error" && (
        <div role="alert">
          <p>{state.error}</p>
          <button type="button" onClick={() => ask(lastQuestion.current)}>
            Try again
          </button>
        </div>
      )}

      {(state.phase === "streaming" || state.phase === "answered") && (
        <section aria-labelledby="answer-heading" aria-busy={state.phase === "streaming"}>
          <h2 id="answer-heading" tabIndex={-1} ref={resultHeading}>
            Answer
          </h2>
          <AnswerText text={state.text} citations={state.phase === "answered" ? state.citations : []} />
          {state.phase === "answered" && <CitationList citations={state.citations} />}
        </section>
      )}

      {state.phase === "abstained" && (
        <section aria-labelledby="idk-heading">
          <h2 id="idk-heading" tabIndex={-1} ref={resultHeading}>
            No approved answer found
          </h2>
          <p>{state.text}</p>
          <p>Try rephrasing your question, or contact Northbank Support.</p>
        </section>
      )}
    </main>
  );
}
