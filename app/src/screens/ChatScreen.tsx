import React, {useEffect, useLayoutEffect, useMemo, useState} from 'react';
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {getChatHistory} from '../api';
import {MarkdownView} from '../components/MarkdownView';
import {Chip} from '../components/ui';
import {contentRevision, getLesson, getProblem} from '../content';
import {threadIdFor, type StackProps} from '../navigation';
import {
  addUserMessage,
  insertRestoredMessage,
  listMessages,
  resetForRetry,
  type ChatMessage,
  type ChatMode,
} from '../storage/db';
import {emitChange, useDbValue} from '../storage/events';
import {isConfigured} from '../storage/settings';
import {processQueue} from '../sync';
import {colors, common} from '../theme';

const PLACEHOLDER = {
  discuss: 'Ask about this lesson…',
  critique: 'Explain your approach as you would to an interviewer…',
};

/** One-tap follow-ups: a short chip label and the fuller instruction that is sent. */
const QUICK_PROMPTS: Record<ChatMode, {label: string; text: string}[]> = {
  discuss: [
    {
      label: 'Explain simpler',
      text: 'Explain this more simply, with an analogy and a small example.',
    },
    {
      label: 'Real-world example',
      text: 'Give me a real-world example of this from a production system, and what goes wrong there in practice.',
    },
    {
      label: 'Go deeper',
      text: 'Go one level deeper: the internals, trade-offs and edge cases a senior engineer should know.',
    },
    {
      label: 'Quiz me',
      text: 'Quiz me on this with 3 short questions, one at a time. Wait for my answer before giving feedback.',
    },
    {
      label: 'Interview angle',
      text: 'How does this come up in a Senior Backend / SDE-2 interview? Give likely questions, follow-ups and what a strong answer covers.',
    },
  ],
  critique: [
    {
      label: 'Give me a hint',
      text: 'Give me a small hint towards the optimal approach without revealing the full solution.',
    },
    {
      label: 'What edge cases did I miss?',
      text: 'Which edge cases does my approach miss or handle wrongly? Give concrete inputs.',
    },
    {
      label: 'Optimal approach?',
      text: 'What is the optimal approach and its time/space complexity? Explain the idea in words first, then show it in TypeScript.',
    },
  ],
};

export function ChatScreen({route, navigation}: StackProps<'Chat'>) {
  const {lessonId, mode, problemSlug, section} = route.params;
  const threadId = threadIdFor(lessonId, problemSlug, section);
  const rev = useDbValue(contentRevision, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const lesson = useMemo(() => getLesson(lessonId), [lessonId, rev]);
  const problem = problemSlug ? getProblem(problemSlug) : undefined;
  const messages = useDbValue(() => listMessages(threadId), [threadId]);
  const [text, setText] = useState('');

  useLayoutEffect(() => {
    navigation.setOptions({
      title: problem
        ? `Approach: ${problem.title}`
        : section
        ? `Section: ${section}`
        : `Discuss: ${lesson?.title ?? ''}`,
    });
  }, [navigation, lesson, problem, section]);

  // After a reinstall the local thread is empty; pull the history the server kept.
  useEffect(() => {
    if (listMessages(threadId).length > 0 || !isConfigured()) {
      return;
    }
    getChatHistory(threadId)
      .then(({messages: remote}) => {
        for (const m of remote) {
          insertRestoredMessage({
            ...m,
            threadId,
            lessonId,
            problemSlug: problemSlug ?? null,
            section: section ?? null,
            mode,
          });
        }
        if (remote.length) {
          emitChange();
        }
      })
      .catch(() => {});
  }, [threadId, lessonId, problemSlug, section, mode]);

  const send = (raw: string) => {
    const content = raw.trim();
    if (!content) {
      return;
    }
    addUserMessage({
      threadId,
      lessonId,
      problemSlug: problemSlug ?? null,
      section: section ?? null,
      mode,
      content,
    });
    emitChange();
    processQueue();
  };

  const waiting = messages.some(
    m => m.role === 'user' && (m.status === 'sending' || m.status === 'queued'),
  );

  return (
    // android:windowSoftInputMode="adjustResize" already shrinks the window for the keyboard,
    // so no KeyboardAvoidingView (it would resize a second time).
    <View style={common.screen}>
      <FlatList
        data={[...messages].reverse()}
        inverted
        keyExtractor={m => m.id}
        contentContainerStyle={styles.list}
        renderItem={({item}) => <Bubble message={item} />}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={common.muted}>
              {mode === 'critique'
                ? 'Describe your approach in words: the idea, data structures, complexity and edge cases. The AI will critique it like an interviewer.'
                : section
                ? `The AI has this lesson as context and knows you are asking about "${section}". Questions asked offline are queued and sent when you have network.`
                : 'The AI already has this lesson as context. Ask anything about it. Questions asked offline are queued and sent when you have network.'}
            </Text>
          </View>
        }
      />
      {waiting && (
        <Text style={styles.waiting}>
          Waiting for the server… queued messages send automatically.
        </Text>
      )}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={styles.prompts}
        contentContainerStyle={styles.promptsContent}>
        {QUICK_PROMPTS[mode].map(p => (
          <Chip key={p.label} label={p.label} onPress={() => send(p.text)} />
        ))}
      </ScrollView>
      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={setText}
          placeholder={PLACEHOLDER[mode]}
          placeholderTextColor={colors.muted}
          multiline
        />
        <Pressable
          onPress={() => {
            send(text);
            setText('');
          }}
          accessibilityRole="button"
          accessibilityLabel="Send message"
          style={({pressed}) => [styles.send, pressed && styles.pressed]}>
          <Text style={styles.sendText}>Send</Text>
        </Pressable>
      </View>
    </View>
  );
}

function Bubble({message: m}: {message: ChatMessage}) {
  const mine = m.role === 'user';
  return (
    <View style={[styles.bubble, mine ? styles.mine : styles.theirs]}>
      {mine ? (
        <Text style={common.body}>{m.content}</Text>
      ) : (
        <MarkdownView>{m.content}</MarkdownView>
      )}
      {mine && m.status !== 'sent' && <StatusLine message={m} />}
    </View>
  );
}

function StatusLine({message: m}: {message: ChatMessage}) {
  if (m.status === 'failed') {
    return (
      <View>
        <Text style={[styles.status, styles.failed]}>Failed: {m.error}</Text>
        <Pressable
          onPress={() => {
            resetForRetry(m.id);
            emitChange();
            processQueue();
          }}
          accessibilityRole="button"
          accessibilityLabel="Retry sending this message"
          style={({pressed}) => [styles.retry, pressed && styles.pressed]}>
          <Text style={styles.retryText}>Retry</Text>
        </Pressable>
      </View>
    );
  }
  const label =
    m.status === 'sending'
      ? 'Sending…'
      : m.error
      ? `Queued (${m.error})`
      : 'Queued, sends when online';
  return <Text style={styles.status}>{label}</Text>;
}

const styles = StyleSheet.create({
  list: {padding: 12, gap: 10, flexGrow: 1},
  // FlatList already flips ListEmptyComponent back when inverted, so no transform here.
  empty: {padding: 24},
  bubble: {borderRadius: 12, padding: 12, maxWidth: '100%'},
  mine: {backgroundColor: '#1d3557', alignSelf: 'flex-end', maxWidth: '88%'},
  theirs: {backgroundColor: colors.card, alignSelf: 'stretch'},
  status: {color: colors.muted, fontSize: 12, marginTop: 6},
  failed: {color: colors.bad},
  retry: {
    alignSelf: 'flex-start',
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 16,
    marginTop: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.bad,
  },
  retryText: {color: colors.bad, fontWeight: '600'},
  pressed: {opacity: 0.6},
  waiting: {
    color: colors.muted,
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 4,
  },
  prompts: {
    flexGrow: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  promptsContent: {paddingHorizontal: 8},
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    padding: 8,
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.card,
  },
  input: {
    flex: 1,
    maxHeight: 140,
    color: colors.text,
    backgroundColor: colors.cardAlt,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  send: {
    backgroundColor: colors.accent,
    borderRadius: 10,
    paddingHorizontal: 16,
    minHeight: 48,
    justifyContent: 'center',
  },
  sendText: {color: '#fff', fontWeight: '600'},
});
