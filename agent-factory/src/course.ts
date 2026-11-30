// Deterministic structural review of the Icode Workshop course, independent of the course's own acceptance script.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import type { Finding } from './policy.js';

const STEP = /^\d{2}$/;
const VARIANTS = ['problem', 'solution'] as const;
const STEP_ENTRIES = ['README.md', 'lab.json', 'problem', 'solution'];
/**
 * Modules whose lessons follow the step template: the foundation (Modules 0–11, registered as `module-NN-…`) and the
 * advanced modules A1–A3 (`advanced-a1-…` to `advanced-a3-…`).
 */
const FOUNDATION_MODULE = /^(module-\d{2}|advanced-a[1-3])(-|$)/;
export const TEMPLATE_SECTIONS = ['Concept', 'Theory', 'Check questions', 'Hands-on', 'Recap and next'];
const QUESTION_KEYS = new Set(['prompt', 'options', 'answer', 'explanation', 'source']);

function warn(rule: string, file: string, message: string): Finding {
  return { rule, severity: 'warning', file, message };
}

/** A structural error: the review fails, not just reports. Used where acceptance also fails hard. */
function error(rule: string, file: string, message: string): Finding {
  return { rule, severity: 'error', file, message };
}

function json(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter(name => !name.split(/[\\/]/).some(part => part === 'node_modules' || part.startsWith('.')))
    .filter(name => statSync(join(dir, name)).isFile())
    .map(name => name.split('\\').join('/'))
    .sort();
}

/** The outermost dot files and folders under `dir`, relative to it, skipping node_modules. */
function hiddenEntries(dir: string, prefix = ''): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.name === 'node_modules') continue;
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.name.startsWith('.')) found.push(path);
    else if (entry.isDirectory()) found.push(...hiddenEntries(dir, path));
  }
  return found;
}

type CourseConfig = { modules?: { id?: string; exercises?: { steps?: string[] }[] }[]; tracks?: { id?: unknown }[] };
const TRACK_ENTRIES = ['lab.json', 'problem', 'solution'];

/** A track's files, without the build outputs a .NET or other toolchain leaves behind. */
function trackFiles(dir: string): string[] {
  return files(dir).filter(name => !name.split('/').some(part => part === 'bin' || part === 'obj'));
}

/**
 * Track hands-on in `exercises/NN/tracks/<track>/`: a declared track, with only lab.json, problem/ and solution/, the
 * same files in both, and only the entry file different. The lesson stays shared in the step. Every finding here is an
 * error, so the review fails on it.
 */
function reviewTracks(base: string, rel: string, declared: Set<string>): Finding[] {
  const findings: Finding[] = [];
  for (const track of readdirSync(join(base, 'tracks')).sort()) {
    const dir = join(base, 'tracks', track);
    const where = `${rel}/tracks/${track}`;
    if (!declared.has(track)) {
      findings.push(error('course-track', where, `Track ${track} is not declared in course.json#tracks.`));
      continue;
    }
    for (const name of readdirSync(dir).sort())
      if (!TRACK_ENTRIES.includes(name)) findings.push(error('course-step-layout', `${where}/${name}`, `Unexpected ${name} in track hands-on; it contains only lab.json, problem/ and solution/.`));
    let entry: string | undefined;
    try {
      entry = (json(join(dir, 'lab.json')) as { entry?: string }).entry;
    } catch {
      findings.push(error('course-config', `${where}/lab.json`, 'Track lab.json is missing or not valid JSON.'));
      continue;
    }
    if (!entry) {
      findings.push(error('course-config', `${where}/lab.json`, 'Track lab.json must name its entry file.'));
      continue;
    }
    const [problem, solution] = VARIANTS.map(v => trackFiles(join(dir, v)));
    if (problem.join() !== solution.join()) findings.push(error('course-variant-parity', where, 'problem/ and solution/ must contain the same files.'));
    for (const name of solution.filter(n => n !== entry && problem.includes(n)))
      if (readFileSync(join(dir, 'problem', name), 'utf8') !== readFileSync(join(dir, 'solution', name), 'utf8'))
        findings.push(error('course-variant-parity', `${where}/problem/${name}`, `${name} differs between problem and solution; only ${entry} may differ.`));
    const read = (v: string) => (existsSync(join(dir, v, entry!)) ? readFileSync(join(dir, v, entry!), 'utf8') : '');
    const [starter, reference] = [read('problem'), read('solution')];
    if (!starter.includes('Not implemented')) findings.push(error('course-starter', `${where}/problem/${entry}`, 'Starter should fail on "Not implemented" errors, not on setup.'));
    if (/Not implemented|TODO/.test(reference)) findings.push(error('course-solution', `${where}/solution/${entry}`, 'Reference solution still contains a stub or TODO.'));
    if (starter !== '' && starter === reference) findings.push(error('course-starter', `${where}/problem/${entry}`, 'Starter is identical to the solution.'));
  }
  return findings;
}

/**
 * Steps the step-template rule applies to: every step of every foundation module (`module-NN-…`) and of Advanced A1–A3, Modules 0–11,
 * including the live Azure modules 3–6, 8 and 10 and the offline Modules 7, 9 and 11.
 */
export function foundationSteps(config: CourseConfig): string[] {
  return (config.modules ?? [])
    .filter(m => typeof m.id === 'string' && FOUNDATION_MODULE.test(m.id))
    .flatMap(m => (m.exercises ?? []).flatMap(e => e.steps ?? []));
}

export function reviewCourse(root: string): Finding[] {
  const course = join(root, 'course');
  const findings: Finding[] = [];
  if (!existsSync(join(course, 'course.json'))) return findings;
  const exercises = join(course, 'exercises');
  const onDisk = existsSync(exercises) ? readdirSync(exercises).filter(name => STEP.test(name)).sort() : [];

  let listed: string[] = [];
  let foundation = new Set<string>();
  let declared = new Set<string>();
  try {
    const config = json(join(course, 'course.json')) as CourseConfig;
    declared = new Set((config.tracks ?? []).map(t => t.id).filter((id): id is string => typeof id === 'string'));
    listed = (config.modules ?? []).flatMap(m => (m.exercises ?? []).flatMap(e => e.steps ?? []));
    foundation = new Set(foundationSteps(config));
  } catch {
    return [warn('course-config', 'course/course.json', 'course.json is not valid JSON.')];
  }
  const seen = new Set<string>();
  for (const id of listed) {
    if (seen.has(id)) findings.push(warn('course-step-registration', 'course/course.json', `Step ${id} is listed more than once.`));
    seen.add(id);
    if (!onDisk.includes(id)) findings.push(warn('course-step-registration', 'course/course.json', `Step ${id} is listed but course/exercises/${id} does not exist.`));
  }
  for (const id of onDisk)
    if (!seen.has(id)) findings.push(warn('course-step-registration', `course/exercises/${id}`, `Step ${id} exists but is not listed in course.json.`));
  // Recap steps are exempt: the advanced blocks have no spare IDs, so their recaps live in 95–97 and are listed last in
  // their modules (docs/course-step-map.md). reviewRecapFurtherReading still requires each recap to end its module.
  const ordered = listed.filter(id => !isRecapStep(exercises, id));
  if (ordered.join() !== [...ordered].sort().join())
    findings.push(warn('course-step-registration', 'course/course.json', 'Steps are not listed in ascending order.'));

  for (const id of onDisk) {
    const base = join(exercises, id);
    const rel = `course/exercises/${id}`;
    // Only the lesson, its config and the two variants belong in a step; node_modules is the only local artefact.
    for (const name of readdirSync(base).sort())
      if (!STEP_ENTRIES.includes(name) && name !== 'node_modules' && !name.startsWith('.') && !(name === 'tracks' && declared.size > 0))
        findings.push(warn('course-step-layout', `${rel}/${name}`, `Unexpected ${name} in a step; a step contains only lab.json, README.md, problem/ and solution/.`));
    // Dot entries anywhere in a step (outside node_modules) are flagged too: a hidden ".index.ts" or ".scratch/" would
    // otherwise slip past both this rule and variant parity. No step on main needs one, so there is no allowlist.
    if (declared.size > 0 && existsSync(join(base, 'tracks'))) findings.push(...reviewTracks(base, rel, declared));
    for (const path of hiddenEntries(base))
      findings.push(warn('course-step-layout', `${rel}/${path}`, `Unexpected hidden ${path} in a step; dot files and folders do not belong in a step.`));
    let entry = 'index.ts';
    let recap = false;
    try {
      const lab = json(join(base, 'lab.json')) as { entry?: string; testScript?: string; testArgs?: unknown; isRecap?: unknown };
      entry = lab.entry ?? entry;
      recap = lab.isRecap === true;
      if (recap) {
        if (lab.testScript !== undefined || lab.testArgs !== undefined)
          findings.push(error('course-recap', `${rel}/lab.json`, 'A recap step ("isRecap": true) has no tests: remove testScript and testArgs.'));
      } else if (lab.testScript !== 'test' || JSON.stringify(lab.testArgs) !== '["--run"]')
        findings.push(warn('course-test-runner', `${rel}/lab.json`, 'lab.json must run the Vitest package script: "testScript": "test", "testArgs": ["--run"].'));
    } catch {
      findings.push(warn('course-config', `${rel}/lab.json`, 'lab.json is missing or not valid JSON.'));
    }
    const readme = existsSync(join(base, 'README.md')) ? readFileSync(join(base, 'README.md'), 'utf8') : '';
    if (recap) {
      findings.push(...reviewRecap(readme, `${rel}/README.md`));
      const [problem, solution] = VARIANTS.map(v => files(join(base, v)));
      if (problem.join() !== entry || solution.join() !== entry)
        findings.push(error('course-recap', rel, `A recap step's problem/ and solution/ contain only ${entry}.`));
      else if (readFileSync(join(base, 'problem', entry), 'utf8') !== readFileSync(join(base, 'solution', entry), 'utf8'))
        findings.push(error('course-recap', `${rel}/problem/${entry}`, `${entry} must be the same in problem/ and solution/: a recap has nothing to solve.`));
      continue;
    }
    if (foundation.has(id)) findings.push(...reviewTemplate(readme, `${rel}/README.md`));
    else if (!/^# /.test(readme) || !/^## Interview question$/m.test(readme))
      findings.push(warn('course-lesson', `${rel}/README.md`, 'Lesson README needs a title and an "## Interview question" section.'));

    const [problem, solution] = VARIANTS.map(v => files(join(base, v)));
    if (problem.join() !== solution.join())
      findings.push(warn('course-variant-parity', rel, 'problem/ and solution/ must contain the same files.'));
    for (const name of solution.filter(n => n !== entry && problem.includes(n)))
      if (readFileSync(join(base, 'problem', name), 'utf8') !== readFileSync(join(base, 'solution', name), 'utf8'))
        findings.push(warn('course-variant-parity', `${rel}/problem/${name}`, `${name} differs between problem and solution; only ${entry} may differ.`));
    for (const variant of VARIANTS) {
      try {
        const pkg = json(join(base, variant, 'package.json')) as { scripts?: Record<string, string> };
        if (pkg.scripts?.test !== 'vitest')
          findings.push(warn('course-test-runner', `${rel}/${variant}/package.json`, 'The test script must be "vitest".'));
      } catch {
        findings.push(warn('course-test-runner', `${rel}/${variant}/package.json`, 'package.json is missing or not valid JSON.'));
      }
    }
    const starter = existsSync(join(base, 'problem', entry)) ? readFileSync(join(base, 'problem', entry), 'utf8') : '';
    const reference = existsSync(join(base, 'solution', entry)) ? readFileSync(join(base, 'solution', entry), 'utf8') : '';
    if (!starter.includes('Not implemented'))
      findings.push(warn('course-starter', `${rel}/problem/${entry}`, 'Starter should fail on "Not implemented" errors, not on setup.'));
    if (/Not implemented|TODO/.test(reference))
      findings.push(warn('course-solution', `${rel}/solution/${entry}`, 'Reference solution still contains a stub or TODO.'));
    if (starter !== '' && starter === reference)
      findings.push(warn('course-starter', `${rel}/problem/${entry}`, 'Starter is identical to the solution.'));
  }
  findings.push(...reviewRecapFurtherReading(exercises, json(join(course, 'course.json')) as CourseConfig));
  return findings;
}

const isRecapStep = (exercises: string, id: string) => {
  try {
    return (json(join(exercises, id, 'lab.json')) as { isRecap?: unknown }).isRecap === true;
  } catch {
    return false;
  }
};

/**
 * In a module that has a recap step, the recap is its last step, and it holds the module's Further reading: the other
 * steps have none.
 */
function reviewRecapFurtherReading(exercises: string, config: CourseConfig): Finding[] {
  const findings: Finding[] = [];
  for (const m of config.modules ?? []) {
    const steps = (m.exercises ?? []).flatMap(e => e.steps ?? []).filter(id => existsSync(join(exercises, id, 'README.md')));
    const recaps = steps.filter(id => isRecapStep(exercises, id));
    if (recaps.length === 0) continue;
    if (recaps.length > 1 || recaps[0] !== steps.at(-1))
      findings.push(error('course-recap', 'course/course.json', `${m.id ?? 'A module'} has one recap step, and it is the module's last step.`));
    for (const id of steps.filter(s => !recaps.includes(s)))
      if (/^## Further reading\s*$/m.test(readFileSync(join(exercises, id, 'README.md'), 'utf8')))
        findings.push(error('course-recap', `course/exercises/${id}/README.md`, "Further reading moves into the module's recap step."));
  }
  return findings;
}

/** A recap lesson: the fixed title, one section per step, optional 2–3 check questions, Further reading, no hands-on. */
export function reviewRecap(readme: string, file: string): Finding[] {
  const findings: Finding[] = [];
  if (!/^# Recap: what we learned\s*$/m.test(readme.split('\n')[0] ?? '')) findings.push(error('course-recap', file, 'A recap lesson is titled "# Recap: what we learned".'));
  if (!/^## What each step solved\s*$/m.test(readme)) findings.push(error('course-recap', file, 'A recap needs "## What each step solved", with the problem, our approach and the production answer per step.'));
  for (const label of ['The problem.', 'Our approach.', 'In production?'])
    if (!readme.includes(`**${label}**`)) findings.push(error('course-recap', file, `Each step in a recap states **${label}**`));
  if (!/^## Further reading\s*$/m.test(readme)) findings.push(error('course-recap', file, "A recap ends with the module's Further reading."));
  if (/^## Hands-on\s*$/m.test(readme)) findings.push(error('course-recap', file, 'A recap has no hands-on.'));
  const start = readme.search(/^## Check questions\s*$/m);
  if (start !== -1) {
    const rest = readme.slice(start).replace(/^## Check questions\s*$/m, '');
    const next = rest.search(/^## /m);
    const section = next === -1 ? rest : rest.slice(0, next);
    const blocks = [...section.matchAll(/^```question[ \t]*\n([\s\S]*?)^```[ \t]*$/gm)].map(m => m[1]);
    const valid = blocks.filter(b => questionProblems(b).length === 0).length;
    if (blocks.length < 2 || blocks.length > 3 || valid !== blocks.length)
      findings.push(warn('course-check-questions', file, `A recap's "## Check questions" has 2–3 valid \`question\` blocks; found ${valid} valid of ${blocks.length}.`));
  }
  return findings;
}

/** Problems with one fenced `question` block, or an empty list when it is valid. */
export function questionProblems(source: string): string[] {
  let data: unknown;
  try {
    data = parse(source);
  } catch (error) {
    return [`is not valid YAML (${(error as Error).message.split('\n')[0]})`];
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return ['must be a YAML mapping'];
  const q = data as Record<string, unknown>;
  const problems: string[] = [];
  for (const key of Object.keys(q)) if (!QUESTION_KEYS.has(key)) problems.push(`has an unknown key "${key}"`);
  for (const key of ['prompt', 'answer', 'explanation'])
    if (typeof q[key] !== 'string' || !(q[key] as string).trim()) problems.push(`needs a non-empty "${key}"`);
  if (q.options !== undefined) {
    const options = q.options;
    if (!Array.isArray(options) || options.length < 2 || !options.every(o => typeof o === 'string' && o.trim()))
      problems.push('"options" must list at least two non-empty strings');
    else if (new Set(options).size !== options.length) problems.push('"options" must not repeat');
    else if (typeof q.answer === 'string' && !options.includes(q.answer)) problems.push('"answer" must be one of the options, word for word');
  }
  if (q.source !== undefined && q.source !== 'handoff') problems.push('"source" may only be "handoff"');
  return problems;
}

/** Foundation lessons: the five template sections in order, and 3–5 valid `question` blocks under "Check questions". */
export function reviewTemplate(readme: string, file: string): Finding[] {
  const findings: Finding[] = [];
  if (!/^# /.test(readme)) findings.push(warn('course-lesson-template', file, 'Lesson README needs a "# " title.'));
  const headings = [...readme.matchAll(/^## (.+?)\s*$/gm)].map(m => m[1]);
  const positions = TEMPLATE_SECTIONS.map(s => headings.indexOf(s));
  const missing = TEMPLATE_SECTIONS.filter((_, i) => positions[i] === -1);
  if (missing.length) findings.push(warn('course-lesson-template', file, `Lesson is missing the step-template section(s): ${missing.map(s => `"## ${s}"`).join(', ')}.`));
  else if (positions.some((p, i) => i > 0 && p < positions[i - 1]))
    findings.push(warn('course-lesson-template', file, `Step-template sections must appear in order: ${TEMPLATE_SECTIONS.join(', ')}.`));
  const start = readme.search(/^## Check questions\s*$/m);
  if (start === -1) return findings;
  const rest = readme.slice(start).replace(/^## Check questions\s*$/m, '');
  const next = rest.search(/^## /m);
  const section = next === -1 ? rest : rest.slice(0, next);
  const blocks = [...section.matchAll(/^```question[ \t]*\n([\s\S]*?)^```[ \t]*$/gm)].map(m => m[1]);
  let valid = 0;
  blocks.forEach((block, i) => {
    const problems = questionProblems(block);
    if (problems.length) findings.push(warn('course-check-questions', file, `Check question ${i + 1} ${problems.join('; ')}.`));
    else valid++;
  });
  if (valid < 3 || blocks.length > 5)
    findings.push(warn('course-check-questions', file, `"## Check questions" needs 3–5 valid \`question\` blocks; found ${valid} valid of ${blocks.length}.`));
  return findings;
}
