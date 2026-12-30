import {readFileSync} from 'node:fs';

export type LessonSource = 'reviewed' | 'ai';

export interface Lesson {
  id: string;
  track: string;
  module: string;
  order: number;
  title: string;
  summary: string;
  body: string;
  problems: string[];
  version: number;
  source: LessonSource;
  /** Refreshed AI lessons: the version they were generated from. */
  basedOnVersion?: number;
  /** Why the AI created or refreshed this lesson. */
  reason?: string;
  /** Epoch ms, AI lessons only. */
  createdAt?: number;
  /** concept | case | ddia | checkpoint for curated system design lessons (catalog v2). */
  kind?: string;
}

export interface Problem {
  slug: string;
  title: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  lessonId: string;
  premium?: boolean;
}

/** Older catalogs (and tests) may omit version/source; they default to a reviewed v1. */
export type CatalogLessonInput = Omit<Lesson, 'version' | 'source'> & Partial<Pick<Lesson, 'version' | 'source'>>;

export interface Catalog {
  /** Latest version of a lesson: the bundled one or an AI overlay, whichever has the higher version. */
  getLesson(id: string): Lesson | undefined;
  /** The lesson as shipped in catalog.json, ignoring AI overlays. */
  bundledLesson(id: string): Lesson | undefined;
  /** Latest version of every lesson. */
  allLessons(): Lesson[];
  /** Adds or replaces an AI lesson; an older version than the one already held is ignored. */
  upsertAiLesson(lesson: Lesson): void;
  getProblem(slug: string): Problem | undefined;
  readonly lessonCount: number;
}

export function createCatalog(data: {lessons: CatalogLessonInput[]; problems: Problem[]}): Catalog {
  const bundled = new Map<string, Lesson>(
    data.lessons.map(l => [l.id, {...l, version: l.version ?? 1, source: l.source ?? 'reviewed'}]),
  );
  const overlay = new Map<string, Lesson>();
  const problems = new Map(data.problems.map(p => [p.slug, p]));

  // On a version tie the reviewed lesson wins: a hand-reviewed edit beats an AI draft.
  const latest = (id: string) => {
    const b = bundled.get(id);
    const o = overlay.get(id);
    if (!o) return b;
    if (!b) return o;
    return o.version > b.version ? o : b;
  };

  return {
    getLesson: latest,
    bundledLesson: id => bundled.get(id),
    allLessons: () => [...new Set([...bundled.keys(), ...overlay.keys()])].map(id => latest(id)!),
    upsertAiLesson: lesson => {
      const held = overlay.get(lesson.id);
      if (!held || lesson.version >= held.version) overlay.set(lesson.id, {...lesson, source: 'ai'});
    },
    getProblem: slug => problems.get(slug),
    get lessonCount() {
      return new Set([...bundled.keys(), ...overlay.keys()]).size;
    },
  };
}

export function loadCatalog(path: string): Catalog {
  return createCatalog(JSON.parse(readFileSync(path, 'utf8')));
}
