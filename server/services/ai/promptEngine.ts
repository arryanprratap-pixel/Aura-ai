import { Type } from '@google/genai';
import type { AIModelTier, GamePlan, PromptAnalysis } from '../../../src/types/game.ts';
import { extractJsonObject, getActiveLLMProvider } from './providers/geminiProvider.ts';

const VALID_WEATHER = new Set(['clear', 'rain', 'monsoon', 'fog', 'snow']);
const VALID_TIME_OF_DAY = new Set(['dawn', 'noon', 'golden_hour', 'dusk', 'night']);
const VALID_ASSET_CATEGORIES = new Set([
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
  'imported_glb',
]);
const VALID_PLAYER_TYPES = new Set([
  'sports_car',
  'rally_car',
  'suv',
  'character',
  '2d_runner',
  '2d_car',
  '2d_platformer',
]);

function toStringArray(val: unknown, fallback: string[]): string[] {
  if (!Array.isArray(val)) return fallback;
  const cleaned = val.map((item) => String(item || '').trim()).filter(Boolean);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function normalizeAnalysis(
  raw: Partial<PromptAnalysis> | null | undefined,
  prompt: string,
  dimensionHint: 'auto' | '3d' | '2d' = 'auto'
): PromptAnalysis {
  const lowerPrompt = prompt.toLowerCase();
  const inferred2d =
    dimensionHint === '2d' ||
    (dimensionHint === 'auto' &&
      (raw?.dimension === '2d' || /\b2d\b|platformer|side[- ]?scroller|phaser/i.test(lowerPrompt)));
  const dimension: '3d' | '2d' = inferred2d ? '2d' : '3d';

  const weatherRaw = String(raw?.weatherRequested || '').toLowerCase();
  const weatherRequested = (VALID_WEATHER.has(weatherRaw)
    ? weatherRaw
    : lowerPrompt.includes('monsoon')
      ? 'monsoon'
      : lowerPrompt.includes('rain')
        ? 'rain'
        : lowerPrompt.includes('fog')
          ? 'fog'
          : lowerPrompt.includes('snow')
            ? 'snow'
            : 'clear') as PromptAnalysis['weatherRequested'];

  const todRaw = String(raw?.timeOfDayRequested || '').toLowerCase();
  const timeOfDayRequested = (VALID_TIME_OF_DAY.has(todRaw)
    ? todRaw
    : lowerPrompt.includes('night') || lowerPrompt.includes('neon')
      ? 'night'
      : lowerPrompt.includes('dawn')
        ? 'dawn'
        : lowerPrompt.includes('dusk') || lowerPrompt.includes('sunset')
          ? 'dusk'
          : 'golden_hour') as PromptAnalysis['timeOfDayRequested'];

  return {
    genre: String(raw?.genre || (dimension === '2d' ? '2D Arcade Platformer' : '3D Open World')),
    dimension,
    mechanics: toStringArray(
      raw?.mechanics,
      dimension === '2d' ? ['run', 'jump', 'collect'] : ['drive', 'steer', 'explore']
    ),
    playerEntity: String(raw?.playerEntity || (dimension === '2d' ? 'Runner' : 'Sports Car')),
    environmentTheme: String(raw?.environmentTheme || 'Stylized Modern Arena'),
    requiredObjects: toStringArray(raw?.requiredObjects, ['roads', 'buildings', 'trees']),
    physicsRequirements: toStringArray(raw?.physicsRequirements, ['arcade_physics', 'collision']),
    platforms: toStringArray(raw?.platforms, ['web', 'mobile_touch']),
    visualStyle: String(raw?.visualStyle || 'PBR Stylized Realism'),
    weatherRequested,
    timeOfDayRequested,
  };
}

export function normalizePlan(
  raw: Partial<GamePlan> | null | undefined,
  prompt: string,
  analysis: PromptAnalysis
): GamePlan {
  const dimension = analysis.dimension;
  const engine: GamePlan['engine'] = dimension === '2d' ? 'phaser3-arcade' : 'threejs-pbr';

  const assetReqs = Array.isArray(raw?.assetRequirements)
    ? raw.assetRequirements
        .filter((r) => r && typeof r === 'object')
        .map((r) => {
          const cat = String(r.category || 'building');
          const safeCat = (VALID_ASSET_CATEGORIES.has(cat) ? cat : 'building') as GamePlan['assetRequirements'][number]['category'];
          const pri = String(r.priority || 'medium');
          return {
            query: String(r.query || safeCat.replace('_', ' ')),
            category: safeCat,
            count: Math.max(1, Math.min(20, Number(r.count) || 2)),
            priority: (pri === 'high' || pri === 'low' ? pri : 'medium') as 'high' | 'medium' | 'low',
          };
        })
    : [];

  if (assetReqs.length === 0 && dimension === '3d') {
    assetReqs.push(
      { query: analysis.playerEntity || 'sports car', category: 'vehicle', count: 1, priority: 'high' },
      { query: `${analysis.environmentTheme} building`, category: 'building', count: 6, priority: 'medium' },
      { query: 'tree foliage', category: 'tree', count: 6, priority: 'low' }
    );
  }

  const rawPlayer = (raw?.player || {}) as Partial<GamePlan['player']>;
  const playerTypeRaw = String(rawPlayer.type || (dimension === '2d' ? '2d_runner' : 'sports_car'));
  const playerType = (VALID_PLAYER_TYPES.has(playerTypeRaw)
    ? playerTypeRaw
    : dimension === '2d'
      ? '2d_runner'
      : 'sports_car') as GamePlan['player']['type'];

  const rawSpawn = (rawPlayer.spawnPosition || {}) as Partial<GamePlan['player']['spawnPosition']>;
  const spawnPosition = {
    x: Number.isFinite(Number(rawSpawn.x)) ? Number(rawSpawn.x) : 0,
    y: Number.isFinite(Number(rawSpawn.y)) ? Number(rawSpawn.y) : 0,
    z: Number.isFinite(Number(rawSpawn.z)) ? Number(rawSpawn.z) : 36,
  };

  const missions = Array.isArray(raw?.missions)
    ? raw.missions
        .filter((m) => m && typeof m === 'object')
        .map((m, idx) => ({
          id: String(m.id || `mission_${idx + 1}`),
          title: String(m.title || `Checkpoint ${idx + 1}`),
          description: String(m.description || 'Reach the highlighted checkpoint beacon.'),
          targetPosition: {
            x: Number.isFinite(Number(m.targetPosition?.x)) ? Number(m.targetPosition.x) : (idx % 2 === 0 ? 0 : 40),
            y: Number.isFinite(Number(m.targetPosition?.y)) ? Number(m.targetPosition.y) : 0,
            z: Number.isFinite(Number(m.targetPosition?.z)) ? Number(m.targetPosition.z) : -50 - idx * 40,
          },
          rewardPoints: Math.max(50, Number(m.rewardPoints) || 250),
          completed: Boolean(m.completed),
        }))
    : [];

  const defaultMissions: GamePlan['missions'] = [
    {
      id: 'mission_1',
      title: 'Central Avenue Sprint',
      description: 'Accelerate down the main boulevard to the first holographic checkpoint.',
      targetPosition: { x: 0, y: 0, z: -48 },
      rewardPoints: 250,
      completed: false,
    },
    {
      id: 'mission_2',
      title: 'Crossroads Apex',
      description: 'Sweep through the east-west intersection gate at high speed.',
      targetPosition: { x: 64, y: 0, z: 0 },
      rewardPoints: 400,
      completed: false,
    },
    {
      id: 'mission_3',
      title: 'Skyline Overpass',
      description: 'Thread beneath the northern district skyline beacon.',
      targetPosition: { x: 0, y: 0, z: -125 },
      rewardPoints: 600,
      completed: false,
    },
    {
      id: 'mission_4',
      title: 'Westside Finale',
      description: 'Complete the grand circuit at the western horizon arch.',
      targetPosition: { x: -75, y: 0, z: 12 },
      rewardPoints: 1000,
      completed: false,
    },
  ];
  while (missions.length < 4) {
    missions.push(defaultMissions[missions.length]);
  }

  return {
    title: String(raw?.title || prompt.slice(0, 48).trim() || 'Aura AI World'),
    description: String(raw?.description || prompt.slice(0, 180)),
    gameType: String(raw?.gameType || analysis.genre),
    dimension,
    engine,
    scenes: toStringArray(raw?.scenes, ['MainWorld']),
    environmentSummary: String(raw?.environmentSummary || analysis.environmentTheme),
    assetRequirements: assetReqs,
    player: {
      type: playerType,
      name: String(rawPlayer.name || analysis.playerEntity || 'Player Rig'),
      color: String(rawPlayer.color || '#38bdf8'),
      accentColor: String(rawPlayer.accentColor || '#f59e0b'),
      topSpeed: Math.max(10, Number(rawPlayer.topSpeed) || 54),
      acceleration: Math.max(5, Number(rawPlayer.acceleration) || 24),
      handling: Math.max(0.5, Number(rawPlayer.handling) || 2.8),
      braking: Math.max(5, Number(rawPlayer.braking) || 32),
      mass: Math.max(100, Number(rawPlayer.mass) || 1250),
      spawnPosition,
      assetUrl: rawPlayer.assetUrl,
      assetName: rawPlayer.assetName,
      assetAttribution: rawPlayer.assetAttribution,
      assetLicense: rawPlayer.assetLicense,
    },
    controls: {
      keyboard: toStringArray(
        raw?.controls?.keyboard,
        dimension === '2d' ? ['W/Up/Space: Jump', 'A/D: Move'] : ['W/S: Throttle/Brake', 'A/D: Steer', 'Space: Handbrake']
      ),
      touch: toStringArray(
        raw?.controls?.touch,
        dimension === '2d' ? ['Left/Right Pad', 'Jump Button'] : ['Virtual Joystick', 'Boost & Brake Buttons']
      ),
    },
    mechanics: toStringArray(raw?.mechanics, analysis.mechanics),
    lightingSummary: String(raw?.lightingSummary || `${analysis.timeOfDayRequested} ${analysis.weatherRequested} lighting`),
    audioEffects: toStringArray(raw?.audioEffects, ['engine', 'chime', 'ambient']),
    physicsSummary: String(raw?.physicsSummary || 'Arcade vehicle/character dynamics with AABB collisions'),
    missions,
    uiElements: toStringArray(raw?.uiElements, ['HUD', 'Minimap', 'Mission Tracker']),
  };
}

export async function analyzePrompt(
  prompt: string,
  dimensionHint: 'auto' | '3d' | '2d' = 'auto',
  modelTier: AIModelTier = 'balanced',
  providerName = 'gemini'
): Promise<PromptAnalysis> {
  const llm = getActiveLLMProvider(providerName);

  const raw = await llm.generateText({
    systemInstruction:
      'You are Aura, the Prompt Understanding Engine for Aura AI. Extract exact game architecture requirements from the user prompt. Return valid JSON only.',
    prompt: `Analyze this game idea and extract structured game requirements.\nDimension preference: ${dimensionHint}\nUser Prompt: "${prompt}"`,
    jsonMode: true,
    modelTier,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        genre: { type: Type.STRING },
        dimension: { type: Type.STRING, enum: ['3d', '2d'] },
        mechanics: { type: Type.ARRAY, items: { type: Type.STRING } },
        playerEntity: { type: Type.STRING },
        environmentTheme: { type: Type.STRING },
        requiredObjects: { type: Type.ARRAY, items: { type: Type.STRING } },
        physicsRequirements: { type: Type.ARRAY, items: { type: Type.STRING } },
        platforms: { type: Type.ARRAY, items: { type: Type.STRING } },
        visualStyle: { type: Type.STRING },
        weatherRequested: {
          type: Type.STRING,
          enum: ['clear', 'rain', 'monsoon', 'fog', 'snow'],
        },
        timeOfDayRequested: {
          type: Type.STRING,
          enum: ['dawn', 'noon', 'golden_hour', 'dusk', 'night'],
        },
      },
      required: [
        'genre',
        'dimension',
        'mechanics',
        'playerEntity',
        'environmentTheme',
        'requiredObjects',
        'physicsRequirements',
        'platforms',
        'visualStyle',
        'weatherRequested',
        'timeOfDayRequested',
      ],
    },
  });

  const parsed = JSON.parse(extractJsonObject(raw)) as Partial<PromptAnalysis>;
  return normalizeAnalysis(parsed, prompt, dimensionHint);
}

export async function createGamePlan(
  prompt: string,
  analysis: PromptAnalysis,
  modelTier: AIModelTier = 'balanced',
  providerName = 'gemini'
): Promise<GamePlan> {
  const llm = getActiveLLMProvider(providerName);

  const raw = await llm.generateText({
    systemInstruction:
      'You are Aura, the Lead Game Architect for Aura AI × Llama Labs. Design an ultra-rich, AAA-grade, playable game architecture matching the analyzed prompt. Use threejs-pbr for 3D games and phaser3-arcade for 2D games. Include diverse assetRequirements (hero vehicle/character, skyscrapers/architecture, trees, streetlights, flyover/landmarks, collectibles, traffic), crisp vehicle/player tuning, atmospheric lighting, and 4-5 progressive missions grounded in a -180 to +180 meter arena. Return valid JSON only.',
    prompt: `User Prompt: "${prompt}"\nAnalyzed Requirements: ${JSON.stringify(analysis)}\n\nGenerate a full GamePlan JSON.`,
    jsonMode: true,
    modelTier,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        description: { type: Type.STRING },
        gameType: { type: Type.STRING },
        dimension: { type: Type.STRING, enum: ['3d', '2d'] },
        engine: { type: Type.STRING, enum: ['threejs-pbr', 'phaser3-arcade', 'canvas2d-arcade'] },
        scenes: { type: Type.ARRAY, items: { type: Type.STRING } },
        environmentSummary: { type: Type.STRING },
        assetRequirements: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              query: { type: Type.STRING },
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
              count: { type: Type.INTEGER },
              priority: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
            },
            required: ['query', 'category', 'count', 'priority'],
          },
        },
        player: {
          type: Type.OBJECT,
          properties: {
            type: {
              type: Type.STRING,
              enum: [
                'sports_car',
                'rally_car',
                'suv',
                'character',
                '2d_runner',
                '2d_car',
                '2d_platformer',
              ],
            },
            name: { type: Type.STRING },
            color: { type: Type.STRING },
            accentColor: { type: Type.STRING },
            topSpeed: { type: Type.NUMBER },
            acceleration: { type: Type.NUMBER },
            handling: { type: Type.NUMBER },
            braking: { type: Type.NUMBER },
            mass: { type: Type.NUMBER },
            spawnPosition: {
              type: Type.OBJECT,
              properties: {
                x: { type: Type.NUMBER },
                y: { type: Type.NUMBER },
                z: { type: Type.NUMBER },
              },
              required: ['x', 'y', 'z'],
            },
          },
          required: [
            'type',
            'name',
            'color',
            'accentColor',
            'topSpeed',
            'acceleration',
            'handling',
            'braking',
            'mass',
            'spawnPosition',
          ],
        },
        controls: {
          type: Type.OBJECT,
          properties: {
            keyboard: { type: Type.ARRAY, items: { type: Type.STRING } },
            touch: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['keyboard', 'touch'],
        },
        mechanics: { type: Type.ARRAY, items: { type: Type.STRING } },
        lightingSummary: { type: Type.STRING },
        audioEffects: { type: Type.ARRAY, items: { type: Type.STRING } },
        physicsSummary: { type: Type.STRING },
        missions: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              title: { type: Type.STRING },
              description: { type: Type.STRING },
              targetPosition: {
                type: Type.OBJECT,
                properties: {
                  x: { type: Type.NUMBER },
                  y: { type: Type.NUMBER },
                  z: { type: Type.NUMBER },
                },
                required: ['x', 'y', 'z'],
              },
              rewardPoints: { type: Type.INTEGER },
              completed: { type: Type.BOOLEAN },
            },
            required: ['id', 'title', 'description', 'targetPosition', 'rewardPoints', 'completed'],
          },
        },
        uiElements: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: [
        'title',
        'description',
        'gameType',
        'dimension',
        'engine',
        'scenes',
        'environmentSummary',
        'assetRequirements',
        'player',
        'controls',
        'mechanics',
        'lightingSummary',
        'audioEffects',
        'physicsSummary',
        'missions',
        'uiElements',
      ],
    },
  });

  const parsed = JSON.parse(extractJsonObject(raw)) as Partial<GamePlan>;
  return normalizePlan(parsed, prompt, analysis);
}
