import 'dotenv/config';
import path from 'node:path';
import {z} from 'zod';

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  APP_TOKEN: z.string().min(16, 'APP_TOKEN must be at least 16 characters'),
  MONGODB_URI: z.string().min(1),
  REDIS_URL: z.string().min(1),
  // gemini: free tier (Flash-Lite). anthropic: paid, stronger answers.
  AI_PROVIDER: z.enum(['gemini', 'anthropic']).default('gemini'),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  GEMINI_THINKING_LEVEL: z.enum(['minimal', 'low', 'medium', 'high']).default('low'),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default('claude-sonnet-5-6'),
  AI_MAX_TOKENS: z.coerce.number().int().positive().default(8000),
  CHAT_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(10),
  CATALOG_PATH: z.string().default(path.resolve(__dirname, '../../content/dist/catalog.json')),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid server configuration:\n${issues}`);
  }
  if (parsed.data.AI_PROVIDER === 'anthropic' && !parsed.data.ANTHROPIC_API_KEY) {
    throw new Error('ANTHROPIC_API_KEY is required when AI_PROVIDER=anthropic');
  }
  if (parsed.data.AI_PROVIDER === 'gemini' && !parsed.data.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is required when AI_PROVIDER=gemini (free key: https://aistudio.google.com/api-keys)');
  }
  return parsed.data;
}
