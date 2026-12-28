/** Goal profile and study plan types for AI sync (docs/SPEC.md 8.1, 8.3). Pure, no native imports. */

export interface GoalProfile {
  experience: string;
  strengths: string;
  weaknesses: string;
  target: string;
  timeline: string;
  notes: string;
}

export const DEFAULT_PROFILE: GoalProfile = {
  experience:
    '6 years hands-on Node.js/TypeScript/Express/React/MongoDB/Redis; about 1 year with AI and system design; little server and infra knowledge',
  strengths:
    'Backend APIs, transaction pipelines, client onboarding workflows, admin panels, report optimization',
  weaknesses:
    'Servers and infra, distributed systems depth, system design interviews',
  target:
    'Senior Backend / SDE-2 at a product company (Uber, Amazon, Google, Flipkart, Razorpay, Paytm), 25+ LPA',
  timeline: 'Interviewing now for an April joining',
  notes: '',
};

export const PROFILE_FIELDS: {key: keyof GoalProfile; label: string}[] = [
  {key: 'experience', label: 'Experience'},
  {key: 'strengths', label: 'Strengths'},
  {key: 'weaknesses', label: 'Weaknesses'},
  {key: 'target', label: 'Target role'},
  {key: 'timeline', label: 'Timeline'},
  {key: 'notes', label: 'Notes'},
];

export type Priority = 'high' | 'medium' | 'low';

export interface StudyPlan {
  createdAt: number;
  summary: string;
  achieved: string[];
  gaps: {area: string; why: string; priority: Priority}[];
  nextSteps: {lessonId: string; why: string}[];
  newLessons: {id: string; title: string; why: string}[];
  refreshed: {id: string; title: string; why: string}[];
}

export interface SyncJob {
  status: 'idle' | 'running' | 'failed';
  startedAt?: number;
  finishedAt?: number;
  error?: string;
  /** The server refused a new AI job until this time (it ran one recently). */
  cooldownUntil?: number;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const arr = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : [];

/** Merges a stored profile over the defaults, keeping only string fields. */
export function normalizeProfile(v: unknown): GoalProfile {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const out = {...DEFAULT_PROFILE};
  for (const {key} of PROFILE_FIELDS) {
    if (typeof o[key] === 'string') {
      out[key] = o[key] as string;
    }
  }
  return out;
}

/** Defensive copy of a plan from the server, so a partial plan still renders. */
export function normalizePlan(v: unknown): StudyPlan | null {
  if (!v || typeof v !== 'object') {
    return null;
  }
  const o = v as Record<string, unknown>;
  const priority = (p: unknown): Priority =>
    p === 'high' || p === 'low' ? p : 'medium';
  const item = (x: Record<string, unknown>) => ({
    id: str(x.id),
    title: str(x.title) || str(x.id),
    why: str(x.why),
  });
  return {
    createdAt: typeof o.createdAt === 'number' ? o.createdAt : Date.now(),
    summary: str(o.summary),
    achieved: Array.isArray(o.achieved)
      ? o.achieved.filter((x): x is string => typeof x === 'string')
      : [],
    gaps: arr(o.gaps).map(g => ({
      area: str(g.area),
      why: str(g.why),
      priority: priority(g.priority),
    })),
    nextSteps: arr(o.nextSteps).map(s => ({
      lessonId: str(s.lessonId),
      why: str(s.why),
    })),
    newLessons: arr(o.newLessons).map(item),
    refreshed: arr(o.refreshed).map(item),
  };
}

export function normalizeJob(v: unknown): SyncJob {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const num = (x: unknown) => (typeof x === 'number' ? x : undefined);
  return {
    status: o.status === 'running' || o.status === 'failed' ? o.status : 'idle',
    startedAt: num(o.startedAt),
    finishedAt: num(o.finishedAt),
    error: typeof o.error === 'string' ? o.error : undefined,
    cooldownUntil: num(o.cooldownUntil),
  };
}
