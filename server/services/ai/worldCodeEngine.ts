import { Type } from '@google/genai';
import type {
  AIModelTier,
  AIProviderId,
  AssetSearchResult,
  GamePlan,
  GameWorldData,
  ProjectRecord,
  PromptAnalysis,
  SceneObjectSpec,
  World2DConfig,
} from '../../../src/types/game.ts';
import { buildModularProjectFiles } from '../../templates/starterTemplates.ts';
import { extractJsonObject, getActiveLLMProvider } from './providers/geminiProvider.ts';

const CATEGORY_KEYWORDS: Record<string, string[]> = {
  vehicle: ['car', 'sedan', 'sports', 'coupe', 'suv', 'rally', 'superb', 'skoda', 'vehicle', 'supercar'],
  traffic_car: ['sedan', 'car', 'taxi', 'cab', 'hatchback', 'suv', 'vehicle', 'skoda'],
  auto_rickshaw: ['rickshaw', 'auto_rickshaw', 'tuk', 'tuktuk', 'three-wheeler', 'autorickshaw'],
  skyscraper: ['skyscraper', 'tower', 'highrise', 'office building', 'tall building'],
  building: ['building', 'apartment', 'complex', 'mall', 'store', 'city block', 'architecture'],
  village_house: ['village', 'house', 'cottage', 'hut', 'home', 'dwelling'],
  tree: ['tree', 'palm', 'coconut', 'foliage', 'banyan', 'neem'],
  flyover: ['flyover', 'overpass', 'bridge', 'viaduct', 'highway'],
  streetlight: ['streetlight', 'street lamp', 'lamp post', 'light pole'],
  road_prop: ['barrier', 'cone', 'sign', 'prop', 'bench'],
};

function isDownloadedAsset(asset: AssetSearchResult): boolean {
  return Boolean(asset.importedLocalUrl || asset.modelUrl);
}

function assetMatchesCategory(
  asset: AssetSearchResult,
  category: SceneObjectSpec['category']
): number {
  let score = 0;
  if (asset.targetCategory === category) score += 100;
  if (asset.category.toLowerCase() === category.toLowerCase()) score += 80;

  const hay = `${asset.name} ${asset.category} ${asset.description || ''}`.toLowerCase();
  if (category === 'vehicle' || category === 'traffic_car') {
    if (hay.includes('rickshaw') || hay.includes('tuk')) return -1;
  }

  const keywords = CATEGORY_KEYWORDS[category] || [category.replace('_', ' ')];
  for (const kw of keywords) {
    if (hay.includes(kw)) score += 25;
  }

  // Fallback compatibility between traffic_car <-> vehicle and skyscraper <-> building
  if (score === 0 && category === 'traffic_car' && asset.targetCategory === 'vehicle') score += 45;
  if (score === 0 && category === 'vehicle' && asset.targetCategory === 'traffic_car') score += 45;
  if (score === 0 && category === 'building' && asset.targetCategory === 'skyscraper') score += 20;

  return score;
}

export function findBestAssetForCategory(
  assets: AssetSearchResult[],
  category: SceneObjectSpec['category']
): AssetSearchResult | undefined {
  if (!assets || assets.length === 0) return undefined;

  const scored = assets
    .map((asset) => {
      const catScore = assetMatchesCategory(asset, category);
      if (catScore <= 0) return { asset, totalScore: -1 };
      let bonus = 0;
      if (asset.provider === 'blender_upload' && isDownloadedAsset(asset)) bonus += 60;
      else if (asset.provider === 'sketchfab' && isDownloadedAsset(asset)) bonus += 50;
      else if (asset.provider === 'procedural') bonus += 10;
      return { asset, totalScore: catScore + bonus };
    })
    .filter((entry) => entry.totalScore > 0)
    .sort((a, b) => b.totalScore - a.totalScore);

  return scored[0]?.asset;
}

export function applyHydratedAssetsToProject(
  project: ProjectRecord,
  hydratedAssets: AssetSearchResult[]
): ProjectRecord {
  const vehicleAsset = findBestAssetForCategory(hydratedAssets, 'vehicle');
  const nextPlayer = {
    ...project.plan.player,
    ...(vehicleAsset && isDownloadedAsset(vehicleAsset)
      ? {
          assetUrl: vehicleAsset.importedLocalUrl || vehicleAsset.modelUrl,
          assetName: vehicleAsset.name,
          assetAttribution: vehicleAsset.author,
          assetLicense: vehicleAsset.license,
        }
      : {}),
  };

  const nextPlan: GamePlan = {
    ...project.plan,
    player: nextPlayer,
  };

  const nextObjects = project.world.objects.map((obj) => {
    const byId = obj.assetRef?.assetId
      ? hydratedAssets.find((a) => a.id === obj.assetRef?.assetId && isDownloadedAsset(a))
      : undefined;
    const matched = byId || findBestAssetForCategory(hydratedAssets, obj.category);
    if (!matched) return obj;
    const resolvedUrl = matched.importedLocalUrl || matched.modelUrl;
    return {
      ...obj,
      assetRef: {
        provider: matched.provider,
        assetId: matched.id,
        name: matched.name,
        url: resolvedUrl,
        license: matched.license,
        attribution: matched.author,
        loadedStatus: resolvedUrl ? ('glb_loaded' as const) : ('procedural_ready' as const),
      },
    };
  });

  const nextWorld: GameWorldData = {
    ...project.world,
    objects: nextObjects,
  };

  return {
    ...project,
    plan: nextPlan,
    world: nextWorld,
    assetsUsed: hydratedAssets,
    files: buildModularProjectFiles(nextPlan, nextWorld),
    updatedAt: new Date().toISOString(),
  };
}

function normalizeWorld2D(raw: Partial<World2DConfig> | null | undefined, plan: GamePlan): World2DConfig {
  const validSubgenres = new Set(['platformer', 'endless_runner', 'top_down_racer', 'arcade']);
  const subgenre = (validSubgenres.has(String(raw?.subgenre || ''))
    ? raw?.subgenre
    : 'platformer') as World2DConfig['subgenre'];

  const rawPlatforms = Array.isArray(raw?.platforms) ? raw.platforms : [];
  const platforms = rawPlatforms
    .filter((p) => p && typeof p === 'object')
    .map((p) => ({
      x: Number.isFinite(Number(p.x)) ? Number(p.x) : 200,
      y: Number.isFinite(Number(p.y)) ? Number(p.y) : 340,
      w: Math.max(24, Number(p.w) || 140),
      h: Math.max(12, Number(p.h) || 24),
      kind: (p.kind === 'moving' || p.kind === 'hazard' ? p.kind : 'solid') as 'solid' | 'moving' | 'hazard',
    }));

  const default2dPlatforms: World2DConfig['platforms'] = [
    { x: 0, y: 420, w: 1950, h: 44, kind: 'solid' },
    { x: 240, y: 335, w: 170, h: 22, kind: 'solid' },
    { x: 460, y: 270, w: 150, h: 22, kind: 'moving' },
    { x: 670, y: 398, w: 90, h: 22, kind: 'hazard' },
    { x: 790, y: 230, w: 170, h: 22, kind: 'solid' },
    { x: 1020, y: 300, w: 150, h: 22, kind: 'moving' },
    { x: 1220, y: 398, w: 85, h: 22, kind: 'hazard' },
    { x: 1330, y: 240, w: 185, h: 22, kind: 'solid' },
    { x: 1560, y: 185, w: 160, h: 22, kind: 'moving' },
    { x: 1730, y: 290, w: 180, h: 24, kind: 'solid' },
  ];
  for (const dp of default2dPlatforms) {
    if (platforms.length >= 9) break;
    platforms.push(dp);
  }

  const rawCollectibles = Array.isArray(raw?.collectibles) ? raw.collectibles : [];
  const collectibles = rawCollectibles
    .filter((c) => c && typeof c === 'object')
    .map((c, idx) => ({
      id: String(c.id || `coin_${idx + 1}`),
      x: Number.isFinite(Number(c.x)) ? Number(c.x) : 220 + idx * 140,
      y: Number.isFinite(Number(c.y)) ? Number(c.y) : 250,
      value: Math.max(10, Number(c.value) || 50),
    }));

  const defaultOrbs: World2DConfig['collectibles'] = [
    { id: 'orb_1', x: 310, y: 290, value: 50 },
    { id: 'orb_2', x: 520, y: 220, value: 100 },
    { id: 'orb_3', x: 860, y: 180, value: 100 },
    { id: 'orb_4', x: 1090, y: 250, value: 150 },
    { id: 'orb_5', x: 1410, y: 190, value: 150 },
    { id: 'orb_6', x: 1630, y: 135, value: 250 },
    { id: 'orb_7', x: 1810, y: 240, value: 300 },
  ];
  for (const orb of defaultOrbs) {
    if (collectibles.length >= 7) break;
    collectibles.push(orb);
  }

  return {
    subgenre,
    gravity: Number.isFinite(Number(raw?.gravity)) ? Number(raw?.gravity) : 880,
    scrollSpeed: Number.isFinite(Number(raw?.scrollSpeed)) ? Number(raw?.scrollSpeed) : 240,
    skyTopColor: String(raw?.skyTopColor || '#090d1f'),
    skyBottomColor: String(raw?.skyBottomColor || '#1e1b4b'),
    groundColor: String(raw?.groundColor || '#1e293b'),
    accentColor: String(raw?.accentColor || plan.player?.accentColor || '#38bdf8'),
    playerColor: String(raw?.playerColor || plan.player?.color || '#f43f5e'),
    platforms,
    collectibles,
  };
}

export function sanitizeWorldGeometry(world: Partial<GameWorldData>, plan: GamePlan): GameWorldData {
  // Ensure player spawn corridor around (0,0,0) -> (0,0,42) is never blocked by static buildings
  const spawn = plan.player?.spawnPosition || { x: 0, y: 0, z: 36 };
  const rawObjects = Array.isArray(world.objects) ? world.objects : [];
  const cleanedObjects: SceneObjectSpec[] = rawObjects
    .filter((obj): obj is SceneObjectSpec => Boolean(obj && typeof obj === 'object'))
    .map((obj, idx) => {
      const id = obj.id || `obj_${idx}_${Date.now().toString(36)}`;
      let x = Number.isFinite(Number(obj.position?.x)) ? Number(obj.position.x) : 0;
      const y = Number.isFinite(Number(obj.position?.y)) ? Number(obj.position.y) : 0;
      let z = Number.isFinite(Number(obj.position?.z)) ? Number(obj.position.z) : 0;

      // Keep tall buildings off the primary NS & EW road corridors (|x| < 16 or |z| < 14)
      if (
        obj.category === 'skyscraper' ||
        obj.category === 'building' ||
        obj.category === 'village_house'
      ) {
        if (Math.abs(x) < 20) x = x >= 0 ? 28 + (idx % 3) * 14 : -28 - (idx % 3) * 14;
        if (Math.abs(z) < 16) z = z >= 0 ? 24 + (idx % 3) * 12 : -24 - (idx % 3) * 12;
      }

      // Keep trees & boulders slightly clear of exact asphalt centerlines
      if ((obj.category === 'tree' || obj.category === 'terrain_feature') && Math.abs(x) < 13 && Math.abs(z) < 13) {
        x = x >= 0 ? 16 : -16;
      }

      // Never place obstacle right on player spawn
      if (Math.hypot(x - spawn.x, z - spawn.z) < 8 && obj.category !== 'flyover') {
        x += 18;
      }

      const isVehicle =
        obj.category === 'vehicle' ||
        obj.category === 'traffic_car' ||
        obj.category === 'auto_rickshaw';
      const rawSx = Number.isFinite(Number(obj.scale?.x)) ? Number(obj.scale.x) : 1;
      const rawSy = Number.isFinite(Number(obj.scale?.y)) ? Number(obj.scale.y) : 1;
      const rawSz = Number.isFinite(Number(obj.scale?.z)) ? Number(obj.scale.z) : 1;
      const cleanScale = isVehicle
        ? {
            x: rawSx > 1.7 ? 1 : Math.max(0.75, rawSx),
            y: rawSy > 1.7 ? 1 : Math.max(0.75, rawSy),
            z: rawSz > 1.7 ? 1 : Math.max(0.75, rawSz),
          }
        : {
            x: Math.max(0.2, rawSx),
            y: Math.max(0.2, rawSy),
            z: Math.max(0.2, rawSz),
          };

      return {
        ...obj,
        id,
        name: obj.name || `${obj.category || 'object'}_${idx + 1}`,
        category: obj.category || 'building',
        position: { x, y, z },
        rotation: {
          x: Number(obj.rotation?.x ?? 0) || 0,
          y: Number(obj.rotation?.y ?? 0) || 0,
          z: Number(obj.rotation?.z ?? 0) || 0,
        },
        scale: cleanScale,
        material: {
          color: obj.material?.color || '#64748b',
          roughness: Number.isFinite(Number(obj.material?.roughness)) ? Number(obj.material.roughness) : 0.65,
          metalness: Number.isFinite(Number(obj.material?.metalness)) ? Number(obj.material.metalness) : 0.25,
          emissive: obj.material?.emissive,
          emissiveIntensity: obj.material?.emissiveIntensity,
        },
        physics: {
          collider: obj.physics?.collider || 'box',
          isStatic: obj.physics?.isStatic ?? true,
          mass: Number(obj.physics?.mass ?? 0) || 0,
        },
      };
    });

  if (plan.dimension !== '2d' && cleanedObjects.length === 0) {
    cleanedObjects.push(
      {
        id: 'fallback_tower_1',
        name: 'Glass Tower Left',
        category: 'skyscraper',
        position: { x: -34, y: 0, z: -28 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        material: { color: '#334155', roughness: 0.35, metalness: 0.6 },
        physics: { collider: 'box', isStatic: true, mass: 0 },
      },
      {
        id: 'fallback_tower_2',
        name: 'Glass Tower Right',
        category: 'skyscraper',
        position: { x: 34, y: 0, z: -32 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        material: { color: '#475569', roughness: 0.4, metalness: 0.5 },
        physics: { collider: 'box', isStatic: true, mass: 0 },
      },
      {
        id: 'fallback_tree_1',
        name: 'Roadside Palm',
        category: 'tree',
        position: { x: 16, y: 0, z: 12 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        material: { color: '#15803d', roughness: 0.85, metalness: 0.05 },
        physics: { collider: 'box', isStatic: true, mass: 0 },
      }
    );
  }

  const rawTerrain = (world.terrain || {}) as Partial<GameWorldData['terrain']>;
  const terrain: GameWorldData['terrain'] = {
    size: Number(rawTerrain.size) || 460,
    segments: Math.max(1, Number(rawTerrain.segments) || 36),
    maxElevation: Number(rawTerrain.maxElevation) || 12,
    seed: Number(rawTerrain.seed) || 17,
    groundColor: String(rawTerrain.groundColor || '#1e293b'),
    hillColor: String(rawTerrain.hillColor || '#334155'),
    roadAsphaltColor: String(rawTerrain.roadAsphaltColor || '#111827'),
    hasMountains: Boolean(rawTerrain.hasMountains ?? true),
    hasWater: Boolean(rawTerrain.hasWater ?? false),
    waterLevel: Number(rawTerrain.waterLevel ?? -1.5),
  };

  const rawRoads = Array.isArray(world.roads) ? world.roads : [];
  const roads: GameWorldData['roads'] =
    rawRoads.length > 0
      ? rawRoads.map((r, i) => ({
          id: r?.id || `road_${i + 1}`,
          name: r?.name || `Avenue ${i + 1}`,
          start: {
            x: Number(r?.start?.x ?? 0),
            y: Number(r?.start?.y ?? 0),
            z: Number(r?.start?.z ?? -180),
          },
          end: {
            x: Number(r?.end?.x ?? 0),
            y: Number(r?.end?.y ?? 0),
            z: Number(r?.end?.z ?? 180),
          },
          width: Math.max(6, Number(r?.width) || 14),
          lanes: Math.max(1, Number(r?.lanes) || 2),
          elevated: Boolean(r?.elevated),
          elevationHeight: Number(r?.elevationHeight ?? 0),
          hasStreetlights: r?.hasStreetlights ?? true,
        }))
      : plan.dimension === '3d'
        ? [
            {
              id: 'road_ns',
              name: 'Central North-South Highway',
              start: { x: 0, y: 0, z: -180 },
              end: { x: 0, y: 0, z: 180 },
              width: 14,
              lanes: 2,
              elevated: false,
              elevationHeight: 0,
              hasStreetlights: true,
            },
            {
              id: 'road_ew',
              name: 'Cross Boulevard',
              start: { x: -180, y: 0, z: 0 },
              end: { x: 180, y: 0, z: 0 },
              width: 12,
              lanes: 2,
              elevated: false,
              elevationHeight: 0,
              hasStreetlights: true,
            },
          ]
        : [];

  const rawAtmos = (world.atmosphere || {}) as Partial<GameWorldData['atmosphere']>;
  const atmosphere: GameWorldData['atmosphere'] = {
    timeOfDay: rawAtmos.timeOfDay || 'golden_hour',
    sunElevation: Number.isFinite(Number(rawAtmos.sunElevation)) ? Number(rawAtmos.sunElevation) : 26,
    dayNightCycleEnabled: Boolean(rawAtmos.dayNightCycleEnabled),
    dayNightSpeed: Number(rawAtmos.dayNightSpeed ?? 0.25),
    weather: rawAtmos.weather || 'clear',
    rainIntensity: Number(rawAtmos.rainIntensity ?? 0),
    fogDensity: Number(rawAtmos.fogDensity ?? 0.0022),
    skyColor: String(rawAtmos.skyColor || '#1e3a5f'),
    horizonColor: String(rawAtmos.horizonColor || '#f97316'),
    ambientIntensity: Number.isFinite(Number(rawAtmos.ambientIntensity)) ? Number(rawAtmos.ambientIntensity) : 0.75,
    sunIntensity: Number.isFinite(Number(rawAtmos.sunIntensity)) ? Number(rawAtmos.sunIntensity) : 1.4,
  };

  return {
    terrain,
    roads,
    atmosphere,
    objects: cleanedObjects,
    trafficCount: Math.max(0, Math.min(24, Number(world.trafficCount ?? (plan.dimension === '3d' ? 8 : 0)) || 0)),
    world2d: world.world2d ? normalizeWorld2D(world.world2d, plan) : undefined,
  };
}

/**
 * Guarantees every AI-generated 3D world feels dense, cinematic, and genuinely playable
 * with proper street lighting, multi-block skyline, foliage groves, collectibles, and road loops.
 */
export function enrichGeneratedWorld(
  world: GameWorldData,
  plan: GamePlan,
  analysis: PromptAnalysis
): GameWorldData {
  if (plan.dimension === '2d') return world;

  const objects = [...world.objects];
  const roads = [...world.roads];
  const existingIds = new Set(objects.map((o) => o.id));
  const themeText = `${analysis.environmentTheme} ${analysis.genre} ${plan.title} ${plan.description}`.toLowerCase();

  const isSnow =
    analysis.weatherRequested === 'snow' ||
    /snow|winter|arctic|glacier|blizzard|ice|frozen|alps|himalaya/i.test(themeText);
  const isDesert =
    /desert|canyon|sand|dune|mars|sahara|rajasthan|arid|outback|baja/i.test(themeText);
  const isCyber =
    /cyber|neon|sci[- ]?fi|futuristic|synth|tokyo|night city/i.test(themeText);
  const isCoastal =
    /coast|beach|island|ocean|sea|mumbai|marine|harbor|port|tropical/i.test(themeText);
  const isAlpineOrForest =
    /alpine|mountain|forest|jungle|valley|wood|village|hill|offroad|rally/i.test(themeText);
  const isUrban =
    isCyber ||
    /city|metro|urban|mumbai|tokyo|highway|street|drive|drift|downtown/i.test(themeText);

  const weather =
    world.atmosphere.weather === 'clear' && analysis.weatherRequested !== 'clear'
      ? analysis.weatherRequested
      : world.atmosphere.weather;
  const timeOfDay =
    world.atmosphere.timeOfDay === 'golden_hour' && analysis.timeOfDayRequested !== 'golden_hour'
      ? analysis.timeOfDayRequested
      : world.atmosphere.timeOfDay;

  const nextTerrain: GameWorldData['terrain'] = {
    ...world.terrain,
    segments: Math.max(40, world.terrain.segments || 40),
  };
  const nextAtmosphere: GameWorldData['atmosphere'] = {
    ...world.atmosphere,
    weather,
    timeOfDay,
  };

  if (nextAtmosphere.weather === 'rain' || nextAtmosphere.weather === 'monsoon') {
    nextAtmosphere.rainIntensity = Math.max(
      nextAtmosphere.rainIntensity || 0,
      nextAtmosphere.weather === 'monsoon' ? 0.92 : 0.7
    );
  }
  if (nextAtmosphere.weather === 'snow') {
    nextAtmosphere.rainIntensity = 0;
    nextAtmosphere.fogDensity = Math.max(nextAtmosphere.fogDensity || 0, 0.0042);
  }

  const hasDefaultGround = world.terrain.groundColor === '#1e293b';
  const hasDefaultSky = world.atmosphere.skyColor === '#1e3a5f';

  if (isSnow) {
    if (hasDefaultGround) {
      nextTerrain.groundColor = '#cbd5e1';
      nextTerrain.hillColor = '#94a3b8';
      nextTerrain.roadAsphaltColor = '#334155';
    }
    nextTerrain.hasMountains = true;
    nextTerrain.maxElevation = Math.max(nextTerrain.maxElevation || 12, 34);
    if (hasDefaultSky) {
      nextAtmosphere.skyColor = timeOfDay === 'night' ? '#0b132b' : '#64748b';
      nextAtmosphere.horizonColor = timeOfDay === 'night' ? '#334155' : '#e2e8f0';
    }
  } else if (isDesert) {
    if (hasDefaultGround) {
      nextTerrain.groundColor = '#b45309';
      nextTerrain.hillColor = '#78350f';
      nextTerrain.roadAsphaltColor = '#292524';
    }
    nextTerrain.hasMountains = true;
    nextTerrain.maxElevation = Math.max(nextTerrain.maxElevation || 12, 28);
    if (hasDefaultSky) {
      nextAtmosphere.skyColor = timeOfDay === 'night' ? '#0f172a' : '#0284c7';
      nextAtmosphere.horizonColor = timeOfDay === 'night' ? '#312e81' : '#f59e0b';
    }
  } else if (isCyber) {
    if (hasDefaultGround) {
      nextTerrain.groundColor = '#0f172a';
      nextTerrain.hillColor = '#1e293b';
      nextTerrain.roadAsphaltColor = '#090d16';
    }
    if (hasDefaultSky) {
      nextAtmosphere.skyColor = '#070417';
      nextAtmosphere.horizonColor = '#7c3aed';
    }
  } else if (isCoastal) {
    if (hasDefaultGround) {
      nextTerrain.groundColor = '#1f3a2e';
      nextTerrain.hillColor = '#334155';
    }
    nextTerrain.hasWater = true;
    nextTerrain.waterLevel = -1.35;
    nextTerrain.hasMountains = true;
    nextTerrain.maxElevation = Math.max(nextTerrain.maxElevation || 12, 22);
    if (hasDefaultSky) {
      nextAtmosphere.skyColor = timeOfDay === 'night' ? '#081024' : '#0369a1';
      nextAtmosphere.horizonColor = timeOfDay === 'night' ? '#1e3a8a' : '#38bdf8';
    }
  } else if (isAlpineOrForest) {
    if (hasDefaultGround) {
      nextTerrain.groundColor = '#1b3b28';
      nextTerrain.hillColor = '#3f4d43';
    }
    nextTerrain.hasMountains = true;
    nextTerrain.maxElevation = Math.max(nextTerrain.maxElevation || 12, 30);
    if (hasDefaultSky) {
      nextAtmosphere.skyColor = timeOfDay === 'night' ? '#091122' : '#0ea5e9';
      nextAtmosphere.horizonColor = timeOfDay === 'night' ? '#1e293b' : '#bae6fd';
    }
  }

  // Add outer scenic avenue loops if only cross streets exist
  if (roads.length < 4) {
    const extraRoads: GameWorldData['roads'] = [
      {
        id: 'road_west_avenue',
        name: 'West Skyline Parkway',
        start: { x: -92, y: 0, z: -175 },
        end: { x: -92, y: 0, z: 175 },
        width: 11,
        lanes: 2,
        elevated: false,
        elevationHeight: 0,
        hasStreetlights: true,
      },
      {
        id: 'road_east_avenue',
        name: 'East Horizon Boulevard',
        start: { x: 92, y: 0, z: -175 },
        end: { x: 92, y: 0, z: 175 },
        width: 11,
        lanes: 2,
        elevated: false,
        elevationHeight: 0,
        hasStreetlights: true,
      },
    ];
    for (const r of extraRoads) {
      if (!roads.some((existing) => existing.id === r.id)) {
        roads.push(r);
      }
    }
  }

  // Ensure crisp architectural density along blocks clear of roadways
  const structureCount = objects.filter(
    (o) => o.category === 'skyscraper' || o.category === 'building' || o.category === 'village_house'
  ).length;
  if (structureCount < 14) {
    const palette = isDesert
      ? ['#d6d3d1', '#b45309', '#a8a29e', '#92400e']
      : isSnow
        ? ['#cbd5e1', '#94a3b8', '#64748b', '#475569']
        : timeOfDay === 'night' || isCyber
          ? ['#0f172a', '#1e293b', '#172554', '#1e1b4b']
          : ['#1e293b', '#334155', '#475569', '#273549'];
    const emissiveAccents = isCyber
      ? ['#38bdf8', '#f43f5e', '#a855f7', '#22d3ee']
      : ['#f59e0b', '#38bdf8', '#fbbf24', '#f97316'];
    const slots = [
      { x: -38, z: -48 },
      { x: 38, z: -48 },
      { x: -42, z: -96 },
      { x: 42, z: -96 },
      { x: -38, z: 48 },
      { x: 38, z: 48 },
      { x: -46, z: 98 },
      { x: 46, z: 98 },
      { x: -64, z: -64 },
      { x: 64, z: -64 },
      { x: -66, z: 62 },
      { x: 66, z: 62 },
      { x: -118, z: -42 },
      { x: 118, z: -42 },
      { x: -118, z: 44 },
      { x: 118, z: 44 },
    ];
    slots.forEach((pos, idx) => {
      if (
        objects.filter(
          (o) => o.category === 'skyscraper' || o.category === 'building' || o.category === 'village_house'
        ).length >= 16
      ) {
        return;
      }
      const tooClose = objects.some((o) => Math.hypot(o.position.x - pos.x, o.position.z - pos.z) < 16);
      if (tooClose) return;
      const cat: SceneObjectSpec['category'] =
        (isDesert || isSnow || isAlpineOrForest) && !isUrban
          ? idx % 3 === 0
            ? 'village_house'
            : 'building'
          : idx % 2 === 0
          ? 'skyscraper'
          : 'building';
      const id = `ultra_struct_${idx}`;
      if (existingIds.has(id)) return;
      existingIds.add(id);
      objects.push({
        id,
        name:
          cat === 'skyscraper'
            ? `Skyline Tower ${idx + 1}`
            : cat === 'village_house'
              ? `Outpost Lodge ${idx + 1}`
              : `Commercial Plaza ${idx + 1}`,
        category: cat,
        position: { x: pos.x, y: 0, z: pos.z },
        rotation: { x: 0, y: (idx % 4) * (Math.PI / 2), z: 0 },
        scale: {
          x: 0.95 + (idx % 3) * 0.14,
          y: 0.9 + ((idx * 3) % 5) * 0.22,
          z: 0.95 + ((idx + 1) % 3) * 0.14,
        },
        material: {
          color: palette[idx % palette.length],
          roughness: isDesert || isSnow ? 0.62 : 0.28,
          metalness: isDesert ? 0.15 : 0.68,
          emissive: emissiveAccents[idx % emissiveAccents.length],
          emissiveIntensity: timeOfDay === 'night' || isCyber ? 0.72 : 0.28,
        },
        physics: { collider: 'box', isStatic: true, mass: 0 },
      });
    });
  }

  // Ensure roadside streetlights along primary avenues
  const lampCount = objects.filter((o) => o.category === 'streetlight').length;
  if (lampCount < 8) {
    [-135, -95, -55, -22, 22, 55, 95, 135].forEach((zPos, i) => {
      const side = i % 2 === 0 ? -9.5 : 9.5;
      const id = `ultra_lamp_${i}`;
      if (existingIds.has(id)) return;
      existingIds.add(id);
      objects.push({
        id,
        name: `Avenue Streetlight ${i + 1}`,
        category: 'streetlight',
        position: { x: side, y: 0, z: zPos },
        rotation: { x: 0, y: side < 0 ? 0 : Math.PI, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        material: { color: '#94a3b8', roughness: 0.28, metalness: 0.82 },
        physics: { collider: 'none', isStatic: true, mass: 0 },
      });
    });
  }

  // Ensure roadside reflective highway barriers along primary corridor
  if (objects.filter((o) => o.category === 'road_prop').length < 4) {
    [
      { x: -9.2, z: -42 },
      { x: 9.2, z: -42 },
      { x: -9.2, z: -98 },
      { x: 9.2, z: -98 },
      { x: -9.2, z: 68 },
      { x: 9.2, z: 68 },
    ].forEach((pos, i) => {
      const id = `ultra_barrier_${i}`;
      if (existingIds.has(id)) return;
      existingIds.add(id);
      objects.push({
        id,
        name: `Highway Guardrail ${i + 1}`,
        category: 'road_prop',
        position: { x: pos.x, y: 0, z: pos.z },
        rotation: { x: 0, y: Math.PI / 2, z: 0 },
        scale: { x: 1.2, y: 0.9, z: 0.9 },
        material: { color: '#cbd5e1', roughness: 0.65, metalness: 0.35 },
        physics: { collider: 'box', isStatic: true, mass: 0 },
      });
    });
  }

  // Ensure elevated flyover landmark on urban/highway worlds
  if (isUrban && !objects.some((o) => o.category === 'flyover')) {
    objects.push({
      id: 'ultra_flyover_landmark',
      name: 'Metropolis Elevated Overpass',
      category: 'flyover',
      position: { x: 0, y: 0, z: -26 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      material: { color: '#64748b', roughness: 0.82, metalness: 0.12 },
      physics: { collider: 'box', isStatic: true, mass: 0 },
    });
  }

  // Ensure biome-faithful trees lining roadsides and hills
  const treeCount = objects.filter((o) => o.category === 'tree').length;
  if (treeCount < 10) {
    const treePositions = [
      { x: -16, z: -110 },
      { x: 16, z: -110 },
      { x: -16, z: -60 },
      { x: 16, z: -60 },
      { x: -16, z: 22 },
      { x: 16, z: 22 },
      { x: -16, z: 75 },
      { x: 16, z: 75 },
      { x: -55, z: -18 },
      { x: 55, z: -18 },
      { x: -55, z: 18 },
      { x: 55, z: 18 },
    ];
    const leafColors = isSnow
      ? ['#1b4332', '#334155']
      : isDesert
        ? ['#4d7c0f', '#65a30d']
        : ['#15803d', '#166534'];

    treePositions.forEach((pos, idx) => {
      if (objects.filter((o) => o.category === 'tree').length >= 12) return;
      const id = `ultra_tree_${idx}`;
      if (existingIds.has(id)) return;
      existingIds.add(id);
      objects.push({
        id,
        name: isSnow ? `Alpine Pine ${idx + 1}` : isDesert ? `Oasis Tree ${idx + 1}` : `Boulevard Tree ${idx + 1}`,
        category: 'tree',
        position: { x: pos.x, y: 0, z: pos.z },
        rotation: { x: 0, y: idx * 0.9, z: 0 },
        scale: {
          x: 0.9 + (idx % 3) * 0.14,
          y: 0.95 + (idx % 4) * 0.12,
          z: 0.9 + (idx % 3) * 0.14,
        },
        material: {
          color: leafColors[idx % leafColors.length],
          roughness: 0.78,
          metalness: 0.04,
        },
        physics: { collider: 'box', isStatic: true, mass: 0 },
      });
    });
  }

  // Ensure realistic geological rock outcrops along terrain margins
  if (objects.filter((o) => o.category === 'terrain_feature').length < 4) {
    const rockColor = isSnow ? '#94a3b8' : isDesert ? '#92400e' : '#475569';
    [
      { x: -72, z: -86 },
      { x: 74, z: -84 },
      { x: -78, z: 88 },
      { x: 76, z: 86 },
      { x: -128, z: -24 },
      { x: 128, z: 24 },
    ].forEach((pos, idx) => {
      const id = `ultra_rock_${idx}`;
      if (existingIds.has(id)) return;
      existingIds.add(id);
      objects.push({
        id,
        name: `Geological Rock Outcrop ${idx + 1}`,
        category: 'terrain_feature',
        position: { x: pos.x, y: 0, z: pos.z },
        rotation: { x: 0, y: idx * 1.1, z: 0 },
        scale: {
          x: 1.1 + (idx % 3) * 0.35,
          y: 0.9 + (idx % 2) * 0.45,
          z: 1.05 + (idx % 3) * 0.25,
        },
        material: {
          color: rockColor,
          roughness: 0.94,
          metalness: 0.04,
        },
        physics: { collider: 'box', isStatic: true, mass: 0 },
      });
    });
  }

  // Ensure boost / score collectibles along driving lines
  if (objects.filter((o) => o.category === 'collectible').length < 4) {
    [
      { x: 0, z: -22 },
      { x: 0, z: -85 },
      { x: 35, z: 0 },
      { x: -45, z: 0 },
      { x: 92, z: -55 },
    ].forEach((pos, idx) => {
      const id = `ultra_gem_${idx}`;
      if (existingIds.has(id)) return;
      existingIds.add(id);
      objects.push({
        id,
        name: `Hyper Boost Crystal ${idx + 1}`,
        category: 'collectible',
        position: { x: pos.x, y: 0, z: pos.z },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        material: {
          color: '#38bdf8',
          roughness: 0.15,
          metalness: 0.45,
          emissive: '#38bdf8',
          emissiveIntensity: 1.5,
        },
        physics: { collider: 'none', isStatic: false, mass: 0 },
      });
    });
  }

  return {
    ...world,
    terrain: nextTerrain,
    atmosphere: nextAtmosphere,
    roads,
    objects,
    trafficCount: isUrban ? Math.max(8, world.trafficCount) : Math.max(4, world.trafficCount),
  };
}

export async function generateWorldData(
  prompt: string,
  analysis: PromptAnalysis,
  plan: GamePlan,
  matchedAssets: AssetSearchResult[],
  modelTier: AIModelTier = 'balanced',
  providerName = 'gemini'
): Promise<GameWorldData> {
  const llm = getActiveLLMProvider(providerName);

  if (plan.dimension === '2d') {
    const raw2d = await llm.generateText({
      systemInstruction:
        'You are Aura, the 2D World Generation Engine for Aura AI (Phaser 3 Arcade target). Generate a complete 2D level layout with platforms, moving ledges, hazards, and collectibles across X=0..1800, Y=120..420. Return valid JSON only.',
      prompt: `Prompt: "${prompt}"\nPlan: ${JSON.stringify(plan)}`,
      jsonMode: true,
      modelTier,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          subgenre: {
            type: Type.STRING,
            enum: ['platformer', 'endless_runner', 'top_down_racer', 'arcade'],
          },
          gravity: { type: Type.NUMBER },
          scrollSpeed: { type: Type.NUMBER },
          skyTopColor: { type: Type.STRING },
          skyBottomColor: { type: Type.STRING },
          groundColor: { type: Type.STRING },
          accentColor: { type: Type.STRING },
          playerColor: { type: Type.STRING },
          platforms: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                x: { type: Type.NUMBER },
                y: { type: Type.NUMBER },
                w: { type: Type.NUMBER },
                h: { type: Type.NUMBER },
                kind: { type: Type.STRING, enum: ['solid', 'moving', 'hazard'] },
              },
              required: ['x', 'y', 'w', 'h', 'kind'],
            },
          },
          collectibles: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                x: { type: Type.NUMBER },
                y: { type: Type.NUMBER },
                value: { type: Type.INTEGER },
              },
              required: ['id', 'x', 'y', 'value'],
            },
          },
        },
        required: [
          'subgenre',
          'gravity',
          'scrollSpeed',
          'skyTopColor',
          'skyBottomColor',
          'groundColor',
          'accentColor',
          'playerColor',
          'platforms',
          'collectibles',
        ],
      },
    });

    const rawParsed2d = JSON.parse(extractJsonObject(raw2d)) as Partial<World2DConfig>;
    const world2d = normalizeWorld2D(rawParsed2d, plan);
    return {
      terrain: {
        size: 1800,
        segments: 1,
        maxElevation: 0,
        seed: 1,
        groundColor: world2d.groundColor || '#0f172a',
        hillColor: world2d.skyBottomColor || '#1e1b4b',
        roadAsphaltColor: '#1e293b',
        hasMountains: false,
        hasWater: false,
        waterLevel: 0,
      },
      roads: [],
      atmosphere: {
        timeOfDay: analysis.timeOfDayRequested || 'night',
        sunElevation: 20,
        dayNightCycleEnabled: false,
        dayNightSpeed: 0,
        weather: analysis.weatherRequested || 'clear',
        rainIntensity: 0,
        fogDensity: 0,
        skyColor: world2d.skyTopColor || '#060919',
        horizonColor: world2d.skyBottomColor || '#1e1b4b',
        ambientIntensity: 0.8,
        sunIntensity: 1,
      },
      objects: [],
      trafficCount: 0,
      world2d,
    };
  }

  const raw3d = await llm.generateText({
    systemInstruction: `You are Aura, the Photorealistic 3D World Generation Engine for Aura AI × Llama Labs.
Generate a cinematic, ultra-realistic 3D open-world scene on a 460m x 460m arena (X and Z from -180 to +180, Y=0 ground).
Include:
- Interconnected roads (North-South highway at x=0, East-West boulevard at z=0, plus parallel avenues at x=-92 and x=92).
- 32-45 diverse biome-accurate SceneObjects matching the user prompt: glass skyscrapers, mid-rise buildings, village_house cottages/lodges, an elevated flyover bridge for cities, roadside streetlights every 40-50m, tree groves, road_prop guardrails, geological terrain_feature rock outcrops, traffic vehicles, and glowing collectibles along lanes.
- Set terrain.hasMountains, terrain.maxElevation, terrain.hasWater, groundColor, hillColor, and atmosphere (skyColor, horizonColor, weather: clear/rain/monsoon/fog/snow) accurately to the biome (snowy alpine, desert canyon, coastal metropolis, cyberpunk night, or dense forest).
- Keep buildings outside |x| < 22 and |z| < 18 so driving lanes stay completely clear!
- Calibrate physically plausible PBR roughness/metalness values and emissive window glows.
Return valid JSON only.`,
    prompt: `User Prompt: "${prompt}"\nAnalysis: ${JSON.stringify(analysis)}\nPlan: ${JSON.stringify(plan)}\nAvailable Matched Assets: ${JSON.stringify(
      matchedAssets.slice(0, 8).map((a) => ({ id: a.id, provider: a.provider, name: a.name, category: a.category, license: a.license }))
    )}`,
    jsonMode: true,
    modelTier,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        terrain: {
          type: Type.OBJECT,
          properties: {
            size: { type: Type.NUMBER },
            segments: { type: Type.INTEGER },
            maxElevation: { type: Type.NUMBER },
            seed: { type: Type.NUMBER },
            groundColor: { type: Type.STRING },
            hillColor: { type: Type.STRING },
            roadAsphaltColor: { type: Type.STRING },
            hasMountains: { type: Type.BOOLEAN },
            hasWater: { type: Type.BOOLEAN },
            waterLevel: { type: Type.NUMBER },
          },
          required: [
            'size',
            'segments',
            'maxElevation',
            'seed',
            'groundColor',
            'hillColor',
            'roadAsphaltColor',
            'hasMountains',
            'hasWater',
            'waterLevel',
          ],
        },
        roads: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              name: { type: Type.STRING },
              start: {
                type: Type.OBJECT,
                properties: { x: { type: Type.NUMBER }, y: { type: Type.NUMBER }, z: { type: Type.NUMBER } },
                required: ['x', 'y', 'z'],
              },
              end: {
                type: Type.OBJECT,
                properties: { x: { type: Type.NUMBER }, y: { type: Type.NUMBER }, z: { type: Type.NUMBER } },
                required: ['x', 'y', 'z'],
              },
              width: { type: Type.NUMBER },
              lanes: { type: Type.INTEGER },
              elevated: { type: Type.BOOLEAN },
              elevationHeight: { type: Type.NUMBER },
              hasStreetlights: { type: Type.BOOLEAN },
            },
            required: ['id', 'name', 'start', 'end', 'width', 'lanes', 'elevated', 'elevationHeight', 'hasStreetlights'],
          },
        },
        atmosphere: {
          type: Type.OBJECT,
          properties: {
            timeOfDay: { type: Type.STRING, enum: ['dawn', 'noon', 'golden_hour', 'dusk', 'night'] },
            sunElevation: { type: Type.NUMBER },
            dayNightCycleEnabled: { type: Type.BOOLEAN },
            dayNightSpeed: { type: Type.NUMBER },
            weather: { type: Type.STRING, enum: ['clear', 'rain', 'monsoon', 'fog', 'snow'] },
            rainIntensity: { type: Type.NUMBER },
            fogDensity: { type: Type.NUMBER },
            skyColor: { type: Type.STRING },
            horizonColor: { type: Type.STRING },
            ambientIntensity: { type: Type.NUMBER },
            sunIntensity: { type: Type.NUMBER },
          },
          required: [
            'timeOfDay',
            'sunElevation',
            'dayNightCycleEnabled',
            'dayNightSpeed',
            'weather',
            'rainIntensity',
            'fogDensity',
            'skyColor',
            'horizonColor',
            'ambientIntensity',
            'sunIntensity',
          ],
        },
        trafficCount: { type: Type.INTEGER },
        objects: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              name: { type: Type.STRING },
              category: {
                type: Type.STRING,
                enum: [
                  'vehicle',
                  'building',
                  'skyscraper',
                  'village_house',
                  'tree',
                  'flyover',
                  'road_prop',
                  'streetlight',
                  'traffic_car',
                  'auto_rickshaw',
                  'terrain_feature',
                  'water',
                  'collectible',
                  'obstacle',
                ],
              },
              position: {
                type: Type.OBJECT,
                properties: { x: { type: Type.NUMBER }, y: { type: Type.NUMBER }, z: { type: Type.NUMBER } },
                required: ['x', 'y', 'z'],
              },
              rotation: {
                type: Type.OBJECT,
                properties: { x: { type: Type.NUMBER }, y: { type: Type.NUMBER }, z: { type: Type.NUMBER } },
                required: ['x', 'y', 'z'],
              },
              scale: {
                type: Type.OBJECT,
                properties: { x: { type: Type.NUMBER }, y: { type: Type.NUMBER }, z: { type: Type.NUMBER } },
                required: ['x', 'y', 'z'],
              },
              material: {
                type: Type.OBJECT,
                properties: {
                  color: { type: Type.STRING },
                  roughness: { type: Type.NUMBER },
                  metalness: { type: Type.NUMBER },
                  emissive: { type: Type.STRING },
                  emissiveIntensity: { type: Type.NUMBER },
                },
                required: ['color', 'roughness', 'metalness'],
              },
              physics: {
                type: Type.OBJECT,
                properties: {
                  collider: { type: Type.STRING, enum: ['box', 'sphere', 'none'] },
                  isStatic: { type: Type.BOOLEAN },
                  mass: { type: Type.NUMBER },
                },
                required: ['collider', 'isStatic', 'mass'],
              },
            },
            required: ['id', 'name', 'category', 'position', 'rotation', 'scale', 'material', 'physics'],
          },
        },
      },
      required: ['terrain', 'roads', 'atmosphere', 'trafficCount', 'objects'],
    },
  });

  const parsedWorld = JSON.parse(extractJsonObject(raw3d)) as Partial<GameWorldData>;

  // Bind downloaded vehicle GLB onto player vehicle if available
  const playerVehicleAsset = findBestAssetForCategory(matchedAssets, 'vehicle');
  if (playerVehicleAsset && isDownloadedAsset(playerVehicleAsset)) {
    plan.player.assetUrl = playerVehicleAsset.importedLocalUrl || playerVehicleAsset.modelUrl;
    plan.player.assetName = playerVehicleAsset.name;
    plan.player.assetAttribution = playerVehicleAsset.author;
    plan.player.assetLicense = playerVehicleAsset.license;
  }

  // Attach verified asset metadata onto scene objects using category/keyword matching
  parsedWorld.objects = (Array.isArray(parsedWorld.objects) ? parsedWorld.objects : []).map((obj) => {
    const matched = findBestAssetForCategory(matchedAssets, obj.category);
    const resolvedUrl = matched ? matched.importedLocalUrl || matched.modelUrl : undefined;
    return {
      ...obj,
      assetRef: matched
        ? {
            provider: matched.provider,
            assetId: matched.id,
            name: matched.name,
            url: resolvedUrl,
            license: matched.license,
            attribution: matched.author,
            loadedStatus: resolvedUrl ? 'glb_loaded' : 'procedural_ready',
          }
        : {
            provider: 'procedural',
            assetId: `proc-${obj.category}`,
            name: obj.name || obj.category,
            license: 'CC0-1.0',
            loadedStatus: 'procedural_ready',
          },
    };
  });

  const sanitized = sanitizeWorldGeometry(parsedWorld, plan);
  return enrichGeneratedWorld(sanitized, plan, analysis);
}

export async function modifyExistingGame(
  project: ProjectRecord,
  modificationPrompt: string,
  selectedObjectId?: string,
  providerName: AIProviderId | string = 'gemini',
  modelTier: AIModelTier = 'balanced'
): Promise<{
  updatedProject: ProjectRecord;
  summary: string;
}> {
  const llm = getActiveLLMProvider(providerName);

  const rawPatch = await llm.generateText({
    systemInstruction: `You are Aura, the AI Scene & Gameplay Modification Engine for Aura AI.
Apply ONLY the requested changes to the existing game project (${project.dimension.toUpperCase()}) while preserving all unrelated entities, roads, and player state.
- For 3D projects:
  * If asked to add mountains, set updateTerrain.hasMountains = true and increase maxElevation.
  * If asked to change weather (rain/fog/clear/monsoon), update updateAtmosphere.weather and rainIntensity.
  * If asked to change time (night/dusk/dawn/noon), update updateAtmosphere.timeOfDay, sunElevation, sunIntensity, skyColor, and horizonColor.
  * If asked to add objects (cars, skyscrapers, trees, flyover, traffic), populate addObjects with realistic positions visible near the road corridor (e.g. x around -12..14 or buildings outside |x|>22) and scale {x:1,y:1,z:1} for vehicles.
- For 2D Phaser projects:
  * Populate updateWorld2d (gravity, scrollSpeed, skyTopColor, accentColor, addPlatforms, addCollectibles) when modifying platforms, collectibles, physics, or palette.
Return valid JSON only.`,
    prompt: `Modification Request: "${modificationPrompt}"
Dimension: ${project.dimension}
Selected Object ID: ${selectedObjectId || 'none'}
Current Plan Summary: ${JSON.stringify({ title: project.plan.title, player: project.plan.player, missions: project.plan.missions })}
Current Atmosphere: ${JSON.stringify(project.world.atmosphere)}
Current Terrain: ${JSON.stringify(project.world.terrain)}
Current Traffic Count: ${project.world.trafficCount}
${project.dimension === '2d' && project.world.world2d ? `Current 2D World: ${JSON.stringify({ gravity: project.world.world2d.gravity, scrollSpeed: project.world.world2d.scrollSpeed, platformCount: project.world.world2d.platforms.length, collectibleCount: project.world.world2d.collectibles.length })}` : ''}
Existing Object IDs (count=${project.world.objects.length}): ${JSON.stringify(
      project.world.objects.slice(0, 30).map((o) => ({ id: o.id, name: o.name, category: o.category, position: o.position }))
    )}`,
    jsonMode: true,
    modelTier,
    thinkingLevel: 'low',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING },
        updateAtmosphere: {
          type: Type.OBJECT,
          properties: {
            timeOfDay: { type: Type.STRING, enum: ['dawn', 'noon', 'golden_hour', 'dusk', 'night'] },
            sunElevation: { type: Type.NUMBER },
            dayNightCycleEnabled: { type: Type.BOOLEAN },
            weather: { type: Type.STRING, enum: ['clear', 'rain', 'monsoon', 'fog', 'snow'] },
            rainIntensity: { type: Type.NUMBER },
            fogDensity: { type: Type.NUMBER },
            skyColor: { type: Type.STRING },
            horizonColor: { type: Type.STRING },
            ambientIntensity: { type: Type.NUMBER },
            sunIntensity: { type: Type.NUMBER },
          },
        },
        updateTerrain: {
          type: Type.OBJECT,
          properties: {
            hasMountains: { type: Type.BOOLEAN },
            maxElevation: { type: Type.NUMBER },
            hasWater: { type: Type.BOOLEAN },
            groundColor: { type: Type.STRING },
          },
        },
        updateTrafficCount: { type: Type.INTEGER },
        updatePlayerColor: { type: Type.STRING },
        updatePlayerTopSpeed: { type: Type.NUMBER },
        updateWorld2d: {
          type: Type.OBJECT,
          properties: {
            gravity: { type: Type.NUMBER },
            scrollSpeed: { type: Type.NUMBER },
            skyTopColor: { type: Type.STRING },
            accentColor: { type: Type.STRING },
            addPlatforms: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  x: { type: Type.NUMBER },
                  y: { type: Type.NUMBER },
                  w: { type: Type.NUMBER },
                  h: { type: Type.NUMBER },
                  kind: { type: Type.STRING, enum: ['solid', 'moving', 'hazard'] },
                },
                required: ['x', 'y', 'w', 'h', 'kind'],
              },
            },
            addCollectibles: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  x: { type: Type.NUMBER },
                  y: { type: Type.NUMBER },
                  value: { type: Type.INTEGER },
                },
                required: ['id', 'x', 'y', 'value'],
              },
            },
          },
        },
        addObjects: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              name: { type: Type.STRING },
              category: {
                type: Type.STRING,
                enum: [
                  'vehicle',
                  'building',
                  'skyscraper',
                  'village_house',
                  'tree',
                  'flyover',
                  'road_prop',
                  'streetlight',
                  'traffic_car',
                  'auto_rickshaw',
                  'terrain_feature',
                  'water',
                  'collectible',
                  'obstacle',
                ],
              },
              position: {
                type: Type.OBJECT,
                properties: { x: { type: Type.NUMBER }, y: { type: Type.NUMBER }, z: { type: Type.NUMBER } },
                required: ['x', 'y', 'z'],
              },
              rotation: {
                type: Type.OBJECT,
                properties: { x: { type: Type.NUMBER }, y: { type: Type.NUMBER }, z: { type: Type.NUMBER } },
                required: ['x', 'y', 'z'],
              },
              scale: {
                type: Type.OBJECT,
                properties: { x: { type: Type.NUMBER }, y: { type: Type.NUMBER }, z: { type: Type.NUMBER } },
                required: ['x', 'y', 'z'],
              },
              material: {
                type: Type.OBJECT,
                properties: {
                  color: { type: Type.STRING },
                  roughness: { type: Type.NUMBER },
                  metalness: { type: Type.NUMBER },
                },
                required: ['color', 'roughness', 'metalness'],
              },
              physics: {
                type: Type.OBJECT,
                properties: {
                  collider: { type: Type.STRING, enum: ['box', 'sphere', 'none'] },
                  isStatic: { type: Type.BOOLEAN },
                  mass: { type: Type.NUMBER },
                },
                required: ['collider', 'isStatic', 'mass'],
              },
            },
            required: ['id', 'name', 'category', 'position', 'rotation', 'scale', 'material', 'physics'],
          },
        },
        removeObjectIds: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['summary'],
    },
  });

  const patch = JSON.parse(extractJsonObject(rawPatch)) as {
    summary: string;
    updateAtmosphere?: Partial<GameWorldData['atmosphere']>;
    updateTerrain?: Partial<GameWorldData['terrain']>;
    updateTrafficCount?: number;
    updatePlayerColor?: string;
    updatePlayerTopSpeed?: number;
    updateWorld2d?: {
      gravity?: number;
      scrollSpeed?: number;
      skyTopColor?: string;
      accentColor?: string;
      addPlatforms?: World2DConfig['platforms'];
      addCollectibles?: World2DConfig['collectibles'];
    };
    addObjects?: SceneObjectSpec[];
    removeObjectIds?: string[];
  };

  // Save version snapshot before applying changes
  const versionSnapshot = {
    id: `ver_${Date.now()}`,
    label: `Before: ${modificationPrompt.slice(0, 44)}`,
    prompt: modificationPrompt,
    createdAt: new Date().toISOString(),
    plan: project.plan,
    world: project.world,
    files: project.files,
  };

  const nextPlan: GamePlan = {
    ...project.plan,
    player: {
      ...project.plan.player,
      color: patch.updatePlayerColor || project.plan.player.color,
      topSpeed: patch.updatePlayerTopSpeed || project.plan.player.topSpeed,
    },
  };

  const removeSet = new Set(Array.isArray(patch.removeObjectIds) ? patch.removeObjectIds : []);
  const keptObjects = (project.world.objects || []).filter((o) => !removeSet.has(o.id));
  const addedObjects = (Array.isArray(patch.addObjects) ? patch.addObjects : []).map((o, i) => {
    const matched = findBestAssetForCategory(project.assetsUsed || [], o.category);
    const resolvedUrl = matched ? matched.importedLocalUrl || matched.modelUrl : undefined;
    return {
      ...o,
      id: o.id || `mod_${Date.now()}_${i}`,
      assetRef: matched
        ? {
            provider: matched.provider,
            assetId: matched.id,
            name: matched.name,
            url: resolvedUrl,
            license: matched.license,
            attribution: matched.author,
            loadedStatus: resolvedUrl ? ('glb_loaded' as const) : ('procedural_ready' as const),
          }
        : {
            provider: 'procedural' as const,
            assetId: `proc-${o.category}`,
            name: o.name,
            license: 'CC0-1.0',
            loadedStatus: 'procedural_ready' as const,
          },
    };
  });

  let nextWorld2d = project.world.world2d;
  if (project.dimension === '2d' && nextWorld2d && patch.updateWorld2d) {
    nextWorld2d = normalizeWorld2D(
      {
        ...nextWorld2d,
        gravity: patch.updateWorld2d.gravity ?? nextWorld2d.gravity,
        scrollSpeed: patch.updateWorld2d.scrollSpeed ?? nextWorld2d.scrollSpeed,
        skyTopColor: patch.updateWorld2d.skyTopColor ?? nextWorld2d.skyTopColor,
        accentColor: patch.updateWorld2d.accentColor ?? nextWorld2d.accentColor,
        platforms: [
          ...(nextWorld2d.platforms || []),
          ...(Array.isArray(patch.updateWorld2d.addPlatforms) ? patch.updateWorld2d.addPlatforms : []),
        ],
        collectibles: [
          ...(nextWorld2d.collectibles || []),
          ...(Array.isArray(patch.updateWorld2d.addCollectibles) ? patch.updateWorld2d.addCollectibles : []),
        ],
      },
      nextPlan
    );
  }

  const nextWorld = sanitizeWorldGeometry(
    {
      ...project.world,
      atmosphere: {
        ...project.world.atmosphere,
        ...(patch.updateAtmosphere || {}),
      },
      terrain: {
        ...project.world.terrain,
        ...(patch.updateTerrain || {}),
      },
      trafficCount:
        typeof patch.updateTrafficCount === 'number'
          ? Math.max(0, Math.min(24, patch.updateTrafficCount))
          : project.world.trafficCount,
      objects: [...keptObjects, ...addedObjects],
      world2d: nextWorld2d,
    },
    nextPlan
  );

  const nextFiles = buildModularProjectFiles(nextPlan, nextWorld);
  const updatedAt = new Date().toISOString();

  const updatedProject: ProjectRecord = {
    ...project,
    plan: nextPlan,
    world: nextWorld,
    files: nextFiles,
    versions: [versionSnapshot, ...(project.versions || [])].slice(0, 15),
    updatedAt,
    diagnostics: [
      {
        id: `diag_${Date.now()}`,
        level: 'info',
        source: 'ai-editor',
        message: patch.summary,
        timestamp: updatedAt,
        resolved: true,
      },
      ...project.diagnostics.slice(0, 9),
    ],
  };

  return {
    updatedProject,
    summary: patch.summary,
  };
}
