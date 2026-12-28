/**
 * Offline chat queue: ordering, retry rules and the server-error cap.
 * Native modules are replaced with an in-memory fake of storage/db.
 */
import type {ChatMessage} from '../src/storage/db';

type Row = ChatMessage;
const mockRows: Row[] = [];

jest.mock('@react-native-community/netinfo', () => ({
  addEventListener: jest.fn(() => () => {}),
}));
jest.mock('../src/storage/settings', () => ({isConfigured: () => true}));
jest.mock('../src/content', () => ({
  getLesson: (id: string) => (id === 'l' ? {id: 'l', version: 2} : undefined),
}));
jest.mock('../src/storage/events', () => ({emitChange: jest.fn()}));
jest.mock('../src/storage/db', () => ({
  nextQueued: () =>
    [...mockRows]
      .filter(r => r.status === 'queued')
      .sort((a, b) => a.createdAt - b.createdAt)[0] ?? null,
  countQueued: () =>
    mockRows.filter(r => r.status === 'queued' || r.status === 'sending')
      .length,
  setMessageStatus: (
    id: string,
    status: Row['status'],
    error: string | null = null,
  ) => {
    const r = mockRows.find(x => x.id === id)!;
    r.status = status;
    r.error = error;
  },
  recordFailedAttempt: (id: string, error: string) => {
    const r = mockRows.find(x => x.id === id)!;
    r.status = 'queued';
    r.error = error;
    r.attempts += 1;
    return r.attempts;
  },
  insertAssistantMessage: (
    m: Omit<Row, 'role' | 'status' | 'error' | 'attempts'>,
  ) => {
    if (!mockRows.some(r => r.id === m.id)) {
      mockRows.push({
        ...m,
        role: 'assistant',
        status: 'received',
        error: null,
        attempts: 0,
      });
    }
  },
}));

const mockPostChat = jest.fn();
jest.mock('../src/api', () => {
  const actual = jest.requireActual('../src/api');
  return {...actual, postChat: (...args: unknown[]) => mockPostChat(...args)};
});

import {ApiError} from '../src/api';
import {MAX_SERVER_ATTEMPTS, processQueue} from '../src/sync';

const user = (id: string, createdAt: number): Row => ({
  id,
  threadId: 't',
  lessonId: 'l',
  problemSlug: null,
  section: null,
  mode: 'discuss',
  role: 'user',
  content: `q-${id}`,
  status: 'queued',
  error: null,
  attempts: 0,
  createdAt,
});
const statusOf = (id: string) => mockRows.find(r => r.id === id)?.status;

beforeEach(() => {
  mockRows.length = 0;
  mockPostChat.mockReset();
});

it('sends queued messages oldest first and stores replies', async () => {
  mockRows.push(user('b', 2), user('a', 1));
  mockPostChat.mockImplementation(async (p: {clientMessageId: string}) => ({
    reply: `r-${p.clientMessageId}`,
    replyId: `${p.clientMessageId}-reply`,
    cached: false,
  }));
  await processQueue();
  expect(mockPostChat.mock.calls.map(c => c[0].clientMessageId)).toEqual([
    'a',
    'b',
  ]);
  expect(statusOf('a')).toBe('sent');
  expect(statusOf('b')).toBe('sent');
  expect(mockRows.filter(r => r.role === 'assistant')).toHaveLength(2);
});

it('keeps the message queued and stops when offline, without counting an attempt', async () => {
  mockRows.push(user('a', 1), user('b', 2));
  mockPostChat.mockRejectedValue(
    new ApiError('No connection to the server', null, true),
  );
  await processQueue();
  expect(mockPostChat).toHaveBeenCalledTimes(1);
  expect(statusOf('a')).toBe('queued');
  expect(mockRows[0].attempts).toBe(0);
});

it('marks a 400 as failed and continues with the next message', async () => {
  mockRows.push(user('a', 1), user('b', 2));
  mockPostChat
    .mockRejectedValueOnce(new ApiError('unknown lessonId', 400, false))
    .mockResolvedValueOnce({reply: 'ok', replyId: 'b-reply', cached: false});
  await processQueue();
  expect(statusOf('a')).toBe('failed');
  expect(statusOf('b')).toBe('sent');
});

it(`gives up on a message after ${MAX_SERVER_ATTEMPTS} server errors so the queue is not blocked`, async () => {
  mockRows.push(user('a', 1), user('b', 2));
  mockPostChat.mockImplementation(async (p: {clientMessageId: string}) => {
    if (p.clientMessageId === 'a') {
      throw new ApiError('upstream error', 502, true);
    }
    return {reply: 'ok', replyId: 'b-reply', cached: false};
  });
  for (let i = 0; i < MAX_SERVER_ATTEMPTS - 1; i++) {
    await processQueue();
    expect(statusOf('a')).toBe('queued');
    expect(statusOf('b')).toBe('queued');
  }
  await processQueue();
  expect(statusOf('a')).toBe('failed');
  expect(statusOf('b')).toBe('sent');
});

it('does not insert a duplicate reply when the server returns a cached answer', async () => {
  mockRows.push(user('a', 1));
  mockRows.push({...user('a-reply', 2), role: 'assistant', status: 'received'});
  mockPostChat.mockResolvedValue({
    reply: 'same',
    replyId: 'a-reply',
    cached: true,
  });
  await processQueue();
  expect(mockRows.filter(r => r.id === 'a-reply')).toHaveLength(1);
  expect(statusOf('a')).toBe('sent');
});

it('sends the lesson section with section chats', async () => {
  mockRows.push({...user('a', 1), section: 'Core idea'}, user('b', 2));
  mockPostChat.mockImplementation(async (p: {clientMessageId: string}) => ({
    reply: 'ok',
    replyId: `${p.clientMessageId}-reply`,
    cached: false,
  }));
  await processQueue();
  expect(mockPostChat.mock.calls[0][0].section).toBe('Core idea');
  expect(mockPostChat.mock.calls[1][0].section).toBeUndefined();
  expect(mockRows.find(r => r.id === 'a-reply')?.section).toBe('Core idea');
});

it('sends the lesson version shown on the phone', async () => {
  mockRows.push(user('a', 1));
  mockPostChat.mockResolvedValue({
    reply: 'ok',
    replyId: 'a-reply',
    cached: false,
  });
  await processQueue();
  expect(mockPostChat.mock.calls[0][0].lessonVersion).toBe(2);
});
