import type {AIProvider, ChatRequest, ChatResult} from './types';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
// Pin the API revision so a future default change can't silently alter the response shape.
const API_REVISION = '2026-05-20';

export type GeminiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

interface InteractionStep {
  type?: string;
  content?: {type?: string; text?: string}[];
}

interface InteractionResponse {
  model?: string;
  status?: string;
  steps?: InteractionStep[];
  usage?: {total_input_tokens?: number; total_output_tokens?: number};
  error?: {message?: string};
}

/**
 * Google Gemini through the Interactions API (stateless: the server sends the history itself,
 * store=false). Flash-Lite models are free of charge on the Gemini API free tier.
 * Plain fetch, so no extra dependency.
 */
export class GeminiProvider implements AIProvider {
  readonly name = 'gemini';

  constructor(
    private apiKey: string,
    private model: string,
    private thinkingLevel: GeminiThinkingLevel,
    private timeoutMs = 150_000,
  ) {}

  async chat(req: ChatRequest): Promise<ChatResult> {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': this.apiKey,
        'Api-Revision': API_REVISION,
      },
      body: JSON.stringify({
        model: this.model,
        system_instruction: req.system,
        input: req.messages.map(m => ({
          type: m.role === 'user' ? 'user_input' : 'model_output',
          content: [{type: 'text', text: m.content}],
        })),
        store: false,
        generation_config: {
          max_output_tokens: req.maxTokens,
          thinking_level: this.thinkingLevel,
        },
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const body = (await res.json().catch(() => ({}))) as InteractionResponse;
    if (!res.ok) {
      // Never include the request (or key) in the error; the server logs this and returns 502.
      throw new Error(`Gemini API ${res.status}: ${body.error?.message ?? res.statusText}`);
    }
    if (body.status === 'failed' || body.status === 'cancelled') {
      throw new Error(`Gemini interaction ${body.status}`);
    }

    const text = (body.steps ?? [])
      .filter(s => s.type === 'model_output')
      .flatMap(s => s.content ?? [])
      .map(c => (c.type === 'text' ? c.text ?? '' : ''))
      .join('')
      .trim();
    if (!text) {
      // Throwing makes the server return 502, so the app retries and nothing empty is cached.
      throw new Error(`empty reply from ${this.model} (status: ${body.status})`);
    }
    return {
      text,
      model: body.model ?? this.model,
      inputTokens: body.usage?.total_input_tokens,
      outputTokens: body.usage?.total_output_tokens,
      truncated: body.status === 'incomplete',
    };
  }
}
