/** Typed API error shared by route handlers and pure server logic (no next-auth import here,
 * so modules like plan-limits stay unit-testable in plain vitest). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
