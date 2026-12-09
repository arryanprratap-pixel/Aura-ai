import type {
  GamePlan,
  GameSettings,
  GameWorldData,
  ProjectFile,
  ProjectRecord,
  SceneObjectSpec,
} from '../../src/types/game.ts';

export function buildModularProjectFiles(plan: GamePlan, world: GameWorldData): ProjectFile[] {
  const gameConfigJson = JSON.stringify(
    {
      title: plan.title,
      dimension: plan.dimension,
      engine: plan.engine,
      player: plan.player,
      atmosphere: world.atmosphere,
      terrain: world.terrain,
      trafficCount: world.trafficCount,
      missions: plan.missions,
    },
    null,
    2
  );

  const worldSceneJson = JSON.stringify(
    {
      roads: world.roads,
      objectCount: world.objects.length,
      objects: world.objects,
      world2d: world.world2d || null,
    },
    null,
    2
  );

  const terrainTs = `import * as THREE from 'three';

export interface TerrainConfig {
  size: number;
  segments: number;
  maxElevation: number;
  seed: number;
  groundColor: string;
  hillColor: string;
  hasMountains: boolean;
}

export function sampleTerrainHeight(x: number, z: number, cfg: TerrainConfig): number {
  const distFromCenter = Math.hypot(x, z);
  // Keep central highway corridor flat for drivable roads
  if (Math.abs(x) < 28 || Math.abs(z) < 28 || distFromCenter < 75) {
    return 0;
  }
  if (!cfg.hasMountains) return 0;
  const edgeFactor = Math.max(0, (distFromCenter - 85) / (cfg.size * 0.38));
  const wave =
    Math.sin(x * 0.032 + cfg.seed) * Math.cos(z * 0.029 - cfg.seed) * 0.6 +
    Math.sin((x + z) * 0.018) * 0.4;
  return Math.max(0, Math.pow(edgeFactor, 1.45) * cfg.maxElevation * (0.55 + 0.45 * wave));
}
`;

  const playerTs = `import type { PlayerVehicleConfig } from '../types/game';

export const PLAYER_CONFIG: PlayerVehicleConfig = ${JSON.stringify(plan.player, null, 2)};

export interface VehiclePhysicsState {
  x: number;
  y: number;
  z: number;
  heading: number;
  speed: number;
  steerAngle: number;
  boostCharge: number;
}

export function stepVehiclePhysics(
  state: VehiclePhysicsState,
  input: { throttle: number; brake: number; steer: number; boost: boolean },
  dt: number
): VehiclePhysicsState {
  const maxSpd = PLAYER_CONFIG.topSpeed * (input.boost && state.boostCharge > 0.05 ? 1.38 : 1.0);
  const accel = PLAYER_CONFIG.acceleration * (input.boost ? 1.45 : 1.0);
  let speed = state.speed + input.throttle * accel * dt - input.brake * PLAYER_CONFIG.braking * dt;
  speed *= Math.exp(-0.85 * dt); // rolling drag
  speed = Math.max(-maxSpd * 0.35, Math.min(maxSpd, speed));

  const steerRate = PLAYER_CONFIG.handling * Math.min(1, Math.abs(speed) / 8);
  const dirSign = speed >= -0.2 ? 1 : -1;
  const heading = state.heading + input.steer * steerRate * dirSign * dt;

  return {
    ...state,
    speed,
    heading,
    steerAngle: input.steer * 0.42,
    x: state.x - Math.sin(heading) * speed * dt,
    z: state.z - Math.cos(heading) * speed * dt,
    boostCharge: input.boost
      ? Math.max(0, state.boostCharge - 0.35 * dt)
      : Math.min(1, state.boostCharge + 0.14 * dt),
  };
}
`;

  const weatherTs = `export interface AtmosphereState {
  timeOfDay: '${world.atmosphere.timeOfDay}';
  sunElevation: ${world.atmosphere.sunElevation};
  dayNightCycleEnabled: ${world.atmosphere.dayNightCycleEnabled};
  weather: '${world.atmosphere.weather}';
  rainIntensity: ${world.atmosphere.rainIntensity};
  fogDensity: ${world.atmosphere.fogDensity};
}

export function computeSunAngle(elapsedSeconds: number, initialElevation: number, cycleEnabled: boolean, speed: number): number {
  if (!cycleEnabled) return initialElevation;
  return (initialElevation + elapsedSeconds * speed * 12) % 360;
}
`;

  const mainTs =
    plan.dimension === '2d'
      ? `// Entry runtime module for ${plan.title}
// Engine: Phaser 3 (${plan.engine}) · Language: TypeScript · Build: Vite
import Phaser from 'phaser';
import config from './gameConfig.json';
import sceneData from './worldScene.json';

class GeneratedPhaserScene extends Phaser.Scene {
  constructor() {
    super('MainScene');
  }

  create() {
    const w2d = sceneData.world2d;
    this.cameras.main.setBackgroundColor(w2d?.skyTopColor || '#060919');
    this.add.text(24, 24, config.title, { fontSize: '20px', color: '#f8fafc' });
  }
}

export function bootGame(parentId = 'app') {
  return new Phaser.Game({
    type: Phaser.AUTO,
    parent: parentId,
    width: 960,
    height: 540,
    physics: {
      default: 'arcade',
      arcade: { gravity: { x: 0, y: sceneData.world2d?.gravity || 1350 } },
    },
    scene: [GeneratedPhaserScene],
  });
}
`
      : `// Entry runtime module for ${plan.title}
// Engine: Three.js (${plan.engine}) · Language: TypeScript · Build: Vite
import config from './gameConfig.json';
import sceneData from './worldScene.json';

export function bootGame() {
  return {
    title: config.title,
    dimension: config.dimension,
    engine: config.engine,
    roads: sceneData.roads.length,
    entities: sceneData.objects.length,
    missions: config.missions.length,
  };
}
`;

  const readmeMd = `# ${plan.title}

${plan.description}

## Engine & Controls
- Engine: \`${plan.engine}\`
- Keyboard: ${plan.controls.keyboard.join(', ')}
- Mobile Touch: ${plan.controls.touch.join(', ')}

## Missions
${plan.missions.map((m, i) => `${i + 1}. **${m.title}** (+${m.rewardPoints} pts) — ${m.description}`).join('\n')}
`;

  return [
    { path: 'src/main.ts', language: 'typescript', content: mainTs },
    { path: 'src/gameConfig.json', language: 'json', content: gameConfigJson },
    { path: 'src/worldScene.json', language: 'json', content: worldSceneJson },
    { path: 'src/world/terrain.ts', language: 'typescript', content: terrainTs },
    { path: 'src/entities/player.ts', language: 'typescript', content: playerTs },
    { path: 'src/systems/weather.ts', language: 'typescript', content: weatherTs },
    { path: 'README.md', language: 'markdown', content: readmeMd },
  ];
}

export function createIndianCityStarterProject(): ProjectRecord {
  const now = new Date().toISOString();
  const objects: SceneObjectSpec[] = [
    // Skyscrapers around Bandra-Kurla / Marine Drive district
    ...[-70, -45, 45, 75].flatMap((x, xi) =>
      [-115, -55, 55, 115].map((z, zi) => ({
        id: `skyscraper_${xi}_${zi}`,
        name: `Metropolis Tower ${xi * 4 + zi + 1}`,
        category: 'skyscraper' as const,
        position: { x, y: 0, z },
        rotation: { x: 0, y: ((xi + zi) % 2) * 0.25, z: 0 },
        scale: { x: 1 + ((xi + zi) % 3) * 0.18, y: 1.1 + ((xi * 3 + zi) % 4) * 0.35, z: 1 + (zi % 2) * 0.2 },
        material: {
          color: ['#1e293b', '#273549', '#334155', '#1d3557'][(xi + zi) % 4],
          roughness: 0.28,
          metalness: 0.72,
          emissive: '#f59e0b',
          emissiveIntensity: 0.22,
        },
        physics: { collider: 'box' as const, isStatic: true, mass: 0 },
        assetRef: {
          provider: 'procedural' as const,
          assetId: 'proc-skyscraper-glass',
          name: 'Mumbai Glass Corporate Tower',
          license: 'CC0-1.0',
          loadedStatus: 'procedural_ready' as const,
        },
      }))
    ),
    // Elevated concrete highway flyover across X-axis
    {
      id: 'flyover_main',
      name: 'Bandra-Worli Elevated Flyover',
      category: 'flyover',
      position: { x: 0, y: 0, z: -25 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      material: { color: '#64748b', roughness: 0.85, metalness: 0.08 },
      physics: { collider: 'box', isStatic: true, mass: 0 },
      assetRef: {
        provider: 'procedural',
        assetId: 'proc-flyover-overpass',
        name: 'Elevated Concrete Highway Flyover',
        license: 'CC0-1.0',
        loadedStatus: 'procedural_ready',
      },
    },
    // Traditional Indian village cluster in outer eastern belt
    ...[
      { x: 112, z: -32 },
      { x: 126, z: -18 },
      { x: 116, z: 18 },
      { x: 132, z: 34 },
      { x: 108, z: 48 },
    ].map((pos, idx) => ({
      id: `village_house_${idx}`,
      name: `Konkan Village Cottage ${idx + 1}`,
      category: 'village_house' as const,
      position: { x: pos.x, y: 0, z: pos.z },
      rotation: { x: 0, y: idx * 0.6, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      material: { color: '#e2d5c3', roughness: 0.88, metalness: 0.02 },
      physics: { collider: 'box' as const, isStatic: true, mass: 0 },
      assetRef: {
        provider: 'procedural' as const,
        assetId: 'proc-village-home',
        name: 'Terracotta Roof Village Dwelling',
        license: 'CC0-1.0',
        loadedStatus: 'procedural_ready' as const,
      },
    })),
    // Palm trees along boulevard and village edge
    ...Array.from({ length: 18 }, (_, i) => {
      const side = i % 2 === 0 ? -18 : 18;
      const zPos = -140 + i * 16;
      return {
        id: `palm_tree_${i}`,
        name: `Coastal Palm ${i + 1}`,
        category: 'tree' as const,
        position: { x: side, y: 0, z: zPos },
        rotation: { x: 0, y: i * 0.9, z: 0 },
        scale: { x: 1, y: 0.9 + (i % 3) * 0.14, z: 1 },
        material: { color: '#2d6a4f', roughness: 0.78, metalness: 0.04 },
        physics: { collider: 'box' as const, isStatic: true, mass: 0 },
        assetRef: {
          provider: 'procedural' as const,
          assetId: 'proc-palm-tree',
          name: 'Tropical Coconut Palm Tree',
          license: 'CC0-1.0',
          loadedStatus: 'procedural_ready' as const,
        },
      };
    }),
    // Streetlights along main arterial avenue
    ...Array.from({ length: 10 }, (_, i) => ({
      id: `streetlight_${i}`,
      name: `Highway Lamp ${i + 1}`,
      category: 'streetlight' as const,
      position: { x: i % 2 === 0 ? -12.5 : 12.5, y: 0, z: -120 + i * 26 },
      rotation: { x: 0, y: i % 2 === 0 ? 0 : Math.PI, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      material: { color: '#94a3b8', roughness: 0.35, metalness: 0.85, emissive: '#fbbf24', emissiveIntensity: 1.2 },
      physics: { collider: 'none' as const, isStatic: true, mass: 0 },
      assetRef: {
        provider: 'procedural' as const,
        assetId: 'proc-streetlight',
        name: 'Double-Arm Arterial Streetlight',
        license: 'CC0-1.0',
        loadedStatus: 'procedural_ready' as const,
      },
    })),
  ];

  const plan: GamePlan = {
    title: 'Mumbai Horizon: Open-World Driving',
    description:
      'Open-world Indian metropolis driving simulator featuring a high-speed sports coupe, multi-lane highways, an elevated concrete flyover, skyscrapers, a coastal village, monsoon rain, dynamic day-night cycle, and live traffic.',
    gameType: 'Open-World 3D Driving Simulator',
    dimension: '3d',
    engine: 'threejs-pbr',
    scenes: ['Mumbai Express Corridor', 'Elevated Flyover Loop', 'Konkan Village Outskirts'],
    environmentSummary:
      'Wet-asphalt 4-lane highway cutting through glass skyscrapers, transitioning into a coastal palm boulevard and terraced village foothills.',
    assetRequirements: [
      { query: 'sports car', category: 'vehicle', count: 1, priority: 'high' },
      { query: 'auto rickshaw', category: 'auto_rickshaw', count: 6, priority: 'high' },
      { query: 'skyscraper tower', category: 'skyscraper', count: 16, priority: 'high' },
      { query: 'palm tree', category: 'tree', count: 18, priority: 'medium' },
      { query: 'highway flyover', category: 'flyover', count: 1, priority: 'high' },
    ],
    player: {
      type: 'sports_car',
      name: 'Apex GT-R Saffron',
      color: '#e11d48',
      accentColor: '#f59e0b',
      topSpeed: 48,
      acceleration: 24,
      handling: 2.35,
      braking: 36,
      mass: 1420,
      spawnPosition: { x: 4, y: 0, z: 42 },
    },
    controls: {
      keyboard: ['W / Up: Accelerate', 'S / Down: Brake / Reverse', 'A / D: Steer', 'Shift: Nitro Boost', 'C: Camera Mode', 'Space: Handbrake'],
      touch: ['Left Thumb Stick: Steer & Throttle', 'Boost Button', 'Brake Button', 'Camera Switch'],
    },
    mechanics: [
      'Arcade-sim vehicle suspension & drift physics',
      'Autonomous lane traffic (sedans & Indian auto-rickshaws)',
      'Dynamic 24-hour day-night lighting & rain weather',
      'Checkpoint delivery & street sprint missions',
    ],
    lightingSummary: 'Dynamic solar directional key light with shadows, hemisphere sky/asphalt bounce, RoomEnvironment IBL, and night streetlights.',
    audioEffects: ['Procedural Web Audio V8 engine synth', 'Rain ambience noise', 'Horn & checkpoint chime'],
    physicsSummary: 'AABB collision against buildings/barriers, ground elevation projection, and exponential drag.',
    missions: [
      {
        id: 'm_flyover',
        title: 'Flyover Sprint',
        description: 'Drive through the northern express checkpoint beyond the elevated flyover.',
        targetPosition: { x: 0, y: 0, z: -95 },
        rewardPoints: 500,
        completed: false,
      },
      {
        id: 'm_village',
        title: 'Konkan Village Run',
        description: 'Deliver express cargo to the eastern terracotta village square.',
        targetPosition: { x: 105, y: 0, z: 12 },
        rewardPoints: 750,
        completed: false,
      },
      {
        id: 'm_marine',
        title: 'Skyline Return',
        description: 'Race back south to the Marine Corporate Plaza.',
        targetPosition: { x: 0, y: 0, z: 92 },
        rewardPoints: 1000,
        completed: false,
      },
    ],
    uiElements: ['Digital Speedometer', 'Boost Gauge', 'Active Mission Compass', 'Weather & Time HUD'],
  };

  const world: GameWorldData = {
    terrain: {
      size: 460,
      segments: 72,
      maxElevation: 42,
      seed: 1.7,
      groundColor: '#1f2e24',
      hillColor: '#2d3a2f',
      roadAsphaltColor: '#1e242b',
      hasMountains: true,
      hasWater: true,
      waterLevel: -1.4,
    },
    roads: [
      {
        id: 'road_ns_express',
        name: 'North-South Express Highway',
        start: { x: 0, y: 0, z: -180 },
        end: { x: 0, y: 0, z: 180 },
        width: 22,
        lanes: 4,
        elevated: false,
        elevationHeight: 0,
        hasStreetlights: true,
      },
      {
        id: 'road_ew_arterial',
        name: 'East-West Village Arterial',
        start: { x: -170, y: 0, z: 0 },
        end: { x: 170, y: 0, z: 0 },
        width: 16,
        lanes: 2,
        elevated: false,
        elevationHeight: 0,
        hasStreetlights: true,
      },
    ],
    atmosphere: {
      timeOfDay: 'dusk',
      sunElevation: 16,
      dayNightCycleEnabled: true,
      dayNightSpeed: 0.45,
      weather: 'rain',
      rainIntensity: 0.72,
      fogDensity: 0.0042,
      skyColor: '#1a2540',
      horizonColor: '#3b4d70',
      ambientIntensity: 0.55,
      sunIntensity: 1.65,
    },
    objects,
    trafficCount: 10,
  };

  const settings: GameSettings = {
    shadowsEnabled: true,
    pixelRatioCap: 2,
    fov: 62,
    cameraMode: 'chase',
    audioEnabled: true,
    showColliders: false,
    trafficDensity: 10,
  };

  const files = buildModularProjectFiles(plan, world);

  return {
    id: 'tpl_indian_city_drive',
    title: plan.title,
    description: plan.description,
    prompt:
      'Create a realistic open-world Indian city driving game. Include a detailed city, roads, flyovers, traffic, cars, trees, buildings, a day-night cycle, rain, realistic lighting, vehicle physics, a third-person camera, mobile touch controls and PC keyboard controls.',
    dimension: '3d',
    plan,
    world,
    files,
    settings,
    diagnostics: [
      {
        id: 'diag_init',
        level: 'info',
        source: 'runtime',
        message: 'Starter blueprint verified and ready in Three.js PBR viewport.',
        timestamp: now,
        resolved: true,
      },
    ],
    versions: [],
    assetsUsed: [],
    createdAt: now,
    updatedAt: now,
    ownerId: 'workspace-user',
  };
}

export function createAlpineRallyStarterProject(): ProjectRecord {
  const now = new Date().toISOString();
  const base = createIndianCityStarterProject();
  const plan: GamePlan = {
    ...base.plan,
    title: 'Alpine Summit Rally 3D',
    description: 'High-altitude mountain pass rally simulator with pine forests, gravel switchbacks, golden-hour lighting, and checkpoint time trials.',
    scenes: ['Glacier Switchback', 'Pine Ridge Straight'],
    player: {
      ...base.plan.player,
      type: 'rally_car',
      name: 'WRX Alpine Coupe',
      color: '#2563eb',
      accentColor: '#facc15',
      topSpeed: 44,
      handling: 2.6,
    },
    missions: [
      {
        id: 'm_ridge',
        title: 'Pine Ridge Gate',
        description: 'Clear the northern alpine timber checkpoint.',
        targetPosition: { x: 0, y: 0, z: -110 },
        rewardPoints: 600,
        completed: false,
      },
      {
        id: 'm_valley',
        title: 'Valley Turnaround',
        description: 'Sweep through the eastern mountain road.',
        targetPosition: { x: 96, y: 0, z: 0 },
        rewardPoints: 800,
        completed: false,
      },
    ],
  };

  const world: GameWorldData = {
    terrain: {
      size: 460,
      segments: 72,
      maxElevation: 65,
      seed: 4.2,
      groundColor: '#2c3d2f',
      hillColor: '#4b5563',
      roadAsphaltColor: '#374151',
      hasMountains: true,
      hasWater: true,
      waterLevel: -2,
    },
    roads: base.world.roads,
    atmosphere: {
      timeOfDay: 'golden_hour',
      sunElevation: 22,
      dayNightCycleEnabled: false,
      dayNightSpeed: 0.3,
      weather: 'fog',
      rainIntensity: 0,
      fogDensity: 0.005,
      skyColor: '#1e3a5f',
      horizonColor: '#d97706',
      ambientIntensity: 0.65,
      sunIntensity: 1.9,
    },
    objects: Array.from({ length: 24 }, (_, i) => ({
      id: `alpine_pine_${i}`,
      name: `Alpine Pine ${i + 1}`,
      category: 'tree' as const,
      position: { x: i % 2 === 0 ? -20 - (i % 4) * 6 : 20 + (i % 4) * 6, y: 0, z: -140 + i * 12 },
      rotation: { x: 0, y: i * 0.5, z: 0 },
      scale: { x: 1, y: 1.1 + (i % 3) * 0.2, z: 1 },
      material: { color: '#1b4332', roughness: 0.85, metalness: 0.02 },
      physics: { collider: 'box' as const, isStatic: true, mass: 0 },
    })),
    trafficCount: 4,
  };

  return {
    ...base,
    id: 'tpl_alpine_rally_3d',
    title: plan.title,
    description: plan.description,
    prompt: 'Create a 3D alpine mountain rally driving game with pine trees, mountain ridges, fog, golden hour sun, and rally car physics.',
    plan,
    world,
    files: buildModularProjectFiles(plan, world),
    createdAt: now,
    updatedAt: now,
  };
}

export function createCyberRunner2DStarterProject(): ProjectRecord {
  const now = new Date().toISOString();
  const plan: GamePlan = {
    title: 'Cyber Roofs: Neon Runner 2D',
    description: 'Fast-paced 2D rooftop platformer & endless runner powered by Phaser 3 Arcade Physics with double-jump, moving skybridges, energy shards, and procedural synth audio.',
    gameType: '2D Action Platformer / Endless Runner',
    dimension: '2d',
    engine: 'phaser3-arcade',
    scenes: ['Sector 7 Rooftops', 'Transit Monorail'],
    environmentSummary: 'Layered parallax twilight skyline with glowing blue/violet rooftop ledges and laser hazards.',
    assetRequirements: [
      { query: 'runner sprite', category: 'obstacle', count: 1, priority: 'high' },
    ],
    player: {
      type: '2d_runner',
      name: 'Kira Strider',
      color: '#38bdf8',
      accentColor: '#a855f7',
      topSpeed: 320,
      acceleration: 1400,
      handling: 1,
      braking: 1200,
      mass: 70,
      spawnPosition: { x: 120, y: 260, z: 0 },
    },
    controls: {
      keyboard: ['A / D or Left / Right: Run', 'W / Space / Up: Jump & Double Jump', 'R: Restart'],
      touch: ['Left / Right Pad', 'Jump Button'],
    },
    mechanics: ['Double jump', 'Moving platforms', 'Collectible energy shards', 'Score & lives'],
    lightingSummary: '2D parallax twilight gradient with bloom-accented neon rooftop edges.',
    audioEffects: ['Jump synth sweep', 'Shard pickup arpeggio', 'Hazard impact'],
    physicsSummary: '2D AABB platform collision, gravity integration, coyote jump buffer.',
    missions: [
      {
        id: 'm_shards',
        title: 'Collect 5 Energy Shards',
        description: 'Leap across skyline platforms and gather all glowing shards.',
        targetPosition: { x: 1100, y: 200, z: 0 },
        rewardPoints: 500,
        completed: false,
      },
    ],
    uiElements: ['Score Counter', 'Health Hearts', 'Combo Timer'],
  };

  const world: GameWorldData = {
    terrain: {
      size: 1600,
      segments: 1,
      maxElevation: 0,
      seed: 1,
      groundColor: '#0f172a',
      hillColor: '#1e1b4b',
      roadAsphaltColor: '#1e293b',
      hasMountains: false,
      hasWater: false,
      waterLevel: 0,
    },
    roads: [],
    atmosphere: {
      timeOfDay: 'night',
      sunElevation: -10,
      dayNightCycleEnabled: false,
      dayNightSpeed: 0,
      weather: 'clear',
      rainIntensity: 0,
      fogDensity: 0,
      skyColor: '#060919',
      horizonColor: '#1e1b4b',
      ambientIntensity: 0.8,
      sunIntensity: 0.5,
    },
    objects: [],
    trafficCount: 0,
    world2d: {
      subgenre: 'platformer',
      gravity: 1350,
      scrollSpeed: 210,
      skyTopColor: '#060919',
      skyBottomColor: '#1e1b4b',
      groundColor: '#0f172a',
      accentColor: '#7c3aed',
      playerColor: '#38bdf8',
      platforms: [
        { x: 0, y: 360, w: 360, h: 140, kind: 'solid' },
        { x: 420, y: 310, w: 220, h: 26, kind: 'solid' },
        { x: 690, y: 250, w: 180, h: 24, kind: 'moving' },
        { x: 920, y: 330, w: 280, h: 170, kind: 'solid' },
        { x: 1020, y: 312, w: 50, h: 18, kind: 'hazard' },
        { x: 1250, y: 270, w: 240, h: 26, kind: 'solid' },
        { x: 1540, y: 210, w: 260, h: 290, kind: 'solid' },
      ],
      collectibles: [
        { id: 'c1', x: 500, y: 265, value: 100 },
        { id: 'c2', x: 770, y: 205, value: 100 },
        { id: 'c3', x: 980, y: 280, value: 100 },
        { id: 'c4', x: 1350, y: 220, value: 150 },
        { id: 'c5', x: 1650, y: 160, value: 250 },
      ],
    },
  };

  return {
    id: 'tpl_cyber_runner_2d',
    title: plan.title,
    description: plan.description,
    prompt: 'Create a 2D cyberpunk rooftop runner platformer with double jump, moving platforms, laser hazards, and energy collectibles.',
    dimension: '2d',
    plan,
    world,
    files: buildModularProjectFiles(plan, world),
    settings: {
      shadowsEnabled: false,
      pixelRatioCap: 2,
      fov: 60,
      cameraMode: 'top_down',
      audioEnabled: true,
      showColliders: false,
      trafficDensity: 0,
    },
    diagnostics: [
      {
        id: 'diag_2d_init',
        level: 'info',
        source: 'phaser3',
        message: 'Phaser 3 Arcade Physics 2D runtime verified.',
        timestamp: now,
        resolved: true,
      },
    ],
    versions: [],
    assetsUsed: [],
    createdAt: now,
    updatedAt: now,
    ownerId: 'workspace-user',
  };
}

export function getStarterTemplates(): ProjectRecord[] {
  return [
    createIndianCityStarterProject(),
    createAlpineRallyStarterProject(),
    createCyberRunner2DStarterProject(),
  ];
}
