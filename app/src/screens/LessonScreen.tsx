import React, {useEffect, useLayoutEffect} from 'react';
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {MarkdownView} from '../components/MarkdownView';
import {
  Button,
  nextProblemStatus,
  ProblemStatusButton,
  TextLink,
} from '../components/ui';
import {getLesson, getProblem, leetcodeUrl} from '../content';
import type {StackProps} from '../navigation';
import {
  getLessonStatuses,
  getProblemStatuses,
  markLessonOpened,
  setLessonStatus,
  setProblemStatus,
} from '../storage/db';
import {emitChange, useDbValue} from '../storage/events';
import {setLastLesson} from '../storage/settings';
import {colors, common, difficultyColor} from '../theme';

function HeaderLink({label, onPress}: {label: string; onPress: () => void}) {
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityRole="button">
      <Text style={styles.headerLink}>{label}</Text>
    </Pressable>
  );
}

export function LessonScreen({route, navigation}: StackProps<'Lesson'>) {
  const lesson = getLesson(route.params.lessonId);
  const status = useDbValue(
    () => (lesson ? getLessonStatuses()[lesson.id] : undefined),
    [lesson?.id],
  );
  const problemStatuses = useDbValue(getProblemStatuses, []);

  useEffect(() => {
    if (!lesson) {
      return;
    }
    markLessonOpened(lesson.id);
    setLastLesson(lesson.id);
    emitChange();
  }, [lesson]);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: lesson?.title ?? 'Lesson',
      headerRight: lesson
        ? () => (
            <HeaderLink
              label="Discuss"
              onPress={() =>
                navigation.navigate('Chat', {
                  lessonId: lesson.id,
                  mode: 'discuss',
                })
              }
            />
          )
        : undefined,
    });
  }, [navigation, lesson]);

  if (!lesson) {
    return (
      <View style={[common.screen, styles.pad]}>
        <Text style={common.body}>Lesson not found.</Text>
      </View>
    );
  }

  const done = status === 'done';
  return (
    <ScrollView style={common.screen} contentContainerStyle={styles.pad}>
      <Text style={common.muted}>{lesson.module}</Text>
      <Text style={[common.h1, styles.title]}>{lesson.title}</Text>
      <MarkdownView>{lesson.body}</MarkdownView>

      {lesson.problems.length > 0 && (
        <View style={styles.problems}>
          <Text style={common.h2}>Problems</Text>
          <Text style={common.muted}>
            Tap the status to change it. Solve on LeetCode, then explain your
            approach here.
          </Text>
          {lesson.problems.map(slug => {
            const p = getProblem(slug);
            if (!p) {
              return null;
            }
            const s = problemStatuses[slug] ?? 'todo';
            return (
              <View key={slug} style={[common.card, styles.problem]}>
                <Pressable
                  style={styles.problemTitle}
                  accessibilityRole="link"
                  accessibilityLabel={`Open ${p.title} on LeetCode`}
                  onPress={() => Linking.openURL(leetcodeUrl(slug))}>
                  <Text style={common.body}>{p.title}</Text>
                  <Text
                    style={[
                      styles.small,
                      {color: difficultyColor[p.difficulty]},
                    ]}>
                    {p.difficulty}
                    {p.premium ? ' · Premium' : ''} · open on LeetCode
                  </Text>
                </Pressable>
                <View style={styles.problemActions}>
                  <ProblemStatusButton
                    status={s}
                    title={p.title}
                    onPress={() => {
                      setProblemStatus(slug, nextProblemStatus(s));
                      emitChange();
                    }}
                  />
                  <TextLink
                    label="Explain approach"
                    accessibilityLabel={`Explain your approach to ${p.title}`}
                    onPress={() =>
                      navigation.navigate('Chat', {
                        lessonId: lesson.id,
                        mode: 'critique',
                        problemSlug: slug,
                      })
                    }
                  />
                </View>
              </View>
            );
          })}
        </View>
      )}

      <View style={styles.actions}>
        <Button
          title={done ? 'Marked done (tap to undo)' : 'Mark lesson done'}
          kind={done ? 'secondary' : 'primary'}
          onPress={() => {
            setLessonStatus(lesson.id, done ? 'in_progress' : 'done');
            emitChange();
          }}
        />
        <Button
          title="Discuss this lesson with AI"
          kind="secondary"
          onPress={() =>
            navigation.navigate('Chat', {lessonId: lesson.id, mode: 'discuss'})
          }
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  pad: {padding: 16, paddingBottom: 48},
  title: {marginBottom: 8},
  headerLink: {color: colors.accent, fontSize: 16, fontWeight: '600'},
  problems: {marginTop: 24, gap: 10},
  problem: {gap: 10},
  problemTitle: {gap: 2},
  problemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  small: {fontSize: 13, fontWeight: '500'},
  actions: {marginTop: 28, gap: 10},
});
