import React, {useLayoutEffect, useMemo} from 'react';
import {Pressable, SectionList, StyleSheet, Text, View} from 'react-native';
import {StatusDot} from '../components/ui';
import {contentRevision, modulesForTrack, tracks} from '../content';
import type {StackProps} from '../navigation';
import {getLessonStatuses} from '../storage/db';
import {useDbValue} from '../storage/events';
import {colors, common} from '../theme';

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
        <Text style={styles.header}>{section.title}</Text>
      )}
      renderItem={({item}) => (
        <Pressable
          style={[common.card, styles.item]}
          onPress={() => navigation.navigate('Lesson', {lessonId: item.id})}>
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
        </Pressable>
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
  item: {flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 10},
  text: {flex: 1, gap: 4},
  count: {color: colors.accent},
});
