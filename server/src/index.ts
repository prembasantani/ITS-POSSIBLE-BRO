import Redis from 'ioredis';
import mongoose from 'mongoose';
import {createProvider} from './ai';
import {createApp} from './app';
import {loadCatalog} from './catalog';
import {loadConfig} from './config';
import {MongoChatStore, MongoContentStore} from './store/mongo';
import {RedisCoordinator} from './store/redis';

async function main() {
  const config = loadConfig();
  const catalog = loadCatalog(config.CATALOG_PATH);
  await mongoose.connect(config.MONGODB_URI);
  const redis = new Redis(config.REDIS_URL, {maxRetriesPerRequest: 2});
  const contentStore = new MongoContentStore();
  // Chat must work with AI lessons from earlier syncs too (new ones are added by the sync job).
  const aiLessons = await contentStore.listAiLessons();
  for (const lesson of aiLessons) catalog.upsertAiLesson(lesson);

  const app = createApp({
    appToken: config.APP_TOKEN,
    catalog,
    store: new MongoChatStore(),
    contentStore,
    coordinator: new RedisCoordinator(redis),
    provider: createProvider(config),
    maxTokens: config.AI_MAX_TOKENS,
    rateLimitPerMinute: config.CHAT_RATE_LIMIT_PER_MIN,
    health: async () => ({
      mongo: mongoose.connection.readyState === 1,
      redis: await redis.ping().then(r => r === 'PONG', () => false),
    }),
  });

  const server = app.listen(config.PORT, () => {
    console.log(`server listening on :${config.PORT} (${catalog.lessonCount} lessons, ${aiLessons.length} from AI sync, provider ${config.AI_PROVIDER})`);
  });

  const shutdown = () => {
    server.close(async () => {
      await Promise.allSettled([mongoose.disconnect(), redis.quit()]);
      process.exit(0);
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
