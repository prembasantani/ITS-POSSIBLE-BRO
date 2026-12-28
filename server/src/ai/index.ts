import type {Config} from '../config';
import {AnthropicProvider} from './anthropic';
import type {AIProvider} from './types';

export function createProvider(config: Config): AIProvider {
  switch (config.AI_PROVIDER) {
    case 'anthropic':
      return new AnthropicProvider(config.ANTHROPIC_API_KEY!, config.ANTHROPIC_MODEL);
    // Add 'gemini' / 'openai' here: implement AIProvider in a new file and extend the
    // AI_PROVIDER enum in config.ts.
  }
}

export type {AIProvider} from './types';
