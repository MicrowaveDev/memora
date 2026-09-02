import type { EmbeddingProvider } from './embedding.provider.js';

export interface OpenAIEmbeddingProviderConfig {
  apiKey: string | undefined;
  model: string;
}

const EMBEDDINGS_URL = 'https://api.openai.com/v1/embeddings';

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  constructor(private readonly config: OpenAIEmbeddingProviderConfig) {}

  async embed(text: string): Promise<number[]> {
    const [vector] = await this.embedBatch([text]);
    return vector as number[];
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    if (!this.config.apiKey) {
      throw new Error(
        'EMBEDDING_API_KEY is not configured. Set it in your environment to use semantic features.',
      );
    }

    const response = await fetch(EMBEDDINGS_URL, {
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
      data?: Array<{ embedding: number[]; index: number }>;
    };
    if (!body.data || body.data.length === 0) {
      throw new Error('OpenAI returned an empty embeddings response');
    }

    return body.data
      .slice()
      .sort((a, b) => a.index - b.index)
      .map((item) => item.embedding);
  }
}
