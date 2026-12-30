// Module file validation and the catalog build, on a temporary content dir, plus the real modules file.
import {test, describe, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from '../build.mjs';
import {validateModuleFile, emitModules} from '../lib.mjs';

const contentDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
after(() => dirs.forEach(d => rmSync(d, {recursive: true, force: true})));

const text = 'Lorem ipsum dolor sit amet. '.repeat(30);
const md = (id, module, order, extra = '') =>
  `---\nid: ${id}\ntrack: system-design\nmodule: ${module}\norder: ${order}\ntitle: ${id}\nsummary: s\n${extra}---\n## Body\n\n${text}\n`;

function modulesFile(over = {}) {
  return {
    track: 'system-design',
    modules: [
      {id: 'sd-m00-start', title: 'Start here', description: 'd', objectives: ['o'], planned: [{id: 'sd-c-course-intro', title: 'Intro', kind: 'concept'}, {id: 'sd-cp-m00', title: 'CP', kind: 'checkpoint'}]},
      {id: 'sd-m12-ddia', title: 'DDIA (2nd ed.)', description: 'd', objectives: ['o'], planned: []},
    ],
    ...over,
  };
}

function fixture({modules = modulesFile(), lessons = {}} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'content-'));
  dirs.push(root);
  mkdirSync(join(root, 'lessons', 'system-design', 'course'), {recursive: true});
  mkdirSync(join(root, 'modules'));
  writeFileSync(join(root, 'modules', 'system-design.json'), JSON.stringify(modules));
  const all = {'system-design/10-ddia2-ch01.md': md('sd-ddia2-ch01', 'DDIA (2nd ed.)', 10, 'kind: ddia\n'), ...lessons};
  for (const [rel, src] of Object.entries(all)) writeFileSync(join(root, 'lessons', rel), src);
  return root;
}

describe('modules file', () => {
  test('the real system-design modules file is valid and complete', () => {
    const data = JSON.parse(readFileSync(join(contentDir, 'modules', 'system-design.json'), 'utf8'));
    assert.deepEqual(validateModuleFile(data, 'system-design'), []);
    assert.equal(data.modules.length, 15);
    data.modules.forEach((m, i) => {
      assert.ok(m.id.startsWith(`sd-m${String(i).padStart(2, '0')}-`), m.id);
      assert.ok(m.objectives.length >= 3 && m.objectives.length <= 5, m.id);
      if (i <= 11) assert.equal(m.planned.at(-1).id, `sd-cp-m${String(i).padStart(2, '0')}`);
      else assert.deepEqual(m.planned, []);
    });
    assert.deepEqual(
      data.modules.slice(12).map(m => m.title),
      ['DDIA (2nd ed.)', 'Case Studies', 'Quick revision'],
    );
    assert.equal(data.modules.flatMap(m => m.planned).length, 56);
  });
  test('schema errors are reported', () => {
    const bad = modulesFile();
    bad.modules[1].title = 'Start here';
    bad.modules[1].planned = [{id: 'sd-c-course-intro', title: 'Dup', kind: 'concept'}, {id: 'x', kind: 'case'}];
    const e = validateModuleFile(bad, 'system-design');
    assert.ok(e.some(x => x.includes('duplicate module title')));
    assert.ok(e.some(x => x.includes('duplicate planned id')));
    assert.ok(e.some(x => x.includes('kind concept|checkpoint')));
    assert.ok(validateModuleFile(modulesFile(), 'dsa').some(x => x.includes('"track"')));
  });
  test('emitModules numbers modules and drops written lessons', () => {
    const out = emitModules(modulesFile(), new Set(['sd-c-course-intro']));
    assert.equal(out[0].order, 1);
    assert.equal(out[0].track, 'system-design');
    assert.deepEqual(out[0].planned.map(p => p.id), ['sd-cp-m00']);
  });
});

describe('build', () => {
  test('emits catalog v2 with modules and lesson metadata', () => {
    const root = fixture();
    const {catalog, errors} = build(root);
    assert.deepEqual(errors, []);
    assert.equal(catalog.version, 2);
    assert.deepEqual(catalog.modules.map(m => m.id), ['sd-m00-start', 'sd-m12-ddia']);
    const l = catalog.lessons[0];
    assert.equal(l.kind, 'ddia');
    assert.equal(l.minutes, 1);
    assert.ok(!('prereqs' in l) && !('ddia' in l) && !('supersedes' in l));
  });
  test('output is deterministic', () => {
    const root = fixture();
    assert.equal(JSON.stringify(build(root).catalog), JSON.stringify(build(root).catalog));
  });
  test('lesson module must be a module title', () => {
    const root = fixture({lessons: {'system-design/02-x.md': md('sd-x', 'Fundamentals', 2)}});
    assert.ok(build(root).errors.some(e => e.includes('"Fundamentals", which is not a module title')));
  });
  test('a planned id written under another module is an error', () => {
    const root = fixture({lessons: {'system-design/course/a.md': md('sd-cp-m00', 'DDIA (2nd ed.)', 190)}});
    assert.ok(build(root).errors.some(e => e.includes('is planned in "Start here"')));
  });
  test('lock fragments without a lesson and bad JSON are errors', () => {
    const root = fixture();
    mkdirSync(join(root, 'links'));
    writeFileSync(join(root, 'links', 'sd-ghost.json'), JSON.stringify({lessonId: 'sd-ghost', links: []}));
    writeFileSync(join(root, 'links', 'sd-bad.json'), '{');
    const {errors} = build(root);
    assert.ok(errors.some(e => e.includes('links/sd-ghost.json: no lesson')));
    assert.ok(errors.some(e => e.startsWith('links/sd-bad.json:')));
  });
  test('two lessons cannot supersede the same id', () => {
    const root = fixture({
      lessons: {
        'system-design/01-old.md': md('sd-old', 'DDIA (2nd ed.)', 1),
        'system-design/02-a.md': md('sd-a', 'DDIA (2nd ed.)', 2, 'supersedes: sd-old\n'),
        'system-design/03-b.md': md('sd-b', 'DDIA (2nd ed.)', 3, 'supersedes: sd-old\n'),
      },
    });
    assert.ok(build(root).errors.some(e => e.includes('both supersede "sd-old"')));
  });
});
