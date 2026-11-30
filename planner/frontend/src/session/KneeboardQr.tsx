/**
 * Phone kneeboard QR — the mission maker creates a read-only "viewer" link
 * for one flight and shows it as a QR code a pilot scans with a phone or
 * tablet. The link opens that flight's kneeboard cards (PhoneKneeboard),
 * which follow route changes live.
 */
import { useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import { useMissionStore } from '../store/missionStore';
import { Icon } from '../ui/Icon';

/** QR code as an SVG path, from qrcode-generator's module grid. */
function QrSvg({ text, size = 260 }: { text: string; size?: number }) {
  const { n, path } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const count = qr.getModuleCount();
    let d = '';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
      }
    }
    return { n: count + 8, path: d };    // 4-module quiet zone each side
  }, [text]);
  return (
    <svg viewBox={`0 0 ${n} ${n}`} width={size} height={size} role="img"
      aria-label="QR code for the phone kneeboard link" shapeRendering="crispEdges"
      style={{ background: '#ffffff', display: 'block' }}>
      <path d={path} fill="#000000" />
    </svg>
  );
}

export function KneeboardQrButton({ groupName }: { groupName: string }) {
  const { sessionId, hostToken } = useMissionStore();
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const open = async () => {
    if (!sessionId || !hostToken) return;
    setErr(null);
    try {
      const res = await fetch(`/api/sessions/${sessionId}/invite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hostToken}` },
        body: JSON.stringify({ groupName, role: 'viewer', participantName: `${groupName} kneeboard` }),
      });
      const data = await res.json();
      if (!res.ok || !data.joinUrl) throw new Error(data.error || `HTTP ${res.status}`);
      setUrl(`${window.location.origin}${data.joinUrl}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const local = /^(localhost|127\.|\[::1\])/.test(window.location.hostname);

  return (
    <>
      <button onClick={open} title="Read-only kneeboard for this flight on a phone or tablet" className="btn btn-block">
        <Icon name="phone" /> Phone kneeboard (QR)
      </button>
      {err && <div style={{ color: '#e06060', fontSize: 11 }}>{err}</div>}
      {url && (
        <div role="dialog" aria-modal="true" aria-label={`Phone kneeboard for ${groupName}`}
          onClick={() => setUrl(null)}
          style={{
            position: 'fixed', inset: 0, zIndex: 20000, background: 'rgba(0,0,0,0.65)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
          <div onClick={(e) => e.stopPropagation()} style={{
            background: '#1a1f28', border: '1px solid #4e5967', borderRadius: 8, padding: 20, width: 320,
            color: '#e4e8ed', fontSize: 13, boxShadow: '0 8px 30px rgba(0,0,0,0.6)',
          }}>
            <div style={{ display: 'flex', alignItems: 'baseline', marginBottom: 12 }}>
              <strong style={{ fontSize: 15, flex: 1 }}>{groupName} — phone kneeboard</strong>
              <button onClick={() => setUrl(null)} aria-label="Close" style={{ ...btn, width: 'auto', padding: '2px 8px' }}><Icon name="x" /></button>
            </div>
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
              <QrSvg text={url} />
            </div>
            <p style={{ color: '#9ba5b2', margin: '0 0 10px', lineHeight: 1.5 }}>
              Scan with a phone or tablet. Opens this flight&apos;s kneeboard cards, read-only,
              and follows route changes live. Anyone with the code can view this flight.
            </p>
            {local && (
              <p style={{ color: '#d29922', margin: '0 0 10px', lineHeight: 1.5 }}>
                This page is on localhost, so the code points at your PC — a phone can only open it
                on the deployed site.
              </p>
            )}
            <div style={{ display: 'flex', gap: 6 }}>
              <input readOnly value={url} onFocus={(e) => e.target.select()}
                style={{ flex: 1, background: '#191e26', border: '1px solid #28303b', borderRadius: 6, color: '#9ba5b2', fontSize: 11, padding: '4px 6px' }} />
              <button
                onClick={() => {
                  navigator.clipboard.writeText(url).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  }).catch(() => { /* clipboard blocked — the field is selectable */ });
                }}
                style={{ ...btn, width: 'auto', color: copied ? '#3fb950' : '#c1c8d1' }}>
                {copied ? '✓' : 'Copy'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const btn: React.CSSProperties = {
  background: '#1f2630', border: '1px solid #37414f', borderRadius: 6, color: '#e4e8ed',
  cursor: 'pointer', fontSize: 12, padding: '6px 10px', fontFamily: 'inherit', width: '100%',
};
