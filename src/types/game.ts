export type GameDimension = '3d' | '2d';

export type GenerationStage =
  | 'understanding_prompt'
  | 'planning_game'
  | 'finding_assets'
  | 'building_world'
  | 'generating_gameplay'
  | 'testing_game'
  | 'preparing_preview'
  | 'completed'
  | 'failed';

export type WeatherMode = 'clear' | 'rain' | 'monsoon' | 'fog' | 'snow';

export type TimeOfDayPreset = 'dawn' | 'noon' | 'golden_hour' | 'dusk' | 'night';

export type CameraMode = 'chase' | 'hood' | 'orbit' | 'top_down' | 'cinematic';

export type AssetSourceType = 'procedural' | 'sketchfab' | 'blender_upload' | 'builtin';

export interface PromptAnalysis {
  genre: string;
  dimension: GameDimension;
  mechanics: string[];
  playerEntity: string;
  environmentTheme: string;
  requiredObjects: string[];
  physicsRequirements: string[];
  platforms: string[];
  visualStyle: string;
  weatherRequested: WeatherMode;
  timeOfDayRequested: TimeOfDayPreset;
}

export interface Vector3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface MaterialConfig {
  color: string;
  roughness: number;
  metalness: number;
  clearcoat?: number;
  emissive?: string;
  emissiveIntensity?: number;
}

export interface SceneObjectSpec {
  id: string;
  name: string;
  category:
    | 'vehicle'
    | 'building'
    | 'skyscraper'
    | 'village_house'
    | 'tree'
    | 'flyover'
    | 'road_prop'
    | 'streetlight'
    | 'traffic_car'
    | 'auto_rickshaw'
    | 'terrain_feature'
    | 'water'
    | 'collectible'
    | 'obstacle'
    | 'imported_glb';
  position: Vector3Tuple;
  rotation: Vector3Tuple;
  scale: Vector3Tuple;
  material: MaterialConfig;
  physics: {
    collider: 'box' | 'sphere' | 'none';
    isStatic: boolean;
    mass: number;
  };
  assetRef?: {
    provider: AssetSourceType;
    assetId: string;
    name: string;
    url?: string;
    license?: string;
    attribution?: string;
    loadedStatus: 'procedural_ready' | 'glb_loaded' | 'pending' | 'fallback_used';
  };
  metadata?: Record<string, string | number | boolean>;
}

export interface TerrainConfig {
  size: number;
  segments: number;
  maxElevation: number;
  seed: number;
  groundColor: string;
  hillColor: string;
  roadAsphaltColor: string;
  hasMountains: boolean;
  hasWater: boolean;
  waterLevel: number;
}

export interface RoadSegmentSpec {
  id: string;
  name: string;
  start: Vector3Tuple;
  end: Vector3Tuple;
  width: number;
  lanes: number;
  elevated: boolean;
  elevationHeight: number;
  hasStreetlights: boolean;
}

export interface AtmosphereConfig {
  timeOfDay: TimeOfDayPreset;
  sunElevation: number;
  dayNightCycleEnabled: boolean;
  dayNightSpeed: number;
  weather: WeatherMode;
  rainIntensity: number;
  fogDensity: number;
  skyColor: string;
  horizonColor: string;
  ambientIntensity: number;
  sunIntensity: number;
}

export interface PlayerVehicleConfig {
  type: 'sports_car' | 'rally_car' | 'suv' | 'character' | '2d_runner' | '2d_car' | '2d_platformer';
  name: string;
  color: string;
  accentColor: string;
  topSpeed: number;
  acceleration: number;
  handling: number;
  braking: number;
  mass: number;
  spawnPosition: Vector3Tuple;
  assetUrl?: string;
  assetName?: string;
  assetAttribution?: string;
  assetLicense?: string;
}

export interface MissionSpec {
  id: string;
  title: string;
  description: string;
  targetPosition: Vector3Tuple;
  rewardPoints: number;
  completed: boolean;
}

export interface World2DConfig {
  subgenre: 'platformer' | 'endless_runner' | 'top_down_racer' | 'arcade';
  gravity: number;
  scrollSpeed: number;
  skyTopColor: string;
  skyBottomColor: string;
  groundColor: string;
  accentColor: string;
  playerColor: string;
  platforms: Array<{ x: number; y: number; w: number; h: number; kind: 'solid' | 'moving' | 'hazard' }>;
  collectibles: Array<{ id: string; x: number; y: number; value: number }>;
}

export type AIModelTier = 'balanced' | 'reasoning' | 'fast' | 'coding';
export type AIProviderId = 'gemini' | 'llama' | 'openai' | 'anthropic' | 'kimi';

export interface GamePlan {
  title: string;
  description: string;
  gameType: string;
  dimension: GameDimension;
  engine: 'threejs-pbr' | 'phaser3-arcade' | 'canvas2d-arcade';
  scenes: string[];
  environmentSummary: string;
  assetRequirements: Array<{
    query: string;
    category: SceneObjectSpec['category'];
    count: number;
    priority: 'high' | 'medium' | 'low';
  }>;
  player: PlayerVehicleConfig;
  controls: {
    keyboard: string[];
    touch: string[];
  };
  mechanics: string[];
  lightingSummary: string;
  audioEffects: string[];
  physicsSummary: string;
  missions: MissionSpec[];
  uiElements: string[];
}

export interface GameWorldData {
  terrain: TerrainConfig;
  roads: RoadSegmentSpec[];
  atmosphere: AtmosphereConfig;
  objects: SceneObjectSpec[];
  trafficCount: number;
  world2d?: World2DConfig;
}

export interface ProjectFile {
  path: string;
  language: 'typescript' | 'javascript' | 'json' | 'html' | 'css' | 'markdown';
  content: string;
  readOnly?: boolean;
}

export interface RuntimeDiagnostic {
  id: string;
  level: 'info' | 'warning' | 'error';
  source: string;
  message: string;
  line?: number;
  timestamp: string;
  resolved?: boolean;
}

export interface ProjectVersion {
  id: string;
  label: string;
  prompt: string;
  createdAt: string;
  plan: GamePlan;
  world: GameWorldData;
  files: ProjectFile[];
}

export interface GameSettings {
  shadowsEnabled: boolean;
  pixelRatioCap: number;
  fov: number;
  cameraMode: CameraMode;
  audioEnabled: boolean;
  showColliders: boolean;
  trafficDensity: number;
}

export interface ProjectRecord {
  id: string;
  title: string;
  description: string;
  prompt: string;
  dimension: GameDimension;
  analysis?: PromptAnalysis;
  plan: GamePlan;
  world: GameWorldData;
  files: ProjectFile[];
  settings: GameSettings;
  diagnostics: RuntimeDiagnostic[];
  versions: ProjectVersion[];
  assetsUsed: AssetSearchResult[];
  createdAt: string;
  updatedAt: string;
  ownerId: string;
}

export interface AssetSearchResult {
  id: string;
  provider: AssetSourceType;
  name: string;
  description: string;
  category: string;
  targetCategory?: SceneObjectSpec['category'];
  author: string;
  license: string;
  licenseUrl?: string;
  downloadable: boolean;
  requiresAuthForDownload: boolean;
  thumbnailUrl?: string;
  modelUrl?: string;
  viewerUrl?: string;
  vertexCount?: number;
  fileSizeBytes?: number;
  importedLocalUrl?: string;
  statusNote?: string;
}

export interface GenerationJob {
  id: string;
  prompt: string;
  status: 'running' | 'completed' | 'failed';
  currentStage: GenerationStage;
  stages: Array<{
    stage: GenerationStage;
    label: string;
    status: 'pending' | 'running' | 'completed' | 'failed';
    detail?: string;
  }>;
  progress: number;
  projectId?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExportBundleReport {
  projectId: string;
  projectTitle: string;
  exportedAt: string;
  fileCount: number;
  includedAssets: Array<{
    name: string;
    provider: AssetSourceType;
    license: string;
    attribution: string;
    redistributable: boolean;
  }>;
  files: string[];
  notes: string[];
}

export type CreditActionId =
  | 'generate_game'
  | 'generate_plan'
  | 'modify_scene'
  | 'repair_code'
  | 'import_sketchfab'
  | 'daily_refill'
  | 'starter_grant'
  | 'topup_bundle'
  | 'admin_grant'
  | 'admin_deduct'
  | 'unlimited_unlock'
  | 'unlimited_grant'
  | 'refund';

export interface CreditTransaction {
  id: string;
  ownerId: string;
  type: 'debit' | 'credit';
  action: CreditActionId;
  amount: number;
  balanceAfter: number;
  description: string;
  projectId?: string;
  provider?: string;
  createdAt: string;
}

export interface CreditWallet {
  ownerId: string;
  displayName?: string;
  email?: string;
  unlimited?: boolean;
  suspended?: boolean;
  suspendedUntil?: string;
  suspensionReason?: string;
  suspendedBy?: string;
  suspendedAt?: string;
  balance: number;
  tier: 'Starter' | 'Studio Pro' | 'Enterprise';
  dailyRefillAmount: number;
  lastDailyRefillDate: string;
  lifetimeUsed: number;
  lifetimeGranted: number;
  transactions: CreditTransaction[];
  updatedAt: string;
}

export interface UserProfileRecord {
  ownerId: string;
  fullName: string;
  email: string;
  phone: string;
  upiOrPaymentName: string;
  bio: string;
  lastPaymentRef?: string;
  lastNote?: string;
  lastCreditsAmount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreditPurchaseRequest {
  id: string;
  requesterId: string;
  requesterName: string;
  requesterEmail: string;
  requesterPhone?: string;
  paymentRef?: string;
  packId: CreditPackSpec['id'];
  packLabel: string;
  credits: number;
  amountInr?: number;
  note: string;
  status: 'pending' | 'approved' | 'rejected';
  resolvedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminDashboardPayload {
  adminId: string;
  pendingRequests: CreditPurchaseRequest[];
  recentRequests: CreditPurchaseRequest[];
  users: Array<{
    ownerId: string;
    displayName: string;
    email: string;
    phone?: string;
    balance: number;
    unlimited: boolean;
    suspended: boolean;
    suspendedUntil?: string;
    suspensionReason?: string;
    tier: CreditWallet['tier'];
    lifetimeUsed: number;
    lifetimeGranted: number;
    updatedAt: string;
  }>;
  stats: {
    pendingCount: number;
    totalUsers: number;
    totalCreditsDistributed: number;
    unlimitedAccounts: number;
    suspendedAccounts: number;
  };
}

export interface CreditCostSchedule {
  generateGame: Record<AIModelTier, number>;
  generatePlan: number;
  modifyScene: Record<AIModelTier, number>;
  repairCode: number;
  importSketchfab: number;
  dailyRefill: number;
  pricePerCreditInr?: number;
  minPurchaseCredits?: number;
  maxPurchaseCredits?: number;
  creditsPerDevelopment?: number;
}

export interface CreditPackSpec {
  id: 'pack_100' | 'pack_500' | 'pack_1500' | 'custom';
  label: string;
  credits: number;
  priceInr?: number;
  tierGrant: CreditWallet['tier'];
  description: string;
}

export type ApiIntegrationCategory = 'weather' | 'leaderboard' | 'webhook' | 'asset_feed' | 'custom_rest';

export interface ApiIntegrationRecord {
  id: string;
  name: string;
  category: ApiIntegrationCategory;
  endpointUrl: string;
  method: 'GET' | 'POST';
  authEnvVarName?: string;
  authConfigured?: boolean;
  sampleBody?: string;
  description: string;
  enabled: boolean;
  builtin?: boolean;
  lastTestedAt?: string;
  lastStatus?: number;
  createdAt: string;
}




