/**
 * Tanker speeds: the SOP's speed-by-altitude table (v1.19.177).
 *
 * A section of the SOP tab. The table is usually a sheet the group already
 * keeps, so the quick way in is to copy the cells and paste them here; every
 * figure can then be corrected in place. SOP Check holds the mission's
 * tankers to it (sop/tankerSpeeds.ts).
 */

import { useState } from 'react';
import type { SOP, SopTankerSpeedColumn, SopTankerSpeeds, TankerSpeedMethod } from '../../sop/types';
import { makeId } from '../../sop/types';
import { KNOWN_TANKER_TYPES, parseSpeedTable, speedTableText, tableAltitudes } from '../../sop/tankerSpeeds';
import { notifyError, notifyInfo } from '../../store/notifyStore';

const input: React.CSSProperties = {
  background: '#191e26', border: '1px solid #28303b', borderRadius: 4, color: '#c1c8d1',
  fontSize: 12, padding: '3px 6px', fontFamily: 'inherit', outline: 'none',
};
const th: React.CSSProperties = {
  textAlign: 'left', padding: '4px 8px', color: '#9ba5b2', fontSize: 11, fontWeight: 600,
  borderBottom: '1px solid #28303b', verticalAlign: 'bottom',
};
const td: React.CSSProperties = { padding: '3px 8px', color: '#c1c8d1', borderBottom: '1px solid #191e26' };
const ghost: React.CSSProperties = {
  background: 'transparent', border: '1px solid #28303b', borderRadius: 6, color: '#c1c8d1',
  cursor: 'pointer', fontSize: 12, padding: '5px 12px', fontFamily: 'inherit',
};
const x: React.CSSProperties = {
  background: 'transparent', border: 'none', color: '#9ba5b2', cursor: 'pointer', fontSize: 14, padding: '0 4px', lineHeight: 1,
};
const mono = "'B612 Mono', monospace";

export function TankerSpeedsEditor({ sop, onUpdate }: { sop: SOP; onUpdate: (patch: Partial<SOP>) => void }) {
  const table = sop.tankerSpeeds;
  const columns = table?.columns ?? [];
  const exempt = table?.exemptTypes ?? [];
  const altitudes = tableAltitudes(table);

  const [paste, setPaste] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const [newAlt, setNewAlt] = useState('');

  const save = (next: SopTankerSpeeds) => onUpdate({ tankerSpeeds: next });
  const setColumns = (next: SopTankerSpeedColumn[]) => save({ ...table, columns: next });
  const patchColumn = (id: string, patch: Partial<SopTankerSpeedColumn>) =>
    setColumns(columns.map((c) => (c.id === id ? { ...c, ...patch } : c)));

  const readPaste = () => {
    const got = parseSpeedTable(paste);
    setProblems(got.problems);
    if (got.columns.length === 0) return;
    if (columns.length > 0 && !confirm('Replace the speed table in this SOP with the pasted one?')) return;
    save({ ...table, columns: got.columns });
    setPaste('');
    notifyInfo(`Tanker speeds: ${got.columns.length} column${got.columns.length === 1 ? '' : 's'}, ${got.altitudes} altitude${got.altitudes === 1 ? '' : 's'} read.`);
  };

  const setSpeed = (col: SopTankerSpeedColumn, alt: number, text: string) => {
    const speeds = { ...col.speeds };
    const kt = Number(text);
    if (text.trim() === '' || !Number.isFinite(kt) || kt <= 0) delete speeds[alt];
    else speeds[alt] = kt;
    patchColumn(col.id, { speeds });
  };

  const removeAltitude = (alt: number) =>
    setColumns(columns.map((c) => {
      const speeds = { ...c.speeds };
      delete speeds[alt];
      return { ...c, speeds };
    }));

  // A row exists while some column has a speed for it, so a new altitude
  // needs a figure: it is typed into the first column's cell straight away.
  const addAltitude = () => {
    const alt = Number(newAlt.replace(/[\s,]/g, ''));
    if (!Number.isFinite(alt) || alt <= 0 || columns.length === 0) return;
    if (altitudes.includes(alt)) { setNewAlt(''); return; }
    const first = columns[0];
    const below = altitudes.filter((a) => a < alt && first.speeds[a]).pop();
    const above = altitudes.find((a) => a > alt && first.speeds[a]);
    const seed = first.speeds[below ?? above ?? -1];
    if (!seed) { notifyError('Fill in the first column before adding altitudes.'); return; }
    patchColumn(first.id, { speeds: { ...first.speeds, [alt]: seed } });
    setNewAlt('');
    notifyInfo(`${alt.toLocaleString('en-US')} ft added with the neighbouring row's speed: correct it.`);
  };

  const addColumn = () => setColumns([...columns, { id: makeId(), name: `Speed ${columns.length + 1}`, method: 'basket', speeds: {} }]);

  const toggleExempt = (type: string) => {
    const has = exempt.some((t) => t.toLowerCase() === type.toLowerCase());
    save({ columns, exemptTypes: has ? exempt.filter((t) => t.toLowerCase() !== type.toLowerCase()) : [...exempt, type] });
  };

  const copy = async () => {
    if (!table) return;
    try {
      await navigator.clipboard.writeText(speedTableText(table));
      notifyInfo('Table copied: paste it into a sheet.');
    } catch {
      notifyError('Could not copy: the browser refused access to the clipboard.');
    }
  };

  const types = [
    ...KNOWN_TANKER_TYPES,
    ...exempt.filter((t) => !KNOWN_TANKER_TYPES.some((k) => k.type.toLowerCase() === t.toLowerCase())).map((t) => ({ type: t, label: t })),
  ];

  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{
        fontSize: 11, fontWeight: 700, color: '#d29922', letterSpacing: 0.5, textTransform: 'uppercase',
        marginBottom: 6, borderBottom: '1px solid #28303b', paddingBottom: 4,
      }}>
        Tanker speeds ({altitudes.length} altitude{altitudes.length === 1 ? '' : 's'}) — checked on SOP Check
      </div>
      <div style={{ fontSize: 11.5, color: '#9ba5b2', margin: '0 0 8px', lineHeight: 1.45 }}>
        The speed to give a tanker at each altitude, in knots as the Mission Editor shows them. SOP Check compares
        each tanker's orbit with it: a boom tanker with the boom columns (any one), a basket tanker with the basket columns.
      </div>

      <textarea
        value={paste}
        onChange={(e) => { setPaste(e.target.value); setProblems([]); }}
        placeholder={'Copy the table out of your sheet and paste it here:\nALT    Fast Boom    Basket    Slow Boom\n18000  418          366\n20000  432          378       268'}
        aria-label="Speed table to paste"
        rows={paste ? 6 : 3}
        style={{ ...input, width: '100%', boxSizing: 'border-box', fontFamily: mono, fontSize: 11.5, resize: 'vertical' }}
      />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '6px 0 8px', flexWrap: 'wrap' }}>
        <button style={{ ...ghost, opacity: paste.trim() ? 1 : 0.5 }} disabled={!paste.trim()} onClick={readPaste}>
          {columns.length > 0 ? 'Replace the table with this' : 'Read the table'}
        </button>
        {columns.length > 0 && <button style={ghost} onClick={() => { void copy(); }}>Copy table</button>}
        {columns.length > 0 && (
          <button style={ghost} onClick={() => { if (confirm('Remove the tanker speed table from this SOP?')) onUpdate({ tankerSpeeds: undefined }); }}>
            Remove table
          </button>
        )}
      </div>
      {problems.length > 0 && (
        <ul style={{ margin: '0 0 8px', paddingLeft: 18, fontSize: 11.5, color: '#e3b341' }}>
          {problems.slice(0, 8).map((p, i) => <li key={i}>{p}</li>)}
          {problems.length > 8 && <li>and {problems.length - 8} more</li>}
        </ul>
      )}

      {columns.length > 0 && (
        <>
          <div style={{ maxHeight: 420, overflow: 'auto', border: '1px solid #191e26', borderRadius: 4 }}>
            <table style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%' }}>
              <thead>
                <tr>
                  <th style={{ ...th, width: 110 }}>Altitude (ft)</th>
                  {columns.map((c) => (
                    <th key={c.id} style={th}>
                      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                        <input value={c.name} aria-label="Column name" onChange={(e) => patchColumn(c.id, { name: e.target.value })}
                          style={{ ...input, width: 96, color: '#e4e8ed', fontWeight: 600 }} />
                        <button style={x} title={`Remove the ${c.name} column`} aria-label={`Remove the ${c.name} column`}
                          onClick={() => { if (confirm(`Remove the "${c.name}" column?`)) setColumns(columns.filter((k) => k.id !== c.id)); }}>×</button>
                      </div>
                      <select value={c.method} aria-label={`${c.name}: which tankers`}
                        onChange={(e) => patchColumn(c.id, { method: e.target.value as TankerSpeedMethod })}
                        style={{ ...input, width: 96, marginTop: 3 }}>
                        <option value="boom">Boom</option>
                        <option value="basket">Basket</option>
                      </select>
                    </th>
                  ))}
                  <th style={{ ...th, width: 28 }}></th>
                </tr>
              </thead>
              <tbody>
                {altitudes.map((alt) => (
                  <tr key={alt}>
                    <td style={{ ...td, fontFamily: mono }}>{alt.toLocaleString('en-US')}</td>
                    {columns.map((c) => (
                      <td key={c.id} style={td}>
                        <input type="number" min={0} value={c.speeds[alt] ?? ''} aria-label={`${c.name} at ${alt} ft`}
                          onChange={(e) => setSpeed(c, alt, e.target.value)}
                          style={{ ...input, width: 64, fontFamily: mono }} />
                      </td>
                    ))}
                    <td style={td}>
                      <button style={x} title={`Remove ${alt.toLocaleString('en-US')} ft`} aria-label={`Remove ${alt} ft`} onClick={() => removeAltitude(alt)}>×</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
            <input value={newAlt} onChange={(e) => setNewAlt(e.target.value)} placeholder="Altitude, ft" aria-label="Altitude to add"
              onKeyDown={(e) => { if (e.key === 'Enter') addAltitude(); }} style={{ ...input, width: 96, fontFamily: mono }} />
            <button style={ghost} onClick={addAltitude}>Add altitude</button>
            <button style={ghost} onClick={addColumn}>Add column</button>
          </div>

          <div style={{ marginTop: 10, fontSize: 11.5, color: '#9ba5b2' }}>
            <div style={{ marginBottom: 4 }}>This table is not for (these tankers are not checked):</div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              {types.map((t) => (
                <label key={t.type} style={{ display: 'inline-flex', gap: 5, alignItems: 'center', cursor: 'pointer' }}>
                  <input type="checkbox" checked={exempt.some((e) => e.toLowerCase() === t.type.toLowerCase())} onChange={() => toggleExempt(t.type)} />
                  {t.label}
                </label>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
