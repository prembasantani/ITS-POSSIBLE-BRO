import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {sectionSlug, type TrackId} from './contentModel';
import type {ChatMode} from './storage/db';

export type RootStackParamList = {
  Tabs: undefined;
  Track: {trackId: TrackId};
  Module: {trackId: TrackId; moduleId: string};
  Lesson: {lessonId: string};
  Chat: {
    lessonId: string;
    mode: ChatMode;
    problemSlug?: string;
    /** Heading of the lesson section the chat is about. */
    section?: string;
  };
};

export type TabParamList = {
  Learn: undefined;
  Plan: undefined;
  Problems: undefined;
  Progress: undefined;
  Settings: undefined;
};

export type StackProps<T extends keyof RootStackParamList> =
  NativeStackScreenProps<RootStackParamList, T>;

/**
 * Chat threads: one per lesson, one per lesson section, and one per DSA problem
 * for approach critiques.
 */
export function threadIdFor(
  lessonId: string,
  problemSlug?: string,
  section?: string,
) {
  if (problemSlug) {
    return `problem:${problemSlug}`;
  }
  return section ? `${lessonId}#${sectionSlug(section)}` : lessonId;
}
