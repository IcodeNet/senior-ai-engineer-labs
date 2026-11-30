import { afterEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { foundationSteps, questionProblems, reviewCourse } from './course.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

const lab = { schemaVersion: 1, title: 'T', runtime: 'node', entry: 'index.ts', testScript: 'test', testArgs: ['--run'] };
const pkg = { private: true, type: 'module', scripts: { test: 'vitest' } };
function step(overrides: Record<string, string | object | null> = {}) {
  const files: Record<string, string | object | null> = {
    'lab.json': lab,
    'README.md': '# Lesson\n\n## Interview question\n> Why?\n',
    'problem/package.json': pkg,
    'solution/package.json': pkg,
    'problem/index.ts': 'export const f = () => { throw new Error("Not implemented: f"); };\n',
    'solution/index.ts': 'export const f = () => 1;\n',
    'problem/index.test.ts': 'test\n',
    'solution/index.test.ts': 'test\n',
    ...overrides,
  };
  return files;
}
function course(steps: Record<string, ReturnType<typeof step>>, listed = Object.keys(steps), moduleId = 'm', tracks?: object[]) {
  const root = mkdtempSync(join(tmpdir(), 'factory-course-'));
  roots.push(root);
  const write = (path: string, content: string | object) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), typeof content === 'string' ? content : JSON.stringify(content));
  };
  write('course/course.json', { schemaVersion: 1, title: 'C', ...(tracks ? { tracks } : {}), modules: [{ id: moduleId, title: 'M', exercises: [{ id: 'e', title: 'E', steps: listed }] }] });
  for (const [id, files] of Object.entries(steps))
    for (const [path, content] of Object.entries(files)) if (content !== null) write(`course/exercises/${id}/${path}`, content);
  return root;
}
const rules = (root: string) => reviewCourse(root).map(f => `${f.rule} ${f.file}`);

it('a well-formed course has no findings', () => {
  expect(reviewCourse(course({ '01': step(), '02': step() }))).toEqual([]);
});

it('a repository without a course is not reviewed', () => {
  const root = mkdtempSync(join(tmpdir(), 'factory-empty-'));
  roots.push(root);
  expect(reviewCourse(root)).toEqual([]);
});

it('flags unregistered, missing, duplicate and out-of-order steps', () => {
  const root = course({ '01': step(), '02': step(), '03': step() }, ['02', '01', '01', '04']);
  expect(rules(root)).toEqual([
    'course-step-registration course/course.json',
    'course-step-registration course/course.json',
    'course-step-registration course/exercises/03',
    'course-step-registration course/course.json',
  ]);
});

it('flags tests that differ between problem and solution, and missing files', () => {
  const root = course({ '01': step({ 'problem/index.test.ts': 'weakened\n', 'solution/fixtures.ts': 'x' }) });
  expect(rules(root)).toEqual(['course-variant-parity course/exercises/01', 'course-variant-parity course/exercises/01/problem/index.test.ts']);
});

it('flags starters that do not fail on stubs and solutions that still contain them', () => {
  const root = course({
    '01': step({ 'problem/index.ts': 'export const f = () => 1;\n' }),
    '02': step({ 'solution/index.ts': '// TODO\n' }),
  });
  expect(rules(root)).toEqual([
    'course-starter course/exercises/01/problem/index.ts',
    'course-starter course/exercises/01/problem/index.ts',
    'course-solution course/exercises/02/solution/index.ts',
  ]);
});

it('flags the wrong test runner and lessons without an interview question', () => {
  const root = course({
    '01': step({ 'lab.json': { ...lab, testScript: undefined, testArgs: undefined }, 'README.md': '# Lesson only\n' }),
    '02': step({ 'solution/package.json': { scripts: { test: 'node --test' } } }),
  });
  expect(rules(root)).toEqual([
    'course-test-runner course/exercises/01/lab.json',
    'course-lesson course/exercises/01/README.md',
    'course-variant-parity course/exercises/02/problem/package.json',
    'course-test-runner course/exercises/02/solution/package.json',
  ]);
});

it('flags files and folders outside lab.json, README.md, problem/ and solution/ in a step', () => {
  const root = course({ '01': step({ 'index.ts': 'export const f = () => 1;\n', 'notes/todo.md': 'x' }), '02': step() });
  mkdirSync(join(root, 'course/exercises/02/node_modules/.vite'), { recursive: true });
  mkdirSync(join(root, 'course/exercises/02/solution/node_modules/.vite'), { recursive: true });
  expect(rules(root)).toEqual(['course-step-layout course/exercises/01/index.ts', 'course-step-layout course/exercises/01/notes']);
});

it('flags dot files and folders anywhere in a step, but not inside node_modules', () => {
  const root = course({
    '01': step({ '.index.ts': 'export const f = () => 1;\n', '.scratch/s.ts': 'x' }),
    '02': step({ 'problem/.solution.ts': 'x', 'solution/.solution.ts': 'x', 'solution/lib/.env': 'KEY=x' }),
    '03': step(),
  });
  writeFileSync(join(root, 'course/exercises/03/.DS_Store'), '');
  writeFileSync(join(root, 'course/exercises/03/.gitkeep'), '');
  mkdirSync(join(root, 'course/exercises/03/problem/node_modules/.vite'), { recursive: true });
  expect(rules(root)).toEqual([
    'course-step-layout course/exercises/01/.index.ts',
    'course-step-layout course/exercises/01/.scratch',
    'course-step-layout course/exercises/02/problem/.solution.ts',
    'course-step-layout course/exercises/02/solution/.solution.ts',
    'course-step-layout course/exercises/02/solution/lib/.env',
    'course-step-layout course/exercises/03/.DS_Store',
    'course-step-layout course/exercises/03/.gitkeep',
  ]);
});

const q = (body: string) => '```question\n' + body + '\n```\n';
const good = (n: number) => q(`prompt: Question ${n}?\noptions:\n  - Yes\n  - No\nanswer: Yes\nexplanation: Because ${n}.`);
const lesson = (questions: string, extra = '') =>
  `# 01 · Lesson\n\n## Concept\nc\n\n## Theory\nt\n\n## Check questions\n\n${questions}\n## Hands-on\nh\n\n## Recap and next\nr\n${extra}`;
const foundation = (readme: string) => rules(course({ '01': step({ 'README.md': readme }) }, ['01'], 'module-01-search-foundations'));

it('a foundation lesson with the five sections and three valid questions passes, without an interview question', () => {
  expect(foundation(lesson(good(1) + good(2) + q('prompt: Free text?\nanswer: An answer.\nexplanation: >-\n  Folded\n  text.\nsource: handoff')))).toEqual([]);
});

it('flags foundation lessons with missing or out-of-order template sections', () => {
  const three = good(1) + good(2) + good(3);
  expect(foundation(lesson(three).replace('## Theory', '## Background'))).toEqual(['course-lesson-template course/exercises/01/README.md']);
  const swapped = lesson(three).replace('## Concept\nc\n\n## Theory\nt', '## Theory\nt\n\n## Concept\nc');
  expect(foundation(swapped)).toEqual(['course-lesson-template course/exercises/01/README.md']);
  expect(foundation('# Only a title\n\n## Interview question\n> Why?\n')).toEqual(['course-lesson-template course/exercises/01/README.md']);
});

it('flags too few or too many valid check questions, and questions outside the section do not count', () => {
  expect(foundation(lesson(good(1) + good(2)))).toEqual(['course-check-questions course/exercises/01/README.md']);
  expect(foundation(lesson(good(1) + good(2), `\n## Further reading\n${good(3)}`))).toEqual(['course-check-questions course/exercises/01/README.md']);
  expect(foundation(lesson([1, 2, 3, 4, 5, 6].map(good).join('')))).toEqual(['course-check-questions course/exercises/01/README.md']);
});

it('flags each invalid question block, and invalid blocks do not count towards the minimum', () => {
  const bad = q('prompt: Which?\noptions:\n  - A\n  - B\nanswer: C\nexplanation: x');
  expect(foundation(lesson(good(1) + good(2) + good(3) + bad))).toEqual(['course-check-questions course/exercises/01/README.md']);
  expect(foundation(lesson(good(1) + good(2) + bad))).toEqual([
    'course-check-questions course/exercises/01/README.md',
    'course-check-questions course/exercises/01/README.md',
  ]);
});

it('questionProblems checks the YAML shape of a question', () => {
  expect(questionProblems('prompt: P?\nanswer: A\nexplanation: E')).toEqual([]);
  expect(questionProblems('prompt: a: b: c')[0]).toMatch(/not valid YAML/);
  expect(questionProblems('- a\n- b')).toEqual(['must be a YAML mapping']);
  expect(questionProblems('prompt: P?\nanswer: A')).toEqual(['needs a non-empty "explanation"']);
  expect(questionProblems('prompt: P?\nanswer: A\nexplanation: E\nhint: H')).toEqual(['has an unknown key "hint"']);
  expect(questionProblems('prompt: P?\nanswer: A\nexplanation: E\nsource: chat')).toEqual(['"source" may only be "handoff"']);
  expect(questionProblems('prompt: P?\noptions: [A]\nanswer: A\nexplanation: E')).toEqual(['"options" must list at least two non-empty strings']);
  expect(questionProblems('prompt: P?\noptions: [A, A]\nanswer: A\nexplanation: E')).toEqual(['"options" must not repeat']);
  expect(questionProblems('prompt: P?\noptions: [A, B]\nanswer: a\nexplanation: E')).toEqual(['"answer" must be one of the options, word for word']);
});

it('steps outside template modules are exempt from the template but keep the interview question rule', () => {
  const root = course({ '95': step({ 'README.md': '# 95 · Extra\n\n## Why it matters\nx\n\n## Interview question\n> Why?\n' }) }, ['95'], 'extras-interview-drills');
  expect(rules(root)).toEqual([]);
  const a1 = course({ '71': step({ 'README.md': '# 71 · Advanced\n\n## Why it matters\nx\n\n## Interview question\n> Why?\n' }) }, ['71'], 'advanced-a1-agents-mcp');
  expect(rules(a1)).toEqual(['course-lesson-template course/exercises/71/README.md']);
  const other = course({ '17': step({ 'README.md': lesson(good(1)) }) }, ['17'], 'advanced-a9-example');
  expect(rules(other)).toEqual(['course-lesson course/exercises/17/README.md']);
});

it('the repository course passes its own structural review', () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  expect(reviewCourse(repo)).toEqual([]);
});

it('the step-template rule covers every Module 3 to 11 step step step and every Advanced A1–A3 step in the repository course', () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const config = JSON.parse(readFileSync(join(repo, 'course/course.json'), 'utf8'));
  const covered = foundationSteps(config);
  for (const id of ['17', '18', '19', '20', '21', '22', '23', '25', '26', '27', '28', '30', '31', '32', '33', '36', '37', '38', '39', '42', '43', '44', '45', '47', '48', '49', '50', '53', '54', '55', '57', '58', '59', '60', '63', '64', '65']) expect(covered, `step ${id}`).toContain(id);
  for (const id of ['71', '72', '73', '74', '75', '76', '77', '78', '79', '80', '81', '82', '83', '84', '85', '86', '87', '88', '89', '90', '91', '92', '93', '94']) expect(covered, `step ${id}`).toContain(id);
  // 95–97 hold the advanced module recaps; they are registered in their modules but checked by the recap template.
  expect(covered.filter(id => Number(id) >= 95).every(id => ['95', '96', '97'].includes(id))).toBe(true);
});

it('a live-module lesson without check questions is flagged like any foundation lesson', () => {
  const root = course({ '23': step({ 'README.md': '# 23 · Query\n\n## Interview question\n> Why?\n' }) }, ['23'], 'module-03-provision-and-load');
  expect(rules(root)).toEqual(['course-lesson-template course/exercises/23/README.md']);
  const m4 = course({ '25': step({ 'README.md': lesson(good(1) + good(2)) }) }, ['25'], 'module-04-chunking-and-embeddings');
  expect(rules(m4)).toEqual(['course-check-questions course/exercises/25/README.md']);
  const m5 = course({ '32': step({ 'README.md': '# 32 · Semantic ranker\n\n## Interview question\n> Why?\n' }) }, ['32'], 'module-05-retrieval-modes');
  expect(rules(m5)).toEqual(['course-lesson-template course/exercises/32/README.md']);
  const m6 = course({ '36': step({ 'README.md': '# 36 · Governance\n\n## Interview question\n> Why?\n' }) }, ['36'], 'module-06-governance-and-security');
  expect(rules(m6)).toEqual(['course-lesson-template course/exercises/36/README.md']);
  const m7 = course({ '42': step({ 'README.md': '# 42 · Metrics\n\n## Interview question\n> Why?\n' }) }, ['42'], 'module-07-evaluation');
  expect(rules(m7)).toEqual(['course-lesson-template course/exercises/42/README.md']);
  const m11 = course({ '65': step({ 'README.md': lesson(good(1) + good(2)) }) }, ['65'], 'module-11-operate-and-finish');
  expect(rules(m11)).toEqual(['course-check-questions course/exercises/65/README.md']);
  const m10 = course({ '58': step({ 'README.md': '# 58 · MCP\n\n## Interview question\n> Why?\n' }) }, ['58'], 'module-10-agent');
  expect(rules(m10)).toEqual(['course-lesson-template course/exercises/58/README.md']);
  const m8 = course({ '47': step({ 'README.md': '# 47 · RAG\n\n## Interview question\n> Why?\n' }) }, ['47'], 'module-08-grounded-answers');
  expect(rules(m8)).toEqual(['course-lesson-template course/exercises/47/README.md']);
  const m9 = course({ '53': step({ 'README.md': '# 53 · Streaming\n\n## Interview question\n> Why?\n' }) }, ['53'], 'module-09-react-faq');
  expect(rules(m9)).toEqual(['course-lesson-template course/exercises/53/README.md']);
});

const recapLab = { schemaVersion: 1, title: 'Recap: what we learned', runtime: 'node', entry: 'notes.md', isRecap: true };
const recapReadme = (extra = '') =>
  `# Recap: what we learned\n\n## What each step solved\n\n### 1.1 · A\n\n- **The problem.** p\n- **Our approach.** a\n- **In production?** yes\n\n${extra}## Further reading\n\n- [x](https://learn.microsoft.com/x)\n`;
const recap = (overrides: Record<string, string | object | null> = {}) =>
  step({ 'lab.json': recapLab, 'README.md': recapReadme(), 'problem/package.json': null, 'solution/package.json': null, 'problem/index.ts': null, 'solution/index.ts': null, 'problem/index.test.ts': null, 'solution/index.test.ts': null, 'problem/notes.md': '# Notes\n', 'solution/notes.md': '# Notes\n', ...overrides });

it('a recap step needs no tests, no hands-on and no Vitest package, and is checked by its own template', () => {
  expect(rules(course({ '01': step(), '02': recap() }))).toEqual([]);
  expect(rules(course({ '02': recap({ 'README.md': recapReadme(`## Check questions\n\n${good(1)}${good(2)}\n`) }) }))).toEqual([]);
});

it('a broken recap is flagged: tests declared, missing sections, a hands-on, different notes, too few questions', () => {
  expect(rules(course({ '02': recap({ 'lab.json': { ...recapLab, testScript: 'test' } }) }))).toEqual(['course-recap course/exercises/02/lab.json']);
  expect(rules(course({ '02': recap({ 'README.md': '# Recap: what we learned\n\n## Hands-on\n' }) })).filter(r => r.startsWith('course-recap')).length).toBeGreaterThanOrEqual(4);
  expect(rules(course({ '02': recap({ 'solution/notes.md': '# Mine\n' }) }))).toEqual(['course-recap course/exercises/02/problem/notes.md']);
  expect(rules(course({ '02': recap({ 'README.md': recapReadme(`## Check questions\n\n${good(1)}\n`) }) }))).toEqual(['course-check-questions course/exercises/02/README.md']);
});

it("the recap is the module's last step and holds its Further reading", () => {
  const withReading = step({ 'README.md': '# Lesson\n\n## Interview question\n> Why?\n\n## Further reading\n\n- x\n' });
  expect(rules(course({ '01': withReading, '02': recap() }))).toEqual(['course-recap course/exercises/01/README.md']);
  expect(rules(course({ '01': recap(), '02': step() }))).toEqual(['course-recap course/course.json']);
  expect(rules(course({ '01': withReading })), 'a module without a recap keeps per-step Further reading').toEqual([]);
});

it('a recap may sit outside ascending order, as the advanced recaps do, but other steps may not', () => {
  expect(rules(course({ '01': step(), '02': step(), '95': recap() }, ['01', '95', '02'])), 'still the last step of its module').toEqual(['course-recap course/course.json']);
  const twoModules = course({ '01': step(), '02': step(), '95': recap() }, ['01', '02']);
  const config = JSON.parse(readFileSync(join(twoModules, 'course/course.json'), 'utf8'));
  config.modules = [
    { id: 'a', title: 'A', exercises: [{ id: 'e', title: 'E', steps: ['01', '95'] }] },
    { id: 'b', title: 'B', exercises: [{ id: 'e', title: 'E', steps: ['02'] }] },
  ];
  writeFileSync(join(twoModules, 'course/course.json'), JSON.stringify(config));
  expect(rules(twoModules)).toEqual([]);
  expect(rules(course({ '01': step(), '02': step() }, ['02', '01']))).toEqual(['course-step-registration course/course.json']);
});

it('recap problems are errors, not warnings', () => {
  const findings = reviewCourse(course({ '02': recap({ 'solution/notes.md': '# Mine\n' }) }));
  expect(findings.map(f => [f.rule, f.severity, f.message])).toEqual([
    ['course-recap', 'error', 'notes.md must be the same in problem/ and solution/: a recap has nothing to solve.'],
  ]);
});

const TRACKS = [{ id: 'typescript', title: 'TypeScript', runtime: 'node' }, { id: 'dotnet', title: '.NET', runtime: 'dotnet', steps: ['01'] }];
function dotnet(overrides: Record<string, string | object | null> = {}) {
  return step({
    'tracks/dotnet/lab.json': { runtime: 'dotnet', entry: 'Code.cs' },
    'tracks/dotnet/problem/Course.csproj': '<Project />\n',
    'tracks/dotnet/solution/Course.csproj': '<Project />\n',
    'tracks/dotnet/problem/Code.cs': 'throw new NotImplementedException("Not implemented: F");\n',
    'tracks/dotnet/solution/Code.cs': 'return 1;\n',
    'tracks/dotnet/problem/CodeTests.cs': 'tests\n',
    'tracks/dotnet/solution/CodeTests.cs': 'tests\n',
    ...overrides,
  });
}

it('track hands-on for a declared track is part of a step, and build outputs are ignored', () => {
  const root = course({ '01': dotnet() }, ['01'], 'm', TRACKS);
  mkdirSync(join(root, 'course/exercises/01/tracks/dotnet/solution/bin/Debug'), { recursive: true });
  writeFileSync(join(root, 'course/exercises/01/tracks/dotnet/solution/bin/Debug/Course.dll'), 'x');
  expect(reviewCourse(root)).toEqual([]);
});

it('a tracks folder without declared tracks, or for an undeclared track, is flagged', () => {
  expect(rules(course({ '01': dotnet() }, ['01']))).toEqual(['course-step-layout course/exercises/01/tracks']);
  expect(rules(course({ '01': dotnet() }, ['01'], 'm', [TRACKS[0]]))).toEqual(['course-track course/exercises/01/tracks/dotnet']);
});

it('track hands-on keeps parity: same files, only the entry differs, a failing starter and a finished solution', () => {
  const root = course(
    {
      '01': dotnet({ 'tracks/dotnet/solution/CodeTests.cs': 'other\n', 'tracks/dotnet/problem/Extra.cs': 'x\n', 'tracks/dotnet/notes.md': 'x' }),
      '02': dotnet({ 'tracks/dotnet/problem/Code.cs': 'return 1;\n' }),
      '03': dotnet({ 'tracks/dotnet/solution/Code.cs': '// TODO\n' }),
    },
    ['01', '02', '03'],
    'm',
    TRACKS,
  );
  expect(rules(root)).toEqual([
    'course-step-layout course/exercises/01/tracks/dotnet/notes.md',
    'course-variant-parity course/exercises/01/tracks/dotnet',
    'course-variant-parity course/exercises/01/tracks/dotnet/problem/CodeTests.cs',
    'course-starter course/exercises/02/tracks/dotnet/problem/Code.cs',
    'course-starter course/exercises/02/tracks/dotnet/problem/Code.cs',
    'course-solution course/exercises/03/tracks/dotnet/solution/Code.cs',
  ]);
  expect(new Set(reviewCourse(root).map(f => f.severity))).toEqual(new Set(['error']));
});

it('an extra file beside lab.json in a track folder is an error, so the review fails', () => {
  const root = course({ '01': dotnet({ 'tracks/dotnet/Stray.cs': 'x\n' }) }, ['01'], 'm', TRACKS);
  expect(reviewCourse(root).map(f => [f.rule, f.severity, f.file])).toEqual([['course-step-layout', 'error', 'course/exercises/01/tracks/dotnet/Stray.cs']]);
});
