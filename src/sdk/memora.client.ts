import { MemoraApiError, MemoraNetworkError } from './memora.errors.js';
import type {
  Memory,
  RecallRequest,
  RecallResult,
  ReflectRequest,
  ReflectResult,
  RelatedMemoriesResult,
  RememberRequest,
  RememberResult,
  SkippedCandidate,
} from './memora.types.js';

export interface MemoraClientConfig {
  baseUrl: string;
  /** Override for testing — defaults to the global `fetch`. */
  fetchImpl?: typeof fetch;
}

interface ApiErrorEnvelope {
  error: { code: string; message: string };
}

/**
 * Thin typed HTTP client for the Memora API. It has no business logic of its
 * own — every method is a direct call to an existing Memora endpoint, with
 * request/response shapes narrowed to what an agent integration needs. See
 * memora.types.ts for the full contract.
 */
export class MemoraClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: MemoraClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/$/, '');
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      throw new MemoraNetworkError(err);
    }

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as ApiErrorEnvelope | null;
      throw new MemoraApiError(
        response.status,
        payload?.error?.code ?? 'UNKNOWN_ERROR',
        payload?.error?.message ?? response.statusText,
      );
    }

    if (response.status === 204) {
      return undefined as T;
    }
    return (await response.json()) as T;
  }

  /** Extracts memories from a conversation and persists the non-duplicate
   * ones — POST /api/v1/memory/extract-and-save. */
  async remember(input: RememberRequest): Promise<RememberResult> {
    const result = await this.request<{ created: Memory[]; skipped: SkippedCandidate[] }>(
      'POST',
      '/api/v1/memory/extract-and-save',
      input,
    );
    return { memories: result.created, skipped: result.skipped };
  }

  /** Hybrid (semantic + keyword) search — POST /api/v1/memories/search. */
  async recall(input: RecallRequest): Promise<RecallResult[]> {
    const result = await this.request<{
      memories: Array<Memory & { score: number }>;
    }>('POST', '/api/v1/memories/search', input);

    return result.memories.map((m) => ({
      id: m.id,
      content: m.content,
      memoryType: m.memoryType,
      origin: m.origin,
      score: m.score,
      importance: m.importance,
      confidence: m.confidence,
    }));
  }

  /** Archives a memory rather than deleting it — POST /api/v1/memories/:id/archive.
   * There is no separate hard-delete path in the SDK on purpose (see README). */
  async forget(memoryId: string): Promise<Memory> {
    return this.request<Memory>('POST', `/api/v1/memories/${memoryId}/archive`);
  }

  /** Derives a higher-level LLM_DERIVED reflection from a bounded set of
   * memories — POST /api/v1/memories/reflect. */
  async reflect(input: ReflectRequest): Promise<ReflectResult> {
    return this.request<ReflectResult>('POST', '/api/v1/memories/reflect', input);
  }

  /** GET /api/v1/memories/:id */
  async getMemory(id: string): Promise<Memory> {
    return this.request<Memory>('GET', `/api/v1/memories/${id}`);
  }

  /** Directly connected ACTIVE memories via explicit relationship edges (not
   * semantic search) — GET /api/v1/memories/:id/related. */
  async getRelatedMemories(id: string, limit?: number): Promise<RelatedMemoriesResult> {
    const query = limit !== undefined ? `?limit=${limit}` : '';
    return this.request<RelatedMemoriesResult>('GET', `/api/v1/memories/${id}/related${query}`);
  }
}
