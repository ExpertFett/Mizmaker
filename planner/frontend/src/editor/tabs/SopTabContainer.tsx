/**
 * SOP container — wraps the SOP editor (SopTab) + the SOP discrepancy
 * report (SopCheckTab) in a sub-tab toggle so they live under a single
 * sidebar entry.
 *
 * v1.19.57 — Fett moved SOP Check out of the top-level sidebar (where
 * it was a sibling of SOP) and made it a sub-tab here. The reasoning:
 * checking-against-SOP is a SOP-tab activity, not its own concern. One
 * less tab in the sidebar; clearer mental model.
 *
 * Sub-tabs:
 *   • Edit   — manage saved SOPs (library + import + sample SOPs)
 *   • Check  — read-only discrepancy report + Apply-from-SOP button
 */

import { useState } from 'react';
import { SopTab } from './SopTab';
import { SopCheckTab } from './SopCheckTab';
import { CommPlanTab } from './CommPlanTab';
import { SubTabBar } from '../components/SubTabBar';

const SUB_TABS = [
  { id: 'edit',  label: 'SOPs' },
  // v1.19.77 — wing comm plan: net catalog + per-airframe preset
  // button maps. The "one more SOP page" for radio architecture.
  { id: 'comms', label: 'Comm Plan' },
  { id: 'check', label: 'Check' },
] as const;

type SubTab = (typeof SUB_TABS)[number]['id'];

export function SopTabContainer() {
  const [sub, setSub] = useState<SubTab>('edit');
  return (
    <div>
      <SubTabBar tabs={SUB_TABS} active={sub} onChange={setSub} />

      {/* visitedTabs-style render so sub-tab edits survive switching.
          Both are mounted; just toggle visibility. SopTab in particular
          carries form state we don't want to lose on switch. */}
      <div style={{ display: sub === 'edit'  ? 'block' : 'none' }}><SopTab /></div>
      <div style={{ display: sub === 'comms' ? 'block' : 'none' }}><CommPlanTab /></div>
      <div style={{ display: sub === 'check' ? 'block' : 'none' }}><SopCheckTab /></div>
    </div>
  );
}
