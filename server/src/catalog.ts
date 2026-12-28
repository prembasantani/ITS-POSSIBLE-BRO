import {readFileSync} from 'node:fs';

export interface Lesson {
  id: string;
  track: string;
  module: string;
  order: number;
  title: string;
  summary: string;
  body: string;
  problems: string[];
}

export interface Problem {
  slug: string;
  title: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  lessonId: string;
  premium?: boolean;
}

export interface Catalog {
  getLesson(id: string): Lesson | undefined;
  getProblem(slug: string): Problem | undefined;
  readonly lessonCount: number;
}

export function createCatalog(data: {lessons: Lesson[]; problems: Problem[]}): Catalog {
  const lessons = new Map(data.lessons.map(l => [l.id, l]));
  const problems = new Map(data.problems.map(p => [p.slug, p]));
  return {
    getLesson: id => lessons.get(id),
    getProblem: slug => problems.get(slug),
    lessonCount: lessons.size,
  };
}

export function loadCatalog(path: string): Catalog {
  return createCatalog(JSON.parse(readFileSync(path, 'utf8')));
}
