/**
 * Per-request session validity (owner review round 3). An Auth.js JWT alone
 * cannot be revoked, so every API request re-checks the account behind it:
 * the token's issued-at (iat, in seconds) is compared against the moment
 * the account's sessions were invalidated, and against the active flag.
 */

export interface SessionUserState {
  isActive: boolean;
  sessionInvalidatedAt: Date | null;
}

/**
 * True when a request may proceed with this token:
 * - the account exists, is active, and
 * - the token was issued AFTER the last invalidation (or there was none).
 * Fails closed when the token carries no iat: Auth.js always sets it, so a
 * token without the claim is not one of ours.
 */
export function isSessionUsable(user: SessionUserState | null, tokenIatSeconds: number | undefined): boolean {
  if (!user || !user.isActive) return false;
  if (tokenIatSeconds === undefined) return false;
  if (user.sessionInvalidatedAt && tokenIatSeconds * 1000 < user.sessionInvalidatedAt.getTime()) return false;
  return true;
}
