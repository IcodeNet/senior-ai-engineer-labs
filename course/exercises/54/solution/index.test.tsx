// @vitest-environment jsdom
import { afterEach, describe, test } from "vitest";
import assert from "node:assert/strict";
import { cleanup, render, screen, within } from "@testing-library/react";
import { AnswerText, CitationList, safeSourceUrl, splitAnswer, type Citation } from "./index.tsx";

afterEach(cleanup);
const FAQ = "https://support.northbank.example/faq";
const OD: Citation = { label: "S1", title: "Overdraft fees", sourceUri: `${FAQ}/overdraft-fees` };

describe("source URLs", () => {
  test("https links on an allow-listed host are kept, re-serialised", () => {
    assert.equal(safeSourceUrl(`${FAQ}/overdraft-fees`), `${FAQ}/overdraft-fees`);
    assert.equal(safeSourceUrl("HTTPS://SUPPORT.northbank.example/faq/a b"), `${FAQ.replace("/faq", "")}/faq/a%20b`);
  });

  test("dangerous or foreign URLs are refused", () => {
    for (const bad of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "http://support.northbank.example/faq",
      "https://support.northbank.example.evil.example/faq",
      "https://evil.example/support.northbank.example",
      "https://user:pass@support.northbank.example/faq",
      "https://support.northbank.example:8443/faq",
      "//support.northbank.example/faq",
      "not a url",
    ])
      assert.equal(safeSourceUrl(bad), null, bad);
  });
});

describe("splitting the answer", () => {
  test("cited markers become parts; unknown markers stay as text", () => {
    assert.deepEqual(splitAnswer("No fee [S1]. See [S9].", ["S1"]), [
      { kind: "text", text: "No fee " },
      { kind: "cite", label: "S1" },
      { kind: "text", text: ". See [S9]." },
    ]);
  });
});

describe("rendering the answer", () => {
  test("HTML in the answer is shown as text, never parsed", () => {
    const { container } = render(<AnswerText text={'<img src=x onerror="alert(1)">No fee [S1].'} citations={[OD]} />);
    assert.equal(container.querySelector("img"), null);
    assert.ok(container.textContent?.includes('<img src=x onerror="alert(1)">No fee'));
  });

  test("a citation marker is a link to its source in the list, with an accessible name", () => {
    render(<AnswerText text="There is no fee [S1]." citations={[OD]} />);
    const link = screen.getByRole("link", { name: "Source 1" });
    assert.equal(link.getAttribute("href"), "#cite-S1");
  });
});

describe("rendering the sources", () => {
  test("an allow-listed source opens in a new tab without an opener or referrer", () => {
    render(<CitationList citations={[OD]} />);
    const list = screen.getByRole("list");
    const link = within(list).getByRole("link", { name: "Overdraft fees" });
    assert.equal(link.getAttribute("href"), `${FAQ}/overdraft-fees`);
    assert.equal(link.getAttribute("target"), "_blank");
    assert.equal(link.getAttribute("rel"), "noopener noreferrer");
    assert.ok(screen.getByRole("heading", { name: "Sources" }));
    assert.equal(document.getElementById("cite-S1")?.tagName, "LI");
  });

  test("a hostile or foreign source renders as text with no link", () => {
    render(<CitationList citations={[{ label: "S1", title: "Click me", sourceUri: "javascript:alert(1)" }, { label: "S2", title: "<b>Phish</b>", sourceUri: "https://evil.example/login" }]} />);
    assert.equal(screen.queryAllByRole("link").length, 0);
    assert.ok(screen.getByText("<b>Phish</b>", { exact: false }));
    assert.equal(document.querySelector("b"), null);
    assert.equal(screen.getAllByText(/link not shown/).length, 2);
  });

  test("no citations render nothing", () => {
    const { container } = render(<CitationList citations={[]} />);
    assert.equal(container.innerHTML, "");
  });
});
