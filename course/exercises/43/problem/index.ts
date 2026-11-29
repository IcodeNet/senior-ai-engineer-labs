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
  // TODO: lower-case, replace anything but letters, digits and whitespace with a space, collapse whitespace, trim.
  throw new Error("Not implemented: normaliseQuestion");
}

/** Every problem with the set as it stands, or an empty list. */
export function validateSet(items: LabelledItem[], asOf: string): string[] {
  // TODO: per item, in this order: duplicate id; empty question or same normalised question as an earlier item; no group;
  // TODO: each grade an integer 0-3 and on a governedSlugs(asOf) answer; answerable needs a grade above 0, unanswerable must have none.
  // TODO: Messages: "<id>: duplicate id", "<id>: same question as <id>", "<id>: empty question", "<id>: no intent group",
  // TODO: "<id>: grade for <slug> must be an integer from 0 to 3", "<id>: <slug> is not an approved, in-date answer",
  // TODO: "<id>: answerable but no relevant answer is labelled", "<id>: unanswerable but has relevant labels".
  throw new Error("Not implemented: validateSet");
}

/** Governed answers that no answerable question points at: blind spots of the set. */
export function uncovered(items: LabelledItem[], asOf: string): string[] {
  // TODO: governed slugs that no item grades above 0, sorted.
  throw new Error("Not implemented: uncovered");
}

/** FNV-1a, 32 bits: a stable hash so the same seed always gives the same split on every machine. */
export function fnv1a(text: string): number {
  // TODO: FNV-1a over the UTF-8 bytes: start 0x811c9dc5; per byte hash = Math.imul(hash ^ byte, 0x01000193) >>> 0.
  throw new Error("Not implemented: fnv1a");
}

/** Split by intent group, never by item, so no paraphrase of a held-out question is in the development set. */
export function splitSet(items: LabelledItem[], options: { heldOutShare: number; seed: string }): { dev: LabelledItem[]; heldOut: LabelledItem[] } {
  // TODO: share strictly between 0 and 1, a non-empty seed; an item is held out when fnv1a(seed + ":" + group) / 2^32 < share.
  throw new Error("Not implemented: splitSet");
}

const words = (q: string) => new Set(normaliseQuestion(q).split(" ").filter(Boolean));
/** Jaccard similarity of the two questions' word sets. */
export function jaccard(a: string, b: string): number {
  // TODO: shared words / all words of the two normalised questions (0 when both are empty).
  throw new Error("Not implemented: jaccard");
}

/** Ways the development set can leak into the held-out set. */
export function leakage(dev: LabelledItem[], heldOut: LabelledItem[], nearDuplicate = 0.8): string[] {
  // TODO: for each held-out item against each dev item: "<id>: in both sets" (same id), else "<id>: shares group <g> with <devId>",
  // TODO: else "<id>: near-duplicate of <devId>" when jaccard >= nearDuplicate.
  throw new Error("Not implemented: leakage");
}

/** Cohen's kappa for two judges' binary relevance calls on the same items: agreement beyond chance. */
export function cohenKappa(a: boolean[], b: boolean[]): number {
  // TODO: equal, non-empty lists; (observed agreement - chance agreement) / (1 - chance); 1 when chance is 1.
  throw new Error("Not implemented: cohenKappa");
}
