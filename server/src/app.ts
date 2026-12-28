import express, {type ErrorRequestHandler} from 'express';
import helmet from 'helmet';
import {z} from 'zod';
import {requireToken} from './auth';
import {chatRequestSchema, handleChat, HISTORY_LIMIT, type ChatDeps} from './chat';
import type {ContentStore} from './store/types';
import {handleSync, syncRequestSchema} from './sync';

export interface AppDeps extends ChatDeps {
  appToken: string;
  contentStore: ContentStore;
  health: () => Promise<{mongo: boolean; redis: boolean}>;
}

const progressSchema = z.object({
  lessons: z.record(z.unknown()),
  problems: z.record(z.unknown()),
});

export function createApp(deps: AppDeps) {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(express.json({limit: '1mb'}));

  app.get('/health', async (_req, res) => {
    const h = await deps.health();
    const ok = h.mongo && h.redis;
    const down = [!h.mongo && 'MongoDB', !h.redis && 'Redis'].filter(Boolean).join(' and ');
    res.status(ok ? 200 : 503).json({ok, ...h, ...(ok ? {} : {error: `${down} unreachable`})});
  });

  const api = express.Router();
  api.use(requireToken(deps.appToken));

  api.post('/chat', async (req, res, next) => {
    try {
      const parsed = chatRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({error: 'invalid request', issues: parsed.error.issues});
        return;
      }
      const out = await handleChat(parsed.data, deps);
      switch (out.kind) {
        case 'ok':
          res.json({reply: out.reply, replyId: out.replyId, cached: out.cached});
          return;
        case 'bad_request':
          res.status(400).json({error: out.error});
          return;
        case 'busy':
          res.status(409).json({error: 'this message is already being answered, retry shortly'});
          return;
        case 'rate_limited':
          res.status(429).json({error: 'rate limit reached, retry in a minute'});
          return;
      }
    } catch (err) {
      next(err);
    }
  });

  api.get('/chat/:threadId', async (req, res, next) => {
    try {
      const messages = await deps.store.history(req.params.threadId, HISTORY_LIMIT * 5);
      res.json({
        messages: messages.map(m => ({
          id: m.clientMessageId,
          role: m.role,
          content: m.content,
          createdAt: m.createdAt.getTime(),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  api.get('/progress', async (_req, res, next) => {
    try {
      res.json({snapshot: await deps.store.getProgress()});
    } catch (err) {
      next(err);
    }
  });

  api.put('/progress', async (req, res, next) => {
    try {
      const parsed = progressSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({error: 'invalid request', issues: parsed.error.issues});
        return;
      }
      const snapshot = {lessons: parsed.data.lessons, problems: parsed.data.problems, updatedAt: new Date()};
      await deps.store.saveProgress(snapshot);
      res.json({ok: true, updatedAt: snapshot.updatedAt.getTime()});
    } catch (err) {
      next(err);
    }
  });

  api.post('/sync', async (req, res, next) => {
    try {
      const parsed = syncRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({error: 'invalid request', issues: parsed.error.issues});
        return;
      }
      // The job (if one started) keeps running after the response; it records its own outcome.
      const {response} = await handleSync(parsed.data, deps);
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  app.use('/api', api);

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    // Only body-parser errors (bad JSON, body too large; type "entity.*") keep their 4xx status.
    // Everything else, including AI provider errors that carry their own 401/404/429, is a 502:
    // the app's request was fine and it should retry, and the operator needs the log line.
    const isBodyError = typeof err?.type === 'string' && err.type.startsWith('entity.');
    const status = isBodyError && typeof err.status === 'number' ? err.status : 502;
    if (status === 502) console.error(err);
    // Never echo provider errors (which may include request details) to the client.
    res.status(status).json({error: status === 502 ? 'upstream or server error, the app will retry' : 'invalid request body'});
  };
  app.use(onError);
  return app;
}
