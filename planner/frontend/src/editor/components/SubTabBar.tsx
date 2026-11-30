/**
 * SubTabBar — the row of sub-tabs at the top of a multi-part tab
 * (Loadout → Loadouts / Laser codes, Comms → Comms / TACAN / Datalink…).
 *
 * One shared look (underline tabs, single accent) instead of a copy per
 * tab. Styling lives in theme/global.css (.subtabs / .subtab).
 */
export function SubTabBar<T extends string>({ tabs, active, onChange }: {
  tabs: readonly { id: T; label: string }[];
  active: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="subtabs" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={active === t.id}
          className="subtab"
          onClick={() => onChange(t.id)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
