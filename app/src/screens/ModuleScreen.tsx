import React, {memo, useLayoutEffect, useMemo} from 'react';
import {FlatList, StyleSheet, Text, View} from 'react-native';
import {AnimatedBar, PressableScale} from '../components/motion';
import {Button, StatusDot} from '../components/ui';
import {contentRevision, modulesForTrack} from '../content';
import {
  formatMinutes,
  moduleStats,
  type Lesson,
  type ModuleGroup,
  type ModuleStats,
  type PlannedLesson,
} from '../contentModel';
import type {StackProps} from '../navigation';
import {getLessonStatuses, type LessonStatus} from '../storage/db';
import {useDbValue} from '../storage/events';
import {colors, common, trackColor} from '../theme';

/** A written lesson or a planned ("Coming next") one, for mixed course lists. */
export type CourseRow =
  | {type: 'lesson'; key: string; lesson: Lesson}
  | {type: 'planned'; key: string; planned: PlannedLesson};

/** Lessons in order, then the planned lessons of the module. */
export const courseRows = (g: ModuleGroup): CourseRow[] => [
  ...g.data.map(l => ({type: 'lesson' as const, key: l.id, lesson: l})),
  ...g.planned.map(p => ({type: 'planned' as const, key: p.id, planned: p})),
];

/** "10 lessons · 3h 20m · 2/10 done · 4 coming" */
export function statsLine(s: ModuleStats): string {
  const parts = [`${s.lessons} ${s.lessons === 1 ? 'lesson' : 'lessons'}`];
  if (s.minutes > 0) {
    parts.push(formatMinutes(s.minutes));
  }
  parts.push(`${s.done}/${s.lessons} done`);
  if (s.coming > 0) {
    parts.push(`${s.coming} coming`);
  }
  return parts.join(' · ');
}

export const LessonRow = memo(function LessonRow({
  lesson,
  status,
  onOpen,
}: {
  lesson: Lesson;
  status: LessonStatus;
  onOpen: (id: string) => void;
}) {
  const checkpoint = lesson.kind === 'checkpoint';
  const meta = [
    checkpoint ? 'Checkpoint' : '',
    lesson.minutes > 0 ? `${lesson.minutes} min` : '',
    lesson.problems.length > 0 ? `${lesson.problems.length} problems` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <PressableScale
      style={[common.card, styles.card]}
      onPress={() => onOpen(lesson.id)}
      accessibilityRole="button"
      accessibilityLabel={`${checkpoint ? 'Checkpoint: ' : ''}${lesson.title}${
        lesson.minutes > 0 ? `, ${lesson.minutes} minutes` : ''
      }`}>
      <View style={styles.item}>
        <StatusDot status={status} />
        <View style={styles.text}>
          <Text style={common.h2}>{lesson.title}</Text>
          {lesson.summary ? (
            <Text style={common.muted} numberOfLines={2}>
              {lesson.summary}
            </Text>
          ) : null}
          {meta ? (
            <Text style={[common.muted, styles.meta]}>{meta}</Text>
          ) : null}
        </View>
        <Text style={styles.chevron}>›</Text>
      </View>
    </PressableScale>
  );
});

export const PlannedRow = memo(function PlannedRow({
  planned,
}: {
  planned: PlannedLesson;
}) {
  const label = planned.kind === 'checkpoint' ? 'Checkpoint' : 'Lesson';
  return (
    <View
      style={[common.card, styles.card, styles.planned]}
      accessible
      accessibilityState={{disabled: true}}
      accessibilityLabel={`${label}: ${planned.title}. Coming next.`}>
      <View style={styles.item}>
        <View style={styles.text}>
          <Text style={common.h2}>{planned.title}</Text>
          <Text style={common.muted}>
            {planned.kind === 'checkpoint' ? 'Checkpoint · ' : ''}Coming next
          </Text>
        </View>
      </View>
    </View>
  );
});

export function ModuleScreen({route, navigation}: StackProps<'Module'>) {
  const {trackId, moduleId} = route.params;
  const rev = useDbValue(contentRevision, []);
  const group = useMemo(
    () => modulesForTrack(trackId).find(g => g.module?.id === moduleId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [trackId, moduleId, rev],
  );
  const statuses = useDbValue(getLessonStatuses, []);
  const rows = useMemo(() => (group ? courseRows(group) : []), [group]);
  const onOpen = useMemo(
    () => (id: string) => navigation.navigate('Lesson', {lessonId: id}),
    [navigation],
  );

  useLayoutEffect(() => {
    navigation.setOptions({title: group?.title ?? 'Module'});
  }, [navigation, group?.title]);

  if (!group?.module) {
    return (
      <View style={[common.screen, styles.content]}>
        <Text style={common.body}>Module not found.</Text>
      </View>
    );
  }

  const m = group.module;
  const stats = moduleStats(group, statuses);
  const next = group.data.find(l => statuses[l.id] !== 'done') ?? group.data[0];
  const started = group.data.some(l => statuses[l.id]);
  const color = trackColor(trackId);

  return (
    <FlatList
      style={common.screen}
      contentContainerStyle={styles.content}
      data={rows}
      keyExtractor={r => r.key}
      ListHeaderComponent={
        <View style={styles.head}>
          {m.description ? (
            <Text style={common.body}>{m.description}</Text>
          ) : null}
          {m.objectives.length > 0 && (
            <View style={styles.objectives}>
              <Text style={[styles.kicker, {color}]}>YOU WILL BE ABLE TO</Text>
              {m.objectives.map(o => (
                <View key={o} style={styles.bulletRow}>
                  <Text style={common.body}>•</Text>
                  <Text style={[common.body, styles.text]}>{o}</Text>
                </View>
              ))}
            </View>
          )}
          <AnimatedBar
            value={stats.lessons ? stats.done / stats.lessons : 0}
            color={color}
          />
          <Text style={common.muted}>{statsLine(stats)}</Text>
          {next && (
            <Button
              title={
                stats.done === stats.lessons && stats.lessons > 0
                  ? `Review: ${next.title}`
                  : `${started ? 'Continue' : 'Start'}: ${next.title}`
              }
              onPress={() => onOpen(next.id)}
            />
          )}
        </View>
      }
      renderItem={({item}) =>
        item.type === 'lesson' ? (
          <LessonRow
            lesson={item.lesson}
            status={statuses[item.lesson.id] ?? 'not_started'}
            onOpen={onOpen}
          />
        ) : (
          <PlannedRow planned={item.planned} />
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  content: {padding: 16, paddingBottom: 32},
  head: {gap: 12, marginBottom: 16},
  objectives: {gap: 6},
  kicker: {fontSize: 11, fontWeight: '800', letterSpacing: 1},
  bulletRow: {flexDirection: 'row', gap: 8},
  card: {padding: 0, marginBottom: 10},
  planned: {opacity: 0.5},
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    minHeight: 48,
  },
  chevron: {color: colors.muted, fontSize: 24},
  text: {flex: 1, gap: 4},
  meta: {color: colors.accent},
});
