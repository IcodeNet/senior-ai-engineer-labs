// Client-side search over search-index.json. No external services: the index is a static file next to the pages.
// The index format ({ version, title, entries: [{ id, title, url, module, step, kind, text }] }) is shared with the
// Icode Workshop's in-app search, so keep it stable.
const form = document.querySelector("form.search");
if (form) {
  const input = form.querySelector("input[type=search]");
  const status = form.querySelector(".search-status");
  const list = form.querySelector(".search-results");
  const root = document.documentElement.dataset.root || "./";
  let entries;
  let loading;

  const load = () =>
    (loading ??= fetch(form.dataset.index)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((index) => (entries = index.entries))
      .catch((error) => {
        loading = undefined;
        throw error;
      }));

  const terms = (q) => q.toLowerCase().split(/\s+/).filter(Boolean);

  /** Score: every term must appear; title hits weigh most, then module and step, then body text. */
  function rank(query) {
    const words = terms(query);
    if (!words.length) return [];
    return entries
      .map((e) => {
        const title = e.title.toLowerCase();
        const meta = `${e.module} ${e.step}`.toLowerCase();
        const text = e.text.toLowerCase();
        let score = 0;
        for (const w of words) {
          if (title.includes(w)) score += 10;
          else if (meta.includes(w)) score += 4;
          else if (text.includes(w)) score += 1;
          else return null;
        }
        return { e, score };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score || a.e.title.localeCompare(b.e.title))
      .map((r) => r.e);
  }

  /** A snippet around the first match, with every term wrapped in <mark>, built from text nodes only. */
  function snippet(text, words) {
    const lower = text.toLowerCase();
    const at = Math.max(0, Math.min(...words.map((w) => lower.indexOf(w)).filter((i) => i >= 0)) - 60);
    const slice = (at ? "…" : "") + text.slice(at, at + 200) + (at + 200 < text.length ? "…" : "");
    const p = document.createElement("p");
    p.className = "result-snippet";
    const pattern = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
    for (const part of slice.split(pattern)) {
      if (!part) continue;
      if (words.includes(part.toLowerCase())) {
        const mark = document.createElement("mark");
        mark.textContent = part;
        p.append(mark);
      } else p.append(document.createTextNode(part));
    }
    return p;
  }

  async function search() {
    const query = input.value.trim();
    list.replaceChildren();
    if (!query) {
      list.hidden = true;
      status.textContent = "";
      return;
    }
    try {
      await load();
    } catch {
      status.textContent = "Search is unavailable right now.";
      return;
    }
    if (query !== input.value.trim()) return;
    const hits = rank(query);
    const words = terms(query);
    status.textContent = hits.length ? `${hits.length} ${hits.length === 1 ? "result" : "results"} for “${query}”` : `No results for “${query}”`;
    for (const e of hits.slice(0, 20)) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = root + e.url;
      a.textContent = e.step ? `${e.step} ${e.title}` : e.title;
      const meta = document.createElement("p");
      meta.className = "result-meta";
      meta.textContent = e.kind === "recap" ? `${e.module} · recap` : e.module || "Course page";
      li.append(a, meta, snippet(e.text, words));
      list.append(li);
    }
    list.hidden = hits.length === 0;
  }

  input.addEventListener("input", search);
  input.addEventListener("focus", () => load().catch(() => {}), { once: true });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    list.querySelector("a")?.click();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      input.value = "";
      search();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      list.querySelector("a")?.focus();
    }
  });
  list.addEventListener("keydown", (event) => {
    const links = [...list.querySelectorAll("a")];
    const i = links.indexOf(document.activeElement);
    if (event.key === "ArrowDown" && i >= 0) { event.preventDefault(); links[Math.min(i + 1, links.length - 1)].focus(); }
    if (event.key === "ArrowUp" && i >= 0) { event.preventDefault(); (i === 0 ? input : links[i - 1]).focus(); }
    if (event.key === "Escape") input.focus();
  });
  document.addEventListener("keydown", (event) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? "") || document.activeElement?.isContentEditable;
    if (event.key === "/" && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      input.focus();
    }
  });
  const q = new URLSearchParams(location.search).get("q");
  if (q) {
    input.value = q;
    search();
  }
}
