import React, {useLayoutEffect, useMemo} from 'react';
import {SectionList, StyleSheet, Text, View} from 'react-native';
import {StatusDot} from '../components/ui';
import {contentRevision, modulesForTrack, tracks} from '../content';
import type {StackProps} from '../navigation';
import {getLessonStatuses} from '../storage/db';
import {useDbValue} from '../storage/events';
import {colors, common, trackColor} from '../theme';
import {PressableScale} from '../components/motion';

export function TrackScreen({route, navigation}: StackProps<'Track'>) {
  const {trackId} = route.params;
  const rev = useDbValue(contentRevision, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sections = useMemo(() => modulesForTrack(trackId), [trackId, rev]);
  const statuses = useDbValue(getLessonStatuses, []);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: tracks.find(t => t.id === trackId)?.title ?? 'Track',
    });
  }, [navigation, trackId]);

  return (
    <SectionList
      style={common.screen}
      contentContainerStyle={styles.content}
      sections={sections}
      keyExtractor={l => l.id}
      stickySectionHeadersEnabled={false}
      renderSectionHeader={({section}) => (
        <Text style={[styles.header, {color: trackColor(trackId)}]}>
          {section.title}
        </Text>
      )}
      renderItem={({item}) => (
        <PressableScale
          style={[common.card, styles.card]}
          onPress={() => navigation.navigate('Lesson', {lessonId: item.id})}
          accessibilityRole="button"
          accessibilityLabel={item.title}>
          <View style={styles.item}>
            <StatusDot status={statuses[item.id] ?? 'not_started'} />
            <View style={styles.text}>
              <Text style={common.h2}>{item.title}</Text>
              <Text style={common.muted} numberOfLines={2}>
                {item.summary}
              </Text>
              {item.problems.length > 0 && (
                <Text style={[common.muted, styles.count]}>
                  {item.problems.length} problems
                </Text>
              )}
            </View>
            <Text style={styles.chevron}>›</Text>
          </View>
        </PressableScale>
      )}
    />
  );
}

const styles = StyleSheet.create({
  content: {padding: 16, paddingBottom: 32},
  header: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginTop: 12,
    marginBottom: 8,
  },
  card: {padding: 0, marginBottom: 10},
  item: {flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14},
  chevron: {color: colors.muted, fontSize: 24},
  text: {flex: 1, gap: 4},
  count: {color: colors.accent},
});
