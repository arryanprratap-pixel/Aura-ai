import React, { useEffect, useState } from 'react';
import { Box, CheckCircle2, ExternalLink, Loader2, Plus, Search, Upload } from 'lucide-react';
import { ApiRequestError, importAssetToWorkspace, searchAssetsCatalog } from '../services/apiClient';
import type { AssetSearchResult, CreditWallet, SceneObjectSpec } from '../types/game';

interface AssetBrowserProps {
  onInsertAssetToScene: (asset: AssetSearchResult, category?: SceneObjectSpec['category']) => void;
  onWalletUpdate?: (wallet: CreditWallet) => void;
  onInsufficientCredits?: (msg: string) => void;
  compact?: boolean;
}

export const AssetBrowser: React.FC<AssetBrowserProps> = ({
  onInsertAssetToScene,
  onWalletUpdate,
  onInsufficientCredits,
  compact = false,
}) => {
  const [query, setQuery] = useState('sports car');
  const [results, setResults] = useState<AssetSearchResult[]>([]);
  const [statusText, setStatusText] = useState('');
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [importingKey, setImportingKey] = useState<string | null>(null);
  const [justAddedKey, setJustAddedKey] = useState<string | null>(null);
  const [failedFallbackAsset, setFailedFallbackAsset] = useState<AssetSearchResult | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const runSearch = async (q: string) => {
    setLoading(true);
    setFeedback(null);
    setFailedFallbackAsset(null);
    try {
      const data = await searchAssetsCatalog(q);
      setResults(data.results);
      setStatusText(data.sketchfabLiveStatus);
    } catch (err) {
      setStatusText((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runSearch('sports car');
  }, []);

  const handleFileUpload = async (file: File) => {
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.glb') && !lower.endsWith('.gltf')) {
      setFeedback('Only .glb and .gltf Blender exports are supported.');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setFeedback('File exceeds 25MB upload limit.');
      return;
    }

    setUploading(true);
    setFeedback(null);
    setFailedFallbackAsset(null);
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const dataBase64 = btoa(binary);
      const { asset } = await importAssetToWorkspace({
        provider: 'blender_upload',
        assetId: `blender_${Date.now()}`,
        name: file.name.replace(/\.(glb|gltf)$/i, ''),
        fileName: file.name,
        author: 'Local Blender Export',
        license: 'User-Owned GLB',
        dataBase64,
      });
      setResults((prev) => [asset, ...prev]);
      onInsertAssetToScene(asset, 'imported_glb');
      setFeedback(`Imported "${asset.name}" and added it to the active scene.`);
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const handleImportAndPlace = async (asset: AssetSearchResult) => {
    const cardKey = `${asset.provider}-${asset.id}`;
    if (importingKey === cardKey) return;
    setFeedback(null);
    setFailedFallbackAsset(null);

    if (asset.provider === 'procedural' || asset.importedLocalUrl) {
      onInsertAssetToScene(asset);
      setJustAddedKey(cardKey);
      setFeedback(`Added "${asset.name}" to the active scene.`);
      window.setTimeout(() => setJustAddedKey((cur) => (cur === cardKey ? null : cur)), 1800);
      return;
    }

    setImportingKey(cardKey);
    try {
      const res = await importAssetToWorkspace({
        provider: asset.provider === 'sketchfab' ? 'sketchfab' : 'procedural',
        assetId: asset.id,
        name: asset.name,
        license: asset.license,
        author: asset.author,
      });
      if (res.wallet && onWalletUpdate) {
        onWalletUpdate(res.wallet);
      }
      setResults((prev) =>
        prev.map((item) =>
          item.id === asset.id && item.provider === asset.provider
            ? { ...item, ...res.asset, category: item.category }
            : item
        )
      );
      onInsertAssetToScene({ ...res.asset, category: asset.category });
      setJustAddedKey(cardKey);
      setFeedback(`Downloaded "${res.asset.name}" GLB and added it to the scene.`);
      window.setTimeout(() => setJustAddedKey((cur) => (cur === cardKey ? null : cur)), 1800);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 402 && onInsufficientCredits) {
        onInsufficientCredits(err.message);
      } else {
        setFailedFallbackAsset(asset);
      }
      setFeedback((err as Error).message);
    } finally {
      setImportingKey((cur) => (cur === cardKey ? null : cur));
    }
  };

  return (
    <div className="flex flex-col h-full gap-3">
      {/* Search Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runSearch(query);
        }}
        className="flex items-center gap-2"
      >
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Sketchfab & procedural 3D assets..."
            className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#0b1120] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap"
        >
          {loading ? 'Searching...' : 'Search'}
        </button>
      </form>

      {/* Blender GLB/GLTF Drag-and-Drop Zone */}
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const f = e.dataTransfer.files[0];
          if (f) void handleFileUpload(f);
        }}
        className={`cursor-pointer rounded-lg border border-dashed px-3 py-2.5 text-center transition-colors flex items-center justify-center gap-2 text-xs ${
          dragOver
            ? 'border-violet-400 bg-violet-950/30 text-white'
            : 'border-slate-700 bg-[#0b1120]/70 text-slate-300 hover:border-slate-500'
        }`}
      >
        <Upload className="w-4 h-4 text-violet-400 shrink-0" />
        <span>
          {uploading
            ? 'Validating & importing Blender GLB...'
            : 'Drop Blender .GLB / .GLTF here or click to import'}
        </span>
        <input
          type="file"
          accept=".glb,.gltf"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleFileUpload(f);
          }}
        />
      </label>

      {statusText && (
        <div className="text-[11px] text-slate-400 leading-snug">{statusText}</div>
      )}

      {feedback && (
        <div className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <span>{feedback}</span>
          {failedFallbackAsset && (
            <button
              type="button"
              onClick={() => {
                onInsertAssetToScene({
                  ...failedFallbackAsset,
                  provider: 'procedural',
                  license: 'CC0-1.0',
                  author: 'GameForge Procedural Studio',
                  importedLocalUrl: undefined,
                  modelUrl: undefined,
                });
                setFeedback(`Placed procedural "${failedFallbackAsset.name}" into scene.`);
                setFailedFallbackAsset(null);
              }}
              className="px-2.5 py-1 rounded bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-medium shrink-0"
            >
              Add Procedural Fallback
            </button>
          )}
        </div>
      )}

      {/* Results Grid */}
      <div
        className={`flex-1 overflow-y-auto grid gap-2.5 pr-1 ${
          compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
        }`}
      >
        {results.map((asset) => {
          const cardKey = `${asset.provider}-${asset.id}`;
          const isImporting = importingKey === cardKey;
          const wasAdded = justAddedKey === cardKey;
          const isReadyToAdd = asset.provider === 'procedural' || Boolean(asset.importedLocalUrl);

          return (
            <div
              key={cardKey}
              className="rounded-lg bg-[#0b1120] border border-slate-800/90 overflow-hidden flex flex-col"
            >
              <div className="h-28 bg-[#070b14] relative flex items-center justify-center overflow-hidden">
                {asset.thumbnailUrl ? (
                  <img
                    src={asset.thumbnailUrl}
                    alt={asset.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-1 text-slate-500">
                    <Box className="w-7 h-7 text-sky-400/70" />
                    <span className="text-[10px] font-mono">{asset.provider}</span>
                  </div>
                )}
              </div>

              <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-slate-100 truncate">{asset.name}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                    <span>{asset.author}</span>
                    <span className="mx-1.5 text-slate-600">·</span>
                    <span>{asset.license}</span>
                  </div>
                  {asset.vertexCount && (
                    <div className="text-[10px] font-mono text-slate-500 mt-0.5 tabular-nums">
                      {asset.vertexCount.toLocaleString()} vertices
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isImporting}
                    onClick={() => void handleImportAndPlace(asset)}
                    className={`flex-1 py-1.5 px-2 rounded text-white text-[11px] font-medium flex items-center justify-center gap-1 transition-colors ${
                      wasAdded
                        ? 'bg-emerald-600'
                        : isImporting
                        ? 'bg-sky-700 opacity-80 cursor-wait'
                        : 'bg-violet-600 hover:bg-violet-500'
                    }`}
                  >
                    {isImporting ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : isReadyToAdd || wasAdded ? (
                      <Plus className="w-3 h-3" />
                    ) : (
                      <CheckCircle2 className="w-3 h-3" />
                    )}
                    <span>
                      {isImporting
                        ? 'Importing GLB...'
                        : wasAdded
                        ? 'Added to Scene'
                        : isReadyToAdd
                        ? 'Add to Scene'
                        : 'Import & Add'}
                    </span>
                  </button>
                  {asset.viewerUrl && (
                    <a
                      href={asset.viewerUrl}
                      target="_blank"
                      rel="noreferrer"
                      title="Inspect on Sketchfab"
                      className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
