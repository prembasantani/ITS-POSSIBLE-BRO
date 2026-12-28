import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import type {TrackId} from './content';
import type {ChatMode} from './storage/db';

export type RootStackParamList = {
  Tabs: undefined;
  Track: {trackId: TrackId};
  Lesson: {lessonId: string};
  Chat: {lessonId: string; mode: ChatMode; problemSlug?: string};
};

export type TabParamList = {
  Learn: undefined;
  Problems: undefined;
  Progress: undefined;
  Settings: undefined;
};

export type StackProps<T extends keyof RootStackParamList> =
  NativeStackScreenProps<RootStackParamList, T>;

/** Chat threads: one per lesson, plus one per DSA problem for approach critiques. */
export const threadIdFor = (lessonId: string, problemSlug?: string) =>
  problemSlug ? `problem:${problemSlug}` : lessonId;
