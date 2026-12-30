import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import {AnimatedBar, FadeIn, PressableScale} from '../components/motion';
import {
  contentRevision,
  countableLessons,
  getLesson,
  problems,
  tracks,
} from '../content';
import type {RootStackParamList} from '../navigation';
import {
  countDoneSince,
  getLessonStatuses,
  getProblemStatuses,
} from '../storage/db';
import {useDbValue} from '../storage/events';
import {useLastLesson} from '../storage/settings';
import {colors, common, trackColor, trackIcon} from '../theme';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function greeting(hour: number) {
  if (hour < 12) {
    return 'Good morning';
  }
  return hour < 17 ? 'Good afternoon' : 'Good evening';
}

export function TracksScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const statuses = useDbValue(getLessonStatuses, []);
  const problemStatuses = useDbValue(getProblemStatuses, []);
  const doneThisWeek = useDbValue(
    () => countDoneSince(Date.now() - WEEK_MS),
    [],
  );
  // Re-render when AI sync adds or replaces lessons.
  useDbValue(contentRevision, []);
  const lastLesson = getLesson(useLastLesson() ?? '');

  // Per-track countable lessons: replaced lessons don't count twice with their replacement.
  const trackLessons = tracks.map(t => countableLessons(t.id));
  const lessonsDone = trackLessons.reduce(
    (n, list) => n + list.filter(l => statuses[l.id] === 'done').length,
    0,
  );
  const solved = problems.filter(
    p => problemStatuses[p.slug] === 'solved',
  ).length;
  const stats = [
    {label: 'Lessons done', value: lessonsDone},
    {label: 'This week', value: doneThisWeek},
    {label: 'Problems solved', value: `${solved}/${problems.length}`},
  ];

  return (
    <ScrollView style={common.screen} contentContainerStyle={styles.content}>
      <FadeIn>
        <Text style={common.muted}>{greeting(new Date().getHours())}</Text>
        <Text style={styles.hero}>
          Senior backend, one train ride at a time.
        </Text>
      </FadeIn>

      <FadeIn delay={60} style={styles.stats}>
        {stats.map(s => (
          <View key={s.label} style={styles.stat}>
            <Text style={styles.statValue}>{s.value}</Text>
            <Text style={styles.statLabel}>{s.label}</Text>
          </View>
        ))}
      </FadeIn>

      {lastLesson && (
        <FadeIn delay={120}>
          <PressableScale
            style={[common.card, styles.continue]}
            onPress={() => nav.navigate('Lesson', {lessonId: lastLesson.id})}
            accessibilityRole="button"
            accessibilityLabel={`Continue ${lastLesson.title}`}>
            <View style={styles.continueInner}>
              <View style={styles.flex}>
                <Text style={styles.kicker}>CONTINUE</Text>
                <Text style={common.h2} numberOfLines={2}>
                  {lastLesson.title}
                </Text>
                <Text style={common.muted} numberOfLines={1}>
                  {lastLesson.module}
                </Text>
              </View>
              <View style={styles.resume}>
                <Text style={styles.resumeText}>▶</Text>
              </View>
            </View>
          </PressableScale>
        </FadeIn>
      )}

      {tracks.map((t, i) => {
        const list = trackLessons[i];
        const done = list.filter(l => statuses[l.id] === 'done').length;
        const pct = list.length ? done / list.length : 0;
        const color = trackColor(t.id);
        return (
          <FadeIn key={t.id} delay={160 + i * 60}>
            <PressableScale
              style={[common.card, styles.track, {borderLeftColor: color}]}
              onPress={() => nav.navigate('Track', {trackId: t.id})}
              accessibilityRole="button"
              accessibilityLabel={`${t.title}, ${done} of ${list.length} lessons done`}>
              <View style={styles.trackInner}>
                <View style={styles.trackHead}>
                  <View
                    style={[styles.iconBox, {backgroundColor: color + '26'}]}>
                    <Text style={styles.icon}>{trackIcon(t.id)}</Text>
                  </View>
                  <View style={styles.flex}>
                    <Text style={common.h2}>{t.title}</Text>
                    <Text style={common.muted} numberOfLines={2}>
                      {t.description}
                    </Text>
                  </View>
                </View>
                <View style={styles.progressRow}>
                  <View style={styles.flex}>
                    <AnimatedBar value={pct} color={color} />
                  </View>
                  <Text style={[styles.pct, {color}]}>
                    {Math.round(pct * 100)}%
                  </Text>
                </View>
                <Text style={common.muted}>
                  {done} of {list.length} lessons done
                </Text>
              </View>
            </PressableScale>
          </FadeIn>
        );
      })}
      <Text style={[common.muted, styles.footer]}>
        AI sync on the Plan tab adds lessons for your gaps.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {padding: 16, gap: 14, paddingBottom: 24},
  hero: {color: colors.text, fontSize: 24, fontWeight: '800', marginTop: 2},
  stats: {flexDirection: 'row', gap: 10},
  stat: {
    flex: 1,
    backgroundColor: colors.card,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  statValue: {color: colors.text, fontSize: 20, fontWeight: '800'},
  statLabel: {color: colors.muted, fontSize: 12, marginTop: 2},
  continue: {borderColor: colors.accent, borderWidth: 1, padding: 0},
  continueInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 16,
  },
  kicker: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },
  resume: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resumeText: {color: '#fff', fontSize: 18},
  track: {borderLeftWidth: 4, padding: 0},
  trackInner: {padding: 16, gap: 10},
  trackHead: {flexDirection: 'row', gap: 12, alignItems: 'center'},
  iconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: {fontSize: 22},
  progressRow: {flexDirection: 'row', alignItems: 'center', gap: 10},
  pct: {fontWeight: '700', minWidth: 40, textAlign: 'right'},
  flex: {flex: 1},
  footer: {textAlign: 'center', marginTop: 4},
});
