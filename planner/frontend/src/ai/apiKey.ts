/**
 * Pasted API keys. The key goes out in a request header, and the browser
 * refuses to send a header with anything but plain characters in it. Its
 * error ("String contains non ISO-8859-1 code point") says nothing about
 * the key, so we check first.
 */

/** Drop what a copy from a web page can bring along: spaces, line breaks
 *  and invisible marks. No key has any of them. */
export function cleanApiKey(raw: string): string {
  return raw.replace(/[\s\p{Cf}]/gu, '');
}

/** What is wrong with a key that can't be sent, or null when it can. */
export function apiKeyProblem(key: string): string | null {
  const bad = cleanApiKey(key).match(/[^\x21-\x7e]/u)?.[0];
  if (!bad) return null;
  return `The key has "${bad}" in it, which no API key has. Sites often show a key shortened or hidden: copy the full key with their copy button.`;
}
