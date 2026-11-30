import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import Feature from 'ol/Feature';
import Point from 'ol/geom/Point';
import { fromLonLat } from 'ol/proj';
import { Style, Fill, Stroke, RegularShape, Text } from 'ol/style';
import type { MissionUnit, MissionGroup } from '../../types/mission';
import type { ViewMode, UnitCategoryFilter } from '../../store/mapStore';
import { isPlayerGroup, isCarrierGroup } from '../../utils/groups';

const COALITION_COLORS: Record<string, string> = {
  blue: '#4a9eff',
  red: '#d95050',
  neutrals: '#c1c8d1',
};

const AIR_CATEGORIES = new Set(['plane', 'helicopter']);

export function createUnitLayer(): VectorLayer {
  return new VectorLayer({
    source: new VectorSource(),
    properties: { name: 'units' },
    zIndex: 30,
    // Labels on the route / unit / airbase / drawing layers share one
    // declutter group, so overlapping text is dropped instead of
    // overprinted. Icons are marked 'obstacle' so they always draw.
    declutter: 'labels',
  });
}

export function populateUnitLayer(
  layer: VectorLayer,
  _units: MissionUnit[],
  groups: MissionGroup[],
  viewMode: ViewMode = 'all',
  hiddenGroupIds: Set<number> = new Set(),
  // v0.9.24: replaces the old `showStatics: boolean` arg with the
  // full per-category filter. Callers without category awareness
  // can pass undefined to get the legacy "everything but statics"
  // behaviour.
  categoryFilter?: UnitCategoryFilter,
  // v0.9.29: groups the mission maker has marked hidden from
  // flight leads via useVisibilityStore. The render still draws
  // them on the mission-maker's map (they need to see what they
  // marked) but with a muted style so the user can spot intel
  // exposure at a glance without toggling preview-as-flight-lead.
  hiddenFromParticipants: Set<number> = new Set(),
): void {
  const source = layer.getSource()!;
  source.clear();

  let filteredGroups = groups;
  if (viewMode === 'blue') filteredGroups = groups.filter((g) => g.coalition === 'blue');
  else if (viewMode === 'red') filteredGroups = groups.filter((g) => g.coalition === 'red');
  else if (viewMode === 'players') filteredGroups = groups.filter((g) => isPlayerGroup(g));
  filteredGroups = filteredGroups.filter((g) => !hiddenGroupIds.has(g.groupId));
  // Per-category filter — drops groups whose category is set to false.
  // Default (filter undefined) keeps everything except statics, matching
  // pre-v0.9.24 behaviour.
  const effective: UnitCategoryFilter = categoryFilter ?? {
    plane: true, helicopter: true, vehicle: true, ship: true, static: false,
  };
  filteredGroups = filteredGroups.filter((g) => effective[g.category as keyof UnitCategoryFilter] !== false);


  // Deck-parked flights sit within metres of each other, so their labels
  // overprinted into an unreadable stack and only the topmost marker could
  // be clicked. Bucket labelled groups into ~250 m cells and give each a
  // stacking slot; the label offset climbs one line per slot so every name
  // stays legible. (v1.19.130)
  const labelSlot = new Map<number, number>();
  {
    const cellCount = new Map<string, number>();
    for (const group of filteredGroups) {
      const u = group.units.find((x) => x.lat && x.lon);
      if (!u) continue;
      if (!(isPlayerGroup(group) || isCarrierGroup(group))) continue;
      const cell = `${Math.round(u.lat! * 400)},${Math.round(u.lon! * 400)}`;
      const n = cellCount.get(cell) ?? 0;
      labelSlot.set(group.groupId, n);
      cellCount.set(cell, n + 1);
    }
  }

  for (const group of filteredGroups) {
    const firstUnit = group.units.find((u) => u.lat && u.lon);
    if (!firstUnit) continue;

    const isHiddenFromFLs = hiddenFromParticipants.has(group.groupId);
    const baseColor = COALITION_COLORS[group.coalition] || '#7d8795';
    // Muted appearance for hidden groups — translucent fill +
    // dashed gray stroke. Distinct enough to spot at a glance
    // but not so loud that it competes with the rest of the
    // tactical picture.
    const color = isHiddenFromFLs ? `${baseColor}66` : baseColor;
    const strokeColor = isHiddenFromFLs ? '#7d8795' : '#fff';
    const strokeDash = isHiddenFromFLs ? [3, 3] : undefined;
    const player = isPlayerGroup(group);
    const isAir = AIR_CATEGORIES.has(group.category);

    // Build unit roster for tooltip
    const unitList = group.units.map((u) => ({
      name: u.name,
      type: u.type,
      skill: u.skill,
    }));

    const feature = new Feature({
      geometry: new Point(fromLonLat([firstUnit.lon!, firstUnit.lat!])),
      groupId: group.groupId,
      unit: {
        name: group.groupName,
        unitList,
        category: group.category,
        coalition: group.coalition,
        country: group.country || '',
        groupName: group.groupName,
        task: group.task,
        isPlayer: player,
      },
      featureType: 'unit',
    });

    // Only label player groups and carrier groups
    const carrier = isCarrierGroup(group);
    const showLabel = player || carrier;

    // Prepend a 🚫 prefix to the label when the group is hidden
    // from participants — only fires for already-labelled groups
    // (player flights + carriers) so the map doesn't get noisy.
    const labelText = (showLabel ? group.groupName.slice(0, 22) : '');
    const finalLabelText = isHiddenFromFLs && labelText ? `🚫 ${labelText}` : labelText;
    const label = showLabel
      ? new Text({
          text: finalLabelText,
          // Co-located groups stack upward one line per slot instead of
          // overprinting.
          offsetY: -18 - (labelSlot.get(group.groupId) ?? 0) * 14,
          // Only player + carrier groups get labels and co-located ones are
          // already stacked above, so always draw them and make other
          // labels give way.
          declutterMode: 'obstacle',
          font: `${player ? 'bold 13px' : '12px'} sans-serif`,
          fill: new Fill({
            color: isHiddenFromFLs
              ? 'rgba(155, 165, 178, 0.85)'
              : (player ? '#fff' : 'rgba(255,255,255,0.8)'),
          }),
          stroke: new Stroke({ color: '#000', width: 2.5 }),
        })
      : undefined;

    if (isAir) {
      // Air groups: upward triangle (like a plane silhouette)
      feature.setStyle(new Style({
        image: new RegularShape({
          points: 3,
          radius: player ? 10 : 8,
          angle: 0, // points up
          declutterMode: 'obstacle',
          fill: new Fill({ color }),
          stroke: new Stroke({
            color: strokeColor,
            width: player ? 2 : 1,
            lineDash: strokeDash,
          }),
        }),
        text: label,
      }));
    } else {
      // Ground/ship/static: rectangle
      feature.setStyle(new Style({
        image: new RegularShape({
          points: 4,
          radius: 10,
          radius2: 7,
          angle: 0,
          declutterMode: 'obstacle',
          fill: new Fill({ color }),
          stroke: new Stroke({
            color: strokeColor,
            width: 1.5,
            lineDash: strokeDash,
          }),
        }),
        text: label,
      }));
    }

    feature.setId(`group-${group.groupId}`);
    source.addFeature(feature);
  }
}
