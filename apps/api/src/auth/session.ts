import type { IncomingHttpHeaders } from 'node:http';
import { fromNodeHeaders } from 'better-auth/node';
import { isRole, type Role } from '@pk3d/shared';
import type { Auth } from './auth';

/** The signed-in account, as the rest of the API sees it. */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  emailVerified: boolean;
  createdAt: Date;
}

export interface AuthContext {
  user: AuthUser;
  session: { id: string; expiresAt: Date };
}

export interface ResolvedSession {
  auth: AuthContext | null;
  /** `Set-Cookie` values to relay (better-auth extends a session that is in use). */
  setCookies: readonly string[];
}

/** Looks up the session behind a request's cookies. */
export type SessionResolver = (headers: IncomingHttpHeaders) => Promise<ResolvedSession>;

const NO_SESSION: ResolvedSession = { auth: null, setCookies: [] };

function isCurrentlyBanned(user: { banned?: boolean | null; banExpires?: Date | null }): boolean {
  if (user.banned !== true) return false;
  return user.banExpires == null || user.banExpires.getTime() > Date.now();
}

/**
 * Session lookup through better-auth (signature check, expiry, sliding
 * renewal). A disabled account and an account whose stored role is not one of
 * ours both resolve to "no session": access fails closed.
 */
export function createSessionResolver(
  auth: Auth,
  onInvalidRole: (userId: string, role: unknown) => void,
): SessionResolver {
  return async (nodeHeaders) => {
    if (nodeHeaders.cookie === undefined) return NO_SESSION;
    const result = await auth.api.getSession({
      headers: fromNodeHeaders(nodeHeaders),
      returnHeaders: true,
    });
    const setCookies = result.headers.getSetCookie();
    const found = result.response;
    if (found === null) return { auth: null, setCookies };
    const { user, session } = found;
    if (isCurrentlyBanned(user)) return { auth: null, setCookies: [] };
    if (!isRole(user.role)) {
      onInvalidRole(user.id, user.role);
      return { auth: null, setCookies: [] };
    }
    return {
      auth: {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          emailVerified: user.emailVerified,
          createdAt: user.createdAt,
        },
        session: { id: session.id, expiresAt: session.expiresAt },
      },
      setCookies,
    };
  };
}
