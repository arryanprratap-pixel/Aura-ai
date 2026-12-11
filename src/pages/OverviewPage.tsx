import React, { useState } from 'react';
import { ArrowRight, Box, Code2, Cpu, Download, Layers, Sparkles } from 'lucide-react';
import type { BackendCapabilities } from '../services/apiClient';
import type { AIProviderId, ProjectRecord } from '../types/game';

interface OverviewPageProps {
  templates: ProjectRecord[];
  onGenerateFromPrompt: (prompt: string, dimension: 'auto' | '3d' | '2d', provider: AIProviderId) => void;
  onLaunchTemplate: (template: ProjectRecord) => void;
  onOpenEditor: () => void;
  geminiConfigured: boolean;
  aiProvider: AIProviderId;
  onAiProviderChange: (provider: AIProviderId) => void;
  aiProviders?: BackendCapabilities['aiProviders'];
}

const TEMPLATE_COVERS: Record<string, string> = {
  tpl_indian_city_drive: '/src/assets/images/indian_city_drive_1796662211915.jpg',
  tpl_alpine_rally_3d: '/src/assets/images/alpine_rally_3d_1796662213318.jpg',
  tpl_cyber_runner_2d: '/src/assets/images/cyber_runner_2d_1796662212638.jpg',
};

export const OverviewPage: React.FC<OverviewPageProps> = ({
  templates,
  onGenerateFromPrompt,
  onLaunchTemplate,
  onOpenEditor,
  geminiConfigured,
  aiProvider,
  onAiProviderChange,
  aiProviders,
}) => {
  const [prompt, setPrompt] = useState(
    'Create a realistic open-world Indian city driving game. Include a detailed city, roads, flyovers, traffic, cars, trees, buildings, a day-night cycle, rain, realistic lighting, vehicle physics, a third-person camera, mobile touch controls and PC keyboard controls.'
  );
  const [dimension, setDimension] = useState<'auto' | '3d' | '2d'>('auto');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) return;
    onGenerateFromPrompt(prompt.trim(), dimension, aiProvider);
  };

  return (
    <div className="h-full overflow-y-auto bg-[#060911]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-14">
        {/* Hero Generator */}
        <section className="grid lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="text-xs font-medium text-sky-400">
                Three.js 3D · Phaser 3 2D · TypeScript · Aura AI × Llama Labs
              </div>
              <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-white leading-[1.1] text-balance">
                Describe any 3D or 2D world. Play and edit it live.
              </h1>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
                Built in collaboration with Llama Labs, Aura AI turns natural-language prompts into ultra-detailed Three.js 3D WebGL worlds, Phaser 3 Arcade Physics 2D games, automated Sketchfab &amp; Blender GLB assets, and runnable ZIP + Godot-ready projects.
              </p>
            </div>

            <form
              onSubmit={handleSubmit}
              className="rounded-xl bg-[#0b1120] border border-slate-800 p-4 space-y-3"
            >
              <textarea
                rows={3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Describe your game world, mechanics, weather, and controls..."
                className="w-full rounded-lg bg-[#060911] border border-slate-800 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-500 resize-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 bg-[#060911] p-1 rounded-lg border border-slate-800">
                    {(['auto', '3d', '2d'] as const).map((dim) => (
                      <button
                        key={dim}
                        type="button"
                        onClick={() => setDimension(dim)}
                        className={`px-3 py-1 rounded text-xs font-medium transition-colors ${
                          dimension === dim
                            ? 'bg-violet-600 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {dim === 'auto' ? 'Auto Engine' : dim.toUpperCase()}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-1 bg-[#060911] p-1 rounded-lg border border-slate-800">
                    {(
                      [
                        { id: 'gemini', label: 'Gemini' },
                        { id: 'llama', label: 'Llama Labs' },
                        { id: 'anthropic', label: 'Claude' },
                        { id: 'openai', label: 'GPT' },
                        { id: 'kimi', label: 'Kimi' },
                      ] as const
                    ).map((prov) => {
                      const ready =
                        aiProviders?.find((p) => p.id === prov.id)?.configured ??
                        prov.id === 'gemini';
                      return (
                        <button
                          key={prov.id}
                          type="button"
                          onClick={() => onAiProviderChange(prov.id)}
                          className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1 transition-colors ${
                            aiProvider === prov.id
                              ? 'bg-sky-600 text-white'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              ready ? 'bg-emerald-400' : 'bg-amber-400/70'
                            }`}
                          />
                          <span>{prov.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onOpenEditor}
                    className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium whitespace-nowrap"
                  >
                    Open Live Editor
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-lg bg-gradient-to-r from-violet-600 to-sky-600 hover:from-violet-500 hover:to-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Generate Game (5 cr)</span>
                  </button>
                </div>
              </div>
              {aiProvider === 'llama' &&
                !(aiProviders?.find((p) => p.id === 'llama')?.configured) && (
                  <p className="text-xs text-amber-300">
                    Llama Labs requires LLAMA_API_KEY (or GROQ_API_KEY) in Settings &gt; Secrets on the server. Switch to Gemini or add your Llama key to generate with Llama 4.
                  </p>
                )}
              {aiProvider === 'anthropic' &&
                !(aiProviders?.find((p) => p.id === 'anthropic')?.configured) && (
                  <p className="text-xs text-amber-300">
                    Claude (Anthropic) requires ANTHROPIC_API_KEY in AI Studio Secrets. Set it on the server or switch to Gemini to generate immediately.
                  </p>
                )}
              {!geminiConfigured && aiProvider === 'gemini' && (
                <p className="text-xs text-amber-300">
                  Server GEMINI_API_KEY is not configured yet. Set it in Settings &gt; Secrets to enable AI generation, or launch any playable starter template below immediately.
                </p>
              )}
            </form>
          </div>

          <div className="lg:col-span-5 rounded-xl overflow-hidden border border-slate-800 bg-[#0b1120] relative min-h-[260px]">
            <img
              src="/src/assets/images/indian_city_drive_1796662211915.jpg"
              alt="Indian Metropolis Open-World Driving Simulator Preview"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#060911] via-[#060911]/35 to-transparent flex flex-col justify-end p-5">
              <div className="text-xs text-sky-400 font-medium mb-1">
                Featured Acceptance World
              </div>
              <div className="text-lg font-display font-semibold text-white">
                Mumbai Horizon: Open-World Driving
              </div>
              <p className="text-xs text-slate-300 mt-1 mb-3">
                Sports coupe · Elevated flyover · Auto-rickshaw traffic · Monsoon rain · Day-night cycle
              </p>
              <button
                type="button"
                onClick={() => templates[0] && onLaunchTemplate(templates[0])}
                className="self-start px-4 py-2 rounded-lg bg-white text-slate-950 hover:bg-slate-200 text-xs font-semibold flex items-center gap-1.5"
              >
                <span>Play 3D World Now</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </section>

        {/* Playable Starter Templates */}
        <section className="space-y-5">
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-xl sm:text-2xl font-semibold text-white">
                Playable Starter Worlds
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-1">
                Launch a complete 3D or 2D project in the editor, inspect its TypeScript source, or remix it with AI.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {templates.map((tpl) => {
              const cover = TEMPLATE_COVERS[tpl.id];
              return (
                <div
                  key={tpl.id}
                  className="rounded-xl bg-[#0b1120] border border-slate-800/90 overflow-hidden flex flex-col"
                >
                  <div className="h-44 bg-[#070b14] relative overflow-hidden">
                    {cover ? (
                      <img
                        src={cover}
                        alt={tpl.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-slate-600">
                        <Box className="w-8 h-8" />
                      </div>
                    )}
                  </div>
                  <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                    <div>
                      <div className="text-[11px] text-slate-400 mb-1">
                        <span>{tpl.dimension.toUpperCase()}</span>
                        <span className="mx-1.5">·</span>
                        <span>{tpl.plan.engine}</span>
                      </div>
                      <h3 className="text-base font-semibold text-white">{tpl.title}</h3>
                      <p className="text-xs text-slate-400 mt-1.5 leading-relaxed line-clamp-3">
                        {tpl.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onLaunchTemplate(tpl)}
                      className="w-full py-2 px-3 rounded-lg bg-slate-800 hover:bg-violet-600 text-white text-xs font-medium transition-colors flex items-center justify-center gap-1.5"
                    >
                      <span>Open in Studio</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Core Architecture Highlights */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-800/80">
          {[
            {
              icon: Cpu,
              title: 'Aura × Llama Labs AI Pipeline',
              desc: 'Multi-stage prompt analysis, structured world planning, dense PBR scene synthesis, runnable TypeScript + HTML export, and auto-repair.',
            },
            {
              icon: Layers,
              title: 'Automated 3D Assets',
              desc: 'Live Sketchfab API search, license verification, Blender GLB/GLTF drag-and-drop, and PBR composites.',
            },
            {
              icon: Code2,
              title: 'Monaco Code Workspace',
              desc: 'Edit modular TypeScript scene & physics files directly with live diagnostics and AI patch repair.',
            },
            {
              icon: Download,
              title: 'Full Project Export',
              desc: 'Download complete ZIP archives with source code, package.json, attribution, and build reports.',
            },
          ].map((feat) => {
            const Icon = feat.icon;
            return (
              <div
                key={feat.title}
                className="rounded-xl bg-[#0b1120]/70 border border-slate-800/80 p-4 space-y-2"
              >
                <Icon className="w-5 h-5 text-sky-400" />
                <h3 className="text-sm font-semibold text-white">{feat.title}</h3>
                <p className="text-xs text-slate-400 leading-relaxed">{feat.desc}</p>
              </div>
            );
          })}
        </section>
      </div>
    </div>
  );
};
