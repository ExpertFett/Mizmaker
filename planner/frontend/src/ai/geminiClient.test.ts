/**
 * Gemini: retired models are swapped out, and the request the newer models
 * get. No live calls; fetch is replaced and the request it was given is read.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { callGemini, pingGemini, thinkingConfigFor } from './geminiClient';
import { currentGeminiModel, GEMINI_PRESET_MODELS, looksLikeGeminiKey } from './aiStore';

const RETIRED = ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'];

function answer(status: number, body: unknown) {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
    new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetchMock);
  return {
    url: () => fetchMock.mock.calls[0][0],
    config: () => JSON.parse(String(fetchMock.mock.calls[0][1].body)).generationConfig,
  };
}

const OK = { candidates: [{ content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' }] };
const ask = (model: string, maxTokens?: number) => callGemini({
  apiKey: 'test', model, maxTokens, content: [{ type: 'text', text: 'hi' }],
});

afterEach(() => vi.unstubAllGlobals());

describe('the model list', () => {
  it('offers no retired model', () => {
    for (const m of RETIRED) expect(GEMINI_PRESET_MODELS).not.toContain(m);
  });

  it('swaps a saved retired model for one on the list', () => {
    for (const m of RETIRED) expect(GEMINI_PRESET_MODELS).toContain(currentGeminiModel(m));
  });

  it('keeps any other saved choice, and has a default', () => {
    expect(currentGeminiModel('gemini-helium')).toBe('gemini-helium');
    expect(currentGeminiModel('gemini-4-neon')).toBe('gemini-4-neon');
    expect(currentGeminiModel('')).toBe('gemini-3.5-flash-lite');
  });
});

describe('the request', () => {
  it('turns thinking down with a level on every model offered', async () => {
    for (const m of GEMINI_PRESET_MODELS) {
      const sent = answer(200, OK);
      await ask(m);
      expect(sent.url()).toContain(`/${m}:generateContent`);
      expect(sent.config().thinkingConfig).toEqual({ thinkingLevel: 'minimal' });
    }
  });

  it('uses low where there is no minimal, and a budget on 2.5', () => {
    for (const m of ['gemini-3.8-flash', 'gemini-4-neon', 'gemini-4-carbon', 'gemini-3.1-pro-preview']) {
      expect(thinkingConfigFor(m)).toEqual({ thinkingLevel: 'low' });
    }
    expect(thinkingConfigFor('gemini-2.5-flash-lite')).toEqual({ thinkingBudget: 0 });
  });

  it('leaves room for thinking on top of the answer, up to the limit', async () => {
    let sent = answer(200, OK);
    await ask('gemini-3.5-flash-lite', 400);
    expect(sent.config().maxOutputTokens).toBe(2448);
    sent = answer(200, OK);
    await ask('gemini-3.5-flash-lite', 65000);
    expect(sent.config().maxOutputTokens).toBe(65536);
  });
});

describe('a model Google refuses', () => {
  it('says which one and where to change it', async () => {
    answer(404, { error: { message: 'This model is no longer available to new users.' } });
    const r = await pingGemini('test', 'gemini-2.5-flash');
    expect(r).toMatchObject({ ok: false, status: 404 });
    expect(!r.ok && r.error).toMatch(/gemini-2\.5-flash.*AI Settings/);
  });
});

describe('the key check', () => {
  it('takes the old and the newer kind of key, not a Claude key or a sentence', () => {
    expect(looksLikeGeminiKey('AIza' + 'x'.repeat(35))).toBe(true);
    expect(looksLikeGeminiKey(' AB.' + 'x_-9'.repeat(12) + ' ')).toBe(true);
    expect(looksLikeGeminiKey('sk-ant-' + 'x'.repeat(40))).toBe(false);
    expect(looksLikeGeminiKey('this is not a key but it is quite long')).toBe(false);
    expect(looksLikeGeminiKey('AIza')).toBe(false);
  });
});
