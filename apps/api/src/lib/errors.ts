/** Errors with a stable machine-readable code; mapped to HTTP status and MCP tool errors. */
export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const unauthorized = (msg = "Missing or invalid bearer token.") => new AppError("UNAUTHORIZED", msg, 401);
export const notFound = (what: string) => new AppError("NOT_FOUND", `${what} not found.`, 404);
