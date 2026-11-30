/**
 * Scripts — top-level tab combining AEGIS / TIC / JTAC auto-setup.
 *
 * These three "auto-setup" features were previously buried 3 layers
 * deep (Tools → Rename → AEGIS / TIC / JTAC collapsibles). They share
 * a common pattern (rename groups + dispatch edits to set up a Lua
 * scripting framework's expected naming/state) so a unified top-level
 * tab makes more sense than per-feature collapsibles in the renamer.
 */

import { useState } from 'react';
import { TicSetupPanel } from './TicSetupPanel';
import { AegisSetupPanel } from './AegisSetupPanel';
import { CarrierSetupPanel } from './CarrierSetupPanel';
import { AtisConfigTab } from './AtisConfigTab';
import { CivTrafficSetupPanel } from './CivTrafficSetupPanel';
import { ShipTrafficSetupPanel } from './ShipTrafficSetupPanel';
import { TabHelp } from '../components/TabHelp';
import { SubTabBar } from '../components/SubTabBar';

// v1.19.58 — JTAC moved OUT of Scripts (it isn't a scripting framework,
// it's a mission-config / target-designation concern). It's now a
// top-level tab in PLANNING next to DMPI. In its place: ATIS, which
// IS a scripting framework (SRS-ATIS via STTS.lua + the per-airbase
// trigger snippet generator).
const SUB_TABS = [
  { id: 'carriers', label: 'Carriers' },
  { id: 'aegis',    label: 'AEGIS IADS' },
  { id: 'tic',      label: 'TIC' },
  { id: 'atis',     label: 'ATIS' },
  { id: 'civtraffic', label: 'Civ Traffic' },
  { id: 'shiptraffic', label: 'Ship Traffic' },
] as const;

type SubTab = (typeof SUB_TABS)[number]['id'];

export function ScriptsTab() {
  const [sub, setSub] = useState<SubTab>('carriers');

  return (
    <div>
      <div style={{
        marginBottom: 12,
      }}>
        <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>
          Mission Scripts — Auto-Setup
        </h2>
        <p style={{ margin: '4px 0 0', fontSize: 13 }}>
          One-click renamers + edit dispatchers that prepare a mission for
          AEGIS IADS, TIC ground combat, or JTAC laser-designator scripts.
          Each script's framework lua is auto-bundled on download.
        </p>
      </div>

      <TabHelp tabKey="scripts">
        Each tab below prepares your mission for a popular DCS scripting framework and <b>bundles its .lua automatically on download</b> — no manual file wrangling. Pick a framework, fill in its options (units, zones, freqs), and the planner appends the right trigger rules + naming. <b>Carriers</b> = deck/recovery setup, <b>AEGIS</b> = layered IADS, <b>TIC</b> = troops-in-contact ground combat, <b>ATIS</b> = SRS automated airfield weather broadcasts, <b>Civ Traffic</b> = curated civilian air-traffic corridors, <b>Ship Traffic</b> = curated shipping lanes (stock ships, no mods).
      </TabHelp>

      <SubTabBar tabs={SUB_TABS} active={sub} onChange={setSub} />

      {/* v1.19.67 — display:none so sub-tab state survives switching.
          Particularly important here because CarrierSetupPanel's detect
          configs and AegisSetupPanel's IADS draft state cost a couple
          extra clicks to rebuild. */}
      <div style={{ display: sub === 'carriers' ? 'block' : 'none' }}><CarrierSetupPanel /></div>
      <div style={{ display: sub === 'aegis'    ? 'block' : 'none' }}><AegisSetupPanel /></div>
      <div style={{ display: sub === 'tic'      ? 'block' : 'none' }}><TicSetupPanel /></div>
      <div style={{ display: sub === 'atis'     ? 'block' : 'none' }}><AtisConfigTab /></div>
      <div style={{ display: sub === 'civtraffic' ? 'block' : 'none' }}><CivTrafficSetupPanel /></div>
      <div style={{ display: sub === 'shiptraffic' ? 'block' : 'none' }}><ShipTrafficSetupPanel /></div>
    </div>
  );
}
