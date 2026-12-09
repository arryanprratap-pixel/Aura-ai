import fs from 'fs';
import path from 'path';
import type { Response } from 'express';
import type { GenerationJob, GenerationStage } from '../../src/types/game.ts';
import { getDataDir } from '../database/store.ts';

const ORDERED_STAGES: Array<{ stage: GenerationStage; label: string }> = [
  { stage: 'understanding_prompt', label: 'Understanding prompt' },
  { stage: 'planning_game', label: 'Planning game architecture' },
  { stage: 'finding_assets', label: 'Finding & checking 3D/2D assets' },
  { stage: 'building_world', label: 'Building terrain, roads & world' },
  { stage: 'generating_gameplay', label: 'Generating modular gameplay scripts' },
  { stage: 'testing_game', label: 'Running runtime & schema diagnostics' },
  { stage: 'preparing_preview', label: 'Preparing live preview' },
];

class JobManager {
  private readonly jobs = new Map<string, GenerationJob>();
  private readonly listeners = new Map<string, Set<Response>>();

  private persistJob(job: GenerationJob) {
    try {
      const jobsFile = path.join(getDataDir(), 'jobs.json');
      let map: Record<string, GenerationJob> = {};
      if (fs.existsSync(jobsFile)) {
        map = JSON.parse(fs.readFileSync(jobsFile, 'utf-8')) as Record<string, GenerationJob>;
      }
      map[job.id] = job;
      const keys = Object.keys(map);
      if (keys.length > 40) {
        const sorted = keys.sort(
          (a, b) => new Date(map[b].updatedAt).getTime() - new Date(map[a].updatedAt).getTime()
        );
        const trimmed: Record<string, GenerationJob> = {};
        for (const k of sorted.slice(0, 40)) trimmed[k] = map[k];
        map = trimmed;
      }
      fs.writeFileSync(jobsFile, JSON.stringify(map), 'utf-8');
    } catch {
      // ignore non-fatal job cache write failure
    }
  }

  private loadPersistedJob(id: string): GenerationJob | null {
    try {
      const jobsFile = path.join(getDataDir(), 'jobs.json');
      if (!fs.existsSync(jobsFile)) return null;
      const map = JSON.parse(fs.readFileSync(jobsFile, 'utf-8')) as Record<string, GenerationJob>;
      return map[id] || null;
    } catch {
      return null;
    }
  }

  createJob(prompt: string): GenerationJob {
    const id = `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const now = new Date().toISOString();
    const job: GenerationJob = {
      id,
      prompt,
      status: 'running',
      currentStage: 'understanding_prompt',
      stages: ORDERED_STAGES.map((s, idx) => ({
        stage: s.stage,
        label: s.label,
        status: idx === 0 ? 'running' : 'pending',
      })),
      progress: 5,
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(id, job);
    this.persistJob(job);
    return job;
  }

  getJob(id: string): GenerationJob | null {
    const cached = this.jobs.get(id);
    if (cached) return cached;
    const diskJob = this.loadPersistedJob(id);
    if (diskJob) {
      this.jobs.set(id, diskJob);
    }
    return diskJob;
  }

  advanceStage(id: string, activeStage: GenerationStage, progress: number, detail?: string) {
    const job = this.getJob(id);
    if (!job) return;
    const activeIndex = ORDERED_STAGES.findIndex((s) => s.stage === activeStage);
    job.currentStage = activeStage;
    job.progress = Math.min(99, Math.max(job.progress, progress));
    job.updatedAt = new Date().toISOString();
    job.stages = job.stages.map((st, idx) => {
      if (idx < activeIndex) return { ...st, status: 'completed' };
      if (idx === activeIndex) return { ...st, status: 'running', detail };
      return st;
    });
    this.persistJob(job);
    this.broadcast(id, job);
  }

  completeJob(id: string, projectId: string) {
    const job = this.getJob(id);
    if (!job) return;
    job.status = 'completed';
    job.currentStage = 'completed';
    job.progress = 100;
    job.projectId = projectId;
    job.updatedAt = new Date().toISOString();
    job.stages = job.stages.map((st) => ({ ...st, status: 'completed' }));
    this.persistJob(job);
    this.broadcast(id, job);
  }

  failJob(id: string, errorMessage: string) {
    const job = this.getJob(id);
    if (!job) return;
    job.status = 'failed';
    job.currentStage = 'failed';
    job.error = errorMessage;
    job.updatedAt = new Date().toISOString();
    job.stages = job.stages.map((st) =>
      st.status === 'running' ? { ...st, status: 'failed', detail: errorMessage } : st
    );
    this.persistJob(job);
    this.broadcast(id, job);
  }

  subscribe(id: string, res: Response) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const set = this.listeners.get(id) || new Set<Response>();
    set.add(res);
    this.listeners.set(id, set);

    const existing = this.jobs.get(id);
    if (existing) {
      res.write(`data: ${JSON.stringify(existing)}\n\n`);
    }

    const heartbeat = setInterval(() => {
      try {
        res.write(': keep-alive\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 8000);

    res.on('close', () => {
      clearInterval(heartbeat);
      set.delete(res);
      if (set.size === 0) {
        this.listeners.delete(id);
      }
    });
  }

  private broadcast(id: string, job: GenerationJob) {
    const set = this.listeners.get(id);
    if (!set) return;
    const payload = `data: ${JSON.stringify(job)}\n\n`;
    for (const client of set) {
      try {
        client.write(payload);
      } catch {
        // ignore closed socket
      }
    }
  }
}

export const jobManager = new JobManager();
