import type {ChatStore, Coordinator, ProgressSnapshot, StoredMessage} from './types';

/** In-memory implementations used by tests. */
export class MemoryChatStore implements ChatStore {
  messages: StoredMessage[] = [];
  progress: ProgressSnapshot | null = null;

  async findReply(id: string) {
    return this.messages.find(m => m.replyTo === id) ?? null;
  }
  async history(threadId: string, limit: number) {
    return this.messages.filter(m => m.threadId === threadId).slice(-limit);
  }
  async saveExchange(user: StoredMessage, reply: StoredMessage) {
    for (const m of [user, reply]) {
      if (!this.messages.some(x => x.clientMessageId === m.clientMessageId)) this.messages.push(m);
    }
  }
  async getProgress() {
    return this.progress;
  }
  async saveProgress(snapshot: ProgressSnapshot) {
    this.progress = snapshot;
  }
}

export class MemoryCoordinator implements Coordinator {
  locks = new Set<string>();
  counters = new Map<string, number>();

  async acquire(key: string) {
    if (this.locks.has(key)) return false;
    this.locks.add(key);
    return true;
  }
  async release(key: string) {
    this.locks.delete(key);
  }
  async hit(key: string) {
    const n = (this.counters.get(key) ?? 0) + 1;
    this.counters.set(key, n);
    return n;
  }
}
