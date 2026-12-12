import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import type {
  CameraMode,
  GameSettings,
  MissionSpec,
  ProjectRecord,
  SceneObjectSpec,
} from '../../types/game';
import { ProceduralSoundEngine } from '../audio/soundEngine';
import {
  buildAutoRickshawModel,
  buildPlayerRigModel,
  buildProceduralSceneObject,
  buildTrafficSedanModel,
  type VehicleVisualRefs,
} from './proceduralModels';
import { createAsphaltMaps, createTerrainMaps } from './proceduralTextures';

export interface VehicleInputState {
  throttle: number;
  brake: number;
  steer: number;
  boost: boolean;
  handbrake: boolean;
}

export interface TelemetrySnapshot {
  speedKmh: number;
  boostCharge: number;
  score: number;
  timeOfDayLabel: string;
  activeMissionTitle: string;
  missionDistanceMeters: number;
  completedMissions: number;
  totalMissions: number;
  fps: number;
  playerPos: { x: number; y: number; z: number };
}

interface TrafficAgent {
  mesh: THREE.Group;
  axis: 'z' | 'x';
  dir: 1 | -1;
  laneOffset: number;
  speed: number;
  posCoord: number;
  halfW: number;
  halfD: number;
}

interface StaticCollider {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _camTarget = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export function sampleTerrainHeight(
  x: number,
  z: number,
  size: number,
  maxElevation: number,
  seed: number,
  hasMountains: boolean
): number {
  const distFromCenter = Math.hypot(x, z);
  if (Math.abs(x) < 28 || Math.abs(z) < 28 || distFromCenter < 78) {
    return 0;
  }
  if (!hasMountains) return 0;
  const edgeFactor = Math.max(0, (distFromCenter - 85) / (size * 0.38));
  const wave =
    Math.sin(x * 0.032 + seed) * Math.cos(z * 0.029 - seed) * 0.6 +
    Math.sin((x + z) * 0.018) * 0.4;
  return Math.max(0, Math.pow(edgeFactor, 1.45) * maxElevation * (0.55 + 0.45 * wave));
}

export class ThreeWorldEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private orbitControls: OrbitControls;
  private transformControls: TransformControls;
  private gltfLoader: GLTFLoader;
  private sound = new ProceduralSoundEngine();
  private isSoftwareGl: boolean;

  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private sunLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private skyDomeMat: THREE.ShaderMaterial | null = null;
  private sunDisc: THREE.Mesh | null = null;
  private waterTimeUniform = { value: 0 };
  private fog: THREE.FogExp2;
  private rainPoints: THREE.Points | null = null;
  private rainPositions: Float32Array | null = null;
  private snowPoints: THREE.Points | null = null;
  private snowPositions: Float32Array | null = null;
  private cloudGroup = new THREE.Group();

  private playerRefs: VehicleVisualRefs | null = null;
  private playerState = {
    x: 4,
    y: 0,
    z: 42,
    heading: 0,
    speed: 0,
    steerAngle: 0,
    boostCharge: 1,
  };

  private sceneObjectsGroup = new THREE.Group();
  private objectMeshes = new Map<string, THREE.Object3D>();
  private nightWindowMaterials: THREE.MeshStandardMaterial[] = [];
  private staticColliders: StaticCollider[] = [];
  private trafficAgents: TrafficAgent[] = [];
  private missionBeacons: Array<{ mission: MissionSpec; mesh: THREE.Group }> = [];
  private collectibleItems: Array<{ id: string; mesh: THREE.Object3D; collected: boolean }> = [];

  private project: ProjectRecord;
  private settings: GameSettings;
  private isPlaying = true;
  private score = 0;
  private elapsedSimTime = 0;
  private sunPhaseDeg = 18;
  private keys: Record<string, boolean> = {};
  private touchInput: VehicleInputState = {
    throttle: 0,
    brake: 0,
    steer: 0,
    boost: false,
    handbrake: false,
  };

  private frameId = 0;
  private lastTime = performance.now();
  private fpsAccumulator = { frames: 0, timer: 0, current: 60 };
  private disposed = false;

  private onTelemetry?: (t: TelemetrySnapshot) => void;
  private onObjectSelect?: (objectId: string | null) => void;
  private onObjectTransform?: (
    objectId: string,
    pos: { x: number; y: number; z: number },
    rot: { x: number; y: number; z: number },
    scale: { x: number; y: number; z: number }
  ) => void;
  private onRuntimeError?: (msg: string) => void;
  private onAssetStatus?: (statuses: string[]) => void;
  private glbPromiseCache = new Map<string, Promise<THREE.Group>>();
  private assetLoadStates = new Map<string, string>();
  private buildEpoch = 0;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private resizeObserver: ResizeObserver;

  constructor(
    container: HTMLElement,
    initialProject: ProjectRecord,
    callbacks: {
      onTelemetry?: (t: TelemetrySnapshot) => void;
      onObjectSelect?: (objectId: string | null) => void;
      onObjectTransform?: (
        objectId: string,
        pos: { x: number; y: number; z: number },
        rot: { x: number; y: number; z: number },
        scale: { x: number; y: number; z: number }
      ) => void;
      onRuntimeError?: (msg: string) => void;
      onAssetStatus?: (statuses: string[]) => void;
    }
  ) {
    this.container = container;
    this.project = initialProject;
    this.settings = initialProject.settings;
    this.onTelemetry = callbacks.onTelemetry;
    this.onObjectSelect = callbacks.onObjectSelect;
    this.onObjectTransform = callbacks.onObjectTransform;
    this.onRuntimeError = callbacks.onRuntimeError;
    this.onAssetStatus = callbacks.onAssetStatus;

    this.isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(320, container.clientWidth);
    const height = Math.max(240, container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, this.settings.pixelRatioCap || 2)
    );
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && this.settings.shadowsEnabled;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.fog = new THREE.FogExp2(initialProject.world.atmosphere.horizonColor || '#1e293b', 0.0038);
    this.scene.fog = this.fog;
    this.scene.background = new THREE.Color(initialProject.world.atmosphere.skyColor || '#0f172a');

    // Studio IBL environment map
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      pmrem.dispose();
    } catch {
      // Skip PMREM environment map on constrained mobile WebGL contexts
    }

    this.camera = new THREE.PerspectiveCamera(this.settings.fov || 62, width / height, 0.25, 900);
    this.camera.position.set(12, 8, 56);

    this.orbitControls = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbitControls.enableDamping = !this.isSoftwareGl;
    this.orbitControls.dampingFactor = 0.06;
    this.orbitControls.maxPolarAngle = Math.PI * 0.485;
    this.orbitControls.enabled = this.settings.cameraMode === 'orbit';

    this.transformControls = new TransformControls(this.camera, this.renderer.domElement);
    this.transformControls.addEventListener('dragging-changed', (ev) => {
      this.orbitControls.enabled = !ev.value && this.settings.cameraMode === 'orbit';
    });
    this.transformControls.addEventListener('objectChange', () => {
      const obj = this.transformControls.object;
      if (obj && obj.userData.specId && this.onObjectTransform) {
        this.onObjectTransform(
          obj.userData.specId as string,
          { x: Number(obj.position.x.toFixed(2)), y: Number(obj.position.y.toFixed(2)), z: Number(obj.position.z.toFixed(2)) },
          { x: Number(obj.rotation.x.toFixed(2)), y: Number(obj.rotation.y.toFixed(2)), z: Number(obj.rotation.z.toFixed(2)) },
          { x: Number(obj.scale.x.toFixed(2)), y: Number(obj.scale.y.toFixed(2)), z: Number(obj.scale.z.toFixed(2)) }
        );
      }
    });
    this.scene.add(this.transformControls.getHelper());

    // DRACO + GLTF Loader
    this.gltfLoader = new GLTFLoader();
    const draco = new DRACOLoader();
    draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.6/');
    this.gltfLoader.setDRACOLoader(draco);

    // 3-point outdoor lighting rig (Key Sun + Cool Hemisphere Fill + Rim Backlight)
    this.hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.72);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 1.85);
    this.sunLight.position.set(60, 85, 45);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 320;
    const d = 120;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.02;
    this.scene.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight(0x60a5fa, 0.55);
    this.rimLight.position.set(-70, 38, -60);
    this.scene.add(this.rimLight);

    // Subtle cinematic HDR bloom post-processing on hardware WebGL
    if (!this.isSoftwareGl) {
      try {
        this.composer = new EffectComposer(this.renderer);
        this.composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.settings.pixelRatioCap || 2));
        this.composer.setSize(width, height);
        this.composer.addPass(new RenderPass(this.scene, this.camera));
        this.bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.24, 0.35, 0.9);
        this.composer.addPass(this.bloomPass);
        this.composer.addPass(new OutputPass());
      } catch {
        this.composer = null;
        this.bloomPass = null;
      }
    }

    this.scene.add(this.sceneObjectsGroup);
    this.scene.add(this.cloudGroup);

    this.buildWorld(initialProject);

    // Pre-compile shaders on hardware WebGL
    if (!this.isSoftwareGl) {
      try {
        this.renderer.compile(this.scene, this.camera);
      } catch {
        // ignore
      }
    }

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.startLoop();
  }

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.onRuntimeError?.('WebGL context lost. Attempting recovery.');
  };

  private handleResize = () => {
    if (this.disposed) return;
    const w = Math.max(320, this.container.clientWidth);
    const h = Math.max(240, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer?.setSize(w, h);
    this.bloomPass?.setSize(w, h);
  };

  private handleKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    this.keys[e.code] = true;
    this.sound.unlock();
    if (e.code === 'KeyC') {
      const order: CameraMode[] = ['chase', 'hood', 'orbit', 'top_down', 'cinematic'];
      const next = order[(order.indexOf(this.settings.cameraMode) + 1) % order.length];
      this.setCameraMode(next);
    }
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    this.keys[e.code] = false;
  };

  private handlePointerDown = (e: PointerEvent) => {
    this.sound.unlock();
    if (this.settings.cameraMode !== 'orbit' && this.isPlaying) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.sceneObjectsGroup.children, true);
    if (hits.length > 0) {
      let cur: THREE.Object3D | null = hits[0].object;
      while (cur && !cur.userData.specId) {
        cur = cur.parent;
      }
      if (cur?.userData.specId) {
        this.selectObjectById(cur.userData.specId as string);
        this.onObjectSelect?.(cur.userData.specId as string);
        return;
      }
    }
    this.selectObjectById(null);
    this.onObjectSelect?.(null);
  };

  private reportAssetStatus(key: string, statusLine: string) {
    this.assetLoadStates.set(key, statusLine);
    if (this.onAssetStatus) {
      this.onAssetStatus(Array.from(this.assetLoadStates.values()));
    }
  }

  private isGlbUrl(url?: string): url is string {
    if (!url) return false;
    return url.endsWith('.glb') || url.endsWith('.gltf') || url.includes('/api/assets/files/');
  }

  private findAssetUrlById(assetId?: string): string | undefined {
    if (!assetId) return undefined;
    const found = (this.project.assetsUsed || []).find((a) => a.id === assetId);
    return found?.importedLocalUrl || found?.modelUrl;
  }

  private findDownloadedAssetForRole(role: 'vehicle' | 'auto_rickshaw' | 'traffic_car'): {
    url: string;
    name: string;
  } | null {
    const assets = this.project.assetsUsed || [];
    for (const a of assets) {
      const url = a.importedLocalUrl || a.modelUrl;
      if (!this.isGlbUrl(url)) continue;
      const hay = `${a.targetCategory || ''} ${a.category} ${a.name}`.toLowerCase();
      if (role === 'auto_rickshaw' && (hay.includes('rickshaw') || hay.includes('tuk'))) {
        return { url, name: a.name };
      }
      if (
        (role === 'vehicle' || role === 'traffic_car') &&
        !hay.includes('rickshaw') &&
        !hay.includes('tuk') &&
        (a.targetCategory === 'vehicle' ||
          a.targetCategory === 'traffic_car' ||
          /\b(car|sedan|suv|sports|coupe|skoda|superb|vehicle|taxi)\b/.test(hay))
      ) {
        return { url, name: a.name };
      }
    }
    return null;
  }

  private loadGlbTemplate(url: string): Promise<THREE.Group> {
    const cached = this.glbPromiseCache.get(url);
    if (cached) return cached;
    const promise = new Promise<THREE.Group>((resolve, reject) => {
      this.gltfLoader.load(
        url,
        (gltf) => resolve(gltf.scene),
        undefined,
        (err) => {
          this.glbPromiseCache.delete(url);
          reject(err);
        }
      );
    });
    this.glbPromiseCache.set(url, promise);
    return promise;
  }

  private normalizeAndOrientGlb(
    source: THREE.Object3D,
    targetDim: number,
    alignZForward = false
  ): THREE.Group {
    const wrapper = new THREE.Group();
    const model = source.clone(true);
    wrapper.add(model);

    const initBox = new THREE.Box3().setFromObject(model);
    const initSize = initBox.getSize(new THREE.Vector3());
    if (alignZForward && initSize.x > initSize.z * 1.08) {
      model.rotation.y = Math.PI / 2;
    }

    const rotBox = new THREE.Box3().setFromObject(model);
    const rotSize = rotBox.getSize(new THREE.Vector3());
    const refDim = alignZForward
      ? Math.max(rotSize.z, rotSize.x, rotSize.y) || 1
      : Math.max(rotSize.x, rotSize.y, rotSize.z) || 1;
    const scale = targetDim / refDim;
    model.scale.multiplyScalar(scale);

    const postBox = new THREE.Box3().setFromObject(model);
    const center = postBox.getCenter(new THREE.Vector3());
    model.position.set(-center.x, -postBox.min.y, -center.z);

    model.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = !this.isSoftwareGl;
        child.receiveShadow = true;
      }
    });
    return wrapper;
  }

  private buildWorld(project: ProjectRecord, preservePlayer = false) {
    this.buildEpoch++;
    const epoch = this.buildEpoch;
    const savedPlayer = preservePlayer ? { ...this.playerState } : null;
    const savedScore = preservePlayer ? this.score : 0;
    this.project = project;
    this.settings = project.settings;
    this.sunPhaseDeg = project.world.atmosphere.sunElevation ?? 18;
    this.assetLoadStates.clear();

    // Clear existing groups safely
    this.transformControls.detach();
    this.sceneObjectsGroup.clear();
    this.objectMeshes.clear();
    this.nightWindowMaterials = [];
    this.staticColliders = [];
    this.collectibleItems = [];
    this.cloudGroup.clear();
    this.trafficAgents.forEach((t) => this.scene.remove(t.mesh));
    this.trafficAgents = [];
    this.missionBeacons.forEach((b) => this.scene.remove(b.mesh));
    this.missionBeacons = [];

    // 0. Atmospheric Gradient Sky Dome (horizon glow + zenith transition)
    if (!this.skyDomeMat) {
      this.skyDomeMat = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
          uTopColor: { value: new THREE.Color('#0f172a') },
          uHorizonColor: { value: new THREE.Color('#38bdf8') },
        },
        vertexShader: `
          varying vec3 vWorldPos;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorldPos = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform vec3 uTopColor;
          uniform vec3 uHorizonColor;
          varying vec3 vWorldPos;
          void main() {
            float h = normalize(vWorldPos).y;
            float t = pow(clamp(h, 0.0, 1.0), 0.55);
            vec3 col = mix(uHorizonColor, uTopColor, t);
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      });
      const skyDome = new THREE.Mesh(new THREE.SphereGeometry(430, 24, 16), this.skyDomeMat);
      skyDome.name = 'SkyDome';
      this.scene.add(skyDome);

      this.sunDisc = new THREE.Mesh(
        new THREE.SphereGeometry(14, 18, 12),
        new THREE.MeshBasicMaterial({ color: 0xfef3c7, fog: false })
      );
      this.scene.add(this.sunDisc);
    }
    if (this.rainPoints) {
      this.scene.remove(this.rainPoints);
      this.rainPoints.geometry.dispose();
      this.rainPoints = null;
      this.rainPositions = null;
    }
    if (this.snowPoints) {
      this.scene.remove(this.snowPoints);
      this.snowPoints.geometry.dispose();
      this.snowPoints = null;
      this.snowPositions = null;
    }

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const terrainCfg = project.world?.terrain || {
      size: 460,
      segments: 48,
      maxElevation: 32,
      seed: 17,
      groundColor: '#1f2e24',
      hillColor: '#334155',
      roadAsphaltColor: '#1e293b',
      hasMountains: false,
      hasWater: false,
      waterLevel: -1.4,
    };

    // 1. Procedural Terrain Mesh with mountain relief
    const terrainGeo = new THREE.PlaneGeometry(
      terrainCfg.size,
      terrainCfg.size,
      terrainCfg.segments,
      terrainCfg.segments
    );
    terrainGeo.rotateX(-Math.PI / 2);
    const posAttr = terrainGeo.attributes.position;
    const colors = new Float32Array(posAttr.count * 3);
    const lowCol = new THREE.Color(terrainCfg.groundColor || '#1f2e24');
    const highCol = new THREE.Color(terrainCfg.hillColor || '#334155');
    const tmpCol = new THREE.Color();

    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i);
      const vz = posAttr.getZ(i);
      const vy = sampleTerrainHeight(
        vx,
        vz,
        terrainCfg.size,
        terrainCfg.maxElevation,
        terrainCfg.seed,
        terrainCfg.hasMountains
      );
      posAttr.setY(i, vy);
      const hBlend = Math.min(1, vy / Math.max(1, terrainCfg.maxElevation * 0.75));
      tmpCol.copy(lowCol).lerp(highCol, hBlend);
      colors[i * 3] = tmpCol.r;
      colors[i * 3 + 1] = tmpCol.g;
      colors[i * 3 + 2] = tmpCol.b;
    }
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    terrainGeo.computeVertexNormals();

    const terrainMaps = createTerrainMaps(terrainCfg.groundColor, maxAniso);
    const terrainMat = new THREE.MeshStandardMaterial({
      map: terrainMaps.map,
      normalMap: terrainMaps.normalMap,
      normalScale: new THREE.Vector2(0.7, 0.7),
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.04,
    });
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    terrainMesh.receiveShadow = true;
    terrainMesh.name = 'TerrainMesh';
    this.sceneObjectsGroup.add(terrainMesh);

    // Coastal Water Plane with animated Gerstner shimmer shader
    if (terrainCfg.hasWater) {
      const waterMat = new THREE.MeshPhysicalMaterial({
        color: 0x0d3b59,
        roughness: 0.12,
        metalness: 0.35,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
        transparent: true,
        opacity: 0.88,
      });
      waterMat.onBeforeCompile = (shader) => {
        shader.uniforms.uWaterTime = this.waterTimeUniform;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uWaterTime;')
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
             transformed.z += sin(position.x * 0.14 + uWaterTime * 1.8) * 0.16 + cos(position.y * 0.18 + uWaterTime * 1.4) * 0.12;`
          );
      };
      const waterMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(terrainCfg.size * 1.4, terrainCfg.size * 1.4, 40, 40),
        waterMat
      );
      waterMesh.rotation.x = -Math.PI / 2;
      waterMesh.position.y = terrainCfg.waterLevel ?? -1.4;
      this.sceneObjectsGroup.add(waterMesh);
    }

    // 2. Road Network with PBR Asphalt Normal + Wet-Puddle Roughness Maps
    const isWet = project.world.atmosphere.weather === 'rain' || project.world.atmosphere.weather === 'monsoon';
    const asphaltMaps = createAsphaltMaps(terrainCfg.roadAsphaltColor, maxAniso, isWet);
    for (const road of project.world?.roads || []) {
      const dx = road.end.x - road.start.x;
      const dz = road.end.z - road.start.z;
      const length = Math.hypot(dx, dz) || 100;
      const angle = Math.atan2(dx, dz);
      const repY = Math.max(2, Math.round(length / 18));

      const mapClone = asphaltMaps.map.clone();
      mapClone.needsUpdate = true;
      mapClone.repeat.set(1, repY);

      const normClone = asphaltMaps.normalMap.clone();
      normClone.needsUpdate = true;
      normClone.repeat.set(1, repY);

      const roughClone = asphaltMaps.roughnessMap.clone();
      roughClone.needsUpdate = true;
      roughClone.repeat.set(1, repY);

      const roadMat = new THREE.MeshStandardMaterial({
        map: mapClone,
        normalMap: normClone,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: roughClone,
        roughness: isWet ? 0.82 : 0.95,
        metalness: isWet ? 0.32 : 0.06,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });

      const roadMesh = new THREE.Mesh(new THREE.PlaneGeometry(road.width, length), roadMat);
      roadMesh.rotation.x = -Math.PI / 2;
      roadMesh.rotation.z = -angle;
      const midX = (road.start.x + road.end.x) / 2;
      const midY = 0.04 + (road.elevated ? road.elevationHeight : 0);
      const midZ = (road.start.z + road.end.z) / 2;
      roadMesh.position.set(midX, midY, midZ);
      roadMesh.receiveShadow = true;
      roadMesh.name = road.name;
      this.sceneObjectsGroup.add(roadMesh);

      // Raised concrete road curbs flanking each avenue
      if (!road.elevated) {
        const curbMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.88, metalness: 0.05 });
        const curbGroup = new THREE.Group();
        curbGroup.position.set(midX, 0.12, midZ);
        curbGroup.rotation.y = angle;
        [-road.width / 2 - 0.35, road.width / 2 + 0.35].forEach((cx) => {
          const curb = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.24, length), curbMat);
          curb.position.x = cx;
          curb.receiveShadow = true;
          curbGroup.add(curb);
        });
        this.sceneObjectsGroup.add(curbGroup);
      }
    }

    // 3. Clouds
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.95,
      metalness: 0,
      transparent: true,
      opacity: 0.72,
    });
    for (let c = 0; c < 14; c++) {
      const cluster = new THREE.Group();
      for (let p = 0; p < 3; p++) {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(7 + p * 2.5, 10, 8), cloudMat);
        puff.position.set((p - 1) * 7, (p % 2) * 1.6, 0);
        puff.scale.set(1.4, 0.55, 1.0);
        cluster.add(puff);
      }
      cluster.position.set((Math.random() - 0.5) * 320, 72 + Math.random() * 24, (Math.random() - 0.5) * 320);
      this.cloudGroup.add(cluster);
    }

    // 4. Scene Objects (Skyscrapers, Flyovers, Villages, Palm Trees, Streetlights, Imported GLBs)
    for (const spec of project.world?.objects || []) {
      this.addOrUpdateSceneObjectMesh(spec, maxAniso, epoch);
    }

    // 5. Player Vehicle (Procedural instant chassis + GLB hot-swap when Sketchfab/Blender asset is linked)
    if (this.playerRefs) {
      this.scene.remove(this.playerRefs.group);
    }
    const playerCfg = project.plan?.player || {
      type: 'sports_car',
      name: 'Apex GT',
      color: '#ef4444',
      accentColor: '#38bdf8',
      topSpeed: 48,
      acceleration: 24,
      handling: 2.3,
      braking: 32,
      mass: 1400,
      spawnPosition: { x: 4, y: 0, z: 42 },
    };
    this.playerRefs = buildPlayerRigModel(
      playerCfg.type,
      playerCfg.color || '#ef4444',
      playerCfg.accentColor || '#38bdf8',
      this.isSoftwareGl
    );
    const sp = playerCfg.spawnPosition || { x: 4, y: 0, z: 42 };
    const spawnGroundY = sampleTerrainHeight(
      sp.x,
      sp.z,
      terrainCfg.size,
      terrainCfg.maxElevation,
      terrainCfg.seed,
      terrainCfg.hasMountains
    );
    this.playerState = savedPlayer || {
      x: sp.x,
      y: sp.y || spawnGroundY,
      z: sp.z,
      heading: 0,
      speed: 0,
      steerAngle: 0,
      boostCharge: 1,
    };
    this.score = savedScore;
    this.playerRefs.group.position.set(this.playerState.x, this.playerState.y, this.playerState.z);
    this.playerRefs.group.rotation.y = this.playerState.heading;
    this.scene.add(this.playerRefs.group);

    const isVehiclePlayer = playerCfg.type !== 'character';
    const downloadedPlayerVehicle = isVehiclePlayer ? this.findDownloadedAssetForRole('vehicle') : null;
    const playerGlbUrl =
      (this.isGlbUrl(project.plan.player.assetUrl) ? project.plan.player.assetUrl : undefined) ||
      downloadedPlayerVehicle?.url;
    const playerAssetLabel =
      project.plan.player.assetName || downloadedPlayerVehicle?.name || project.plan.player.name;

    if (playerGlbUrl) {
      this.reportAssetStatus('player', `Player: ${playerAssetLabel} [${playerCfg.type}] — loading GLB...`);
      void this.loadGlbTemplate(playerGlbUrl)
        .then((tpl) => {
          if (this.disposed || this.buildEpoch !== epoch || !this.playerRefs) return;
          const normalized = this.normalizeAndOrientGlb(tpl, isVehiclePlayer ? 4.5 : 2.2, true);
          this.playerRefs.bodyGroup.clear();
          this.playerRefs.wheels = [];
          this.playerRefs.frontWheelPivots = [];
          this.playerRefs.limbPivots = [];
          this.playerRefs.bodyGroup.add(normalized);
          this.reportAssetStatus('player', `Player: ${playerAssetLabel} [${playerCfg.type}] — GLB active`);
        })
        .catch((err) => {
          console.warn('Player GLB load fallback:', err);
          this.reportAssetStatus(
            'player',
            `Player: ${playerAssetLabel} [${playerCfg.type}] — GLB failed, procedural active`
          );
        });
    } else {
      this.reportAssetStatus('player', `Player: ${project.plan.player.name} [${playerCfg.type}] — procedural PBR`);
    }

    // 6. Autonomous Traffic (Auto-Rickshaws + Sedans, upgraded to Sketchfab/Blender GLBs when downloaded)
    const trafficCount = Math.min(18, Math.max(0, project.world.trafficCount || 0));
    const sedanColors = ['#3b82f6', '#f8fafc', '#10b981', '#f97316', '#94a3b8'];
    const rickshawAsset = this.findDownloadedAssetForRole('auto_rickshaw');
    const trafficCarAsset = this.findDownloadedAssetForRole('traffic_car');

    for (let i = 0; i < trafficCount; i++) {
      const isRickshaw = i % 2 === 0;
      const mesh = isRickshaw
        ? buildAutoRickshawModel()
        : buildTrafficSedanModel(sedanColors[i % sedanColors.length]);
      const axis: 'z' | 'x' = i < Math.ceil(trafficCount * 0.65) ? 'z' : 'x';
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const laneOffset = dir === 1 ? -5.2 : 5.2;
      const posCoord = -130 + ((i * 37) % 260);
      mesh.position.set(axis === 'z' ? laneOffset : posCoord, 0, axis === 'z' ? posCoord : laneOffset);
      mesh.rotation.y = axis === 'z' ? (dir === 1 ? Math.PI : 0) : dir === 1 ? -Math.PI / 2 : Math.PI / 2;
      this.scene.add(mesh);
      this.trafficAgents.push({
        mesh,
        axis,
        dir,
        laneOffset,
        speed: isRickshaw ? 8 + (i % 3) * 2 : 13 + (i % 4) * 2.5,
        posCoord,
        halfW: isRickshaw ? 0.75 : 0.95,
        halfD: isRickshaw ? 1.3 : 2.1,
      });

      const glbInfo = isRickshaw ? rickshawAsset : trafficCarAsset;
      if (glbInfo) {
        const statusKey = isRickshaw ? 'traffic_rickshaw' : 'traffic_sedan';
        if (i < 2) {
          this.reportAssetStatus(
            statusKey,
            `Traffic (${isRickshaw ? 'Auto-Rickshaw' : 'Sedan'}): ${glbInfo.name} — loading GLB...`
          );
        }
        void this.loadGlbTemplate(glbInfo.url)
          .then((tpl) => {
            if (this.disposed || this.buildEpoch !== epoch) return;
            const normalized = this.normalizeAndOrientGlb(tpl, isRickshaw ? 2.8 : 4.3, true);
            mesh.clear();
            mesh.add(normalized);
            this.reportAssetStatus(
              statusKey,
              `Traffic (${isRickshaw ? 'Auto-Rickshaw' : 'Sedan'}): ${glbInfo.name} — GLB active`
            );
          })
          .catch(() => {
            this.reportAssetStatus(
              statusKey,
              `Traffic (${isRickshaw ? 'Auto-Rickshaw' : 'Sedan'}): procedural fallback`
            );
          });
      }
    }

    // 7. Mission Checkpoints
    for (const mission of project.plan?.missions || []) {
      const targetPos = mission.targetPosition || { x: 0, y: 0, z: -40 };
      const beaconGroup = new THREE.Group();
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(3.4, 0.22, 12, 32),
        new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          emissive: 0x38bdf8,
          emissiveIntensity: 1.8,
          transparent: true,
          opacity: 0.85,
        })
      );
      ring.position.y = 2.6;

      const disc = new THREE.Mesh(
        new THREE.CylinderGeometry(3.4, 3.4, 0.12, 24),
        new THREE.MeshBasicMaterial({ color: 0x7c3aed, transparent: true, opacity: 0.32 })
      );
      disc.position.y = 0.08;

      const missionY = sampleTerrainHeight(
        targetPos.x,
        targetPos.z,
        terrainCfg.size,
        terrainCfg.maxElevation,
        terrainCfg.seed,
        terrainCfg.hasMountains
      );
      beaconGroup.add(ring, disc);
      beaconGroup.position.set(targetPos.x, missionY, targetPos.z);
      beaconGroup.visible = !mission.completed;
      this.scene.add(beaconGroup);
      this.missionBeacons.push({ mission: { ...mission, targetPosition: targetPos }, mesh: beaconGroup });
    }

    // 8. Rain / Snow Weather Particles
    const weather = project.world.atmosphere.weather;
    if (weather === 'rain' || weather === 'monsoon') {
      const dropCount = this.isSoftwareGl ? 700 : 2200;
      const positions = new Float32Array(dropCount * 3);
      for (let i = 0; i < dropCount; i++) {
        positions[i * 3] = (Math.random() - 0.5) * 90;
        positions[i * 3 + 1] = Math.random() * 42;
        positions[i * 3 + 2] = (Math.random() - 0.5) * 90;
      }
      const rainGeo = new THREE.BufferGeometry();
      rainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const rainMat = new THREE.PointsMaterial({
        color: 0xbae6fd,
        size: 0.22,
        transparent: true,
        opacity: 0.65,
      });
      this.rainPoints = new THREE.Points(rainGeo, rainMat);
      this.rainPositions = positions;
      this.scene.add(this.rainPoints);
    } else if (weather === 'snow') {
      const flakeCount = this.isSoftwareGl ? 650 : 1800;
      const positions = new Float32Array(flakeCount * 3);
      for (let i = 0; i < flakeCount; i++) {
        positions[i * 3] = (Math.random() - 0.5) * 100;
        positions[i * 3 + 1] = Math.random() * 44;
        positions[i * 3 + 2] = (Math.random() - 0.5) * 100;
      }
      const snowGeo = new THREE.BufferGeometry();
      snowGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const snowMat = new THREE.PointsMaterial({
        color: 0xf8fafc,
        size: 0.36,
        transparent: true,
        opacity: 0.82,
      });
      this.snowPoints = new THREE.Points(snowGeo, snowMat);
      this.snowPositions = positions;
      this.scene.add(this.snowPoints);
    }

    this.applyAtmosphere(0);
  }

  private addOrUpdateSceneObjectMesh(spec: SceneObjectSpec, maxAniso: number, epoch: number) {
    const proceduralGroup = buildProceduralSceneObject(spec, maxAniso, this.nightWindowMaterials);
    if (
      Math.abs(spec.position.y) < 0.05 &&
      spec.category !== 'flyover' &&
      spec.category !== 'water'
    ) {
      const terrainCfg = this.project.world?.terrain;
      if (terrainCfg?.hasMountains) {
        const groundY = sampleTerrainHeight(
          spec.position.x,
          spec.position.z,
          terrainCfg.size,
          terrainCfg.maxElevation,
          terrainCfg.seed,
          terrainCfg.hasMountains
        );
        if (groundY > 0.01) {
          proceduralGroup.position.y = groundY;
        }
      }
    }
    this.sceneObjectsGroup.add(proceduralGroup);
    this.objectMeshes.set(spec.id, proceduralGroup);

    if (spec.category === 'collectible') {
      this.collectibleItems.push({ id: spec.id, mesh: proceduralGroup, collected: false });
    }

    // Register AABB collider for static solid structures
    if (spec.physics?.collider === 'box' && spec.physics.isStatic) {
      const halfX =
        spec.category === 'skyscraper'
          ? 7.2 * spec.scale.x
          : spec.category === 'building'
          ? 5.6 * spec.scale.x
          : spec.category === 'village_house'
          ? 3.8 * spec.scale.x
          : spec.category === 'tree'
          ? 0.9
          : 1.5;
      const halfZ =
        spec.category === 'skyscraper'
          ? 7.2 * spec.scale.z
          : spec.category === 'building'
          ? 5.6 * spec.scale.z
          : spec.category === 'village_house'
          ? 3.4 * spec.scale.z
          : spec.category === 'tree'
          ? 0.9
          : 1.5;
      if (spec.category !== 'flyover') {
        this.staticColliders.push({
          id: spec.id,
          minX: spec.position.x - halfX,
          maxX: spec.position.x + halfX,
          minZ: spec.position.z - halfZ,
          maxZ: spec.position.z + halfZ,
        });
      }
    }

    const glbUrl = spec.assetRef?.url || this.findAssetUrlById(spec.assetRef?.assetId);
    if (this.isGlbUrl(glbUrl)) {
      const labelHay = `${spec.name} ${spec.assetRef?.name || ''}`.toLowerCase();
      const looksLikeVehicle = /\b(car|sedan|suv|coupe|porsche|skoda|superb|datsun|vehicle|rickshaw|truck|sports)\b/.test(
        labelHay
      );
      const isVehicleCat =
        spec.category === 'vehicle' ||
        spec.category === 'traffic_car' ||
        spec.category === 'auto_rickshaw' ||
        (spec.category === 'imported_glb' && looksLikeVehicle);
      const targetDim =
        spec.category === 'skyscraper'
          ? 34
          : spec.category === 'building'
          ? 17
          : spec.category === 'village_house'
          ? 7.5
          : spec.category === 'tree'
          ? 8.5
          : spec.category === 'flyover'
          ? 56
          : spec.category === 'streetlight'
          ? 8.2
          : spec.category === 'auto_rickshaw'
          ? 2.8
          : isVehicleCat
          ? 4.5
          : 5.5;

      this.reportAssetStatus(spec.id, `${spec.name} [${spec.category}] — loading GLB...`);
      void this.loadGlbTemplate(glbUrl)
        .then((tpl) => {
          if (this.disposed || this.buildEpoch !== epoch) return;
          const normalized = this.normalizeAndOrientGlb(tpl, targetDim, isVehicleCat);
          proceduralGroup.clear();
          proceduralGroup.add(normalized);
          this.reportAssetStatus(
            spec.id,
            `${spec.name} [${spec.category}] — ${spec.assetRef?.name || 'GLB'} (GLB active)`
          );
        })
        .catch((err) => {
          console.warn(`GLB load fallback for ${spec.name}:`, err);
          this.reportAssetStatus(
            spec.id,
            `${spec.name} [${spec.category}] — GLB failed, procedural fallback`
          );
        });
    } else {
      this.reportAssetStatus(
        spec.id,
        `${spec.name} [${spec.category}] — ${spec.assetRef?.provider || 'procedural'} (${spec.assetRef?.loadedStatus || 'procedural_ready'})`
      );
    }
  }

  public syncProject(nextProject: ProjectRecord) {
    const preservePlayer = nextProject.id === this.project.id;
    this.buildWorld(nextProject, preservePlayer);
  }

  public updateSingleObjectTransform(spec: SceneObjectSpec) {
    const obj = this.objectMeshes.get(spec.id);
    if (!obj) return;
    obj.position.set(spec.position.x, spec.position.y, spec.position.z);
    obj.rotation.set(spec.rotation.x, spec.rotation.y, spec.rotation.z);
    obj.scale.set(spec.scale.x, spec.scale.y, spec.scale.z);
  }

  public selectObjectById(objectId: string | null) {
    if (!objectId) {
      this.transformControls.detach();
      return;
    }
    const target = this.objectMeshes.get(objectId);
    if (target) {
      this.transformControls.attach(target);
    }
  }

  public setTransformMode(mode: 'translate' | 'rotate' | 'scale') {
    this.transformControls.setMode(mode);
  }

  public setCameraMode(mode: CameraMode) {
    this.settings = { ...this.settings, cameraMode: mode };
    this.orbitControls.enabled = mode === 'orbit';
    if (mode !== 'orbit') {
      this.transformControls.detach();
    } else if (this.playerRefs) {
      this.orbitControls.target.copy(this.playerRefs.group.position);
    }
  }

  public setPlaying(playing: boolean) {
    this.isPlaying = playing;
    if (!playing) {
      this.sound.updateVehicle(0, false, 0, false);
    }
  }

  public restart() {
    const sp = this.project.plan.player.spawnPosition || { x: 4, y: 0, z: 42 };
    this.playerState = {
      x: sp.x,
      y: sp.y,
      z: sp.z,
      heading: 0,
      speed: 0,
      steerAngle: 0,
      boostCharge: 1,
    };
    this.score = 0;
    this.missionBeacons.forEach((b) => {
      b.mission.completed = false;
      b.mesh.visible = true;
    });
  }

  public setTouchInput(partial: Partial<VehicleInputState>) {
    this.touchInput = { ...this.touchInput, ...partial };
  }

  public setAudioEnabled(enabled: boolean) {
    this.sound.setEnabled(enabled);
  }

  public triggerHorn() {
    this.sound.playHorn();
  }

  public captureScreenshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  private applyAtmosphere(dt: number) {
    const atm = this.project.world.atmosphere;
    if (atm.dayNightCycleEnabled && this.isPlaying) {
      this.sunPhaseDeg = (this.sunPhaseDeg + dt * (atm.dayNightSpeed || 0.45) * 6) % 360;
    } else {
      const presetMap = { dawn: 8, noon: 68, golden_hour: 22, dusk: 12, night: -15 };
      this.sunPhaseDeg = presetMap[atm.timeOfDay] ?? atm.sunElevation;
    }

    const rad = THREE.MathUtils.degToRad(this.sunPhaseDeg);
    const sunY = Math.sin(rad) * 110;
    const sunX = Math.cos(rad) * 110;
    this.sunLight.position.set(sunX, Math.max(12, sunY), 48);

    const daylight = THREE.MathUtils.clamp((Math.sin(rad) + 0.15) / 1.15, 0, 1);
    const isNight = daylight < 0.25;

    const daySky = new THREE.Color('#38bdf8');
    const duskSky = new THREE.Color('#1e293b');
    const nightSky = new THREE.Color('#050814');
    const skyCol = new THREE.Color();
    if (daylight > 0.35) {
      skyCol.copy(duskSky).lerp(daySky, (daylight - 0.35) / 0.65);
    } else {
      skyCol.copy(nightSky).lerp(duskSky, daylight / 0.35);
    }
    if (atm.weather === 'rain' || atm.weather === 'monsoon') {
      skyCol.lerp(new THREE.Color('#1e293b'), 0.45);
    } else if (atm.weather === 'snow') {
      skyCol.lerp(new THREE.Color(isNight ? '#1e293b' : '#cbd5e1'), 0.52);
    }

    (this.scene.background as THREE.Color).copy(skyCol);
    this.fog.color.copy(skyCol);
    this.fog.density =
      atm.weather === 'fog'
        ? 0.0095
        : atm.weather === 'rain' || atm.weather === 'monsoon'
          ? 0.0052
          : atm.weather === 'snow'
            ? 0.0046
            : atm.fogDensity || 0.0028;

    if (this.skyDomeMat) {
      const horizonCol = new THREE.Color(atm.horizonColor || '#f97316').lerp(skyCol, isNight ? 0.72 : 0.38);
      this.skyDomeMat.uniforms.uTopColor.value.copy(skyCol);
      this.skyDomeMat.uniforms.uHorizonColor.value.copy(horizonCol);
    }

    if (this.sunDisc) {
      const sunDir = this.sunLight.position.clone().normalize().multiplyScalar(385);
      this.sunDisc.position.copy(sunDir);
      (this.sunDisc.material as THREE.MeshBasicMaterial).color.setHex(isNight ? 0xe2e8f0 : 0xfef08a);
    }

    this.sunLight.intensity = 0.28 + daylight * (atm.sunIntensity || 1.85);
    this.hemiLight.intensity = 0.34 + daylight * (atm.ambientIntensity || 0.62);
    this.rimLight.intensity = isNight ? 0.42 : 0.58;

    // Night reactive vehicle headlights, volumetric beams & building lights
    const nightBoost = isNight ? 1 : 0.28;
    for (const mat of this.nightWindowMaterials) {
      mat.emissiveIntensity = isNight ? 1.25 : 0.24;
    }
    if (this.playerRefs) {
      const lightsOn =
        isNight ||
        atm.weather === 'rain' ||
        atm.weather === 'monsoon' ||
        atm.weather === 'snow' ||
        atm.timeOfDay === 'dusk';
      const hlIntensity = lightsOn ? 4.2 : 0.45;
      this.playerRefs.headlightLeft.intensity = hlIntensity;
      this.playerRefs.headlightRight.intensity = hlIntensity;
      this.playerRefs.headlightMaterial.emissiveIntensity = 0.8 + nightBoost * 2.0;
      for (const beam of this.playerRefs.headlightBeams) {
        beam.visible = lightsOn && !this.isSoftwareGl;
      }
    }
  }

  private stepSimulation(dt: number) {
    this.elapsedSimTime += dt;
    this.waterTimeUniform.value = this.elapsedSimTime;
    this.applyAtmosphere(dt);

    // Clouds drift
    this.cloudGroup.children.forEach((c, idx) => {
      c.position.x += dt * (1.2 + (idx % 3) * 0.4);
      if (c.position.x > 180) c.position.x = -180;
    });

    // Rain particle drop relative to player
    if (this.rainPoints && this.rainPositions) {
      const arr = this.rainPositions;
      const px = this.playerState.x;
      const pz = this.playerState.z;
      for (let i = 0; i < arr.length / 3; i++) {
        arr[i * 3 + 1] -= dt * 36;
        if (arr[i * 3 + 1] < 0) {
          arr[i * 3] = px + (Math.random() - 0.5) * 90;
          arr[i * 3 + 1] = 32 + Math.random() * 14;
          arr[i * 3 + 2] = pz + (Math.random() - 0.5) * 90;
        }
      }
      this.rainPoints.geometry.attributes.position.needsUpdate = true;
    }

    // Drifting Snow particles relative to player
    if (this.snowPoints && this.snowPositions) {
      const arr = this.snowPositions;
      const px = this.playerState.x;
      const pz = this.playerState.z;
      for (let i = 0; i < arr.length / 3; i++) {
        arr[i * 3] += Math.sin(this.elapsedSimTime * 1.4 + i) * dt * 1.8;
        arr[i * 3 + 1] -= dt * 8.5;
        if (arr[i * 3 + 1] < 0) {
          arr[i * 3] = px + (Math.random() - 0.5) * 100;
          arr[i * 3 + 1] = 34 + Math.random() * 14;
          arr[i * 3 + 2] = pz + (Math.random() - 0.5) * 100;
        }
      }
      this.snowPoints.geometry.attributes.position.needsUpdate = true;
    }

    // Autonomous traffic movement
    for (const agent of this.trafficAgents) {
      agent.posCoord += agent.dir * agent.speed * dt;
      if (agent.posCoord > 165) agent.posCoord = -165;
      if (agent.posCoord < -165) agent.posCoord = 165;
      if (agent.axis === 'z') {
        agent.mesh.position.set(agent.laneOffset, 0, agent.posCoord);
      } else {
        agent.mesh.position.set(agent.posCoord, 0, agent.laneOffset);
      }
    }

    // Player Vehicle Physics
    if (!this.isPlaying || !this.playerRefs) return;

    const kbThrottle = this.keys['KeyW'] || this.keys['ArrowUp'] ? 1 : 0;
    const kbBrake = this.keys['KeyS'] || this.keys['ArrowDown'] ? 1 : 0;
    const kbLeft = this.keys['KeyA'] || this.keys['ArrowLeft'] ? 1 : 0;
    const kbRight = this.keys['KeyD'] || this.keys['ArrowRight'] ? 1 : 0;
    const kbBoost = Boolean(this.keys['ShiftLeft'] || this.keys['ShiftRight']);
    const kbHandbrake = Boolean(this.keys['Space']);

    const throttle = Math.min(1, kbThrottle + this.touchInput.throttle);
    const brake = Math.min(1, kbBrake + this.touchInput.brake);
    const steer = THREE.MathUtils.clamp(kbLeft - kbRight + this.touchInput.steer, -1, 1);
    const boost = kbBoost || this.touchInput.boost;
    const handbrake = kbHandbrake || this.touchInput.handbrake;

    const pCfg = this.project.plan.player;
    const boostActive = boost && this.playerState.boostCharge > 0.06;
    const maxSpeed = (pCfg.topSpeed || 46) * (boostActive ? 1.35 : 1.0);
    const accel = (pCfg.acceleration || 24) * (boostActive ? 1.45 : 1.0);

    let speed = this.playerState.speed;
    speed += throttle * accel * dt;
    speed -= brake * (pCfg.braking || 32) * dt;
    if (handbrake) {
      speed *= Math.exp(-4.5 * dt);
    } else {
      speed *= Math.exp(-0.75 * dt);
    }
    speed = THREE.MathUtils.clamp(speed, -maxSpeed * 0.35, maxSpeed);

    const steerAuthority = THREE.MathUtils.clamp(Math.abs(speed) / 7, 0.12, 1);
    const dirSign = speed >= -0.2 ? 1 : -1;
    this.playerState.heading += steer * (pCfg.handling || 2.3) * steerAuthority * dirSign * dt;
    this.playerState.speed = speed;
    this.playerState.steerAngle = THREE.MathUtils.damp(this.playerState.steerAngle, steer * 0.42, 10, dt);
    this.playerState.boostCharge = boostActive
      ? Math.max(0, this.playerState.boostCharge - 0.32 * dt)
      : Math.min(1, this.playerState.boostCharge + 0.14 * dt);

    const nextX = THREE.MathUtils.clamp(
      this.playerState.x - Math.sin(this.playerState.heading) * speed * dt,
      -175,
      175
    );
    const nextZ = THREE.MathUtils.clamp(
      this.playerState.z - Math.cos(this.playerState.heading) * speed * dt,
      -175,
      175
    );

    // AABB Collision resolution against buildings & props
    let collided = false;
    let resolvedX = nextX;
    let resolvedZ = nextZ;
    const carRadius = 1.6;
    for (const col of this.staticColliders) {
      if (
        resolvedX + carRadius > col.minX &&
        resolvedX - carRadius < col.maxX &&
        resolvedZ + carRadius > col.minZ &&
        resolvedZ - carRadius < col.maxZ
      ) {
        collided = true;
        const penLeft = resolvedX + carRadius - col.minX;
        const penRight = col.maxX - (resolvedX - carRadius);
        const penTop = resolvedZ + carRadius - col.minZ;
        const penBottom = col.maxZ - (resolvedZ - carRadius);
        const minPen = Math.min(penLeft, penRight, penTop, penBottom);
        if (minPen === penLeft) resolvedX = col.minX - carRadius;
        else if (minPen === penRight) resolvedX = col.maxX + carRadius;
        else if (minPen === penTop) resolvedZ = col.minZ - carRadius;
        else resolvedZ = col.maxZ + carRadius;
        this.playerState.speed *= 0.35;
      }
    }

    // Traffic AABB check
    for (const agent of this.trafficAgents) {
      const dx = resolvedX - agent.mesh.position.x;
      const dz = resolvedZ - agent.mesh.position.z;
      if (Math.abs(dx) < agent.halfW + 1.1 && Math.abs(dz) < agent.halfD + 1.5) {
        collided = true;
        resolvedX += dx >= 0 ? 0.8 : -0.8;
        resolvedZ += dz >= 0 ? 0.8 : -0.8;
        this.playerState.speed *= 0.45;
      }
    }

    if (collided) {
      this.sound.playImpact();
    }

    this.playerState.x = resolvedX;
    this.playerState.z = resolvedZ;
    const terrainCfg = this.project.world.terrain;
    this.playerState.y = sampleTerrainHeight(
      resolvedX,
      resolvedZ,
      terrainCfg.size,
      terrainCfg.maxElevation,
      terrainCfg.seed,
      terrainCfg.hasMountains
    );

    // Sync Vehicle Transform + Suspension Roll/Pitch + Wheels + Taillights
    this.playerRefs.group.position.set(this.playerState.x, this.playerState.y, this.playerState.z);
    this.playerRefs.group.rotation.y = this.playerState.heading;
    const speedFactor = THREE.MathUtils.clamp(Math.abs(speed) / 30, 0, 1);
    const targetRoll = -steer * speedFactor * 0.055;
    const targetPitch = (throttle - brake) * 0.028;
    this.playerRefs.bodyGroup.rotation.z = THREE.MathUtils.damp(this.playerRefs.bodyGroup.rotation.z, targetRoll, 9, dt);
    this.playerRefs.bodyGroup.rotation.x = THREE.MathUtils.damp(this.playerRefs.bodyGroup.rotation.x, targetPitch, 9, dt);
    this.playerRefs.taillightMaterial.emissiveIntensity = brake > 0.1 || handbrake ? 4.4 : 1.5;

    for (const flame of this.playerRefs.nitroFlames) {
      flame.visible = boostActive;
      if (boostActive) {
        flame.scale.set(1, 1, 0.85 + Math.sin(this.elapsedSimTime * 42) * 0.25);
      }
    }

    const wheelSpin = (speed * dt) / 0.38;
    for (const w of this.playerRefs.wheels) {
      w.rotation.x -= wheelSpin;
    }
    for (const fp of this.playerRefs.frontWheelPivots) {
      fp.rotation.y = this.playerState.steerAngle;
    }
    if (this.playerRefs.limbPivots && this.playerRefs.limbPivots.length >= 4) {
      const stride = Math.sin(this.elapsedSimTime * 11) * speedFactor * 0.6;
      this.playerRefs.limbPivots[0].rotation.x = stride;
      this.playerRefs.limbPivots[1].rotation.x = -stride;
      this.playerRefs.limbPivots[2].rotation.x = -stride * 0.8;
      this.playerRefs.limbPivots[3].rotation.x = stride * 0.8;
    }

    // Collectible Boost Crystals (rotate + pickup)
    for (const item of this.collectibleItems) {
      if (item.collected) continue;
      item.mesh.rotation.y += dt * 2.2;
      const dist = Math.hypot(
        this.playerState.x - item.mesh.position.x,
        this.playerState.z - item.mesh.position.z
      );
      if (dist < 4.5) {
        item.collected = true;
        item.mesh.visible = false;
        this.score += 100;
        this.playerState.boostCharge = Math.min(1, this.playerState.boostCharge + 0.4);
        this.sound.playChime();
      }
    }

    // Check Mission Checkpoints
    for (const item of this.missionBeacons) {
      if (item.mission.completed) continue;
      item.mesh.children[0].rotation.y += dt * 1.8;
      const dist = Math.hypot(
        this.playerState.x - item.mission.targetPosition.x,
        this.playerState.z - item.mission.targetPosition.z
      );
      if (dist < 6.5) {
        item.mission.completed = true;
        item.mesh.visible = false;
        this.score += item.mission.rewardPoints;
        this.sound.playChime();
      }
    }

    // Sound Update
    const atm = this.project.world.atmosphere;
    const rainAmt = atm.weather === 'rain' || atm.weather === 'monsoon' ? atm.rainIntensity || 0.7 : 0;
    this.sound.updateVehicle(speed / maxSpeed, boostActive, rainAmt, this.isPlaying);
  }

  private updateCamera(dt: number) {
    if (!this.playerRefs) return;
    const mode = this.settings.cameraMode;
    if (mode === 'orbit') {
      this.orbitControls.update();
      return;
    }

    const px = this.playerState.x;
    const py = this.playerState.y;
    const pz = this.playerState.z;
    const h = this.playerState.heading;

    if (mode === 'chase') {
      const dist = 10.5;
      const height = 4.4;
      _vec3A.set(px + Math.sin(h) * dist, py + height, pz + Math.cos(h) * dist);
      this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, _vec3A.x, 7.5, dt);
      this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, _vec3A.y, 7.5, dt);
      this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, _vec3A.z, 7.5, dt);
      _camTarget.set(px - Math.sin(h) * 8, py + 1.5, pz - Math.cos(h) * 8);
      this.camera.lookAt(_camTarget);
      const targetFov = 62 + Math.min(14, Math.abs(this.playerState.speed) * 0.28);
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 5, dt);
      this.camera.updateProjectionMatrix();
    } else if (mode === 'hood') {
      _vec3A.set(px - Math.sin(h) * 0.5, py + 1.55, pz - Math.cos(h) * 0.5);
      this.camera.position.copy(_vec3A);
      _camTarget.set(px - Math.sin(h) * 24, py + 1.25, pz - Math.cos(h) * 24);
      this.camera.lookAt(_camTarget);
    } else if (mode === 'top_down') {
      _vec3A.set(px, py + 58, pz + 16);
      this.camera.position.lerp(_vec3A, 1 - Math.exp(-6 * dt));
      _vec3B.set(px, py, pz);
      this.camera.lookAt(_vec3B);
    } else if (mode === 'cinematic') {
      const angle = this.elapsedSimTime * 0.35;
      _vec3A.set(px + Math.sin(angle) * 16, py + 6.5, pz + Math.cos(angle) * 16);
      this.camera.position.lerp(_vec3A, 1 - Math.exp(-4 * dt));
      _vec3B.set(px, py + 1.2, pz);
      this.camera.lookAt(_vec3B);
    }
  }

  private startLoop() {
    const tick = () => {
      if (this.disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - this.lastTime) / 1000);
      this.lastTime = now;

      this.stepSimulation(dt);
      this.updateCamera(dt);
      if (this.composer && !this.isSoftwareGl) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }

      this.fpsAccumulator.frames++;
      this.fpsAccumulator.timer += dt;
      if (this.fpsAccumulator.timer >= 0.4) {
        this.fpsAccumulator.current = Math.round(this.fpsAccumulator.frames / this.fpsAccumulator.timer);
        this.fpsAccumulator.frames = 0;
        this.fpsAccumulator.timer = 0;
        this.emitTelemetry();
      }

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };

    if (this.isSoftwareGl) {
      this.frameId = requestAnimationFrame(tick);
    } else {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || !gl.fenceSync) {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private emitTelemetry() {
    if (!this.onTelemetry) return;
    const activeMission = this.missionBeacons.find((b) => !b.mission.completed)?.mission;
    const completed = this.missionBeacons.filter((b) => b.mission.completed).length;
    const dist = activeMission
      ? Math.round(
          Math.hypot(
            this.playerState.x - activeMission.targetPosition.x,
            this.playerState.z - activeMission.targetPosition.z
          )
        )
      : 0;

    const phase = ((this.sunPhaseDeg % 360) + 360) % 360;
    const timeLabel =
      phase < 18 ? 'Dawn' : phase < 75 ? 'Day' : phase < 165 ? 'Golden Hour' : phase < 200 ? 'Dusk' : 'Night';

    this.onTelemetry({
      speedKmh: Math.round(Math.abs(this.playerState.speed) * 3.6),
      boostCharge: this.playerState.boostCharge,
      score: this.score,
      timeOfDayLabel: timeLabel,
      activeMissionTitle: activeMission?.title || 'All Checkpoints Cleared',
      missionDistanceMeters: dist,
      completedMissions: completed,
      totalMissions: this.missionBeacons.length,
      fps: this.fpsAccumulator.current,
      playerPos: {
        x: Math.round(this.playerState.x),
        y: Math.round(this.playerState.y),
        z: Math.round(this.playerState.z),
      },
    });
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver.disconnect();
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.sound.dispose();

    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach((m) => m.dispose());
      }
    });
    this.orbitControls.dispose();
    this.transformControls.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
