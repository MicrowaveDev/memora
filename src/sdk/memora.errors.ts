/** Thrown when the Memora API responds with a non-2xx status — mirrors the
 * server's `{ error: { code, message } }` envelope so callers can branch on
 * `code` without parsing JSON themselves. */
export class MemoraApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'MemoraApiError';
  }
}

/** Thrown when the request never reached the server at all (connection
 * refused, DNS failure, etc.) — distinct from MemoraApiError so callers can
 * tell "Memora is unreachable" apart from "Memora rejected the request". */
export class MemoraNetworkError extends Error {
  constructor(cause: unknown) {
    super(`Unable to reach the Memora API: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'MemoraNetworkError';
  }
}
