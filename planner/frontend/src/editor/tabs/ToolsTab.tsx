/**
 * Tools tab — mission-authoring utilities: Rename, Batch edit, Livery.
 * (v1.19.110 — Livery merged in from its own top-level tab; all three are
 * batch/bulk authoring passes over the mission.)
 */

import { useState } from 'react';
import { RenamerTab } from './RenamerTab';
import { BatchEditTab } from './BatchEditTab';
import { LiveryTab } from './LiveryTab';
import { SubTabBar } from '../components/SubTabBar';

const SUB_TABS = [
  { id: 'rename', label: 'Rename' },
  { id: 'batch', label: 'Batch Edit' },
  { id: 'livery', label: 'Livery' },
] as const;

type SubTab = (typeof SUB_TABS)[number]['id'];

export function ToolsTab() {
  const [sub, setSub] = useState<SubTab>('rename');

  return (
    <div>
      <SubTabBar tabs={SUB_TABS} active={sub} onChange={setSub} />
      {/* v1.19.67 — display:none so sub-tab state survives switching. */}
      <div style={{ display: sub === 'rename' ? 'block' : 'none' }}><RenamerTab /></div>
      <div style={{ display: sub === 'batch'  ? 'block' : 'none' }}><BatchEditTab /></div>
      <div style={{ display: sub === 'livery' ? 'block' : 'none' }}><LiveryTab /></div>
    </div>
  );
}
