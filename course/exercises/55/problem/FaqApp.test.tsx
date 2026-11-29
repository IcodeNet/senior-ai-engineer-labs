// @vitest-environment jsdom
import { afterEach, describe, test } from "vitest";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FaqApp, MAX_QUESTION } from "./FaqApp.tsx";
import { IDK, fakeAnswerFetch } from "./fake.ts";
import { encodeAnswerEvents } from "./stream.ts";

afterEach(cleanup);
const ask = (text: string) => {
  fireEvent.change(screen.getByLabelText("Ask a question"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
};
/** A fetch whose stream the test releases line by line. */
function heldFetch(lines: string[]) {
  let push!: (n: number) => void;
  const fetchFn = (async () => {
    const encoder = new TextEncoder();
    let i = 0;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (n) => {
          for (const end = i + n; i < end && i < lines.length; i++) controller.enqueue(encoder.encode(lines[i]));
          if (i >= lines.length) controller.close();
        };
      },
    });
    return new Response(body, { status: 200 });
  }) as typeof fetch;
  return { fetchFn, push: (n: number) => push(n) };
}

describe("asking and answering", () => {
  test("the question has a label and a hint, and Ask is disabled until there is text", () => {
    render(<FaqApp fetchFn={fakeAnswerFetch()} />);
    const box = screen.getByLabelText("Ask a question");
    assert.equal(box.getAttribute("maxlength"), String(MAX_QUESTION));
    assert.match(box.getAttribute("aria-describedby") ?? "", /question-hint/);
    assert.equal((screen.getByRole("button", { name: "Ask" }) as HTMLButtonElement).disabled, true);
    fireEvent.change(box, { target: { value: "  " } });
    assert.equal((screen.getByRole("button", { name: "Ask" }) as HTMLButtonElement).disabled, true);
  });

  test("an answer streams in, then shows its sources as safe links, and focus moves to it", async () => {
    render(<FaqApp fetchFn={fakeAnswerFetch()} />);
    ask("Is there a fee if a payment takes me over my overdraft limit?");
    const heading = await screen.findByRole("heading", { name: "Answer" });
    await screen.findByRole("heading", { name: "Sources" });
    assert.ok(screen.getByText(/returned unpaid, free of charge/));
    const source = screen.getByRole("link", { name: "Overdraft fees" });
    assert.equal(source.getAttribute("rel"), "noopener noreferrer");
    assert.ok(screen.getByRole("link", { name: "Source 1" }));
    await waitFor(() => assert.equal(document.activeElement, heading));
  });

  test("I don't know is its own result, with no sources and a next step", async () => {
    render(<FaqApp fetchFn={fakeAnswerFetch()} />);
    ask("Can I open a joint account online?");
    const heading = await screen.findByRole("heading", { name: "No approved answer found" });
    assert.ok(screen.getByText(IDK));
    assert.ok(screen.getByText(/Try rephrasing your question/));
    assert.equal(screen.queryByRole("heading", { name: "Sources" }), null);
    await waitFor(() => assert.equal(document.activeElement, heading));
  });
});

describe("loading and streaming states", () => {
  test("progress is announced in a polite live region and the button is disabled while answering", async () => {
    const { fetchFn, push } = heldFetch(encodeAnswerEvents(
      { answer: "No fee applies here [S1].", citations: [{ label: "S1", title: "Overdraft fees", sourceUri: "https://support.northbank.example/faq/overdraft-fees" }], abstained: false },
      2,
    ));
    render(<FaqApp fetchFn={fetchFn} />);
    ask("fee over limit");
    const status = screen.getByRole("status");
    assert.equal(status.getAttribute("aria-live"), "polite");
    await waitFor(() => assert.equal(status.textContent, "Searching approved answers…"));
    assert.equal((screen.getByRole("button", { name: "Answering…" }) as HTMLButtonElement).disabled, true);
    push(2);
    await waitFor(() => assert.equal(status.textContent, "Checking the answer against its sources…"));
    push(1);
    const section = (await screen.findByRole("heading", { name: "Answer" })).closest("section")!;
    assert.equal(section.getAttribute("aria-busy"), "true");
    assert.equal(screen.queryByRole("link", { name: "Source 1" }), null, "citation links appear only once the answer is complete");
    push(10);
    await screen.findByRole("heading", { name: "Sources" });
    assert.equal(section.getAttribute("aria-busy"), "false");
    assert.equal(status.textContent, "");
  });
});

describe("errors", () => {
  test("a failing service shows an alert with a friendly message and a retry that works", async () => {
    let calls = 0;
    const answering = fakeAnswerFetch();
    const flaky = (async (url: string, init?: RequestInit) => (++calls === 1 ? new Response("upstream: secret-host 401", { status: 502 }) : answering(url, init))) as typeof fetch;
    render(<FaqApp fetchFn={flaky} />);
    ask("overdraft fee");
    const alert = await screen.findByRole("alert");
    assert.match(alert.textContent ?? "", /unavailable/);
    assert.ok(!(alert.textContent ?? "").includes("secret-host"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { name: "Sources" });
    assert.equal(screen.queryByRole("alert"), null);
    assert.equal(calls, 2);
  });

  test("an interrupted stream is an error, not a half answer presented as complete", async () => {
    const { fetchFn, push } = heldFetch(encodeAnswerEvents({ answer: "No fee applies here [S1].", citations: [], abstained: false }).slice(0, 3));
    render(<FaqApp fetchFn={fetchFn} />);
    ask("fee");
    push(10);
    assert.match((await screen.findByRole("alert")).textContent ?? "", /interrupted/);
    assert.equal(screen.queryByRole("heading", { name: "Sources" }), null);
  });
});
