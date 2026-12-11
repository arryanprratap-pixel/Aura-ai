import * as THREE from 'three';

function createHeightToNormalTexture(
  heightData: Float32Array,
  size: number,
  strength: number,
  repeatX: number,
  repeatY: number,
  maxAnisotropy: number
): THREE.DataTexture {
  const rgba = new Uint8Array(size * size * 4);
  const idx = (x: number, y: number) => ((y + size) % size) * size + ((x + size) % size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hL = heightData[idx(x - 1, y)];
      const hR = heightData[idx(x + 1, y)];
      const hD = heightData[idx(x, y - 1)];
      const hU = heightData[idx(x, y + 1)];
      let nx = (hL - hR) * strength;
      let ny = (hD - hU) * strength;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      const p = (y * size + x) * 4;
      rgba[p] = Math.round((nx * 0.5 + 0.5) * 255);
      rgba[p + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      rgba[p + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      rgba[p + 3] = 255;
    }
  }
  const normalTex = new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat);
  normalTex.colorSpace = THREE.NoColorSpace;
  normalTex.wrapS = THREE.RepeatWrapping;
  normalTex.wrapT = THREE.RepeatWrapping;
  normalTex.repeat.set(repeatX, repeatY);
  normalTex.anisotropy = maxAnisotropy;
  normalTex.needsUpdate = true;
  return normalTex;
}

export function createAsphaltMaps(
  asphaltHex: string,
  maxAnisotropy: number,
  wet = false
): {
  map: THREE.CanvasTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const heightBuf = new Float32Array(size * size);

  ctx.fillStyle = asphaltHex || '#1b2027';
  ctx.fillRect(0, 0, size, size);

  // Base roughness: wet asphalt has darker mirror-like puddle patches vs coarse stone aggregate
  rCtx.fillStyle = wet ? 'rgb(165,165,165)' : 'rgb(218,218,218)';
  rCtx.fillRect(0, 0, size, size);

  // Subtle tire-wear longitudinal tracks
  const trackGrad = ctx.createLinearGradient(0, 0, size, 0);
  trackGrad.addColorStop(0.18, 'rgba(0,0,0,0)');
  trackGrad.addColorStop(0.28, 'rgba(0,0,0,0.12)');
  trackGrad.addColorStop(0.38, 'rgba(0,0,0,0)');
  trackGrad.addColorStop(0.62, 'rgba(0,0,0,0)');
  trackGrad.addColorStop(0.72, 'rgba(0,0,0,0.12)');
  trackGrad.addColorStop(0.82, 'rgba(0,0,0,0)');
  ctx.fillStyle = trackGrad;
  ctx.fillRect(0, 0, size, size);

  // Coarse stone micro-aggregate + normal height relief
  for (let i = 0; i < 6400; i++) {
    const x = Math.floor(Math.random() * size);
    const y = Math.floor(Math.random() * size);
    const v = 22 + Math.floor(Math.random() * 38);
    ctx.fillStyle = `rgba(${v},${v + 3},${v + 6},0.34)`;
    ctx.fillRect(x, y, 2, 2);
    heightBuf[y * size + x] = Math.random();
  }

  // Wet rainwater specular puddles across tire tracks
  if (wet) {
    for (let i = 0; i < 14; i++) {
      const px = 70 + Math.random() * (size - 140);
      const py = Math.random() * size;
      const rx = 28 + Math.random() * 48;
      const ry = 44 + Math.random() * 72;
      const puddleGrad = rCtx.createRadialGradient(px, py, 4, px, py, Math.max(rx, ry));
      puddleGrad.addColorStop(0, 'rgba(18,18,18,0.95)');
      puddleGrad.addColorStop(0.65, 'rgba(38,38,38,0.7)');
      puddleGrad.addColorStop(1, 'rgba(165,165,165,0)');
      rCtx.fillStyle = puddleGrad;
      rCtx.beginPath();
      rCtx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      rCtx.fill();

      // Slight darkening inside puddles on albedo
      const dGrad = ctx.createRadialGradient(px, py, 4, px, py, Math.max(rx, ry));
      dGrad.addColorStop(0, 'rgba(8,12,18,0.34)');
      dGrad.addColorStop(1, 'rgba(8,12,18,0)');
      ctx.fillStyle = dGrad;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Outer edge shoulder lines (white)
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(18, 0, 8, size);
  ctx.fillRect(486, 0, 8, size);

  // Center yellow double divider
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(250, 0, 4, size);
  ctx.fillRect(258, 0, 4, size);

  // Dashed lane lines
  ctx.fillStyle = 'rgba(241,245,249,0.88)';
  for (let y = 0; y < size; y += 64) {
    ctx.fillRect(134, y + 8, 5, 34);
    ctx.fillRect(374, y + 8, 5, 34);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = maxAnisotropy;

  const normalMap = createHeightToNormalTexture(heightBuf, size, 1.35, 1, 1, maxAnisotropy);
  return { map, normalMap, roughnessMap };
}

export function createAsphaltTexture(asphaltHex: string, maxAnisotropy: number): THREE.CanvasTexture {
  return createAsphaltMaps(asphaltHex, maxAnisotropy, false).map;
}

export function createSkyscraperFacadeTexture(
  baseHex: string,
  emissiveHex: string,
  maxAnisotropy: number
): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = 256;
  colorCanvas.height = 512;
  const cCtx = colorCanvas.getContext('2d')!;

  const emCanvas = document.createElement('canvas');
  emCanvas.width = 256;
  emCanvas.height = 512;
  const eCtx = emCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = 256;
  roughCanvas.height = 512;
  const rCtx = roughCanvas.getContext('2d')!;

  cCtx.fillStyle = baseHex || '#1e293b';
  cCtx.fillRect(0, 0, 256, 512);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, 256, 512);
  // Concrete mullions matte (190), glass windows glossy (32)
  rCtx.fillStyle = 'rgb(190,190,190)';
  rCtx.fillRect(0, 0, 256, 512);

  const cols = 8;
  const rows = 20;
  const padX = 5;
  const padY = 5;
  const winW = 256 / cols - padX * 2;
  const winH = 512 / rows - padY * 2;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const wx = c * (256 / cols) + padX;
      const wy = r * (512 / rows) + padY;
      const lit = Math.random() > 0.4;

      const grad = cCtx.createLinearGradient(wx, wy, wx, wy + winH);
      grad.addColorStop(0, lit ? '#64748b' : '#1e293b');
      grad.addColorStop(1, lit ? '#334155' : '#0b1322');
      cCtx.fillStyle = grad;
      cCtx.fillRect(wx, wy, winW, winH);

      rCtx.fillStyle = 'rgb(28,28,28)';
      rCtx.fillRect(wx, wy, winW, winH);

      if (lit) {
        eCtx.fillStyle = Math.random() > 0.25 ? emissiveHex || '#fbbf24' : '#93c5fd';
        eCtx.fillRect(wx + 1, wy + 1, winW - 2, winH - 2);
      }
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const emissiveMap = new THREE.CanvasTexture(emCanvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = maxAnisotropy;

  return { map, emissiveMap, roughnessMap };
}

export function createTerrainMaps(
  groundHex: string,
  maxAnisotropy: number
): { map: THREE.CanvasTexture; normalMap: THREE.DataTexture } {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = groundHex || '#1f2e24';
  ctx.fillRect(0, 0, size, size);

  const heightBuf = new Float32Array(size * size);

  for (let i = 0; i < 8500; i++) {
    const x = Math.floor(Math.random() * size);
    const y = Math.floor(Math.random() * size);
    const r = 1 + Math.random() * 3;
    ctx.fillStyle = Math.random() > 0.48 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.075)';
    ctx.fillRect(x, y, r, r);
    heightBuf[y * size + x] = Math.random();
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(18, 18);
  map.anisotropy = maxAnisotropy;

  const normalMap = createHeightToNormalTexture(heightBuf, size, 1.1, 18, 18, maxAnisotropy);
  return { map, normalMap };
}

export function createTerrainGroundTexture(groundHex: string, maxAnisotropy: number): THREE.CanvasTexture {
  return createTerrainMaps(groundHex, maxAnisotropy).map;
}

export function createRadialShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  grad.addColorStop(0, 'rgba(0,0,0,0.7)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.3)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
