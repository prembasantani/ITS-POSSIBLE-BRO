import React from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import {
  Button,
  ProgressBar,
  problemStatusColor,
  problemStatusLabel,
} from '../components/ui';
import {
  contentRevision,
  countableLessons,
  problems,
  tracks,
  type Difficulty,
} from '../content';
import {
  countQueued,
  getLessonStatuses,
  getProblemStatuses,
  type ProblemStatus,
} from '../storage/db';
import {useDbValue} from '../storage/events';
import {getLastSyncError, processQueue} from '../sync';
import {common, difficultyColor} from '../theme';

export function ProgressScreen() {
  const lessonStatuses = useDbValue(getLessonStatuses, []);
  const problemStatuses = useDbValue(getProblemStatuses, []);
  const queued = useDbValue(countQueued, []);
  useDbValue(contentRevision, []);

  const byStatus: Record<ProblemStatus, number> = {
    todo: 0,
    attempted: 0,
    solved: 0,
    revisit: 0,
  };
  const solvedByDifficulty: Record<Difficulty, [number, number]> = {
    Easy: [0, 0],
    Medium: [0, 0],
    Hard: [0, 0],
  };
  for (const p of problems) {
    const s = problemStatuses[p.slug] ?? 'todo';
    byStatus[s] += 1;
    solvedByDifficulty[p.difficulty][1] += 1;
    if (s === 'solved') {
      solvedByDifficulty[p.difficulty][0] += 1;
    }
  }

  return (
    <ScrollView style={common.screen} contentContainerStyle={styles.content}>
      <View style={[common.card, styles.gap]}>
        <Text style={common.h2}>Lessons</Text>
        {tracks.map(t => {
          const list = countableLessons(t.id);
          const done = list.filter(l => lessonStatuses[l.id] === 'done').length;
          const started = list.filter(
            l => lessonStatuses[l.id] === 'in_progress',
          ).length;
          return (
            <View key={t.id} style={styles.gapSmall}>
              <Text style={common.body}>
                {t.title}: {done}/{list.length} done, {started} in progress
              </Text>
              <ProgressBar value={list.length ? done / list.length : 0} />
            </View>
          );
        })}
      </View>

      <View style={[common.card, styles.gap]}>
        <Text style={common.h2}>DSA problems</Text>
        <ProgressBar value={byStatus.solved / problems.length} />
        {(Object.keys(byStatus) as ProblemStatus[]).map(s => (
          <Text key={s} style={[common.body, {color: problemStatusColor[s]}]}>
            {problemStatusLabel[s]}: {byStatus[s]}
          </Text>
        ))}
        <Text style={common.muted}>Solved by difficulty</Text>
        {(Object.keys(solvedByDifficulty) as Difficulty[]).map(d => (
          <Text key={d} style={[common.body, {color: difficultyColor[d]}]}>
            {d}: {solvedByDifficulty[d][0]}/{solvedByDifficulty[d][1]}
          </Text>
        ))}
      </View>

      <View style={[common.card, styles.gap]}>
        <Text style={common.h2}>Chat queue</Text>
        <Text style={common.body}>
          {queued === 0
            ? 'All questions sent.'
            : `${queued} question(s) waiting to send.`}
        </Text>
        {queued > 0 && getLastSyncError() && (
          <Text style={common.muted}>Last error: {getLastSyncError()}</Text>
        )}
        <Button
          title="Sync now"
          kind="secondary"
          onPress={() => processQueue()}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {padding: 16, gap: 14, paddingBottom: 32},
  gap: {gap: 10},
  gapSmall: {gap: 6},
});
