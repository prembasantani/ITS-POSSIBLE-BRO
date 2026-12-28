import express, {type ErrorRequestHandler} from 'express';
import helmet from 'helmet';
import {z} from 'zod';
import {requireToken} from './auth';
import {chatRequestSchema, handleChat, HISTORY_LIMIT, type ChatDeps} from './chat';

export interface AppDeps extends ChatDeps {
  appToken: string;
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
    res.status(h.mongo && h.redis ? 200 : 503).json({ok: h.mongo && h.redis, ...h});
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

  app.use('/api', api);

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    // Log the error server-side; never echo provider errors (which may include request details) to the client.
    console.error(err);
    res.status(502).json({error: 'upstream or server error, the app will retry'});
  };
  app.use(onError);
  return app;
}
