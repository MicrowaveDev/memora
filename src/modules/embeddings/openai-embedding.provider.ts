import type { EmbeddingProvider } from './embedding.provider.js';

export interface OpenAIEmbeddingProviderConfig {
  apiKey: string | undefined;
  model: string;
  verifyModel?: boolean;
}

const EMBEDDINGS_URL = 'https://api.openai.com/v1/embeddings';

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  constructor(private readonly config: OpenAIEmbeddingProviderConfig) {}

  async embed(text: string, signal?: AbortSignal): Promise<number[]> {
    const [vector] = await this.embedBatch([text], signal);
    return vector as number[];
  }

  async embedBatch(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    if (!this.config.apiKey) {
      throw new Error(
        'EMBEDDING_API_KEY is not configured. Set it in your environment to use semantic features.',
      );
    }

    const response = await fetch(EMBEDDINGS_URL, {
      signal,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: this.config.model, input: texts }),
    });

    if (!response.ok) {
      throw new Error(`OpenAI embeddings request failed with status ${response.status}`);
    }

    const body = (await response.json()) as {
      model?: string;
      data?: Array<{ embedding: number[]; index: number }>;
    };
    if (this.config.verifyModel && body.model !== this.config.model) {
      throw new Error('Embedding response model mismatch');
    }
    if (!Array.isArray(body.data) || body.data.length !== texts.length
      || body.data.some((item, index, data) => !Number.isInteger(item.index) || item.index < 0
        || item.index >= texts.length || data.findIndex((other) => other.index === item.index) !== index)) {
      throw new Error('OpenAI returned invalid embedding indexes');
    }

    return body.data
      .slice()
      .sort((a, b) => a.index - b.index)
      .map((item) => item.embedding);
  }
}
