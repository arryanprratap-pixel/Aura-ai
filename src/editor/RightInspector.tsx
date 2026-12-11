import React, { useState } from 'react';
import {
  Copy,
  History,
  Layers,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  Settings2,
  Sliders,
  Trash2,
} from 'lucide-react';
import type {
  AIModelTier,
  AIProviderId,
  GameSettings,
  GameWorldData,
  ProjectRecord,
  SceneObjectSpec,
  TimeOfDayPreset,
  WeatherMode,
} from '../types/game';

interface RightInspectorProps {
  project: ProjectRecord;
  selectedObjectId: string | null;
  aiChatHistory: Array<{ role: 'user' | 'assistant'; text: string }>;
  isModifying: boolean;
  aiProvider: AIProviderId;
  modelTier?: AIModelTier;
  onSendModification: (prompt: string) => Promise<void>;
  onSelectObject: (id: string | null) => void;
  onAddQuickObject: (kind: string) => void;
  onUpdateObject: (updated: SceneObjectSpec) => void;
  onDuplicateObject: (id: string) => void;
  onDeleteObject: (id: string) => void;
  onUpdateAtmosphere: (patch: Partial<GameWorldData['atmosphere']>) => void;
  onUpdateTerrain: (patch: Partial<GameWorldData['terrain']>) => void;
  onUpdateSettings: (patch: Partial<GameSettings>) => void;
  onUpdateTraffic: (count: number) => void;
  onRestoreVersion: (versionId: string) => Promise<void>;
  onOpenApiIntegrations?: () => void;
}

type InspectorTab = 'ai' | 'hierarchy' | 'inspector' | 'settings';

export const RightInspector: React.FC<RightInspectorProps> = ({
  project,
  selectedObjectId,
  aiChatHistory,
  isModifying,
  aiProvider,
  modelTier = 'balanced',
  onSendModification,
  onSelectObject,
  onAddQuickObject,
  onUpdateObject,
  onDuplicateObject,
  onDeleteObject,
  onUpdateAtmosphere,
  onUpdateTerrain,
  onUpdateSettings,
  onUpdateTraffic,
  onRestoreVersion,
  onOpenApiIntegrations,
}) => {
  const [tab, setTab] = useState<InspectorTab>('ai');
  const [modPrompt, setModPrompt] = useState('');
  const [quickAddCategory, setQuickAddCategory] = useState<string>(
    project.dimension === '2d' ? 'solid_platform' : 'vehicle'
  );

  const selectedObj = project.world.objects.find((o) => o.id === selectedObjectId) || null;

  const quickEdits =
    project.dimension === '2d'
      ? [
          'Add 3 moving neon platforms',
          'Add 5 bonus energy shards',
          'Lower gravity for higher jumps',
          'Make sky deep crimson synthwave',
        ]
      : [
          'Make the weather rainy',
          'Change the game to night',
          'Add mountains behind the city',
          'Add a realistic sports car',
          'Add traffic and skyscrapers',
        ];

  const handleSubmitMod = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = modPrompt.trim();
    if (!trimmed || isModifying) return;
    setModPrompt('');
    await onSendModification(trimmed);
  };

  return (
    <div className="flex flex-col h-full bg-[#080d18] border-l border-slate-800/90">
      {/* Panel Tabs */}
      <div className="grid grid-cols-4 border-b border-slate-800/90 bg-[#0a101d] p-1 gap-1">
        {(
          [
            { id: 'ai', label: 'Aura Edit', icon: MessageSquare },
            { id: 'hierarchy', label: 'Scene', icon: Layers },
            { id: 'inspector', label: 'Props', icon: Sliders },
            { id: 'settings', label: 'World', icon: Settings2 },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`py-1.5 px-1 rounded text-[11px] font-medium flex items-center justify-center gap-1 transition-colors ${
                tab === item.id
                  ? 'bg-violet-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3">
        {tab === 'ai' && (
          <div className="flex flex-col h-full justify-between gap-3">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-slate-200">
                  Aura Scene Editor
                </h4>
                <span className="text-[10px] font-mono text-sky-400">
                  {aiProvider === 'anthropic' ? 'Claude' : aiProvider === 'llama' ? 'Llama Labs' : aiProvider.toUpperCase()} ·{' '}
                  {modelTier === 'fast' ? '1' : modelTier === 'reasoning' ? '3' : '2'} cr
                </span>
              </div>
              <div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Modify weather, lighting, terrain, traffic, or objects without rebuilding your project.
                </p>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {quickEdits.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={isModifying}
                    onClick={() => void onSendModification(q)}
                    className="text-left px-2.5 py-1 rounded-md bg-[#0f172a] hover:bg-slate-800 disabled:opacity-50 border border-slate-800 text-[11px] text-sky-300 transition-colors"
                  >
                    {q}
                  </button>
                ))}
              </div>

              {isModifying && (
                <div className="flex items-center gap-2 rounded-lg bg-violet-950/40 border border-violet-700/40 px-3 py-2 text-xs text-violet-200">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-400 shrink-0" />
                  <span>Aura is applying scene update...</span>
                </div>
              )}

              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {aiChatHistory.map((msg, idx) => (
                  <div
                    key={idx}
                    className={`rounded-lg px-3 py-2 text-xs leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-violet-950/50 border border-violet-800/50 text-violet-100'
                        : 'bg-[#0b1120] border border-slate-800 text-slate-200'
                    }`}
                  >
                    {msg.text}
                  </div>
                ))}
              </div>

              {/* Version History */}
              {project.versions.length > 0 && (
                <div className="pt-2 border-t border-slate-800/80">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300 mb-1.5">
                    <History className="w-3.5 h-3.5 text-sky-400" />
                    <span>Project Versions ({project.versions.length})</span>
                  </div>
                  <div className="space-y-1 max-h-32 overflow-y-auto">
                    {project.versions.map((ver) => (
                      <div
                        key={ver.id}
                        className="flex items-center justify-between gap-2 text-[11px] bg-[#0b1120] border border-slate-800/80 rounded px-2 py-1"
                      >
                        <span className="truncate text-slate-300">{ver.label}</span>
                        <button
                          type="button"
                          onClick={() => void onRestoreVersion(ver.id)}
                          className="text-sky-400 hover:underline shrink-0"
                        >
                          Restore
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <form onSubmit={handleSubmitMod} className="flex items-center gap-1.5 pt-2 border-t border-slate-800">
              <input
                type="text"
                value={modPrompt}
                onChange={(e) => setModPrompt(e.target.value)}
                placeholder="e.g. Change weather to night rain..."
                className="flex-1 px-2.5 py-2 rounded-lg bg-[#0b1120] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
              />
              <button
                type="submit"
                disabled={isModifying || !modPrompt.trim()}
                className="p-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white"
              >
                {isModifying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              </button>
            </form>
          </div>
        )}

        {tab === 'hierarchy' && (
          <div className="space-y-2">
            {/* Instant Add Object Bar */}
            <div className="rounded-lg bg-[#0b1120] border border-slate-800 p-2 space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-300">Add Entity to Scene</div>
              <div className="flex items-center gap-1.5">
                <select
                  value={quickAddCategory}
                  onChange={(e) => setQuickAddCategory(e.target.value)}
                  className="flex-1 min-w-0 px-2 py-1.5 rounded bg-[#060911] border border-slate-800 text-xs text-slate-100"
                >
                  {project.dimension === '2d' ? (
                    <>
                      <option value="solid_platform">Solid Platform</option>
                      <option value="moving_platform">Moving Platform</option>
                      <option value="hazard_platform">Laser Hazard</option>
                      <option value="shard_2d">Energy Shard</option>
                    </>
                  ) : (
                    <>
                      <option value="vehicle">Sports Car</option>
                      <option value="auto_rickshaw">Auto-Rickshaw</option>
                      <option value="skyscraper">Skyscraper Tower</option>
                      <option value="building">City Building</option>
                      <option value="village_house">Village House</option>
                      <option value="tree">Coconut Palm Tree</option>
                      <option value="streetlight">Highway Streetlight</option>
                      <option value="road_prop">Road Barrier</option>
                      <option value="collectible">Energy Crystal</option>
                    </>
                  )}
                </select>
                <button
                  type="button"
                  onClick={() => onAddQuickObject(quickAddCategory)}
                  className="px-2.5 py-1.5 rounded bg-violet-600 hover:bg-violet-500 text-white text-xs font-medium flex items-center gap-1 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
            </div>

            <div className="text-[11px] text-slate-400">
              {project.dimension === '2d'
                ? `${project.world.world2d?.platforms.length || 0} platforms · ${project.world.world2d?.collectibles.length || 0} shards`
                : `${project.world.objects.length} objects in active scene`}
            </div>
            {project.world.objects.map((obj) => (
              <div
                key={obj.id}
                onClick={() => {
                  onSelectObject(obj.id);
                  setTab('inspector');
                }}
                className={`cursor-pointer flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-xs border transition-colors ${
                  selectedObjectId === obj.id
                    ? 'bg-sky-600/20 border-sky-500/60 text-white'
                    : 'bg-[#0b1120] border-slate-800/80 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="truncate">
                  <div className="font-medium truncate">{obj.name}</div>
                  <div className="text-[10px] text-slate-500">{obj.category}</div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    title="Duplicate"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDuplicateObject(obj.id);
                    }}
                    className="p-1 text-slate-400 hover:text-white"
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title="Delete"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteObject(obj.id);
                    }}
                    className="p-1 text-slate-400 hover:text-rose-400"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'inspector' && (
          <div className="space-y-3">
            {!selectedObj ? (
              <div className="text-xs text-slate-400 py-6 text-center">
                Select an object from the Scene tab or switch camera to Editor Orbit and click any 3D mesh.
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-white">{selectedObj.name}</div>
                    <div className="text-[11px] text-slate-400">{selectedObj.category}</div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onDuplicateObject(selectedObj.id)}
                      className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                      title="Duplicate Object"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteObject(selectedObj.id)}
                      className="p-1.5 rounded bg-rose-950/60 hover:bg-rose-900 text-rose-300"
                      title="Delete Object"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Transform Controls */}
                {(['position', 'rotation', 'scale'] as const).map((prop) => (
                  <div key={prop} className="space-y-1">
                    <div className="text-[11px] font-medium text-slate-300 capitalize">{prop}</div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['x', 'y', 'z'] as const).map((axis) => (
                        <label key={axis} className="flex items-center gap-1 bg-[#0b1120] border border-slate-800 rounded px-2 py-1">
                          <span className="text-[10px] font-mono text-slate-500 uppercase">{axis}</span>
                          <input
                            type="number"
                            step={prop === 'position' ? 1 : 0.1}
                            value={selectedObj[prop][axis]}
                            onChange={(e) => {
                              const val = Number(e.target.value) || 0;
                              onUpdateObject({
                                ...selectedObj,
                                [prop]: { ...selectedObj[prop], [axis]: val },
                              });
                            }}
                            className="w-full bg-transparent text-xs font-mono text-slate-100 focus:outline-none tabular-nums"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                ))}

                {/* Material Editor */}
                <div className="space-y-2 pt-2 border-t border-slate-800">
                  <div className="text-[11px] font-medium text-slate-300">PBR Material</div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">Albedo Color</span>
                    <input
                      type="color"
                      value={selectedObj.material.color}
                      onChange={(e) =>
                        onUpdateObject({
                          ...selectedObj,
                          material: { ...selectedObj.material, color: e.target.value },
                        })
                      }
                      className="h-6 w-10 rounded bg-transparent border border-slate-700"
                    />
                  </div>
                  <label className="block text-xs">
                    <div className="flex justify-between text-slate-400 mb-1">
                      <span>Roughness</span>
                      <span className="font-mono tabular-nums">{selectedObj.material.roughness.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={selectedObj.material.roughness}
                      onChange={(e) =>
                        onUpdateObject({
                          ...selectedObj,
                          material: { ...selectedObj.material, roughness: Number(e.target.value) },
                        })
                      }
                      className="w-full accent-violet-500"
                    />
                  </label>
                  <label className="block text-xs">
                    <div className="flex justify-between text-slate-400 mb-1">
                      <span>Metalness</span>
                      <span className="font-mono tabular-nums">{selectedObj.material.metalness.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={selectedObj.material.metalness}
                      onChange={(e) =>
                        onUpdateObject({
                          ...selectedObj,
                          material: { ...selectedObj.material, metalness: Number(e.target.value) },
                        })
                      }
                      className="w-full accent-sky-500"
                    />
                  </label>
                </div>

                {/* Asset Attribution */}
                {selectedObj.assetRef && (
                  <div className="pt-2 border-t border-slate-800 text-[11px] text-slate-400 space-y-0.5">
                    <div className="font-medium text-slate-300">Asset Attribution</div>
                    <div>Source: {selectedObj.assetRef.provider}</div>
                    <div>License: {selectedObj.assetRef.license || 'CC0-1.0'}</div>
                    <div>Status: {selectedObj.assetRef.loadedStatus}</div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {tab === 'settings' && (
          <div className="space-y-3 text-xs">
            <div>
              <label className="block text-slate-400 mb-1">Time of Day</label>
              <select
                value={project.world.atmosphere.timeOfDay}
                onChange={(e) =>
                  onUpdateAtmosphere({ timeOfDay: e.target.value as TimeOfDayPreset })
                }
                className="w-full px-2.5 py-1.5 rounded bg-[#0b1120] border border-slate-800 text-slate-100"
              >
                <option value="dawn">Dawn</option>
                <option value="noon">Noon</option>
                <option value="golden_hour">Golden Hour</option>
                <option value="dusk">Dusk</option>
                <option value="night">Night</option>
              </select>
            </div>

            <label className="flex items-center justify-between">
              <span className="text-slate-300">Day-Night Cycle</span>
              <input
                type="checkbox"
                checked={project.world.atmosphere.dayNightCycleEnabled}
                onChange={(e) =>
                  onUpdateAtmosphere({ dayNightCycleEnabled: e.target.checked })
                }
                className="accent-violet-500"
              />
            </label>

            <div>
              <label className="block text-slate-400 mb-1">Weather</label>
              <select
                value={project.world.atmosphere.weather}
                onChange={(e) =>
                  onUpdateAtmosphere({
                    weather: e.target.value as WeatherMode,
                    rainIntensity:
                      e.target.value === 'rain' || e.target.value === 'monsoon' ? 0.78 : 0,
                  })
                }
                className="w-full px-2.5 py-1.5 rounded bg-[#0b1120] border border-slate-800 text-slate-100"
              >
                <option value="clear">Clear Sky</option>
                <option value="rain">Rain</option>
                <option value="monsoon">Heavy Monsoon</option>
                <option value="fog">Coastal Fog</option>
              </select>
            </div>

            <label className="flex items-center justify-between">
              <span className="text-slate-300">Mountains & Elevation</span>
              <input
                type="checkbox"
                checked={project.world.terrain.hasMountains}
                onChange={(e) =>
                  onUpdateTerrain({
                    hasMountains: e.target.checked,
                    maxElevation: e.target.checked ? Math.max(38, project.world.terrain.maxElevation) : 0,
                  })
                }
                className="accent-sky-500"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-slate-400 mb-1">
                <span>Traffic Density</span>
                <span className="font-mono tabular-nums">{project.world.trafficCount}</span>
              </div>
              <input
                type="range"
                min={0}
                max={18}
                step={1}
                value={project.world.trafficCount}
                onChange={(e) => onUpdateTraffic(Number(e.target.value))}
                className="w-full accent-violet-500"
              />
            </label>

            <label className="flex items-center justify-between">
              <span className="text-slate-300">Dynamic Shadows</span>
              <input
                type="checkbox"
                checked={project.settings.shadowsEnabled}
                onChange={(e) => onUpdateSettings({ shadowsEnabled: e.target.checked })}
                className="accent-sky-500"
              />
            </label>

            {onOpenApiIntegrations && (
              <div className="pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={onOpenApiIntegrations}
                  className="w-full py-2 px-3 rounded-lg bg-sky-950/60 hover:bg-sky-900/60 border border-sky-700/50 text-sky-200 text-xs font-medium"
                >
                  Open External API Integrations &amp; Live Weather Sync
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
