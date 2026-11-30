import { useState, type ReactNode } from 'react';
import { Icon } from '../../ui/Icon';

/**
 * TabHelp — a compact, dismissible "how this works" banner for the top of a
 * tab. Keeps first-timers oriented without nagging power users: once dismissed
 * for a given `tabKey` it collapses to a small "ⓘ How this works" link that
 * re-expands on click. The dismissed state persists per tab in localStorage.
 * (v1.19.110 — one helper, reused across every tab so the intro copy is
 * consistent and easy to add.)
 */
export function TabHelp({ tabKey, children }: { tabKey: string; children: ReactNode }) {
  const lsKey = `dcsopt.tabHelp.dismissed.${tabKey}`;
  const [open, setOpen] = useState<boolean>(() => {
    try { return localStorage.getItem(lsKey) !== '1'; } catch { return true; }
  });

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 5,
          background: 'transparent', border: 'none', cursor: 'pointer',
          color: 'var(--text-3)', fontSize: 12, fontFamily: 'inherit',
          padding: '2px 0', marginBottom: 12,
        }}
      >
        <Icon name="info" /> How this works
      </button>
    );
  }

  const dismiss = () => {
    try { localStorage.setItem(lsKey, '1'); } catch { /* ignore */ }
    setOpen(false);
  };

  return (
    <div style={{
      display: 'flex', gap: 10, alignItems: 'flex-start',
      padding: '10px 14px', marginBottom: 16,
      background: 'var(--surface)',
      border: '1px solid var(--border)',
      borderRadius: 8,
    }}>
      <span style={{ color: 'var(--accent)', fontWeight: 600, fontSize: 12.5, flexShrink: 0, whiteSpace: 'nowrap', lineHeight: 1.55 }}>
        <Icon name="info" /> How this works
      </span>
      <div style={{ flex: 1, fontSize: 12.5, color: 'var(--text-2)', lineHeight: 1.55 }}>
        {children}
      </div>
      <button
        onClick={dismiss}
        title="Hide this (reopen it any time with the link)"
        aria-label="Hide this help"
        className="icon-btn"
        style={{ width: 22, height: 22 }}
      >
        <Icon name="x" size={13} />
      </button>
    </div>
  );
}
