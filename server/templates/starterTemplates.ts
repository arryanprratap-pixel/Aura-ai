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

  const apiBridgeTs = `// Generated Game API Bridge — connects exported game runtime to live HTTPS feeds or server proxy endpoints
export interface LiveWeatherFeed {
  temperatureC: number;
  rainMm: number;
  weatherCode: number;
  windKmh: number;
  mode: 'clear' | 'rain' | 'monsoon' | 'fog';
}

export async function syncLiveWeatherFromApi(
  endpointUrl = 'https://api.open-meteo.com/v1/forecast?latitude=19.0760&longitude=72.8777&current=temperature_2m,rain,weather_code,wind_speed_10m'
): Promise<LiveWeatherFeed> {
  const res = await fetch(endpointUrl, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(\`Weather API responded with HTTP \${res.status}\`);
  const json = (await res.json()) as {
    current?: { temperature_2m?: number; rain?: number; weather_code?: number; wind_speed_10m?: number };
  };
  const c = json.current || {};
  const rainMm = Number(c.rain || 0);
  const code = Number(c.weather_code || 0);
  const mode: LiveWeatherFeed['mode'] =
    rainMm >= 2.5 || code >= 65
      ? 'monsoon'
      : rainMm > 0 || (code >= 51 && code <= 64)
      ? 'rain'
      : code === 45 || code === 48
      ? 'fog'
      : 'clear';
  return {
    temperatureC: Number(c.temperature_2m ?? 26),
    rainMm,
    weatherCode: code,
    windKmh: Number(c.wind_speed_10m ?? 8),
    mode,
  };
}

export async function submitGameScoreWebhook(
  endpointUrl: string,
  payload: { player: string; score: number; distanceMeters?: number; gameTitle: string }
): Promise<{ ok: boolean; status: number }> {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, sentAt: new Date().toISOString() }),
  });
  return { ok: res.ok, status: res.status };
}
`;

  const mainTs =
    plan.dimension === '2d'
      ? `// Entry runtime module for ${plan.title}
// Engine: Phaser 3 (${plan.engine}) · Language: TypeScript · Build: Vite
import Phaser from 'phaser';
import config from './gameConfig.json';
import sceneData from './worldScene.json';

interface PlatformSpec {
  x: number;
  y: number;
  w: number;
  h: number;
  kind?: 'solid' | 'moving' | 'hazard';
}

interface CollectibleSpec {
  id: string;
  x: number;
  y: number;
  value: number;
}

class GeneratedPhaserScene extends Phaser.Scene {
  private player!: Phaser.Physics.Arcade.Sprite;
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private wasd!: { up: Phaser.Input.Keyboard.Key; left: Phaser.Input.Keyboard.Key; right: Phaser.Input.Keyboard.Key };
  private movingPlatforms: Array<{ sprite: Phaser.Physics.Arcade.Image; baseX: number; phase: number }> = [];
  private jumpsUsed = 0;
  private score = 0;
  private scoreText!: Phaser.GameObjects.Text;
  private touchState = { left: false, right: false, jumpQueued: false };
  private audioCtx: AudioContext | null = null;

  constructor() {
    super('MainScene');
  }

  private playTone(freq: number, dur = 0.12, type: OscillatorType = 'triangle') {
    try {
      if (!this.audioCtx) {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AC) this.audioCtx = new AC();
      }
      if (!this.audioCtx) return;
      if (this.audioCtx.state === 'suspended') void this.audioCtx.resume();
      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, this.audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.35, this.audioCtx.currentTime + dur);
      gain.gain.setValueAtTime(0.08, this.audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.audioCtx.currentTime + dur);
      osc.connect(gain).connect(this.audioCtx.destination);
      osc.start();
      osc.stop(this.audioCtx.currentTime + dur);
    } catch {
      // ignore autoplay blocks
    }
  }

  create() {
    const w2d = sceneData.world2d;
    const skyTop = w2d?.skyTopColor || '#060919';
    const accent = w2d?.accentColor || '#7c3aed';
    const playerColor = w2d?.playerColor || '#38bdf8';

    this.cameras.main.setBackgroundColor(skyTop);
    this.physics.world.setBounds(0, 0, 2600, 720);
    this.cameras.main.setBounds(0, 0, 2600, 720);

    // Procedural pixel textures (zero external image files)
    const g = this.make.graphics({ x: 0, y: 0 });
    g.fillStyle(Phaser.Display.Color.HexStringToColor(playerColor).color, 1);
    g.fillRoundedRect(0, 0, 34, 44, 8);
    g.fillStyle(0xffffff, 0.85);
    g.fillRoundedRect(18, 9, 10, 8, 3);
    g.generateTexture('player_tex', 34, 44);
    g.clear();

    g.fillStyle(0x1e293b, 1);
    g.fillRect(0, 0, 64, 32);
    g.fillStyle(Phaser.Display.Color.HexStringToColor(accent).color, 1);
    g.fillRect(0, 0, 64, 5);
    g.generateTexture('plat_solid', 64, 32);
    g.clear();

    g.fillStyle(0xef4444, 1);
    g.fillTriangle(0, 24, 16, 0, 32, 24);
    g.generateTexture('hazard_tex', 32, 24);
    g.clear();

    g.fillStyle(0xfbbf24, 1);
    g.fillCircle(12, 12, 11);
    g.fillStyle(0xfef3c7, 1);
    g.fillCircle(9, 9, 4);
    g.generateTexture('shard_tex', 24, 24);
    g.destroy();

    const solids = this.physics.add.staticGroup();
    const hazards = this.physics.add.staticGroup();
    const platforms: PlatformSpec[] = (w2d?.platforms || []) as PlatformSpec[];

    for (const p of platforms) {
      if (p.kind === 'hazard') {
        const h = hazards.create(p.x + p.w / 2, p.y + p.h / 2, 'hazard_tex') as Phaser.Physics.Arcade.Image;
        h.setDisplaySize(p.w, p.h).refreshBody();
      } else if (p.kind === 'moving') {
        const mp = this.physics.add.image(p.x + p.w / 2, p.y + p.h / 2, 'plat_solid');
        mp.setDisplaySize(p.w, p.h);
        mp.setImmovable(true);
        (mp.body as Phaser.Physics.Arcade.Body).allowGravity = false;
        this.movingPlatforms.push({ sprite: mp, baseX: p.x + p.w / 2, phase: p.x * 0.01 });
      } else {
        const sp = solids.create(p.x + p.w / 2, p.y + p.h / 2, 'plat_solid') as Phaser.Physics.Arcade.Image;
        sp.setDisplaySize(p.w, p.h).refreshBody();
      }
    }

    const spawn = config.player?.spawnPosition || { x: 100, y: 240 };
    this.player = this.physics.add.sprite(spawn.x, spawn.y, 'player_tex');
    this.player.setCollideWorldBounds(true);
    this.player.setBounce(0.08);
    this.cameras.main.startFollow(this.player, true, 0.09, 0.09);

    this.physics.add.collider(this.player, solids);
    for (const mp of this.movingPlatforms) {
      this.physics.add.collider(this.player, mp.sprite);
    }
    this.physics.add.overlap(this.player, hazards, () => {
      this.playTone(140, 0.25, 'sawtooth');
      this.player.setPosition(spawn.x, spawn.y);
      this.player.setVelocity(0, 0);
    });

    const shards = this.physics.add.group({ allowGravity: false });
    const collectibles: CollectibleSpec[] = (w2d?.collectibles || []) as CollectibleSpec[];
    for (const c of collectibles) {
      const item = shards.create(c.x, c.y, 'shard_tex') as Phaser.Physics.Arcade.Sprite;
      item.setData('value', c.value || 100);
    }
    this.physics.add.overlap(this.player, shards, (_p, item) => {
      const sprite = item as Phaser.Physics.Arcade.Sprite;
      const val = Number(sprite.getData('value') || 100);
      sprite.destroy();
      this.score += val;
      this.scoreText.setText(\`\${config.title} · Score: \${this.score}\`);
      this.playTone(620, 0.14, 'sine');
    });

    this.scoreText = this.add
      .text(20, 20, \`\${config.title} · Score: 0\`, {
        fontSize: '18px',
        fontStyle: 'bold',
        color: '#f8fafc',
        backgroundColor: 'rgba(15,23,42,0.78)',
        padding: { x: 10, y: 6 },
      })
      .setScrollFactor(0);

    this.cursors = this.input.keyboard!.createCursorKeys();
    this.wasd = {
      up: this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.W),
      left: this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.A),
      right: this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.D),
    };

    const bindTouch = (id: string, key: 'left' | 'right' | 'jump') => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (key === 'jump') this.touchState.jumpQueued = true;
        else this.touchState[key] = true;
      });
      el.addEventListener('pointerup', () => {
        if (key !== 'jump') this.touchState[key] = false;
      });
      el.addEventListener('pointerleave', () => {
        if (key !== 'jump') this.touchState[key] = false;
      });
    };
    bindTouch('touch-left', 'left');
    bindTouch('touch-right', 'right');
    bindTouch('touch-jump', 'jump');
  }

  update(time: number) {
    for (const mp of this.movingPlatforms) {
      const nx = mp.baseX + Math.sin(time * 0.002 + mp.phase) * 75;
      mp.sprite.setX(nx);
      (mp.sprite.body as Phaser.Physics.Arcade.Body).updateFromGameObject();
    }

    const body = this.player.body as Phaser.Physics.Arcade.Body;
    if (body.blocked.down || body.touching.down) {
      this.jumpsUsed = 0;
    }

    const left = this.cursors.left.isDown || this.wasd.left.isDown || this.touchState.left;
    const right = this.cursors.right.isDown || this.wasd.right.isDown || this.touchState.right;
    const speed = config.player?.topSpeed || 320;

    if (left) {
      this.player.setVelocityX(-speed);
      this.player.setFlipX(true);
    } else if (right) {
      this.player.setVelocityX(speed);
      this.player.setFlipX(false);
    } else {
      this.player.setVelocityX(0);
    }

    const jumpPressed =
      Phaser.Input.Keyboard.JustDown(this.cursors.up) ||
      Phaser.Input.Keyboard.JustDown(this.cursors.space) ||
      Phaser.Input.Keyboard.JustDown(this.wasd.up) ||
      this.touchState.jumpQueued;
    this.touchState.jumpQueued = false;

    if (jumpPressed && this.jumpsUsed < 2) {
      this.player.setVelocityY(-560);
      this.jumpsUsed += 1;
      this.playTone(360 + this.jumpsUsed * 120, 0.12, 'triangle');
    }

    if (this.player.y > 690) {
      const spawn = config.player?.spawnPosition || { x: 100, y: 240 };
      this.player.setPosition(spawn.x, spawn.y);
      this.player.setVelocity(0, 0);
    }
  }
}

export function bootGame(parentId = 'app') {
  return new Phaser.Game({
    type: Phaser.AUTO,
    parent: parentId,
    width: window.innerWidth || 960,
    height: window.innerHeight || 540,
    scale: { mode: Phaser.Scale.RESIZE, autoCenter: Phaser.Scale.CENTER_BOTH },
    physics: {
      default: 'arcade',
      arcade: { gravity: { x: 0, y: sceneData.world2d?.gravity || 1350 } },
    },
    scene: [GeneratedPhaserScene],
  });
}

if (typeof document !== 'undefined' && document.getElementById('app')) {
  bootGame('app');
}
`
      : `// Entry runtime module for ${plan.title}
// Engine: Three.js PBR (${plan.engine}) · Language: TypeScript · Build: Vite
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import config from './gameConfig.json';
import sceneData from './worldScene.json';
import { sampleTerrainHeight } from './world/terrain';
import { stepVehiclePhysics, type VehiclePhysicsState } from './entities/player';

interface BoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function createProceduralAsphaltTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1b212a';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 4500; i += 1) {
    const shade = 20 + Math.floor(Math.random() * 26);
    ctx.fillStyle = \`rgb(\${shade},\${shade + 3},\${shade + 7})\`;
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(14, 0, 10, 512);
  ctx.fillRect(488, 0, 10, 512);
  ctx.fillStyle = '#facc15';
  for (let y = 0; y < 512; y += 64) ctx.fillRect(251, y + 8, 10, 36);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 20);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBuildingWindowTexture(accent = '#f59e0b'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#131d2e';
  ctx.fillRect(0, 0, 256, 512);
  for (let y = 16; y < 496; y += 26) {
    for (let x = 14; x < 242; x += 28) {
      const lit = Math.random() > 0.35;
      ctx.fillStyle = lit ? (Math.random() > 0.5 ? accent : '#93c5fd') : '#1e293b';
      ctx.fillRect(x, y, 16, 15);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildPlayerCarMesh(primary: string, accent: string): THREE.Group {
  const car = new THREE.Group();
  const shape = new THREE.Shape();
  shape.moveTo(-2.35, 0.22);
  shape.lineTo(2.35, 0.22);
  shape.lineTo(2.42, 0.56);
  shape.lineTo(1.18, 0.72);
  shape.lineTo(0.44, 1.24);
  shape.lineTo(-0.85, 1.26);
  shape.lineTo(-1.82, 0.8);
  shape.lineTo(-2.4, 0.72);
  shape.closePath();

  const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: 1.9, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 3 });
  bodyGeo.translate(0, 0, -0.95);
  bodyGeo.rotateY(Math.PI / 2);
  const paintMat = new THREE.MeshPhysicalMaterial({ color: primary, metalness: 0.55, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.08 });
  const body = new THREE.Mesh(bodyGeo, paintMat);
  body.castShadow = true;
  car.add(body);

  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.03, 3.6),
    new THREE.MeshStandardMaterial({ color: accent, roughness: 0.25, metalness: 0.4 })
  );
  stripe.position.set(0, 0.76, -0.2);
  car.add(stripe);

  const glass = new THREE.Mesh(
    new THREE.BoxGeometry(1.62, 0.42, 2.0),
    new THREE.MeshPhysicalMaterial({ color: '#09111f', roughness: 0.06, metalness: 0.9, clearcoat: 1 })
  );
  glass.position.set(0, 1.02, 0.05);
  car.add(glass);

  const tireMat = new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.85 });
  const rimMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', metalness: 0.92, roughness: 0.16 });
  for (const [wx, wz] of [[-0.98, 1.48], [0.98, 1.48], [-0.98, -1.48], [0.98, -1.48]]) {
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.26, 20), tireMat);
    tire.rotation.z = Math.PI / 2;
    tire.position.set(wx, 0.38, wz);
    tire.castShadow = true;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.28, 14), rimMat);
    rim.rotation.z = Math.PI / 2;
    rim.position.set(wx, 0.38, wz);
    car.add(tire, rim);
  }
  return car;
}

export function bootGame(container: HTMLElement | string = 'app') {
  const host = typeof container === 'string' ? document.getElementById(container) || document.body : container;
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  host.innerHTML = '';
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(config.atmosphere.skyColor || '#1a2540');
  scene.fog = new THREE.FogExp2(config.atmosphere.horizonColor || '#3b4d70', config.atmosphere.fogDensity || 0.004);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.25, 900);
  scene.add(new THREE.HemisphereLight('#93c5fd', '#1f2937', config.atmosphere.ambientIntensity || 0.75));
  const sun = new THREE.DirectionalLight('#fff5db', config.atmosphere.sunIntensity || 2.1);
  sun.position.set(85, 110, 60);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -160;
  sun.shadow.camera.right = 160;
  sun.shadow.camera.top = 160;
  sun.shadow.camera.bottom = -160;
  scene.add(sun);

  const terrainSize = config.terrain.size || 460;
  const groundGeo = new THREE.PlaneGeometry(terrainSize, terrainSize, 64, 64);
  groundGeo.rotateX(-Math.PI / 2);
  const posAttr = groundGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i += 1) {
    posAttr.setY(i, sampleTerrainHeight(posAttr.getX(i), posAttr.getZ(i), config.terrain));
  }
  groundGeo.computeVertexNormals();
  const ground = new THREE.Mesh(
    groundGeo,
    new THREE.MeshStandardMaterial({ color: config.terrain.groundColor || '#1f2e24', roughness: 0.92, metalness: 0.04 })
  );
  ground.receiveShadow = true;
  scene.add(ground);

  const roadTex = createProceduralAsphaltTexture();
  for (const r of sceneData.roads) {
    const dx = r.end.x - r.start.x;
    const dz = r.end.z - r.start.z;
    const len = Math.hypot(dx, dz);
    const roadMesh = new THREE.Mesh(
      new THREE.BoxGeometry(r.width, 0.16, len),
      new THREE.MeshStandardMaterial({ map: roadTex, roughness: config.atmosphere.weather === 'rain' ? 0.18 : 0.68, metalness: 0.35 })
    );
    roadMesh.position.set((r.start.x + r.end.x) / 2, (r.elevationHeight || 0) + 0.08, (r.start.z + r.end.z) / 2);
    roadMesh.rotation.y = Math.atan2(dx, dz);
    roadMesh.receiveShadow = true;
    scene.add(roadMesh);
  }

  const colliders: BoxCollider[] = [];
  const winTex = createBuildingWindowTexture(config.player.accentColor || '#f59e0b');
  for (const obj of sceneData.objects) {
    const sx = obj.scale?.x || 1;
    const sy = obj.scale?.y || 1;
    const sz = obj.scale?.z || 1;
    let mesh: THREE.Object3D;
    if (obj.category === 'skyscraper' || obj.category === 'building') {
      const h = (obj.category === 'skyscraper' ? 32 : 14) * sy;
      const w = 11 * sx;
      const d = 11 * sz;
      const b = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        new THREE.MeshStandardMaterial({ map: winTex, color: obj.material?.color || '#1e293b', roughness: 0.28, metalness: 0.72 })
      );
      b.position.y = h / 2;
      b.castShadow = true;
      b.receiveShadow = true;
      mesh = b;
      colliders.push({ minX: obj.position.x - w / 2, maxX: obj.position.x + w / 2, minZ: obj.position.z - d / 2, maxZ: obj.position.z + d / 2 });
    } else if (obj.category === 'tree') {
      const g = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.38, 4.4 * sy, 8), new THREE.MeshStandardMaterial({ color: '#5c4033', roughness: 0.9 }));
      trunk.position.y = 2.2 * sy;
      const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(2.4 * sx, 1), new THREE.MeshStandardMaterial({ color: obj.material?.color || '#2d6a4f', roughness: 0.8 }));
      crown.position.y = 4.9 * sy;
      crown.castShadow = true;
      g.add(trunk, crown);
      mesh = g;
    } else {
      const g = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 6.5, 8), new THREE.MeshStandardMaterial({ color: '#94a3b8', metalness: 0.85, roughness: 0.3 }));
      pole.position.y = 3.25;
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 10), new THREE.MeshStandardMaterial({ color: '#fef08a', emissive: '#fbbf24', emissiveIntensity: 2 }));
      bulb.position.y = 6.5;
      g.add(pole, bulb);
      mesh = g;
    }
    mesh.position.set(obj.position.x, obj.position.y, obj.position.z);
    scene.add(mesh);
  }

  const playerMesh = buildPlayerCarMesh(config.player.color || '#e11d48', config.player.accentColor || '#f59e0b');
  scene.add(playerMesh);

  let state: VehiclePhysicsState = {
    x: config.player.spawnPosition?.x || 0,
    y: 0,
    z: config.player.spawnPosition?.z || 36,
    heading: 0,
    speed: 0,
    steerAngle: 0,
    boostCharge: 1,
  };

  const keys = new Set<string>();
  window.addEventListener('keydown', (e) => keys.add(e.code));
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  let last = performance.now();
  const loop = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const throttle = keys.has('KeyW') || keys.has('ArrowUp') ? 1 : keys.has('KeyS') || keys.has('ArrowDown') ? -0.75 : 0;
    const brake = keys.has('Space') ? 1 : 0;
    const steer = (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) - (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0);
    const boost = keys.has('ShiftLeft') || keys.has('ShiftRight');

    const prevX = state.x;
    const prevZ = state.z;
    state = stepVehiclePhysics(state, { throttle, brake, steer, boost }, dt);
    const r = 1.65;
    for (const c of colliders) {
      if (state.x + r > c.minX && state.x - r < c.maxX && state.z + r > c.minZ && state.z - r < c.maxZ) {
        state.x = prevX;
        state.z = prevZ;
        state.speed *= -0.35;
        break;
      }
    }

    const groundY = sampleTerrainHeight(state.x, state.z, config.terrain);
    playerMesh.position.set(state.x, groundY, state.z);
    playerMesh.rotation.y = state.heading;

    const camBack = 9.5;
    const cx = state.x + Math.sin(state.heading) * camBack;
    const cz = state.z + Math.cos(state.heading) * camBack;
    camera.position.lerp(new THREE.Vector3(cx, groundY + 4.4, cz), 1 - Math.exp(-8 * dt));
    camera.lookAt(state.x - Math.sin(state.heading) * 6, groundY + 1.4, state.z - Math.cos(state.heading) * 6);

    renderer.render(scene, camera);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  return {
    title: config.title,
    dimension: config.dimension,
    engine: config.engine,
    roads: sceneData.roads.length,
    entities: sceneData.objects.length,
    missions: config.missions.length,
  };
}

if (typeof document !== 'undefined' && document.getElementById('app')) {
  bootGame('app');
}
`;

  const standaloneHtml = buildStandalonePlayableHtml(plan, world);

  const readmeMd = `# ${plan.title}

${plan.description}

## Quick Play (Zero Install)
Open \`standalone.html\` directly in any desktop or mobile browser, or run the full TypeScript + Vite project:
\`\`\`bash
npm install
npm run dev
\`\`\`

## Engine & Controls
- Engine: \`${plan.engine}\`
- Keyboard: ${plan.controls.keyboard.join(', ')}
- Mobile Touch: ${plan.controls.touch.join(', ')}

## Missions
${plan.missions.map((m, i) => `${i + 1}. **${m.title}** (+${m.rewardPoints} pts) — ${m.description}`).join('\n')}
`;

  return [
    { path: 'src/main.ts', language: 'typescript', content: mainTs },
    { path: 'standalone.html', language: 'html', content: standaloneHtml },
    { path: 'src/gameConfig.json', language: 'json', content: gameConfigJson },
    { path: 'src/worldScene.json', language: 'json', content: worldSceneJson },
    { path: 'src/world/terrain.ts', language: 'typescript', content: terrainTs },
    { path: 'src/entities/player.ts', language: 'typescript', content: playerTs },
    { path: 'src/systems/weather.ts', language: 'typescript', content: weatherTs },
    { path: 'src/systems/apiBridge.ts', language: 'typescript', content: apiBridgeTs },
    { path: 'README.md', language: 'markdown', content: readmeMd },
  ];
}

export function buildStandalonePlayableHtml(plan: GamePlan, world: GameWorldData): string {
  const safeTitle = plan.title.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const specJson = JSON.stringify({ plan, world }).replace(/</g, '\\u003c');

  if (plan.dimension === '2d') {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no" />
  <title>${safeTitle}</title>
  <style>
    *{box-sizing:border-box;margin:0;padding:0;user-select:none;-webkit-user-select:none}
    body{background:#060919;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;overflow:hidden;touch-action:none}
    #hud{position:fixed;top:12px;left:12px;z-index:20;background:rgba(9,14,28,.82);border:1px solid rgba(148,163,184,.25);border-radius:12px;padding:10px 14px;backdrop-filter:blur(8px)}
    #hud h1{font-size:14px;font-weight:700;margin-bottom:2px}
    #hud p{font-size:12px;color:#cbd5e1}
    #touch-controls{position:fixed;inset:auto 14px 18px 14px;z-index:20;display:flex;justify-content:space-between;align-items:flex-end;pointer-events:none}
    .pad-group{display:flex;gap:10px;pointer-events:auto}
    .btn{width:62px;height:62px;border-radius:16px;border:1px solid rgba(255,255,255,.25);background:rgba(15,23,42,.78);color:#fff;font-size:18px;font-weight:700;display:flex;align-items:center;justify-content:center;backdrop-filter:blur(6px)}
    .btn:active{background:rgba(124,58,237,.85);transform:scale(.95)}
    .btn-jump{width:84px;background:rgba(124,58,237,.65)}
  </style>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/phaser/3.88.2/phaser.min.js"></script>
</head>
<body>
  <div id="hud"><h1>${safeTitle}</h1><p id="hud-stat">Score: 0 · A/D or Touch to Move · Space/Jump (Double Jump)</p></div>
  <div id="app"></div>
  <div id="touch-controls">
    <div class="pad-group">
      <button class="btn" id="touch-left" aria-label="Left">◀</button>
      <button class="btn" id="touch-right" aria-label="Right">▶</button>
    </div>
    <div class="pad-group">
      <button class="btn btn-jump" id="touch-jump" aria-label="Jump">JUMP</button>
    </div>
  </div>
  <script id="game-spec" type="application/json">${specJson}</script>
  <script>
    const spec = JSON.parse(document.getElementById('game-spec').textContent);
    const w2d = spec.world.world2d || { gravity: 1350, skyTopColor: '#060919', accentColor: '#7c3aed', playerColor: '#38bdf8', platforms: [], collectibles: [] };
    const touch = { left: false, right: false, jump: false };
    let score = 0;
    const bindBtn = (id, key) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); touch[key] = true; });
      el.addEventListener('pointerup', () => { if (key !== 'jump') touch[key] = false; });
      el.addEventListener('pointerleave', () => { if (key !== 'jump') touch[key] = false; });
    };
    bindBtn('touch-left', 'left');
    bindBtn('touch-right', 'right');
    bindBtn('touch-jump', 'jump');

    class Scene2D extends Phaser.Scene {
      create() {
        this.cameras.main.setBackgroundColor(w2d.skyTopColor || '#060919');
        this.physics.world.setBounds(0, 0, 2600, 720);
        this.cameras.main.setBounds(0, 0, 2600, 720);
        const g = this.make.graphics({ x: 0, y: 0 });
        g.fillStyle(Phaser.Display.Color.HexStringToColor(w2d.playerColor || '#38bdf8').color, 1);
        g.fillRoundedRect(0, 0, 34, 44, 8);
        g.generateTexture('player', 34, 44);
        g.clear();
        g.fillStyle(0x1e293b, 1); g.fillRect(0, 0, 64, 32);
        g.fillStyle(Phaser.Display.Color.HexStringToColor(w2d.accentColor || '#7c3aed').color, 1); g.fillRect(0, 0, 64, 5);
        g.generateTexture('plat', 64, 32);
        g.clear();
        g.fillStyle(0xef4444, 1); g.fillTriangle(0, 24, 16, 0, 32, 24);
        g.generateTexture('haz', 32, 24);
        g.clear();
        g.fillStyle(0xfbbf24, 1); g.fillCircle(12, 12, 11);
        g.generateTexture('orb', 24, 24);
        g.destroy();

        const solids = this.physics.add.staticGroup();
        const hazards = this.physics.add.staticGroup();
        this.moving = [];
        for (const p of (w2d.platforms || [])) {
          if (p.kind === 'hazard') hazards.create(p.x + p.w / 2, p.y + p.h / 2, 'haz').setDisplaySize(p.w, p.h).refreshBody();
          else if (p.kind === 'moving') {
            const mp = this.physics.add.image(p.x + p.w / 2, p.y + p.h / 2, 'plat').setDisplaySize(p.w, p.h).setImmovable(true);
            mp.body.allowGravity = false;
            this.moving.push({ sprite: mp, baseX: p.x + p.w / 2, phase: p.x * 0.01 });
          } else solids.create(p.x + p.w / 2, p.y + p.h / 2, 'plat').setDisplaySize(p.w, p.h).refreshBody();
        }
        const sp = spec.plan.player.spawnPosition || { x: 100, y: 220 };
        this.player = this.physics.add.sprite(sp.x, sp.y, 'player').setCollideWorldBounds(true);
        this.cameras.main.startFollow(this.player, true, 0.1, 0.1);
        this.physics.add.collider(this.player, solids);
        for (const m of this.moving) this.physics.add.collider(this.player, m.sprite);
        this.physics.add.overlap(this.player, hazards, () => { this.player.setPosition(sp.x, sp.y); this.player.setVelocity(0, 0); });
        const orbs = this.physics.add.group({ allowGravity: false });
        for (const c of (w2d.collectibles || [])) orbs.create(c.x, c.y, 'orb').setData('val', c.value || 100);
        this.physics.add.overlap(this.player, orbs, (_pl, orb) => {
          score += orb.getData('val') || 100;
          orb.destroy();
          document.getElementById('hud-stat').textContent = 'Score: ' + score;
        });
        this.cursors = this.input.keyboard.createCursorKeys();
        this.wasd = this.input.keyboard.addKeys({ up: 'W', left: 'A', right: 'D' });
        this.jumps = 0;
      }
      update(t) {
        for (const m of this.moving) { m.sprite.setX(m.baseX + Math.sin(t * 0.002 + m.phase) * 75); m.sprite.body.updateFromGameObject(); }
        if (this.player.body.blocked.down || this.player.body.touching.down) this.jumps = 0;
        const speed = spec.plan.player.topSpeed || 320;
        if (this.cursors.left.isDown || this.wasd.left.isDown || touch.left) this.player.setVelocityX(-speed);
        else if (this.cursors.right.isDown || this.wasd.right.isDown || touch.right) this.player.setVelocityX(speed);
        else this.player.setVelocityX(0);
        const jp = Phaser.Input.Keyboard.JustDown(this.cursors.up) || Phaser.Input.Keyboard.JustDown(this.cursors.space) || Phaser.Input.Keyboard.JustDown(this.wasd.up) || touch.jump;
        touch.jump = false;
        if (jp && this.jumps < 2) { this.player.setVelocityY(-560); this.jumps++; }
        if (this.player.y > 690) { const sp = spec.plan.player.spawnPosition || { x: 100, y: 220 }; this.player.setPosition(sp.x, sp.y); this.player.setVelocity(0, 0); }
      }
    }
    new Phaser.Game({ type: Phaser.AUTO, parent: 'app', width: window.innerWidth, height: window.innerHeight, scale: { mode: Phaser.Scale.RESIZE }, physics: { default: 'arcade', arcade: { gravity: { y: w2d.gravity || 1350 } } }, scene: [Scene2D] });
  </script>
</body>
</html>`;
  }

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no" />
  <title>${safeTitle}</title>
  <style>
    *{box-sizing:border-box;margin:0;padding:0;user-select:none;-webkit-user-select:none}
    body{background:#060911;color:#f1f5f9;font-family:system-ui,-apple-system,sans-serif;overflow:hidden;touch-action:none}
    #hud{position:fixed;top:14px;left:14px;z-index:20;background:rgba(10,16,30,.78);border:1px solid rgba(148,163,184,.25);border-radius:14px;padding:12px 16px;backdrop-filter:blur(10px);min-width:220px}
    #hud h1{font-size:15px;font-weight:700;letter-spacing:.01em;margin-bottom:4px}
    #stats{font-size:13px;font-weight:600;color:#38bdf8}
    #mission{font-size:11px;color:#cbd5e1;margin-top:4px}
    #touch-ui{position:fixed;inset:auto 16px 18px 16px;z-index:20;display:flex;justify-content:space-between;align-items:flex-end;pointer-events:none}
    #joy-base{width:118px;height:118px;border-radius:50%;background:rgba(15,23,42,.62);border:2px solid rgba(148,163,184,.35);position:relative;pointer-events:auto;touch-action:none}
    #joy-knob{width:48px;height:48px;border-radius:50%;background:rgba(248,250,252,.85);position:absolute;left:33px;top:33px;box-shadow:0 4px 16px rgba(0,0,0,.4)}
    #actions{display:flex;gap:10px;pointer-events:auto}
    .act{padding:14px 16px;border-radius:14px;border:1px solid rgba(255,255,255,.25);background:rgba(15,23,42,.75);color:#fff;font-size:12px;font-weight:700}
    .act:active{transform:scale(.95);background:rgba(225,29,72,.8)}
    .act-boost{background:rgba(245,158,11,.78);color:#0f172a}
  </style>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>
</head>
<body>
  <div id="hud">
    <h1>${safeTitle}</h1>
    <div id="stats">0 km/h · Boost 100% · Score 0</div>
    <div id="mission">WASD / Arrows + Shift Boost + Space Brake + C Camera</div>
  </div>
  <div id="app"></div>
  <div id="touch-ui">
    <div id="joy-base"><div id="joy-knob"></div></div>
    <div id="actions">
      <button class="act" id="btn-cam">CAM</button>
      <button class="act" id="btn-brake">BRAKE</button>
      <button class="act act-boost" id="btn-boost">NITRO</button>
    </div>
  </div>
  <script id="game-spec" type="application/json">${specJson}</script>
  <script>
    const spec = JSON.parse(document.getElementById('game-spec').textContent);
    const { plan, world } = spec;
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    document.getElementById('app').appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(world.atmosphere.skyColor || '#1a2540');
    scene.fog = new THREE.FogExp2(world.atmosphere.horizonColor || '#3b4d70', world.atmosphere.fogDensity || 0.004);

    // Atmospheric gradient sky dome
    const skyGeo = new THREE.SphereGeometry(540, 28, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { topColor: { value: new THREE.Color(world.atmosphere.skyColor || '#1a2540') }, bottomColor: { value: new THREE.Color(world.atmosphere.horizonColor || '#3b4d70') } },
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 topColor; uniform vec3 bottomColor; varying vec3 vP; void main(){ float h = clamp(normalize(vP).y * 1.4, 0.0, 1.0); gl_FragColor = vec4(mix(bottomColor, topColor, pow(h, 0.65)), 1.0); }'
    });
    scene.add(new THREE.Mesh(skyGeo, skyMat));

    const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.25, 950);
    scene.add(new THREE.HemisphereLight('#93c5fd', '#1f2937', world.atmosphere.ambientIntensity || 0.78));
    const sun = new THREE.DirectionalLight('#fff5db', world.atmosphere.sunIntensity || 2.1);
    sun.position.set(85, 110, 60);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -160; sun.shadow.camera.right = 160;
    sun.shadow.camera.top = 160; sun.shadow.camera.bottom = -160;
    scene.add(sun);

    const sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(14, 18, 14),
      new THREE.MeshBasicMaterial({ color: '#fff3c4', fog: false })
    );
    sunDisc.position.set(220, 260, 140);
    scene.add(sunDisc);

    function sampleH(x, z) {
      if (Math.abs(x) < 28 || Math.abs(z) < 28 || Math.hypot(x, z) < 75 || !world.terrain.hasMountains) return 0;
      const e = Math.max(0, (Math.hypot(x, z) - 85) / ((world.terrain.size || 460) * 0.38));
      const w = Math.sin(x * 0.032 + (world.terrain.seed || 1)) * Math.cos(z * 0.029) * 0.6 + 0.4;
      return Math.max(0, Math.pow(e, 1.45) * (world.terrain.maxElevation || 40) * (0.55 + 0.45 * w));
    }

    const tSize = world.terrain.size || 460;
    const gGeo = new THREE.PlaneGeometry(tSize, tSize, 64, 64);
    gGeo.rotateX(-Math.PI / 2);
    const pAttr = gGeo.attributes.position;
    for (let i = 0; i < pAttr.count; i++) pAttr.setY(i, sampleH(pAttr.getX(i), pAttr.getZ(i)));
    gGeo.computeVertexNormals();
    const ground = new THREE.Mesh(gGeo, new THREE.MeshStandardMaterial({ color: world.terrain.groundColor || '#1f2e24', roughness: 0.92 }));
    ground.receiveShadow = true;
    scene.add(ground);

    function roadTextures(wet) {
      const c = document.createElement('canvas'); c.width = 512; c.height = 512;
      const rC = document.createElement('canvas'); rC.width = 512; rC.height = 512;
      const ctx = c.getContext('2d'), rCtx = rC.getContext('2d');
      ctx.fillStyle = '#1b212a'; ctx.fillRect(0, 0, 512, 512);
      rCtx.fillStyle = wet ? '#707070' : '#c8c8c8'; rCtx.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 4200; i++) {
        const s = 22 + ((i * 13) % 24);
        ctx.fillStyle = 'rgb(' + s + ',' + (s + 3) + ',' + (s + 7) + ')';
        ctx.fillRect((i * 73) % 512, (i * 137) % 512, 2, 2);
      }
      if (wet) {
        rCtx.fillStyle = '#242424';
        for (let p = 0; p < 14; p++) {
          rCtx.beginPath();
          rCtx.ellipse((p * 113) % 512, (p * 179) % 512, 34, 18, 0.3, 0, Math.PI * 2);
          rCtx.fill();
        }
      }
      ctx.fillStyle = '#f8fafc'; ctx.fillRect(14, 0, 10, 512); ctx.fillRect(488, 0, 10, 512);
      ctx.fillStyle = '#facc15'; for (let y = 0; y < 512; y += 64) ctx.fillRect(251, y + 8, 10, 36);
      const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping; t.repeat.set(1, 20);
      const rt = new THREE.CanvasTexture(rC); rt.wrapS = THREE.RepeatWrapping; rt.wrapT = THREE.RepeatWrapping; rt.repeat.set(1, 20);
      return { map: t, roughnessMap: rt };
    }
    function facadeTexture(accent) {
      const c = document.createElement('canvas'); c.width = 256; c.height = 512;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#131d2e'; ctx.fillRect(0, 0, 256, 512);
      for (let y = 16; y < 496; y += 26) for (let x = 14; x < 242; x += 28) { ctx.fillStyle = ((x + y) % 56 === 0) ? accent : ((x * y) % 3 === 0 ? '#93c5fd' : '#1e293b'); ctx.fillRect(x, y, 16, 15); }
      return new THREE.CanvasTexture(c);
    }

    const isWet = world.atmosphere.weather === 'rain' || world.atmosphere.weather === 'monsoon';
    const rTex = roadTextures(isWet);
    const curbMat = new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.85 });
    for (const r of (world.roads || [])) {
      const dx = r.end.x - r.start.x, dz = r.end.z - r.start.z, len = Math.hypot(dx, dz);
      const grp = new THREE.Group();
      const surf = new THREE.Mesh(
        new THREE.BoxGeometry(r.width, 0.16, len),
        new THREE.MeshStandardMaterial({ map: rTex.map, roughnessMap: rTex.roughnessMap, roughness: isWet ? 0.42 : 0.88, metalness: isWet ? 0.35 : 0.12 })
      );
      surf.receiveShadow = true; grp.add(surf);
      const cL = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.28, len), curbMat); cL.position.x = -r.width / 2 - 0.3;
      const cR = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.28, len), curbMat); cR.position.x = r.width / 2 + 0.3;
      grp.add(cL, cR);
      grp.position.set((r.start.x + r.end.x) / 2, 0.08, (r.start.z + r.end.z) / 2);
      grp.rotation.y = Math.atan2(dx, dz);
      scene.add(grp);
    }

    const colliders = [];
    const gems = [];
    const fTex = facadeTexture(plan.player.accentColor || '#f59e0b');
    for (const o of (world.objects || [])) {
      const sx = o.scale?.x || 1, sy = o.scale?.y || 1, sz = o.scale?.z || 1;
      let m;
      if (o.category === 'skyscraper' || o.category === 'building' || o.category === 'village_house') {
        const h = (o.category === 'skyscraper' ? 34 : o.category === 'building' ? 14 : 5) * sy;
        const w = 11 * sx, d = 11 * sz;
        m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ map: fTex, color: o.material?.color || '#1e293b', roughness: 0.3, metalness: 0.65 }));
        m.position.y = h / 2; m.castShadow = true; m.receiveShadow = true;
        colliders.push({ minX: o.position.x - w / 2, maxX: o.position.x + w / 2, minZ: o.position.z - d / 2, maxZ: o.position.z + d / 2 });
      } else if (o.category === 'collectible') {
        m = new THREE.Mesh(new THREE.OctahedronGeometry(0.95, 0), new THREE.MeshStandardMaterial({ color: '#fbbf24', emissive: '#f59e0b', emissiveIntensity: 1.4, metalness: 0.8, roughness: 0.15 }));
        m.position.y = 1.4;
        gems.push({ mesh: m, x: o.position.x, z: o.position.z, taken: false });
      } else if (o.category === 'tree') {
        m = new THREE.Group();
        const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.38, 4.4 * sy, 8), new THREE.MeshStandardMaterial({ color: '#5c4033', roughness: 0.9 })); tr.position.y = 2.2 * sy;
        const cr = new THREE.Mesh(new THREE.IcosahedronGeometry(2.4 * sx, 1), new THREE.MeshStandardMaterial({ color: o.material?.color || '#2d6a4f', roughness: 0.8 })); cr.position.y = 4.9 * sy; cr.castShadow = true;
        m.add(tr, cr);
      } else {
        m = new THREE.Group();
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 6.5, 8), new THREE.MeshStandardMaterial({ color: '#94a3b8', metalness: 0.85, roughness: 0.3 })); p.position.y = 3.25;
        const b = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 10), new THREE.MeshStandardMaterial({ color: '#fef08a', emissive: '#fbbf24', emissiveIntensity: 2 })); b.position.y = 6.5;
        m.add(p, b);
      }
      m.position.set(o.position.x, (o.position.y || 0) + (m.position.y || 0), o.position.z);
      scene.add(m);
    }

    // Sculpted player vehicle with contact shadow, headlight cones, and twin nitro flames
    const car = new THREE.Group();
    const cShape = new THREE.Shape();
    cShape.moveTo(-2.35, 0.22); cShape.lineTo(2.35, 0.22); cShape.lineTo(2.42, 0.56); cShape.lineTo(1.18, 0.72); cShape.lineTo(0.44, 1.24); cShape.lineTo(-0.85, 1.26); cShape.lineTo(-1.82, 0.8); cShape.lineTo(-2.4, 0.72); cShape.closePath();
    const cGeo = new THREE.ExtrudeGeometry(cShape, { depth: 1.9, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 3 });
    cGeo.translate(0, 0, -0.95); cGeo.rotateY(Math.PI / 2);
    const cBody = new THREE.Mesh(cGeo, new THREE.MeshPhysicalMaterial({ color: plan.player.color || '#e11d48', metalness: 0.55, roughness: 0.16, clearcoat: 1 }));
    cBody.castShadow = true; car.add(cBody);
    const cGlass = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.42, 2.0), new THREE.MeshPhysicalMaterial({ color: '#09111f', roughness: 0.06, metalness: 0.9 }));
    cGlass.position.set(0, 1.02, 0.05); car.add(cGlass);
    const cShadow = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 5.2), new THREE.MeshBasicMaterial({ color: '#020617', transparent: true, opacity: 0.52, depthWrite: false }));
    cShadow.rotation.x = -Math.PI / 2; cShadow.position.y = 0.03; car.add(cShadow);
    const beamMat = new THREE.MeshBasicMaterial({ color: '#fef9c3', transparent: true, opacity: (world.atmosphere.timeOfDay === 'night' || isWet) ? 0.14 : 0.0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    for (const bx of [-0.68, 0.68]) {
      const beam = new THREE.Mesh(new THREE.ConeGeometry(2.2, 13, 14, 1, true), beamMat);
      beam.rotation.x = -Math.PI / 2; beam.position.set(bx, 0.52, -8.8); car.add(beam);
    }
    const flames = [];
    const flameMat = new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
    for (const fx of [-0.52, 0.52]) {
      const f = new THREE.Mesh(new THREE.ConeGeometry(0.16, 1.35, 10), flameMat);
      f.rotation.x = Math.PI / 2; f.position.set(fx, 0.3, 2.95); f.visible = false;
      car.add(f); flames.push(f);
    }
    const wheels = [];
    for (const [wx, wz] of [[-0.98, 1.48], [0.98, 1.48], [-0.98, -1.48], [0.98, -1.48]]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.26, 18), new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.85 }));
      w.rotation.z = Math.PI / 2; w.position.set(wx, 0.38, wz); w.castShadow = true;
      car.add(w); wheels.push(w);
    }
    scene.add(car);

    // Web Audio engine synth
    let audioCtx = null, engOsc = null, engGain = null;
    function ensureAudio() {
      if (audioCtx) { if (audioCtx.state === 'suspended') audioCtx.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      audioCtx = new AC(); engOsc = audioCtx.createOscillator(); engGain = audioCtx.createGain();
      engOsc.type = 'sawtooth'; engOsc.frequency.value = 55; engGain.gain.value = 0.025;
      const lp = audioCtx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260;
      engOsc.connect(lp).connect(engGain).connect(audioCtx.destination); engOsc.start();
    }
    function chime() {
      if (!audioCtx) return;
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.setValueAtTime(660, audioCtx.currentTime); o.frequency.exponentialRampToValueAtTime(990, audioCtx.currentTime + 0.16);
      g.gain.setValueAtTime(0.08, audioCtx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.18);
      o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + 0.19);
    }

    const keys = new Set();
    let camMode = 0, score = 0;
    const touchState = { throttle: 0, steer: 0, brake: 0, boost: false };
    window.addEventListener('keydown', (e) => { ensureAudio(); keys.add(e.code); if (e.code === 'KeyC') camMode = (camMode + 1) % 2; });
    window.addEventListener('keyup', (e) => keys.delete(e.code));
    window.addEventListener('resize', () => { camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix(); renderer.setSize(window.innerWidth, window.innerHeight); });

    // Mobile virtual joystick + buttons
    const jBase = document.getElementById('joy-base'), jKnob = document.getElementById('joy-knob');
    let jActive = false;
    jBase.addEventListener('pointerdown', (e) => { ensureAudio(); jActive = true; jBase.setPointerCapture(e.pointerId); });
    jBase.addEventListener('pointermove', (e) => {
      if (!jActive) return;
      const r = jBase.getBoundingClientRect();
      const dx = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / 42));
      const dy = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / 42));
      jKnob.style.left = (33 + dx * 28) + 'px'; jKnob.style.top = (33 + dy * 28) + 'px';
      touchState.steer = -dx; touchState.throttle = -dy;
    });
    const resetJoy = () => { jActive = false; touchState.steer = 0; touchState.throttle = 0; jKnob.style.left = '33px'; jKnob.style.top = '33px'; };
    jBase.addEventListener('pointerup', resetJoy); jBase.addEventListener('pointercancel', resetJoy);
    document.getElementById('btn-cam').addEventListener('pointerdown', () => { ensureAudio(); camMode = (camMode + 1) % 2; });
    document.getElementById('btn-brake').addEventListener('pointerdown', () => { ensureAudio(); touchState.brake = 1; });
    document.getElementById('btn-brake').addEventListener('pointerup', () => { touchState.brake = 0; });
    document.getElementById('btn-boost').addEventListener('pointerdown', () => { ensureAudio(); touchState.boost = true; });
    document.getElementById('btn-boost').addEventListener('pointerup', () => { touchState.boost = false; });

    const st = { x: plan.player.spawnPosition?.x || 0, z: plan.player.spawnPosition?.z || 36, heading: 0, speed: 0, boostCharge: 1 };
    let last = performance.now();
    const statsEl = document.getElementById('stats');
    function tick(now) {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      const kTh = (keys.has('KeyW') || keys.has('ArrowUp')) ? 1 : ((keys.has('KeyS') || keys.has('ArrowDown')) ? -0.7 : 0);
      const kSt = ((keys.has('KeyA') || keys.has('ArrowLeft')) ? 1 : 0) - ((keys.has('KeyD') || keys.has('ArrowRight')) ? 1 : 0);
      const throttle = Math.abs(touchState.throttle) > 0.08 ? touchState.throttle : kTh;
      const steer = Math.abs(touchState.steer) > 0.08 ? touchState.steer : kSt;
      const boost = (keys.has('ShiftLeft') || keys.has('ShiftRight') || touchState.boost) && st.boostCharge > 0.05;
      const brake = (keys.has('Space') || touchState.brake > 0) ? 1 : 0;

      const maxSpd = (plan.player.topSpeed || 46) * (boost ? 1.38 : 1.0);
      st.speed += throttle * (plan.player.acceleration || 24) * (boost ? 1.45 : 1) * dt - brake * (plan.player.braking || 34) * dt;
      st.speed = Math.max(-maxSpd * 0.35, Math.min(maxSpd, st.speed * Math.exp(-0.85 * dt)));
      st.heading += steer * (plan.player.handling || 2.3) * Math.min(1, Math.abs(st.speed) / 8) * (st.speed >= -0.2 ? 1 : -1) * dt;
      st.boostCharge = boost ? Math.max(0, st.boostCharge - 0.35 * dt) : Math.min(1, st.boostCharge + 0.14 * dt);

      const px = st.x, pz = st.z;
      st.x -= Math.sin(st.heading) * st.speed * dt;
      st.z -= Math.cos(st.heading) * st.speed * dt;
      const lim = tSize * 0.46;
      st.x = Math.max(-lim, Math.min(lim, st.x)); st.z = Math.max(-lim, Math.min(lim, st.z));
      for (const c of colliders) {
        if (st.x + 1.6 > c.minX && st.x - 1.6 < c.maxX && st.z + 1.6 > c.minZ && st.z - 1.6 < c.maxZ) { st.x = px; st.z = pz; st.speed *= -0.35; break; }
      }
      for (const g of gems) {
        if (!g.taken) {
          g.mesh.rotation.y += dt * 2.2;
          if (Math.hypot(st.x - g.x, st.z - g.z) < 3.4) { g.taken = true; g.mesh.visible = false; score += 100; st.boostCharge = Math.min(1, st.boostCharge + 0.4); chime(); }
        }
      }
      const gy = sampleH(st.x, st.z);
      car.position.set(st.x, gy, st.z); car.rotation.y = st.heading;
      for (const w of wheels) w.rotation.x += st.speed * dt * 1.4;
      for (const f of flames) { f.visible = boost; if (boost) f.scale.set(1, 0.7 + Math.sin(now * 0.04) * 0.35, 1); }
      if (engOsc) engOsc.frequency.setTargetAtTime(52 + Math.abs(st.speed) * 3.1 + (boost ? 35 : 0), audioCtx.currentTime, 0.06);

      if (camMode === 0) {
        camera.position.lerp(new THREE.Vector3(st.x + Math.sin(st.heading) * 9.5, gy + 4.3, st.z + Math.cos(st.heading) * 9.5), 1 - Math.exp(-8 * dt));
        camera.lookAt(st.x - Math.sin(st.heading) * 6, gy + 1.4, st.z - Math.cos(st.heading) * 6);
      } else {
        camera.position.set(st.x - Math.sin(st.heading) * 0.6, gy + 1.55, st.z - Math.cos(st.heading) * 0.6);
        camera.lookAt(st.x - Math.sin(st.heading) * 18, gy + 1.25, st.z - Math.cos(st.heading) * 18);
      }
      statsEl.textContent = Math.round(Math.abs(st.speed) * 3.2) + ' km/h · Boost ' + Math.round(st.boostCharge * 100) + '% · Score ' + score;
      renderer.render(scene, camera);
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  </script>
</body>
</html>`;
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
