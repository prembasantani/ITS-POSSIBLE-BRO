import {open} from '@op-engineering/op-sqlite';
import type {SectionNote} from '../promptKit';

const db = open({name: 'its-possible.sqlite'});

export type LessonStatus = 'not_started' | 'in_progress' | 'done';
export type ProblemStatus = 'todo' | 'attempted' | 'solved' | 'revisit';
export type ChatMode = 'discuss' | 'critique';
export type MessageStatus =
  | 'queued'
  | 'sending'
  | 'sent'
  | 'failed'
  | 'received';

export interface ChatMessage {
  id: string;
  threadId: string;
  lessonId: string;
  problemSlug: string | null;
  /** Lesson section heading for per-section chats, else null. */
  section: string | null;
  mode: ChatMode;
  role: 'user' | 'assistant';
  content: string;
  status: MessageStatus;
  error: string | null;
  attempts: number;
  createdAt: number;
}

export function initDb() {
  db.executeSync(`CREATE TABLE IF NOT EXISTS lesson_progress (
    lesson_id TEXT PRIMARY KEY, status TEXT NOT NULL, updated_at INTEGER NOT NULL, completed_at INTEGER)`);
  db.executeSync(`CREATE TABLE IF NOT EXISTS problem_status (
    slug TEXT PRIMARY KEY, status TEXT NOT NULL, updated_at INTEGER NOT NULL)`);
  db.executeSync(`CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, lesson_id TEXT NOT NULL, problem_slug TEXT,
    mode TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, status TEXT NOT NULL,
    error TEXT, created_at INTEGER NOT NULL)`);
  db.executeSync(
    'CREATE INDEX IF NOT EXISTS chat_thread_idx ON chat_messages (thread_id, created_at)',
  );
  db.executeSync(
    'CREATE INDEX IF NOT EXISTS chat_status_idx ON chat_messages (status, created_at)',
  );
  db.executeSync(`CREATE TABLE IF NOT EXISTS section_notes (
    id TEXT PRIMARY KEY, lesson_id TEXT NOT NULL, section TEXT NOT NULL, body TEXT NOT NULL,
    created_at INTEGER NOT NULL)`);
  db.executeSync(
    'CREATE INDEX IF NOT EXISTS section_notes_idx ON section_notes (lesson_id, section, created_at)',
  );
  db.executeSync(`CREATE TABLE IF NOT EXISTS content_lessons (
    id TEXT PRIMARY KEY, json TEXT NOT NULL, version INTEGER NOT NULL, source TEXT NOT NULL,
    updated_at INTEGER NOT NULL)`);
  // v1 -> v2: count failed send attempts so one bad message can't block the queue forever.
  addColumnIfMissing(
    'chat_messages',
    'attempts',
    'attempts INTEGER NOT NULL DEFAULT 0',
  );
  // v2 -> v3: per-section chats and "Keep this version" for lessons.
  addColumnIfMissing('chat_messages', 'section', 'section TEXT');
  addColumnIfMissing(
    'lesson_progress',
    'settled',
    'settled INTEGER NOT NULL DEFAULT 0',
  );
  // A send interrupted by the app being killed goes back to the queue. The server is idempotent.
  db.executeSync(
    "UPDATE chat_messages SET status = 'queued' WHERE status = 'sending'",
  );
}

function addColumnIfMissing(table: string, column: string, ddl: string) {
  const cols = db.executeSync(`PRAGMA table_info(${table})`).rows;
  if (!cols.some(c => c.name === column)) {
    db.executeSync(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}

// ---------- lesson progress ----------

export function getLessonStatuses(): Record<string, LessonStatus> {
  const out: Record<string, LessonStatus> = {};
  for (const r of db.executeSync(
    'SELECT lesson_id, status FROM lesson_progress',
  ).rows) {
    out[r.lesson_id as string] = r.status as LessonStatus;
  }
  return out;
}

/** Marks a lesson in progress when first opened; never downgrades "done". */
export function markLessonOpened(id: string) {
  db.executeSync(
    "INSERT OR IGNORE INTO lesson_progress (lesson_id, status, updated_at) VALUES (?, 'in_progress', ?)",
    [id, Date.now()],
  );
}

export function setLessonStatus(id: string, status: LessonStatus) {
  const now = Date.now();
  db.executeSync(
    `INSERT INTO lesson_progress (lesson_id, status, updated_at, completed_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(lesson_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at,
       completed_at = excluded.completed_at`,
    [id, status, now, status === 'done' ? now : null],
  );
}

/**
 * When a course lesson replaces older lessons, "done" on any old lesson marks the new one done.
 * Never overwrites an existing row for the new lesson and never touches the old rows.
 * Returns the number of lessons marked done.
 */
export function carryOverDone(pairs: {newId: string; oldIds: string[]}[]) {
  let changed = 0;
  const now = Date.now();
  for (const {newId: lessonId, oldIds} of pairs) {
    if (!lessonId || !oldIds.length) {
      continue;
    }
    const marks = oldIds.map(() => '?').join(', ');
    const r = db.executeSync(
      `INSERT OR IGNORE INTO lesson_progress (lesson_id, status, updated_at, completed_at)
       SELECT ?, 'done', ?, MAX(completed_at) FROM lesson_progress
       WHERE lesson_id IN (${marks}) AND status = 'done' HAVING COUNT(*) > 0`,
      [lessonId, now, ...oldIds],
    );
    changed += r.rowsAffected ?? 0;
  }
  return changed;
}

/** Lessons the user chose to keep as they are ("settled"); sync never replaces them. */
export function getSettledIds(): string[] {
  return db
    .executeSync('SELECT lesson_id FROM lesson_progress WHERE settled = 1')
    .rows.map(r => r.lesson_id as string);
}

export function setSettled(id: string, settled: boolean) {
  db.executeSync(
    "INSERT OR IGNORE INTO lesson_progress (lesson_id, status, updated_at) VALUES (?, 'in_progress', ?)",
    [id, Date.now()],
  );
  db.executeSync(
    'UPDATE lesson_progress SET settled = ?, updated_at = ? WHERE lesson_id = ?',
    [settled ? 1 : 0, Date.now(), id],
  );
}

// ---------- synced lessons (overlay on the bundled catalog) ----------

/** Raw JSON of every synced lesson; content.ts validates and merges them. */
export function listOverlayLessons(): string[] {
  return db
    .executeSync('SELECT json FROM content_lessons')
    .rows.map(r => r.json as string);
}

export function upsertOverlayLesson(l: {
  id: string;
  version: number;
  source: string;
}) {
  db.executeSync(
    `INSERT INTO content_lessons (id, json, version, source, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET json = excluded.json, version = excluded.version,
       source = excluded.source, updated_at = excluded.updated_at`,
    [l.id, JSON.stringify(l), l.version, l.source, Date.now()],
  );
}

export function deleteOverlayLesson(id: string) {
  db.executeSync('DELETE FROM content_lessons WHERE id = ?', [id]);
}

// ---------- problem status ----------

export function getProblemStatuses(): Record<string, ProblemStatus> {
  const out: Record<string, ProblemStatus> = {};
  for (const r of db.executeSync('SELECT slug, status FROM problem_status')
    .rows) {
    out[r.slug as string] = r.status as ProblemStatus;
  }
  return out;
}

export function setProblemStatus(slug: string, status: ProblemStatus) {
  db.executeSync(
    `INSERT INTO problem_status (slug, status, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(slug) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
    [slug, status, Date.now()],
  );
}

// ---------- chat ----------

const rowToMessage = (r: Record<string, unknown>): ChatMessage => ({
  id: r.id as string,
  threadId: r.thread_id as string,
  lessonId: r.lesson_id as string,
  problemSlug: (r.problem_slug as string | null) ?? null,
  section: (r.section as string | null) ?? null,
  mode: r.mode as ChatMode,
  role: r.role as 'user' | 'assistant',
  content: r.content as string,
  status: r.status as MessageStatus,
  error: (r.error as string | null) ?? null,
  attempts: Number(r.attempts ?? 0),
  createdAt: r.created_at as number,
});

export function listMessages(threadId: string): ChatMessage[] {
  return db
    .executeSync(
      'SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at, rowid',
      [threadId],
    )
    .rows.map(rowToMessage);
}

export function newId(): string {
  const rand = Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  return `${Date.now().toString(36)}${rand}`;
}

export function addUserMessage(
  m: Pick<
    ChatMessage,
    'threadId' | 'lessonId' | 'problemSlug' | 'section' | 'mode' | 'content'
  >,
) {
  const id = newId();
  db.executeSync(
    `INSERT INTO chat_messages (id, thread_id, lesson_id, problem_slug, section, mode, role, content, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'user', ?, 'queued', ?)`,
    [
      id,
      m.threadId,
      m.lessonId,
      m.problemSlug,
      m.section,
      m.mode,
      m.content,
      Date.now(),
    ],
  );
  return id;
}

/** Oldest message waiting to be sent. Messages are sent one at a time, in order. */
export function nextQueued(): ChatMessage | null {
  const r = db.executeSync(
    "SELECT * FROM chat_messages WHERE status = 'queued' ORDER BY created_at, rowid LIMIT 1",
  ).rows[0];
  return r ? rowToMessage(r) : null;
}

export function countQueued(): number {
  const r = db.executeSync(
    "SELECT COUNT(*) AS n FROM chat_messages WHERE status IN ('queued', 'sending')",
  ).rows[0];
  return Number(r?.n ?? 0);
}

/** Records a failed send attempt and returns the new attempt count. */
export function recordFailedAttempt(id: string, error: string): number {
  db.executeSync(
    "UPDATE chat_messages SET status = 'queued', error = ?, attempts = attempts + 1 WHERE id = ?",
    [error, id],
  );
  const r = db.executeSync('SELECT attempts FROM chat_messages WHERE id = ?', [
    id,
  ]).rows[0];
  return Number(r?.attempts ?? 0);
}

/** Manual retry from the chat screen: back to the queue with a fresh attempt count. */
export function resetForRetry(id: string) {
  db.executeSync(
    "UPDATE chat_messages SET status = 'queued', error = NULL, attempts = 0 WHERE id = ?",
    [id],
  );
}

export function setMessageStatus(
  id: string,
  status: MessageStatus,
  error: string | null = null,
) {
  db.executeSync(
    'UPDATE chat_messages SET status = ?, error = ? WHERE id = ?',
    [status, error, id],
  );
}

export function insertAssistantMessage(
  m: Omit<ChatMessage, 'role' | 'status' | 'error' | 'attempts'>,
) {
  db.executeSync(
    `INSERT OR IGNORE INTO chat_messages (id, thread_id, lesson_id, problem_slug, section, mode, role, content, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'assistant', ?, 'received', ?)`,
    [
      m.id,
      m.threadId,
      m.lessonId,
      m.problemSlug,
      m.section,
      m.mode,
      m.content,
      m.createdAt,
    ],
  );
}

/** Used to restore a thread from the server after a reinstall. */
export function insertRestoredMessage(
  m: Omit<ChatMessage, 'status' | 'error' | 'attempts'>,
) {
  db.executeSync(
    `INSERT OR IGNORE INTO chat_messages (id, thread_id, lesson_id, problem_slug, section, mode, role, content, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      m.id,
      m.threadId,
      m.lessonId,
      m.problemSlug,
      m.section,
      m.mode,
      m.role,
      m.content,
      m.role === 'user' ? 'sent' : 'received',
      m.createdAt,
    ],
  );
}

/** Lessons marked done in the last 7 days (for the home screen's weekly count). */
export function countDoneSince(sinceMs: number): number {
  const r = db.executeSync(
    "SELECT COUNT(*) AS n FROM lesson_progress WHERE status = 'done' AND completed_at >= ?",
    [sinceMs],
  ).rows[0];
  return Number(r?.n ?? 0);
}

// ---------- learning notes (what you knew / your gaps, per section) ----------

const rowToNote = (r: Record<string, unknown>): SectionNote => ({
  id: r.id as string,
  lessonId: r.lesson_id as string,
  section: r.section as string,
  body: r.body as string,
  createdAt: Number(r.created_at),
});

export function addNote(lessonId: string, section: string, body: string) {
  db.executeSync(
    'INSERT INTO section_notes (id, lesson_id, section, body, created_at) VALUES (?, ?, ?, ?, ?)',
    [newId(), lessonId, section, body.trim(), Date.now()],
  );
}

export function deleteNote(id: string) {
  db.executeSync('DELETE FROM section_notes WHERE id = ?', [id]);
}

/** Notes for one section ('' = whole lesson), oldest first. */
export function listNotes(lessonId: string, section: string): SectionNote[] {
  return db
    .executeSync(
      'SELECT * FROM section_notes WHERE lesson_id = ? AND section = ? ORDER BY created_at, rowid',
      [lessonId, section],
    )
    .rows.map(rowToNote);
}

/** Note counts per section ('' = whole lesson) for one lesson. */
export function noteCounts(lessonId: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of db.executeSync(
    'SELECT section, COUNT(*) AS n FROM section_notes WHERE lesson_id = ? GROUP BY section',
    [lessonId],
  ).rows) {
    out[r.section as string] = Number(r.n);
  }
  return out;
}

/** The most recent notes across all lessons, oldest first. */
export function listAllNotes(limit = 200): SectionNote[] {
  return db
    .executeSync(
      'SELECT * FROM section_notes ORDER BY created_at DESC, rowid DESC LIMIT ?',
      [limit],
    )
    .rows.map(rowToNote)
    .reverse();
}

export function countNotes(): number {
  const r = db.executeSync('SELECT COUNT(*) AS n FROM section_notes').rows[0];
  return Number(r?.n ?? 0);
}
