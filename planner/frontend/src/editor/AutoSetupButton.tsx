/**
 * Auto-Setup sidebar button — runs the orchestrator, dispatches every
 * edit it produces, and shows the result modal.
 *
 * Disabled state: no SOP active, or no mission loaded. Tooltip
 * explains either case so the button doesn't just look broken.
 */

import { useState, useCallback, useMemo } from 'react';
import { useMissionStore } from '../store/missionStore';
import { useEditStore } from '../store/editStore';
import { useSopStore } from '../sop/sopStore';
import { runAutoSetup, type AutoSetupReport } from '../sop/autoSetup';
import { AutoSetupModal } from './AutoSetupModal';
import { Icon } from '../ui/Icon';

interface Props {
  /** Tab id to switch to when the user clicks "Open SOP Check" in the modal. */
  onNavigate: (tabId: string) => void;
  collapsed: boolean;
}

export function AutoSetupButton({ onNavigate, collapsed }: Props) {
  const groups = useMissionStore((s) => s.groups);
  const clientUnits = useMissionStore((s) => s.clientUnits);
  const laserCapableUnits = useMissionStore((s) => s.laserCapableUnits);
  const sops = useSopStore((s) => s.sops);
  const activeSopId = useSopStore((s) => s.activeId);
  const activeSop = useMemo(
    () => (activeSopId ? sops.find((s) => s.id === activeSopId) ?? null : null),
    [activeSopId, sops],
  );
  const addEdit = useEditStore((s) => s.addEdit);

  const [report, setReport] = useState<AutoSetupReport | null>(null);

  const disabled = !activeSop || groups.length === 0;
  const tooltip = !activeSop
    ? 'Activate a SOP first (SOP tab)'
    : groups.length === 0
    ? 'Load a mission first'
    : `Run Auto-Setup using "${activeSop.name}"`;

  const handleClick = useCallback(() => {
    if (!activeSop || groups.length === 0) return;
    const r = runAutoSetup(groups, clientUnits, activeSop, laserCapableUnits);
    // Push every produced edit into the queue. The user can review in
    // Edits tab and remove individual entries before download.
    for (const action of r.actions) {
      for (const e of action.edits) addEdit(e);
    }
    setReport(r);
  }, [activeSop, groups, clientUnits, laserCapableUnits, addEdit]);

  return (
    <>
      <button
        onClick={handleClick}
        disabled={disabled}
        title={tooltip}
        className="btn"
        style={{
          gap: collapsed ? 0 : 7,
          width: collapsed ? 'calc(100% - 12px)' : 'calc(100% - 24px)',
          margin: collapsed ? '6px 6px' : '10px 12px 0',
          padding: collapsed ? '7px 0' : '7px 12px',
          ...(disabled ? {} : { color: '#7ee08a', borderColor: 'rgba(63, 185, 80, 0.4)', background: 'rgba(63, 185, 80, 0.08)' }),
        }}
      >
        <span aria-hidden="true" style={{ fontSize: 13 }}><Icon name="bolt" /></span>
        {!collapsed && <span>Auto-setup</span>}
      </button>

      {report && (
        <AutoSetupModal
          report={report}
          onClose={() => setReport(null)}
          onOpenSopCheck={() => {
            setReport(null);
            onNavigate('sopCheck');
          }}
        />
      )}
    </>
  );
}
