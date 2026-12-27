/**
 * Which kind of unit a DCS type string names.
 *
 * Classification is keyword-based over DCS type strings ("SA-11 Buk LN
 * 9A310M1", "Ural-4320T"...). Unknown vehicles fall back to the truck
 * silhouette rather than vanishing.
 */

export type GlyphKind =
  | 'tank' | 'ifv' | 'artillery' | 'sam' | 'radar' | 'aaa'
  | 'truck' | 'infantry' | 'ship' | 'helo' | 'plane' | 'static';

const KW = (s: string, ...words: string[]) => words.some((w) => s.includes(w));

export function classifyUnit(type: string, category: string): GlyphKind {
  if (category === 'ship') return 'ship';
  if (category === 'helicopter') return 'helo';
  if (category === 'plane') return 'plane';
  if (category === 'static') return 'static';
  return groundKind(type) ?? 'truck';
}

/** The kind of ground unit a DCS type string names, or null when no keyword
 *  fits (`classifyUnit` then draws a truck). */
export function groundKind(type: string): GlyphKind | null {
  const t = (type || '').toLowerCase();

  // Radars before launchers — many SAM pieces carry both keywords and the
  // search/track piece is the one that matters visually.
  if (KW(t, 'ewr', 'radar', ' str', ' sr ', ' tr ', 'rls', '1l13', '55g6', 'dog ear', 'p-19', 'snr')
      || / (sr|tr|str)$/.test(t)) return 'radar';
  if (KW(t, 'sa-', 's-300', 's-200', 's300', 'buk', 'kub', 'osa', 'tor', 'strela', 'patriot',
          'hawk', 'nasams', 'roland', 'rapier', 'avenger', 'chaparral', 'linebacker',
          'hq-7', 'ln ', ' ln', 'launcher', 'tel')) return 'sam';
  if (KW(t, 'zsu', 'shilka', 'zu-23', 'vulcan', 'gepard', 'tunguska', '2s6', 'aaa',
          'flak', 'bofors', 'kdo', 's-60', 'gdu')) return 'aaa';
  if (KW(t, 'infantry', 'soldier', 'paratrooper', 'insurgent', 'manpads', 'stinger',
          'igla', 'rpg', 'mortar crew')) return 'infantry';
  if (KW(t, '2s1', '2s3', '2s9', '2s19', 'msta', 'm-109', 'm109', 'plz', 'spgh', 'dana',
          'grad', 'smerch', 'uragan', 'mlrs', 'm270', 'nona', 'gvozdika', 'akatsia',
          'howitzer', 'mortar', 'artillery')) return 'artillery';
  if (KW(t, 't-55', 't-72', 't-80', 't-90', 'm-1 ', 'm1a', 'abrams', 'leopard', 'leclerc',
          'challenger', 'merkava', 'chieftain', 'ztz', 'zbd', 'pt-76', 't55', 't72', 't80', 't90'))
    return 'tank';
  if (KW(t, 'bmp', 'btr', 'bmd', 'brdm', 'mtlb', 'mt-lb', 'marder', 'lav-', 'm-2 bradley',
          'bradley', 'stryker', 'warrior', 'aav', 'cobra', 'tpz', 'mcv')) return 'ifv';
  return null;
}
