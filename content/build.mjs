#!/usr/bin/env node
// Compiles content/lessons/**/*.md + content/problems/*.json + content/modules/*.json into
// content/dist/catalog.json, after running every lint (docs/SPEC.md 8.8) and checking the link
// lock fragments in content/links/ offline.
// Usage: node content/build.mjs          (validate, then write the catalog)
//        node content/build.mjs --dry    (validate only, write nothing)
//        node content/build.mjs --check  (validate, and fail if catalog.json is out of date)
import {readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync} from 'node:fs';
import {join, dirname, basename, relative} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {
  TRACKS,
  DIFFICULTIES,
  parseLesson,
  lintLesson,
  validateLockFragment,
  validateModuleFile,
  checkModulesAgainstLessons,
  checkSupersedes,
  emitModules,
} from './lib.mjs';

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, {withFileTypes: true}).flatMap(e =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.md') ? [join(dir, e.name)] : [],
  );
}

function jsonFiles(dir) {
  return existsSync(dir) ? readdirSync(dir).filter(n => n.endsWith('.json')).sort() : [];
}

function readJson(path, errors, label) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    errors.push(`${label}: ${e.message}`);
    return undefined;
  }
}

/** Reads and validates everything under root (the content/ dir). Returns {catalog, errors}. */
export function build(root) {
  const errors = [];

  // Lessons
  const lessons = [];
  const files = new Map();
  for (const file of walk(join(root, 'lessons')).sort()) {
    const rel = relative(root, file);
    const {lesson, errors: e} = parseLesson(rel, readFileSync(file, 'utf8'));
    errors.push(...e);
    if (!lesson) continue;
    if (files.has(lesson.id)) errors.push(`${rel}: duplicate id "${lesson.id}"`);
    files.set(lesson.id, rel);
    lessons.push(lesson);
  }
  const byId = new Map(lessons.map(l => [l.id, l]));
  const lessonIds = new Set(byId.keys());

  // Modules
  const moduleFiles = new Map();
  for (const name of jsonFiles(join(root, 'modules'))) {
    const track = basename(name, '.json');
    if (!TRACKS.some(t => t.id === track)) {
      errors.push(`modules/${name}: "${track}" is not a track id`);
      continue;
    }
    const data = readJson(join(root, 'modules', name), errors, `modules/${name}`);
    if (data === undefined) continue;
    const e = validateModuleFile(data, track);
    errors.push(...e);
    if (e.length) continue;
    errors.push(...checkModulesAgainstLessons(data, lessons));
    moduleFiles.set(track, data);
  }
  const allPlanned = [...moduleFiles.values()].flatMap(d => d.modules.flatMap(m => m.planned.map(p => p.id)));
  for (const id of new Set(allPlanned)) {
    if (allPlanned.filter(x => x === id).length > 1) errors.push(`modules: planned id "${id}" appears in more than one module file`);
  }

  // Lock fragments
  const fragments = new Map();
  for (const name of jsonFiles(join(root, 'links'))) {
    const id = basename(name, '.json');
    const data = readJson(join(root, 'links', name), errors, `links/${name}`);
    if (data === undefined) continue;
    errors.push(...validateLockFragment(data, id));
    if (!byId.has(id)) errors.push(`links/${name}: no lesson with id "${id}"`);
    fragments.set(id, data);
  }

  // Lesson lints
  for (const l of lessons) {
    errors.push(
      ...lintLesson(l, {
        file: files.get(l.id),
        fragment: fragments.get(l.id) ?? null,
        fragmentName: fragments.has(l.id) ? l.id : undefined,
        modules: moduleFiles.get(l.track)?.modules ?? [],
        lessonIds,
      }),
    );
  }
  errors.push(...checkSupersedes(lessons));

  // Problems
  const problems = [];
  const slugs = new Set();
  for (const name of jsonFiles(join(root, 'problems'))) {
    const lessonId = basename(name, '.json');
    const lesson = byId.get(lessonId);
    if (!lesson) {
      errors.push(`problems/${name}: no lesson with id "${lessonId}"`);
      continue;
    }
    const list = readJson(join(root, 'problems', name), errors, `problems/${name}`);
    if (!Array.isArray(list)) {
      if (list !== undefined) errors.push(`problems/${name}: must be an array`);
      continue;
    }
    for (const p of list) {
      if (!p.slug || !p.title || !DIFFICULTIES.has(p.difficulty)) {
        errors.push(`problems/${name}: bad entry ${JSON.stringify(p)}`);
        continue;
      }
      if (slugs.has(p.slug)) {
        errors.push(`problems/${name}: duplicate slug "${p.slug}"`);
        continue;
      }
      slugs.add(p.slug);
      if (p.premium !== undefined && typeof p.premium !== 'boolean') {
        errors.push(`problems/${name}: "premium" must be true/false for ${p.slug}`);
        continue;
      }
      problems.push({slug: p.slug, title: p.title, difficulty: p.difficulty, lessonId, ...(p.premium ? {premium: true} : {})});
      lesson.problems.push(p.slug);
    }
  }

  lessons.sort((a, b) => a.track.localeCompare(b.track) || a.order - b.order || a.id.localeCompare(b.id));
  const modules = TRACKS.filter(t => moduleFiles.has(t.id)).flatMap(t =>
    emitModules(moduleFiles.get(t.id), lessonIds),
  );
  const catalog = {version: 2, tracks: TRACKS, modules, lessons, problems};
  return {catalog, errors};
}

function main() {
  const root = dirname(fileURLToPath(import.meta.url));
  const outFile = join(root, 'dist', 'catalog.json');
  const args = process.argv.slice(2);
  const {catalog, errors} = build(root);
  if (errors.length) {
    console.error(errors.join('\n'));
    console.error(`\n${errors.length} error(s)`);
    process.exit(1);
  }
  const json = JSON.stringify(catalog, null, 1) + '\n';
  const summary = `${catalog.lessons.length} lessons, ${catalog.modules.length} modules, ${catalog.problems.length} problems`;
  if (args.includes('--check')) {
    const current = existsSync(outFile) ? readFileSync(outFile, 'utf8') : '';
    if (current !== json) {
      console.error('content/dist/catalog.json is out of date. Run: node content/build.mjs');
      process.exit(1);
    }
    console.log(`catalog up to date: ${summary}`);
  } else if (args.includes('--dry')) {
    console.log(`valid (dry run, nothing written): ${summary}`);
  } else {
    mkdirSync(dirname(outFile), {recursive: true});
    writeFileSync(outFile, json);
    console.log(`wrote ${outFile}: ${summary}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
