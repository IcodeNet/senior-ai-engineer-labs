#!/usr/bin/env node
// The public, read-only course website: a landing page, one page per lesson and recap, the Microsoft Learn path and
// the Azure set-up page, rendered from the course's own markdown with no dependencies. The hands-on stays in the Icode
// Workshop, on the learner's machine or in a Codespace.
//
// Usage:
//   node scripts/build-site.mjs                      writes site/
//   node scripts/build-site.mjs --out dir            writes dir/
//   node scripts/build-site.mjs --links links.md     also lists every external link as markdown, for check-links.mjs
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const SITE_TITLE = "Azure AI Search for Apps and Agents";
export const REPO = "https://github.com/IcodeNet/senior-ai-engineer-labs";
export const CODESPACES = "https://codespaces.new/IcodeNet/senior-ai-engineer-labs?quickstart=1";
/** The search index format, shared with the Icode Workshop's in-app search. Bump it when an entry's shape changes. */
export const SEARCH_INDEX_VERSION = 1;

// ---------------------------------------------------------------- text helpers

export const escapeHtml = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A heading's id: lower case, words joined by hyphens, as GitHub does. */
export const slug = (text) =>
  String(text)
    .toLowerCase()
    .replace(/<[^>]*>/g, "")
    .replace(/[`*_]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s/g, "-");

/** Visible text of rendered HTML, for the search index. */
export const textOf = (html) =>
  html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

// ---------------------------------------------------------------- question blocks

/** Unquote one YAML scalar: JSON double quotes, YAML single quotes ('' is a quote) or plain text. */
function scalar(value) {
  const v = value.trim();
  if (v.startsWith('"')) return JSON.parse(v);
  if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

/**
 * The YAML subset the course's `question` blocks use: top-level `key: value` pairs, folded (`>`, `>-`) and literal
 * (`|`, `|-`) blocks, plain values continued on indented lines, and `- item` lists.
 */
export function parseQuestion(source) {
  const lines = source.replace(/\r/g, "").split("\n");
  const out = {};
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z]+):(?:\s+(.*))?$/.exec(lines[i]);
    if (!m) continue;
    const [, key, rest = ""] = m;
    const body = [];
    while (i + 1 < lines.length && (/^\s/.test(lines[i + 1]) || lines[i + 1] === "")) body.push(lines[++i]);
    while (body.length && body.at(-1).trim() === "") body.pop();
    if (/^[>|][-+]?$/.test(rest.trim())) {
      const literal = rest.trim().startsWith("|");
      const indent = Math.min(...body.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length));
      const text = body.map((l) => l.slice(indent));
      out[key] = literal
        ? text.join("\n")
        : text.join("\n").replace(/([^\n])\n(?=[^\n])/g, "$1 ").replace(/\n\n/g, "\n");
    } else if (rest.trim() === "" && body.some((l) => /^\s*- /.test(l))) {
      out[key] = [];
      for (const l of body) {
        const item = /^\s*- (.*)$/.exec(l);
        if (item) out[key].push(scalar(item[1]));
        else if (l.trim() && out[key].length) out[key][out[key].length - 1] += " " + l.trim();
      }
    } else {
      out[key] = [scalar(rest), ...body.map((l) => l.trim())].filter((s) => s !== "").join(" ");
    }
  }
  return out;
}

// ---------------------------------------------------------------- markdown

/**
 * Inline markdown: code spans, links, autolinks, bold and italic. Everything else is escaped, so lesson text can't
 * inject HTML. `link(href)` returns the rewritten href and whether it is external.
 */
export function renderInline(text, link = (href) => ({ href, external: /^https?:/.test(href) })) {
  const codes = [];
  let s = String(text).replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, __, code) => {
    codes.push(`<code>${escapeHtml(code.trim() === "" ? code : code.replace(/^ (.*) $/, "$1"))}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  const anchors = [];
  const anchor = (label, href) => {
    const target = link(href);
    const rel = target.external ? ' rel="noopener"' : "";
    anchors.push(`<a href="${escapeHtml(target.href)}"${rel}>${label}</a>`);
    return `\u0001${anchors.length - 1}\u0001`;
  };
  s = s.replace(/!?\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, label, href) => anchor(inlineMarks(escapeHtml(label)), href));
  s = s.replace(/<(https?:\/\/[^>\s]+)>/g, (_, href) => anchor(escapeHtml(href), href));
  s = inlineMarks(escapeHtml(s));
  s = s.replace(/\u0001(\d+)\u0001/g, (_, i) => anchors[i]);
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[i]);
}

function inlineMarks(s) {
  return s
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?!\w)/g, "$1<em>$2</em>")
    .replace(/(^|[^\w])_(?=\S)([^_]*?\S)_(?!\w)/g, "$1<em>$2</em>");
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const CALLOUTS = { TIP: "Tip", NOTE: "Note", IMPORTANT: "Important", WARNING: "Warning", CAUTION: "Caution" };

/**
 * Block markdown: headings (with ids), paragraphs, fenced code, `question` blocks, tables, block quotes and callouts,
 * nested lists and rules. `ctx.question(data)` renders a question block; `ctx.link` rewrites hrefs.
 */
export function renderMarkdown(markdown, ctx = {}) {
  const lines = markdown.replace(/\r/g, "").replace(/<!--[\s\S]*?-->/g, "").split("\n");
  return renderBlocks(lines, { headings: [], ...ctx });
}

function renderBlocks(lines, ctx) {
  const out = [];
  const inline = (t) => renderInline(t, ctx.link);
  let i = 0;
  const blank = (l) => l === undefined || l.trim() === "";
  while (i < lines.length) {
    const line = lines[i];
    if (blank(line)) { i++; continue; }

    const fence = /^(\s*)(`{3,})\s*([\w-]*)\s*$/.exec(line);
    if (fence) {
      const [, indent, ticks, lang] = fence;
      const body = [];
      i++;
      while (i < lines.length && !new RegExp(`^\\s*${ticks}\\s*$`).test(lines[i])) body.push(lines[i++].slice(indent.length));
      i++;
      if (lang === "question" && ctx.question) out.push(ctx.question(parseQuestion(body.join("\n"))));
      else out.push(`<pre tabindex="0"><code${lang ? ` class="language-${escapeHtml(lang)}"` : ""}>${escapeHtml(body.join("\n"))}</code></pre>`);
      continue;
    }

    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const text = heading[2];
      let id = slug(text);
      const seen = ctx.headings.filter((h) => h === id || h.startsWith(`${id}-`)).length;
      if (seen) id = `${id}-${seen}`;
      ctx.headings.push(id);
      out.push(`<h${level} id="${id}">${inline(text)}</h${level}>`);
      i++;
      continue;
    }

    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push("<hr>"); i++; continue; }

    if (/^\s*\|/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? "")) {
      const cells = (l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
      const head = cells(line);
      const align = cells(lines[i + 1]).map((c) => (c.endsWith(":") ? (c.startsWith(":") ? "center" : "right") : ""));
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
      const style = (k) => (align[k] ? ` style="text-align:${align[k]}"` : "");
      out.push(
        `<div class="table" role="region" tabindex="0" aria-label="${escapeHtml(textOf(inline(head.join(", "))).slice(0, 80))}"><table>` +
          `<thead><tr>${head.map((c, k) => `<th scope="col"${style(k)}>${inline(c)}</th>`).join("")}</tr></thead>` +
          `<tbody>${rows.map((r) => `<tr>${r.map((c, k) => `<td${style(k)}>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`,
      );
      continue;
    }

    if (/^\s*>/.test(line)) {
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*> ?/, ""));
      const callout = /^\[!(\w+)\]\s*$/.exec(body[0] ?? "");
      if (callout && CALLOUTS[callout[1].toUpperCase()]) {
        const kind = callout[1].toLowerCase();
        out.push(`<aside class="callout callout-${kind}" aria-label="${CALLOUTS[callout[1].toUpperCase()]}">${renderBlocks(body.slice(1), ctx)}</aside>`);
      } else out.push(`<blockquote>${renderBlocks(body, ctx)}</blockquote>`);
      continue;
    }

    const item = LIST_ITEM.exec(line);
    if (item) {
      const base = item[1].length;
      const ordered = /\d/.test(item[2]);
      const items = [];
      while (i < lines.length) {
        const m = LIST_ITEM.exec(lines[i]);
        if (m && m[1].length === base && /\d/.test(m[2]) === ordered) {
          const width = m[1].length + m[2].length + 1;
          const content = [m[3]];
          i++;
          while (i < lines.length) {
            const l = lines[i];
            const next = LIST_ITEM.exec(l);
            if (next && next[1].length <= base) break;
            if (blank(l)) {
              const following = lines.slice(i + 1).find((x) => !blank(x));
              if (!following || following.match(/^\s*/)[0].length <= base) break;
              content.push("");
              i++;
              continue;
            }
            const indent = l.match(/^\s*/)[0].length;
            if (indent <= base && !next && content.length && !blank(content.at(-1))) { content.push(l.trim()); i++; continue; }
            if (indent <= base) break;
            content.push(l.slice(Math.min(indent, width)));
            i++;
          }
          items.push(content);
          while (i < lines.length && blank(lines[i]) && LIST_ITEM.exec(lines.slice(i).find((x) => !blank(x)) ?? "")?.[1].length === base) i++;
        } else break;
      }
      const tag = ordered ? "ol" : "ul";
      const start = ordered && Number.parseInt(item[2], 10) !== 1 ? ` start="${Number.parseInt(item[2], 10)}"` : "";
      out.push(
        `<${tag}${start}>${items
          .map((content) => {
            const html = renderBlocks(content, ctx);
            const tight = !content.includes("") && /^<p>[\s\S]*?<\/p>/.test(html) ? html.replace(/^<p>([\s\S]*?)<\/p>/, "$1") : html;
            return `<li>${tight}</li>`;
          })
          .join("")}</${tag}>`,
      );
      continue;
    }

    const para = [];
    while (
      i < lines.length &&
      !blank(lines[i]) &&
      !/^(\s*`{3,}|#{1,6}\s|\s*>|\s*\|)/.test(lines[i]) &&
      !(para.length && LIST_ITEM.test(lines[i]))
    )
      para.push(lines[i++].trim());
    if (!para.length) { out.push(`<p>${inline(lines[i++].trim())}</p>`); continue; }
    out.push(`<p>${para.map(inline).join(" ")}</p>`);
  }
  return out.join("\n");
}

// ---------------------------------------------------------------- course model

/** The course: modules with their module-relative step numbers, titles and source folders, in course.json order. */
export function loadCourse(root = ROOT) {
  const course = JSON.parse(readFileSync(join(root, "course/course.json"), "utf8"));
  const dotnet = new Set(course.tracks?.find((t) => t.id === "dotnet")?.steps ?? []);
  const paid = paidModules(readFileSync(join(root, "course/exercises/01/README.md"), "utf8"));
  const modules = course.modules.map((m) => {
    const number = /^module-(\d+)/.exec(m.id) ? String(Number(/^module-(\d+)/.exec(m.id)[1])) : /^advanced-(a\d)/i.exec(m.id)[1].toUpperCase();
    const ids = m.exercises.flatMap((e) => e.steps);
    const steps = ids.map((id, k) => {
      const dir = join(root, "course/exercises", id);
      const readme = readFileSync(join(dir, "README.md"), "utf8");
      const lab = JSON.parse(readFileSync(join(dir, "lab.json"), "utf8"));
      const title = (/^#\s+(.*)$/m.exec(readme)?.[1] ?? lab.title).trim();
      const num = `${number}.${k + 1}`;
      return { id, num, title, readme, isRecap: lab.isRecap === true, dotnet: dotnet.has(id), page: `steps/${num.toLowerCase().replace(".", "-")}.html` };
    });
    return { id: m.id, number, title: m.title, name: m.title.replace(/^(Module \d+|Advanced A\d)\s*·\s*/, ""), steps, paid: paid.get(number) ?? null };
  });
  return { title: course.title, tracks: course.tracks ?? [], modules, steps: modules.flatMap((m) => m.steps.map((s) => ({ ...s, module: m }))) };
}

/** Paid modules, from the outline in step 0.1: "Module 3 … (paid: Azure …)" and "Module 4–6 … (paid: optional live tests)". */
export function paidModules(readme) {
  const paid = new Map();
  for (const m of readme.matchAll(/^Module (\d+)(?:[–-](\d+))?\s.*\((paid[^)]*)\)/gm)) {
    for (let n = Number(m[1]); n <= Number(m[2] ?? m[1]); n++) paid.set(String(n), m[3]);
  }
  return paid;
}

// ---------------------------------------------------------------- pages

const relTo = (fromPage, toPage) => posix.relative(posix.dirname(fromPage), toPage) || posix.basename(toPage);

/** A link rewriter for one source file rendered as one site page. External links are collected in `links`. */
function linker(root, sourceFile, page, pageFor, links, where) {
  return (href) => {
    if (/^(https?:|mailto:)/.test(href)) { links.push({ url: href, page: where }); return { href, external: true }; }
    if (href.startsWith("#")) return { href, external: false };
    const [path, hash = ""] = href.split("#");
    const target = posix.normalize(posix.join(posix.dirname(sourceFile), path));
    const sitePage = pageFor(target, hash);
    if (sitePage) return { href: relTo(page, sitePage.page) + (sitePage.hash ? `#${sitePage.hash}` : ""), external: false };
    const kind = existsSync(join(root, target)) && !/\.\w+$/.test(target) ? "tree" : "blob";
    const url = `${REPO}/${kind}/main/${target}${hash ? `#${hash}` : ""}`;
    links.push({ url, page: where });
    return { href: url, external: true };
  };
}

function layout({ title, page, body, description = "", nav = "" }) {
  const root = relTo(page, "index.html").replace(/index\.html$/, "") || "./";
  const asset = (f) => relTo(page, `assets/${f}`);
  return `<!doctype html>
<html lang="en" data-root="${root}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title === SITE_TITLE ? title : `${title} · ${SITE_TITLE}`)}</title>
${description ? `<meta name="description" content="${escapeHtml(description)}">` : ""}
<link rel="stylesheet" href="${asset("tokens.css")}">
<link rel="stylesheet" href="${asset("site.css")}">
<script type="module" src="${asset("search.js")}"></script>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="site-header">
  <a class="brand" href="${relTo(page, "index.html")}">${escapeHtml(SITE_TITLE)}</a>
  <nav aria-label="Site">
    <a href="${relTo(page, "index.html")}#outline">Modules</a>
    <a href="${relTo(page, "learn-path.html")}">Microsoft Learn path</a>
    <a href="${REPO}" rel="noopener">Source on GitHub</a>
  </nav>
  <form class="search" role="search" action="${relTo(page, "index.html")}" data-index="${relTo(page, "search-index.json")}">
    <label for="site-search">Search the course</label>
    <input id="site-search" name="q" type="search" autocomplete="off" placeholder="Search lessons (press /)" aria-describedby="site-search-hint" aria-controls="site-search-results">
    <span id="site-search-hint" class="visually-hidden">Press slash to search. Results appear below as you type.</span>
    <p class="search-status" role="status" aria-live="polite"></p>
    <ol id="site-search-results" class="search-results" hidden></ol>
  </form>
</header>
${nav}
<main id="main" tabindex="-1">
${body}
</main>
<footer class="site-footer">
  <p>This site is a read-only copy of the course. The hands-on runs in the <a href="https://github.com/IcodeNet/Icode-workshop" rel="noopener">Icode Workshop</a>, on your machine or in a Codespace. <a href="${REPO}" rel="noopener">Source and issues on GitHub</a>.</p>
</footer>
</body>
</html>
`;
}

function handsOnNote(step) {
  const tracks = step.dotnet ? "the TypeScript or the .NET (C#) track" : "the TypeScript track";
  return `<aside class="callout callout-local" aria-label="Hands-on">
<p><strong>The hands-on runs locally in the Icode Workshop.</strong> Open step ${escapeHtml(step.num)} in the workshop to write the code in ${tracks}, run its tests and see the reference solution. Start it on your machine (<code>cd course</code>, <code>npm run setup</code>, <code>npm start</code>) or <a href="${CODESPACES}" rel="noopener">in GitHub Codespaces</a>.${step.module.paid ? ` For the live Azure steps, follow <a href="../azure-setup.html">Set up Azure</a> first.` : ""}</p>
</aside>`;
}

function costNotice(module) {
  if (!module.paid) return "";
  const optional = /optional/.test(module.paid);
  return `<aside class="callout callout-cost" aria-label="Cost">
<p><strong>${optional ? "This module has optional live steps on Azure." : "This module creates real, billable Azure resources."}</strong> ${optional ? "Its live tests" : "Its live steps"} create resources that bill while they exist. Reading this page costs nothing; in the workshop, run <strong>Shut down Azure</strong> and then <strong>Verify cost is zero</strong> whenever you stop. Step 0.2 (Costs, setup and shutdown) explains the costs before anything is created.</p>
</aside>`;
}

/** One rendered question: the prompt and options are visible, the answer and explanation are inside a closed <details>. */
function questionRenderer(link, counter) {
  const inline = (t) => renderInline(t, link);
  return (q) => {
    const n = ++counter.n;
    const options = Array.isArray(q.options) ? `<ol class="q-options" type="A">${q.options.map((o) => `<li>${inline(o)}</li>`).join("")}</ol>` : "";
    const tag = q.source ? ` <span class="badge q-tag">${escapeHtml(q.source)}</span>` : "";
    return `<section class="question" aria-labelledby="q${n}">
<p class="q-prompt" id="q${n}"><span class="q-number">Question ${n}.</span>${tag} ${inline(q.prompt ?? "")}</p>
${options}
<details class="q-answer"><summary>Show the answer</summary>
<p><strong>Answer:</strong> ${inline(String(q.answer ?? ""))}</p>
${q.explanation ? `<p>${inline(q.explanation)}</p>` : ""}
</details>
</section>`;
  };
}

/** A lesson: everything in its README except the Hands-on section, which becomes a note about the workshop. */
function lessonBody(step, html) {
  const parts = html.split(/(?=<h2 id=")/);
  return parts
    .map((part) => (/^<h2 id="(hands-on|hands-on-1)"/.test(part) ? `<h2 id="hands-on">Hands-on</h2>\n${handsOnNote(step)}` : part))
    .join("\n");
}

/** Builds the site. Returns the pages written, the search index and every external link. */
export function buildSite({ root = ROOT, out = join(ROOT, "site"), linksFile } = {}) {
  const course = loadCourse(root);
  const home = readFileSync(join(root, "course/exercises/README.md"), "utf8");
  const pages = [];
  const links = [];
  const index = [];

  const byFolder = new Map(course.steps.map((s) => [s.id, s]));
  const learnStart = home.indexOf("## Your Microsoft Learn path");
  const pageFor = (target, hash) => {
    const step = /^course\/exercises\/(\d{2})(?:\/README\.md)?$/.exec(target);
    if (step && byFolder.has(step[1])) return { page: byFolder.get(step[1]).page, hash };
    if (target === "course/exercises/README.md" || target === "course/exercises") {
      return hash === "your-microsoft-learn-path" ? { page: "learn-path.html", hash: "" } : { page: hash.startsWith("ai-103") || hash.startsWith("the-path") || hash === "credentials" ? "learn-path.html" : "index.html", hash };
    }
    if (target === "course/azure-setup.md") return { page: "azure-setup.html", hash };
    return null;
  };

  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, "steps"), { recursive: true });
  mkdirSync(join(out, "assets"), { recursive: true });
  const write = (page, html) => {
    writeFileSync(join(out, page), html);
    pages.push(page);
  };

  // Lessons and recaps.
  course.steps.forEach((step, k) => {
    const source = `course/exercises/${step.id}/README.md`;
    const where = `${step.num} ${step.title}`;
    const link = linker(root, source, step.page, pageFor, links, where);
    const counter = { n: 0 };
    const rendered = renderMarkdown(step.readme.replace(/^#\s+.*\n/, ""), { link, question: questionRenderer(link, counter) });
    const prev = course.steps[k - 1];
    const next = course.steps[k + 1];
    const pager = `<nav class="pager" aria-label="Previous and next step">${
      prev ? `<a rel="prev" href="${relTo(step.page, prev.page)}"><span>Previous</span> ${escapeHtml(prev.num)} ${escapeHtml(prev.title)}</a>` : "<span></span>"
    }${next ? `<a rel="next" href="${relTo(step.page, next.page)}"><span>Next</span> ${escapeHtml(next.num)} ${escapeHtml(next.title)}</a>` : ""}</nav>`;
    const crumbs = `<nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="${relTo(step.page, "index.html")}">Home</a></li><li><a href="${relTo(step.page, "index.html")}#${moduleAnchor(step.module)}">${escapeHtml(step.module.title)}</a></li><li aria-current="page">${escapeHtml(step.num)}</li></ol></nav>`;
    const badges = [
      step.isRecap ? `<span class="badge">Module recap</span>` : "",
      step.dotnet ? `<span class="badge">TypeScript and .NET</span>` : `<span class="badge">TypeScript</span>`,
    ].join(" ");
    const body = `${crumbs}
<article class="lesson">
<header class="lesson-header"><p class="eyebrow">Step ${escapeHtml(step.num)} · ${escapeHtml(step.module.name)}</p><h1>${renderInline(step.title)}</h1><p class="badges">${badges}</p></header>
${costNotice(step.module)}
${step.isRecap ? rendered : lessonBody(step, rendered)}
</article>
${pager}`;
    write(step.page, layout({ title: `${step.num} ${step.title}`, page: step.page, body, description: `${step.module.title}, step ${step.num}: ${step.title}.` }));
    index.push({ id: step.id, title: step.title, url: step.page, module: step.module.title, step: step.num, kind: step.isRecap ? "recap" : "lesson", text: textOf(step.isRecap ? rendered : lessonBody(step, rendered)) });
  });

  // Your Microsoft Learn path.
  {
    const page = "learn-path.html";
    const link = linker(root, "course/exercises/README.md", page, pageFor, links, "Your Microsoft Learn path");
    const html = renderMarkdown(home.slice(learnStart).replace(/^##\s+Your Microsoft Learn path\s*\n/, ""), { link });
    write(page, layout({ title: "Your Microsoft Learn path", page, body: `<article class="lesson"><header class="lesson-header"><h1>Your Microsoft Learn path</h1></header>\n${html}</article>`, description: "Microsoft Learn training, credentials and the AI-103 skills, in course order." }));
    index.push({ id: "learn-path", title: "Your Microsoft Learn path", url: page, module: "", step: "", kind: "page", text: textOf(html) });
  }

  // Azure set-up.
  {
    const page = "azure-setup.html";
    const md = readFileSync(join(root, "course/azure-setup.md"), "utf8");
    const title = (/^#\s+(.*)$/m.exec(md)?.[1] ?? "Azure set-up").trim();
    const link = linker(root, "course/azure-setup.md", page, pageFor, links, title);
    const html = renderMarkdown(md.replace(/^#\s+.*\n/, ""), { link });
    write(page, layout({ title, page, body: `<article class="lesson"><header class="lesson-header"><h1>${renderInline(title)}</h1></header>\n${html}</article>` }));
    index.push({ id: "azure-setup", title, url: page, module: "", step: "", kind: "page", text: textOf(html) });
  }

  // Landing page.
  {
    const page = "index.html";
    const link = linker(root, "course/exercises/README.md", page, pageFor, links, "Home");
    const intro = renderMarkdown(home.slice(0, learnStart).replace(/^#\s+.*\n/, ""), { link });
    const ai103Start = home.indexOf("### AI-103 skills and where this course teaches them");
    const ai103 = renderMarkdown(home.slice(ai103Start).replace(/^###\s+.*\n/, "").split(/\n#{2,3}\s/)[0], { link, headings: ["ai-103"] });
    const outline = course.modules
      .map(
        (m) => `<section class="module" aria-labelledby="${moduleAnchor(m)}">
<h3 id="${moduleAnchor(m)}">${escapeHtml(m.title)}${m.paid ? ` <span class="badge badge-cost">${/optional/.test(m.paid) ? "optional live Azure steps" : "paid: Azure"}</span>` : ""}</h3>
<ol class="steps">${m.steps
          .map((s) => `<li><a href="${s.page}"><span class="num">${escapeHtml(s.num)}</span> ${renderInline(s.title)}</a>${s.dotnet ? ` <span class="badge" title="Also in the .NET track">.NET</span>` : ""}</li>`)
          .join("")}</ol>
</section>`,
      )
      .join("\n");
    const tracks = course.tracks.map((t) => `<li><strong>${escapeHtml(t.title)}</strong>: ${renderInline(t.description)}</li>`).join("");
    const body = `<section class="hero" aria-labelledby="title">
<h1 id="title">${escapeHtml(SITE_TITLE)}</h1>
<p class="lead">A hands-on course for senior engineers who build search, RAG and agents on Azure. You design, load, govern, evaluate and operate Azure AI Search, then put an API, a React app and an agent on top of it, with tests at every step.</p>
<p class="actions"><a class="button" href="${course.steps[0].page}">Start with step 0.1</a> <a class="button button-secondary" href="${CODESPACES}" rel="noopener"><img src="https://github.com/codespaces/badge.svg" alt="" width="186" height="32" class="codespaces-badge"> <span class="visually-hidden">Open in GitHub Codespaces</span></a></p>
</section>
<section aria-labelledby="who"><h2 id="who">Who it's for</h2>
<p>Engineers who already ship software and want to design the retrieval layer of an AI system properly: index design, chunking and embeddings, hybrid and semantic ranking, governance and security trimming, evaluation, grounded answers, agents and operations. Each lesson ends with interview-style check questions.</p></section>
<section aria-labelledby="build"><h2 id="build">What you build</h2>
${intro}
</section>
<section aria-labelledby="outline"><h2 id="outline">Modules</h2>
<p>Step numbers are module-relative, as the workshop shows them. Modules 0–2, 7, 9 and 11 and the advanced modules run entirely on your machine and cost nothing.</p>
${outline}
</section>
<section aria-labelledby="tracks"><h2 id="tracks">Tracks</h2>
<p>The lessons are shared; the hands-on code is per track.</p>
<ul>${tracks}</ul></section>
<section aria-labelledby="ai-103"><h2 id="ai-103">AI-103 skills and where this course teaches them</h2>
${ai103}
<p>For the full ordered path, the credentials and the Learn training beside each module, see <a href="learn-path.html">Your Microsoft Learn path</a>.</p></section>
<section aria-labelledby="get-started"><h2 id="get-started">Get started</h2>
<p>This site is read-only. The hands-on runs in the <a href="https://github.com/IcodeNet/Icode-workshop" rel="noopener">Icode Workshop</a>: you edit a starter, run its tests and compare with a reference solution. You need Node.js 22.13 or later and Git (and the .NET 8 SDK for the .NET track).</p>
<pre><code>git clone ${REPO}.git
cd senior-ai-engineer-labs/course
npm run setup   # the pinned Icode engine and the course dependencies
npm start       # opens the workshop at http://127.0.0.1:5173</code></pre>
<p>Choose the .NET track with <code>npm run track dotnet</code>. Or run everything in the cloud: <a href="${CODESPACES}" rel="noopener">open the repository in GitHub Codespaces</a>, which runs <code>npm run setup</code> for you.</p>
</section>`;
    write(page, layout({ title: SITE_TITLE, page, body, description: "A hands-on course on Azure AI Search for apps and agents: index design, retrieval, governance, evaluation, RAG, agents and operations." }));
    index.unshift({ id: "home", title: SITE_TITLE, url: page, module: "", step: "", kind: "page", text: textOf(body) });
  }

  // Assets and the search index.
  for (const f of ["tokens.css", "site.css", "search.js"]) copyFileSync(join(root, "scripts/site", f), join(out, "assets", f));
  writeFileSync(join(out, "search-index.json"), JSON.stringify({ version: SEARCH_INDEX_VERSION, title: SITE_TITLE, entries: index }));
  writeFileSync(join(out, ".nojekyll"), "");
  writeFileSync(join(out, "404.html"), layout({ title: "Page not found", page: "404.html", body: `<h1>Page not found</h1><p><a href="index.html">Go to the course home</a>.</p>` }));

  const unique = [...new Map(links.map((l) => [l.url, l])).values()];
  if (linksFile) writeFileSync(linksFile, unique.map((l) => `- [${l.page.replace(/[[\]]/g, "")}](${l.url})`).join("\n") + "\n");
  return { pages, index, links: unique, course };
}

const moduleAnchor = (m) => `module-${m.number.toLowerCase()}`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  const out = resolve(arg("--out") ?? join(ROOT, "site"));
  const linksFile = arg("--links") ? resolve(arg("--links")) : undefined;
  const { pages, index, links } = buildSite({ out, linksFile });
  console.log(`Built ${pages.length} pages and a search index of ${index.length} entries in ${relative(process.cwd(), out) || "."}; ${links.length} external links.`);
}
