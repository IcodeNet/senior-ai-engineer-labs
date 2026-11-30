import { afterEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { folderIdFindings, folderIdsIn, learnerFacingFiles, reviewFolderIdReferences } from './stepref.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
function repo(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'factory-stepref-'));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
const lines = (text: string) => folderIdFindings(text, 'x.md').map(f => f.file);

it('flags folder-id references and passes module-relative numbers', () => {
  expect(lines('See lesson 17.\nThen steps 20–21 and step 33.\nUse Lab 03.\n')).toEqual(['x.md:1', 'x.md:2', 'x.md:3']);
  expect(lines('See step 3.1, Provision.\nThen steps 3.4–3.5 and step 10.2.\nModule 10 and step A1.1.\nThe top 50 steps.\n')).toEqual([]);
});

it('catches the second id in a mixed list and bare id lists', () => {
  expect(folderIdsIn('See steps 3.1 and 18.')).toEqual(['18']);
  expect(folderIdsIn('steps 3.1, 3.2, 21 or 22')).toEqual(['21', '22']);
  expect(folderIdsIn('Live tests run for 17–21, 23, 27, 28, 32 and 33.')).toEqual(['17', '21', '23', '27', '28', '32']);
  expect(lines('and, for 17–21, 23, 27 live tests\n')).toEqual(['x.md:1']);
});

it('flags a bare one-digit folder id after a step keyword, but not module.step numbers or counts', () => {
  expect(folderIdsIn('BM25 (step 7), vectors (step 5.1)')).toEqual(['7']);
  expect(folderIdsIn('see steps 4 and 5')).toEqual(['4', '5']);
  expect(lines('BM25 (step 7) ranks matches.\n')).toEqual(['x.md:1']);
  for (const line of ['See step 3.1, Provision.', 'It takes 3 steps.', 'Three steps, 3 of them live.', 'Step A1.1 and step 10.2.'])
    expect(folderIdsIn(line), line).toEqual([]);
});

it('has no false positives on prices, years, API versions, ports, counts and module numbers', () => {
  const clean = [
    'A session costs about 0.40 USD; a forgotten one 2.42 USD a day.',
    'Use api-version=2026-10-01 and the 2026-11-01-preview.',
    'The UI runs on port 5173 and the API on 4317.',
    'You can pay up to 20,000 pounds into ISAs.',
    'Every solution passes (13–17 tests per step).',
    'Partitions must be 1, 2, 3, 4, 6 or 12; replicas 1–12.',
    'Open steps 3.1–3.7, then steps 10.1 and 10.2, then step A1.1.',
    'Take the top 50 results; 12 steps remain.',
  ];
  for (const line of clean) expect(folderIdsIn(line), line).toEqual([]);
  expect(lines(clean.join('\n'))).toEqual([]);
});

it('an ignore entry skips only the matching line in its file', () => {
  const ignore = [{ file: 'x.md', text: 'folder 17', reason: 'example' }];
  expect(folderIdFindings('step 17 is folder 17\nstep 18\n', 'x.md', ignore).map(f => f.file)).toEqual(['x.md:2']);
  expect(folderIdFindings('step 17 is folder 17\n', 'y.md', ignore)).toHaveLength(1);
});

it('reads lessons, the course README, course pages and the root README, not contributor docs', () => {
  const root = repo({ 'README.md': 'step 12\n', 'course/README.md': 'ok\n', 'course/azure-setup.md': 'lesson 17\n', 'course/exercises/05/README.md': 'steps 05–07\n', 'docs/course-step-map.md': 'steps 17–24\n', 'AGENTS.md': 'Module 3: 17–24\n' });
  expect(learnerFacingFiles(root)).toEqual(['README.md', 'course/README.md', 'course/azure-setup.md', 'course/exercises/05/README.md']);
  expect(reviewFolderIdReferences(root).map(f => f.file)).toEqual(['README.md:1', 'course/azure-setup.md:1', 'course/exercises/05/README.md:1']);
});

it('the repository has no folder-id references in learner-facing text', () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  expect(reviewFolderIdReferences(root)).toEqual([]);
});
