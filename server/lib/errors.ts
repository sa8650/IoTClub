export class AppError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 429 | 503,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, code = "BAD_REQUEST", details?: Record<string, unknown>) => new AppError(400, code, message, details);
export const unauthorized = (message = "Sign in to continue.") => new AppError(401, "UNAUTHORIZED", message);
export const forbidden = (message = "You do not have access to this.", code = "FORBIDDEN") => new AppError(403, code, message);
export const notFound = (what = "Item") => new AppError(404, "NOT_FOUND", `${what} was not found.`);
export const conflict = (message: string, code = "CONFLICT", details?: Record<string, unknown>) => new AppError(409, code, message, details);
export const notConfigured = (message: string) => new AppError(503, "NOT_CONFIGURED", message);

export const isConstraintError = (err: unknown, fragment = ""): boolean =>
  err instanceof Error && /constraint/i.test(err.message) && err.message.toLowerCase().includes(fragment.toLowerCase());
