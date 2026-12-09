import type { ProjectRecord } from '../../types/game';
import { ProceduralSoundEngine } from '../audio/soundEngine';

export interface Telemetry2D {
  score: number;
  lives: number;
  speed: number;
  collected: number;
  totalCollectibles: number;
  fps: number;
}

export class Canvas2DEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private project: ProjectRecord;
  private sound = new ProceduralSoundEngine();
  private keys: Record<string, boolean> = {};
  private touch = { left: false, right: false, jump: false };

  private player = { x: 120, y: 240, vx: 0, vy: 0, w: 30, h: 42, jumpsLeft: 2, onGround: false };
  private cameraX = 0;
  private score = 0;
  private lives = 3;
  private collectedIds = new Set<string>();
  private elapsed = 0;
  private isPlaying = true;
  private frameId = 0;
  private lastTime = performance.now();
  private onTelemetry?: (t: Telemetry2D) => void;
  private resizeObserver: ResizeObserver;

  constructor(
    container: HTMLElement,
    project: ProjectRecord,
    onTelemetry?: (t: Telemetry2D) => void
  ) {
    this.project = project;
    this.onTelemetry = onTelemetry;

    this.canvas = document.createElement('canvas');
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.display = 'block';
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;

    this.resize();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.restart();
    this.loop();
  }

  private resize() {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect?.width || 800));
    const h = Math.max(240, Math.floor(rect?.height || 480));
    this.canvas.width = w;
    this.canvas.height = h;
  }

  private onKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if ((e.code === 'Space' || e.code === 'KeyW' || e.code === 'ArrowUp') && !this.keys[e.code]) {
      this.jump();
    }
    this.keys[e.code] = true;
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys[e.code] = false;
  };

  public setTouchControl(ctrl: { left?: boolean; right?: boolean; jump?: boolean }) {
    if (ctrl.jump && !this.touch.jump) {
      this.jump();
    }
    this.touch = { ...this.touch, ...ctrl };
  }

  public jump() {
    this.sound.unlock();
    if (this.player.jumpsLeft > 0) {
      this.player.vy = -540;
      this.player.jumpsLeft -= 1;
      this.player.onGround = false;
      this.sound.playChime();
    }
  }

  public setPlaying(p: boolean) {
    this.isPlaying = p;
  }

  public restart() {
    const sp = this.project.plan.player.spawnPosition || { x: 120, y: 240, z: 0 };
    this.player = { x: sp.x, y: sp.y, vx: 0, vy: 0, w: 30, h: 42, jumpsLeft: 2, onGround: false };
    this.cameraX = 0;
    this.score = 0;
    this.lives = 3;
    this.collectedIds.clear();
  }

  public syncProject(project: ProjectRecord) {
    this.project = project;
  }

  public captureScreenshot(): string {
    return this.canvas.toDataURL('image/png');
  }

  private step(dt: number) {
    if (!this.isPlaying) return;
    const w2d = this.project.world.world2d;
    if (!w2d) return;

    this.elapsed += dt;
    const moveRight = this.keys['KeyD'] || this.keys['ArrowRight'] || this.touch.right;
    const moveLeft = this.keys['KeyA'] || this.keys['ArrowLeft'] || this.touch.left;

    const targetVx = (moveRight ? 1 : 0) * 320 - (moveLeft ? 1 : 0) * 320;
    this.player.vx += (targetVx - this.player.vx) * Math.min(1, dt * 12);
    this.player.vy += (w2d.gravity || 1350) * dt;

    this.player.x = Math.max(0, this.player.x + this.player.vx * dt);
    const prevBottom = this.player.y + this.player.h;
    this.player.y += this.player.vy * dt;
    this.player.onGround = false;

    for (const plat of w2d.platforms) {
      const px = plat.kind === 'moving' ? plat.x + Math.sin(this.elapsed * 1.8) * 55 : plat.x;
      if (
        this.player.x + this.player.w > px &&
        this.player.x < px + plat.w &&
        this.player.y + this.player.h >= plat.y &&
        prevBottom <= plat.y + 18 &&
        this.player.vy >= 0
      ) {
        if (plat.kind === 'hazard') {
          this.lives = Math.max(0, this.lives - 1);
          this.sound.playImpact();
          if (this.lives === 0) this.restart();
          else {
            this.player.y = plat.y - 110;
            this.player.vy = -340;
          }
        } else {
          this.player.y = plat.y - this.player.h;
          this.player.vy = 0;
          this.player.onGround = true;
          this.player.jumpsLeft = 2;
        }
      }
    }

    if (this.player.y > 600) {
      this.lives = Math.max(0, this.lives - 1);
      this.sound.playImpact();
      if (this.lives === 0) this.restart();
      else {
        this.player.x = Math.max(40, this.player.x - 120);
        this.player.y = 140;
        this.player.vy = 0;
      }
    }

    for (const c of w2d.collectibles) {
      if (this.collectedIds.has(c.id)) continue;
      if (Math.hypot(this.player.x + 15 - c.x, this.player.y + 21 - c.y) < 30) {
        this.collectedIds.add(c.id);
        this.score += c.value;
        this.sound.playChime();
      }
    }

    this.cameraX += (Math.max(0, this.player.x - this.canvas.width * 0.35) - this.cameraX) * Math.min(1, dt * 8);
  }

  private render() {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const w2d = this.project.world.world2d;
    if (!w2d) return;

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, w2d.skyTopColor || '#060919');
    grad.addColorStop(1, w2d.skyBottomColor || '#1e1b4b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Parallax city skyline silhouettes
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    for (let i = 0; i < 18; i++) {
      const bx = ((i * 140 - this.cameraX * 0.25) % (w + 200)) - 80;
      const bh = 90 + ((i * 53) % 150);
      ctx.fillRect(bx, h - bh, 86, bh);
    }

    ctx.save();
    ctx.translate(-this.cameraX, 0);

    // Platforms & Hazards
    for (const plat of w2d.platforms) {
      const px = plat.kind === 'moving' ? plat.x + Math.sin(this.elapsed * 1.8) * 55 : plat.x;
      ctx.fillStyle =
        plat.kind === 'hazard' ? '#ef4444' : plat.kind === 'moving' ? '#3b82f6' : w2d.groundColor || '#0f172a';
      ctx.fillRect(px, plat.y, plat.w, plat.h);
      ctx.fillStyle = plat.kind === 'hazard' ? '#fca5a5' : w2d.accentColor || '#7c3aed';
      ctx.fillRect(px, plat.y, plat.w, 4);
    }

    // Collectibles
    for (const c of w2d.collectibles) {
      if (this.collectedIds.has(c.id)) continue;
      const bob = Math.sin(this.elapsed * 4 + c.x) * 4;
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.arc(c.x, c.y + bob, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#e0f2fe';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Player character sprite
    ctx.fillStyle = w2d.playerColor || '#38bdf8';
    ctx.fillRect(this.player.x, this.player.y, this.player.w, this.player.h);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(this.player.x + 6, this.player.y + 8, 18, 8);

    ctx.restore();
  }

  private loop = () => {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    this.step(dt);
    this.render();

    this.onTelemetry?.({
      score: this.score,
      lives: this.lives,
      speed: Math.round(Math.abs(this.player.vx)),
      collected: this.collectedIds.size,
      totalCollectibles: this.project.world.world2d?.collectibles.length || 0,
      fps: dt > 0 ? Math.min(120, Math.round(1 / dt)) : 60,
    });

    this.frameId = requestAnimationFrame(this.loop);
  };

  public dispose() {
    cancelAnimationFrame(this.frameId);
    this.resizeObserver.disconnect();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.sound.dispose();
    if (this.canvas.parentNode) {
      this.canvas.parentNode.removeChild(this.canvas);
    }
  }
}
