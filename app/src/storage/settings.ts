import {MMKV, useMMKVString} from 'react-native-mmkv';
import {
  normalizeJob,
  normalizePlan,
  normalizeProfile,
  type GoalProfile,
  type StudyPlan,
  type SyncJob,
} from '../plan';

export const kv = new MMKV({id: 'its-possible'});

const SERVER_URL = 'settings.serverUrl';
const TOKEN = 'settings.token';
const LAST_LESSON = 'ui.lastLessonId';

export interface Settings {
  serverUrl: string;
  token: string;
}

export function getSettings(): Settings {
  return {
    serverUrl: (kv.getString(SERVER_URL) ?? '').replace(/\/+$/, ''),
    token: kv.getString(TOKEN) ?? '',
  };
}

export function saveSettings(s: Settings) {
  kv.set(SERVER_URL, s.serverUrl.trim().replace(/\/+$/, ''));
  kv.set(TOKEN, s.token.trim());
}

export const isConfigured = () => {
  const s = getSettings();
  return Boolean(s.serverUrl && s.token);
};

export const setLastLesson = (id: string) => kv.set(LAST_LESSON, id);
export const useLastLesson = () => useMMKVString(LAST_LESSON, kv)[0];

// ---------- goal profile and AI sync state ----------

const PROFILE = 'profile';
const PLAN = 'sync.plan';
const JOB = 'sync.job';
const LAST_SYNCED = 'sync.lastSyncedAt';
const REVERTED = 'content.reverted';

function readJson(key: string): unknown {
  const raw = kv.getString(key);
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export const getProfile = (): GoalProfile =>
  normalizeProfile(readJson(PROFILE));
export const saveProfile = (p: GoalProfile) =>
  kv.set(PROFILE, JSON.stringify(p));

export const getPlan = (): StudyPlan | null => normalizePlan(readJson(PLAN));
export const savePlan = (p: StudyPlan) => kv.set(PLAN, JSON.stringify(p));

export const getSyncJob = (): SyncJob => normalizeJob(readJson(JOB));
export const saveSyncJob = (j: SyncJob) => kv.set(JOB, JSON.stringify(j));

export const getLastSyncedAt = () => kv.getNumber(LAST_SYNCED) ?? null;
export const setLastSyncedAt = (t: number) => kv.set(LAST_SYNCED, t);

/** Lesson id -> highest AI version the user reverted, so sync does not bring it back. */
export function getRevertedVersions(): Record<string, number> {
  const v = readJson(REVERTED);
  return v && typeof v === 'object' ? (v as Record<string, number>) : {};
}
export function setRevertedVersion(id: string, version: number) {
  const all = getRevertedVersions();
  all[id] = Math.max(version, all[id] ?? 0);
  kv.set(REVERTED, JSON.stringify(all));
}
