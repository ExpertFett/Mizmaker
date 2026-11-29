/**
 * Session auth for every same-origin `/api/` request.
 *
 * Session routes require the caller's bearer token (host or invite). Rather
 * than thread the token through ~40 call sites, wrap window.fetch once: any
 * same-origin /api/ request that doesn't already carry an Authorization
 * header gets the current session token. Media URLs (<audio>, EventSource)
 * can't send headers — use withSessionToken() for those.
 */
import { useMissionStore } from '../store/missionStore';

function currentToken(): string | null {
  return useMissionStore.getState().sessionToken;
}

function isSameOriginApi(url: string): boolean {
  try {
    const u = new URL(url, window.location.href);
    return u.origin === window.location.origin && u.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

/** Append ?token= for URLs that can't carry headers (audio, EventSource). */
export function withSessionToken(url: string): string {
  const token = currentToken();
  if (!token) return url;
  return `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
}

let installed = false;

export function installAuthFetch(): void {
  if (installed) return;
  installed = true;
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const token = currentToken();
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!token || !isSameOriginApi(url)) return original(input, init);

    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (headers.has('Authorization')) return original(input, init);
    headers.set('Authorization', `Bearer ${token}`);
    return original(input, { ...init, headers });
  };
}
