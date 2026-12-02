import { useCallback, useRef, useState } from 'react';
import { uploadMission } from '../api/client';
import { ResumeBanner } from '../session/ResumeBanner';
import { setOriginalMiz } from '../store/originalMiz';
import { saveCurrentMission } from '../store/missionLibraryActions';
import { useMissionStore } from '../store/missionStore';
import { useGoalsStore } from '../store/goalsStore';
import { useDmpiStore } from '../store/dmpiStore';
import { useVisibilityStore } from '../store/visibilityStore';
import { setActiveTheater } from '../projection/dcsProjection';
import { VERSION } from '../version';
import { useAiStore } from '../ai/aiStore';
import { useAuthStore, discordDisplayName, discordAvatarUrl } from '../store/authStore';
import { AiSettingsPanel } from './AiSettingsPanel';
import { MissionLibraryPanel } from './MissionLibraryPanel';
import { DISCORD_INVITE } from './DiscordButton';
import { Icon, type IconName } from '../ui/Icon';

const FEATURES: { icon: IconName; title: string; desc: string }[] = [
  { icon: 'map', title: 'Interactive Map', desc: 'Route planning with waypoint editing, drag to move, right-click to add' },
  { icon: 'route', title: 'Flight Planning', desc: 'Per-waypoint speed (GS/CAS/TAS/Mach), altitude, ETE with wind correction' },
  { icon: 'signal', title: 'Datalink', desc: 'Link16 STN, voice callsigns, donors, team members' },
  { icon: 'target', title: 'Laser Codes', desc: 'Per flight with auto-increment for wingmen' },
  { icon: 'box', title: 'Loadouts', desc: 'Swap weapons per pylon, fuse/arming settings, copy loadouts' },
  { icon: 'palette', title: 'Liveries', desc: 'Bulk-apply across units' },
  { icon: 'settings', title: 'Batch Edit', desc: 'Skill levels and radio frequencies by country/type' },
  { icon: 'wind', title: 'Weather', desc: 'Full editor with presets, wind layers, clouds, fog' },
  { icon: 'search', title: 'Find & Replace', desc: 'Regex-capable name replacement' },
  { icon: 'save', title: 'DTC Generator', desc: 'F/A-18C Data Cartridge files' },
  { icon: 'rings', title: 'Threat Rings', desc: 'SAM/AAA visualization with friendly/enemy coloring' },
  { icon: 'edit', title: 'Mission Drawings', desc: 'Renders DCS drawing tool objects on the map' },
  { icon: 'mountain', title: 'Elevation', desc: 'SRTM terrain data with MGRS grid' },
];

const SUITE = [
  { name: 'Ops Bot', desc: 'Discord moderation, scheduling, social alerts, server stats.', href: 'https://dcsoptbot-production-0c4b.up.railway.app' },
  { name: 'Ready Room', desc: 'Squadron roster, qualifications, mission ops, attendance.', href: 'https://dcsoptreadyroom.up.railway.app' },
];

/**
 * Home / upload screen. Rendered full-page before a mission is loaded
 * (App.tsx) and embedded as the editor's Upload tab (`embedded`), where the
 * page chrome — top bar, hero, footer — is left out.
 */
export function UploadPanel({ onLoaded, embedded, onOpenGuide }: {
  onLoaded?: () => void;
  embedded?: boolean;
  onOpenGuide?: () => void;
} = {}) {
  const loadMission = useMissionStore((s) => s.loadMission);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const aiProvider = useAiStore((s) => s.provider);
  const aiAnthropicKey = useAiStore((s) => s.anthropicKey);
  const aiGeminiKey = useAiStore((s) => s.geminiKey);
  // React 19's useSyncExternalStore rejects selectors that return new
  // references each call — pick scalars only, derive at the JSX level.
  const lastTestOk = useAiStore((s) => s.lastTestOk[s.provider]);
  const lastTestedAt = useAiStore((s) => s.lastTestedAt[s.provider]);
  const aiKey = aiProvider === 'anthropic' ? aiAnthropicKey : aiGeminiKey;
  const aiConnected = !!aiKey && lastTestOk && lastTestedAt > 0;
  const [aiOpen, setAiOpen] = useState(false);
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);

  const handleFile = useCallback(
    async (file: File) => {
      setLoading(true);
      setError(null);
      try {
        const data = await uploadMission(file);
        // v1.19.73 — stash original blob so the mission library
        // auto-save (on .miz download) can persist it for re-open.
        setOriginalMiz(file, file.name);
        setActiveTheater(data.theater);
        loadMission(data);
        // Into the library immediately. Saving only on download meant a
        // mission uploaded and edited but never downloaded was invisible in
        // Recent Missions — the exact mid-edit work the panel protects.
        void saveCurrentMission(file, file.name)
          .catch((err) => console.warn('library save on upload failed:', err));
        // Seed the Mission Goals store from whatever the .miz had in
        // its `["goals"]` block. Closes the round-trip the writer
        // shipped in v0.9.13 — re-uploading a planner-generated mission
        // now shows the existing goals instead of a blank tab.
        useGoalsStore.getState().setAll(data.missionGoals || []);
        // Same pattern for DMPIs — read out of the planner-private
        // `["plannerDmpis"]` key (v0.9.15). DCS-ME-authored missions
        // have no key so this is a no-op for fresh uploads.
        useDmpiStore.getState().setAll(data.plannerDmpis || []);
        // Visibility filter (v0.9.26) — seed the per-group hidden set
        // from the mission's `["plannerHiddenGroups"]`. Same no-op
        // semantics for DCS-ME-authored / un-touched missions.
        useVisibilityStore.getState().setAll(data.plannerHiddenGroups || []);
        onLoaded?.();
      } catch (e: any) {
        setError(e.message || 'Upload failed');
      } finally {
        setLoading(false);
      }
    },
    [loadMission],
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const file = e.dataTransfer.files[0];
      if (file) handleFile(file);
    },
    [handleFile],
  );

  const onChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) handleFile(file);
    },
    [handleFile],
  );

  return (
    <div
      className={embedded ? 'home is-embedded' : 'home'}
      // Dropping anywhere on the page works, not just on the drop zone.
      onDrop={onDrop}
      onDragOver={(e) => e.preventDefault()}
    >
      {!embedded && (
        <header className="home-bar">
          <div className="home-wordmark">DCS<span>:OPT</span></div>
          <span className="badge mono">{VERSION}</span>
          <div style={{ flex: 1 }} />
          {onOpenGuide && (
            <button className="btn btn-ghost" onClick={onOpenGuide} title="Open the DCS:OPT guide">
              <Icon name="help" /> Guide
            </button>
          )}
          <a className="btn btn-ghost" href={DISCORD_INVITE} target="_blank" rel="noopener noreferrer"
             title="Join the DCS:OPT Discord — feedback & support">
            Discord
          </a>
          <span className="home-bar-sep" />
          {/* Shows the logged-in Discord identity + Log out, or a Log in link for guests. */}
          {user ? (
            <span className="home-user">
              {discordAvatarUrl(user) && <img src={discordAvatarUrl(user)!} alt="" />}
              <span>{discordDisplayName(user)}</span>
              <button className="btn" onClick={() => logout()}>Log out</button>
            </span>
          ) : (
            <a className="btn" href="/api/auth/discord/login">Log in with Discord</a>
          )}
        </header>
      )}

      <main className="home-main">
        {!embedded && (
          <div className="home-hero">
            <div>
              <h1>Plan your mission</h1>
              <p>
                Upload a DCS mission file to plan routes, loadouts and comms, build kneeboards
                and briefs, then download the edited .miz.
              </p>
            </div>
            <img src="/logo.png" alt="DCS:OPT — Digital Combat Simulator Operational Planning Team" />
          </div>
        )}

        {/* A refresh or crash used to strand the live server session with no
            way back in — offer it by name. (v1.19.129) */}
        <ResumeBanner />

        <AiSettingsPanel open={aiOpen} onClose={() => setAiOpen(false)} />

        <div className="home-grid">
          <div className="home-col">
            {/* Upload zone */}
            <div
              className={dragOver ? 'dropzone is-over' : 'dropzone'}
              role="button"
              tabIndex={0}
              onDrop={onDrop}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragEnter={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onClick={() => fileRef.current?.click()}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click(); } }}
            >
              <span className="dropzone-icon"><Icon name="upload" size={22} /></span>
              <h2>Drop a .miz file here</h2>
              <p>or choose one from your computer to start planning</p>
              <span className="btn btn-primary">Browse files</span>
              <input
                ref={fileRef}
                type="file"
                accept=".miz"
                onChange={onChange}
                style={{ display: 'none' }}
              />
              {loading && <p className="dropzone-status"><span className="spinner" /> Parsing mission…</p>}
              {error && <p className="dropzone-error">{error}</p>}
            </div>

            {/* Secondary entry: jump straight into Live mode without a .miz —
                Olympus groups are server/group-based and don't actually need
                a mission. Adds ?live=1 to the URL; App.tsx routes to LiveTerminal. */}
            {!embedded && (
              <button
                className="link-card"
                onClick={() => { window.location.href = window.location.pathname + '?live=1'; }}
                title="Open the multiplayer Live terminal (Olympus groups) without uploading a mission"
              >
                <span className="link-card-icon"><Icon name="signal" size={16} /></span>
                <span>
                  <b>Go Live without a mission</b>
                  <small>Open the Live terminal for your group's server</small>
                </span>
                <Icon name="arrow-right" size={16} />
              </button>
            )}
            {/* ATC without a .miz: a controller only needs the server. Adds
                ?atc=1 to the URL; App.tsx routes to the ATC view. */}
            {!embedded && (
              <button
                className="link-card"
                onClick={() => { window.location.href = window.location.pathname + '?atc=1'; }}
                title="Switch your server's AI controllers on and off without uploading a mission"
              >
                <span className="link-card-icon"><Icon name="tower" size={16} /></span>
                <span>
                  <b>ATC without a mission</b>
                  <small>Switch your server's AI controllers on and off</small>
                </span>
                <Icon name="arrow-right" size={16} />
              </button>
            )}
            {/* Campaign: one change across several missions. Adds
                ?campaign=1 to the URL; App.tsx routes to the workspace. */}
            {!embedded && (
              <button
                className="link-card"
                onClick={() => { window.location.href = window.location.pathname + '?campaign=1'; }}
                title="Make the same change to several missions and download them as a set"
              >
                <span className="link-card-icon"><Icon name="layers" size={16} /></span>
                <span>
                  <b>Change several missions at once</b>
                  <small>Campaign: one change, every mission, new versions</small>
                </span>
                <Icon name="arrow-right" size={16} />
              </button>
            )}
          </div>

          {/* v1.19.73 — Recent missions list (IndexedDB). */}
          <div className="home-col">
            <MissionLibraryPanel showEmpty />
          </div>
        </div>

        {/* AI Connection card — explains what BYOK is, why you might
            want it, and what it costs. */}
        <section className="card" style={{ padding: '18px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
            <span className="card-title"><Icon name="sparkles" style={{ color: 'var(--accent)' }} /> AI-powered SOP extraction</span>
            <span className="badge">Optional</span>
            <span style={{ flex: 1 }} />
            {aiKey && aiConnected && (
              <span className="badge badge-ok">
                <Icon name="check" size={11} /> Connected — {aiProvider === 'gemini' ? 'Gemini' : 'Anthropic'}
              </span>
            )}
            {aiKey && !aiConnected && <span className="badge badge-warn">Key set — untested</span>}
          </div>
          <p style={{ color: 'var(--text-2)', fontSize: 13, lineHeight: 1.6, margin: '0 0 14px', maxWidth: 760 }}>
            Drop a kneeboard PNG / squadron SOP image into the SOP tab and the AI will
            read the page and fill in callsigns, frequencies, TACAN, and laser codes
            for you. <strong style={{ color: 'var(--text)' }}>Your typed values always win</strong> —
            extraction only fills empty fields.
          </p>
          <div className="ai-tiles" style={{ marginBottom: 16 }}>
            <div className="ai-tile">
              <b>Free option — Google Gemini</b>
              Free key in 30s at{' '}
              <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noopener noreferrer">
                aistudio.google.com
              </a>. 1500 extractions/day on the free tier. No credit card.
            </div>
            <div className="ai-tile">
              <b>Paid option — Anthropic (Claude)</b>
              Get a key at{' '}
              <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener noreferrer">
                console.anthropic.com
              </a>. Pay-per-use (~$0.02/extract). Separate from Claude.ai Pro.
            </div>
            <div className="ai-tile">
              <b>Privacy</b>
              Your key lives in <strong style={{ color: 'var(--text)' }}>this browser only</strong>.
              Calls go directly browser → provider. Railway never sees the key or your images.
            </div>
          </div>
          <button className={aiKey ? 'btn' : 'btn btn-primary'} onClick={() => setAiOpen(true)}>
            <Icon name="key" /> {aiKey ? 'Manage AI connection' : 'Connect AI'}
          </button>
        </section>

        {!embedded && (
          <>
            {/* Feature list */}
            <section style={{ marginTop: 12 }}>
              <div className="home-section-title">What you can do</div>
              <p style={{ color: 'var(--text-2)', fontSize: 13.5, lineHeight: 1.6, margin: '0 0 18px' }}>
                A mission planning tool for DCS World. Upload a .miz, edit your mission, download
                the modified file. Nothing is saved on the server.
              </p>
              <div className="feature-grid">
                {FEATURES.map((f) => (
                  <div className="feature" key={f.title}>
                    <Icon name={f.icon} size={16} />
                    <div>
                      <b>{f.title}</b>
                      <span>{f.desc}</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* DCS:OPT Suite — sibling product tiles */}
            <section style={{ marginTop: 12 }}>
              <div className="home-section-title">Part of the DCS:OPT suite</div>
              <div className="home-grid">
                {SUITE.map((p) => (
                  <a key={p.name} className="link-card" href={p.href} target="_blank" rel="noreferrer">
                    <span>
                      <b>DCS:OPT {p.name}</b>
                      <small>{p.desc}</small>
                    </span>
                    <Icon name="external" size={15} />
                  </a>
                ))}
              </div>
            </section>

            <footer className="home-foot">
              <span>VMFA-224(AW) Skunkworks</span>
              <span className="badge mono">{VERSION}</span>
            </footer>
          </>
        )}
      </main>
    </div>
  );
}
