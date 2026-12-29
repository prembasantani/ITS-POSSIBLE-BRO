import React, {useState} from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {copyText, getClipboardText, shareText} from '../clipboard';
import {allLessons, importLessons} from '../content';
import {focusToPlan, parsePasted, resolveNote} from '../promptKit';
import {addNote, deleteNote} from '../storage/db';
import {emitChange} from '../storage/events';
import {getPlan, savePlan} from '../storage/settings';
import {colors, common} from '../theme';
import {Button} from './ui';

/**
 * Saves LEARNING NOTE blocks and imports LESSON blocks from text pasted out of an AI chat.
 * Notes without a known lesson id are attached to `fallback` (the lesson you're on).
 */
export function applyPasted(
  text: string,
  current?: {lessonId: string; section: string},
): {message: string; templateOnly: boolean} {
  const {notes, lessons, focus, templateOnly} = parsePasted(text);
  const known = new Map(allLessons().map(l => [l.id, l]));
  let saved = 0;
  const lost: string[] = [];
  for (const n of notes) {
    const where = resolveNote(n, known, current);
    if (where) {
      addNote(where.lessonId, where.section, n.body);
      saved++;
    } else {
      lost.push(n.lessonId || '(no lesson id)');
    }
  }
  const {added, skipped} = importLessons(lessons);
  if (focus) {
    savePlan(focusToPlan(focus, known, getPlan()));
  }
  if (saved || focus) {
    emitChange();
  }
  const parts = [];
  if (saved) {
    parts.push(`${saved} learning note(s) saved.`);
  }
  if (focus) {
    parts.push('Focus plan saved to the Plan tab.');
  }
  if (added.length) {
    parts.push(
      `${added.length} lesson(s) added or updated: ${added
        .map(l => l.title)
        .join(', ')}.`,
    );
  }
  if (lost.length) {
    parts.push(`Note(s) skipped, unknown lesson: ${lost.join(', ')}.`);
  }
  if (skipped.length) {
    parts.push(`Skipped: ${skipped.join('; ')}.`);
  }
  if (!parts.length && templateOnly) {
    return {
      message:
        "That is the prompt, not the AI reply. Paste it into your AI app first, then copy the AI's answer back.",
      templateOnly: true,
    };
  }
  return {message: parts.join('\n'), templateOnly: false};
}

function Sheet({
  visible,
  onClose,
  title,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          style={styles.dismiss}
          onPress={onClose}
          importantForAccessibility="no"
          accessible={false}
        />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.headRow}>
            <Text style={[common.h2, styles.flex]} numberOfLines={2}>
              {title}
            </Text>
            <Pressable
              onPress={onClose}
              style={styles.close}
              accessibilityRole="button"
              accessibilityLabel="Close">
              <Text style={styles.closeText}>✕</Text>
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/** Per-section (or per-problem) study with any AI app: copy prompt, write notes, paste results. */
export function StudySheet({
  visible,
  onClose,
  title,
  prompt,
  lessonId,
  section,
  notes,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  prompt: string;
  lessonId: string;
  section: string;
  notes: {id: string; body: string; createdAt: number}[];
}) {
  const [draft, setDraft] = useState('');

  const saveDraft = () => {
    const text = draft.trim();
    if (!text) {
      return;
    }
    // A pasted AI block is parsed; anything else is saved as a plain note.
    const result = text.includes('=== ')
      ? applyPasted(text, {lessonId, section})
      : {message: '', templateOnly: false};
    if (result.templateOnly) {
      Alert.alert('Not saved', result.message);
      return;
    }
    if (!result.message) {
      addNote(lessonId, section, text);
      emitChange();
    }
    setDraft('');
    if (result.message) {
      Alert.alert('Saved', result.message);
    }
  };

  const pasteFromClipboard = async () => {
    const text = (await getClipboardText()).trim();
    if (!text) {
      Alert.alert('Clipboard is empty', 'Copy the AI reply first.');
      return;
    }
    const result = applyPasted(text, {lessonId, section});
    if (result.message) {
      Alert.alert(result.templateOnly ? 'Not saved' : 'Saved', result.message);
    } else {
      // No AI block found: put it in the box so it can be edited and saved as a plain note.
      setDraft(text);
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <Text style={styles.step}>1. Study it with any AI</Text>
      <Text style={common.muted}>
        The prompt includes this section, your goal and your earlier notes. It
        asks the AI to quiz you on failure modes and give you a summary block at
        the end. No server or API key needed.
      </Text>
      <View style={styles.row}>
        <Button
          title="Copy prompt"
          onPress={() => copyText(prompt)}
          style={styles.flex}
        />
        <Button
          title="Share to app"
          kind="secondary"
          onPress={() => shareText(prompt, title)}
          style={styles.flex}
        />
      </View>

      <Text style={styles.step}>2. Bring back what you learned</Text>
      <Text style={common.muted}>
        Paste the AI's summary block, or write in your own words what you knew
        and what you missed. Your notes shape the next prompts and AI sync.
      </Text>
      <Button
        title="Paste AI reply from clipboard"
        kind="secondary"
        onPress={pasteFromClipboard}
        style={styles.spaced}
      />
      <TextInput
        style={styles.input}
        value={draft}
        onChangeText={setDraft}
        placeholder="I knew… / I missed… / Focus next…"
        placeholderTextColor={colors.muted}
        multiline
        textAlignVertical="top"
      />
      <Button title="Save note" onPress={saveDraft} disabled={!draft.trim()} />

      {notes.length > 0 && (
        <>
          <Text style={styles.step}>Your notes ({notes.length})</Text>
          {[...notes].reverse().map(n => (
            <View key={n.id} style={[common.card, styles.note]}>
              <Text style={common.muted}>
                {new Date(n.createdAt).toLocaleDateString()}
              </Text>
              <Text style={common.body} selectable>
                {n.body}
              </Text>
              <Pressable
                onPress={() =>
                  Alert.alert('Delete this note?', undefined, [
                    {text: 'Cancel', style: 'cancel'},
                    {
                      text: 'Delete',
                      style: 'destructive',
                      onPress: () => {
                        deleteNote(n.id);
                        emitChange();
                      },
                    },
                  ])
                }
                style={styles.delete}
                accessibilityRole="button"
                accessibilityLabel="Delete note">
                <Text style={styles.deleteText}>Delete</Text>
              </Pressable>
            </View>
          ))}
        </>
      )}
      <View style={styles.bottomPad} />
    </Sheet>
  );
}

/** Plan tab: copy the course-update prompt, then paste the AI's lessons and notes back. */
export function CourseSheet({
  visible,
  onClose,
  prompt,
  noteCount,
}: {
  visible: boolean;
  onClose: () => void;
  prompt: string;
  noteCount: number;
}) {
  const [draft, setDraft] = useState('');
  const run = (text: string) => {
    const {message, templateOnly} = applyPasted(text);
    Alert.alert(
      templateOnly ? 'Not imported' : message ? 'Imported' : 'Nothing found',
      message ||
        'No FOCUS, LESSON or LEARNING NOTE blocks were found. Paste the whole AI reply.',
    );
    if (message && !templateOnly) {
      setDraft('');
    }
  };
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Update my course with any AI">
      <Text style={styles.step}>1. Copy the course prompt</Text>
      <Text style={common.muted}>
        It contains your goal, progress, {noteCount} learning note(s) and the
        lesson list. The AI replies with a short plan and up to 3 new or
        improved lessons. Done and settled lessons are never changed.
      </Text>
      <View style={styles.row}>
        <Button
          title="Copy prompt"
          onPress={() => copyText(prompt)}
          style={styles.flex}
        />
        <Button
          title="Share to app"
          kind="secondary"
          onPress={() => shareText(prompt, 'Course update')}
          style={styles.flex}
        />
      </View>
      <Text style={styles.step}>2. Paste the AI's reply</Text>
      <Button
        title="Paste from clipboard and import"
        onPress={async () => run(await getClipboardText())}
        style={styles.spaced}
      />
      <TextInput
        style={styles.input}
        value={draft}
        onChangeText={setDraft}
        placeholder="…or paste the reply here"
        placeholderTextColor={colors.muted}
        multiline
        textAlignVertical="top"
      />
      <Button
        title="Import"
        kind="secondary"
        onPress={() => run(draft)}
        disabled={!draft.trim()}
      />
      <View style={styles.bottomPad} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  backdrop: {flex: 1, backgroundColor: 'rgba(0,0,0,0.55)'},
  dismiss: {flex: 1},
  sheet: {
    maxHeight: '88%',
    backgroundColor: colors.card,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    marginBottom: 8,
  },
  headRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  close: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeText: {color: colors.muted, fontSize: 18},
  step: {
    color: colors.accent,
    fontWeight: '700',
    fontSize: 14,
    marginTop: 16,
    marginBottom: 4,
  },
  row: {flexDirection: 'row', gap: 10, marginTop: 10},
  flex: {flex: 1},
  spaced: {marginTop: 10},
  input: {
    minHeight: 110,
    maxHeight: 220,
    color: colors.text,
    backgroundColor: colors.cardAlt,
    borderRadius: 12,
    padding: 12,
    fontSize: 15,
    marginVertical: 10,
  },
  note: {marginTop: 8, gap: 6},
  delete: {alignSelf: 'flex-end', minHeight: 48, justifyContent: 'center'},
  deleteText: {color: colors.bad, fontWeight: '600'},
  bottomPad: {height: 32},
});
