// Pure helpers for the content pipeline: parsing, word counts, URL extraction, lesson lints,
// link lock fragments and module files. No file system access here; build.mjs does the I/O.
// The rules implement docs/SPEC.md section 8.8 (lint ids L1-L11, C1-C3 are quoted in messages).

export const TRACKS = [
  {id: 'career', title: 'Roadmap to 25+ LPA', description: 'Where you are, what to learn next, and how senior backend loops work.'},
  {id: 'dsa', title: 'DSA', description: 'Pattern-based problem solving, ~150 core problems.'},
  {id: 'system-design', title: 'System Design', description: 'A ground-up course: networking to architecture, with real company examples, plus the DDIA 2nd edition companion and case studies.'},
  {id: 'backend', title: 'Backend and Infra Depth', description: 'Servers, networking, deployment, cloud, observability, databases, Node internals.'},
];
const TRACK_IDS = new Set(TRACKS.map(t => t.id));
const REQUIRED = ['id', 'track', 'module', 'order', 'title', 'summary'];
export const KINDS = ['concept', 'case', 'ddia', 'checkpoint'];
export const LINK_TYPES = ['doc', 'blog', 'video', 'paper', 'book'];
export const LINK_STATUSES = ['ok', 'failed', 'unverified'];
export const LINK_VIA = ['get', 'rss', 'oembed', 'manual'];
export const DIFFICULTIES = new Set(['Easy', 'Medium', 'Hard']);

export const COURSE_SECTIONS = [
  "What you'll learn",
  'The problem in plain words',
  'Build it from scratch',
  'Under the hood',
  'In your stack',
  'Hands-on lab',
  'How real companies use it',
  'When it breaks',
  'Trade-offs and decision guide',
  'Interview angle',
  'Check yourself',
  'Resources',
  'Go deeper with AI',
];
export const CHECKPOINT_SECTIONS = ['How to use this checkpoint', 'Questions', 'Answers'];

export const LIMITS = {
  minWords: 3500,
  maxWords: 5500,
  maxSectionWords: 1000,
  maxFenceLine: 60,
  minBreaks: 3,
  minQuestions: 5,
  minAiPrompts: 2,
  maxAiPrompts: 3,
  minCheckpointQ: 8,
  maxCheckpointQ: 12,
  minBodyChars: 500,
};

const LIST_FIELDS = ['prereqs', 'ddia', 'supersedes'];
const FENCE_OPEN = /^\s*```+\s*([^`\s]*)/;
const FENCE_CLOSE = /^\s*```+\s*$/;

/** Splits "a, b,,c" into ["a","b","c"]. */
function list(value) {
  return (value ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

/**
 * Walks body lines, tagging each with the fence it is inside.
 * fence: null outside fences; otherwise the info string ('' for untagged). Fence delimiter lines get delimiter: true.
 */
function scanLines(body) {
  const out = [];
  let fence = null;
  for (const line of body.split('\n')) {
    if (fence === null) {
      const m = FENCE_OPEN.exec(line);
      if (m) {
        fence = m[1].toLowerCase();
        out.push({line, fence, delimiter: true});
        continue;
      }
      out.push({line, fence: null, delimiter: false});
    } else if (FENCE_CLOSE.test(line)) {
      out.push({line, fence, delimiter: true});
      fence = null;
    } else {
      out.push({line, fence, delimiter: false});
    }
  }
  return out;
}

/** Whitespace-separated tokens outside fenced code blocks. */
export function proseWords(body) {
  let n = 0;
  for (const l of scanLines(body)) {
    if (l.fence !== null) continue;
    const t = l.line.trim();
    if (t) n += t.split(/\s+/).length;
  }
  return n;
}

/** Body text with fenced blocks and inline code spans removed. */
function proseText(body) {
  return scanLines(body)
    .filter(l => l.fence === null)
    .map(l => l.line.replace(/`[^`\n]*`/g, ' '))
    .join('\n');
}

const MD_LINK = /\[([^\]\n]*)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)(?:\s+"[^"]*")?\)/g;
const BARE_URL = /https?:\/\/[^\s<>()[\]"'`]+/g;

/**
 * URLs in markdown links and bare URLs, in order of first appearance, deduplicated.
 * Fenced code and inline code are ignored: they hold commands and config (localhost etc.), not citations.
 */
export function extractUrls(body) {
  const text = proseText(body);
  const found = [];
  const rest = text.replace(MD_LINK, (_m, _t, url, offset) => {
    found.push({url, offset});
    return ' '.repeat(_m.length);
  });
  for (const m of rest.matchAll(BARE_URL)) {
    found.push({url: m[0].replace(/[.,;:!?*_]+$/, ''), offset: m.index});
  }
  found.sort((a, b) => a.offset - b.offset);
  return [...new Set(found.map(f => f.url))];
}

/**
 * Parses a lesson file. Returns {lesson, errors}; lesson is null when the front matter is unreadable.
 * Only the base checks run here; lintLesson adds the course rules.
 */
export function parseLesson(file, text) {
  const errors = [];
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replace(/\r\n/g, '\n'));
  if (!m) return {lesson: null, errors: [`${file}: missing front matter`]};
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
  const version = meta.version ? Number(meta.version) : 1;
  if (!Number.isInteger(version) || version < 1) errors.push(`${file}: version must be a positive integer`);
  const kind = meta.kind || undefined;
  if (kind && !KINDS.includes(kind)) errors.push(`${file}: kind must be one of ${KINDS.join(', ')}`);
  const body = m[2].trim();
  if (body.length < LIMITS.minBodyChars) errors.push(`${file}: body is too short (${body.length} chars)`);
  let minutes = Math.max(1, Math.ceil(proseWords(body) / 200));
  if (meta.minutes) {
    minutes = Number(meta.minutes);
    if (!Number.isInteger(minutes) || minutes < 1) errors.push(`${file}: minutes must be a positive integer`);
  }
  const lesson = {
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
    ...(kind ? {kind} : {}),
    minutes,
  };
  for (const f of LIST_FIELDS) {
    const v = list(meta[f]);
    if (v.length) lesson[f] = v;
  }
  return {lesson, errors};
}

/** "## " sections outside fences: {preamble, sections: [{title, body}]} where body excludes the heading line. */
export function splitSections(body, level = 2) {
  const prefix = '#'.repeat(level) + ' ';
  const sections = [];
  const pre = [];
  for (const l of scanLines(body)) {
    if (l.fence === null && l.line.startsWith(prefix)) {
      sections.push({title: l.line.slice(prefix.length).trim(), lines: []});
    } else if (sections.length) {
      sections[sections.length - 1].lines.push(l.line);
    } else {
      pre.push(l.line);
    }
  }
  return {
    preamble: pre.join('\n').trim(),
    sections: sections.map(s => ({title: s.title, body: s.lines.join('\n')})),
  };
}

function fenceLines(body) {
  return scanLines(body).filter(l => !l.delimiter && l.fence !== null);
}

function countTextFences(body) {
  return scanLines(body).filter(l => l.delimiter && l.fence === 'text' && FENCE_OPEN.test(l.line) && !FENCE_CLOSE.test(l.line)).length;
}

function checkSections(sections, expected, rule, file) {
  const got = sections.map(s => s.title);
  if (got.length !== expected.length || got.some((t, i) => t !== expected[i])) {
    return [`${file}: ${rule} sections must be exactly, in order: ${expected.join(' | ')}; got: ${got.join(' | ') || '(none)'}`];
  }
  return [];
}

/** Top-level list items of a section: each item is its first line plus indented continuation lines. */
function topLevelBullets(sectionBody) {
  const items = [];
  let cur = null;
  for (const l of scanLines(sectionBody)) {
    const line = l.line;
    if (l.fence === null && /^[-*] /.test(line)) {
      cur = {first: line.slice(2), lines: [line]};
      items.push(cur);
    } else if (cur && (l.fence !== null || /^\s+\S/.test(line) || !line.trim())) {
      cur.lines.push(line);
    } else {
      cur = null;
    }
  }
  return items.map(i => ({first: i.first, text: i.lines.join('\n').trimEnd()}));
}

const norm = s => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Numbers in prose (commas stripped), ignoring URLs. */
export function numbersIn(text) {
  const t = text.replace(MD_LINK, (_m, title) => ` ${title} `).replace(BARE_URL, ' ').replace(/(\d),(?=\d)/g, '$1');
  return [...new Set(t.match(/\d+(?:\.\d+)?/g) ?? [])];
}

function hasNumber(evidence, num) {
  const esc = num.replace('.', '\\.');
  const re = new RegExp(`(?<![\\d.])${esc}(?!\\d|\\.\\d)`);
  return evidence.some(e => re.test(e.replace(/(\d),(?=\d)/g, '$1')));
}

/**
 * Course lints for one parsed lesson. ctx:
 *  file: path for messages
 *  fragment: parsed content/links/<id>.json or null; fragmentName: its base name without .json
 *  modules: module entries from content/modules/<track>.json (source file, planned not filtered)
 *  lessonIds: Set of all written lesson ids
 * Returns error strings; empty means the lesson passes.
 */
export function lintLesson(lesson, ctx) {
  const file = ctx.file ?? lesson.id;
  const errors = [];
  const modules = ctx.modules ?? [];
  const lessonIds = ctx.lessonIds ?? new Set();
  const plannedIds = new Set(modules.flatMap(m => m.planned.map(p => p.id)));

  // Metadata checks apply to every lesson that uses the fields.
  for (const p of lesson.prereqs ?? []) {
    if (!lessonIds.has(p) && !plannedIds.has(p)) errors.push(`${file}: prereq "${p}" is neither a lesson nor planned`);
  }
  for (const d of lesson.ddia ?? []) {
    if (!/^sd-ddia2-ch\d\d$/.test(d) || !lessonIds.has(d)) errors.push(`${file}: ddia "${d}" is not an existing sd-ddia2-chNN lesson`);
  }
  for (const s of lesson.supersedes ?? []) {
    if (!lessonIds.has(s)) errors.push(`${file}: supersedes "${s}" is not an existing lesson`);
    if (s === lesson.id) errors.push(`${file}: a lesson cannot supersede itself`);
  }

  if (lesson.kind !== 'concept' && lesson.kind !== 'checkpoint') return errors;

  const mod = modules.find(m => m.title === lesson.module);
  if (!mod || !mod.planned.some(p => p.id === lesson.id)) {
    errors.push(`${file}: id "${lesson.id}" is not in planned[] of module "${lesson.module}"`);
  } else {
    const planned = mod.planned.find(p => p.id === lesson.id);
    if (planned.kind !== lesson.kind) errors.push(`${file}: kind "${lesson.kind}" differs from planned kind "${planned.kind}"`);
  }

  const {preamble, sections} = splitSections(lesson.body);
  const sec = title => sections.find(s => s.title === title)?.body;

  // L4: narrow fences, so diagrams fit a phone.
  for (const l of fenceLines(lesson.body)) {
    if ((l.fence === '' || l.fence === 'text') && [...l.line].length > LIMITS.maxFenceLine) {
      errors.push(`${file}: L4 line in a text/untagged fence is ${[...l.line].length} chars (max ${LIMITS.maxFenceLine}): "${l.line.slice(0, 40)}..."`);
    }
  }
  errors.push(...lintLinks(lesson, ctx, file));

  if (lesson.kind === 'checkpoint') {
    if (preamble) errors.push(`${file}: C1 text before the first "## " section`);
    errors.push(...checkSections(sections, CHECKPOINT_SECTIONS, 'C1', file));
    for (const [rule, title] of [['C2', 'Questions'], ['C3', 'Answers']]) {
      const body = sec(title);
      if (body === undefined) continue;
      const subs = splitSections(body, 3).sections.map(s => s.title);
      const nums = subs.map(t => /^Q(\d+)\b/.exec(t)?.[1]);
      const sequential = nums.every((n, i) => n !== undefined && Number(n) === i + 1);
      if (!sequential || subs.length < LIMITS.minCheckpointQ || subs.length > LIMITS.maxCheckpointQ) {
        errors.push(`${file}: ${rule} "${title}" needs ${LIMITS.minCheckpointQ}-${LIMITS.maxCheckpointQ} sequential "### Q1.." headings; got: ${subs.join(' | ') || '(none)'}`);
      }
    }
    const q = sec('Questions');
    const a = sec('Answers');
    if (q !== undefined && a !== undefined) {
      const nq = splitSections(q, 3).sections.length;
      const na = splitSections(a, 3).sections.length;
      if (nq !== na) errors.push(`${file}: C3 ${nq} questions but ${na} answers`);
    }
    return errors;
  }

  // L1
  if (preamble) errors.push(`${file}: L1 text before the first "## " section`);
  errors.push(...checkSections(sections, COURSE_SECTIONS, 'L1', file));

  // L2, L3
  const words = proseWords(lesson.body);
  if (words < LIMITS.minWords || words > LIMITS.maxWords) {
    errors.push(`${file}: L2 ${words} prose words (allowed ${LIMITS.minWords}-${LIMITS.maxWords})`);
  }
  for (const s of sections) {
    const w = proseWords(s.body);
    if (w > LIMITS.maxSectionWords) errors.push(`${file}: L3 section "${s.title}" has ${w} prose words (max ${LIMITS.maxSectionWords})`);
  }

  // L5
  const breaks = sec('When it breaks');
  if (breaks !== undefined) {
    const scen = splitSections(breaks, 3).sections;
    if (scen.length < LIMITS.minBreaks) errors.push(`${file}: L5 "When it breaks" has ${scen.length} "### " scenarios (min ${LIMITS.minBreaks})`);
    for (const s of scen) {
      const text = `${s.title}\n${s.body}`;
      if (!/\d/.test(text)) errors.push(`${file}: L5 scenario "${s.title}" has no number`);
      if (!/^\*\*Answer:\*\*/m.test(s.body)) errors.push(`${file}: L5 scenario "${s.title}" has no line starting **Answer:**`);
    }
  }

  // L6
  const check = sec('Check yourself');
  if (check !== undefined) {
    const parts = splitSections(check, 3);
    const questions = (parts.preamble.match(/^\d+\.\s+\S/gm) ?? []).length;
    if (questions < LIMITS.minQuestions) errors.push(`${file}: L6 "Check yourself" has ${questions} numbered questions before "### Answers" (min ${LIMITS.minQuestions})`);
    if (!parts.sections.some(s => s.title === 'Answers')) errors.push(`${file}: L6 "Check yourself" has no "### Answers" subsection`);
  }

  // L7
  const res = sec('Resources');
  if (res !== undefined) {
    const byUrl = linkMap(ctx.fragment);
    const types = new Set();
    for (const l of scanLines(res)) {
      if (l.fence !== null || !/^\s*[-*] /.test(l.line)) continue;
      const m = /^- \[([^\]]+)\]\((https:\/\/[^\s)]+)\) \(([a-z]+), needs network\): (.+)$/.exec(l.line);
      if (!m || m[4].trim().length < 10) {
        errors.push(`${file}: L7 resource bullet must be "- [Title](https://...) (<type>, needs network): <note of 10+ chars>": "${l.line.slice(0, 80)}"`);
        continue;
      }
      const [, , url, type] = m;
      if (!LINK_TYPES.includes(type)) errors.push(`${file}: L7 unknown resource type "${type}"`);
      const entry = byUrl.get(url);
      if (entry && entry.type !== type) errors.push(`${file}: L7 ${url} is "${type}" here but "${entry.type}" in the lock`);
      types.add(type);
    }
    for (const t of ['doc', 'blog', 'video']) if (!types.has(t)) errors.push(`${file}: L7 Resources need at least one ${t}`);
  }

  // L8
  const companies = sec('How real companies use it');
  if (companies !== undefined) {
    const byUrl = linkMap(ctx.fragment);
    for (const b of topLevelBullets(companies)) {
      const urls = extractUrls(b.text);
      if (!urls.length && /^(\*\*)?Generic pattern:/.test(b.first)) continue;
      if (!urls.length) {
        errors.push(`${file}: L8 bullet must start with "Generic pattern:" or link a source: "${b.first.slice(0, 60)}"`);
        continue;
      }
      const evidence = urls.flatMap(u => {
        const e = byUrl.get(u);
        return e && e.type !== 'video' ? e.evidence ?? [] : [];
      });
      for (const n of numbersIn(b.text)) {
        if (!hasNumber(evidence, n)) errors.push(`${file}: L8 number "${n}" is not in the evidence of its linked sources: "${b.first.slice(0, 60)}"`);
      }
    }
  }

  // L9
  const ai = sec('Go deeper with AI');
  if (ai !== undefined) {
    const n = countTextFences(ai);
    if (n < LIMITS.minAiPrompts || n > LIMITS.maxAiPrompts) errors.push(`${file}: L9 "Go deeper with AI" needs ${LIMITS.minAiPrompts}-${LIMITS.maxAiPrompts} \`\`\`text prompts (got ${n})`);
  }

  // L11
  const lab = sec('Hands-on lab');
  if (lab !== undefined && !splitSections(lab, 3).sections.some(s => s.title === 'Phone thought-lab')) {
    errors.push(`${file}: L11 "Hands-on lab" needs a "### Phone thought-lab" subsection`);
  }
  return errors;
}

function linkMap(fragment) {
  return new Map((fragment?.links ?? []).map(l => [l.url, l]));
}

/** L10: every body URL is locked with status ok; no unused lock entries; lessonId matches the file. */
function lintLinks(lesson, ctx, file) {
  const errors = [];
  const urls = extractUrls(lesson.body);
  const frag = ctx.fragment;
  if (!frag) {
    if (urls.length) errors.push(`${file}: L10 ${urls.length} URLs but no content/links/${lesson.id}.json`);
    return errors;
  }
  if (frag.lessonId !== lesson.id || (ctx.fragmentName && ctx.fragmentName !== lesson.id)) {
    errors.push(`${file}: L10 lock fragment lessonId "${frag.lessonId}" (file ${ctx.fragmentName}.json) must equal "${lesson.id}"`);
  }
  const byUrl = linkMap(frag);
  for (const u of urls) {
    const e = byUrl.get(u);
    if (!e) errors.push(`${file}: L10 ${u} is not in the lock fragment`);
    else if (e.status !== 'ok') errors.push(`${file}: L10 ${u} has status "${e.status}" (must be ok)`);
  }
  const used = new Set(urls);
  for (const u of byUrl.keys()) if (!used.has(u)) errors.push(`${file}: L10 lock entry ${u} is not used in the lesson`);
  return errors;
}

/** Schema check for one lock fragment. name is the file base name without .json. */
export function validateLockFragment(fragment, name) {
  const where = `links/${name}.json`;
  const errors = [];
  if (!fragment || typeof fragment !== 'object' || Array.isArray(fragment)) return [`${where}: must be an object`];
  if (fragment.lessonId !== name) errors.push(`${where}: lessonId "${fragment.lessonId}" must equal the file name "${name}"`);
  if (!Array.isArray(fragment.links)) return [...errors, `${where}: "links" must be an array`];
  const seen = new Set();
  fragment.links.forEach((l, i) => {
    const at = `${where}: links[${i}]`;
    if (!l || typeof l !== 'object') {
      errors.push(`${at} must be an object`);
      return;
    }
    let ok = typeof l.url === 'string';
    if (ok) {
      try {
        ok = new URL(l.url).protocol === 'https:';
      } catch {
        ok = false;
      }
    }
    if (!ok) errors.push(`${at} url must be an https URL`);
    if (seen.has(l.url)) errors.push(`${at} duplicate url ${l.url}`);
    seen.add(l.url);
    if (!LINK_TYPES.includes(l.type)) errors.push(`${at} type must be one of ${LINK_TYPES.join('|')}`);
    for (const k of ['title', 'publisher']) if (typeof l[k] !== 'string' || !l[k].trim()) errors.push(`${at} "${k}" is required`);
    if (!LINK_STATUSES.includes(l.status)) errors.push(`${at} status must be one of ${LINK_STATUSES.join('|')}`);
    if (l.status !== 'unverified' || l.checkedAt !== undefined) {
      if (typeof l.checkedAt !== 'string' || Number.isNaN(Date.parse(l.checkedAt))) errors.push(`${at} checkedAt must be an ISO date`);
    }
    if (l.status !== 'unverified' || l.via !== undefined) {
      if (!LINK_VIA.includes(l.via)) errors.push(`${at} via must be one of ${LINK_VIA.join('|')}`);
    }
    if (l.evidence !== undefined && (!Array.isArray(l.evidence) || l.evidence.some(e => typeof e !== 'string' || !e.trim()))) {
      errors.push(`${at} evidence must be an array of non-empty strings`);
    }
    if (l.type === 'video' && l.evidence?.length) errors.push(`${at} video entries carry no evidence`);
    if (l.note !== undefined && typeof l.note !== 'string') errors.push(`${at} note must be a string`);
  });
  return errors;
}

/** Schema check for content/modules/<track>.json. name is the file base name (the track id). */
export function validateModuleFile(data, name) {
  const where = `modules/${name}.json`;
  const errors = [];
  if (!data || data.track !== name) errors.push(`${where}: "track" must equal "${name}"`);
  if (!Array.isArray(data?.modules)) return [...errors, `${where}: "modules" must be an array`];
  const ids = new Set();
  const titles = new Set();
  const planned = new Set();
  data.modules.forEach((m, i) => {
    const at = `${where}: modules[${i}]`;
    for (const k of ['id', 'title', 'description']) if (typeof m?.[k] !== 'string' || !m[k].trim()) errors.push(`${at} "${k}" is required`);
    if (ids.has(m?.id)) errors.push(`${at} duplicate module id "${m.id}"`);
    if (titles.has(m?.title)) errors.push(`${at} duplicate module title "${m.title}"`);
    ids.add(m?.id);
    titles.add(m?.title);
    if (!Array.isArray(m?.objectives) || m.objectives.some(o => typeof o !== 'string' || !o.trim())) errors.push(`${at} "objectives" must be an array of strings`);
    if (!Array.isArray(m?.planned)) {
      errors.push(`${at} "planned" must be an array`);
      return;
    }
    m.planned.forEach((p, j) => {
      if (typeof p?.id !== 'string' || !p.id || typeof p.title !== 'string' || !p.title || !['concept', 'checkpoint'].includes(p.kind)) {
        errors.push(`${at}.planned[${j}] needs id, title and kind concept|checkpoint`);
        return;
      }
      if (planned.has(p.id)) errors.push(`${at}.planned[${j}] duplicate planned id "${p.id}"`);
      planned.add(p.id);
    });
  });
  return errors;
}

/** Cross-checks a valid module file against the lessons of its track. */
export function checkModulesAgainstLessons(data, lessons) {
  const errors = [];
  const where = `modules/${data.track}.json`;
  const titles = new Set(data.modules.map(m => m.title));
  const plannedIn = new Map(data.modules.flatMap(m => m.planned.map(p => [p.id, m.title])));
  for (const l of lessons) {
    if (l.track !== data.track) continue;
    if (!titles.has(l.module)) errors.push(`${where}: lesson "${l.id}" has module "${l.module}", which is not a module title`);
    const owner = plannedIn.get(l.id);
    if (owner !== undefined && owner !== l.module) errors.push(`${where}: lesson "${l.id}" is planned in "${owner}" but its module is "${l.module}"`);
  }
  return errors;
}

/** Catalog module entries: 1-based order, written lessons removed from planned. */
export function emitModules(data, lessonIds) {
  return data.modules.map((m, i) => ({
    id: m.id,
    track: data.track,
    order: i + 1,
    title: m.title,
    description: m.description,
    objectives: m.objectives,
    planned: m.planned.filter(p => !lessonIds.has(p.id)).map(p => ({id: p.id, title: p.title, kind: p.kind})),
  }));
}

/** Each old lesson may be superseded by at most one lesson. */
export function checkSupersedes(lessons) {
  const by = new Map();
  const errors = [];
  for (const l of lessons) {
    for (const s of l.supersedes ?? []) {
      if (by.has(s)) errors.push(`lesson "${l.id}" and "${by.get(s)}" both supersede "${s}"`);
      else by.set(s, l.id);
    }
  }
  return errors;
}
