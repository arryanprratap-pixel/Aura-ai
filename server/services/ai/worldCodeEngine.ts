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

function sanitizeWorldGeometry(world: GameWorldData, plan: GamePlan): GameWorldData {
  // Ensure player spawn corridor around (0,0,0) -> (0,0,42) is never blocked by static buildings
  const spawn = plan.player.spawnPosition || { x: 0, y: 0, z: 36 };
  const cleanedObjects = (world.objects || []).map((obj, idx) => {
    const id = obj.id || `obj_${idx}_${Date.now().toString(36)}`;
    let x = Number(obj.position?.x ?? 0);
    let z = Number(obj.position?.z ?? 0);

    // Keep tall buildings off the primary NS & EW road corridors (|x| < 16 or |z| < 14)
    if (
      obj.category === 'skyscraper' ||
      obj.category === 'building' ||
      obj.category === 'village_house'
    ) {
      if (Math.abs(x) < 20) x = x >= 0 ? 28 + (idx % 3) * 14 : -28 - (idx % 3) * 14;
      if (Math.abs(z) < 16) z = z >= 0 ? 24 + (idx % 3) * 12 : -24 - (idx % 3) * 12;
    }

    // Keep trees slightly clear of exact asphalt center
    if (obj.category === 'tree' && Math.abs(x) < 13 && Math.abs(z) < 13) {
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
    const rawSx = Number(obj.scale?.x ?? 1);
    const rawSy = Number(obj.scale?.y ?? 1);
    const rawSz = Number(obj.scale?.z ?? 1);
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
      position: { x, y: Number(obj.position?.y ?? 0), z },
      rotation: {
        x: Number(obj.rotation?.x ?? 0),
        y: Number(obj.rotation?.y ?? 0),
        z: Number(obj.rotation?.z ?? 0),
      },
      scale: cleanScale,
    };
  });

  return {
    ...world,
    objects: cleanedObjects,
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

    const world2d = JSON.parse(extractJsonObject(raw2d));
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
    systemInstruction: `You are Aura, the 3D World Generation Engine for Aura AI.
Generate rich, realistic 3D open-world scene data on a 460m x 460m arena (X and Z from -180 to +180, Y=0 ground).
Include:
- Multiple roads (North-South highway at x=0, East-West road at z=0, plus any secondary avenues).
- At least 18-32 diverse SceneObjects matching the user prompt (skyscrapers, buildings, village_house clusters, flyover bridges, trees, streetlights).
- Keep buildings outside |x| < 22 and |z| < 18 so roads stay clear for driving!
- Match weather (clear/rain/monsoon/fog/snow) and day-night lighting settings accurately.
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

  const parsedWorld = JSON.parse(extractJsonObject(raw3d)) as GameWorldData;

  // Bind downloaded vehicle GLB onto player vehicle if available
  const playerVehicleAsset = findBestAssetForCategory(matchedAssets, 'vehicle');
  if (playerVehicleAsset && isDownloadedAsset(playerVehicleAsset)) {
    plan.player.assetUrl = playerVehicleAsset.importedLocalUrl || playerVehicleAsset.modelUrl;
    plan.player.assetName = playerVehicleAsset.name;
    plan.player.assetAttribution = playerVehicleAsset.author;
    plan.player.assetLicense = playerVehicleAsset.license;
  }

  // Attach verified asset metadata onto scene objects using category/keyword matching
  parsedWorld.objects = parsedWorld.objects.map((obj) => {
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
            name: obj.name,
            license: 'CC0-1.0',
            loadedStatus: 'procedural_ready',
          },
    };
  });

  return sanitizeWorldGeometry(parsedWorld, plan);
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

  const removeSet = new Set(patch.removeObjectIds || []);
  const keptObjects = project.world.objects.filter((o) => !removeSet.has(o.id));
  const addedObjects = (patch.addObjects || []).map((o, i) => {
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
    nextWorld2d = {
      ...nextWorld2d,
      gravity: patch.updateWorld2d.gravity ?? nextWorld2d.gravity,
      scrollSpeed: patch.updateWorld2d.scrollSpeed ?? nextWorld2d.scrollSpeed,
      skyTopColor: patch.updateWorld2d.skyTopColor ?? nextWorld2d.skyTopColor,
      accentColor: patch.updateWorld2d.accentColor ?? nextWorld2d.accentColor,
      platforms: [...nextWorld2d.platforms, ...(patch.updateWorld2d.addPlatforms || [])],
      collectibles: [...nextWorld2d.collectibles, ...(patch.updateWorld2d.addCollectibles || [])],
    };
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
