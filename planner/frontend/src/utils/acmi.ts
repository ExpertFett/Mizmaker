/**
 * Tacview ACMI → AAR flight debrief (v1.19.111; tracks + streaming v1.19.166).
 *
 * Parses a Tacview flight recording (`.acmi` text, or `.zip.acmi`/binary zip
 * wrapping a `.txt.acmi`) into a full-sortie picture — not just combat. We
 * stream the file line by line, build an object registry, and emit:
 *   • a timeline: spawn / RTB / kills / losses / Tacview messages+bookmarks
 *   • a summary (duration, aircraft by coalition, destroyed count, roster)
 *   • per-aircraft tracks (a position every TRACK_SAMPLE_S seconds), which
 *     the AAR's plan-vs-actual compares with the planned routes.
 *
 * Streaming matters: real DCS recordings run to hundreds of MB, more than a
 * browser will hold as one string.
 *
 * Format ref: Tacview ACMI 2.x — comma-separated `Key=Value` fields, `#<sec>`
 * time frames, `0,` global lines, `\,` `\|` `\\` escaping inside values,
 * `T=lon|lat|alt|…` positions as offsets from ReferenceLongitude/Latitude
 * with empty components meaning "unchanged".
 */
import JSZip from 'jszip';

export type AcmiEventType = 'spawn' | 'rtb' | 'kill' | 'loss' | 'note';

export interface AcmiEvent {
  type: AcmiEventType;
  time_min: number;
  unit: string;
  side: string;
  killer?: string;
  detail?: string;
  source: 'tacview';
}

export interface AcmiParticipant { name: string; type: string; side: string; pilot?: string; }

export interface AcmiSummary {
  durationMin: number;
  destroyed: number;
  aircraft: number;
  bySide: Record<string, number>;
  participants: AcmiParticipant[];
}

export interface AcmiTrackPoint { t: number; lat: number; lon: number; altM: number; }

/** One aircraft's recorded flight path. `t` is seconds into the recording. */
export interface AcmiTrack {
  id: string;
  /** DCS group name — matches MissionGroup.groupName. */
  group?: string;
  pilot?: string;
  name?: string;
  coalition?: string;
  destroyed: boolean;
  points: AcmiTrackPoint[];
}

export interface AcmiResult {
  events: AcmiEvent[];
  summary: AcmiSummary;
  tracks: AcmiTrack[];
  /** ISO UTC time of recording second 0 (ReferenceTime), if given. */
  referenceTime?: string;
  /** The file ended mid-recording (an unfinalised zip); everything up to
   *  that point was read. */
  truncated?: boolean;
}

/** Seconds between kept track points. */
export const TRACK_SAMPLE_S = 10;

interface Obj {
  name?: string; type?: string; coalition?: string; pilot?: string; group?: string;
  firstSec: number; lastSec: number; seenAir: boolean; destroyed: boolean; killerId?: string;
  pos: [number, number, number] | null;
  points: AcmiTrackPoint[];
}

/** Split an ACMI line into fields, honouring `\,` escapes inside values. */
function splitFields(rest: string): string[] {
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i];
    if (c === '\\' && i + 1 < rest.length) { cur += rest[i + 1]; i++; continue; }
    if (c === ',') { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}

function isMunition(type?: string): boolean {
  if (!type) return false;
  return /weapon|flare|chaff|decoy|shrapnel|bullet|explosion|container|parachute|misc|projectile/i.test(type);
}
function isAircraft(type?: string): boolean {
  if (!type) return false;
  return /\bair\b|fixedwing|rotor|heli|aircraft|plane/i.test(type);
}
/** blue/allies → loss (friendly down); red/enemies → kill; else loss. */
function classify(coalition?: string): 'kill' | 'loss' {
  return /red|enem/i.test(coalition || '') ? 'kill' : 'loss';
}
function label(o: Obj, id: string): string {
  return o.pilot || o.name || `Object ${id}`;
}
function unesc(s: string): string { return s.replace(/\\(.)/g, '$1'); }

/** Incremental ACMI parser: feed it lines, then finish(). */
export class AcmiParser {
  private objects = new Map<string, Obj>();
  private messages: AcmiEvent[] = [];
  private curSec = 0;
  private maxSec = 0;
  private refLon = 0;
  private refLat = 0;
  private referenceTime?: string;
  /** A line ending in `\` continues on the next one (multi-line Comments). */
  private pending = '';

  feedLine(rawLine: string): void {
    let raw = rawLine;
    if (this.pending) { raw = this.pending + '\n' + raw; this.pending = ''; }
    if (raw.endsWith('\\') && !raw.endsWith('\\\\')) { this.pending = raw.slice(0, -1); return; }
    const line = raw.trimEnd();
    if (!line || line.startsWith('//')) return;

    if (line[0] === '#') {
      const t = parseFloat(line.slice(1));
      if (Number.isFinite(t)) { this.curSec = t; if (t > this.maxSec) this.maxSec = t; }
      return;
    }
    if (line[0] === '-') {
      const o = this.objects.get(line.slice(1).trim());
      if (o) { o.lastSec = this.curSec; this.sample(o, true); }
      return;
    }

    const comma = line.indexOf(',');
    if (comma < 0) return;
    const id = line.slice(0, comma);
    const fields = splitFields(line.slice(comma + 1));

    if (id === '0') {
      for (const f of fields) {
        if (f.startsWith('ReferenceLongitude=')) this.refLon = parseFloat(f.slice(19)) || 0;
        else if (f.startsWith('ReferenceLatitude=')) this.refLat = parseFloat(f.slice(18)) || 0;
        else if (f.startsWith('ReferenceTime=')) this.referenceTime = f.slice(14);
        if (!f.startsWith('Event=')) continue;
        const parts = f.slice(6).split('|').map(unesc);
        const kind = (parts[0] || '').toLowerCase();
        if (kind === 'destroyed' && parts[1]) {
          const o = this.objects.get(parts[1]);
          if (o) { o.destroyed = true; o.lastSec = this.curSec; if (parts[2]) o.killerId = parts[2]; this.sample(o, true); }
        } else if (kind === 'message' || kind === 'bookmark') {
          const txt = parts[parts.length - 1];
          if (txt) this.messages.push({
            type: 'note', time_min: this.curSec / 60,
            unit: kind === 'bookmark' ? 'Bookmark' : 'Message',
            side: '—', detail: txt, source: 'tacview',
          });
        }
      }
      return;
    }

    let o = this.objects.get(id);
    if (!o) {
      o = { firstSec: this.curSec, lastSec: this.curSec, seenAir: false, destroyed: false, pos: null, points: [] };
      this.objects.set(id, o);
    }
    o.lastSec = this.curSec;
    let moved = false;
    for (const f of fields) {
      const eq = f.indexOf('=');
      if (eq < 0) continue;
      const key = f.slice(0, eq);
      const val = unesc(f.slice(eq + 1));
      switch (key) {
        case 'T': {
          const c = val.split('|');
          const p = o.pos ?? [0, 0, 0];
          if (c[0] !== '' && c[0] != null) p[0] = parseFloat(c[0]);
          if (c[1] !== '' && c[1] != null) p[1] = parseFloat(c[1]);
          if (c[2] !== '' && c[2] != null) p[2] = parseFloat(c[2]);
          o.pos = p;
          moved = true;
          break;
        }
        case 'Name': o.name = val; break;
        case 'Type': o.type = val; if (isAircraft(val)) o.seenAir = true; break;
        case 'Coalition': o.coalition = val; break;
        case 'Pilot': o.pilot = val; break;
        case 'Group': o.group = val; break;
        default: break;
      }
    }
    if (moved) this.sample(o, false);
  }

  /** Keep a track point for aircraft every TRACK_SAMPLE_S (and at the end). */
  private sample(o: Obj, force: boolean): void {
    if (!o.pos || !(o.seenAir || isAircraft(o.type)) || isMunition(o.type)) return;
    const last = o.points[o.points.length - 1];
    if (!force && last && this.curSec - last.t < TRACK_SAMPLE_S) return;
    if (last && last.t === this.curSec) return;
    o.points.push({
      t: this.curSec, lon: this.refLon + o.pos[0], lat: this.refLat + o.pos[1], altM: o.pos[2],
    });
  }

  finish(): AcmiResult {
    const events: AcmiEvent[] = [...this.messages];
    const participants: AcmiParticipant[] = [];
    const bySide: Record<string, number> = {};
    const tracks: AcmiTrack[] = [];
    let destroyed = 0;
    let aircraft = 0;

    for (const [id, o] of this.objects) {
      if (isMunition(o.type)) continue;
      const side = o.coalition || '—';
      const isAir = o.seenAir || isAircraft(o.type);
      if (o.destroyed) destroyed++;

      if (isAir) {
        aircraft++;
        bySide[side] = (bySide[side] || 0) + 1;
        participants.push({ name: o.name || `Object ${id}`, type: o.type || '', side, pilot: o.pilot });
        events.push({
          type: 'spawn', time_min: o.firstSec / 60, unit: label(o, id), side,
          detail: o.type ? o.type.replace(/\+/g, ' ') : undefined, source: 'tacview',
        });
        if (o.destroyed) {
          const k = o.killerId ? this.objects.get(o.killerId) : undefined;
          events.push({
            type: classify(o.coalition), time_min: o.lastSec / 60, unit: label(o, id), side,
            killer: k ? label(k, o.killerId!) : undefined, source: 'tacview',
          });
        } else {
          events.push({ type: 'rtb', time_min: o.lastSec / 60, unit: label(o, id), side, source: 'tacview' });
        }
        if (o.points.length > 0) {
          tracks.push({
            id, group: o.group, pilot: o.pilot, name: o.name, coalition: o.coalition,
            destroyed: o.destroyed, points: o.points,
          });
        }
      } else if (o.destroyed) {
        const k = o.killerId ? this.objects.get(o.killerId) : undefined;
        events.push({
          type: classify(o.coalition), time_min: o.lastSec / 60, unit: label(o, id), side,
          killer: k ? label(k, o.killerId!) : undefined,
          detail: o.type ? o.type.replace(/\+/g, ' ') : undefined, source: 'tacview',
        });
      }
    }

    events.sort((a, b) => a.time_min - b.time_min);
    participants.sort((a, b) => a.side.localeCompare(b.side) || a.name.localeCompare(b.name));

    return {
      events, tracks, referenceTime: this.referenceTime,
      summary: { durationMin: this.maxSec / 60, destroyed, aircraft, bySide, participants },
    };
  }
}

export function parseAcmi(text: string): AcmiResult {
  const p = new AcmiParser();
  for (const line of text.split(/\r?\n/)) p.feedLine(line);
  return p.finish();
}

/** Feed text chunks into the parser, splitting lines across chunk edges. */
class LineFeeder {
  private buf = '';
  private first = true;
  private parser: AcmiParser;
  constructor(parser: AcmiParser) { this.parser = parser; }
  push(chunk: string): void {
    if (this.first) { if (chunk.charCodeAt(0) === 0xfeff) chunk = chunk.slice(1); this.first = false; }
    this.buf += chunk;
    let nl = this.buf.indexOf('\n');
    let start = 0;
    while (nl !== -1) {
      const end = nl > start && this.buf[nl - 1] === '\r' ? nl - 1 : nl;
      this.parser.feedLine(this.buf.slice(start, end));
      start = nl + 1;
      nl = this.buf.indexOf('\n', start);
    }
    this.buf = this.buf.slice(start);
  }
  end(): void {
    if (this.buf) this.parser.feedLine(this.buf.replace(/\r$/, ''));
    this.buf = '';
  }
}

/** Parse a byte stream of ACMI text. With `tolerant`, a stream that fails
 *  part-way (a truncated zip's deflate data) keeps everything read so far
 *  and the result is flagged `truncated`. */
async function parseTextStream(stream: ReadableStream<Uint8Array>, tolerant = false): Promise<AcmiResult> {
  const parser = new AcmiParser();
  const feeder = new LineFeeder(parser);
  const decoder = new TextDecoder('utf-8');
  const reader = stream.getReader();
  let truncated = false;
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch (e) {
      if (!tolerant) throw e;
      truncated = true;
      break;
    }
    if (chunk.done) break;
    feeder.push(decoder.decode(chunk.value, { stream: true }));
  }
  feeder.push(decoder.decode());
  feeder.end();
  const res = parser.finish();
  return truncated ? { ...res, truncated: true } : res;
}

/**
 * Stream the first entry of a zip straight from its local file header.
 *
 * DCS servers usually stop before Tacview finalises its `.zip.acmi`, so the
 * zip has no central directory and ordinary zip readers (JSZip) refuse it —
 * yet the compressed recording is all there. Reading from the local header
 * recovers it, and streams instead of loading the whole file into memory.
 * Returns null when the header isn't one we can stream.
 */
async function parseZipLocalEntry(file: Blob): Promise<AcmiResult | null> {
  const h = new DataView(await file.slice(0, 30).arrayBuffer());
  if (h.byteLength < 30 || h.getUint32(0, true) !== 0x04034b50) return null;
  const method = h.getUint16(8, true);
  const start = 30 + h.getUint16(26, true) + h.getUint16(28, true);
  const body = file.slice(start).stream() as ReadableStream<Uint8Array>;
  if (method === 8) {
    const inflate = new DecompressionStream('deflate-raw') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>;
    return parseTextStream(body.pipeThrough(inflate), true);
  }
  return null;
}

interface JsZipStream {
  on(ev: 'data', cb: (chunk: string) => void): JsZipStream;
  on(ev: 'error', cb: (e: unknown) => void): JsZipStream;
  on(ev: 'end', cb: () => void): JsZipStream;
  resume(): JsZipStream;
}

/** Parse a Tacview file — `.acmi`/`.txt.acmi` (text) or `.zip.acmi` (zip). */
export async function parseAcmiFile(file: Blob & { name?: string }): Promise<AcmiResult> {
  const name = (file.name || '').toLowerCase();
  const readZip = async () => {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const entries = Object.values(zip.files).filter((f) => !f.dir);
    const pick = entries.find((f) => /\.(txt\.)?acmi$/i.test(f.name)) || entries[0];
    if (!pick) throw new Error('No ACMI entry found inside the zip.');
    const parser = new AcmiParser();
    const feeder = new LineFeeder(parser);
    // internalStream is public JSZip API (streams the entry in chunks so a
    // huge recording never becomes one string) but missing from its typings.
    const streamable = pick as unknown as { internalStream(type: 'string'): JsZipStream };
    await new Promise<void>((resolve, reject) => {
      streamable.internalStream('string')
        .on('data', (chunk: string) => feeder.push(chunk))
        .on('error', reject)
        .on('end', () => resolve())
        .resume();
    });
    feeder.end();
    return parser.finish();
  };
  // `.zip.acmi`, or an `.acmi` that is really a zip (PK magic).
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const isZip = name.endsWith('.zip.acmi') || name.endsWith('.zip') || (head[0] === 0x50 && head[1] === 0x4b);
  if (isZip) return (await parseZipLocalEntry(file)) ?? readZip();
  return parseTextStream(file.stream() as ReadableStream<Uint8Array>);
}
