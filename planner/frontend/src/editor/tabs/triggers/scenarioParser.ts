/**
 * Split out of TriggerTab.tsx (pure data / logic, no component state).
 */

import type { TriggerCondition, TriggerAction } from '../../../types/mission';
import type { IconName } from '../../../ui/Icon';

/** DCS stores text and file references behind ResKey_/DictKey_ keys. */
function ref(v: unknown): string {
  const s = String(v ?? '?');
  return /^(ResKey|DictKey)_/.test(s) ? `(${s})` : s;
}

function rawPred(item: TriggerCondition | TriggerAction): string {
  return String(item.raw?.predicate ?? item.type);
}

/** Human-readable summary of a condition */
export function conditionSummary(c: TriggerCondition): string {
  const p = c.params;
  switch (c.type) {
    case 'TIME_MORE_THAN': return `Time > ${p.seconds}s`;
    case 'TIME_LESS_THAN': return `Time < ${p.seconds}s`;
    case 'FLAG_IS_TRUE': return `Flag ${p.flag} = TRUE`;
    case 'FLAG_IS_FALSE': return `Flag ${p.flag} = FALSE`;
    case 'FLAG_EQUALS': return `Flag ${p.flag} = ${p.value}`;
    case 'FLAG_LESS_THAN': return `Flag ${p.flag} < ${p.value}`;
    case 'FLAG_MORE_THAN': return `Flag ${p.flag} > ${p.value}`;
    case 'FLAG_EQUALS_FLAG': return `Flag ${p.flag} = Flag ${p.flag2}`;
    case 'UNIT_IN_ZONE': return `"${p.unit}" in zone "${p.zone}"`;
    case 'UNIT_ALIVE': return `"${p.unit}" alive`;
    case 'GROUP_ALIVE': return `Group "${p.group}" alive`;
    case 'GROUP_DEAD': return `Group "${p.group}" dead`;
    case 'COALITION_IN_ZONE': return `${p.coalition} in zone "${p.zone}"`;
    case 'PART_OF_GROUP_IN_ZONE': return `Part of "${p.group}" in "${p.zone}"`;
    case 'RANDOM_LESS_THAN': return `Random < ${p.percent}%`;
    case 'UNIT_DEAD': return `Unit ${p.unit} dead`;
    case 'LUA_PREDICATE': return `Lua: ${String(p.lua || '').slice(0, 40)}`;
    case 'DCS_RAW': return `DCS: ${rawPred(c)}`;
    case 'CUSTOM_LUA': return `Lua: ${String(p.lua || '').slice(0, 40)}${String(p.lua || '').length > 40 ? '...' : ''}`;
    default: return c.type;
  }
}

/** Human-readable summary of an action */
export function actionSummary(a: TriggerAction): string {
  const p = a.params;
  switch (a.type) {
    case 'SET_FLAG': return `Set Flag ${p.flag} = ${p.value}`;
    case 'CLEAR_FLAG': return `Clear Flag ${p.flag}`;
    case 'FLAG_INCREASE': return `Flag ${p.flag} += ${p.value}`;
    case 'FLAG_DECREASE': return `Flag ${p.flag} -= ${p.value}`;
    case 'SOUND_TO_ALL': return `Sound → All: ${ref(p.file)}`;
    case 'SOUND_TO_COALITION': return `Sound → ${p.coalition}: ${p.file || '?'}`;
    case 'SOUND_TO_GROUP': return `Sound → "${p.group}": ${p.file || '?'}`;
    case 'SOUND_TO_COUNTRY': return `Sound → country ${p.country}: ${ref(p.file)}`;
    case 'MESSAGE_TO_ALL': return `Msg → All: "${String(p.text || '').slice(0, 30)}${String(p.text || '').length > 30 ? '...' : ''}"`;
    case 'MESSAGE_TO_COALITION': return `Msg → ${p.coalition}: "${String(p.text || '').slice(0, 25)}..."`;
    case 'GROUP_ACTIVATE': return `Activate "${p.group}"`;
    case 'GROUP_DEACTIVATE': return `Deactivate "${p.group}"`;
    case 'AI_ON': return `AI On: "${p.group}"`;
    case 'AI_OFF': return `AI Off: "${p.group}"`;
    case 'DO_SCRIPT': return `Script: ${String(p.lua || '').slice(0, 40)}${String(p.lua || '').length > 40 ? '...' : ''}`;
    case 'DO_SCRIPT_FILE': return `Script File: ${ref(p.file)}`;
    case 'AI_TASK': return `AI task ${Array.isArray(p.ai_task) ? p.ai_task.join('/') : '?'}`;
    case 'CARRIER_LIGHTS': {
      const modes: Record<string, string> = { '-2': 'Off', '-1': 'Auto', '0': 'Nav', '1': 'Launch', '2': 'Recovery' };
      return `Carrier ${p.unit} lights: ${modes[String(p.lightsMode ?? p.mode)] ?? p.lightsMode}`;
    }
    case 'RADIO_ITEM_COALITION': return `F10 item (${p.coalition}) ${ref(p.text)} → flag ${p.flag}`;
    case 'ADD_RADIO_ITEM': return `F10 item ${ref(p.text)} → flag ${p.flag}`;
    case 'REMOVE_RADIO_ITEM': return `Remove F10 item ${ref(p.text)}`;
    case 'DCS_RAW': return `DCS: ${rawPred(a)}`;
    case 'EXPLOSION': return `Explosion`;
    case 'SMOKE_MARKER': return `Smoke Marker`;
    case 'END_MISSION': return `End Mission`;
    case 'STOP_SOUND': return `Stop Sound`;
    case 'CUSTOM_LUA': return `Lua: ${String(p.lua || '').slice(0, 40)}${String(p.lua || '').length > 40 ? '...' : ''}`;
    default: return a.type;
  }
}

// ── Trigger Builder — natural language → full scenario plan ───────────────

export interface ParsedTrigger {
  name: string;
  eventType: 'once' | 'continuous' | 'onMissionStart';
  enabled: boolean;
  oneTime: boolean;
  conditions: TriggerCondition[];
  actions: TriggerAction[];
}

/** A step in the implementation plan — not just triggers, but all mission objects */
export type PlanStepType = 'create_group' | 'create_zone' | 'set_late_activation' | 'assign_waypoints' | 'create_trigger';

export interface PlanStep {
  type: PlanStepType;
  label: string;
  details: Record<string, string>;
  /** Only present for create_trigger steps */
  trigger?: ParsedTrigger;
  /** Warnings for this step */
  warnings: string[];
}

export interface ScenarioPlan {
  steps: PlanStep[];
  triggers: ParsedTrigger[];
  complexity: number;        // 1-5
  complexityLabel: string;
  complexityColor: string;
}

export const STEP_ICONS: Record<PlanStepType, { icon: IconName; color: string }> = {
  create_group:         { icon: 'plane', color: '#6ab4f0' },
  create_zone:          { icon: 'circle', color: '#d29922' },
  set_late_activation:  { icon: 'pause', color: '#e0a040' },
  assign_waypoints:     { icon: 'route', color: '#60c080' },
  create_trigger:       { icon: 'bolt', color: '#c080e0' },
};

export const STEP_LABELS: Record<PlanStepType, string> = {
  create_group: 'Create Group',
  create_zone: 'Create Trigger Zone',
  set_late_activation: 'Set Late Activation',
  assign_waypoints: 'Assign Waypoints',
  create_trigger: 'Create Trigger',
};

export const COMPLEXITY_LEVELS: { max: number; label: string; color: string }[] = [
  { max: 1, label: 'Simple', color: '#60c080' },
  { max: 2, label: 'Basic', color: '#6ab4f0' },
  { max: 3, label: 'Moderate', color: '#d29922' },
  { max: 4, label: 'Complex', color: '#e07040' },
  { max: 5, label: 'Advanced', color: '#e06060' },
];

export function getComplexity(plan: { steps: PlanStep[] }): { level: number; label: string; color: string } {
  const steps = plan.steps;
  const groupCount = steps.filter((s) => s.type === 'create_group').length;
  const zoneCount = steps.filter((s) => s.type === 'create_zone').length;
  const triggerCount = steps.filter((s) => s.type === 'create_trigger').length;
  const total = steps.length;

  let score = 1;
  if (total > 3) score = 2;
  if (groupCount >= 2 || zoneCount >= 2) score = 3;
  if (triggerCount >= 3 || total > 8) score = 4;
  if (triggerCount >= 5 || total > 12 || (groupCount >= 3 && zoneCount >= 2)) score = 5;

  const level = COMPLEXITY_LEVELS[Math.min(score - 1, COMPLEXITY_LEVELS.length - 1)];
  return { level: score, label: level.label, color: level.color };
}

/** Parse a time string like "5 min", "120s", "2 hours", "1:30" into seconds */
export function parseTime(str: string): number | null {
  str = str.trim().toLowerCase();
  // mm:ss
  const mmss = str.match(/^(\d+):(\d{2})$/);
  if (mmss) return parseInt(mmss[1]) * 60 + parseInt(mmss[2]);
  // hours
  const hrs = str.match(/^(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)$/);
  if (hrs) return Math.round(parseFloat(hrs[1]) * 3600);
  // minutes
  const mins = str.match(/^(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|m)$/);
  if (mins) return Math.round(parseFloat(mins[1]) * 60);
  // seconds
  const secs = str.match(/^(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|s)?$/);
  if (secs) return Math.round(parseFloat(secs[1]));
  return null;
}

/** Extract quoted strings from input */
export function extractQuoted(text: string): string[] {
  const matches: string[] = [];
  const re = /["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(text)) !== null) matches.push(m[1]);
  return matches;
}

/** Core pattern matching engine */
export function parseScenario(input: string): ParsedTrigger[] {
  const results: ParsedTrigger[] = [];
  // Split on newlines, semicolons, or "then"/"and then" for chaining
  const lines = input
    .split(/\n|;|(?:\band\s+then\b)|(?:\bthen\b)/i)
    .map((l) => l.trim())
    .filter(Boolean);

  let chainFlag: string | null = null;

  for (const line of lines) {
    const lower = line.toLowerCase();
    const quoted = extractQuoted(line);

    // ── After/at time → activate/spawn group ──
    const timeActivate = lower.match(
      /(?:after|at)\s+([\d.:]+\s*(?:seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)?)\s*,?\s*(?:activate|spawn|enable|start)\s+(?:group\s+)?(.+)/i,
    );
    if (timeActivate) {
      const seconds = parseTime(timeActivate[1]);
      const groupName = quoted[0] || timeActivate[2].replace(/["']/g, '').trim();
      if (seconds != null) {
        const trigger: ParsedTrigger = {
          name: `Activate ${groupName} at ${timeActivate[1].trim()}`,
          eventType: 'once', enabled: true, oneTime: true,
          conditions: [{ type: 'TIME_MORE_THAN', params: { seconds } }],
          actions: [{ type: 'GROUP_ACTIVATE', params: { group: groupName } }],
        };
        if (chainFlag) trigger.conditions.push({ type: 'FLAG_IS_TRUE', params: { flag: chainFlag } });
        results.push(trigger);
        continue;
      }
    }

    // ── After/at time → send message ──
    const timeMsg = lower.match(
      /(?:after|at)\s+([\d.:]+\s*(?:seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)?)\s*,?\s*(?:send|show|display)\s+(?:message\s+)?(.+)/i,
    );
    if (timeMsg) {
      const seconds = parseTime(timeMsg[1]);
      const text = quoted[0] || timeMsg[2].replace(/["']/g, '').trim();
      if (seconds != null) {
        results.push({
          name: `Message at ${timeMsg[1].trim()}`,
          eventType: 'once', enabled: true, oneTime: true,
          conditions: [
            { type: 'TIME_MORE_THAN', params: { seconds } },
            ...(chainFlag ? [{ type: 'FLAG_IS_TRUE', params: { flag: chainFlag } }] : []),
          ],
          actions: [{ type: 'MESSAGE_TO_ALL', params: { text, duration: 10 } }],
        });
        continue;
      }
    }

    // ── After/at time → set flag ──
    const timeFlag = lower.match(
      /(?:after|at)\s+([\d.:]+\s*(?:seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)?)\s*,?\s*set\s+flag\s+(\S+)/i,
    );
    if (timeFlag) {
      const seconds = parseTime(timeFlag[1]);
      const flag = timeFlag[2].replace(/["']/g, '');
      if (seconds != null) {
        results.push({
          name: `Set flag ${flag} at ${timeFlag[1].trim()}`,
          eventType: 'once', enabled: true, oneTime: true,
          conditions: [
            { type: 'TIME_MORE_THAN', params: { seconds } },
            ...(chainFlag ? [{ type: 'FLAG_IS_TRUE', params: { flag: chainFlag } }] : []),
          ],
          actions: [{ type: 'SET_FLAG', params: { flag, value: true } }],
        });
        chainFlag = flag;
        continue;
      }
    }

    // ── When/if group dead/destroyed → action ──
    const groupDead = lower.match(
      /(?:when|if|once)\s+(?:group\s+)?["']?([^"']+?)["']?\s+(?:is\s+)?(?:dead|destroyed|killed|down)\s*,?\s*(.+)/i,
    );
    if (groupDead) {
      const groupName = quoted[0] || groupDead[1].trim();
      const actionPart = groupDead[2].trim();
      const trigger: ParsedTrigger = {
        name: `On ${groupName} dead`,
        eventType: 'once', enabled: true, oneTime: true,
        conditions: [
          { type: 'GROUP_DEAD', params: { group: groupName } },
          ...(chainFlag ? [{ type: 'FLAG_IS_TRUE', params: { flag: chainFlag } }] : []),
        ],
        actions: [],
      };
      // Parse action part
      parseActionInto(actionPart, trigger, quoted.slice(1));
      results.push(trigger);
      continue;
    }

    // ── When/if unit/player enters zone → action ──
    const unitZone = lower.match(
      /(?:when|if|once)\s+(?:(?:a|any|the)\s+)?(?:player|unit|coalition|blue|red)\s+(?:enters?|is\s+in|inside|in)\s+(?:zone\s+)?["']?([^"',]+?)["']?\s*,?\s*(.+)/i,
    );
    if (unitZone) {
      const zoneName = quoted[0] || unitZone[1].trim();
      const actionPart = unitZone[2].trim();
      const isCoalition = /\b(?:blue|red|player)\b/i.test(lower);
      const coalitionMatch = lower.match(/\b(blue|red)\b/i);
      const coalition = coalitionMatch ? coalitionMatch[1].toLowerCase() : 'blue';
      const trigger: ParsedTrigger = {
        name: `On enter ${zoneName}`,
        eventType: 'once', enabled: true, oneTime: true,
        conditions: [
          isCoalition
            ? { type: 'COALITION_IN_ZONE', params: { coalition, zone: zoneName } }
            : { type: 'UNIT_IN_ZONE', params: { unit: quoted[0] || 'player', zone: zoneName } },
          ...(chainFlag ? [{ type: 'FLAG_IS_TRUE', params: { flag: chainFlag } }] : []),
        ],
        actions: [],
      };
      parseActionInto(actionPart, trigger, quoted.slice(1));
      results.push(trigger);
      continue;
    }

    // ── When/if flag is true → action ──
    const flagTrue = lower.match(
      /(?:when|if|once)\s+flag\s+(\S+)\s+(?:is\s+)?(?:true|set|on)\s*,?\s*(.+)/i,
    );
    if (flagTrue) {
      const flag = flagTrue[1];
      const actionPart = flagTrue[2].trim();
      const trigger: ParsedTrigger = {
        name: `On flag ${flag}`,
        eventType: 'once', enabled: true, oneTime: true,
        conditions: [{ type: 'FLAG_IS_TRUE', params: { flag } }],
        actions: [],
      };
      parseActionInto(actionPart, trigger, quoted);
      results.push(trigger);
      continue;
    }

    // ── Simple: activate/spawn group (no condition — mission start) ──
    const simpleActivate = lower.match(
      /^(?:activate|spawn|enable|start)\s+(?:group\s+)?(.+)/i,
    );
    if (simpleActivate) {
      const groupName = quoted[0] || simpleActivate[1].replace(/["']/g, '').trim();
      results.push({
        name: `Activate ${groupName}`,
        eventType: 'onMissionStart', enabled: true, oneTime: true,
        conditions: chainFlag ? [{ type: 'FLAG_IS_TRUE', params: { flag: chainFlag } }] : [],
        actions: [{ type: 'GROUP_ACTIVATE', params: { group: groupName } }],
      });
      continue;
    }

    // ── Simple: deactivate group ──
    const simpleDeactivate = lower.match(
      /^(?:deactivate|disable|stop|remove)\s+(?:group\s+)?(.+)/i,
    );
    if (simpleDeactivate) {
      const groupName = quoted[0] || simpleDeactivate[1].replace(/["']/g, '').trim();
      results.push({
        name: `Deactivate ${groupName}`,
        eventType: 'onMissionStart', enabled: true, oneTime: true,
        conditions: chainFlag ? [{ type: 'FLAG_IS_TRUE', params: { flag: chainFlag } }] : [],
        actions: [{ type: 'GROUP_DEACTIVATE', params: { group: groupName } }],
      });
      continue;
    }

    // ── Simple: send message ──
    const simpleMsg = lower.match(
      /^(?:send|show|display)\s+(?:message\s+)?(.+)/i,
    );
    if (simpleMsg) {
      const text = quoted[0] || simpleMsg[1].replace(/["']/g, '').trim();
      results.push({
        name: `Message: ${text.slice(0, 30)}`,
        eventType: 'onMissionStart', enabled: true, oneTime: true,
        conditions: chainFlag ? [{ type: 'FLAG_IS_TRUE', params: { flag: chainFlag } }] : [],
        actions: [{ type: 'MESSAGE_TO_ALL', params: { text, duration: 10 } }],
      });
      continue;
    }

    // ── Simple: end mission ──
    if (/^end\s+(?:the\s+)?mission/i.test(lower)) {
      results.push({
        name: 'End Mission',
        eventType: 'once', enabled: true, oneTime: true,
        conditions: chainFlag ? [{ type: 'FLAG_IS_TRUE', params: { flag: chainFlag } }] : [],
        actions: [{ type: 'END_MISSION', params: {} }],
      });
      continue;
    }

    // ── Fallback: couldn't parse ──
    if (line.length > 2) {
      results.push({
        name: `[Unparsed] ${line.slice(0, 50)}`,
        eventType: 'once', enabled: true, oneTime: true,
        conditions: [], actions: [],
      });
    }
  }

  return results;
}

/** Parse an action description and push into a trigger */
export function parseActionInto(text: string, trigger: ParsedTrigger, quoted: string[]) {
  const lower = text.toLowerCase();

  // activate/spawn group
  const actGroup = lower.match(/(?:activate|spawn|enable|start)\s+(?:group\s+)?(.+)/i);
  if (actGroup) {
    trigger.actions.push({ type: 'GROUP_ACTIVATE', params: { group: quoted[0] || actGroup[1].replace(/["']/g, '').trim() } });
    return;
  }

  // deactivate group
  const deactGroup = lower.match(/(?:deactivate|disable|stop|remove)\s+(?:group\s+)?(.+)/i);
  if (deactGroup) {
    trigger.actions.push({ type: 'GROUP_DEACTIVATE', params: { group: quoted[0] || deactGroup[1].replace(/["']/g, '').trim() } });
    return;
  }

  // send message
  const msg = lower.match(/(?:send|show|display)\s+(?:message\s+)?(.+)/i);
  if (msg) {
    trigger.actions.push({ type: 'MESSAGE_TO_ALL', params: { text: quoted[0] || msg[1].replace(/["']/g, '').trim(), duration: 10 } });
    return;
  }

  // set flag
  const setF = lower.match(/set\s+flag\s+(\S+)/i);
  if (setF) {
    trigger.actions.push({ type: 'SET_FLAG', params: { flag: setF[1], value: true } });
    return;
  }

  // end mission
  if (/end\s+(?:the\s+)?mission/i.test(lower)) {
    trigger.actions.push({ type: 'END_MISSION', params: {} });
    return;
  }

  // explosion
  if (/explod|explosion|blow/i.test(lower)) {
    trigger.actions.push({ type: 'EXPLOSION', params: {} });
    return;
  }

  // AI on/off
  const aiOn = lower.match(/(?:ai|a\.i\.?)\s+on\s+(?:for\s+)?(.+)/i);
  if (aiOn) {
    trigger.actions.push({ type: 'AI_ON', params: { group: quoted[0] || aiOn[1].replace(/["']/g, '').trim() } });
    return;
  }
  const aiOff = lower.match(/(?:ai|a\.i\.?)\s+off\s+(?:for\s+)?(.+)/i);
  if (aiOff) {
    trigger.actions.push({ type: 'AI_OFF', params: { group: quoted[0] || aiOff[1].replace(/["']/g, '').trim() } });
    return;
  }

  // Fallback — couldn't determine action, leave empty
}

/** Build a full implementation plan from parsed triggers — identifies all mission objects needed */
export function buildPlan(
  triggers: ParsedTrigger[],
  existingGroups: Set<string>,
  existingZones: Set<string>,
): ScenarioPlan {
  const steps: PlanStep[] = [];
  const neededGroups = new Set<string>();
  const neededZones = new Set<string>();

  // First pass: collect all referenced groups and zones
  for (const t of triggers) {
    for (const c of t.conditions) {
      if (c.params.group && typeof c.params.group === 'string') neededGroups.add(c.params.group);
      if (c.params.zone && typeof c.params.zone === 'string') neededZones.add(c.params.zone);
    }
    for (const a of t.actions) {
      if (a.params.group && typeof a.params.group === 'string') neededGroups.add(a.params.group);
    }
  }

  // Step: Create trigger zones that don't exist
  for (const zone of neededZones) {
    const exists = existingZones.has(zone);
    steps.push({
      type: 'create_zone',
      label: `Create trigger zone "${zone}"`,
      details: {
        'Name': zone,
        'Radius': '5000m (default)',
        'Status': exists ? 'Already exists in mission' : 'Needs to be created',
      },
      warnings: exists ? [] : [`Zone "${zone}" does not exist — will need to be created and positioned on the map`],
    });
  }

  // Step: Create groups that are activated by triggers and don't exist
  // Also detect groups that are referenced in GROUP_DEAD conditions (they should already exist and be active)
  const activatedGroups = new Set<string>();
  const watchedGroups = new Set<string>();
  for (const t of triggers) {
    for (const a of t.actions) {
      if (a.type === 'GROUP_ACTIVATE' && a.params.group) activatedGroups.add(a.params.group as string);
      if (a.type === 'GROUP_DEACTIVATE' && a.params.group) activatedGroups.add(a.params.group as string);
    }
    for (const c of t.conditions) {
      if ((c.type === 'GROUP_DEAD' || c.type === 'GROUP_ALIVE') && c.params.group) watchedGroups.add(c.params.group as string);
    }
  }

  for (const group of neededGroups) {
    const exists = existingGroups.has(group);
    const isActivated = activatedGroups.has(group);
    const isWatched = watchedGroups.has(group);

    if (!exists) {
      // Needs to be created
      steps.push({
        type: 'create_group',
        label: `Create group "${group}"`,
        details: {
          'Group Name': group,
          'Status': 'Needs to be created',
          'Coalition': isWatched ? 'Determine from scenario' : 'Determine from scenario',
        },
        warnings: [`Group "${group}" does not exist in the mission and will need to be created`],
      });

      if (isActivated) {
        steps.push({
          type: 'set_late_activation',
          label: `Set "${group}" to late activation`,
          details: {
            'Group': group,
            'Reason': 'Group is spawned by a trigger — must start deactivated',
          },
          warnings: [],
        });
      }

      steps.push({
        type: 'assign_waypoints',
        label: `Assign waypoints for "${group}"`,
        details: {
          'Group': group,
          'Route': 'Waypoints need to be defined',
        },
        warnings: [`Route for "${group}" needs to be planned — place waypoints on the map`],
      });
    } else {
      // Exists — check if it needs late activation
      if (isActivated) {
        steps.push({
          type: 'set_late_activation',
          label: `Verify "${group}" has late activation set`,
          details: {
            'Group': group,
            'Status': 'Exists in mission',
            'Reason': 'Group is activated by a trigger — must be late-activated',
          },
          warnings: [`Verify "${group}" has late activation enabled in the ME, or it will already be spawned`],
        });
      }
    }
  }

  // Step: Create each trigger
  for (let i = 0; i < triggers.length; i++) {
    const t = triggers[i];
    const isUnparsed = t.name.startsWith('[Unparsed]');
    const warnings: string[] = [];

    if (isUnparsed) {
      warnings.push('Could not parse this line — try rephrasing');
    }
    if (t.conditions.length === 0 && t.actions.length > 0 && t.eventType === 'once') {
      warnings.push('No conditions — will fire immediately');
    }
    if (t.actions.length === 0 && !isUnparsed) {
      warnings.push('No actions — trigger won\'t do anything');
    }

    // Check flag references
    for (const c of t.conditions) {
      if ((c.type === 'FLAG_IS_TRUE' || c.type === 'FLAG_IS_FALSE') && c.params.flag) {
        const flagId = String(c.params.flag);
        const isSet = triggers.some((other) =>
          other !== t && other.actions.some((a) =>
            (a.type === 'SET_FLAG' || a.type === 'CLEAR_FLAG') && String(a.params.flag) === flagId,
          ),
        );
        if (!isSet) warnings.push(`Flag ${flagId} is checked but never set by another trigger in this plan`);
      }
    }

    steps.push({
      type: 'create_trigger',
      label: `Create trigger: ${t.name}`,
      details: {
        'Name': t.name,
        'Type': t.eventType,
        'Conditions': t.conditions.length > 0 ? t.conditions.map((c) => conditionSummary(c)).join(', ') : 'None (immediate)',
        'Actions': t.actions.length > 0 ? t.actions.map((a) => actionSummary(a)).join(', ') : 'None',
      },
      trigger: t,
      warnings,
    });
  }

  const comp = getComplexity({ steps });

  return {
    steps,
    triggers,
    complexity: comp.level,
    complexityLabel: comp.label,
    complexityColor: comp.color,
  };
}


export const BUILDER_EXAMPLES = [
  'After 5 min, activate group "SA-6 Battery"',
  'When player enters zone "AO North", send message "Entering hostile airspace"',
  'When group "Target Convoy" is destroyed, activate "Backup SAM"',
  'After 10 min, activate "CAP Flight"; when "CAP Flight" is dead, end mission',
  'After 2 min, send message "Intel: enemy convoy spotted moving north"',
  'When blue enters zone "Objective", set flag 1; when flag 1 is true, activate "QRF"',
];

/** Generate warnings for a parsed trigger against mission data */
/** Format seconds into human-readable */
export function formatSeconds(s: number): string {
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

/** Get all param key/value pairs for display */
export function getParamEntries(params: Record<string, unknown>): [string, string][] {
  return Object.entries(params)
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => {
      if (k === 'seconds' && typeof v === 'number') return [k, formatSeconds(v)];
      if (typeof v === 'boolean') return [k, v ? 'true' : 'false'];
      return [k, String(v)];
    });
}
