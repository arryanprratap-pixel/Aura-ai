import React, { useEffect, useState } from 'react';
import {
  CloudRain,
  Globe,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Server,
  Shield,
  Trash2,
  Webhook,
} from 'lucide-react';
import {
  createApiIntegration,
  deleteApiIntegrationFromServer,
  fetchApiIntegrations,
  proxyApiIntegration,
} from '../services/apiClient';
import type {
  ApiIntegrationCategory,
  ApiIntegrationRecord,
  GameWorldData,
  WeatherMode,
} from '../types/game';

interface ApiIntegrationHubProps {
  hasActive3DProject: boolean;
  onSyncWeatherToWorld: (patch: Partial<GameWorldData['atmosphere']>, summary: string) => void;
  onNotice?: (message: string) => void;
}

interface TestResultState {
  loading: boolean;
  ok?: boolean;
  status?: number;
  latencyMs?: number;
  preview?: string;
  error?: string;
}

const PRESETS: Array<{
  label: string;
  name: string;
  category: ApiIntegrationCategory;
  method: 'GET' | 'POST';
  endpointUrl: string;
  description: string;
  sampleBody?: string;
}> = [
  {
    label: 'Open-Meteo Weather (Delhi)',
    name: 'Open-Meteo Weather (Delhi)',
    category: 'weather',
    method: 'GET',
    endpointUrl:
      'https://api.open-meteo.com/v1/forecast?latitude=28.6139&longitude=77.2090&current=temperature_2m,rain,weather_code,wind_speed_10m',
    description: 'Real-time weather telemetry for dynamic 3D rain, fog, and sun intensity.',
  },
  {
    label: 'Score Leaderboard Webhook',
    name: 'Global Score Leaderboard Webhook',
    category: 'webhook',
    method: 'POST',
    endpointUrl: 'https://httpbin.org/post',
    description: 'Receives lap times and score payloads from exported Three.js & Phaser builds.',
    sampleBody: '{"game":"Mumbai Horizon","player":"ApexDriver","score":2450}',
  },
  {
    label: 'JSON Asset Catalog Feed',
    name: 'Remote Game Asset Catalog Feed',
    category: 'asset_feed',
    method: 'GET',
    endpointUrl: 'https://jsonplaceholder.typicode.com/posts?_limit=3',
    description: 'External HTTPS catalog feed for missions, vehicles, and seasonal props.',
  },
];

export const ApiIntegrationHub: React.FC<ApiIntegrationHubProps> = ({
  hasActive3DProject,
  onSyncWeatherToWorld,
  onNotice,
}) => {
  const [integrations, setIntegrations] = useState<ApiIntegrationRecord[]>([]);
  const [serverEnvStatus, setServerEnvStatus] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, TestResultState>>({});

  const [name, setName] = useState('');
  const [category, setCategory] = useState<ApiIntegrationCategory>('custom_rest');
  const [method, setMethod] = useState<'GET' | 'POST'>('GET');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [authEnvVarName, setAuthEnvVarName] = useState('');
  const [description, setDescription] = useState('');
  const [sampleBody, setSampleBody] = useState('');

  const loadIntegrations = async () => {
    setLoading(true);
    try {
      const res = await fetchApiIntegrations();
      setIntegrations(res.integrations);
      setServerEnvStatus(res.serverEnvStatus || {});
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadIntegrations();
  }, []);

  const handleApplyPreset = (preset: (typeof PRESETS)[number]) => {
    setFormError(null);
    setName(preset.name);
    setCategory(preset.category);
    setMethod(preset.method);
    setEndpointUrl(preset.endpointUrl);
    setDescription(preset.description);
    setSampleBody(preset.sampleBody || '');
    setAuthEnvVarName('');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim() || !endpointUrl.trim()) {
      setFormError('Integration name and HTTPS endpoint URL are required.');
      return;
    }
    setSaving(true);
    try {
      const res = await createApiIntegration({
        name: name.trim(),
        category,
        method,
        endpointUrl: endpointUrl.trim(),
        authEnvVarName: authEnvVarName.trim() || undefined,
        sampleBody: method === 'POST' ? sampleBody.trim() || undefined : undefined,
        description: description.trim() || undefined,
      });
      setIntegrations((prev) => [
        ...prev.filter((p) => p.builtin),
        res.integration,
        ...prev.filter((p) => !p.builtin && p.id !== res.integration.id),
      ]);
      setName('');
      setEndpointUrl('');
      setAuthEnvVarName('');
      setDescription('');
      setSampleBody('');
      onNotice?.(`Added API integration "${res.integration.name}"`);
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item: ApiIntegrationRecord) => {
    try {
      await deleteApiIntegrationFromServer(item.id);
      setIntegrations((prev) => prev.filter((i) => i.id !== item.id));
      onNotice?.(`Removed integration "${item.name}"`);
    } catch (err) {
      setFormError((err as Error).message);
    }
  };

  const handleRunProxy = async (item: ApiIntegrationRecord, syncWeather = false) => {
    setTestResults((prev) => ({ ...prev, [item.id]: { loading: true } }));
    try {
      const res = await proxyApiIntegration(item.id);
      const preview =
        typeof res.data === 'string'
          ? res.data.slice(0, 600)
          : JSON.stringify(res.data, null, 2).slice(0, 600);
      setTestResults((prev) => ({
        ...prev,
        [item.id]: {
          loading: false,
          ok: res.ok,
          status: res.status,
          latencyMs: res.latencyMs,
          preview,
        },
      }));

      if (syncWeather && res.ok && res.data && typeof res.data === 'object') {
        const current = (res.data as { current?: Record<string, unknown> }).current || {};
        const rainMm = Number(current.rain || 0);
        const code = Number(current.weather_code || 0);
        const temp = Number(current.temperature_2m ?? 26);
        const weatherMode: WeatherMode =
          rainMm >= 2.5 || code >= 65
            ? 'monsoon'
            : rainMm > 0 || (code >= 51 && code <= 64)
            ? 'rain'
            : code === 45 || code === 48
            ? 'fog'
            : 'clear';
        onSyncWeatherToWorld(
          {
            weather: weatherMode,
            rainIntensity: weatherMode === 'monsoon' ? 0.92 : weatherMode === 'rain' ? 0.68 : 0,
            fogDensity: weatherMode === 'fog' ? 0.0085 : weatherMode === 'monsoon' ? 0.0055 : 0.0032,
          },
          `Live Weather API synced (${temp}°C, ${weatherMode.toUpperCase()})`
        );
      }
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [item.id]: {
          loading: false,
          ok: false,
          error: (err as Error).message,
        },
      }));
    }
  };

  const envEntries = Object.entries(serverEnvStatus);

  return (
    <div className="space-y-5">
      <div className="rounded-xl bg-[#0b1120] border border-slate-800 p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-white flex items-center gap-2">
              <Webhook className="w-4 h-4 text-sky-400" />
              <span>External Game API Integration Studio</span>
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              Connect live weather feeds, score webhooks, or REST endpoints via server-side HTTPS proxy routes (
              <code className="text-sky-300">/api/integrations/*</code>). API keys stay strictly in server{' '}
              <code className="text-slate-200">.env</code> / Secrets and are never exposed in client UI.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadIntegrations()}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {/* Server Environment Variables Read-Only Status */}
        {envEntries.length > 0 && (
          <div className="rounded-lg bg-[#060911] border border-slate-800 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
              <Server className="w-3.5 h-3.5 text-emerald-400" />
              <span>Server Environment Variable Status (.env / Hosting Secrets)</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {envEntries.map(([envName, configured]) => (
                <div
                  key={envName}
                  className={`px-2 py-1 rounded border text-[11px] font-mono flex items-center gap-1.5 ${
                    configured
                      ? 'bg-emerald-950/40 border-emerald-700/50 text-emerald-300'
                      : 'bg-slate-900 border-slate-800 text-slate-400'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${configured ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                  <span>{envName}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Quick Presets */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-slate-400">1-Click Example Presets</div>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => handleApplyPreset(preset)}
                className="px-2.5 py-1 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-sky-300 transition-colors"
              >
                + {preset.label}
              </button>
            ))}
          </div>
        </div>

        {/* Add HTTPS Integration Form (NO raw API key input) */}
        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-800">
          <label className="block text-xs space-y-1">
            <span className="text-slate-300">Integration Name</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Live Weather Sync"
              className="w-full px-3 py-2 rounded-lg bg-[#060911] border border-slate-800 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="block text-xs space-y-1">
              <span className="text-slate-300">Category</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ApiIntegrationCategory)}
                className="w-full px-2.5 py-2 rounded-lg bg-[#060911] border border-slate-800 text-slate-100"
              >
                <option value="weather">Weather Feed</option>
                <option value="leaderboard">Leaderboard</option>
                <option value="webhook">Score Webhook</option>
                <option value="asset_feed">Asset JSON Feed</option>
                <option value="custom_rest">Custom REST</option>
              </select>
            </label>
            <label className="block text-xs space-y-1">
              <span className="text-slate-300">HTTP Method</span>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as 'GET' | 'POST')}
                className="w-full px-2.5 py-2 rounded-lg bg-[#060911] border border-slate-800 text-slate-100"
              >
                <option value="GET">GET</option>
                <option value="POST">POST</option>
              </select>
            </label>
          </div>

          <label className="block text-xs space-y-1 sm:col-span-2">
            <span className="text-slate-300">HTTPS Endpoint URL</span>
            <input
              type="url"
              value={endpointUrl}
              onChange={(e) => setEndpointUrl(e.target.value)}
              placeholder="https://api.open-meteo.com/v1/forecast?..."
              className="w-full px-3 py-2 rounded-lg bg-[#060911] border border-slate-800 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
            />
          </label>

          <label className="block text-xs space-y-1">
            <span className="text-slate-300 flex items-center gap-1">
              <Shield className="w-3 h-3 text-amber-400" />
              <span>Optional Server Env Var Name (Bearer Auth)</span>
            </span>
            <input
              type="text"
              value={authEnvVarName}
              onChange={(e) => setAuthEnvVarName(e.target.value.toUpperCase())}
              placeholder="e.g. CUSTOM_GAME_API_KEY"
              className="w-full px-3 py-2 rounded-lg bg-[#060911] border border-slate-800 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
            />
          </label>

          <label className="block text-xs space-y-1">
            <span className="text-slate-300">Description</span>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What this API supplies to your game"
              className="w-full px-3 py-2 rounded-lg bg-[#060911] border border-slate-800 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
            />
          </label>

          {method === 'POST' && (
            <label className="block text-xs space-y-1 sm:col-span-2">
              <span className="text-slate-300">Sample JSON Body (POST)</span>
              <input
                type="text"
                value={sampleBody}
                onChange={(e) => setSampleBody(e.target.value)}
                placeholder='{"game":"Mumbai Horizon","score":1500}'
                className="w-full px-3 py-2 rounded-lg bg-[#060911] border border-slate-800 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
              />
            </label>
          )}

          {formError && (
            <div className="sm:col-span-2 rounded-lg bg-rose-950/60 border border-rose-700/60 px-3 py-2 text-xs text-rose-200">
              {formError}
            </div>
          )}

          <div className="sm:col-span-2 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              <span>Register API Integration</span>
            </button>
          </div>
        </form>
      </div>

      {/* Registered API Integrations List */}
      <div className="rounded-xl bg-[#0b1120] border border-slate-800 divide-y divide-slate-800">
        {integrations.map((item) => {
          const test = testResults[item.id];
          return (
            <div key={item.id} className="p-4 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Globe className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    <span className="text-sm font-semibold text-white">{item.name}</span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-300 uppercase">
                      {item.method} · {item.category}
                    </span>
                    {item.builtin && (
                      <span className="px-1.5 py-0.5 rounded bg-sky-950/70 border border-sky-700/50 text-[10px] text-sky-300">
                        Built-in
                      </span>
                    )}
                    {item.authEnvVarName && (
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                          item.authConfigured
                            ? 'bg-emerald-950/50 text-emerald-300 border border-emerald-700/50'
                            : 'bg-amber-950/50 text-amber-300 border border-amber-700/50'
                        }`}
                      >
                        env:{item.authEnvVarName} ({item.authConfigured ? 'ready' : 'missing'})
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 truncate">{item.endpointUrl}</div>
                  <div className="text-xs text-slate-400">{item.description}</div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {item.category === 'weather' && hasActive3DProject && (
                    <button
                      type="button"
                      disabled={test?.loading}
                      onClick={() => void handleRunProxy(item, true)}
                      className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      <CloudRain className="w-3.5 h-3.5" />
                      <span>Sync Live Weather to 3D</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={test?.loading}
                    onClick={() => void handleRunProxy(item, false)}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-violet-600 disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1.5"
                  >
                    {test?.loading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    <span>Test Proxy</span>
                  </button>
                  {!item.builtin && (
                    <button
                      type="button"
                      onClick={() => void handleDelete(item)}
                      className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950 text-slate-400 hover:text-rose-300"
                      title="Delete Integration"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {test && !test.loading && (
                <div
                  className={`rounded-lg border p-2.5 text-xs ${
                    test.ok
                      ? 'bg-emerald-950/25 border-emerald-800/60 text-emerald-200'
                      : 'bg-rose-950/35 border-rose-800/60 text-rose-200'
                  }`}
                >
                  <div className="flex items-center justify-between font-mono text-[11px] mb-1">
                    <span>
                      {test.ok ? `HTTP ${test.status} OK` : test.error || `HTTP ${test.status || 'Error'}`}
                    </span>
                    {typeof test.latencyMs === 'number' && <span>{test.latencyMs} ms</span>}
                  </div>
                  {test.preview && (
                    <pre className="text-[11px] font-mono text-slate-300 whitespace-pre-wrap break-all max-h-36 overflow-y-auto bg-[#060911] rounded p-2 border border-slate-800/80">
                      {test.preview}
                    </pre>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
