import Anthropic from '@anthropic-ai/sdk';
import type {AIProvider, ChatRequest, ChatResult} from './types';

export class AnthropicProvider implements AIProvider {
  readonly name = 'anthropic';
  private client: Anthropic;

  constructor(apiKey: string, private model: string) {
    this.client = new Anthropic({apiKey, maxRetries: 2, timeout: 90_000});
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
    return {
      text,
      model: res.model,
      inputTokens: res.usage?.input_tokens,
      outputTokens: res.usage?.output_tokens,
    };
  }
}
