// An offline answer service for tests and the preview: a fetch that streams canned, already-checked answers.
// You do not need to change this file.
import { encodeAnswerEvents, type AnswerResponse } from "./stream.ts";

const FAQ = "https://support.northbank.example/faq";
export const IDK = "I don't know based on Northbank's approved answers.";

/** Canned answers by keyword, as the step 50 API would return them after its checks. */
export function cannedAnswer(question: string): AnswerResponse {
  const q = question.toLowerCase();
  if (/overdraft|limit/.test(q))
    return {
      answer: "No. There is no fee for an unarranged overdraft: a payment that would take you past your limit is returned unpaid, free of charge [S1].",
      citations: [{ label: "S1", title: "Overdraft fees", sourceUri: `${FAQ}/overdraft-fees` }],
      abstained: false,
    };
  if (/card|stolen|lost/.test(q))
    return {
      answer: "Freeze your card in the app under Cards, then Freeze [S1]. To report it stolen, call 0800 000 0101 at any time [S2].",
      citations: [
        { label: "S1", title: "Lost or stolen card", sourceUri: `${FAQ}/card-lost-or-stolen` },
        { label: "S2", title: "Lost or stolen card", sourceUri: `${FAQ}/card-lost-or-stolen` },
      ],
      abstained: false,
    };
  return { answer: IDK, citations: [], abstained: true, reason: "no-results" };
}

/** A fetch that answers POST { question } with an NDJSON stream; delayMs spaces the lines out so streaming is visible. */
export function fakeAnswerFetch(options: { delayMs?: number; answer?: (q: string) => AnswerResponse } = {}): typeof fetch {
  const { delayMs = 0, answer = cannedAnswer } = options;
  return (async (_url: string | URL | Request, init?: RequestInit) => {
    const { question } = JSON.parse(String(init?.body ?? "{}")) as { question?: string };
    if (typeof question !== "string" || question.trim() === "" || question.length > 500) return new Response('{"error":"bad request"}', { status: 400 });
    const lines = encodeAnswerEvents(answer(question));
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        for (const line of lines) {
          if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
          controller.enqueue(encoder.encode(line));
        }
        controller.close();
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "application/x-ndjson" } });
  }) as typeof fetch;
}
