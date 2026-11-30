/**
 * Targets tab (v1.19.74 PREVIEW) — container for DMPI + JTAC sub-tabs.
 *
 * Fable IA review recommendation: DMPI and JTAC are both target-tool
 * surfaces. The existing MissionEditor.tsx code comment for JTAC's
 * placement says "lives next to DMPI because both are target tools."
 * This finishes the thought — they merge into one outer tab named
 * Targets, with DMPI / JTAC as sub-tabs.
 *
 * As a side benefit, the duplicate laser-code surface goes away:
 * Loadout's laser pane and JTAC's laser pane were two writers of
 * the same data; JTAC (inside Targets) wins, Loadout becomes the
 * read-only view.
 */

import { useState } from 'react';
import { DmpiTab } from './DmpiTab';
import { JtacSetupPanel } from './JtacSetupPanel';
import { SubTabBar } from '../components/SubTabBar';

const SUB_TABS = [
  { id: 'dmpi', label: 'DMPI' },
  { id: 'jtac', label: 'JTAC' },
] as const;

type SubTab = (typeof SUB_TABS)[number]['id'];

export function TargetsTab() {
  const [sub, setSub] = useState<SubTab>('dmpi');
  return (
    <div>
      <SubTabBar tabs={SUB_TABS} active={sub} onChange={setSub} />
      <div style={{ display: sub === 'dmpi' ? 'block' : 'none' }}><DmpiTab /></div>
      <div style={{ display: sub === 'jtac' ? 'block' : 'none' }}><JtacSetupPanel /></div>
    </div>
  );
}
