/**
 * Pasted keys: what is cleaned up, what is refused and how it is explained.
 * Both providers are checked, since both send the key in a header.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiKeyProblem, cleanApiKey } from './apiKey';
import { pingAi } from './aiClient';

const GOOD = 'ab.CD_12-' + 'x'.repeat(40);
const ZERO_WIDTH = '\u200b';
const NO_BREAK_SPACE = '\u00a0';

function headersOf(call: unknown[]): Headers {
  return new Headers((call[1] as RequestInit).headers);
}

afterEach(() => vi.unstubAllGlobals());

describe('a pasted key', () => {
  it('loses spaces, line breaks and invisible marks', () => {
    const pasted = ` ${ZERO_WIDTH}${GOOD.slice(0, 20)}\r\n${GOOD.slice(20)}${NO_BREAK_SPACE}`;
    expect(cleanApiKey(pasted)).toBe(GOOD);
    expect(apiKeyProblem(pasted)).toBeNull();
  });

  it('is refused, naming the character, when it was shortened or hidden', () => {
    expect(apiKeyProblem('ab.CD\u2026wxyz')).toMatch(/"\u2026".*copy button/);
    expect(apiKeyProblem('\u2022'.repeat(39))).toMatch(/"\u2022"/);
  });

  it('is fine when plain or empty', () => {
    expect(apiKeyProblem(GOOD)).toBeNull();
    expect(apiKeyProblem('')).toBeNull();
  });
});

describe.each([
  { provider: 'gemini' as const, header: 'x-goog-api-key', body: { candidates: [] } },
  { provider: 'anthropic' as const, header: 'x-api-key', body: { content: [], usage: {} } },
])('$provider', ({ provider, header, body }) => {
  it('never sends a key the browser would refuse, and says why', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const r = await pingAi(provider, 'ab.CD\u2026wxyz', 'any-model');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(!r.ok && r.error).toMatch(/copy button/);
  });

  it('sends a saved key without the invisible marks', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const r = await pingAi(provider, ZERO_WIDTH + GOOD, 'any-model');
    expect(r.ok).toBe(true);
    expect(headersOf(fetchMock.mock.calls[0] as unknown[]).get(header)).toBe(GOOD);
  });
});
