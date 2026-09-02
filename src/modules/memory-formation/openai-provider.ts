import type { ZodType } from 'zod';
import type { LLMProvider } from './llm-provider.js';

export interface OpenAIProviderConfig {
  apiKey: string | undefined;
  model: string;
}

const CHAT_COMPLETIONS_URL = 'https://api.openai.com/v1/chat/completions';

export class OpenAIProvider implements LLMProvider {
  constructor(private readonly config: OpenAIProviderConfig) {}

  async generateStructured<T>(input: string, schema: ZodType<T>): Promise<T> {
    if (!this.config.apiKey) {
      throw new Error(
        'LLM_API_KEY is not configured. Set it in your environment to use memory extraction.',
      );
    }

    const response = await fetch(CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: this.config.model,
        messages: [{ role: 'user', content: input }],
        response_format: { type: 'json_object' },
        temperature: 0,
      }),
    });

    if (!response.ok) {
      throw new Error(`OpenAI request failed with status ${response.status}`);
    }

    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = body.choices?.[0]?.message?.content;
    if (!raw) {
      throw new Error('OpenAI returned an empty response');
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error('OpenAI returned a response that was not valid JSON');
    }

    return schema.parse(parsed);
  }
}
