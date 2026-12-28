import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useMemo, useState} from 'react';
import {
  FlatList,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  Chip,
  nextProblemStatus,
  problemStatusLabel,
  ProblemStatusButton,
  TextLink,
} from '../components/ui';
import {
  contentRevision,
  getLesson,
  leetcodeUrl,
  lessonsForTrack,
  problems,
} from '../content';
import type {RootStackParamList} from '../navigation';
import {
  getProblemStatuses,
  setProblemStatus,
  type ProblemStatus,
} from '../storage/db';
import {emitChange, useDbValue} from '../storage/events';
import {common, difficultyColor} from '../theme';

const STATUS_FILTERS: (ProblemStatus | 'all')[] = [
  'all',
  'todo',
  'attempted',
  'solved',
  'revisit',
];

export function ProblemsScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const statuses = useDbValue(getProblemStatuses, []);
  const rev = useDbValue(contentRevision, []);
  const patterns = useMemo(
    () => lessonsForTrack('dsa').filter(l => l.problems.length > 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rev],
  );
  const [statusFilter, setStatusFilter] = useState<ProblemStatus | 'all'>(
    'all',
  );
  const [pattern, setPattern] = useState<string | null>(null);

  const list = useMemo(
    () =>
      problems.filter(
        p =>
          (!pattern || p.lessonId === pattern) &&
          (statusFilter === 'all' ||
            (statuses[p.slug] ?? 'todo') === statusFilter),
      ),
    [pattern, statusFilter, statuses],
  );
  const solved = problems.filter(p => statuses[p.slug] === 'solved').length;

  return (
    <View style={common.screen}>
      <View style={styles.filters}>
        <Text style={[common.muted, styles.summary]}>
          {solved}/{problems.length} solved · tap status to change · tap title
          for LeetCode
        </Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {STATUS_FILTERS.map(s => (
            <Chip
              key={s}
              label={s === 'all' ? 'All' : problemStatusLabel[s]}
              active={statusFilter === s}
              onPress={() => setStatusFilter(s)}
            />
          ))}
        </ScrollView>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <Chip
            label="All patterns"
            active={!pattern}
            onPress={() => setPattern(null)}
          />
          {patterns.map(l => (
            <Chip
              key={l.id}
              label={l.title}
              active={pattern === l.id}
              onPress={() => setPattern(l.id)}
            />
          ))}
        </ScrollView>
      </View>
      <FlatList
        data={list}
        keyExtractor={p => p.slug}
        contentContainerStyle={styles.list}
        renderItem={({item: p}) => {
          const s = statuses[p.slug] ?? 'todo';
          return (
            <View style={[common.card, styles.row]}>
              <Pressable
                style={styles.title}
                accessibilityRole="link"
                accessibilityLabel={`Open ${p.title} on LeetCode`}
                onPress={() => Linking.openURL(leetcodeUrl(p.slug))}>
                <Text style={common.body}>{p.title}</Text>
                <Text style={common.muted}>
                  <Text style={{color: difficultyColor[p.difficulty]}}>
                    {p.difficulty}
                  </Text>{' '}
                  {p.premium ? '· Premium ' : ''}·{' '}
                  {getLesson(p.lessonId)?.title}
                </Text>
              </Pressable>
              <View style={styles.side}>
                <ProblemStatusButton
                  status={s}
                  title={p.title}
                  onPress={() => {
                    setProblemStatus(p.slug, nextProblemStatus(s));
                    emitChange();
                  }}
                />
                <TextLink
                  label="Explain"
                  accessibilityLabel={`Explain your approach to ${p.title}`}
                  onPress={() =>
                    nav.navigate('Chat', {
                      lessonId: p.lessonId,
                      mode: 'critique',
                      problemSlug: p.slug,
                    })
                  }
                />
              </View>
            </View>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  filters: {paddingHorizontal: 12, paddingTop: 12, gap: 4},
  summary: {marginBottom: 6},
  list: {padding: 12, gap: 8, paddingBottom: 32},
  row: {flexDirection: 'row', alignItems: 'center', gap: 10},
  title: {flex: 1, gap: 2},
  side: {alignItems: 'flex-end', gap: 10},
});
