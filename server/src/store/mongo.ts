import mongoose, {Schema} from 'mongoose';
import type {ChatStore, ProgressSnapshot, StoredMessage} from './types';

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

export const ChatMessageModel = mongoose.model<StoredMessage>('ChatMessage', chatMessageSchema);
const ProgressModel = mongoose.model('ProgressSnapshot', progressSchema);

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
