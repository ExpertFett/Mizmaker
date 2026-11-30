import { useState, useMemo, useCallback } from 'react';
import { useMissionStore } from '../../store/missionStore';
import { isPlayerGroup } from '../../utils/groups';
import type { ThreatRing, MissionGroup } from '../../types/mission';
import { lookupAirDefense } from '../../data/airDefense';
import { Icon } from '../../ui/Icon';

/* ------------------------------------------------------------------ */
/* SAM threat info — from the shared air-defense DB (data/airDefense)  */
/* ------------------------------------------------------------------ */

interface SamInfo {
  nato: string;
  system: string;
  guidance: string;
  rangeKm: number;
  altMaxFt: number;
  category: 'strategic' | 'medium' | 'short' | 'shorad' | 'manpad' | 'aaa' | 'ew';
}

function lookupSamInfo(unitType: string): SamInfo | null {
  const s = lookupAirDefense(unitType);
  if (!s) return null;
  return {
    nato: s.nato, system: s.system, guidance: s.guidance,
    rangeKm: s.rangeKm, altMaxFt: s.altMaxFt ?? 0, category: s.category,
  };
}

const CATEGORY_LABELS: Record<string, { label: string; color: string }> = {
  strategic: { label: 'Strategic',  color: '#f85149' },
  medium:    { label: 'Medium',     color: '#d29922' },
  short:     { label: 'Short',      color: '#d29922' },
  shorad:    { label: 'SHORAD',     color: '#3fb950' },
  manpad:    { label: 'MANPAD',     color: '#3fb950' },
  aaa:       { label: 'AAA',        color: '#c1c8d1' },
  ew:        { label: 'EW Radar',   color: '#4a9eff' },
};

/* ------------------------------------------------------------------ */
/* Haversine math for route-threat analysis                            */
/* ------------------------------------------------------------------ */

const R_EARTH_M = 6371000;
const DEG2RAD = Math.PI / 180;
const M_TO_NM = 1 / 1852;

function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * DEG2RAD;
  const dLon = (lon2 - lon1) * DEG2RAD;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) * Math.sin(dLon / 2) ** 2;
  return R_EARTH_M * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Minimum distance from a point to a line segment (great circle approx via flat earth for short distances) */
function pointToSegmentDist(
  pLat: number, pLon: number,
  aLat: number, aLon: number,
  bLat: number, bLon: number,
): number {
  // Project onto segment using parametric t
  const dx = bLon - aLon;
  const dy = bLat - aLat;
  if (dx === 0 && dy === 0) return haversine(pLat, pLon, aLat, aLon);
  let t = ((pLon - aLon) * dx + (pLat - aLat) * dy) / (dx * dx + dy * dy);
  t = Math.max(0, Math.min(1, t));
  const closestLon = aLon + t * dx;
  const closestLat = aLat + t * dy;
  return haversine(pLat, pLon, closestLat, closestLon);
}

/* ------------------------------------------------------------------ */
/* Exposure analysis                                                   */
/* ------------------------------------------------------------------ */

interface ExposureResult {
  groupId: number;
  groupName: string;
  coalition: string;
  isPlayer: boolean;
  legs: LegExposure[];
  maxThreatCategory: string;
  threatCount: number;
}

interface LegExposure {
  fromWp: number;
  toWp: number;
  fromName: string;
  toName: string;
  threats: LegThreat[];
}

interface LegThreat {
  threatName: string;
  threatType: string;
  nato: string;
  category: string;
  rangeM: number;
  closestApproachM: number;
  /** negative = inside ring, positive = outside ring */
  marginM: number;
}

function analyzeRouteExposure(
  group: MissionGroup,
  threats: ThreatRing[],
): ExposureResult {
  const legs: LegExposure[] = [];
  const wps = group.waypoints.filter((w) => w.lat != null && w.lon != null);
  const seenThreats = new Set<string>();

  for (let i = 0; i < wps.length - 1; i++) {
    const a = wps[i];
    const b = wps[i + 1];
    const legThreats: LegThreat[] = [];

    for (const t of threats) {
      if (!t.lat || !t.lon) continue;
      const dist = pointToSegmentDist(t.lat, t.lon, a.lat!, a.lon!, b.lat!, b.lon!);
      const margin = dist - t.range;
      // Flag if route passes within 120% of threat range (inside or close)
      if (margin < t.range * 0.2) {
        const info = lookupSamInfo(t.type);
        legThreats.push({
          threatName: t.name,
          threatType: t.type,
          nato: info?.nato || t.type,
          category: info?.category || 'medium',
          rangeM: t.range,
          closestApproachM: dist,
          marginM: margin,
        });
        seenThreats.add(`${t.name}-${t.x}-${t.y}`);
      }
    }

    if (legThreats.length > 0) {
      legThreats.sort((a, b) => a.marginM - b.marginM);
      legs.push({
        fromWp: a.waypoint_number,
        toWp: b.waypoint_number,
        fromName: a.waypoint_name || `WP${a.waypoint_number}`,
        toName: b.waypoint_name || `WP${b.waypoint_number}`,
        threats: legThreats,
      });
    }
  }

  // Determine worst threat category
  const categoryPriority = ['strategic', 'medium', 'short', 'shorad', 'aaa', 'manpad'];
  let maxCat = '';
  for (const leg of legs) {
    for (const lt of leg.threats) {
      const idx = categoryPriority.indexOf(lt.category);
      const curIdx = categoryPriority.indexOf(maxCat);
      if (maxCat === '' || (idx >= 0 && idx < curIdx)) maxCat = lt.category;
    }
  }

  return {
    groupId: group.groupId,
    groupName: group.groupName,
    coalition: group.coalition,
    isPlayer: isPlayerGroup(group),
    legs,
    maxThreatCategory: maxCat,
    threatCount: seenThreats.size,
  };
}

/* ------------------------------------------------------------------ */
/* Grouped threat view                                                 */
/* ------------------------------------------------------------------ */

interface ThreatGroup {
  system: string;
  nato: string;
  category: string;
  guidance: string;
  rangeKm: number;
  altMaxFt: number;
  threats: ThreatRing[];
}

function groupThreats(threats: ThreatRing[]): ThreatGroup[] {
  const map = new Map<string, ThreatGroup>();
  for (const t of threats) {
    const info = lookupSamInfo(t.type);
    const key = info?.nato || t.type;
    if (!map.has(key)) {
      map.set(key, {
        system: info?.system || t.type,
        nato: key,
        category: info?.category || 'medium',
        guidance: info?.guidance || 'Unknown',
        rangeKm: info?.rangeKm || Math.round(t.range / 1000),
        altMaxFt: info?.altMaxFt || 0,
        threats: [],
      });
    }
    map.get(key)!.threats.push(t);
  }
  // Sort: strategic first, then by range descending
  const catOrder = ['strategic', 'medium', 'short', 'shorad', 'manpad', 'aaa'];
  return Array.from(map.values()).sort((a, b) => {
    const ca = catOrder.indexOf(a.category);
    const cb = catOrder.indexOf(b.category);
    if (ca !== cb) return ca - cb;
    return b.rangeKm - a.rangeKm;
  });
}

/* ------------------------------------------------------------------ */
/* Component                                                           */
/* ------------------------------------------------------------------ */

type ViewTab = 'threats' | 'exposure';
type CoalFilter = 'all' | 'red' | 'blue';

export function ThreatLibraryTab({ onGoToMap }: { onGoToMap?: () => void } = {}) {
  const groups = useMissionStore((s) => s.groups);
  const threats = useMissionStore((s) => s.threats);
  const selectGroup = useMissionStore((s) => s.selectGroup);
  // v1.19.54 — "Go to map" button per exposure row. Sets the selected
  // group (so the FloatingFlightPanel pops + the map highlights), then
  // switches the editor tab to Map. From a tester report: "if I see my
  // tanker gonna be in the range of an SA-6 I can just click a button,
  // it takes me to the map with that unit highlighted so I can change
  // its waypoint easily."
  const goToOnMap = useCallback((groupId: number) => {
    selectGroup(groupId);
    onGoToMap?.();
  }, [selectGroup, onGoToMap]);
  const [viewTab, setViewTab] = useState<ViewTab>('threats');
  const [coalFilter, setCoalFilter] = useState<CoalFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedSystems, setExpandedSystems] = useState<Set<string>>(new Set());
  const [expandedFlights, setExpandedFlights] = useState<Set<number>>(new Set());

  // Filter threats by coalition + search
  const filtered = useMemo(() => {
    let list = threats;
    if (coalFilter !== 'all') list = list.filter((t) => t.coalition === coalFilter);
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter((t) => {
        const info = lookupSamInfo(t.type);
        return (
          t.name.toLowerCase().includes(q) ||
          t.type.toLowerCase().includes(q) ||
          (info && (info.nato.toLowerCase().includes(q) || info.system.toLowerCase().includes(q)))
        );
      });
    }
    return list;
  }, [threats, coalFilter, searchQuery]);

  // Group threats by system type
  const threatGroups = useMemo(() => groupThreats(filtered), [filtered]);

  // Route exposure analysis — analyze all flights with waypoints against enemy threats
  const exposureResults = useMemo<ExposureResult[]>(() => {
    const airGroups = groups.filter((g) =>
      (g.category === 'plane' || g.category === 'helicopter') &&
      g.waypoints.length >= 2
    );
    // Only analyze against opposing threats
    const results: ExposureResult[] = [];
    for (const g of airGroups) {
      const enemyThreats = threats.filter((t) =>
        t.coalition !== g.coalition && t.lat != null && t.lon != null
      );
      if (enemyThreats.length === 0) continue;
      const result = analyzeRouteExposure(g, enemyThreats);
      if (result.legs.length > 0 || isPlayerGroup(g)) {
        results.push(result);
      }
    }
    // Players first, then by threat severity
    const catOrder = ['strategic', 'medium', 'short', 'shorad', 'aaa', 'manpad', ''];
    results.sort((a, b) => {
      if (a.isPlayer !== b.isPlayer) return a.isPlayer ? -1 : 1;
      const ca = catOrder.indexOf(a.maxThreatCategory);
      const cb = catOrder.indexOf(b.maxThreatCategory);
      return ca - cb;
    });
    return results;
  }, [groups, threats]);

  const toggleSystem = useCallback((key: string) => {
    setExpandedSystems((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, []);

  const toggleFlight = useCallback((groupId: number) => {
    setExpandedFlights((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId); else next.add(groupId);
      return next;
    });
  }, []);

  // Stats
  const redCount = threats.filter((t) => t.coalition === 'red').length;
  const blueCount = threats.filter((t) => t.coalition === 'blue').length;
  const exposedPlayers = exposureResults.filter((r) => r.isPlayer && r.legs.length > 0).length;
  const totalPlayers = exposureResults.filter((r) => r.isPlayer).length;

  return (
    <div style={{ maxWidth: 800 }}>
      <h2 style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 600, color: '#e4e8ed' }}>
        Threat Library
      </h2>
      <p style={{ margin: '0 0 16px', fontSize: 13, color: '#9ba5b2' }}>
        SAM/AAA systems detected in the mission and route exposure analysis.
      </p>

      {threats.length === 0 ? (
        <div style={{ color: '#9ba5b2', fontSize: 14, padding: '24px 0', textAlign: 'center' }}>
          No SAM/AAA threats detected in this mission.
        </div>
      ) : (
        <>
          {/* Stats bar */}
          <div style={{
            display: 'flex', gap: 12, marginBottom: 16, flexWrap: 'wrap',
          }}>
            <StatBadge label="Red Threats" value={redCount} color="#f85149" />
            <StatBadge label="Blue SAMs" value={blueCount} color="#4a9eff" />
            <StatBadge label="System Types" value={threatGroups.length} color="#d29922" />
            <StatBadge label="Players Exposed" value={`${exposedPlayers}/${totalPlayers}`} color={exposedPlayers > 0 ? '#f85149' : '#3fb950'} />
          </div>

          {/* View toggle + filter */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <TabButton active={viewTab === 'threats'} onClick={() => setViewTab('threats')}>
              Threat Overview
            </TabButton>
            <TabButton active={viewTab === 'exposure'} onClick={() => setViewTab('exposure')}>
              Route Exposure
            </TabButton>
            <div style={{ flex: 1 }} />
            <input
              type="text"
              placeholder="Search threats (SA-10, Patriot, Grumble...)"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                background: '#191e26', border: '1px solid #28303b', borderRadius: 6,
                color: '#e4e8ed', fontSize: 12, padding: '4px 10px', width: 240,
                fontFamily: 'inherit',
              }}
            />
            <select
              value={coalFilter}
              onChange={(e) => setCoalFilter(e.target.value as CoalFilter)}
              style={{
                background: '#191e26', border: '1px solid #28303b', borderRadius: 6,
                color: '#e4e8ed', fontSize: 12, padding: '4px 8px',
              }}
            >
              <option value="all">All Coalitions</option>
              <option value="red">Red Only</option>
              <option value="blue">Blue Only</option>
            </select>
          </div>

          {/* Threat overview */}
          {viewTab === 'threats' && (
            <div>
              {threatGroups.map((tg) => {
                const catInfo = CATEGORY_LABELS[tg.category] || { label: tg.category, color: '#c1c8d1' };
                const isExpanded = expandedSystems.has(tg.nato);
                return (
                  <div key={tg.nato} style={{
                    marginBottom: 6, background: '#0b0e12', borderRadius: 8,
                    border: '1px solid #14181f', overflow: 'hidden',
                  }}>
                    {/* System header */}
                    <div
                      onClick={() => toggleSystem(tg.nato)}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 10,
                        padding: '10px 14px', cursor: 'pointer',
                      }}
                    >
                      <span style={{ color: '#9ba5b2', fontSize: 12, width: 14 }}>
                        {isExpanded ? '▼' : '▶'}
                      </span>
                      <span style={{
                        background: `${catInfo.color}20`, color: catInfo.color,
                        fontSize: 10, fontWeight: 700, padding: '2px 7px',
                        borderRadius: 4, border: `1px solid ${catInfo.color}40`,
                      }}>
                        {catInfo.label}
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ color: '#e4e8ed', fontSize: 13, fontWeight: 600 }}>
                          {tg.nato}
                        </div>
                        <div style={{ color: '#9ba5b2', fontSize: 11 }}>
                          {tg.system} — {tg.guidance}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <div style={{ color: '#e4e8ed', fontSize: 13, fontFamily: "'B612 Mono', monospace" }}>
                          {tg.rangeKm} km
                        </div>
                        <div style={{ color: '#9ba5b2', fontSize: 11 }}>
                          {tg.altMaxFt > 0 ? `${(tg.altMaxFt / 1000).toFixed(0)}k ft` : ''}
                        </div>
                      </div>
                      <span style={{
                        color: catInfo.color, fontSize: 11, fontWeight: 600, background: `${catInfo.color}15`,
                        border: `1px solid ${catInfo.color}30`, borderRadius: 12, padding: '1px 8px',
                      }}>
                        {tg.threats.length}
                      </span>
                    </div>

                    {/* Expanded — individual units */}
                    {isExpanded && (
                      <div style={{ borderTop: '1px solid #14181f', padding: '6px 14px 10px' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: '2px 16px', fontSize: 12 }}>
                          <div style={{ color: '#9ba5b2', fontWeight: 600, fontSize: 11, paddingBottom: 4 }}>Unit</div>
                          <div style={{ color: '#9ba5b2', fontWeight: 600, fontSize: 11, paddingBottom: 4 }}>Coalition</div>
                          <div style={{ color: '#9ba5b2', fontWeight: 600, fontSize: 11, paddingBottom: 4 }}>Range</div>
                          {tg.threats.map((t, i) => (
                            <ThreatUnitRow key={i} threat={t} />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Route exposure */}
          {viewTab === 'exposure' && (
            <div>
              {exposureResults.length === 0 ? (
                <div style={{ color: '#9ba5b2', fontSize: 13, padding: '20px 0', textAlign: 'center' }}>
                  No air groups with waypoints found for analysis.
                </div>
              ) : (
                exposureResults.map((result) => {
                  const isExpanded = expandedFlights.has(result.groupId);
                  const catInfo = result.maxThreatCategory
                    ? (CATEGORY_LABELS[result.maxThreatCategory] || { label: '', color: '#c1c8d1' })
                    : null;
                  const safe = result.legs.length === 0;

                  return (
                    <div key={result.groupId} style={{
                      marginBottom: 6, background: '#0b0e12', borderRadius: 8,
                      border: `1px solid ${safe ? '#14181f' : '#f8514930'}`, overflow: 'hidden',
                    }}>
                      <div
                        onClick={() => toggleFlight(result.groupId)}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 10,
                          padding: '10px 14px', cursor: 'pointer',
                        }}
                      >
                        <span style={{ color: '#9ba5b2', fontSize: 12, width: 14 }}>
                          {result.legs.length > 0 ? (isExpanded ? '▼' : '▶') : ''}
                        </span>
                        {result.isPlayer && (
                          <span style={{
                            background: '#4a8fd420', color: '#4a9eff', fontSize: 10,
                            fontWeight: 700, padding: '2px 6px', borderRadius: 4,
                            border: '1px solid #4a8fd440',
                          }}>
                            PLAYER
                          </span>
                        )}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{
                            color: '#e4e8ed', fontSize: 13, fontWeight: 500,
                            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                          }}>
                            {result.groupName}
                          </div>
                        </div>
                        {safe ? (
                          <span style={{ color: '#3fb950', fontSize: 12, fontWeight: 600 }}>
                            CLEAR
                          </span>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            {catInfo && (
                              <span style={{
                                background: `${catInfo.color}20`, color: catInfo.color,
                                fontSize: 10, fontWeight: 700, padding: '2px 7px',
                                borderRadius: 4, border: `1px solid ${catInfo.color}40`,
                              }}>
                                {catInfo.label}
                              </span>
                            )}
                            <span style={{
                              color: '#f85149', fontSize: 12, fontWeight: 600,
                            }}>
                              {result.threatCount} threat{result.threatCount !== 1 ? 's' : ''}
                            </span>
                          </div>
                        )}
                        {/* v1.19.54 — Go to map button. Stop the row toggle
                            from also firing when the user clicks this. */}
                        {onGoToMap && (
                          <button
                            onClick={(e) => { e.stopPropagation(); goToOnMap(result.groupId); }}
                            title="Open this flight on the map (select + center, then you can drag waypoints)"
                            style={{
                              marginLeft: 4, padding: '4px 8px', fontSize: 11,
                              fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer',
                              background: '#4a8fd420', color: '#4a9eff',
                              border: '1px solid #4a8fd440', borderRadius: 4,
                            }}
                          >
                            <Icon name="map" /> Go to map
                          </button>
                        )}
                      </div>

                      {/* Expanded — leg details */}
                      {isExpanded && result.legs.length > 0 && (
                        <div style={{ borderTop: '1px solid #14181f', padding: '8px 14px 10px' }}>
                          {result.legs.map((leg, li) => (
                            <div key={li} style={{ marginBottom: li < result.legs.length - 1 ? 10 : 0 }}>
                              <div style={{ color: '#9ba5b2', fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
                                WP{leg.fromWp} → WP{leg.toWp}
                                <span style={{ fontWeight: 400, marginLeft: 6 }}>
                                  ({leg.fromName} → {leg.toName})
                                </span>
                              </div>
                              {leg.threats.map((lt, ti) => {
                                const inside = lt.marginM < 0;
                                const distNm = Math.abs(lt.closestApproachM * M_TO_NM).toFixed(1);
                                const marginNm = Math.abs(lt.marginM * M_TO_NM).toFixed(1);
                                const ltCat = CATEGORY_LABELS[lt.category] || { label: lt.category, color: '#c1c8d1' };
                                return (
                                  <div key={ti} style={{
                                    display: 'flex', alignItems: 'center', gap: 8,
                                    padding: '4px 8px', marginLeft: 14,
                                    background: inside ? 'rgba(248, 81, 73, 0.06)' : 'transparent',
                                    borderRadius: 4, fontSize: 12,
                                  }}>
                                    <span style={{
                                      color: inside ? '#f85149' : '#d29922',
                                      fontWeight: 600, width: 14, textAlign: 'center',
                                    }}>
                                      {inside ? '!' : '~'}
                                    </span>
                                    <span style={{ color: ltCat.color, fontSize: 10, fontWeight: 600 }}>
                                      {ltCat.label}
                                    </span>
                                    <span style={{ color: '#e4e8ed', flex: 1 }}>
                                      {lt.nato}
                                    </span>
                                    <span style={{ color: '#9ba5b2', fontFamily: "'B612 Mono', monospace", fontSize: 11 }}>
                                      {distNm} nm
                                    </span>
                                    <span style={{
                                      color: inside ? '#f85149' : '#3fb950',
                                      fontFamily: "'B612 Mono', monospace", fontSize: 11, fontWeight: 600,
                                    }}>
                                      {inside ? `${marginNm} nm inside` : `${marginNm} nm clear`}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Sub-components                                                      */
/* ------------------------------------------------------------------ */

function StatBadge({ label, value, color }: { label: string; value: string | number; color: string }) {
  return (
    <div style={{
      background: `${color}10`, border: `1px solid ${color}30`, borderRadius: 8,
      padding: '8px 14px', display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: 80,
    }}>
      <div style={{ color, fontSize: 18, fontWeight: 700, fontFamily: "'B612 Mono', monospace" }}>{value}</div>
      <div style={{ color: '#9ba5b2', fontSize: 10, fontWeight: 600, marginTop: 2 }}>{label}</div>
    </div>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      style={{
        background: active ? 'rgba(74, 158, 255, 0.12)' : 'transparent',
        border: `1px solid ${active ? '#4a9eff' : '#28303b'}`,
        borderRadius: 6, color: active ? '#4a9eff' : '#9ba5b2',
        cursor: 'pointer', fontSize: 13, fontWeight: active ? 600 : 400,
        padding: '6px 14px', fontFamily: 'inherit',
      }}
    >
      {children}
    </button>
  );
}

function ThreatUnitRow({ threat }: { threat: ThreatRing }) {
  const coalColor = threat.coalition === 'red' ? '#f85149' : threat.coalition === 'blue' ? '#4a9eff' : '#c1c8d1';
  return (
    <>
      <div style={{ color: '#e4e8ed', padding: '2px 0', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {threat.name}
      </div>
      <div style={{ color: coalColor, fontWeight: 600, textTransform: 'uppercase', fontSize: 11, padding: '2px 0' }}>
        {threat.coalition}
      </div>
      <div style={{ color: '#9ba5b2', fontFamily: "'B612 Mono', monospace", padding: '2px 0', textAlign: 'right' }}>
        {(threat.range / 1000).toFixed(0)} km / {(threat.range * M_TO_NM).toFixed(1)} nm
      </div>
    </>
  );
}
