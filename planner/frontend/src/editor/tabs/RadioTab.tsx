/**
 * Radio tab — Comms + TACAN sub-tabs. ATIS used to live here too but
 * moved to Scripts in v1.19.58 (per tester ask). The duplicate ATIS
 * mount stayed behind by accident until v1.19.67 — removed because
 * having ATIS in both Radio and Scripts gave each instance its own
 * independent state, and a user editing in one wouldn't see the other.
 */

import { useState } from 'react';
import { CommCardTab } from './CommCardTab';
import { TacanTab } from './TacanTab';
import { DatalinkTab } from './DatalinkTab';
import { TabHelp } from '../components/TabHelp';
import { SubTabBar } from '../components/SubTabBar';

// v1.19.74 PREVIEW — Datalink folded in as the third sub-tab. The
// outer tab is renamed "Comms" in the sidebar; this file still exports
// RadioTab so callers don't have to change.
const SUB_TABS = [
  { id: 'comms', label: 'Comms' },
  { id: 'tacan', label: 'TACAN' },
  { id: 'datalink', label: 'Datalink' },
] as const;

type SubTab = (typeof SUB_TABS)[number]['id'];

export function RadioTab() {
  const [sub, setSub] = useState<SubTab>('comms');

  return (
    <div>
      <TabHelp tabKey="comms">
        Build the flight's <b>radio plan</b>: comm presets per radio, <b>TACAN</b> channels, and <b>datalink</b> (Link-16) nets. Apply your active SOP to fill both radios automatically — it then flows into the DTC, the comms kneeboard card, and the brief. The three sub-tabs are all channel/net assignments.
      </TabHelp>
      <SubTabBar tabs={SUB_TABS} active={sub} onChange={setSub} />
      <div style={{ display: sub === 'comms'    ? 'block' : 'none' }}><CommCardTab /></div>
      <div style={{ display: sub === 'tacan'    ? 'block' : 'none' }}><TacanTab /></div>
      <div style={{ display: sub === 'datalink' ? 'block' : 'none' }}><DatalinkTab /></div>
    </div>
  );
}
