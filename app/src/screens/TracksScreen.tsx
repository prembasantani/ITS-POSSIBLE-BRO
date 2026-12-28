import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {ProgressBar} from '../components/ui';
import {contentRevision, getLesson, lessonsForTrack, tracks} from '../content';
import type {RootStackParamList} from '../navigation';
import {getLessonStatuses} from '../storage/db';
import {useDbValue} from '../storage/events';
import {useLastLesson} from '../storage/settings';
import {colors, common} from '../theme';

export function TracksScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const statuses = useDbValue(getLessonStatuses, []);
  // Re-render when AI sync adds or replaces lessons.
  useDbValue(contentRevision, []);
  const lastLesson = getLesson(useLastLesson() ?? '');

  return (
    <ScrollView style={common.screen} contentContainerStyle={styles.content}>
      {lastLesson && (
        <Pressable
          style={[common.card, styles.continue]}
          onPress={() => nav.navigate('Lesson', {lessonId: lastLesson.id})}>
          <Text style={common.muted}>Continue</Text>
          <Text style={common.h2}>{lastLesson.title}</Text>
        </Pressable>
      )}
      {tracks.map(t => {
        const list = lessonsForTrack(t.id);
        const done = list.filter(l => statuses[l.id] === 'done').length;
        return (
          <Pressable
            key={t.id}
            style={[common.card, styles.track]}
            onPress={() => nav.navigate('Track', {trackId: t.id})}>
            <Text style={common.h1}>{t.title}</Text>
            <Text style={[common.muted, styles.desc]}>{t.description}</Text>
            <View style={styles.row}>
              <Text style={common.muted}>
                {done}/{list.length} lessons done
              </Text>
            </View>
            <ProgressBar value={list.length ? done / list.length : 0} />
          </Pressable>
        );
      })}
      <Text style={[common.muted, styles.footer]}>
        More tracks (LLD, AI engineering, interview readiness) arrive in later
        phases. AI sync on the Plan tab adds lessons for your gaps.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {padding: 16, gap: 14},
  continue: {borderColor: colors.accent},
  track: {gap: 8},
  desc: {marginBottom: 4},
  row: {flexDirection: 'row', justifyContent: 'space-between'},
  footer: {textAlign: 'center', marginTop: 8},
});
