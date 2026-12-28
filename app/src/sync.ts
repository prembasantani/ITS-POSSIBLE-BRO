import NetInfo from '@react-native-community/netinfo';
import {AppState} from 'react-native';
import {ApiError, postChat} from './api';
import {countQueued, insertAssistantMessage, nextQueued, setMessageStatus} from './storage/db';
import {emitChange} from './storage/events';
import {isConfigured} from './storage/settings';

let running = false;
let lastError: string | null = null;

export const getLastSyncError = () => lastError;

/**
 * Sends queued chat messages one at a time, oldest first.
 * Each message id doubles as the server's idempotency key, so retrying after a
 * timeout or a dropped connection never produces a second AI call.
 */
export async function processQueue(): Promise<void> {
  if (running || !isConfigured()) {return;}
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
          mode: msg.mode,
          message: msg.content,
          createdAt: msg.createdAt,
        });
        insertAssistantMessage({
          id: res.replyId,
          threadId: msg.threadId,
          lessonId: msg.lessonId,
          problemSlug: msg.problemSlug,
          mode: msg.mode,
          content: res.reply,
          createdAt: Math.max(Date.now(), msg.createdAt + 1),
        });
        setMessageStatus(msg.id, 'sent');
        lastError = null;
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError(String(e), null, true);
        lastError = err.message;
        if (err.retryable) {
          // Leave it queued and stop; the next trigger (network back, app resumed, timer) retries.
          setMessageStatus(msg.id, 'queued', err.message);
          emitChange();
          return;
        }
        setMessageStatus(msg.id, 'failed', err.message);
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
    if (state.isConnected && state.isInternetReachable !== false) {processQueue();}
  });
  const appSub = AppState.addEventListener('change', s => {
    if (s === 'active') {processQueue();}
  });
  // Patchy train network: NetInfo may not notice a recovered connection, so poll while work is waiting.
  const timer = setInterval(() => {
    if (AppState.currentState === 'active' && countQueued() > 0) {processQueue();}
  }, 30_000);
  processQueue();
  return () => {
    unsubNet();
    appSub.remove();
    clearInterval(timer);
  };
}
