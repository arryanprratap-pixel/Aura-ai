import type { AssetSearchResult, AssetSourceType, SceneObjectSpec } from '../../../src/types/game.ts';
import {
  getUploadedAssetPath,
  listImportedAssets,
  saveAssetMetadata,
  saveUploadedAssetBinary,
} from '../../database/store.ts';

const MAX_SKETCHFAB_GLB_BYTES = 45 * 1024 * 1024;
const PREFERRED_SKETCHFAB_GLB_BYTES = 20 * 1024 * 1024;

export interface AssetLicenseCheck {
  permitted: boolean;
  license: string;
  requiresAttribution: boolean;
  reason: string;
}

export interface AssetDownloadResult {
  success: boolean;
  localUrl?: string;
  format?: 'glb' | 'gltf' | 'procedural';
  requiresAuth?: boolean;
  message: string;
}

export interface AssetProvider {
  readonly name: AssetSourceType;
  searchAssets(query: string, limit?: number): Promise<AssetSearchResult[]>;
  getAssetDetails(assetId: string): Promise<AssetSearchResult | null>;
  checkLicense(asset: AssetSearchResult): AssetLicenseCheck;
  downloadAsset(assetId: string): Promise<AssetDownloadResult>;
  importAsset(asset: AssetSearchResult, buffer?: Buffer, fileName?: string): Promise<AssetSearchResult>;
}

const PROCEDURAL_CATALOG: AssetSearchResult[] = [
  {
    id: 'proc-sports-car',
    provider: 'procedural',
    name: 'Apex GT Sports Coupe (PBR Multi-Part)',
    description: '12-part procedural sports car with clearcoat metallic chassis, carbon splitter, alloy rims, LED headlamps, and cockpit glass.',
    category: 'vehicle',
    author: 'GameForge Procedural Studio',
    license: 'CC0-1.0',
    downloadable: true,
    requiresAuthForDownload: false,
    vertexCount: 4820,
    statusNote: 'Ready for instant WebGL PBR instancing',
  },
  {
    id: 'proc-indian-auto',
    provider: 'procedural',
    name: 'Metro Auto-Rickshaw (Yellow/Green)',
    description: 'Iconic 3-wheeler Indian city auto-rickshaw with canvas canopy, curved windshield, mudguards, and rear engine cowl.',
    category: 'auto_rickshaw',
    author: 'GameForge Procedural Studio',
    license: 'CC0-1.0',
    downloadable: true,
    requiresAuthForDownload: false,
    vertexCount: 2140,
    statusNote: 'Ready for instant WebGL PBR instancing',
  },
  {
    id: 'proc-skyscraper-glass',
    provider: 'procedural',
    name: 'Mumbai Glass Corporate Tower',
    description: 'Multi-tier architectural skyscraper with procedural window-grid emissive texture, podium base, rooftop helipad, and spire.',
    category: 'skyscraper',
    author: 'GameForge Procedural Studio',
    license: 'CC0-1.0',
    downloadable: true,
    requiresAuthForDownload: false,
    vertexCount: 1680,
    statusNote: 'Ready for instant WebGL PBR instancing',
  },
  {
    id: 'proc-village-home',
    provider: 'procedural',
    name: 'Terracotta Roof Village Dwelling',
    description: 'Regional village cottage with limewashed walls, sloped clay tile roof, veranda pillars, and wooden shutters.',
    category: 'village_house',
    author: 'GameForge Procedural Studio',
    license: 'CC0-1.0',
    downloadable: true,
    requiresAuthForDownload: false,
    vertexCount: 1120,
    statusNote: 'Ready for instant WebGL PBR instancing',
  },
  {
    id: 'proc-palm-tree',
    provider: 'procedural',
    name: 'Tropical Coconut Palm Tree',
    description: 'Curved segmented trunk with arched pinnate palm fronds and coconut cluster.',
    category: 'tree',
    author: 'GameForge Procedural Studio',
    license: 'CC0-1.0',
    downloadable: true,
    requiresAuthForDownload: false,
    vertexCount: 980,
    statusNote: 'Ready for instant WebGL PBR instancing',
  },
  {
    id: 'proc-flyover-overpass',
    provider: 'procedural',
    name: 'Elevated Concrete Highway Flyover',
    description: 'Twin-lane prestressed concrete viaduct deck with guardrails, piers, and sodium-vapor highway lamps.',
    category: 'flyover',
    author: 'GameForge Procedural Studio',
    license: 'CC0-1.0',
    downloadable: true,
    requiresAuthForDownload: false,
    vertexCount: 1520,
    statusNote: 'Ready for instant WebGL PBR instancing',
  },
  {
    id: 'proc-streetlight',
    provider: 'procedural',
    name: 'Double-Arm Arterial Streetlight',
    description: 'Galvanized steel mast with curved twin luminaire arms and warm night-reactive point/emissive lamps.',
    category: 'streetlight',
    author: 'GameForge Procedural Studio',
    license: 'CC0-1.0',
    downloadable: true,
    requiresAuthForDownload: false,
    vertexCount: 460,
    statusNote: 'Ready for instant WebGL PBR instancing',
  },
];

export class ProceduralAssetProvider implements AssetProvider {
  readonly name: AssetSourceType = 'procedural';

  async searchAssets(query: string, limit = 8): Promise<AssetSearchResult[]> {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return PROCEDURAL_CATALOG.slice(0, limit);
    const scored = PROCEDURAL_CATALOG.map((item) => {
      const hay = `${item.name} ${item.category} ${item.description}`.toLowerCase();
      const score = terms.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0);
      return { item, score };
    })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.item);

    return (scored.length > 0 ? scored : PROCEDURAL_CATALOG).slice(0, limit);
  }

  async getAssetDetails(assetId: string): Promise<AssetSearchResult | null> {
    return PROCEDURAL_CATALOG.find((item) => item.id === assetId) || null;
  }

  checkLicense(asset: AssetSearchResult): AssetLicenseCheck {
    return {
      permitted: true,
      license: asset.license || 'CC0-1.0',
      requiresAttribution: false,
      reason: 'Procedural asset generated natively with CC0-1.0 redistribution rights.',
    };
  }

  async downloadAsset(assetId: string): Promise<AssetDownloadResult> {
    const found = await this.getAssetDetails(assetId);
    if (!found) {
      return { success: false, message: `Procedural asset ${assetId} not found.` };
    }
    return {
      success: true,
      format: 'procedural',
      message: 'Procedural PBR assembly ready.',
    };
  }

  async importAsset(asset: AssetSearchResult): Promise<AssetSearchResult> {
    return saveAssetMetadata({ ...asset, statusNote: 'Procedural asset linked' });
  }
}

export class SketchfabProvider implements AssetProvider {
  readonly name: AssetSourceType = 'sketchfab';
  private readonly baseUrl = 'https://api.sketchfab.com/v3';

  private getToken(): string | undefined {
    return process.env.SKETCHFAB_API_TOKEN?.trim() || undefined;
  }

  private formatAuthHeader(token: string, scheme?: 'Token' | 'Bearer'): string {
    const resolved = scheme || (token.includes('.') ? 'Bearer' : 'Token');
    return `${resolved} ${token}`;
  }

  async searchAssets(query: string, limit = 8, timeoutMs = 8000): Promise<AssetSearchResult[]> {
    const url = new URL(`${this.baseUrl}/search`);
    url.searchParams.set('type', 'models');
    url.searchParams.set('downloadable', 'true');
    url.searchParams.set('q', query);
    url.searchParams.set('count', String(Math.min(limit, 24)));
    url.searchParams.set('sort_by', '-likeCount');

    const headers: Record<string, string> = { Accept: 'application/json' };
    const token = this.getToken();
    if (token) {
      headers.Authorization = this.formatAuthHeader(token);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url.toString(), { headers, signal: controller.signal });
      clearTimeout(timeout);
      if (!response.ok) {
        throw new Error(`Sketchfab search HTTP ${response.status}`);
      }
      const data = (await response.json()) as {
        results?: Array<{
          uid: string;
          name: string;
          description?: string;
          user?: { displayName?: string; username?: string };
          license?: { label?: string; slug?: string; url?: string };
          isDownloadable?: boolean;
          thumbnails?: { images?: Array<{ url: string; width: number }> };
          viewerUrl?: string;
          vertexCount?: number;
          archives?: { glb?: { size?: number }; gltf?: { size?: number } };
        }>;
      };

      const items = data.results || [];
      return items.map((m) => {
        const thumbs = m.thumbnails?.images || [];
        const sortedThumb = thumbs.sort((a, b) => (b.width || 0) - (a.width || 0))[0];
        return {
          id: m.uid,
          provider: 'sketchfab' as const,
          name: m.name || 'Untitled Sketchfab Model',
          description: (m.description || '').slice(0, 220),
          category: query,
          author: m.user?.displayName || m.user?.username || 'Sketchfab Creator',
          license: m.license?.label || m.license?.slug || 'CC Attribution',
          licenseUrl: m.license?.url,
          downloadable: Boolean(m.isDownloadable ?? true),
          requiresAuthForDownload: !token,
          thumbnailUrl: sortedThumb?.url,
          viewerUrl: m.viewerUrl || `https://sketchfab.com/3d-models/${m.uid}`,
          vertexCount: m.vertexCount,
          fileSizeBytes: m.archives?.glb?.size || m.archives?.gltf?.size,
          statusNote: token
            ? 'Authorized Sketchfab API token active for GLB download'
            : 'Public Sketchfab metadata verified; set SKETCHFAB_API_TOKEN on server to download binary GLB',
        };
      });
    } catch (err) {
      clearTimeout(timeout);
      throw new Error(`Sketchfab API error: ${(err as Error).message}`);
    }
  }

  async getAssetDetails(assetId: string): Promise<AssetSearchResult | null> {
    const token = this.getToken();
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) headers.Authorization = this.formatAuthHeader(token);

    const response = await fetch(`${this.baseUrl}/models/${encodeURIComponent(assetId)}`, { headers });
    if (!response.ok) return null;
    const m = (await response.json()) as {
      uid: string;
      name: string;
      description?: string;
      user?: { displayName?: string };
      license?: { label?: string; url?: string };
      isDownloadable?: boolean;
      thumbnails?: { images?: Array<{ url: string }> };
      viewerUrl?: string;
      vertexCount?: number;
    };
    return {
      id: m.uid,
      provider: 'sketchfab',
      name: m.name,
      description: (m.description || '').slice(0, 240),
      category: 'sketchfab_model',
      author: m.user?.displayName || 'Sketchfab Creator',
      license: m.license?.label || 'CC Attribution',
      licenseUrl: m.license?.url,
      downloadable: Boolean(m.isDownloadable),
      requiresAuthForDownload: !token,
      thumbnailUrl: m.thumbnails?.images?.[0]?.url,
      viewerUrl: m.viewerUrl,
      vertexCount: m.vertexCount,
    };
  }

  checkLicense(asset: AssetSearchResult): AssetLicenseCheck {
    const lic = (asset.license || '').toLowerCase();
    const permitted =
      lic.includes('cc') ||
      lic.includes('attribution') ||
      lic.includes('public domain') ||
      lic.includes('free');
    return {
      permitted: asset.downloadable && permitted,
      license: asset.license,
      requiresAttribution: !lic.includes('cc0') && !lic.includes('public domain'),
      reason: asset.downloadable
        ? `Sketchfab downloadable license verified (${asset.license}).`
        : 'Model is not marked downloadable by the creator.',
    };
  }

  async downloadAsset(assetId: string): Promise<AssetDownloadResult> {
    const token = this.getToken();
    if (!token) {
      return {
        success: false,
        requiresAuth: true,
        message:
          'SKETCHFAB_API_TOKEN is not configured in server environment variables. Sketchfab official binary downloads require authorized OAuth/API credentials.',
      };
    }

    const cachedFileName = `sketchfab-${assetId}.glb`;
    const cachedPath = getUploadedAssetPath(cachedFileName);
    if (cachedPath) {
      return {
        success: true,
        localUrl: `/api/assets/files/${encodeURIComponent(cachedFileName)}`,
        format: 'glb',
        message: 'Loaded cached Sketchfab GLB archive.',
      };
    }

    const primaryScheme: 'Token' | 'Bearer' = token.includes('.') ? 'Bearer' : 'Token';
    const fallbackScheme: 'Token' | 'Bearer' = primaryScheme === 'Token' ? 'Bearer' : 'Token';

    const fetchDownloadMeta = async (scheme: 'Token' | 'Bearer'): Promise<Response> => {
      const metaController = new AbortController();
      const metaTimeout = setTimeout(() => metaController.abort(), 15_000);
      try {
        return await fetch(`${this.baseUrl}/models/${encodeURIComponent(assetId)}/download`, {
          headers: {
            Authorization: this.formatAuthHeader(token, scheme),
            Accept: 'application/json',
          },
          signal: metaController.signal,
        });
      } finally {
        clearTimeout(metaTimeout);
      }
    };

    let metaRes: Response;
    try {
      metaRes = await fetchDownloadMeta(primaryScheme);
      if (metaRes.status === 401) {
        metaRes = await fetchDownloadMeta(fallbackScheme);
      }
    } catch (err) {
      return {
        success: false,
        message: `Sketchfab download metadata request failed: ${(err as Error).message}`,
      };
    }

    if (!metaRes.ok) {
      const errBody = await metaRes.text();
      return {
        success: false,
        message: `Sketchfab authorized download failed (${metaRes.status}): ${errBody}`,
      };
    }

    const payload = (await metaRes.json()) as {
      glb?: { url?: string; size?: number };
      gltf?: { url?: string; size?: number };
    };
    const glbUrl = payload.glb?.url;
    if (!glbUrl) {
      return {
        success: false,
        message: 'Sketchfab did not provide a GLB archive for this model.',
      };
    }
    if (payload.glb?.size && payload.glb.size > MAX_SKETCHFAB_GLB_BYTES) {
      return {
        success: false,
        message: `Sketchfab GLB archive (${(payload.glb.size / (1024 * 1024)).toFixed(1)}MB) exceeds 45MB limit.`,
      };
    }

    const binController = new AbortController();
    const binTimeout = setTimeout(() => binController.abort(), 35_000);
    let binRes: Response;
    try {
      binRes = await fetch(glbUrl, { signal: binController.signal });
    } catch (err) {
      return {
        success: false,
        message: `Sketchfab GLB download failed: ${(err as Error).message}`,
      };
    } finally {
      clearTimeout(binTimeout);
    }

    if (!binRes.ok) {
      return { success: false, message: `Failed to stream GLB archive (${binRes.status}).` };
    }
    const arrayBuf = await binRes.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.byteLength > MAX_SKETCHFAB_GLB_BYTES) {
      return { success: false, message: 'Asset exceeds 45MB safety limit.' };
    }
    if (buf.byteLength < 12 || buf.subarray(0, 4).toString('utf-8') !== 'glTF') {
      return { success: false, message: 'Downloaded archive is not a valid binary glTF (.glb) file.' };
    }
    const localUrl = saveUploadedAssetBinary(cachedFileName, buf);
    return {
      success: true,
      localUrl,
      format: 'glb',
      message: `Downloaded Sketchfab GLB (${(buf.byteLength / (1024 * 1024)).toFixed(2)} MB) and cached locally.`,
    };
  }

  async importAsset(asset: AssetSearchResult): Promise<AssetSearchResult> {
    const licenseStatus = this.checkLicense(asset);
    if (!licenseStatus.permitted) {
      throw new Error(`License check failed: ${licenseStatus.reason}`);
    }
    const dl = await this.downloadAsset(asset.id);
    if (!dl.success || !dl.localUrl) {
      throw new Error(dl.message);
    }
    return saveAssetMetadata({
      ...asset,
      importedLocalUrl: dl.localUrl,
      modelUrl: dl.localUrl,
      statusNote: dl.message,
    });
  }
}

export class BlenderUploadProvider implements AssetProvider {
  readonly name: AssetSourceType = 'blender_upload';

  async searchAssets(query: string): Promise<AssetSearchResult[]> {
    const q = query.toLowerCase();
    return listImportedAssets().filter(
      (a) => a.provider === 'blender_upload' && (!q || a.name.toLowerCase().includes(q))
    );
  }

  async getAssetDetails(assetId: string): Promise<AssetSearchResult | null> {
    return listImportedAssets().find((a) => a.id === assetId) || null;
  }

  checkLicense(asset: AssetSearchResult): AssetLicenseCheck {
    return {
      permitted: true,
      license: asset.license || 'User-Owned Blender Export',
      requiresAttribution: false,
      reason: 'User-uploaded GLB/GLTF model verified.',
    };
  }

  async downloadAsset(assetId: string): Promise<AssetDownloadResult> {
    const item = await this.getAssetDetails(assetId);
    if (!item?.importedLocalUrl) {
      return { success: false, message: 'Uploaded asset binary not found.' };
    }
    return {
      success: true,
      localUrl: item.importedLocalUrl,
      format: item.importedLocalUrl.endsWith('.gltf') ? 'gltf' : 'glb',
      message: 'User Blender GLB ready.',
    };
  }

  async importAsset(asset: AssetSearchResult, buffer?: Buffer, fileName?: string): Promise<AssetSearchResult> {
    if (!buffer || buffer.byteLength === 0) {
      throw new Error('Uploaded file buffer is empty.');
    }
    if (buffer.byteLength > 25 * 1024 * 1024) {
      throw new Error('File exceeds 25MB limit.');
    }
    const ext = (fileName || '').toLowerCase().endsWith('.gltf') ? '.gltf' : '.glb';
    if (ext === '.glb') {
      const magic = buffer.subarray(0, 4).toString('utf-8');
      if (magic !== 'glTF') {
        throw new Error('Invalid GLB binary header (expected glTF magic bytes).');
      }
    } else {
      const parsed = JSON.parse(buffer.toString('utf-8'));
      if (!parsed.asset) {
        throw new Error('Invalid GLTF JSON (missing asset property).');
      }
    }

    const safeName = `blender-${Date.now()}-${asset.id.replace(/[^a-zA-Z0-9_-]/g, '')}${ext}`;
    const localUrl = saveUploadedAssetBinary(safeName, buffer);
    return saveAssetMetadata({
      ...asset,
      provider: 'blender_upload',
      downloadable: true,
      requiresAuthForDownload: false,
      fileSizeBytes: buffer.byteLength,
      importedLocalUrl: localUrl,
      modelUrl: localUrl,
      statusNote: `Blender ${ext.toUpperCase()} imported (${(buffer.byteLength / 1024).toFixed(1)} KB)`,
    });
  }
}

export class AssetEngine {
  private readonly procedural = new ProceduralAssetProvider();
  private readonly sketchfab = new SketchfabProvider();
  private readonly blender = new BlenderUploadProvider();

  getProvider(provider: AssetSourceType): AssetProvider {
    if (provider === 'sketchfab') return this.sketchfab;
    if (provider === 'blender_upload') return this.blender;
    return this.procedural;
  }

  async searchAll(query: string, limit = 8, timeoutMs = 8000): Promise<{
    results: AssetSearchResult[];
    sketchfabLiveStatus: string;
  }> {
    const [procResults, blenderResults] = await Promise.all([
      this.procedural.searchAssets(query, limit),
      this.blender.searchAssets(query),
    ]);

    let sfResults: AssetSearchResult[] = [];
    let sketchfabLiveStatus = 'Sketchfab catalog queried live';
    try {
      sfResults = await this.sketchfab.searchAssets(query, limit, timeoutMs);
    } catch (err) {
      sketchfabLiveStatus = `Sketchfab search unavailable (${(err as Error).message}); showing procedural & local assets`;
    }

    return {
      results: [...blenderResults, ...sfResults, ...procResults],
      sketchfabLiveStatus,
    };
  }

  private scoreSketchfabCandidate(item: AssetSearchResult): number {
    let score = 0;
    const size = item.fileSizeBytes ?? 0;
    if (size > 0 && size <= PREFERRED_SKETCHFAB_GLB_BYTES) score += 40;
    else if (size > 0 && size <= MAX_SKETCHFAB_GLB_BYTES) score += 15;
    else if (size > MAX_SKETCHFAB_GLB_BYTES) score -= 100;

    const verts = item.vertexCount ?? 0;
    if (verts > 0 && verts <= 85_000) score += 20;
    else if (verts > 250_000) score -= 25;

    if (this.sketchfab.checkLicense(item).permitted) score += 30;
    return score;
  }

  async resolveAndDownloadAssets(
    requirements: Array<{
      query: string;
      category: SceneObjectSpec['category'];
      count: number;
      priority: 'high' | 'medium' | 'low';
    }>,
    onProgress?: (detail: string) => void,
    options?: {
      skipBinaryDownload?: boolean;
      searchTimeoutMs?: number;
    }
  ): Promise<AssetSearchResult[]> {
    const resolved: AssetSearchResult[] = [];
    const seenIds = new Set<string>();
    const hasSketchfabToken = Boolean(process.env.SKETCHFAB_API_TOKEN);
    const skipBinaryDownload = Boolean(options?.skipBinaryDownload);
    const searchTimeoutMs = options?.searchTimeoutMs ?? 8000;
    const topReqs = (Array.isArray(requirements) ? requirements : []).slice(0, 5);

    onProgress?.(`Searching ${topReqs.length} 3D/2D asset categories in parallel`);
    const searchResults = await Promise.all(
      topReqs.map(async (reqItem) => {
        try {
          return { reqItem, searchRes: await this.searchAll(reqItem.query, 6, searchTimeoutMs) };
        } catch {
          return {
            reqItem,
            searchRes: { results: [] as AssetSearchResult[], sketchfabLiveStatus: 'Search unavailable' },
          };
        }
      })
    );

    let downloadsAttempted = 0;

    for (const { reqItem, searchRes } of searchResults) {
      const blenderHit = searchRes.results.find(
        (r) => r.provider === 'blender_upload' && Boolean(r.importedLocalUrl) && !seenIds.has(r.id)
      );
      if (blenderHit) {
        seenIds.add(blenderHit.id);
        resolved.push({ ...blenderHit, targetCategory: reqItem.category });
      }

      const sfCandidates = searchRes.results
        .filter((r) => r.provider === 'sketchfab' && !seenIds.has(r.id) && this.sketchfab.checkLicense(r).permitted)
        .sort((a, b) => this.scoreSketchfabCandidate(b) - this.scoreSketchfabCandidate(a));

      let downloadedForReq: AssetSearchResult | null = null;
      if (!skipBinaryDownload && hasSketchfabToken && sfCandidates.length > 0 && downloadsAttempted < 2) {
        downloadsAttempted++;
        for (const candidate of sfCandidates.slice(0, 2)) {
          if (candidate.fileSizeBytes && candidate.fileSizeBytes > MAX_SKETCHFAB_GLB_BYTES) {
            continue;
          }
          try {
            onProgress?.(`Downloading Sketchfab GLB: ${candidate.name}`);
            const imported = await Promise.race([
              this.sketchfab.importAsset(candidate),
              new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error('Download timed out')), 12_000)
              ),
            ]);
            downloadedForReq = { ...imported, targetCategory: reqItem.category };
            seenIds.add(imported.id);
            resolved.push(downloadedForReq);
            break;
          } catch {
            // Try next candidate
          }
        }
      }

      if (!downloadedForReq && sfCandidates.length > 0 && !seenIds.has(sfCandidates[0].id)) {
        const metaOnly = sfCandidates[0];
        seenIds.add(metaOnly.id);
        resolved.push({
          ...metaOnly,
          targetCategory: reqItem.category,
          statusNote: hasSketchfabToken
            ? 'Sketchfab GLB deferred or unavailable; procedural fallback active'
            : metaOnly.statusNote,
        });
      }

      const procFallback = searchRes.results.find(
        (r) => r.provider === 'procedural' && !seenIds.has(r.id)
      );
      if (procFallback) {
        seenIds.add(procFallback.id);
        resolved.push({ ...procFallback, targetCategory: reqItem.category });
      }
    }

    return resolved;
  }

  async hydrateProjectAssets(assetsUsed: AssetSearchResult[]): Promise<{
    assets: AssetSearchResult[];
    hydratedCount: number;
  }> {
    if (!process.env.SKETCHFAB_API_TOKEN || !Array.isArray(assetsUsed) || assetsUsed.length === 0) {
      return { assets: assetsUsed || [], hydratedCount: 0 };
    }

    let hydratedCount = 0;
    const nextAssets: AssetSearchResult[] = [];

    for (const asset of assetsUsed) {
      if (asset.provider !== 'sketchfab') {
        nextAssets.push(asset);
        continue;
      }

      const expectedFile = `sketchfab-${asset.id}.glb`;
      const hasDiskFile = Boolean(getUploadedAssetPath(expectedFile));
      if (asset.importedLocalUrl && hasDiskFile) {
        nextAssets.push(asset);
        continue;
      }

      const lic = this.sketchfab.checkLicense(asset);
      if (!lic.permitted) {
        nextAssets.push({ ...asset, statusNote: `Skipped download: ${lic.reason}` });
        continue;
      }

      try {
        const imported = await this.sketchfab.importAsset(asset);
        hydratedCount++;
        nextAssets.push({
          ...asset,
          ...imported,
          targetCategory: asset.targetCategory,
        });
      } catch (err) {
        nextAssets.push({
          ...asset,
          statusNote: `GLB download failed (${(err as Error).message}); procedural fallback active`,
        });
      }
    }

    return { assets: nextAssets, hydratedCount };
  }
}

export const assetEngine = new AssetEngine();
