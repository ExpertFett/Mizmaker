import { useEffect, useRef, useCallback, useState, useMemo } from 'react';
import Map from 'ol/Map';
import View from 'ol/View';
import TileLayer from 'ol/layer/Tile';
import LayerGroup from 'ol/layer/Group';
import OSM from 'ol/source/OSM';
import XYZ from 'ol/source/XYZ';
import { fromLonLat, toLonLat } from 'ol/proj';
import { boundingExtent } from 'ol/extent';
import { defaults as defaultControls } from 'ol/control';
import ScaleLine from 'ol/control/ScaleLine';
import { defaults as defaultInteractions } from 'ol/interaction';
import type { Draw } from 'ol/interaction';
import type VectorLayer from 'ol/layer/Vector';
import 'ol/ol.css';

import { useMissionStore } from '../store/missionStore';
import { useVisibilityStore } from '../store/visibilityStore';
import { useMapStore } from '../store/mapStore';
import { createUnitLayer, populateUnitLayer } from './layers/unitLayer';
import { createRouteLayer, populateRouteLayer } from './layers/routeLayer';
import { createThreatLayer, populateThreatLayer } from './layers/threatLayer';
import { createTerrainRoadsLayer, loadTerrainRoads } from './layers/terrainRoadsLayer';
import { createAirbaseLayer, populateAirbaseLayer } from './layers/airbaseLayer';
import { createBullseyeLayer, populateBullseyeLayer } from './layers/bullseyeLayer';
import { createDrawingLayer, populateDrawingLayer } from './layers/drawingLayer';
import { createTriggerZoneLayer, populateTriggerZoneLayer } from './layers/triggerZoneLayer';
import { createPlannerDrawingLayer, populatePlannerDrawingLayer } from './layers/plannerDrawingLayer';
import { useDrawingStore } from '../store/drawingStore';
import { useDmpiStore } from '../store/dmpiStore';
import { latLonToDcs } from '../projection/dcsProjection';
import { formatLatLon, metersToFeet } from '../utils/conversions';
import { haversineDistance, bearing } from '../utils/navmath';
import { getElevation } from '../utils/elevation';
import { sessionEdit } from '../api/client';
import { forward as toMGRS } from 'mgrs';
// Terrain-rgb tile layers removed — elevation is fully self-hosted via backend SRTM
import { setupWaypointDrag } from './interactions/waypointDrag';
import { isPlayerGroup } from '../utils/groups';
import { createWaypointAdd } from './interactions/waypointAdd';
import { createMeasureTool } from './interactions/measureTool';
import { createHighlightDraw, highlightColorFor } from './interactions/highlightDraw';
import { savePlannerDrawings } from '../api/client';
import { LayerSwitcher } from './controls/LayerSwitcher';

import { WeatherPanel } from './controls/WeatherPanel';
import { RoutePlayback } from './controls/RoutePlayback';
import { Icon } from '../ui/Icon';

const THEATER_CENTERS: Record<string, [number, number]> = {
  Caucasus: [43.5, 41.0],
  Syria: [37.0, 35.0],
  PersianGulf: [56.0, 26.0],
  Nevada: [-115.8, 36.2],
  SinaiMap: [33.0, 30.0],
  Normandy: [-0.6, 49.2],
  TheChannel: [2.3, 51.0],
  MarianaIslands: [145.0, 15.0],
  Falklands: [-59.0, -51.5],
  Kola: [33.0, 69.0],
  Afghanistan: [65.0, 34.0],
  Iraq: [44.0, 33.0],
  TopEndAustralia: [131.0, -12.5],
  SouthEastAsia: [106.0, 14.0],
  GermanyCW: [11.0, 51.0],
};

// Tile layer factories
//
// Dark basemap: Esri "Dark Gray Canvas" (Base + Reference), no API key. We
// moved off CARTO's basemaps.cartocdn.com in v1.19.142 — CARTO now watermarks
// unauthenticated tiles ("API key required" baked into the image). Esri is the
// same host we already use for satellite, needs no key, and the Reference
// layer restores the city/town labels CARTO's dark_all gave us. Its raster
// canvas caps at z16, so the source over-zooms tiles past that.
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
function createDarkLayer(): LayerGroup {
  const base = new TileLayer({
    source: new XYZ({
      url: `${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`,
      maxZoom: 16, attributions: 'Tiles &copy; Esri',
    }),
  });
  const reference = new TileLayer({
    source: new XYZ({
      url: `${ESRI}/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`,
      maxZoom: 16,
    }),
  });
  return new LayerGroup({ layers: [base, reference], properties: { name: 'dark' }, visible: true });
}

function createOsmLayer(lang: string = 'en'): TileLayer {
  // "Street" basemap: OSM for local labels, else Esri World Street Map (labels
  // baked in, no key) — the CARTO Voyager replacement.
  const source = lang === 'local'
    ? new OSM()
    : new XYZ({
        url: `${ESRI}/World_Street_Map/MapServer/tile/{z}/{y}/{x}`,
        maxZoom: 19,
        attributions: 'Tiles &copy; Esri',
      });
  return new TileLayer({ source, properties: { name: 'osm' }, visible: false });
}

function createSatelliteLayer(): TileLayer {
  return new TileLayer({
    source: new XYZ({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      maxZoom: 19,
      attributions: 'Tiles &copy; Esri',
    }),
    properties: { name: 'satellite' },
    visible: false,
  });
}

function createTopoLayer(): TileLayer {
  return new TileLayer({
    source: new XYZ({
      url: 'https://{a-c}.tile.opentopomap.org/{z}/{x}/{y}.png',
      maxZoom: 17,
      attributions: 'Map data: OpenTopoMap (CC-BY-SA)',
    }),
    properties: { name: 'topo' },
    visible: false,
  });
}

interface MapContainerProps {
  /** Called after the user clicks on the map while in DMPI pick mode.
   *  Editor uses this to flip back to the DMPI tab. Optional — when
   *  unset, picking still completes and writes coordinates, the user
   *  just stays on the map. */
  onDmpiPicked?: () => void;
  /** When the user clicks an airbase marker, the parent jumps to the
   *  Airfields tab with this name pre-selected. (v1.19.34) */
  onAirfieldPicked?: (name: string) => void;
}

export function MapContainer({ onDmpiPicked, onAirfieldPicked }: MapContainerProps = {}) {
  // Callback refs — OL click handler is registered once on mount; refs
  // let it always read the latest parent callbacks. (v1.19.34)
  const onAirfieldPickedRef = useRef(onAirfieldPicked);
  useEffect(() => { onAirfieldPickedRef.current = onAirfieldPicked; }, [onAirfieldPicked]);
  const onDmpiPickedRef = useRef(onDmpiPicked);
  useEffect(() => { onDmpiPickedRef.current = onDmpiPicked; }, [onDmpiPicked]);
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<Map | null>(null);
  const getMap = useCallback(() => mapInstance.current, []);
  // Children run their effects before this component's init effect, so a
  // child that needs the OL map (RoutePlayback) renders only once it exists.
  const [mapReady, setMapReady] = useState(false);
  const baseLayers = useRef<{ dark: LayerGroup; osm: TileLayer; satellite: TileLayer; topo: TileLayer } | null>(null);
  const layerRefs = useRef<{
    unit: ReturnType<typeof createUnitLayer> | null;
    route: ReturnType<typeof createRouteLayer> | null;
    threat: ReturnType<typeof createThreatLayer> | null;
    airbase: ReturnType<typeof createAirbaseLayer> | null;
    bullseye: ReturnType<typeof createBullseyeLayer> | null;
    drawing: ReturnType<typeof createDrawingLayer> | null;
    triggerZone: ReturnType<typeof createTriggerZoneLayer> | null;
    plannerDrawing: ReturnType<typeof createPlannerDrawingLayer> | null;
    dcsRoads: ReturnType<typeof createTerrainRoadsLayer> | null;
  }>({ unit: null, route: null, threat: null, airbase: null, bullseye: null, drawing: null, triggerZone: null, plannerDrawing: null, dcsRoads: null });
  const dragCleanup = useRef<(() => void) | null>(null);
  const isInteracting = useRef(false); // true during drag or add — blocks route layer redraws
  const pendingRedraw = useRef(false); // set when a redraw was skipped during interaction
  const interactionRefs = useRef<{
    addDraw: Draw | null;
    measureDraw: Draw | null;
    measureLayer: VectorLayer | null;
    highlightDraw: Draw | null;
  }>({ addDraw: null, measureDraw: null, measureLayer: null, highlightDraw: null });
  const coordRef = useRef<HTMLDivElement>(null);

  // Right-click context menu state (v0.9.28). `null` when no menu
  // is open; otherwise carries the click viewport coords + the
  // target group ID so the menu component can render at the
  // cursor and toggle the right group.
  const [contextMenu, setContextMenu] = useState<
    { x: number; y: number; groupId: number } | null
  >(null);
  // Stacked-unit chooser (v1.19.130). Deck-parked flights overlap within a
  // few pixels, so a click that lands on several groups opens a small list
  // to pick from instead of silently selecting whichever drew last.
  const [groupChooser, setGroupChooser] = useState<
    { x: number; y: number; options: { id: number; name: string }[] } | null
  >(null);
  const ewRadars = useMissionStore((s) => s.ewRadars);
  const { theater, units, groups, threats, airbases, drawings, triggerZones, selectedGroupId, selectGroup, overview, sessionId } =
    useMissionStore();
  const { layers, viewMode, hiddenGroupIds, unitCategoryFilter, previewAsFlightLead, addWaypointMode, measureMode, highlightMode, setSelectedWpIndex } = useMapStore();

  // Helper: update a specific group's waypoints from server response
  const _updateGroupWaypoints = useCallback((groupName: string, waypoints: any[]) => {
    const { groups } = useMissionStore.getState();
    const updated = groups.map((g) =>
      g.groupName === groupName ? { ...g, waypoints } : g,
    );
    useMissionStore.getState().setGroups(updated);
  }, []);

  // Handle waypoint drag start — block route layer redraws during drag
  const handleDragStart = useCallback(() => {
    isInteracting.current = true;
    pendingRedraw.current = false;
  }, []);

  // Handle waypoint drag end — server-authoritative
  const handleDragEnd = useCallback(
    async (groupId: number, wpIndex: number, lat: number, lon: number) => {
      isInteracting.current = false;
      const { x, y } = latLonToDcs(lat, lon);
      const { groups, sessionId: sid, sessionToken } = useMissionStore.getState();
      const group = groups.find((g) => g.groupId === groupId);
      if (!group || !sid) return;

      // Optimistic local update for instant feedback
      const updatedGroups = groups.map((g) => {
        if (g.groupId !== groupId) return g;
        const newWps = g.waypoints.map((wp) => {
          if (wp.waypoint_number !== wpIndex) return wp;
          return { ...wp, x, y, lat, lon };
        });
        for (let i = 1; i < newWps.length; i++) {
          const prev = newWps[i - 1];
          const curr = newWps[i];
          if (prev.lat && prev.lon && curr.lat && curr.lon) {
            const dist = haversineDistance(prev.lat, prev.lon, curr.lat, curr.lon);
            const brg = bearing(prev.lat, prev.lon, curr.lat, curr.lon);
            curr.leg_distance_nm = dist / 1852;
            curr.leg_bearing_deg = brg;
            const legSpeed = newWps[i - 1].speed_ms || curr.speed_ms;
            curr.cumulative_eta = (newWps[i - 1].cumulative_eta || 0) + (legSpeed > 0 ? dist / legSpeed : 0);
          }
        }
        return { ...g, waypoints: newWps };
      });
      useMissionStore.getState().setGroups(updatedGroups);

      // POST to server — server is source of truth
      try {
        const result = await sessionEdit(sid, {
          groupName: group.groupName,
          action: 'move',
          wpIndex,
          data: { x, y, lat, lon },
        }, sessionToken || undefined);
        // Update store from server response (authoritative)
        if (result.ok) {
          _updateGroupWaypoints(result.groupName, result.waypoints);
        }
      } catch (e) {
        console.error('Server edit failed:', e);
      }
    },
    [],
  );

  // Handle waypoint add — server-authoritative
  const handleAddWaypoint = useCallback(
    async (lat: number, lon: number) => {
      const { groups, sessionId: sid, sessionToken, selectedGroupId: selId, assignedGroup } = useMissionStore.getState();
      if (!selId) return;
      const { x, y } = latLonToDcs(lat, lon);
      const group = groups.find((g) => g.groupId === selId);
      if (!group || !sid) return;
      // Flight leads can only add waypoints to their assigned group
      if (assignedGroup && group.groupName !== assignedGroup) return;

      const prevWp = group.waypoints[group.waypoints.length - 1];
      const newWp = {
        waypoint_number: group.waypoints.length,
        waypoint_name: `WP${group.waypoints.length}`,
        waypoint_type: 'Turning Point',
        waypoint_action: 'Turning Point',
        x, y, lat, lon,
        altitude_m: 6096,
        altitude_type: 'BARO' as const,
        speed_ms: prevWp?.speed_ms || 200,
        eta_seconds: 0,
        eta_locked: false,
        speed_locked: true,
      };

      // Optimistic local update
      const updatedGroups = groups.map((g) => {
        if (g.groupId !== selId) return g;
        return { ...g, waypoints: [...g.waypoints, newWp] };
      });
      useMissionStore.getState().setGroups(updatedGroups);

      // POST to server
      try {
        const result = await sessionEdit(sid, {
          groupName: group.groupName,
          action: 'add',
          data: { waypoint: newWp },
        }, sessionToken || undefined);
        if (result.ok) {
          _updateGroupWaypoints(result.groupName, result.waypoints);
        }
      } catch (e) {
        console.error('Server add failed:', e);
      }
    },
    [_updateGroupWaypoints],
  );

  // Initialize map
  useEffect(() => {
    if (!mapRef.current || mapInstance.current) return;

    const darkLayer = createDarkLayer();
    const initLang = useMapStore.getState().layers.mapLang || 'en';
    const osmLayer = createOsmLayer(initLang);
    const satLayer = createSatelliteLayer();
    const topoLayer = createTopoLayer();
    baseLayers.current = { dark: darkLayer, osm: osmLayer, satellite: satLayer, topo: topoLayer };

    const unitLayer = createUnitLayer();
    const routeLayer = createRouteLayer();
    const threatLayer = createThreatLayer();
    const airbaseLayer = createAirbaseLayer();
    const bullseyeLayer = createBullseyeLayer();
    const drawingLayer = createDrawingLayer();
    const triggerZoneLayer = createTriggerZoneLayer();
    const plannerDrawingLayer = createPlannerDrawingLayer();
    const dcsRoadsLayer = createTerrainRoadsLayer();
    layerRefs.current = { unit: unitLayer, route: routeLayer, threat: threatLayer, airbase: airbaseLayer, bullseye: bullseyeLayer, drawing: drawingLayer, triggerZone: triggerZoneLayer, plannerDrawing: plannerDrawingLayer, dcsRoads: dcsRoadsLayer };

    // Compute initial center from mission data already in store (avoids Caucasus flash on tab-switch remounts)
    const initStore = useMissionStore.getState();
    const initVisibleGrps = initStore.role === 'flight_lead'
      ? initStore.groups.filter((g) => g.coalition === 'blue')
      : initStore.groups;
    const initCoords: [number, number][] = [];
    for (const g of initVisibleGrps) {
      for (const wp of g.waypoints) {
        if (wp.lat && wp.lon) initCoords.push([wp.lon, wp.lat]);
      }
    }
    let initialCenter: [number, number] = [44, 41];
    const initialZoom = 7;
    if (initCoords.length > 0) {
      const lons = initCoords.map((c) => c[0]);
      const lats = initCoords.map((c) => c[1]);
      initialCenter = [(Math.min(...lons) + Math.max(...lons)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2];
    } else if (initStore.theater && THEATER_CENTERS[initStore.theater]) {
      initialCenter = THEATER_CENTERS[initStore.theater];
    }

    const map = new Map({
      target: mapRef.current,
      layers: [
        darkLayer, osmLayer, satLayer, topoLayer,
        dcsRoadsLayer, drawingLayer, triggerZoneLayer, plannerDrawingLayer, threatLayer, airbaseLayer, bullseyeLayer, routeLayer, unitLayer,
      ],
      interactions: defaultInteractions({ doubleClickZoom: false }),
      view: new View({
        center: fromLonLat(initialCenter),
        zoom: initialZoom,
        maxZoom: 19,
        minZoom: 3,
      }),
      controls: defaultControls().extend([
        new ScaleLine({ units: 'nautical' }),
      ]),
    });
    // Dev-only handle so browser-driven verification can convert coordinates
    // to pixels and dispatch real interactions. Absent from production builds.
    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__olmap = map;
    }

    // If mission data is already loaded, fit to extent now (eliminates any visible flash)
    if (initCoords.length > 1) {
      const lons = initCoords.map((c) => c[0]);
      const lats = initCoords.map((c) => c[1]);
      const extent = boundingExtent([
        fromLonLat([Math.min(...lons), Math.min(...lats)]),
        fromLonLat([Math.max(...lons), Math.max(...lats)]),
      ]);
      map.getView().fit(extent, { padding: [60, 60, 60, 60], maxZoom: 12 });
      hasFitted.current = true;
    }

    // Click to select group — or open waypoint popup if clicking a waypoint
    map.on('click', (e) => {
      const { addWaypointMode, measureMode } = useMapStore.getState();
      if (addWaypointMode || measureMode) return;
      setGroupChooser(null);

      // DMPI placement mode — when armed from the DMPI tab, the next
      // click captures coords into the targeted DMPI and triggers the
      // editor to flip back. Runs BEFORE feature-hit detection so a
      // click that lands on a unit / waypoint still goes to the DMPI
      // (the user wanted those coordinates, not to select the unit).
      const { pickingForId, finishPicking } = useDmpiStore.getState();
      if (pickingForId) {
        const [lon, lat] = toLonLat(e.coordinate);
        finishPicking(lat, lon);
        onDmpiPickedRef.current?.();
        return;
      }

      // Collect all features at click point
      const hits: any[] = [];
      map.forEachFeatureAtPixel(e.pixel, (f) => { hits.push(f); }, { hitTolerance: 10 });

      // Stacked cluster check FIRST. On a carrier deck the client flights
      // sit within pixels of each other AND under someone's route waypoint,
      // so waypoint priority silently ate the click and the tester could
      // never reach the flights below the top marker. When several distinct
      // unit groups share the click, the chooser outranks everything.
      const unitHits = hits.filter(
        (f) => f.get('featureType') === 'unit' && f.get('groupId') != null);
      // Plain object dedupe — `Map` is shadowed by OpenLayers' Map here.
      const byId: Record<number, string> = {};
      for (const f of unitHits) {
        const id = f.get('groupId') as number;
        if (!(id in byId)) {
          byId[id] = (f.get('unit')?.groupName as string) || `Group ${id}`;
        }
      }
      const distinct = Object.entries(byId);
      if (distinct.length > 1) {
        const oe = e.originalEvent as MouseEvent;
        setGroupChooser({
          x: oe.clientX, y: oe.clientY,
          options: distinct.map(([id, name]) => ({ id: Number(id), name })),
        });
        return;
      }

      // Prioritize waypoint hits over a single unit marker.
      const wpHit = hits.find((f) => f.get('featureType') === 'waypoint' && f.get('wpIndex') > 0);
      if (wpHit) {
        const gid = wpHit.get('groupId');
        const wpi = wpHit.get('wpIndex');
        selectGroup(gid);
        setSelectedWpIndex(wpi);
        return;
      }

      // Single group (unit or route line) — select directly, as before.
      const groupHit = hits.find((f) => f.get('groupId') != null);
      if (groupHit) {
        selectGroup(groupHit.get('groupId'));
        setSelectedWpIndex(null);
        return;
      }

      // Airbase hit — populateAirbaseLayer stores the full Airbase
      // object on the feature under the "airbase" key. Hand the name to
      // the parent so it can flip to the Airfields tab and focus the
      // detail card. Lower priority than units / waypoints because
      // those are smaller targets and the user clicked them on purpose.
      // (v1.19.34)
      const abHit = hits.find((f) => f.get('airbase'));
      if (abHit && onAirfieldPickedRef.current) {
        const ab = abHit.get('airbase');
        if (ab?.name) {
          onAirfieldPickedRef.current(ab.name);
          return;
        }
      }

      // Clicked empty space — deselect waypoint
      setSelectedWpIndex(null);
    });

    // Double-click to edit waypoint (keep for compatibility)
    map.on('dblclick', (e) => {
      const hits: any[] = [];
      map.forEachFeatureAtPixel(e.pixel, (f) => { hits.push(f); }, { hitTolerance: 10 });
      const hit = hits.find((f) => f.get('featureType') === 'waypoint' && f.get('wpIndex') > 0);
      if (hit) {
        e.preventDefault();
        e.stopPropagation();
        selectGroup(hit.get('groupId'));
        setSelectedWpIndex(hit.get('wpIndex'));
      }
    });

    // Coordinate display + hover tooltip for units/routes
    let lastElevStr = '';
    map.on('pointermove', (e) => {
      if (!coordRef.current) return;
      const [lon, lat] = toLonLat(e.coordinate);

      const llStr = formatLatLon(lat, lon);

      let mgrsStr = '';
      try { mgrsStr = toMGRS([lon, lat], 5); } catch { mgrsStr = '—'; }

      let dcsStr = '';
      try {
        const { x, y } = latLonToDcs(lat, lon);
        dcsStr = `x:${Math.round(x)} y:${Math.round(y)}`;
      } catch { /* no theater set */ }

      // Elevation from local SRTM data via backend (no external APIs)
      getElevation(lat, lon, (elev) => {
        if (elev !== null) {
          lastElevStr = `${Math.round(elev)}m / ${Math.round(metersToFeet(elev))}ft`;
          updateCoordDisplay();
        }
      });

      function updateCoordDisplay() {
        if (!coordRef.current) return;
        coordRef.current.innerHTML =
          `<span style="color:#e4e8ed">${llStr}</span>` +
          `<br/><span style="color:#d29922">${mgrsStr}</span>` +
          (dcsStr ? `<br/><span style="color:#9ba5b2">${dcsStr}</span>` : '') +
          (lastElevStr ? `<br/><span style="color:#3fb950">Elev: ${lastElevStr}</span>` : '');
      }
      updateCoordDisplay();

      // Tooltip — only for units and route lines, NOT waypoints (waypoints use the edit popup)
      const tooltip = document.getElementById('map-tooltip');
      if (!tooltip) return;

      const hit = map.forEachFeatureAtPixel(e.pixel, (f) => f, { hitTolerance: 14 });
      if (hit) {
        const unit = hit.get('unit');
        const groupName = hit.get('groupName');
        const wp = hit.get('waypoint');

        if (unit) {
          const coalColor = unit.coalition === 'blue' ? '#4a9eff' : unit.coalition === 'red' ? '#d95050' : '#c1c8d1';
          const header = `<b style="color:${coalColor}">${unit.name}</b>`;
          const meta = `<span style="color:#9ba5b2">${unit.coalition} &middot; ${unit.country}${unit.task ? ' &middot; ' + unit.task : ''}</span>`;

          let roster = '';
          if (unit.unitList && unit.unitList.length > 0) {
            const lines = unit.unitList.map((u: any) => {
              const skill = u.skill === 'Client' || u.skill === 'Player'
                ? '<span style="color:#3fb950">Player</span>'
                : `<span style="color:#9ba5b2">${u.skill || ''}</span>`;
              return `<div style="padding:1px 0">${u.name} <span style="color:#9ba5b2">${u.type}</span> ${skill}</div>`;
            });
            roster = `<div style="margin-top:4px;border-top:1px solid #28303b;padding-top:4px;max-height:200px;overflow:auto">${lines.join('')}</div>`;
          }

          tooltip.innerHTML = header + '<br/>' + meta + roster;
          tooltip.style.display = 'block';
        } else if (wp) {
          // Waypoints don't show a hover tooltip — click opens the edit popup instead
          tooltip.style.display = 'none';
        } else if (groupName && hit.get('featureType') === 'route') {
          tooltip.innerHTML = `<b>${groupName}</b>`;
          tooltip.style.display = 'block';
        } else {
          tooltip.style.display = 'none';
        }

        if (tooltip.style.display === 'block') {

          tooltip.style.left = `${e.pixel[0] + 14}px`;
          tooltip.style.top = `${e.pixel[1] - 8}px`;
        }
      } else {
        tooltip.style.display = 'none';
      }
    });

    // Right-click handler — two paths:
    //   1. Right-click on a group marker → open the visibility
    //      context menu so the mission maker can flip
    //      "hide from flight leads" without leaving the map
    //      (v0.9.28 follow-up to the bulk Visibility tab).
    //   2. Right-click on empty map → deselect (existing behaviour).
    map.getViewport().addEventListener('contextmenu', (e) => {
      e.preventDefault();
      // Translate the browser event to a map pixel + look for a
      // feature there. We only fire the context menu for unit
      // markers (which carry `groupId`) — clicks on routes,
      // threats, airbases, etc. fall through to deselect.
      const rect = map.getViewport().getBoundingClientRect();
      const pixel: [number, number] = [e.clientX - rect.left, e.clientY - rect.top];
      let foundGroupId: number | null = null;
      map.forEachFeatureAtPixel(
        pixel,
        (f) => {
          const gid = f.get('groupId');
          if (typeof gid === 'number') {
            foundGroupId = gid;
            return true;
          }
          return undefined;
        },
        { hitTolerance: 10 },
      );

      if (foundGroupId != null && useMissionStore.getState().role !== 'flight_lead') {
        // Show the menu in viewport coords so it sits where the
        // cursor was, regardless of map pan/zoom.
        setContextMenu({
          x: e.clientX,
          y: e.clientY,
          groupId: foundGroupId,
        });
        return;
      }

      // Fallthrough — empty-map right-click deselects.
      useMissionStore.getState().selectGroup(null as any);
      useMapStore.getState().setSelectedWpIndex(null);
      setContextMenu(null);
    });

    // Esc key to cancel modes
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        useMapStore.getState().setAddWaypointMode(false);
        useMapStore.getState().setMeasureMode(false);
        useMapStore.getState().setSelectedWpIndex(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);

    mapInstance.current = map;
    setMapReady(true);

    return () => {
      map.setTarget(undefined);
      mapInstance.current = null;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // Setup waypoint drag (raw pointer events — no OL interaction conflicts)
  useEffect(() => {
    const map = mapInstance.current;
    const route = layerRefs.current.route;
    if (!map || !route) return;

    // Clean up previous drag listeners
    if (dragCleanup.current) {
      dragCleanup.current();
      dragCleanup.current = null;
    }

    // Don't enable drag in add-waypoint or measure modes
    if (addWaypointMode || measureMode) return;

    const isEditLocked = (groupId: number): boolean => {
      const { adminMode: am } = useMapStore.getState();
      const { assignedGroup, groups } = useMissionStore.getState();
      const g = groups.find((gr) => gr.groupId === groupId);
      if (!g) return true;
      // Admin lock for non-player AI groups
      if (am && !isPlayerGroup(g)) return true;
      // Collaborative: if assigned to a specific group, lock all others
      if (assignedGroup && g.groupName !== assignedGroup) return true;
      return false;
    };
    dragCleanup.current = setupWaypointDrag(map, route, { onDragEnd: handleDragEnd, onDragStart: handleDragStart, isEditLocked });

    return () => {
      if (dragCleanup.current) {
        dragCleanup.current();
        dragCleanup.current = null;
      }
    };
    // IMPORTANT: do NOT depend on groups / selectedGroupId / viewMode here.
    // isEditLocked reads them fresh via getState() at drag time, and the
    // hit-test resolves the feature live on pointerdown — none are captured.
    // Listing `groups` re-ran this effect on every store update (e.g. the
    // server/SSE echo that lands ~3s after a drag), tearing down and
    // recreating the pointer listeners mid-drag — which reset the internal
    // `dragging` ref to null and left the waypoint stuck under the cursor.
     
  }, [handleDragEnd, handleDragStart, addWaypointMode, measureMode]);

  // Add waypoint mode toggle
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    if (interactionRefs.current.addDraw) {
      map.removeInteraction(interactionRefs.current.addDraw);
      interactionRefs.current.addDraw = null;
    }

    if (addWaypointMode) {
      const draw = createWaypointAdd(map, { onAdd: handleAddWaypoint });
      map.addInteraction(draw);
      interactionRefs.current.addDraw = draw;
    }
  }, [addWaypointMode, handleAddWaypoint]);

  // Measure mode toggle
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    if (interactionRefs.current.measureDraw) {
      map.removeInteraction(interactionRefs.current.measureDraw);
      interactionRefs.current.measureDraw = null;
    }
    if (interactionRefs.current.measureLayer) {
      map.removeLayer(interactionRefs.current.measureLayer);
      interactionRefs.current.measureLayer = null;
    }

    if (measureMode) {
      const { draw, layer } = createMeasureTool(map);
      map.addLayer(layer);
      map.addInteraction(draw);
      interactionRefs.current.measureDraw = draw;
      interactionRefs.current.measureLayer = layer;
    }
  }, [measureMode]);

  // v1.19.74 — collaborative highlight pen. Every participant can
  // draw; strokes save to the session immediately on pen-up and reach
  // every other client via the drawings_update SSE broadcast. The
  // wingman-flags-what-lead-missed tool.
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    if (interactionRefs.current.highlightDraw) {
      map.removeInteraction(interactionRefs.current.highlightDraw);
      interactionRefs.current.highlightDraw = null;
    }

    if (highlightMode) {
      const draw = createHighlightDraw(map, {
        onFinish: (coords) => {
          const { sessionId: sid, assignedGroup, role } = useMissionStore.getState();
          const author = assignedGroup
            || (role === 'mission_maker' ? 'HOST' : role === 'co_editor' ? 'CO-ED' : role.toUpperCase());
          const drawing = {
            id: `hl-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
            type: 'highlight' as const,
            name: '',
            color: highlightColorFor(author),
            visible: true,
            coords,
            author,
          };
          const store = useDrawingStore.getState();
          const next = [...store.drawings, drawing];
          store.loadDrawings(next);
          // Persist + broadcast. Errors logged, not surfaced — losing
          // one stroke is annoying but must never block the pen.
          if (sid) savePlannerDrawings(sid, next).catch((e) => console.warn('highlight save failed', e));
        },
      });
      map.addInteraction(draw);
      interactionRefs.current.highlightDraw = draw;
    }
  }, [highlightMode]);

  // Planner drawings — auto-generated from mission data
  const plannerDrawings = useDrawingStore((s) => s.drawings);

  // v1.19.74 — initial fetch of saved drawings (incl. highlights) on
  // session load. Without this, a wingman who joins AFTER the lead
  // highlighted something sees nothing until the next stroke triggers
  // an SSE update — DrawingsTab used to be the only fetcher and pilots
  // never open it. Only overwrites the store when the server actually
  // has drawings, so DrawingsTab's auto-generate flow stays intact.
  const drawingsFetchedRef = useRef(false);
  useEffect(() => {
    if (!sessionId || drawingsFetchedRef.current) return;
    drawingsFetchedRef.current = true;
    import('../api/client').then(({ getPlannerDrawings }) =>
      getPlannerDrawings(sessionId).then((saved) => {
        if (saved.length > 0) useDrawingStore.getState().loadDrawings(saved);
      }),
    ).catch(() => { /* non-fatal — SSE will catch us up on next change */ });
  }, [sessionId]);


  // Populate planner drawing layer
  useEffect(() => {
    if (layerRefs.current.plannerDrawing) {
      populatePlannerDrawingLayer(layerRefs.current.plannerDrawing, plannerDrawings);
    }
  }, [plannerDrawings]);

  // Fit map to content on initial load only
  const hasFitted = useRef(false);
  const role = useMissionStore((s) => s.role);
  useEffect(() => {
    if (!mapInstance.current || !theater || hasFitted.current) return;
    if (groups.length === 0) return; // wait for data

    // Collect all waypoint coords from visible groups
    const coords: [number, number][] = [];
    const visibleGrps = role === 'flight_lead' ? groups.filter((g) => g.coalition === 'blue') : groups;
    for (const g of visibleGrps) {
      for (const wp of g.waypoints) {
        if (wp.lat && wp.lon) coords.push([wp.lon, wp.lat]);
      }
    }

    if (coords.length > 1) {
      // Fit to waypoint extent
      const lons = coords.map((c) => c[0]);
      const lats = coords.map((c) => c[1]);
      const extent = boundingExtent([
        fromLonLat([Math.min(...lons), Math.min(...lats)]),
        fromLonLat([Math.max(...lons), Math.max(...lats)]),
      ]);
      mapInstance.current.getView().fit(extent, { padding: [60, 60, 60, 60], maxZoom: 12 });
    } else {
      // Fallback to theater center
      const center = THEATER_CENTERS[theater];
      if (center) {
        mapInstance.current.getView().setCenter(fromLonLat(center));
        mapInstance.current.getView().setZoom(7);
      }
    }
    hasFitted.current = true;
  }, [theater, groups, role]);

  // Filter data for flight leads — blue only, plus the
  // mission-maker-authored intel filter from useVisibilityStore
  // (v0.9.25). Mission makers themselves bypass both filters by
  // default and always see every group.
  //
  // The `previewAsFlightLead` toggle (v0.9.27) lets a mission
  // maker temporarily render their map exactly as a joined flight
  // lead would see it — same restrictive filter — to sanity-check
  // their visibility plan before flight leads join.
  const isFlightLead = role === 'flight_lead';
  const useFlightLeadView = isFlightLead || previewAsFlightLead;
  const hiddenForParticipants = useVisibilityStore((s) => s.hiddenForParticipants);
  const visibleUnits = useFlightLeadView
    ? units.filter((u) => u.coalition === 'blue' && !hiddenForParticipants.has(u.groupId))
    : units;
  const visibleGroups = useFlightLeadView
    ? groups.filter((g) => g.coalition === 'blue' && !hiddenForParticipants.has(g.groupId))
    : groups;
  // Threats: flight leads see none today (existing behaviour); the
  // preview-as-flight-lead toggle matches that. The new
  // ThreatRing.groupId field (v0.9.27) is in place for when we
  // eventually let participants see threats — at that point the
  // filter would drop hidden ones via groupId.
  // EW radar rings ride the same Threats layer (dashed, unfilled).
  const visibleThreats = useMemo(
    () => (useFlightLeadView ? [] : [...threats, ...ewRadars]),
    [useFlightLeadView, threats, ewRadars],
  );

  // Populate layers (re-filter when viewMode changes)
  useEffect(() => {
    if (layerRefs.current.unit) {
      // Pass the hidden-from-flight-leads set so the unit layer
      // can render a muted style on those markers (v0.9.29).
      // Only the mission-maker view shows them at all — flight
      // leads have already had them filtered out of visibleGroups
      // upstream — so this is a pure visual cue for the author.
      populateUnitLayer(
        layerRefs.current.unit, visibleUnits, visibleGroups,
        viewMode, hiddenGroupIds, unitCategoryFilter,
        useFlightLeadView ? new Set() : hiddenForParticipants,
      );
    }
  }, [visibleUnits, visibleGroups, viewMode, hiddenGroupIds, unitCategoryFilter, hiddenForParticipants, useFlightLeadView]);

  useEffect(() => {
    if (!layerRefs.current.route) return;
    // Skip route layer rebuild during active drag/add — would destroy the feature being interacted with
    if (isInteracting.current) {
      pendingRedraw.current = true;
      return;
    }
    populateRouteLayer(layerRefs.current.route, visibleGroups, selectedGroupId, viewMode, hiddenGroupIds, unitCategoryFilter);
    pendingRedraw.current = false;
  }, [visibleGroups, selectedGroupId, viewMode, hiddenGroupIds, unitCategoryFilter]);

  useEffect(() => {
    if (layerRefs.current.threat) populateThreatLayer(layerRefs.current.threat, visibleThreats, viewMode);
  }, [visibleThreats, viewMode]);

  useEffect(() => {
    if (layerRefs.current.airbase) populateAirbaseLayer(layerRefs.current.airbase, airbases);
  }, [airbases]);

  useEffect(() => {
    if (layerRefs.current.bullseye) populateBullseyeLayer(layerRefs.current.bullseye, overview?.bullseye);
  }, [overview?.bullseye]);

  useEffect(() => {
    if (layerRefs.current.drawing) populateDrawingLayer(layerRefs.current.drawing, drawings);
  }, [drawings]);

  useEffect(() => {
    if (layerRefs.current.triggerZone) populateTriggerZoneLayer(layerRefs.current.triggerZone, triggerZones, !!layers.triggerZones);
  }, [triggerZones, layers.triggerZones]);

  // Toggle overlay layer visibility
  useEffect(() => {
    if (layerRefs.current.unit) layerRefs.current.unit.setVisible(layers.units);
    if (layerRefs.current.route) layerRefs.current.route.setVisible(layers.routes);
    if (layerRefs.current.threat) layerRefs.current.threat.setVisible(layers.threats);
    if (layerRefs.current.airbase) layerRefs.current.airbase.setVisible(layers.airbases);
    if (layerRefs.current.bullseye) layerRefs.current.bullseye.setVisible(layers.bullseye !== false);
    if (layerRefs.current.drawing) layerRefs.current.drawing.setVisible(layers.drawings !== false);
    if (layerRefs.current.plannerDrawing) layerRefs.current.plannerDrawing.setVisible(layers.plannerDrawings !== false);
    const roads = layerRefs.current.dcsRoads;
    if (roads) {
      const on = layers.dcsRoads === true; // default OFF — opt-in overlay
      roads.setVisible(on);
      // Lazy: geometry is only fetched the first time the layer turns on.
      const theater = useMissionStore.getState().theater;
      if (on && theater) void loadTerrainRoads(roads, theater);
    }
  }, [layers]);

  // Toggle base map
  useEffect(() => {
    if (!baseLayers.current) return;
    const bm = layers.baseMap || 'dark';
    baseLayers.current.dark.setVisible(bm === 'dark');
    baseLayers.current.osm.setVisible(bm === 'osm');
    baseLayers.current.satellite.setVisible(bm === 'satellite');
    baseLayers.current.topo.setVisible(bm === 'topo');
  }, [layers]);

  // Switch street map language (swap OSM layer source)
  useEffect(() => {
    if (!baseLayers.current || !mapInstance.current) return;
    const lang = layers.mapLang || 'en';
    const oldOsm = baseLayers.current.osm;
    const wasVisible = oldOsm.getVisible();
    const newOsm = createOsmLayer(lang);
    newOsm.setVisible(wasVisible);
    mapInstance.current.getLayers().insertAt(1, newOsm); // osm is 2nd base layer
    mapInstance.current.removeLayer(oldOsm);
    baseLayers.current.osm = newOsm;
  }, [layers.mapLang]);

  // Fit to selected group
  useEffect(() => {
    if (!baseLayers.current || !mapInstance.current) return;
    const lang = layers.mapLang || 'en';
    const oldOsm = baseLayers.current.osm;
    const wasVisible = oldOsm.getVisible();
    const newOsm = createOsmLayer(lang);
    newOsm.setVisible(wasVisible);
    mapInstance.current.getLayers().insertAt(1, newOsm);
    mapInstance.current.removeLayer(oldOsm);
    baseLayers.current.osm = newOsm;
  }, [layers.mapLang]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <div ref={mapRef} style={{ width: '100%', height: '100%', position: 'relative', zIndex: 0 }} />
      <WeatherPanel coordRef={coordRef} />
      <LayerSwitcher />
      {mapReady && (
        <RoutePlayback
          getMap={getMap}
          groups={visibleGroups}
          threats={visibleThreats}
          missionStart={overview?.start_time ?? 0}
        />
      )}

      {/* Visibility context menu — opens when the mission maker
          right-clicks a unit marker. v0.9.28. */}
      {groupChooser && (
        <div style={{
          position: 'fixed', left: groupChooser.x, top: groupChooser.y,
          zIndex: 1000, background: '#1a1f28', border: '1px solid #4e5967',
          borderRadius: 6, padding: 4, minWidth: 160,
          boxShadow: '0 4px 16px rgba(0,0,0,0.5)',
        }}>
          <div style={{ fontSize: 10, color: '#8b95a2', padding: '2px 8px 4px',
                        textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            {groupChooser.options.length} groups here
          </div>
          {groupChooser.options.map((o) => (
            <button
              key={o.id}
              onClick={() => {
                selectGroup(o.id);
                setSelectedWpIndex(null);
                setGroupChooser(null);
              }}
              style={{
                display: 'block', width: '100%', textAlign: 'left',
                background: 'transparent', border: 'none', cursor: 'pointer',
                color: '#dfe3e9', fontSize: 13, padding: '5px 8px',
                fontFamily: 'inherit',
              }}
              onMouseEnter={(ev) => { ev.currentTarget.style.background = '#2b3440'; }}
              onMouseLeave={(ev) => { ev.currentTarget.style.background = 'transparent'; }}
            >
              {o.name}
            </button>
          ))}
        </div>
      )}
      {contextMenu && (
        <UnitContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          groupId={contextMenu.groupId}
          onClose={() => setContextMenu(null)}
        />
      )}

      {/* Instructional overlays */}
      {addWaypointMode && (
        <div style={{
          position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)',
          background: 'rgba(63, 185, 80, 0.15)', border: '1px solid #3fb950', borderRadius: 8,
          padding: '8px 20px', color: '#3fb950', fontSize: 13, fontWeight: 500, zIndex: 200,
          pointerEvents: 'none',
        }}>
          Click map to place waypoint &middot; Right-click anytime &middot; Esc to cancel
        </div>
      )}
      {measureMode && (
        <div style={{
          position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)',
          background: 'rgba(210, 153, 34, 0.15)', border: '1px solid #d29922', borderRadius: 8,
          padding: '8px 20px', color: '#d29922', fontSize: 13, fontWeight: 500, zIndex: 200,
          pointerEvents: 'none',
        }}>
          Click to measure &middot; Double-click to finish &middot; Esc to cancel
        </div>
      )}
      <DmpiPickBanner />

      <div
        id="map-tooltip"
        style={{
          display: 'none',
          position: 'absolute',
          background: 'rgba(20, 24, 31, 0.95)',
          border: '1px solid #37414f',
          borderRadius: 6,
          padding: '8px 12px',
          fontSize: 12,
          color: '#e4e8ed',
          pointerEvents: 'none',
          zIndex: 150,
          maxWidth: 380,
          whiteSpace: 'nowrap',
        }}
      />
    </div>
  );
}

/** Top-of-map banner shown when a DMPI is armed for click-to-place.
 *  Lives below MapContainer; reads pickingForId / dmpis from the
 *  store so it's a self-contained widget with no props. */
function DmpiPickBanner() {
  const pickingForId = useDmpiStore((s) => s.pickingForId);
  const dmpi = useDmpiStore((s) => {
    if (!s.pickingForId) return null;
    return s.dmpis.find((d) => d.id === s.pickingForId) ?? null;
  });
  const cancel = useDmpiStore((s) => s.cancelPicking);
  if (!pickingForId) return null;
  return (
    <div style={{
      position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)',
      background: 'rgba(74, 158, 255, 0.15)', border: '1px solid #4a9eff', borderRadius: 8,
      padding: '8px 20px', color: '#4a9eff', fontSize: 13, fontWeight: 500, zIndex: 200,
      display: 'flex', alignItems: 'center', gap: 14,
    }}>
      <span><Icon name="pin" /> Click anywhere to set coordinates for <strong>{dmpi?.name ?? '—'}</strong></span>
      <button
        onClick={cancel}
        style={{
          background: '#191e26', border: '1px solid #28303b', borderRadius: 4,
          color: '#9ba5b2', cursor: 'pointer', fontSize: 12, padding: '3px 10px',
          fontFamily: 'inherit',
        }}
      >
        Cancel
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Unit Context Menu — right-click visibility toggle (v0.9.28)         */
/* ------------------------------------------------------------------ */

interface UnitContextMenuProps {
  x: number;
  y: number;
  groupId: number;
  onClose: () => void;
}

function UnitContextMenu({ x, y, groupId, onClose }: UnitContextMenuProps) {
  const groups = useMissionStore((s) => s.groups);
  const hiddenSet = useVisibilityStore((s) => s.hiddenForParticipants);
  const toggle = useVisibilityStore((s) => s.toggle);

  const group = groups.find((g) => g.groupId === groupId);
  const isHidden = hiddenSet.has(groupId);

  // Outside-click + Escape both close the menu. The mousedown
  // capture-phase listener fires before the menu's own click
  // handlers, so a click on the toggle button still works.
  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && t.closest('[data-unit-context-menu]')) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  if (!group) return null;

  const handleToggle = () => {
    toggle(groupId);
    onClose();
  };

  // Clamp the menu inside the viewport so right-clicking near the
  // bottom or right edge doesn't push it off-screen.
  const menuWidth = 240;
  const menuHeight = 110;
  const clampedX = Math.min(x, window.innerWidth - menuWidth - 8);
  const clampedY = Math.min(y, window.innerHeight - menuHeight - 8);

  return (
    <div
      data-unit-context-menu
      style={{
        position: 'fixed',
        left: clampedX,
        top: clampedY,
        width: menuWidth,
        background: 'rgba(20, 24, 31, 0.97)',
        border: '1px solid #37414f',
        borderRadius: 8,
        boxShadow: '0 4px 16px rgba(0, 0, 0, 0.5)',
        zIndex: 5000,
        fontFamily: 'inherit',
        fontSize: 13,
        color: '#e4e8ed',
        overflow: 'hidden',
      }}
    >
      {/* Header — group name + side, so the user knows which
          unit they're acting on (right-click can be ambiguous on
          a dense map). */}
      <div
        style={{
          padding: '6px 10px',
          background: 'rgba(20, 40, 70, 0.4)',
          borderBottom: '1px solid #28303b',
          fontSize: 12,
          fontWeight: 600,
        }}
      >
        <div style={{ color: '#c1c8d1' }}>{group.groupName}</div>
        <div style={{ fontSize: 10, color: '#7d8795', textTransform: 'uppercase', letterSpacing: 0.5 }}>
          {group.coalition} · {group.category}
        </div>
      </div>

      {/* The actual action — toggle visibility for this group. */}
      <button
        onClick={handleToggle}
        style={{
          width: '100%',
          padding: '10px 12px',
          background: 'transparent',
          border: 'none',
          textAlign: 'left',
          color: isHidden ? '#3fb950' : '#d95050',
          cursor: 'pointer',
          fontSize: 13,
          fontFamily: 'inherit',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
        }}
        onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.04)'; }}
        onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
      >
        <span style={{ fontSize: 14 }}><Icon name={isHidden ? 'eye' : 'eye-off'} /></span>
        <span>{isHidden ? 'Show to flight leads' : 'Hide from flight leads'}</span>
      </button>
    </div>
  );
}
