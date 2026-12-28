import React, {useEffect, useLayoutEffect, useState} from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {getChatHistory} from '../api';
import {MarkdownView} from '../components/MarkdownView';
import {getLesson, getProblem} from '../content';
import {threadIdFor, type StackProps} from '../navigation';
import {
  addUserMessage,
  insertRestoredMessage,
  listMessages,
  resetForRetry,
  type ChatMessage,
} from '../storage/db';
import {emitChange, useDbValue} from '../storage/events';
import {isConfigured} from '../storage/settings';
import {processQueue} from '../sync';
import {colors, common} from '../theme';

const PLACEHOLDER = {
  discuss: 'Ask about this lesson…',
  critique: 'Explain your approach as you would to an interviewer…',
};

export function ChatScreen({route, navigation}: StackProps<'Chat'>) {
  const {lessonId, mode, problemSlug} = route.params;
  const threadId = threadIdFor(lessonId, problemSlug);
  const lesson = getLesson(lessonId);
  const problem = problemSlug ? getProblem(problemSlug) : undefined;
  const messages = useDbValue(() => listMessages(threadId), [threadId]);
  const [text, setText] = useState('');

  useLayoutEffect(() => {
    navigation.setOptions({
      title: problem
        ? `Approach: ${problem.title}`
        : `Discuss: ${lesson?.title ?? ''}`,
    });
  }, [navigation, lesson, problem]);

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
            mode,
          });
        }
        if (remote.length) {
          emitChange();
        }
      })
      .catch(() => {});
  }, [threadId, lessonId, problemSlug, mode]);

  const send = () => {
    const content = text.trim();
    if (!content) {
      return;
    }
    addUserMessage({
      threadId,
      lessonId,
      problemSlug: problemSlug ?? null,
      mode,
      content,
    });
    setText('');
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
          onPress={send}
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
