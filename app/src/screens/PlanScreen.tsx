import {useFocusEffect, useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useCallback, useState} from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {ApiError} from '../api';
import {CourseSheet} from '../components/AiSheets';
import {Button} from '../components/ui';
import {
  allLessons,
  contentRevision,
  countableLessons,
  getLesson,
  problems,
  protectedLessonIds,
  tracks,
} from '../content';
import {buildCoursePrompt} from '../promptKit';
import {
  getLessonStatuses,
  getProblemStatuses,
  countNotes,
  listAllNotes,
} from '../storage/db';
import {syncContent} from '../contentSync';
import type {RootStackParamList} from '../navigation';
import {PROFILE_FIELDS, type GoalProfile, type Priority} from '../plan';
import {useDbValue} from '../storage/events';
import {
  getLastSyncedAt,
  getPlan,
  getProfile,
  getSyncJob,
  isConfigured,
  saveProfile,
} from '../storage/settings';
import {colors, common} from '../theme';

const POLL_MS = 15_000;

const priorityColor: Record<Priority, string> = {
  high: colors.bad,
  medium: colors.warn,
  low: colors.muted,
};

const errorText = (e: unknown) =>
  e instanceof ApiError ? e.message : String(e);

const minutesAgo = (t: number) => {
  const m = Math.max(0, Math.round((Date.now() - t) / 60_000));
  return m < 1 ? 'less than a minute' : `${m} min`;
};

export function PlanScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [profile, setProfile] = useState<GoalProfile>(getProfile);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const plan = useDbValue(getPlan, []);
  const job = useDbValue(getSyncJob, []);
  const lastSyncedAt = useDbValue(getLastSyncedAt, []);
  useDbValue(contentRevision, []);
  const [courseOpen, setCourseOpen] = useState(false);
  const notesCount = useDbValue(countNotes, []);
  const coursePrompt = () => {
    const statuses = getLessonStatuses();
    const problemStatuses = getProblemStatuses();
    const protectedSet = new Set(protectedLessonIds());
    const lessonsAll = allLessons();
    const summary = tracks
      .map(t => {
        const list = countableLessons(t.id);
        const done = list.filter(l => statuses[l.id] === 'done').length;
        return `- ${t.title}: ${done}/${list.length} lessons done`;
      })
      .concat(
        `- DSA problems: ${
          problems.filter(p => problemStatuses[p.slug] === 'solved').length
        } solved, ${
          problems.filter(p =>
            ['attempted', 'revisit'].includes(problemStatuses[p.slug] ?? ''),
          ).length
        } attempted or to revisit, of ${problems.length}`,
      )
      .join('\n');
    return buildCoursePrompt({
      profile: getProfile(),
      progressSummary: summary,
      catalogIndex: lessonsAll.map(l => ({
        id: l.id,
        track: l.track,
        module: l.module,
        title: l.title,
        summary: l.summary,
        protected: protectedSet.has(l.id),
      })),
      notes: listAllNotes(),
      tracks: tracks.map(t => t.id),
    });
  };
  // Built once each time the sheet opens, not on every 15 s poll re-render.
  const [coursePromptText, setCoursePromptText] = useState('');
  const openCourse = () => {
    setCoursePromptText(coursePrompt());
    setCourseOpen(true);
  };
  const running = job.status === 'running';

  // While the server job runs, poll every 15 s, but only while this tab is visible.
  useFocusEffect(
    useCallback(() => {
      if (!running) {
        return;
      }
      const poll = () =>
        syncContent(false)
          .then(() => setError(null))
          .catch(e => setError(errorText(e)));
      poll(); // check at once on focus; the job may have finished while away
      const timer = setInterval(poll, POLL_MS);
      return () => clearInterval(timer);
    }, [running]),
  );

  const save = () => {
    saveProfile(profile);
    Alert.alert('Saved', 'Your goal profile is used on the next AI sync.');
  };

  const aiSync = async () => {
    if (!isConfigured()) {
      setError('Set the server URL and token in Settings');
      return;
    }
    saveProfile(profile);
    setBusy(true);
    setError(null);
    try {
      const {applied, job: j} = await syncContent(true);
      if (j.cooldownUntil) {
        const at = new Date(j.cooldownUntil).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        });
        Alert.alert(
          'AI sync ran recently',
          `Its plan and lessons are already on this phone${
            applied > 0 ? ` (${applied} updated now)` : ''
          }. A new analysis can start after ${at}.`,
        );
      } else if (j.status !== 'running' && applied > 0) {
        Alert.alert('Synced', `${applied} lesson(s) added or updated.`);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const openLesson = (id: string) => nav.navigate('Lesson', {lessonId: id});

  let statusLine: string;
  if (running) {
    statusLine = `AI sync running${
      job.startedAt ? ` for ${minutesAgo(job.startedAt)}` : ''
    }. New lessons arrive when it finishes; keep this tab open or come back later.`;
  } else if (job.status === 'failed') {
    statusLine = `Last AI sync failed: ${job.error ?? 'unknown error'}`;
  } else if (lastSyncedAt) {
    statusLine = `Last synced ${new Date(lastSyncedAt).toLocaleString()}.`;
  } else {
    statusLine = 'Not synced yet.';
  }

  return (
    <ScrollView
      style={common.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled">
      <View style={[common.card, styles.gap, styles.anyAi]}>
        <Text style={common.h2}>✦ Learn with any AI (no server)</Text>
        <Text style={common.muted}>
          Use the Gemini app, ChatGPT or your IDE's AI. Each lesson section has
          "Study with any AI": copy its prompt, discuss, then paste the summary
          back. Here, copy one prompt that turns your {notesCount} note(s) into
          new or improved lessons.
        </Text>
        <Button title="Update my course with any AI" onPress={openCourse} />
      </View>
      {courseOpen && (
        <CourseSheet
          visible
          onClose={() => setCourseOpen(false)}
          prompt={coursePromptText}
          noteCount={notesCount}
        />
      )}

      <View style={[common.card, styles.gap]}>
        <Text style={common.h2}>AI sync</Text>
        <Text style={common.muted}>
          The AI compares your progress with your goal, writes a study plan, and
          adds or refreshes lessons for your gaps. Done and settled lessons are
          never replaced.
        </Text>
        <Button
          title={running ? 'AI sync running…' : 'AI sync'}
          onPress={aiSync}
          disabled={busy || running}
        />
        <Text
          style={[common.muted, job.status === 'failed' && styles.failed]}
          accessibilityLiveRegion="polite">
          {statusLine}
        </Text>
        {error && <Text style={[common.muted, styles.failed]}>{error}</Text>}
      </View>

      {plan && (
        <View style={[common.card, styles.gap]}>
          <Text style={common.h2}>Where you stand</Text>
          <Text style={common.muted}>
            Plan from {new Date(plan.createdAt).toLocaleString()}
          </Text>
          {plan.summary ? (
            <Text style={common.body}>{plan.summary}</Text>
          ) : null}

          {plan.achieved.length > 0 && (
            <>
              <Text style={styles.sub}>Covered well</Text>
              {plan.achieved.map((a, i) => (
                <Text key={i} style={common.body}>
                  ✓ {a}
                </Text>
              ))}
            </>
          )}

          {plan.gaps.length > 0 && (
            <>
              <Text style={styles.sub}>Gaps</Text>
              {plan.gaps.map((g, i) => (
                <View key={i} style={styles.item}>
                  <Text style={common.body}>
                    <Text
                      style={[
                        styles.priority,
                        {color: priorityColor[g.priority]},
                      ]}>
                      {g.priority.toUpperCase()}
                    </Text>{' '}
                    {g.area}
                  </Text>
                  {g.why ? <Text style={common.muted}>{g.why}</Text> : null}
                </View>
              ))}
            </>
          )}

          {plan.nextSteps.length > 0 && (
            <>
              <Text style={styles.sub}>Next steps</Text>
              {plan.nextSteps.map((s, i) => (
                <LessonRow
                  key={`${s.lessonId}-${i}`}
                  prefix={`${i + 1}.`}
                  id={s.lessonId}
                  title={getLesson(s.lessonId)?.title ?? s.why}
                  why={getLesson(s.lessonId) ? s.why : ''}
                  onOpen={openLesson}
                />
              ))}
            </>
          )}

          {plan.newLessons.length > 0 && (
            <>
              <Text style={styles.sub}>New lessons</Text>
              {plan.newLessons.map(l => (
                <LessonRow key={l.id} {...l} onOpen={openLesson} />
              ))}
            </>
          )}

          {plan.refreshed.length > 0 && (
            <>
              <Text style={styles.sub}>Refreshed lessons</Text>
              {plan.refreshed.map(l => (
                <LessonRow key={l.id} {...l} onOpen={openLesson} />
              ))}
            </>
          )}
        </View>
      )}

      <View style={[common.card, styles.gap]}>
        <Text style={common.h2}>Your goal</Text>
        <Text style={common.muted}>
          Sent with every AI sync so the plan fits you.
        </Text>
        {PROFILE_FIELDS.map(f => (
          <View key={f.key} style={styles.field}>
            <Text style={styles.label}>{f.label}</Text>
            <TextInput
              style={styles.input}
              value={profile[f.key]}
              onChangeText={v => setProfile(p => ({...p, [f.key]: v}))}
              placeholder={f.label}
              placeholderTextColor={colors.muted}
              accessibilityLabel={f.label}
              multiline
            />
          </View>
        ))}
        <Button title="Save goal" kind="secondary" onPress={save} />
      </View>
    </ScrollView>
  );
}

/** A plan entry pointing at a lesson; tappable once the lesson is on the phone. */
function LessonRow({
  id,
  title,
  why,
  prefix,
  onOpen,
}: {
  id: string;
  title: string;
  why: string;
  prefix?: string;
  onOpen: (id: string) => void;
}) {
  const available = Boolean(getLesson(id));
  return (
    <Pressable
      onPress={() => onOpen(id)}
      disabled={!available}
      accessibilityRole="link"
      accessibilityLabel={available ? `Open lesson ${title}` : title}
      accessibilityState={{disabled: !available}}
      style={({pressed}) => [styles.row, pressed && styles.pressed]}>
      <Text style={[common.body, available && styles.link]}>
        {prefix ? `${prefix} ` : ''}
        {title}
      </Text>
      {why ? <Text style={common.muted}>{why}</Text> : null}
      {!available && id !== '' && (
        <Text style={common.muted}>Not on this phone yet (sync again).</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  anyAi: {borderColor: colors.accent, borderWidth: 1},
  content: {padding: 16, gap: 14, paddingBottom: 32},
  gap: {gap: 10},
  sub: {color: colors.accent, fontSize: 13, fontWeight: '700', marginTop: 6},
  item: {gap: 2},
  priority: {fontSize: 12, fontWeight: '700'},
  row: {minHeight: 48, justifyContent: 'center', gap: 2, paddingVertical: 4},
  pressed: {opacity: 0.6},
  link: {color: colors.accent},
  failed: {color: colors.bad},
  field: {gap: 4},
  label: {color: colors.muted, fontSize: 13},
  input: {
    color: colors.text,
    backgroundColor: colors.cardAlt,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    textAlignVertical: 'top',
  },
});
