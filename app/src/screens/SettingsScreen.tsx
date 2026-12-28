import React, {useState} from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {ApiError, getHealth, getProgress, putProgress} from '../api';
import {Button} from '../components/ui';
import {
  getLessonStatuses,
  getProblemStatuses,
  setLessonStatus,
  setProblemStatus,
  type LessonStatus,
  type ProblemStatus,
} from '../storage/db';
import {emitChange} from '../storage/events';
import {getSettings, saveSettings} from '../storage/settings';
import {processQueue} from '../sync';
import {colors, common} from '../theme';

// Ordered: restore only moves a lesson forward in this list.
const LESSON_STATUSES: LessonStatus[] = ['not_started', 'in_progress', 'done'];
const PROBLEM_STATUSES = new Set<string>([
  'todo',
  'attempted',
  'solved',
  'revisit',
]);

export function SettingsScreen() {
  const initial = getSettings();
  const [serverUrl, setServerUrl] = useState(initial.serverUrl);
  const [token, setToken] = useState(initial.token);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try {
      Alert.alert('Done', await fn());
    } catch (e) {
      Alert.alert('Failed', e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    saveSettings({serverUrl, token});
    processQueue();
    Alert.alert('Saved', 'Settings saved. Queued questions will be sent now.');
  };

  const test = () =>
    run(async () => {
      saveSettings({serverUrl, token});
      const h = await getHealth();
      await getProgress(); // checks the token
      return `Server OK (mongo: ${h.mongo ? 'up' : 'down'}, redis: ${
        h.redis ? 'up' : 'down'
      }). Token accepted.`;
    });

  const backup = () =>
    run(async () => {
      await putProgress({
        lessons: getLessonStatuses(),
        problems: getProblemStatuses(),
      });
      return 'Progress backed up to the server.';
    });

  const restore = () =>
    run(async () => {
      const {snapshot} = await getProgress();
      if (!snapshot) {
        return 'No backup on the server yet.';
      }
      // Merge, never overwrite newer local progress: lessons only move forward,
      // and problem statuses are filled in only where the phone has none (or 'todo').
      const localLessons = getLessonStatuses();
      const localProblems = getProblemStatuses();
      let changed = 0;
      for (const [id, s] of Object.entries(snapshot.lessons)) {
        const local = localLessons[id] ?? 'not_started';
        if (
          LESSON_STATUSES.includes(s as LessonStatus) &&
          LESSON_STATUSES.indexOf(s as LessonStatus) >
            LESSON_STATUSES.indexOf(local)
        ) {
          setLessonStatus(id, s as LessonStatus);
          changed++;
        }
      }
      for (const [slug, s] of Object.entries(snapshot.problems)) {
        if (
          PROBLEM_STATUSES.has(s) &&
          (localProblems[slug] ?? 'todo') === 'todo'
        ) {
          setProblemStatus(slug, s as ProblemStatus);
          changed++;
        }
      }
      emitChange();
      return `Merged backup from ${new Date(
        snapshot.updatedAt,
      ).toLocaleString()}: ${changed} item(s) updated. Newer progress on this phone was kept.`;
    });

  return (
    <ScrollView
      style={common.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled">
      <View style={[common.card, styles.gap]}>
        <Text style={common.h2}>Server</Text>
        <Text style={common.muted}>
          The server proxies all AI calls. Lessons work without it.
        </Text>
        <Text style={styles.label}>Server URL</Text>
        <TextInput
          style={styles.input}
          value={serverUrl}
          onChangeText={setServerUrl}
          placeholder="https://your-server.example.com"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
        <Text style={styles.label}>App token</Text>
        <TextInput
          style={styles.input}
          value={token}
          onChangeText={setToken}
          placeholder="APP_TOKEN from server/.env"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
        />
        <Button title="Save" onPress={save} disabled={busy} />
        <Button
          title="Test connection"
          kind="secondary"
          onPress={test}
          disabled={busy}
        />
      </View>

      <View style={[common.card, styles.gap]}>
        <Text style={common.h2}>Progress backup</Text>
        <Text style={common.muted}>
          Progress is stored on the phone. Back it up before reinstalling.
        </Text>
        <Button
          title="Back up progress"
          kind="secondary"
          onPress={backup}
          disabled={busy}
        />
        <Button
          title="Restore progress"
          kind="secondary"
          onPress={restore}
          disabled={busy}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {padding: 16, gap: 14},
  gap: {gap: 10},
  label: {color: colors.muted, fontSize: 13, marginTop: 4},
  input: {
    color: colors.text,
    backgroundColor: colors.cardAlt,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
});
