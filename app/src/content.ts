import catalogJson from '../../content/dist/catalog.json';

export type TrackId = 'dsa' | 'system-design';

export interface Track {
  id: TrackId;
  title: string;
  description: string;
}

export interface Lesson {
  id: string;
  track: TrackId;
  module: string;
  order: number;
  title: string;
  summary: string;
  body: string;
  problems: string[];
}

export type Difficulty = 'Easy' | 'Medium' | 'Hard';

export interface Problem {
  slug: string;
  title: string;
  difficulty: Difficulty;
  lessonId: string;
  /** LeetCode Premium problem (needs a subscription to open). */
  premium?: boolean;
}

// Lessons are bundled into the APK, so they are always available offline.
const catalog = catalogJson as unknown as {
  tracks: Track[];
  lessons: Lesson[];
  problems: Problem[];
};

export const tracks = catalog.tracks;
export const lessons = catalog.lessons;
export const problems = catalog.problems;

const lessonById = new Map(lessons.map(l => [l.id, l]));
const problemBySlug = new Map(problems.map(p => [p.slug, p]));

export const getLesson = (id: string) => lessonById.get(id);
export const getProblem = (slug: string) => problemBySlug.get(slug);
export const lessonsForTrack = (track: TrackId) =>
  lessons.filter(l => l.track === track);
export const leetcodeUrl = (slug: string) =>
  `https://leetcode.com/problems/${slug}/`;

/** Lessons of a track grouped by module, keeping lesson order. */
export function modulesForTrack(
  track: TrackId,
): {title: string; data: Lesson[]}[] {
  const groups = new Map<string, Lesson[]>();
  for (const l of lessonsForTrack(track)) {
    const list = groups.get(l.module) ?? [];
    list.push(l);
    groups.set(l.module, list);
  }
  return [...groups].map(([title, data]) => ({title, data}));
}
