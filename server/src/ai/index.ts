import type {Config} from '../config';
import {AnthropicProvider} from './anthropic';
import {GeminiProvider} from './gemini';
import type {AIProvider} from './types';

export function createProvider(config: Config): AIProvider {
  switch (config.AI_PROVIDER) {
    case 'gemini':
      return new GeminiProvider(config.GEMINI_API_KEY!, config.GEMINI_MODEL, config.GEMINI_THINKING_LEVEL);
    case 'anthropic':
      return new AnthropicProvider(config.ANTHROPIC_API_KEY!, config.ANTHROPIC_MODEL);
    // Add 'openai' here: implement AIProvider in a new file and extend the AI_PROVIDER enum in config.ts.
  }
}

export type {AIProvider} from './types';
