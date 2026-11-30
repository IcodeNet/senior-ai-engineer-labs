// Learner-facing text names steps the way the workshop shows them (step 3.1, steps 6.1–6.4), never by folder id.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Finding } from './policy.js';

const ITEM = String.raw`[A-Z]?\d+(?:\.\d+)?`;
const RANGE = String.raw`${ITEM}(?:\s*[–-]\s*${ITEM})?`;
/** A step keyword and the list that follows it: "step 17", "steps 3.1 and 18", "lessons 17, 23 or 3.2–3.4". */
const KEYWORD_LIST = new RegExp(String.raw`\b(?:steps?|lessons?)\s+(${RANGE}(?:\s*(?:,\s*and|,|and|or)\s*${RANGE})*)`, 'gi');
/** A bare folder-id list: a range of two-digit ids followed by more ids, such as "for 17–21, 23, 27". */
const BARE_ID_LIST = /\bfor\s+\d{2}\s*[–-]\s*\d{2}(?:\s*,\s*\d{2})+/i;

/** The folder ids in a line: one- or two-digit items in a list after a step keyword ("step 7", "step 17"), and bare id lists. */
export function folderIdsIn(line: string): string[] {
  const found: string[] = [];
  for (const m of line.matchAll(KEYWORD_LIST))
    for (const item of m[1].split(/\s*(?:[–-]|,|\band\b|\bor\b)\s*/))
      if (/^\d{1,2}$/.test(item.trim())) found.push(item.trim());
  const bare = BARE_ID_LIST.exec(line);
  if (bare) found.push(...(bare[0].match(/\d{2}/g) ?? []));
  return found;
}

/** Folder-id references: "step 17", "steps 20–21", "steps 3.1 and 18", "lesson 23", "for 17–21, 23", "Lab 03". */
export const FOLDER_ID_REFERENCES: { test: (line: string) => boolean; label: string }[] = [
  { test: line => folderIdsIn(line).length > 0, label: '"step NN" / "steps NN–NN" / "lesson NN" / a bare id list' },
  { test: line => /\blabs?\s+0\d\b/i.test(line), label: '"Lab 0N"' },
];

/**
 * Explicit exceptions, each with a reason. A line is skipped when its file matches and it contains `text`. Keep this
 * list short: a learner-facing file that maps folder ids belongs in contributor docs instead.
 */
export const FOLDER_ID_IGNORE: { file: string; text: string; reason: string }[] = [];

/** Learner-facing files: every lesson README, the course README, course pages and the repository README. */
export function learnerFacingFiles(root: string): string[] {
  const out = ['README.md', 'course/README.md'].filter(f => existsSync(join(root, f)));
  const course = join(root, 'course');
  if (existsSync(course)) out.push(...readdirSync(course).filter(n => n.endsWith('.md') && n !== 'README.md').map(n => `course/${n}`));
  const exercises = join(root, 'course', 'exercises');
  if (existsSync(exercises))
    for (const id of readdirSync(exercises).filter(n => /^\d{2}$/.test(n)).sort())
      if (existsSync(join(exercises, id, 'README.md'))) out.push(`course/exercises/${id}/README.md`);
  return out;
}

export function folderIdFindings(text: string, file: string, ignore = FOLDER_ID_IGNORE): Finding[] {
  const findings: Finding[] = [];
  text.split('\n').forEach((line, i) => {
    if (ignore.some(x => x.file === file && line.includes(x.text))) return;
    const hits = FOLDER_ID_REFERENCES.filter(p => p.test(line)).map(p => p.label);
    if (hits.length)
      findings.push({
        rule: 'folder-id-reference',
        severity: 'warning',
        file: `${file}:${i + 1}`,
        message: `Name steps by module number and title, as the workshop shows them (for example "step 3.7, Query the live index"), not by folder id (${hits.join(', ')}).`,
      });
  });
  return findings;
}

export function reviewFolderIdReferences(root: string): Finding[] {
  return learnerFacingFiles(root).flatMap(file => folderIdFindings(readFileSync(join(root, file), 'utf8'), file));
}
