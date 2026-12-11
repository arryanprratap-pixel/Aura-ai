import React, { useState } from 'react';
import {
  Box,
  Download,
  FolderOpen,
  LayoutTemplate,
  PlusCircle,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AssetBrowser } from '../assets/AssetBrowser';
import type { BackendCapabilities } from '../services/apiClient';
import type {
  AIModelTier,
  AIProviderId,
  AssetSearchResult,
  CreditWallet,
  ProjectRecord,
  SceneObjectSpec,
} from '../types/game';

interface LeftPanelProps {
  prompt: string;
  onPromptChange: (val: string) => void;
  dimensionHint: 'auto' | '3d' | '2d';
  onDimensionHintChange: (dim: 'auto' | '3d' | '2d') => void;
  modelTier: AIModelTier;
  onModelTierChange: (tier: AIModelTier) => void;
  aiProvider: AIProviderId;
  onAiProviderChange: (provider: AIProviderId) => void;
  aiProviders?: BackendCapabilities['aiProviders'];
  isGenerating: boolean;
  onGenerate: () => void;
  projects: ProjectRecord[];
  templates: ProjectRecord[];
  activeProjectId: string;
  onSelectProject: (proj: ProjectRecord) => void;
  onDeleteProject: (id: string) => void;
  onInsertAssetToScene: (asset: AssetSearchResult, category?: SceneObjectSpec['category']) => void;
  onWalletUpdate?: (wallet: CreditWallet) => void;
  onInsufficientCredits?: (msg: string) => void;
  onExportZip: () => void;
  onNewBlankProject: (dim: '3d' | '2d') => void;
}

type LeftTab = 'prompt' | 'history' | 'templates' | 'assets';

export const LeftPanel: React.FC<LeftPanelProps> = ({
  prompt,
  onPromptChange,
  dimensionHint,
  onDimensionHintChange,
  modelTier,
  onModelTierChange,
  aiProvider,
  onAiProviderChange,
  aiProviders,
  isGenerating,
  onGenerate,
  projects,
  templates,
  activeProjectId,
  onSelectProject,
  onDeleteProject,
  onInsertAssetToScene,
  onWalletUpdate,
  onInsufficientCredits,
  onExportZip,
  onNewBlankProject,
}) => {
  const [tab, setTab] = useState<LeftTab>('prompt');
  const generationCost = modelTier === 'fast' ? 3 : modelTier === 'reasoning' ? 8 : 5;

  const providerOptions: Array<{ id: AIProviderId; shortLabel: string }> = [
    { id: 'gemini', shortLabel: 'Gemini' },
    { id: 'llama', shortLabel: 'Llama' },
    { id: 'anthropic', shortLabel: 'Claude' },
    { id: 'openai', shortLabel: 'GPT' },
    { id: 'kimi', shortLabel: 'Kimi' },
  ];

  return (
    <div className="flex flex-col h-full bg-[#080d18] border-r border-slate-800/90">
      {/* Left Navigation Tabs */}
      <div className="grid grid-cols-4 gap-1 p-1 border-b border-slate-800/90 bg-[#0a101d]">
        {(
          [
            { id: 'prompt', label: 'Aura', icon: Sparkles },
            { id: 'history', label: 'Saved', icon: FolderOpen },
            { id: 'templates', label: 'Starter', icon: LayoutTemplate },
            { id: 'assets', label: 'Assets', icon: Box },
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
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-3">
        {tab === 'prompt' && (
          <>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200">New Aura Game Prompt</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onNewBlankProject('3d')}
                  title="New 3D Project"
                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 flex items-center gap-1"
                >
                  <PlusCircle className="w-3 h-3 text-sky-400" />
                  <span>3D</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNewBlankProject('2d')}
                  title="New 2D Project"
                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 flex items-center gap-1"
                >
                  <PlusCircle className="w-3 h-3 text-violet-400" />
                  <span>2D</span>
                </button>
              </div>
            </div>

            <textarea
              rows={6}
              value={prompt}
              onChange={(e) => onPromptChange(e.target.value)}
              placeholder="Describe any 3D or 2D game..."
              className="w-full rounded-lg bg-[#0b1120] border border-slate-800 p-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-500 resize-none leading-relaxed"
            />

            <div className="grid grid-cols-3 gap-1 bg-[#0b1120] p-1 rounded-lg border border-slate-800">
              {(['auto', '3d', '2d'] as const).map((dim) => (
                <button
                  key={dim}
                  type="button"
                  onClick={() => onDimensionHintChange(dim)}
                  className={`py-1 rounded text-[11px] font-medium ${
                    dimensionHint === dim
                      ? 'bg-violet-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {dim === 'auto' ? 'Auto' : dim === '3d' ? '3D Three.js' : '2D Phaser'}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-1 bg-[#0b1120] p-1 rounded-lg border border-slate-800">
              {(
                [
                  { id: 'balanced', label: 'Balanced' },
                  { id: 'reasoning', label: 'Reasoning' },
                  { id: 'fast', label: 'Fast' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onModelTierChange(t.id)}
                  className={`py-1 rounded text-[11px] font-medium ${
                    modelTier === t.id
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-5 gap-1 bg-[#0b1120] p-1 rounded-lg border border-slate-800">
              {providerOptions.map((prov) => {
                const status = aiProviders?.find((p) => p.id === prov.id);
                const ready = status ? status.configured : prov.id === 'gemini';
                return (
                  <button
                    key={prov.id}
                    type="button"
                    title={ready ? `${prov.shortLabel} active` : `${prov.shortLabel} requires server API key`}
                    onClick={() => onAiProviderChange(prov.id)}
                    className={`py-1 px-1 rounded text-[11px] font-medium flex items-center justify-center gap-1 ${
                      aiProvider === prov.id
                        ? 'bg-violet-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        ready ? 'bg-emerald-400' : 'bg-amber-400/70'
                      }`}
                    />
                    <span>{prov.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={isGenerating || prompt.trim().length < 5}
              onClick={onGenerate}
              className="w-full py-2.5 px-3 rounded-lg bg-gradient-to-r from-violet-600 to-sky-600 hover:from-violet-500 hover:to-sky-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{isGenerating ? 'Forging Game...' : `Generate Complete Game (${generationCost} cr)`}</span>
            </button>

            <div className="pt-2 border-t border-slate-800/80 space-y-2">
              <div className="text-[11px] font-semibold text-slate-300">Example Prompts</div>
              {[
                'Create a realistic open-world Indian city driving game. Include a detailed city, roads, flyovers, traffic, cars, trees, buildings, a day-night cycle, rain, realistic lighting, vehicle physics, a third-person camera, mobile touch controls and PC keyboard controls.',
                'Create a 3D alpine rally racing game through misty pine mountains with golden hour sunlight.',
                'Create a 2D cyberpunk rooftop runner platformer with double jump and energy collectibles.',
              ].map((sample, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => onPromptChange(sample)}
                  className="w-full text-left p-2 rounded-lg bg-[#0b1120] hover:bg-slate-800/80 border border-slate-800 text-[11px] text-slate-300 line-clamp-2 leading-snug"
                >
                  {sample}
                </button>
              ))}
            </div>

            <div className="mt-auto pt-3 border-t border-slate-800/80">
              <button
                type="button"
                onClick={onExportZip}
                className="w-full py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium flex items-center justify-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5 text-sky-400" />
                <span>Export Project ZIP</span>
              </button>
            </div>
          </>
        )}

        {tab === 'history' && (
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-200">
              Saved Projects ({projects.length})
            </div>
            {projects.length === 0 ? (
              <p className="text-xs text-slate-400">
                No saved projects yet. Generate a game or save your active workspace.
              </p>
            ) : (
              projects.map((p) => (
                <div
                  key={p.id}
                  onClick={() => onSelectProject(p)}
                  className={`cursor-pointer rounded-lg p-2.5 border transition-colors ${
                    activeProjectId === p.id
                      ? 'bg-sky-950/40 border-sky-500/60'
                      : 'bg-[#0b1120] border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">{p.title}</div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        {p.dimension.toUpperCase()} · {new Date(p.updatedAt).toLocaleDateString()}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteProject(p.id);
                      }}
                      className="p-1 text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'templates' && (
          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-200">Starter Templates</div>
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => onSelectProject(tpl)}
                className="w-full text-left rounded-lg bg-[#0b1120] hover:bg-slate-800/80 border border-slate-800 p-2.5 space-y-1 transition-colors"
              >
                <div className="text-xs font-semibold text-white">{tpl.title}</div>
                <div className="text-[10px] text-sky-400">
                  {tpl.dimension.toUpperCase()} · {tpl.plan.engine}
                </div>
                <p className="text-[11px] text-slate-400 line-clamp-2">{tpl.description}</p>
              </button>
            ))}
          </div>
        )}

        {tab === 'assets' && (
          <AssetBrowser
            onInsertAssetToScene={onInsertAssetToScene}
            onWalletUpdate={onWalletUpdate}
            onInsufficientCredits={onInsufficientCredits}
            compact
          />
        )}
      </div>
    </div>
  );
};
