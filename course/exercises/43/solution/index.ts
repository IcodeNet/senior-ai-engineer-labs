import { NORTHBANK } from "./northbank.ts";
import type { LabelledItem } from "./dataset.ts";

export const slugOf = (sourceUri: string) => sourceUri.slice(sourceUri.lastIndexOf("/") + 1);

/** The slugs a label may point at: approved and in date at asOf. Labels on anything else teach the system to leak. */
export function governedSlugs(asOf: string): Set<string> {
  const at = `${asOf}T00:00:00Z`;
  const ok = NORTHBANK.filter((s) => s.status === "approved" && `${s.effectiveDate}T00:00:00Z` <= at && (s.expiryDate === undefined || `${s.expiryDate}T00:00:00Z` >= at));
  return new Set(ok.map((s) => slugOf(s.sourceUri)));
}

/** Lower-case, punctuation removed, whitespace collapsed: two questions that differ only in form compare equal. */
export function normaliseQuestion(question: string): string {
  return question.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

/** Every problem with the set as it stands, or an empty list. */
export function validateSet(items: LabelledItem[], asOf: string): string[] {
  const problems: string[] = [];
  const governed = governedSlugs(asOf);
  const ids = new Set<string>();
  const questions = new Map<string, string>();
  for (const item of items) {
    if (ids.has(item.id)) problems.push(`${item.id}: duplicate id`);
    ids.add(item.id);
    const q = normaliseQuestion(item.question);
    if (q === "") problems.push(`${item.id}: empty question`);
    else if (questions.has(q)) problems.push(`${item.id}: same question as ${questions.get(q)}`);
    else questions.set(q, item.id);
    if (!item.group) problems.push(`${item.id}: no intent group`);
    for (const [slug, grade] of Object.entries(item.grades)) {
      if (!Number.isInteger(grade) || grade < 0 || grade > 3) problems.push(`${item.id}: grade for ${slug} must be an integer from 0 to 3`);
      if (!governed.has(slug)) problems.push(`${item.id}: ${slug} is not an approved, in-date answer`);
    }
    const positive = Object.values(item.grades).some((g) => g > 0);
    if (item.answerable && !positive) problems.push(`${item.id}: answerable but no relevant answer is labelled`);
    if (!item.answerable && positive) problems.push(`${item.id}: unanswerable but has relevant labels`);
  }
  return problems;
}

/** Governed answers that no answerable question points at: blind spots of the set. */
export function uncovered(items: LabelledItem[], asOf: string): string[] {
  const used = new Set(items.flatMap((i) => Object.keys(i.grades).filter((s) => i.grades[s] > 0)));
  return [...governedSlugs(asOf)].filter((s) => !used.has(s)).sort();
}

/** FNV-1a, 32 bits: a stable hash so the same seed always gives the same split on every machine. */
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return hash;
}

/** Split by intent group, never by item, so no paraphrase of a held-out question is in the development set. */
export function splitSet(items: LabelledItem[], options: { heldOutShare: number; seed: string }): { dev: LabelledItem[]; heldOut: LabelledItem[] } {
  const { heldOutShare, seed } = options;
  if (!(heldOutShare > 0 && heldOutShare < 1)) throw new RangeError("heldOutShare must be between 0 and 1");
  if (!seed) throw new Error("a seed is required, so the split is reproducible");
  const held = (item: LabelledItem) => fnv1a(`${seed}:${item.group}`) / 2 ** 32 < heldOutShare;
  return { dev: items.filter((i) => !held(i)), heldOut: items.filter(held) };
}

const words = (q: string) => new Set(normaliseQuestion(q).split(" ").filter(Boolean));
/** Jaccard similarity of the two questions' word sets. */
export function jaccard(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  const shared = [...x].filter((w) => y.has(w)).length;
  const union = new Set([...x, ...y]).size;
  return union === 0 ? 0 : shared / union;
}

/** Ways the development set can leak into the held-out set. */
export function leakage(dev: LabelledItem[], heldOut: LabelledItem[], nearDuplicate = 0.8): string[] {
  const problems: string[] = [];
  for (const h of heldOut) {
    for (const d of dev) {
      if (d.id === h.id) problems.push(`${h.id}: in both sets`);
      else if (d.group === h.group) problems.push(`${h.id}: shares group ${h.group} with ${d.id}`);
      else if (jaccard(d.question, h.question) >= nearDuplicate) problems.push(`${h.id}: near-duplicate of ${d.id}`);
    }
  }
  return problems;
}

/** Cohen's kappa for two judges' binary relevance calls on the same items: agreement beyond chance. */
export function cohenKappa(a: boolean[], b: boolean[]): number {
  if (a.length !== b.length || a.length === 0) throw new Error("both judges must label the same, non-empty list");
  const n = a.length;
  const agree = a.filter((x, i) => x === b[i]).length / n;
  const pa = a.filter(Boolean).length / n;
  const pb = b.filter(Boolean).length / n;
  const chance = pa * pb + (1 - pa) * (1 - pb);
  if (chance === 1) return 1;
  return (agree - chance) / (1 - chance);
}
