import { requireShape } from '../../responseShape.ts';
import { SessionResponseCheck } from '../responseSchemas.ts';

export interface SessionInfo {
  id: string;
  userId: string;
  expiresIn: number;
  region?: string | null;
  createdAt: string;
  refreshedAt?: string | null;
}

export function normalizeSession(session: SessionInfo): SessionInfo {
  return {
    ...session,
    region: session.region ?? null,
    refreshedAt: session.refreshedAt ?? null,
  };
}

/** The session a login or refresh reply carries, or a `ResponseShapeError`. */
export function readSessionReply(value: unknown, request: string): SessionInfo {
  const reply = requireShape(SessionResponseCheck, value, request);
  return normalizeSession(reply.session);
}

export function isSessionExpired(
  session: SessionInfo,
  now = new Date(),
): boolean {
  const created = parseApiTimestamp(session.createdAt);
  if (!created) return true;
  return now.getTime() - created.getTime() >= session.expiresIn * 1000;
}

/** PetKit timestamps may include extra fractional digits before the timezone suffix. */
export function parseApiTimestamp(value: string): Date | null {
  const normalized = value.replace(/(\.\d{3})\d*/, '$1');
  const parsed = Date.parse(normalized);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed);
}
