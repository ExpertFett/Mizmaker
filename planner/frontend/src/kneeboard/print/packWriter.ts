/**
 * The AI step of the print pack: read the mission the way a flight lead
 * would and write the plan the paper pack prints — the execution card, the
 * targets and who has them, the jobs and the rules.
 *
 * What it reads: the briefing text, the player flights, the enemy groups,
 * the trigger rules and the mission's own scripts (big libraries such as
 * MOOSE, MIST or CTLD are skipped). All of it goes to the AI provider the
 * planner set up, with the planner's own key.
 *
 * What it may not do: invent places, frequencies or coordinates. Targets
 * are named by mission group; the cards take every point from the mission.
 * Anything the model returns that does not match the mission is dropped.
 */

import JSZip from 'jszip';
import type { MissionGroup, MissionOverviewData, TriggerRule, ClientUnit } from '../../types/mission';
import { callAi } from '../../ai/aiClient';
import type { AiProvider } from '../../ai/aiStore';
import { findGroup, type PackPlan, type PlanTarget, type TargetTask } from './packData';

/* ------------------------------------------------------------- scripts */

/** Script libraries a plan never needs to read. */
const LIBRARY = /moose|mist|ctld|csar|skynet|splash|mantis|ciribob|scratchpad|lotatc|srs|dcs[-_ ]?dm|dismount|hercules|a2a[-_ ]?dispatch|gci|weaponsmanager|mooselib|json|base64|dkjson/i;
const PER_SCRIPT_CHARS = 24000;
const ALL_SCRIPTS_CHARS = 60000;

export interface MissionScript { name: string; text: string; truncated: boolean }

/** The mission's own Lua files from the .miz, libraries left out. */
export async function scriptsFromMiz(blob: Blob | null | undefined): Promise<MissionScript[]> {
  if (!blob) return [];
  try {
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const files = Object.values(zip.files).filter((f) => !f.dir && /\.lua$/i.test(f.name) && /^l10n\//i.test(f.name));
    const out: MissionScript[] = [];
    let total = 0;
    for (const f of files) {
      const base = f.name.split('/').pop() || f.name;
      if (LIBRARY.test(base)) continue;
      const text = await f.async('string');
      if (text.length > 400000) continue; // a library under another name
      const room = Math.min(PER_SCRIPT_CHARS, ALL_SCRIPTS_CHARS - total);
      if (room <= 2000) break;
      out.push({ name: base, text: text.slice(0, room), truncated: text.length > room });
      total += Math.min(text.length, room);
    }
    return out;
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------ triggers */

function paramText(p: Record<string, unknown>): string {
  return Object.entries(p || {})
    .filter(([, v]) => v !== '' && v != null && typeof v !== 'object')
    .map(([k, v]) => `${k}=${String(v).slice(0, 80)}`)
    .join(', ');
}

/** Trigger rules as one compact line each. */
export function triggerLines(rules: TriggerRule[], maxChars = 24000): string {
  const lines: string[] = [];
  let total = 0;
  for (const r of rules) {
    if (!r.enabled) continue;
    const cond = r.conditions.map((c) => `${c.type}(${paramText(c.params)})`).join(' AND ');
    const act = r.actions.map((a) => `${a.type}(${paramText(a.params)})`).join('; ');
    const line = `#${r.id} ${r.name} [${r.eventType}] IF ${cond || 'always'} THEN ${act}`.slice(0, 420);
    if (total + line.length > maxChars) break;
    lines.push(line);
    total += line.length + 1;
  }
  return lines.join('\n');
}

/* ------------------------------------------------------------- mission */

function fmtT(sec?: number): string {
  if (sec == null || !(sec >= 0)) return '';
  const m = Math.round(sec / 60);
  return `T+${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

function typesOf(g: MissionGroup): string {
  const n = new Map<string, number>();
  for (const u of g.units || []) n.set(u.type, (n.get(u.type) ?? 0) + 1);
  return [...n].map(([t, c]) => `${c}x ${t}`).join(', ');
}

function centerText(g: MissionGroup): string {
  const us = (g.units || []).filter((u) => u.lat != null && u.lon != null);
  if (!us.length) return '';
  const lat = us.reduce((s, u) => s + u.lat!, 0) / us.length;
  const lon = us.reduce((s, u) => s + u.lon!, 0) / us.length;
  return `${lat.toFixed(3)},${lon.toFixed(3)}`;
}

export interface PackWriterInput {
  overview: MissionOverviewData | null | undefined;
  coalition: string;
  groups: MissionGroup[];
  clientUnits: ClientUnit[];
  hidden: ReadonlySet<number>;
  rules: TriggerRule[];
  scripts: MissionScript[];
}

export function buildPackUserMessage(i: PackWriterInput): string {
  const own = (i.coalition || 'blue').toLowerCase();
  const players = i.groups.filter((g) => g.coalition === i.coalition && i.clientUnits.some((c) => c.groupName === g.groupName));
  const enemy = i.groups.filter((g) => g.coalition !== i.coalition && g.coalition !== 'neutrals' && !i.hidden.has(g.groupId)).slice(0, 220);
  const support = i.groups.filter((g) => g.coalition === i.coalition && !players.includes(g) && (g.category === 'plane' || g.category === 'helicopter' || g.category === 'ship')).slice(0, 60);
  const ov = i.overview;
  const task = own === 'red' ? ov?.descriptionRedTask : ov?.descriptionBlueTask;
  const out: string[] = [];
  out.push(`MISSION: ${ov?.sortie || ''}  MAP: ${ov?.theater || ''}  DATE: ${ov?.date || ''}  START: ${fmtT(0)} = ${ov?.start_time != null ? `${Math.floor(ov.start_time / 3600)}:${String(Math.floor((ov.start_time % 3600) / 60)).padStart(2, '0')} mission clock` : ''}`);
  out.push('', 'BRIEFING (situation):', (ov?.description || '').slice(0, 8000));
  out.push('', `BRIEFING (${own} task):`, (task || '').slice(0, 8000));
  out.push('', 'PLAYER FLIGHTS (group name | aircraft | task | waypoints with time from start):');
  for (const g of players) {
    const wps = (g.waypoints || []).map((w, n) => `${n}:${w.waypoint_name || ''}${w.eta_seconds ? `@${fmtT(w.eta_seconds)}` : ''}`).join(' ');
    out.push(`- ${g.groupName} | ${g.units.length}x ${g.units[0]?.type || ''} | ${g.task} | ${wps}`.slice(0, 600));
  }
  out.push('', 'FRIENDLY AI (group | category | units):');
  for (const g of support) out.push(`- ${g.groupName} | ${g.category} | ${typesOf(g)}`.slice(0, 240));
  out.push('', 'ENEMY GROUPS (group name | category | units | centre lat,lon):');
  for (const g of enemy) out.push(`- ${g.groupName} | ${g.category} | ${typesOf(g)} | ${centerText(g)}`.slice(0, 260));
  out.push('', 'TRIGGER RULES:', triggerLines(i.rules) || '(none)');
  out.push('', 'MISSION SCRIPTS (libraries left out):');
  if (i.scripts.length === 0) out.push('(none read)');
  for (const s of i.scripts) out.push(`--- ${s.name}${s.truncated ? ' (cut short)' : ''} ---`, s.text);
  return out.join('\n');
}

const SYSTEM = `You are a flight lead turning a DCS World mission file into a squadron's paper kneeboard pack. You read the briefing, the trigger rules and the mission's scripts the way an experienced mission planner would, and you write the plan cards: the execution sequence, the enemy's scripted reactions, the radio calls to listen for, contingencies, the targets and who has them, the no-strike items, each player flight's job and the rules of engagement.

RULES
- Only what the mission actually does. Every time, reaction, call and rule must come from the briefing, triggers or scripts. If you cannot find it, leave it out. Never invent units, places, frequencies or coordinates.
- Times are from mission start: "T+0:45". Use an event instead when the mission keys off one ("HELOS LIFT", "TEAM LANDS").
- Name targets and no-strike items by the EXACT group names from the ENEMY GROUPS list. Name flights by the EXACT group names from PLAYER FLIGHTS.
- "known": false when the mission makes the players find a target (a script reveals it later, it is one of several candidates, it is meant to be searched for). Then "where" says how it is found, e.g. "AWACS gives it after the search".
- Kneeboard English: short, plain, no markdown, no filler. Actions under 160 characters.
- Do not print secrets the players are not meant to have before the flight: if the scripts pick a random answer, say how the players find out, not the answer.

Return ONLY a JSON object, no markdown:
{
  "execution": {
    "sequence": [{"when": "T+0:00", "who": "flight or ALL", "action": "..."}],   // up to 12, in time order
    "red": [{"when": "...", "what": "...", "notes": "..."}],                       // up to 6: scripted enemy reactions
    "callsTitle": "MAGIC CALLS",                                                    // whose calls matter, or KEY CALLS
    "calls": [{"label": "FIND", "text": "what is said and what it means"}],        // up to 6
    "contingencies": [{"label": "NO-STRIKE", "text": "..."}],                      // up to 7
    "note": "one line, or empty"
  },
  "targets": [{"name": "SITE SAMS", "groups": ["exact enemy group name"], "task": "SEAD|STRIKE|CAS|ANTI-SHIP|OTHER", "flight": "exact player group name or empty", "kill": "All 4", "known": true, "where": "", "notes": "one line"}],
  "noStrike": [{"name": "HOSPITAL", "group": "exact enemy group name or empty", "note": "why", "known": true}],   // known: false when it sits at a place the players must find
  "rules": ["up to 6 lines of ROE from the mission"],
  "jobs": {"exact player group name": {"role": "SEAD", "job": "one line", "slots": ["job of jet 1", "job of jet 2"]}}
}`;

/* ------------------------------------------------------------ validate */

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function arr(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') as Record<string, unknown>[] : [];
}

const TASKS: TargetTask[] = ['SEAD', 'STRIKE', 'CAS', 'ANTI-SHIP', 'OTHER'];

function extractJson(text: string): string {
  let t = text.trim();
  if (t.startsWith('```')) t = t.replace(/^```[a-zA-Z]*\s*/, '').replace(/\s*```\s*$/, '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  return a !== -1 && b > a ? t.slice(a, b + 1) : t;
}

/** Turn the model's JSON into a plan, dropping anything that does not
 *  match the mission. */
export function sanitizePlan(raw: unknown, groups: MissionGroup[], players: MissionGroup[], model: string): PackPlan {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const ex = (o.execution && typeof o.execution === 'object' ? o.execution : {}) as Record<string, unknown>;
  const player = (v: unknown) => {
    const s = str(v, 80);
    return s ? findGroup(players, s)?.groupName : undefined;
  };
  const targets: PlanTarget[] = [];
  for (const t of arr(o.targets).slice(0, 12)) {
    const gs = (Array.isArray(t.groups) ? t.groups : []).map((x) => findGroup(groups, str(x, 120))?.groupName).filter(Boolean) as string[];
    if (gs.length === 0) continue;
    const task = str(t.task, 12).toUpperCase() as TargetTask;
    targets.push({
      name: str(t.name, 40) || gs[0], groups: [...new Set(gs)].slice(0, 6),
      task: TASKS.includes(task) ? task : 'OTHER', flight: player(t.flight),
      kill: str(t.kill, 30) || undefined, known: t.known !== false,
      where: str(t.where, 140) || undefined, notes: str(t.notes, 200) || undefined,
    });
  }
  const jobs: PackPlan['jobs'] = {};
  if (o.jobs && typeof o.jobs === 'object') {
    for (const [k, v] of Object.entries(o.jobs as Record<string, unknown>)) {
      const name = player(k);
      if (!name || !v || typeof v !== 'object') continue;
      const j = v as Record<string, unknown>;
      jobs[name] = {
        role: str(j.role, 12) || undefined,
        job: str(j.job, 80) || undefined,
        slots: Array.isArray(j.slots) ? j.slots.slice(0, 8).map((x) => str(x, 40)) : undefined,
      };
    }
  }
  return {
    version: 1,
    writtenAt: Date.now(),
    model,
    execution: {
      sequence: arr(ex.sequence).slice(0, 14).map((r) => ({ when: str(r.when, 16), who: str(r.who, 30), action: str(r.action, 220) })).filter((r) => r.action),
      red: arr(ex.red).slice(0, 8).map((r) => ({ when: str(r.when, 22), what: str(r.what, 40), notes: str(r.notes, 200) })).filter((r) => r.what || r.notes),
      callsTitle: str(ex.callsTitle, 24) || 'KEY CALLS',
      calls: arr(ex.calls).slice(0, 8).map((r) => ({ label: str(r.label, 14), text: str(r.text, 200) })).filter((r) => r.text),
      contingencies: arr(ex.contingencies).slice(0, 8).map((r) => ({ label: str(r.label, 18), text: str(r.text, 200) })).filter((r) => r.text),
      note: str(ex.note, 240),
    },
    targets,
    noStrike: arr(o.noStrike).slice(0, 6).map((n) => ({
      name: str(n.name, 40), group: findGroup(groups, str(n.group, 120))?.groupName, note: str(n.note, 120) || undefined,
      known: n.known !== false,
    })).filter((n) => n.name),
    rules: (Array.isArray(o.rules) ? o.rules : []).slice(0, 6).map((r) => str(r, 200)).filter(Boolean),
    jobs,
  };
}

export async function writePackPlan(
  provider: AiProvider, apiKey: string, model: string, input: PackWriterInput,
): Promise<PackPlan> {
  if (!apiKey) throw new Error('No AI key set up. Open AI Settings to add one.');
  const result = await callAi({
    provider, apiKey, model, system: SYSTEM,
    content: [{ type: 'text', text: buildPackUserMessage(input) }],
    maxTokens: 6000,
    jsonMode: true,
  });
  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJson(result.text));
  } catch {
    throw new Error('The AI answer was not readable JSON. Try again or switch model.');
  }
  const players = input.groups.filter((g) => g.coalition === input.coalition && input.clientUnits.some((c) => c.groupName === g.groupName));
  const plan = sanitizePlan(parsed, input.groups, players, result.model || model);
  if (plan.execution.sequence.length === 0 && plan.targets.length === 0) {
    throw new Error('The AI found no plan in this mission. Add a briefing, or try another model.');
  }
  return plan;
}
