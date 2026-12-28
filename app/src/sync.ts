import NetInfo from '@react-native-community/netinfo';
import {AppState} from 'react-native';
import {ApiError, postChat} from './api';
import {getLesson} from './content';
import {syncContent} from './contentSync';
import {
  countQueued,
  insertAssistantMessage,
  nextQueued,
  recordFailedAttempt,
  setMessageStatus,
} from './storage/db';
import {emitChange} from './storage/events';
import {isConfigured} from './storage/settings';

/** After this many server errors (5xx) a message is marked failed so later messages can go through. */
export const MAX_SERVER_ATTEMPTS = 5;

let running = false;
let lastError: string | null = null;

export const getLastSyncError = () => lastError;

/**
 * Sends queued chat messages one at a time, oldest first.
 * Each message id doubles as the server's idempotency key, so retrying after a
 * timeout or a dropped connection never produces a second AI call.
 */
export async function processQueue(): Promise<void> {
  if (running || !isConfigured()) {
    return;
  }
  running = true;
  try {
    for (let msg = nextQueued(); msg; msg = nextQueued()) {
      setMessageStatus(msg.id, 'sending');
      emitChange();
      try {
        const res = await postChat({
          clientMessageId: msg.id,
          threadId: msg.threadId,
          lessonId: msg.lessonId,
          problemSlug: msg.problemSlug ?? undefined,
          section: msg.section ? msg.section.slice(0, 200) : undefined,
          lessonVersion: getLesson(msg.lessonId)?.version,
          mode: msg.mode,
          message: msg.content,
          createdAt: msg.createdAt,
        });
        insertAssistantMessage({
          id: res.replyId,
          threadId: msg.threadId,
          lessonId: msg.lessonId,
          problemSlug: msg.problemSlug,
          section: msg.section,
          mode: msg.mode,
          content: res.reply,
          createdAt: Math.max(Date.now(), msg.createdAt + 1),
        });
        setMessageStatus(msg.id, 'sent');
        lastError = null;
      } catch (e) {
        const err =
          e instanceof ApiError ? e : new ApiError(String(e), null, true);
        lastError = err.message;
        const serverError = err.status !== null && err.status >= 500;
        if (!err.retryable) {
          setMessageStatus(msg.id, 'failed', err.message);
        } else if (
          serverError &&
          recordFailedAttempt(msg.id, err.message) >= MAX_SERVER_ATTEMPTS
        ) {
          // Give up on this one message (the user can tap Retry) and move on to the next.
          setMessageStatus(msg.id, 'failed', err.message);
        } else {
          // Offline, timeout, 401/409/429, or a server error under the cap: wait for the
          // next trigger (network back, app resumed, 30 s timer). Offline time is not counted.
          if (!serverError) {
            setMessageStatus(msg.id, 'queued', err.message);
          }
          emitChange();
          return;
        }
      }
      emitChange();
    }
  } finally {
    running = false;
  }
}

/** Starts background triggers for the queue. Returns a cleanup function. */
export function startSync(): () => void {
  const unsubNet = NetInfo.addEventListener(state => {
    if (state.isConnected && state.isInternetReachable !== false) {
      processQueue();
    }
  });
  const appSub = AppState.addEventListener('change', s => {
    if (s === 'active') {
      processQueue();
    }
  });
  // Patchy train network: NetInfo may not notice a recovered connection, so poll while work is waiting.
  const timer = setInterval(() => {
    if (AppState.currentState === 'active' && countQueued() > 0) {
      processQueue();
    }
  }, 30_000);
  processQueue();
  // Quiet content pull at startup, so finished AI lessons arrive without opening the Plan tab.
  if (isConfigured()) {
    NetInfo.fetch()
      .then(state => {
        if (state.isConnected && state.isInternetReachable !== false) {
          return syncContent(false);
        }
      })
      .catch(() => {});
  }
  return () => {
    unsubNet();
    appSub.remove();
    clearInterval(timer);
  };
}
