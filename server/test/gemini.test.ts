import {afterEach, describe, expect, it, vi} from 'vitest';
import {GeminiProvider} from '../src/ai/gemini';
import {loadConfig} from '../src/config';
import {createProvider} from '../src/ai';

const ok = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}}));

const provider = () => new GeminiProvider('test-key', 'gemini-3.5-flash-lite', 'low');
const req = {
  system: 'You are a mentor.',
  messages: [
    {role: 'user' as const, content: 'What is a B-tree?'},
    {role: 'assistant' as const, content: 'A balanced tree.'},
    {role: 'user' as const, content: 'Why do databases use it?'},
  ],
  maxTokens: 1000,
};

afterEach(() => vi.unstubAllGlobals());

describe('GeminiProvider', () => {
  it('sends a stateless Interactions API request with history, system prompt and limits', async () => {
    const fetchMock = ok({status: 'completed', model: 'gemini-3.5-flash-lite', steps: [{type: 'model_output', content: [{type: 'text', text: 'Fewer disk seeks.'}]}]});
    vi.stubGlobal('fetch', fetchMock);
    await provider().chat(req);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
    const headers = init.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe('test-key');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      model: 'gemini-3.5-flash-lite',
      system_instruction: 'You are a mentor.',
      store: false,
      generation_config: {max_output_tokens: 1000, thinking_level: 'low'},
    });
    expect(body.input.map((s: {type: string}) => s.type)).toEqual(['user_input', 'model_output', 'user_input']);
    expect(body.input[2].content[0]).toEqual({type: 'text', text: 'Why do databases use it?'});
  });

  it('returns only model_output text (not thoughts) with usage', async () => {
    vi.stubGlobal(
      'fetch',
      ok({
        status: 'completed',
        model: 'gemini-3.5-flash-lite',
        steps: [
          {type: 'thought', content: [{type: 'text', text: 'internal reasoning'}]},
          {type: 'model_output', content: [{type: 'text', text: 'Part one. '}, {type: 'text', text: 'Part two.'}]},
        ],
        usage: {total_input_tokens: 50, total_output_tokens: 7},
      }),
    );
    const res = await provider().chat(req);
    expect(res).toEqual({text: 'Part one. Part two.', model: 'gemini-3.5-flash-lite', inputTokens: 50, outputTokens: 7, truncated: false});
  });

  it('marks incomplete (max tokens) replies as truncated', async () => {
    vi.stubGlobal('fetch', ok({status: 'incomplete', steps: [{type: 'model_output', content: [{type: 'text', text: 'cut'}]}]}));
    expect((await provider().chat(req)).truncated).toBe(true);
  });

  it('throws on HTTP errors without leaking the key', async () => {
    vi.stubGlobal('fetch', ok({error: {message: 'Resource has been exhausted'}}, 429));
    await expect(provider().chat(req)).rejects.toThrow(/Gemini API 429: Resource has been exhausted/);
    await expect(provider().chat(req)).rejects.not.toThrow(/test-key/);
  });

  it('throws on an empty reply so nothing empty is cached', async () => {
    vi.stubGlobal('fetch', ok({status: 'completed', steps: [{type: 'thought', content: []}]}));
    await expect(provider().chat(req)).rejects.toThrow(/empty reply/);
  });
});

describe('provider selection', () => {
  const base = {APP_TOKEN: 'x'.repeat(16), MONGODB_URI: 'mongodb://x', REDIS_URL: 'redis://x'};

  it('defaults to free Gemini Flash-Lite', () => {
    const config = loadConfig({...base, GEMINI_API_KEY: 'k'});
    expect(config.AI_PROVIDER).toBe('gemini');
    expect(config.GEMINI_MODEL).toBe('gemini-3.5-flash-lite');
    expect(createProvider(config).name).toBe('gemini');
  });

  it('requires the key for the chosen provider', () => {
    expect(() => loadConfig(base)).toThrow(/GEMINI_API_KEY is required/);
    expect(() => loadConfig({...base, AI_PROVIDER: 'anthropic'})).toThrow(/ANTHROPIC_API_KEY is required/);
    expect(createProvider(loadConfig({...base, AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k'})).name).toBe('anthropic');
  });
});
