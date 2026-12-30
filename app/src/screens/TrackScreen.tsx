import React, {useCallback, useLayoutEffect, useMemo} from 'react';
import {Pressable, SectionList, StyleSheet, Text} from 'react-native';
import {contentRevision, modulesForTrack, tracks} from '../content';
import {moduleStats, type ModuleGroup} from '../contentModel';
import type {StackProps} from '../navigation';
import {getLessonStatuses} from '../storage/db';
import {useDbValue} from '../storage/events';
import {colors, common, trackColor} from '../theme';
import {
  courseRows,
  LessonRow,
  PlannedRow,
  statsLine,
  type CourseRow,
} from './ModuleScreen';

interface Section {
  title: string;
  group: ModuleGroup;
  data: CourseRow[];
}

export function TrackScreen({route, navigation}: StackProps<'Track'>) {
  const {trackId} = route.params;
  const rev = useDbValue(contentRevision, []);
  const sections = useMemo<Section[]>(
    () =>
      modulesForTrack(trackId).map(g => ({
        title: g.title,
        group: g,
        data: courseRows(g),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [trackId, rev],
  );
  const statuses = useDbValue(getLessonStatuses, []);
  const color = trackColor(trackId);
  const onOpen = useCallback(
    (id: string) => navigation.navigate('Lesson', {lessonId: id}),
    [navigation],
  );

  useLayoutEffect(() => {
    navigation.setOptions({
      title: tracks.find(t => t.id === trackId)?.title ?? 'Track',
    });
  }, [navigation, trackId]);

  const renderHeader = ({section}: {section: Section}) => {
    const {group} = section;
    const m = group.module;
    const title = (
      <Text style={[styles.header, m && styles.headerInBox, {color}]}>
        {section.title}
        {m ? ' ›' : ''}
      </Text>
    );
    if (!m) {
      return title;
    }
    const meta = statsLine(moduleStats(group, statuses));
    return (
      <Pressable
        style={styles.headerBox}
        onPress={() => navigation.navigate('Module', {trackId, moduleId: m.id})}
        accessibilityRole="button"
        accessibilityLabel={`${section.title} module. ${meta}`}
        accessibilityHint="Opens the module overview">
        {title}
        {m.description ? (
          <Text style={common.muted} numberOfLines={2}>
            {m.description}
          </Text>
        ) : null}
        <Text style={[common.muted, styles.meta]}>{meta}</Text>
      </Pressable>
    );
  };

  return (
    <SectionList
      style={common.screen}
      contentContainerStyle={styles.content}
      sections={sections}
      keyExtractor={r => r.key}
      stickySectionHeadersEnabled={false}
      renderSectionHeader={renderHeader}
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
  headerBox: {
    minHeight: 48,
    justifyContent: 'center',
    gap: 2,
    marginTop: 12,
    marginBottom: 8,
  },
  header: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginTop: 12,
    marginBottom: 8,
  },
  headerInBox: {marginTop: 0, marginBottom: 0},
  meta: {color: colors.text, fontSize: 12},
});
