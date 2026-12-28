import Anthropic from '@anthropic-ai/sdk';
import type {AIProvider, ChatRequest, ChatResult} from './types';

export class AnthropicProvider implements AIProvider {
  readonly name = 'anthropic';
  private client: Anthropic;

  constructor(apiKey: string, private model: string) {
    // One attempt with room for a long reply. It must stay below the chat lock TTL (chat.ts),
    // and retries are left to the app's queue so a slow answer is never paid for twice in a row.
    this.client = new Anthropic({apiKey, maxRetries: 0, timeout: 150_000});
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    const res = await this.client.messages.create({
      model: this.model,
      max_tokens: req.maxTokens,
      system: req.system,
      messages: req.messages.map(m => ({role: m.role, content: m.content})),
    });
    const text = res.content
      .map(block => (block.type === 'text' ? block.text : ''))
      .join('')
      .trim();
    if (!text) {
      // Throwing makes the server return 502, so the app retries and nothing empty is cached.
      throw new Error(`empty reply from ${res.model} (stop_reason: ${res.stop_reason})`);
    }
    return {
      text,
      model: res.model,
      inputTokens: res.usage?.input_tokens,
      outputTokens: res.usage?.output_tokens,
      truncated: res.stop_reason === 'max_tokens',
    };
  }
}
