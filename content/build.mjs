#!/usr/bin/env node
// Compiles content/lessons/**/*.md + content/problems/*.json into content/dist/catalog.json.
// Usage: node content/build.mjs          (write catalog)
//        node content/build.mjs --check  (fail if catalog.json is out of date)
import {readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const lessonsDir = join(root, 'lessons');
const problemsDir = join(root, 'problems');
const outFile = join(root, 'dist', 'catalog.json');

const TRACKS = [
  {id: 'career', title: 'Roadmap to 25+ LPA', description: 'Where you are, what to learn next, and how senior backend loops work.'},
  {id: 'dsa', title: 'DSA', description: 'Pattern-based problem solving, ~150 core problems.'},
  {id: 'system-design', title: 'System Design', description: 'Fundamentals, DDIA 2nd edition chapter by chapter, case studies.'},
  {id: 'backend', title: 'Backend and Infra Depth', description: 'Servers, networking, deployment, cloud, observability, databases, Node internals.'},
];
const TRACK_IDS = new Set(TRACKS.map(t => t.id));
const REQUIRED = ['id', 'track', 'module', 'order', 'title', 'summary'];
const DIFFICULTIES = new Set(['Easy', 'Medium', 'Hard']);

const errors = [];

function parseLesson(file, text) {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replace(/\r\n/g, '\n'));
  if (!m) {
    errors.push(`${file}: missing front matter`);
    return null;
  }
  const meta = {};
  for (const line of m[1].split('\n')) {
    if (!line.trim()) continue;
    const i = line.indexOf(':');
    if (i < 0) {
      errors.push(`${file}: bad front matter line "${line}"`);
      continue;
    }
    meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  for (const k of REQUIRED) if (!meta[k]) errors.push(`${file}: missing "${k}"`);
  if (meta.track && !TRACK_IDS.has(meta.track)) errors.push(`${file}: unknown track "${meta.track}"`);
  const order = Number(meta.order);
  if (!Number.isFinite(order)) errors.push(`${file}: order must be a number`);
  const version = meta.version === undefined ? 1 : Number(meta.version);
  if (!Number.isInteger(version) || version < 1) errors.push(`${file}: version must be a positive integer`);
  const body = m[2].trim();
  if (body.length < 500) errors.push(`${file}: body is too short (${body.length} chars)`);
  return {
    id: meta.id,
    track: meta.track,
    module: meta.module,
    order,
    title: meta.title,
    summary: meta.summary,
    body,
    problems: [],
    version,
    source: 'reviewed',
  };
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, {withFileTypes: true}).flatMap(e =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.md') ? [join(dir, e.name)] : [],
  );
}

const lessons = [];
const seen = new Set();
for (const file of walk(lessonsDir).sort()) {
  const lesson = parseLesson(file.slice(root.length + 1), readFileSync(file, 'utf8'));
  if (!lesson) continue;
  if (seen.has(lesson.id)) errors.push(`${file}: duplicate id "${lesson.id}"`);
  seen.add(lesson.id);
  lessons.push(lesson);
}

const byId = new Map(lessons.map(l => [l.id, l]));
const problems = [];
const slugs = new Set();
if (existsSync(problemsDir)) {
  for (const name of readdirSync(problemsDir).filter(n => n.endsWith('.json')).sort()) {
    const lessonId = name.replace(/\.json$/, '');
    const lesson = byId.get(lessonId);
    if (!lesson) {
      errors.push(`problems/${name}: no lesson with id "${lessonId}"`);
      continue;
    }
    let list;
    try {
      list = JSON.parse(readFileSync(join(problemsDir, name), 'utf8'));
    } catch (e) {
      errors.push(`problems/${name}: ${e.message}`);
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
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}

lessons.sort((a, b) => a.track.localeCompare(b.track) || a.order - b.order);
const catalog = {version: 1, tracks: TRACKS, lessons, problems};
const json = JSON.stringify(catalog, null, 1) + '\n';

if (process.argv.includes('--check')) {
  const current = existsSync(outFile) ? readFileSync(outFile, 'utf8') : '';
  if (current !== json) {
    console.error('content/dist/catalog.json is out of date. Run: node content/build.mjs');
    process.exit(1);
  }
  console.log(`catalog up to date: ${lessons.length} lessons, ${problems.length} problems`);
} else {
  mkdirSync(dirname(outFile), {recursive: true});
  writeFileSync(outFile, json);
  console.log(`wrote ${outFile}: ${lessons.length} lessons, ${problems.length} problems`);
}
