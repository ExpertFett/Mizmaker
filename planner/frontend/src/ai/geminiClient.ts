/**
 * Direct browser → generativelanguage.googleapis.com client for Google
 * AI Studio (Gemini) keys. No CORS / browser-access dance — Google
 * supports browser-direct calls natively.
 *
 * API surface mirrors anthropicClient.ts so the dispatcher in
 * aiClient.ts can use either interchangeably.
 */

import { apiKeyProblem, cleanApiKey } from './apiKey';

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface GeminiTextBlock {
  type: 'text';
  text: string;
}

export interface GeminiImageBlock {
  type: 'image';
  source: { type: 'base64'; media_type: string; data: string };
}

export type GeminiContentBlock = GeminiTextBlock | GeminiImageBlock;

export interface GeminiCallOpts {
  apiKey: string;
  model: string;
  maxTokens?: number;
  system?: string;
  content: GeminiContentBlock[];
  /** When true, ask Gemini to return strict JSON. Greatly cleaner
   *  parsing than relying on the model to skip markdown fences. */
  jsonMode?: boolean;
}

export interface GeminiResult {
  text: string;
  usage: { input_tokens: number; output_tokens: number };
  model: string;
  stopReason: string;
}

export class GeminiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/**
 * Thinking turned down as far as the model allows.
 *
 * Gemini thinks before it answers, and those tokens come out of
 * maxOutputTokens without being shown. Our jobs (SOP extraction, short
 * prose to a fixed shape) don't gain from it. The 2.5 models took a budget,
 * where 0 is off. From Gemini 3 on it is a level and can't be switched off;
 * not every model has 'minimal', and all of them have 'low'.
 */
export function thinkingConfigFor(model: string): { thinkingBudget: 0 } | { thinkingLevel: 'minimal' | 'low' } {
  if (/^gemini-2\.5/i.test(model)) return { thinkingBudget: 0 };
  return { thinkingLevel: /flash-lite|helium|3\.6-flash|3-flash/i.test(model) ? 'minimal' : 'low' };
}

/** Room for the thinking that 'minimal' and 'low' still do, so a short
 *  answer isn't cut off. A ceiling, not a target: unused room costs nothing. */
const THINKING_ROOM = 2048;
const MAX_OUTPUT_TOKENS = 65536;

export async function callGemini(opts: GeminiCallOpts): Promise<GeminiResult> {
  const { model, content, system, maxTokens = 4096, jsonMode } = opts;
  const apiKey = cleanApiKey(opts.apiKey);
  if (!apiKey) throw new GeminiError(0, 'No Gemini API key set');
  const keyProblem = apiKeyProblem(apiKey);
  if (keyProblem) throw new GeminiError(0, keyProblem);
  if (content.length === 0) throw new GeminiError(0, 'No content provided');

  // Translate our generic content blocks into Gemini's `parts` shape.
  const parts: Array<Record<string, unknown>> = [];
  for (const block of content) {
    if (block.type === 'text') {
      parts.push({ text: block.text });
    } else {
      parts.push({
        inlineData: {
          mimeType: block.source.media_type,
          data: block.source.data,
        },
      });
    }
  }

  const thinkingConfig = thinkingConfigFor(model);
  const room = 'thinkingLevel' in thinkingConfig ? THINKING_ROOM : 0;
  const generationConfig: Record<string, unknown> = {
    maxOutputTokens: Math.min(maxTokens + room, MAX_OUTPUT_TOKENS),
    ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
    thinkingConfig,
  };
  const body: Record<string, unknown> = {
    contents: [{ role: 'user', parts }],
    generationConfig,
  };
  if (system) {
    body.systemInstruction = { parts: [{ text: system }] };
  }

  // Auth via the x-goog-api-key header rather than a ?key= query param, so
  // the key never lands in the request URL (which is the most-logged surface
  // in a browser — DevTools, history, any future RUM/error reporting). The
  // key still goes only browser → Google; Railway never sees it.
  const url = `${API_BASE}/${encodeURIComponent(model)}:generateContent`;

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw new GeminiError(0, `Network error: ${(e as Error).message}`);
  }

  if (!res.ok) {
    let errBody: unknown = null;
    try { errBody = await res.json(); } catch { /* not JSON */ }
    const apiMsg = (errBody as { error?: { message?: string } })?.error?.message;
    // Friendlier messages for the statuses BYOK users actually hit on the
    // free tier, while still carrying the status + raw body on the error.
    let errMsg: string;
    if ((res.status === 400 && /api key not valid/i.test(apiMsg || '')) || res.status === 401 || res.status === 403) {
      errMsg = 'Gemini rejected the API key (invalid or lacking access). Re-check it in AI Settings.';
    } else if (res.status === 404) {
      // What a retired model answers.
      errMsg = `Google doesn't offer ${model} to this key. Pick another model in AI Settings.`;
    } else if (res.status === 429) {
      errMsg = 'Gemini rate limit / daily free-tier quota reached. Wait a bit, or switch model/provider in AI Settings.';
    } else if (res.status >= 500) {
      errMsg = `Gemini service error (${res.status}) — try again shortly.`;
    } else {
      errMsg = apiMsg || `Gemini API returned ${res.status}`;
    }
    throw new GeminiError(res.status, errMsg, errBody);
  }

  const data = await res.json() as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
      finishReason?: string;
    }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
    };
    modelVersion?: string;
  };

  const candidate = data.candidates?.[0];
  const text = (candidate?.content?.parts || [])
    .map((p) => p.text || '')
    .join('\n');

  return {
    text,
    usage: {
      input_tokens: data.usageMetadata?.promptTokenCount || 0,
      output_tokens: data.usageMetadata?.candidatesTokenCount || 0,
    },
    model: data.modelVersion || model,
    stopReason: candidate?.finishReason || 'STOP',
  };
}

/** Smallest possible call — used by Settings to verify the key works. */
export async function pingGemini(apiKey: string, model: string): Promise<{ ok: true; latencyMs: number } | { ok: false; error: string; status?: number }> {
  const start = Date.now();
  try {
    await callGemini({
      apiKey,
      model,
      maxTokens: 16,
      content: [{ type: 'text', text: 'Reply with the single word OK.' }],
    });
    return { ok: true, latencyMs: Date.now() - start };
  } catch (e) {
    if (e instanceof GeminiError) {
      return { ok: false, error: e.message, status: e.status };
    }
    return { ok: false, error: (e as Error).message };
  }
}
