import {MMKV, useMMKVString} from 'react-native-mmkv';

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
