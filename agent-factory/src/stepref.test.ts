import { afterEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { folderIdFindings, learnerFacingFiles, reviewFolderIdReferences } from './stepref.js';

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
