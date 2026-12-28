export type ChatRole = 'user' | 'assistant';

export interface ChatTurn {
  role: ChatRole;
  content: string;
}

export interface ChatRequest {
  system: string;
  messages: ChatTurn[];
  maxTokens: number;
}

export interface ChatResult {
  text: string;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  /** True when the reply was cut off by the max token limit. */
  truncated?: boolean;
}

/** Every AI vendor sits behind this interface so it can be swapped via AI_PROVIDER. */
export interface AIProvider {
  readonly name: string;
  chat(req: ChatRequest): Promise<ChatResult>;
}
