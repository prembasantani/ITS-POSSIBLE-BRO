// The AI paths (server sync generation, app promptKit) must ask for the same course sections the
// build lints for, or AI-written course lessons would fail the build.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {COURSE_SECTIONS} from '../lib.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILES = ['server/src/sync.ts', 'app/src/promptKit.ts'];

// Escaped quotes (you\'ll) count as the plain heading.
const read = f => (existsSync(join(repo, f)) ? readFileSync(join(repo, f), 'utf8').replace(/\\'/g, "'") : '');
const sources = FILES.map(f => ({file: f, text: read(f)}));
const anyPresent = sources.some(s => COURSE_SECTIONS.some(h => s.text.includes(h)));

for (const {file, text} of sources) {
  const name = `${file} names every course section`;
  if (!anyPresent) {
    test.skip(`${name} (skipped: neither ${FILES.join(' nor ')} mentions the course sections yet)`);
    continue;
  }
  test(name, () => {
    const missing = COURSE_SECTIONS.filter(h => !text.includes(h));
    assert.deepEqual(missing, [], `${file} is missing: ${missing.join(', ')}`);
  });
}
