// Tests for the course website generator: every step renders, internal links resolve, answers stay collapsed, the
// markdown and question parsers handle what the lessons use, the search index is complete, and the site's tokens
// match the Icode engine's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { ROOT, SEARCH_INDEX_VERSION, buildSite, loadCourse, paidModules, parseQuestion, renderInline, renderMarkdown } from "./build-site.mjs";

const out = mkdtempSync(join(tmpdir(), "course-site-"));
const linksFile = join(out, "..", `${posix.basename(out)}-links.md`);
const built = buildSite({ out, linksFile });
const html = (page) => readFileSync(join(out, page), "utf8");
const allPages = () => {
  const pages = [];
  const walk = (dir, prefix = "") => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      if (name.isDirectory()) walk(join(dir, name.name), `${prefix}${name.name}/`);
      else if (name.name.endsWith(".html")) pages.push(`${prefix}${name.name}`);
    }
  };
  walk(out);
  return pages;
};

test("every step in course.json has a page with its title and module-relative number", () => {
  const course = JSON.parse(readFileSync(join(ROOT, "course/course.json"), "utf8"));
  const ids = course.modules.flatMap((m) => m.exercises.flatMap((e) => e.steps));
  assert.equal(built.course.steps.length, ids.length);
  for (const step of built.course.steps) {
    assert.ok(existsSync(join(out, step.page)), `${step.num} has no page`);
    const page = html(step.page);
    assert.match(page, new RegExp(`Step ${step.num.replace(".", "\\.")} ·`), `${step.page} shows its step number`);
    assert.ok(page.includes("<h1>"), `${step.page} has a title`);
  }
  assert.deepEqual(built.course.steps.map((s) => s.id), ids);
  assert.ok(built.course.steps.some((s) => s.num === "A3.9" && s.isRecap));
  for (const page of ["index.html", "learn-path.html", "azure-setup.html", "404.html"]) assert.ok(existsSync(join(out, page)), page);
});

test("the landing page has the outline, tracks, AI-103 table, Get started and the Codespaces button", () => {
  const home = html("index.html");
  for (const m of built.course.modules) assert.ok(home.includes(`id="module-${m.number.toLowerCase()}"`), `module ${m.number} in the outline`);
  for (const s of built.course.steps) assert.ok(home.includes(`href="${s.page}"`), `${s.num} linked from the outline`);
  assert.match(home, /<h2 id="tracks">Tracks<\/h2>/);
  assert.match(home, /\.NET \(C#\)/);
  assert.match(home, /<h2 id="ai-103">AI-103 skills/);
  assert.match(home, /npm run setup/);
  assert.match(home, /npm start/);
  assert.match(home, /codespaces\.new\/IcodeNet\/senior-ai-engineer-labs/);
  assert.match(home, /runs in the <a href="https:\/\/github\.com\/IcodeNet\/Icode-workshop"/);
});

test("internal links and anchors resolve, and every page's assets exist", () => {
  const broken = [];
  const ids = new Map();
  const idsOf = (page) => {
    if (!ids.has(page)) ids.set(page, new Set([...html(page).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])));
    return ids.get(page);
  };
  for (const page of allPages()) {
    for (const [, attr] of html(page).matchAll(/\s(?:href|src)="([^"]+)"/g)) {
      if (/^(https?:|mailto:)/.test(attr)) continue;
      const [path, hash] = attr.split("#");
      const target = path ? posix.normalize(posix.join(posix.dirname(page), path)) : page;
      if (!existsSync(join(out, target))) { broken.push(`${page} → ${attr}`); continue; }
      if (hash && target.endsWith(".html") && !idsOf(target).has(hash)) broken.push(`${page} → ${attr} (no #${hash})`);
    }
  }
  assert.deepEqual(broken, []);
});

test("no answer is visible unless its <details> is expanded", () => {
  let questions = 0;
  for (const step of built.course.steps) questions += (step.readme.match(/^```question\s*$/gm) ?? []).length;
  let rendered = 0;
  for (const page of allPages()) {
    const text = html(page);
    const details = [...text.matchAll(/<details class="q-answer"([^>]*)>([\s\S]*?)<\/details>/g)];
    rendered += details.length;
    for (const d of details) assert.equal(d[1], "", `${page}: an answer is open by default`);
    const outside = text.replace(/<details class="q-answer"[^>]*>[\s\S]*?<\/details>/g, "");
    assert.ok(!outside.includes("<strong>Answer:</strong>"), `${page}: an answer is outside <details>`);
  }
  assert.equal(rendered, questions);
});

test("the hands-on becomes a note about the workshop, and paid modules carry a cost notice", () => {
  const lesson = built.course.steps.find((s) => s.num === "1.2");
  assert.match(html(lesson.page), /The hands-on runs locally in the Icode Workshop/);
  assert.doesNotMatch(html(lesson.page), /Implement in `index\.ts`|Implement in <code>index\.ts<\/code>/);
  const paid = paidModules(readFileSync(join(ROOT, "course/exercises/01/README.md"), "utf8"));
  assert.deepEqual([...paid.keys()].sort(), ["10", "3", "4", "5", "6", "8"]);
  for (const step of built.course.steps) {
    const notice = /class="callout callout-cost"/.test(html(step.page));
    assert.equal(notice, paid.has(step.module.number), `${step.num} cost notice`);
  }
});

test("relative links to course files become site pages or GitHub URLs, never dead relative paths", () => {
  const setup = built.course.steps.find((s) => s.readme.includes("](../../azure-setup.md"));
  if (setup) assert.match(html(setup.page), /href="\.\.\/azure-setup\.html/);
  for (const page of allPages()) assert.doesNotMatch(html(page), /href="[^"h#][^"]*\.md(#[^"]*)?"/, `${page} links to raw markdown`);
});

test("the search index lists every page with plain text, in the shared format", () => {
  const index = JSON.parse(html("search-index.json"));
  assert.equal(index.version, SEARCH_INDEX_VERSION);
  assert.equal(index.entries.length, built.course.steps.length + 3);
  for (const e of index.entries) {
    assert.deepEqual(Object.keys(e).sort(), ["id", "kind", "module", "step", "text", "title", "url"]);
    assert.ok(existsSync(join(out, e.url)), e.url);
    assert.doesNotMatch(e.text, /<(details|summary|section|aside|h[1-6])\b|class="(q-|callout|badge)/, `${e.url} text has the site's HTML`);
    assert.ok(e.text.length > 200, `${e.url} has text`);
  }
  assert.ok(index.entries.some((e) => e.kind === "recap" && e.step === "10.6"));
  for (const page of allPages()) assert.match(html(page), /<input id="site-search"[^>]*type="search"/);
});

test("external links are listed for the link-health check", () => {
  const listed = readFileSync(linksFile, "utf8");
  assert.ok(built.links.length > 100);
  for (const l of built.links.slice(0, 20)) assert.ok(listed.includes(`](${l.url})`));
});

test("inline markdown escapes HTML and renders code, links and emphasis", () => {
  assert.equal(renderInline("<script>x</script> & `a<b>` **bold** *em* [t](https://e.x)"), '&lt;script&gt;x&lt;/script&gt; &amp; <code>a&lt;b&gt;</code> <strong>bold</strong> <em>em</em> <a href="https://e.x" rel="noopener">t</a>');
  assert.equal(renderInline("a snake_case_name stays"), "a snake_case_name stays");
});

test("block markdown renders nested lists, tables, callouts and fences", () => {
  const md = "- one\n  - nested\n- two\n\n| a | b |\n|---|--:|\n| 1 | 2 |\n\n> [!TIP]\n> **Tip** text\n\n```json\n{\"a\": 1}\n```\n";
  const out = renderMarkdown(md);
  assert.match(out, /<ul><li>one\s*<ul><li>nested<\/li><\/ul><\/li><li>two<\/li><\/ul>/);
  assert.match(out, /<th scope="col">a<\/th>.*<td style="text-align:right">2<\/td>/s);
  assert.match(out, /<aside class="callout callout-tip" aria-label="Tip"><p><strong>Tip<\/strong> text<\/p><\/aside>/);
  assert.match(out, /<pre tabindex="0"><code class="language-json">\{&quot;a&quot;: 1\}<\/code><\/pre>/);
});

test("question blocks parse the same as a full YAML parser", () => {
  const require = createRequire(join(ROOT, "agent-factory/package.json"));
  let YAML;
  try { YAML = require("yaml"); } catch { return; }
  let checked = 0;
  for (const step of loadCourse().steps)
    for (const [, block] of step.readme.matchAll(/^```question\n([\s\S]*?)^```$/gm)) {
      assert.deepEqual(parseQuestion(block), YAML.parse(block), `${step.num}: ${block.slice(0, 60)}`);
      checked++;
    }
  assert.ok(checked > 300);
});

test("the site's tokens match the Icode engine's tokens", () => {
  const engine = join(ROOT, "course/.icode/engine/packages/web/src");
  if (!existsSync(join(engine, "tokens.css"))) return;
  const vars = (css) => new Map([...css.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const site = readFileSync(join(ROOT, "scripts/site/tokens.css"), "utf8");
  const [light, dark] = site.split("@media (prefers-color-scheme: dark)").map(vars);
  const block = (src, selector) => {
    const found = new Map();
    for (const m of src.matchAll(new RegExp(`^${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([\\s\\S]*?)^\\}`, "gm"))) for (const [k, v] of vars(m[1])) found.set(k, v);
    return found;
  };
  const tokens = readFileSync(join(engine, "tokens.css"), "utf8");
  const styles = readFileSync(join(engine, "styles.css"), "utf8");
  const engineBase = block(tokens, ":root,\n.app");
  const engineDark = new Map([...block(styles, ".app"), ...block(tokens, ".app")]);
  const engineLight = new Map([...block(styles, ".app.theme-light"), ...block(tokens, ".app.theme-light")]);
  for (const [k, v] of light) assert.equal(v, engineBase.get(k) ?? engineLight.get(k), `light ${k}`);
  for (const [k, v] of dark) assert.equal(v, engineDark.get(k), `dark ${k}`);
});
