import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Gamepad2,
  Maximize2,
  Minimize2,
  Move,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Scaling,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import type { Telemetry2D } from '../game-engine/canvas2d/Canvas2DEngine';
import { PhaserGameEngine } from '../game-engine/phaser/PhaserGameEngine';
import { ThreeWorldEngine, type TelemetrySnapshot } from '../game-engine/three/ThreeWorldEngine';
import type { CameraMode, GenerationJob, ProjectRecord } from '../types/game';

interface GameViewportProps {
  project: ProjectRecord;
  activeJob: GenerationJob | null;
  selectedObjectId: string | null;
  onSelectObject: (id: string | null) => void;
  onUpdateObjectTransform: (
    id: string,
    pos: { x: number; y: number; z: number },
    rot: { x: number; y: number; z: number },
    scale: { x: number; y: number; z: number }
  ) => void;
  onChangeCameraMode: (mode: CameraMode) => void;
  onToggleAudio: (enabled: boolean) => void;
  onRuntimeError: (msg: string) => void;
  onScreenshotCaptured?: (dataUrl: string) => void;
  onAssetStatus?: (statuses: string[]) => void;
}

export const GameViewport: React.FC<GameViewportProps> = ({
  project,
  activeJob,
  selectedObjectId,
  onSelectObject,
  onUpdateObjectTransform,
  onChangeCameraMode,
  onToggleAudio,
  onRuntimeError,
  onScreenshotCaptured,
  onAssetStatus,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasMountRef = useRef<HTMLDivElement>(null);
  const engine3dRef = useRef<ThreeWorldEngine | null>(null);
  const engine2dRef = useRef<PhaserGameEngine | null>(null);

  const [isPlaying, setIsPlaying] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showTouchPad, setShowTouchPad] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 || 'ontouchstart' in window : false
  );
  const [hudCollapsed, setHudCollapsed] = useState(false);
  const [viewportError, setViewportError] = useState<string | null>(null);
  const [mountAttempt, setMountAttempt] = useState(0);
  const [transformMode, setTransformMode] = useState<'translate' | 'rotate' | 'scale'>('translate');
  const missionsList = project.plan?.missions || [];
  const [telemetry3d, setTelemetry3d] = useState<TelemetrySnapshot>({
    speedKmh: 0,
    boostCharge: 1,
    score: 0,
    timeOfDayLabel: 'Dusk',
    activeMissionTitle: missionsList[0]?.title || 'Explore City',
    missionDistanceMeters: 0,
    completedMissions: 0,
    totalMissions: missionsList.length,
    fps: 60,
    playerPos: { x: 0, y: 0, z: 0 },
  });
  const [telemetry2d, setTelemetry2d] = useState<Telemetry2D>({
    score: 0,
    lives: 3,
    speed: 0,
    collected: 0,
    totalCollectibles: project.world?.world2d?.collectibles?.length || 0,
    fps: 60,
  });

  // Virtual joystick state
  const joyRef = useRef<HTMLDivElement>(null);
  const [joyKnob, setJoyKnob] = useState({ x: 0, y: 0 });
  const joyPointerId = useRef<number | null>(null);

  const callbacksRef = useRef({
    onSelectObject,
    onUpdateObjectTransform,
    onRuntimeError,
    onAssetStatus,
  });
  callbacksRef.current = {
    onSelectObject,
    onUpdateObjectTransform,
    onRuntimeError,
    onAssetStatus,
  };

  const mountedProjectRef = useRef<ProjectRecord | null>(null);

  // Mount or switch engine when dimension changes
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;
    mount.innerHTML = '';
    mountedProjectRef.current = project;
    setViewportError(null);

    if (project.dimension === '2d') {
      try {
        const eng2d = new PhaserGameEngine(mount, project, (t) => setTelemetry2d(t));
        engine2dRef.current = eng2d;
        engine3dRef.current = null;
        return () => {
          eng2d.dispose();
          engine2dRef.current = null;
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to initialize 2D Phaser engine.';
        setViewportError(msg);
        callbacksRef.current.onRuntimeError(msg);
        return undefined;
      }
    }

    try {
      const eng3d = new ThreeWorldEngine(mount, project, {
        onTelemetry: (t) => setTelemetry3d(t),
        onObjectSelect: (id) => callbacksRef.current.onSelectObject(id),
        onObjectTransform: (id, pos, rot, scale) =>
          callbacksRef.current.onUpdateObjectTransform(id, pos, rot, scale),
        onRuntimeError: (msg) => callbacksRef.current.onRuntimeError(msg),
        onAssetStatus: (statuses) => callbacksRef.current.onAssetStatus?.(statuses),
      });
      engine3dRef.current = eng3d;
      engine2dRef.current = null;

      return () => {
        eng3d.dispose();
        engine3dRef.current = null;
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to initialize 3D WebGL engine.';
      setViewportError(msg);
      callbacksRef.current.onRuntimeError(msg);
      return undefined;
    }
  }, [project.id, project.dimension, mountAttempt]);

  // Sync updated world / settings / atmosphere without tearing down canvas
  useEffect(() => {
    if (mountedProjectRef.current === project) return;
    mountedProjectRef.current = project;
    try {
      if (project.dimension === '3d' && engine3dRef.current) {
        engine3dRef.current.syncProject(project);
      } else if (project.dimension === '2d' && engine2dRef.current) {
        engine2dRef.current.syncProject(project);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to sync scene update.';
      setViewportError(msg);
      callbacksRef.current.onRuntimeError(msg);
    }
  }, [project.world, project.plan, project.assetsUsed]);

  useEffect(() => {
    engine3dRef.current?.selectObjectById(selectedObjectId);
  }, [selectedObjectId]);

  useEffect(() => {
    if (project.settings?.cameraMode) {
      engine3dRef.current?.setCameraMode(project.settings.cameraMode);
    }
  }, [project.settings?.cameraMode]);

  useEffect(() => {
    engine3dRef.current?.setAudioEnabled(Boolean(project.settings?.audioEnabled ?? true));
  }, [project.settings?.audioEnabled]);

  const togglePlay = () => {
    const next = !isPlaying;
    setIsPlaying(next);
    engine3dRef.current?.setPlaying(next);
    engine2dRef.current?.setPlaying(next);
  };

  const handleRestart = () => {
    engine3dRef.current?.restart();
    engine2dRef.current?.restart();
  };

  const handleScreenshot = () => {
    const url =
      engine3dRef.current?.captureScreenshot() || engine2dRef.current?.captureScreenshot();
    if (url) {
      onScreenshotCaptured?.(url);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
      a.click();
    }
  };

  const toggleFullscreen = () => {
    if (!hostRef.current) return;
    if (!document.fullscreenElement) {
      void hostRef.current.requestFullscreen?.();
      setIsFullscreen(true);
    } else {
      void document.exitFullscreen?.();
      setIsFullscreen(false);
    }
  };

  const handleJoyStart = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    joyPointerId.current = e.pointerId;
    updateJoyPosition(e.clientX, e.clientY);
  };

  const handleJoyMove = (e: React.PointerEvent) => {
    if (joyPointerId.current !== e.pointerId) return;
    updateJoyPosition(e.clientX, e.clientY);
  };

  const handleJoyEnd = (e: React.PointerEvent) => {
    if (joyPointerId.current !== e.pointerId) return;
    joyPointerId.current = null;
    setJoyKnob({ x: 0, y: 0 });
    engine3dRef.current?.setTouchInput({ steer: 0, throttle: 0, brake: 0 });
    engine2dRef.current?.setTouchControl({ left: false, right: false });
  };

  const updateJoyPosition = (clientX: number, clientY: number) => {
    const box = joyRef.current?.getBoundingClientRect();
    if (!box) return;
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    const maxR = box.width * 0.36;
    const dx = Math.max(-maxR, Math.min(maxR, clientX - cx));
    const dy = Math.max(-maxR, Math.min(maxR, clientY - cy));
    setJoyKnob({ x: dx, y: dy });

    const normX = dx / maxR; // -1 left, +1 right
    const normY = dy / maxR; // -1 up (forward), +1 down (brake)

    engine3dRef.current?.setTouchInput({
      steer: -normX,
      throttle: normY < -0.1 ? Math.min(1, -normY) : 0,
      brake: normY > 0.2 ? Math.min(1, normY) : 0,
    });
    engine2dRef.current?.setTouchControl({
      left: normX < -0.25,
      right: normX > 0.25,
    });
  };

  const cameraModes: Array<{ id: CameraMode; label: string }> = [
    { id: 'chase', label: 'Chase' },
    { id: 'hood', label: 'Hood' },
    { id: 'orbit', label: 'Editor Orbit' },
    { id: 'top_down', label: 'Map' },
    { id: 'cinematic', label: 'Cine' },
  ];

  return (
    <div
      ref={hostRef}
      className="relative w-full h-full min-h-[300px] bg-[#050812] overflow-hidden select-none"
    >
      {/* Isolated WebGL / Canvas2D Mount Container */}
      <div ref={canvasMountRef} className="w-full h-full" />

      {viewportError && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#050812]/90 p-5">
          <div className="w-full max-w-sm rounded-xl bg-[#0b1120] border border-amber-500/40 p-4 text-center space-y-3 shadow-xl">
            <div className="text-sm font-semibold text-white">Viewport Recovery</div>
            <p className="text-xs text-slate-300 leading-relaxed">{viewportError}</p>
            <button
              type="button"
              onClick={() => setMountAttempt((n) => n + 1)}
              className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold"
            >
              Retry Renderer
            </button>
          </div>
        </div>
      )}

      {/* Top HUD Bar */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 z-10 flex items-start justify-between gap-2">
        <div className="pointer-events-auto flex flex-col gap-1 rounded-lg bg-[#080d1a]/88 border border-slate-800/90 px-3 py-2">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
            <span className="truncate max-w-[180px] sm:max-w-[260px]">{project.title}</span>
            <span className="text-slate-500">·</span>
            <span className="font-mono text-sky-400 tabular-nums">
              {project.dimension === '3d' ? `${telemetry3d.fps} FPS` : `${telemetry2d.fps} FPS`}
            </span>
          </div>
          {project.dimension === '3d' ? (
            <div className="flex items-center gap-3 text-[11px] text-slate-400 tabular-nums">
              <span>{telemetry3d.timeOfDayLabel}</span>
              <span className="text-slate-600">/</span>
              <span className="text-violet-300 truncate max-w-[190px]">
                {telemetry3d.activeMissionTitle}
                {telemetry3d.missionDistanceMeters > 0 ? ` (${telemetry3d.missionDistanceMeters}m)` : ''}
              </span>
              <span className="text-slate-600">/</span>
              <span className="font-mono text-amber-300">{telemetry3d.score} pts</span>
            </div>
          ) : (
            <div className="flex items-center gap-3 text-[11px] text-slate-400 tabular-nums">
              <span className="font-mono text-sky-300">Score: {telemetry2d.score}</span>
              <span className="text-slate-600">/</span>
              <span className="font-mono text-rose-300">Lives: {telemetry2d.lives}</span>
              <span className="text-slate-600">/</span>
              <span className="font-mono text-violet-300">
                Shards: {telemetry2d.collected}/{telemetry2d.totalCollectibles}
              </span>
            </div>
          )}
        </div>

        {/* Speedometer / Quick Controls */}
        <div className="pointer-events-auto flex items-center gap-1.5">
          {project.dimension === '3d' && (
            <div className="hidden sm:flex items-center gap-2.5 rounded-lg bg-[#080d1a]/88 border border-slate-800/90 px-3 py-1.5">
              <div className="text-right">
                <div className="font-mono text-lg font-semibold leading-none text-white tabular-nums">
                  {telemetry3d.speedKmh}
                </div>
                <div className="text-[10px] text-slate-400">KM/H</div>
              </div>
              <div className="w-14 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-sky-500 to-violet-500 transition-all duration-100"
                  style={{ width: `${Math.round(telemetry3d.boostCharge * 100)}%` }}
                />
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowTouchPad((v) => !v)}
            title="Toggle On-Screen Touch Controls"
            className={`min-h-[36px] px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors ${
              showTouchPad
                ? 'bg-violet-600/90 border-violet-500 text-white'
                : 'bg-[#080d1a]/88 border-slate-800 text-slate-300 hover:text-white'
            }`}
          >
            <Gamepad2 className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Touch</span>
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            title="Fullscreen Preview"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-[#080d1a]/88 border border-slate-800 text-slate-300 hover:text-white"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Editor Transform Gizmo Toolbar when in Orbit mode */}
      {project.dimension === '3d' && project.settings.cameraMode === 'orbit' && selectedObjectId && (
        <div className="absolute top-16 left-3 z-10 flex items-center gap-1 rounded-lg bg-[#080d1a]/92 border border-slate-700 p-1">
          {(
            [
              { id: 'translate', icon: Move, label: 'Move' },
              { id: 'rotate', icon: RotateCw, label: 'Rotate' },
              { id: 'scale', icon: Scaling, label: 'Scale' },
            ] as const
          ).map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => {
                  setTransformMode(tool.id);
                  engine3dRef.current?.setTransformMode(tool.id);
                }}
                className={`px-2.5 py-1 rounded text-xs flex items-center gap-1 ${
                  transformMode === tool.id
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tool.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Real-Time AI Pipeline Progress Overlay */}
      {activeJob && activeJob.status === 'running' && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#050812]/85 p-4">
          <div className="w-full max-w-md rounded-xl bg-[#0b1120] border border-slate-800 p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-white">Forging Game World</h3>
              <span className="font-mono text-xs text-sky-400 tabular-nums">{activeJob.progress}%</span>
            </div>
            <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden mb-4">
              <div
                className="h-full bg-gradient-to-r from-violet-500 to-sky-400 transition-all duration-300"
                style={{ width: `${activeJob.progress}%` }}
              />
            </div>
            <div className="space-y-2">
              {activeJob.stages.map((st) => (
                <div key={st.stage} className="flex items-center justify-between text-xs">
                  <span
                    className={
                      st.status === 'completed'
                        ? 'text-emerald-400'
                        : st.status === 'running'
                        ? 'text-white font-medium'
                        : 'text-slate-500'
                    }
                  >
                    {st.label}
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {st.status === 'completed'
                      ? 'Done'
                      : st.status === 'running'
                      ? 'Running'
                      : 'Queued'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Mobile-First Touch Controls Overlay */}
      {showTouchPad && (
        <div className="pointer-events-none absolute inset-x-3 bottom-16 z-10 flex items-end justify-between">
          {/* Virtual Thumbstick */}
          <div
            ref={joyRef}
            onPointerDown={handleJoyStart}
            onPointerMove={handleJoyMove}
            onPointerUp={handleJoyEnd}
            onPointerCancel={handleJoyEnd}
            className="pointer-events-auto relative w-28 h-28 rounded-full bg-[#0b1120]/75 border border-slate-600/80 touch-none flex items-center justify-center"
          >
            <div
              className="w-11 h-11 rounded-full bg-sky-500/90 border border-white/40 shadow-lg"
              style={{ transform: `translate(${joyKnob.x}px, ${joyKnob.y}px)` }}
            />
          </div>

          {/* Action Buttons */}
          {project.dimension === '3d' ? (
            <div className="pointer-events-auto grid grid-cols-2 gap-2">
              <button
                type="button"
                onPointerDown={() => engine3dRef.current?.setTouchInput({ brake: 1 })}
                onPointerUp={() => engine3dRef.current?.setTouchInput({ brake: 0 })}
                onPointerLeave={() => engine3dRef.current?.setTouchInput({ brake: 0 })}
                className="min-w-[56px] min-h-[48px] rounded-xl bg-rose-600/85 active:bg-rose-500 text-white text-xs font-semibold border border-rose-400/40"
              >
                Brake
              </button>
              <button
                type="button"
                onPointerDown={() => engine3dRef.current?.setTouchInput({ throttle: 1 })}
                onPointerUp={() => engine3dRef.current?.setTouchInput({ throttle: 0 })}
                onPointerLeave={() => engine3dRef.current?.setTouchInput({ throttle: 0 })}
                className="min-w-[56px] min-h-[48px] rounded-xl bg-emerald-600/85 active:bg-emerald-500 text-white text-xs font-semibold border border-emerald-400/40"
              >
                Gas
              </button>
              <button
                type="button"
                onPointerDown={() => engine3dRef.current?.setTouchInput({ boost: true, throttle: 1 })}
                onPointerUp={() => engine3dRef.current?.setTouchInput({ boost: false, throttle: 0 })}
                onPointerLeave={() => engine3dRef.current?.setTouchInput({ boost: false, throttle: 0 })}
                className="min-w-[56px] min-h-[48px] rounded-xl bg-violet-600/85 active:bg-violet-500 text-white text-xs font-semibold border border-violet-400/40 flex items-center justify-center gap-1"
              >
                <Zap className="w-3.5 h-3.5" />
                Boost
              </button>
              <button
                type="button"
                onClick={() => engine3dRef.current?.triggerHorn()}
                className="min-w-[56px] min-h-[48px] rounded-xl bg-slate-800/90 active:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-600"
              >
                Horn
              </button>
            </div>
          ) : (
            <div className="pointer-events-auto flex items-center gap-2">
              <button
                type="button"
                onPointerDown={() => engine2dRef.current?.jump()}
                className="min-w-[74px] min-h-[56px] rounded-xl bg-violet-600/90 active:bg-violet-500 text-white text-xs font-semibold border border-violet-400/50"
              >
                Jump
              </button>
            </div>
          )}
        </div>
      )}

      {/* Collapsible Bottom Control Dock (Zero Viewport Occlusion) */}
      <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center max-w-[96%]">
        <button
          type="button"
          onClick={() => setHudCollapsed((c) => !c)}
          className="mb-1 px-2.5 py-0.5 rounded-t-md bg-[#080d1a]/90 border border-b-0 border-slate-800 text-[10px] text-slate-400 hover:text-white flex items-center gap-1"
        >
          {hudCollapsed ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          <span>{hudCollapsed ? 'Show Controls' : 'Hide Controls'}</span>
        </button>

        {!hudCollapsed && (
          <div className="flex flex-wrap items-center justify-center gap-1.5 rounded-xl bg-[#080d1a]/92 border border-slate-800 px-2.5 py-1.5 shadow-xl">
            <button
              type="button"
              onClick={togglePlay}
              className="min-h-[34px] px-3 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>

            <button
              type="button"
              onClick={handleRestart}
              title="Restart Simulation"
              className="min-h-[34px] px-2.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-200 text-xs flex items-center gap-1 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Restart</span>
            </button>

            {project.dimension === '3d' && (
              <div className="flex items-center gap-1 bg-slate-900/90 rounded-lg p-0.5 border border-slate-800">
                {cameraModes.map((cm) => (
                  <button
                    key={cm.id}
                    type="button"
                    onClick={() => onChangeCameraMode(cm.id)}
                    className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                      project.settings.cameraMode === cm.id
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {cm.label}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => onToggleAudio(!project.settings.audioEnabled)}
              title="Toggle Procedural Audio"
              className="min-h-[34px] px-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300"
            >
              {project.settings.audioEnabled ? (
                <Volume2 className="w-3.5 h-3.5 text-sky-400" />
              ) : (
                <VolumeX className="w-3.5 h-3.5 text-slate-500" />
              )}
            </button>

            <button
              type="button"
              onClick={handleScreenshot}
              title="Capture Screenshot"
              className="min-h-[34px] px-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 flex items-center gap-1 text-xs"
            >
              <Camera className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
