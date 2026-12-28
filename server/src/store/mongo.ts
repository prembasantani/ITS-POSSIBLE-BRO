import mongoose, {Schema} from 'mongoose';
import type {Lesson} from '../catalog';
import type {ChatStore, ContentStore, ProgressSnapshot, StoredMessage, SyncState} from './types';

const chatMessageSchema = new Schema<StoredMessage>(
  {
    clientMessageId: {type: String, required: true, unique: true},
    threadId: {type: String, required: true},
    lessonId: {type: String, required: true},
    problemSlug: String,
    mode: {type: String, enum: ['discuss', 'critique'], required: true},
    role: {type: String, enum: ['user', 'assistant'], required: true},
    content: {type: String, required: true},
    replyTo: {type: String, index: {unique: true, sparse: true}},
    provider: String,
    model: String,
    inputTokens: Number,
    outputTokens: Number,
    createdAt: {type: Date, required: true},
  },
  {versionKey: false},
);
chatMessageSchema.index({threadId: 1, createdAt: -1});

const progressSchema = new Schema(
  {
    _id: {type: String, default: 'singleton'},
    lessons: {type: Schema.Types.Mixed, default: {}},
    problems: {type: Schema.Types.Mixed, default: {}},
    updatedAt: Date,
  },
  {versionKey: false, minimize: false},
);

// `id: false` turns off Mongoose's `id` virtual, which would clash with the lesson id field.
const contentLessonSchema = new Schema<Lesson>(
  {
    id: {type: String, required: true},
    track: {type: String, required: true},
    module: {type: String, required: true},
    order: {type: Number, required: true},
    title: {type: String, required: true},
    summary: {type: String, required: true},
    body: {type: String, required: true},
    problems: {type: [String], default: []},
    version: {type: Number, required: true},
    source: {type: String, enum: ['ai'], required: true},
    basedOnVersion: Number,
    reason: String,
    createdAt: Number,
  },
  {versionKey: false, id: false},
);
contentLessonSchema.index({id: 1, version: 1}, {unique: true});

const syncStateSchema = new Schema(
  {
    _id: {type: String, default: 'singleton'},
    status: {type: String, enum: ['idle', 'running', 'failed'], default: 'idle'},
    startedAt: Number,
    finishedAt: Number,
    error: String,
    plan: {type: Schema.Types.Mixed, default: null},
  },
  {versionKey: false, minimize: false},
);

export const ChatMessageModel = mongoose.model<StoredMessage>('ChatMessage', chatMessageSchema);
const ProgressModel = mongoose.model('ProgressSnapshot', progressSchema);
const ContentLessonModel = mongoose.model<Lesson>('ContentLesson', contentLessonSchema);
const SyncStateModel = mongoose.model('SyncState', syncStateSchema);

const strip = ({_id, ...rest}: StoredMessage & {_id?: unknown}): StoredMessage => rest;

export class MongoChatStore implements ChatStore {
  async findReply(userClientMessageId: string) {
    const doc = await ChatMessageModel.findOne({replyTo: userClientMessageId}).lean();
    return doc ? strip(doc) : null;
  }

  async history(threadId: string, limit: number) {
    const docs = await ChatMessageModel.find({threadId}).sort({createdAt: -1}).limit(limit).lean();
    return docs.reverse().map(strip);
  }

  async saveExchange(user: StoredMessage, reply: StoredMessage) {
    // Upserts keyed by clientMessageId make a retried save a no-op instead of a duplicate.
    await ChatMessageModel.bulkWrite(
      [user, reply].map(m => ({
        updateOne: {filter: {clientMessageId: m.clientMessageId}, update: {$setOnInsert: m}, upsert: true},
      })),
      {ordered: true},
    );
  }

  async getProgress(): Promise<ProgressSnapshot | null> {
    const doc = await ProgressModel.findById('singleton').lean<ProgressSnapshot & {_id: string}>();
    if (!doc) return null;
    return {lessons: doc.lessons, problems: doc.problems, updatedAt: doc.updatedAt};
  }

  async saveProgress(snapshot: ProgressSnapshot) {
    await ProgressModel.updateOne({_id: 'singleton'}, {$set: snapshot}, {upsert: true});
  }
}

export class MongoContentStore implements ContentStore {
  async saveAiLesson(lesson: Lesson) {
    await ContentLessonModel.updateOne({id: lesson.id, version: lesson.version}, {$set: lesson}, {upsert: true});
  }

  async listAiLessons() {
    // Few AI lessons exist (at most 5 per sync), so deduping in memory is simpler than an aggregation.
    const docs = await ContentLessonModel.find().sort({version: -1}).lean();
    const latest = new Map<string, Lesson>();
    for (const {_id, ...l} of docs as (Lesson & {_id?: unknown})[]) if (!latest.has(l.id)) latest.set(l.id, l);
    return [...latest.values()];
  }

  async getSyncState(): Promise<SyncState> {
    const doc = await SyncStateModel.findById('singleton').lean<SyncState & {_id: string}>();
    if (!doc) return {status: 'idle', plan: null};
    const {_id, ...state} = doc;
    return {...state, plan: state.plan ?? null};
  }

  async setSyncState(patch: Partial<SyncState>) {
    const $set: Record<string, unknown> = {};
    const $unset: Record<string, ''> = {};
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) $unset[k] = '';
      else $set[k] = v;
    }
    await SyncStateModel.updateOne({_id: 'singleton'}, {$set, $unset}, {upsert: true});
  }
}
