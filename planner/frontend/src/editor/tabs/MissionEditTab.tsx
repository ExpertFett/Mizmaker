/**
 * Mission tab — briefing text, forced options, commanders.
 *
 * Triggers used to live here as a sub-tab; promoted to its own
 * top-level tab in the v0.7.x reorg because it sits AFTER Carriers
 * and Scripts in workflow (those panels auto-append trigger rules).
 */

import { useState } from 'react';
import { BriefingTab } from './BriefingTab';
import { BattlefieldCommandersTab } from './BattlefieldCommandersTab';
import { ForcedOptionsTab } from './ForcedOptionsTab';
import { SubTabBar } from '../components/SubTabBar';

// Sub-tab order follows mission-setup workflow. (v1.19.110 — Options and
// Drawings removed: the forced-options editor was dropped and its
// strip-required-modules toggle moved to the Download panel; Drawings is
// superseded by DTC map annotations. v1.19.177 — Options is back as a
// new panel that works on the table exactly as DCS stores it, with
// presets.)
const SUB_TABS = [
  { id: 'briefing', label: 'Briefing' },
  { id: 'options', label: 'Options' },
  { id: 'commanders', label: 'Commanders' },
] as const;

type SubTab = (typeof SUB_TABS)[number]['id'];

export function MissionEditTab() {
  const [sub, setSub] = useState<SubTab>('briefing');

  return (
    <div>
      <SubTabBar tabs={SUB_TABS} active={sub} onChange={setSub} />
      {/* v1.19.67 — display:none so sub-tab state survives switching. */}
      <div style={{ display: sub === 'briefing'   ? 'block' : 'none' }}><BriefingTab /></div>
      <div style={{ display: sub === 'options'    ? 'block' : 'none' }}><ForcedOptionsTab /></div>
      <div style={{ display: sub === 'commanders' ? 'block' : 'none' }}><BattlefieldCommandersTab /></div>
    </div>
  );
}
