import Phaser from 'phaser';
import type { ProjectRecord } from '../../types/game';
import type { Telemetry2D } from '../canvas2d/Canvas2DEngine';
import { ProceduralSoundEngine } from '../audio/soundEngine';

export class PhaserGameEngine {
  private container: HTMLElement;
  private project: ProjectRecord;
  private sound = new ProceduralSoundEngine();
  private game: Phaser.Game;
  private activeScene: GameForge2DScene | null = null;
  private onTelemetry?: (t: Telemetry2D) => void;
  private touch = { left: false, right: false, jump: false };
  private isPlaying = true;
  private disposed = false;

  constructor(
    container: HTMLElement,
    project: ProjectRecord,
    onTelemetry?: (t: Telemetry2D) => void
  ) {
    this.container = container;
    this.project = project;
    this.onTelemetry = onTelemetry;

    const rect = container.getBoundingClientRect();
    const width = Math.max(320, Math.floor(rect.width || 800));
    const height = Math.max(240, Math.floor(rect.height || 480));

    const scene = new GameForge2DScene(
      () => this.project,
      () => this.touch,
      () => this.isPlaying,
      this.sound,
      (t) => this.onTelemetry?.(t)
    );
    this.activeScene = scene;

    this.game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: container,
      width,
      height,
      backgroundColor: project.world.world2d?.skyTopColor || '#060919',
      antialias: true,
      render: {
        preserveDrawingBuffer: true,
      },
      scale: {
        mode: Phaser.Scale.RESIZE,
        autoCenter: Phaser.Scale.CENTER_BOTH,
      },
      physics: {
        default: 'arcade',
        arcade: {
          gravity: { x: 0, y: project.world.world2d?.gravity || 1350 },
          debug: false,
        },
      },
      scene: [scene],
    });
  }

  public setTouchControl(ctrl: { left?: boolean; right?: boolean; jump?: boolean }) {
    if (this.disposed) return;
    if (ctrl.jump && !this.touch.jump) {
      this.jump();
    }
    this.touch = { ...this.touch, ...ctrl };
  }

  public jump() {
    if (this.disposed) return;
    this.sound.unlock();
    this.activeScene?.triggerJump();
  }

  public setPlaying(p: boolean) {
    if (this.disposed) return;
    this.isPlaying = p;
    this.activeScene?.setSimulationPaused(!p);
  }

  public restart() {
    if (this.disposed) return;
    this.activeScene?.resetLevel();
  }

  public syncProject(project: ProjectRecord) {
    this.project = project;
    if (this.disposed) return;
    this.activeScene?.rebuildWorld();
  }

  public captureScreenshot(): string {
    const canvas = this.game?.canvas;
    if (!canvas) return '';
    return canvas.toDataURL('image/png');
  }

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.sound.dispose();
    this.game.destroy(true);
    this.activeScene = null;
    if (this.container) {
      this.container.innerHTML = '';
    }
  }
}

class GameForge2DScene extends Phaser.Scene {
  private getProject: () => ProjectRecord;
  private getTouch: () => { left: boolean; right: boolean; jump: boolean };
  private getPlaying: () => boolean;
  private soundEngine: ProceduralSoundEngine;
  private emitTelemetry: (t: Telemetry2D) => void;

  private player!: Phaser.Physics.Arcade.Sprite;
  private solidGroup!: Phaser.Physics.Arcade.StaticGroup;
  private movingPlatforms: Array<{
    sprite: Phaser.Physics.Arcade.Image;
    baseX: number;
    phaseOffset: number;
  }> = [];
  private hazardGroup!: Phaser.Physics.Arcade.StaticGroup;
  private collectibleGroup!: Phaser.Physics.Arcade.Group;

  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private keyA!: Phaser.Input.Keyboard.Key;
  private keyD!: Phaser.Input.Keyboard.Key;
  private keyW!: Phaser.Input.Keyboard.Key;
  private keySpace!: Phaser.Input.Keyboard.Key;
  private keyR!: Phaser.Input.Keyboard.Key;

  private jumpsLeft = 2;
  private score = 0;
  private lives = 3;
  private collectedCount = 0;
  private totalCollectibles = 0;
  private elapsed = 0;
  private telemetryTimer = 0;
  private invulnerableUntil = 0;
  private sceneReady = false;

  constructor(
    getProject: () => ProjectRecord,
    getTouch: () => { left: boolean; right: boolean; jump: boolean },
    getPlaying: () => boolean,
    soundEngine: ProceduralSoundEngine,
    emitTelemetry: (t: Telemetry2D) => void
  ) {
    super('GameForge2DScene');
    this.getProject = getProject;
    this.getTouch = getTouch;
    this.getPlaying = getPlaying;
    this.soundEngine = soundEngine;
    this.emitTelemetry = emitTelemetry;
  }

  create() {
    this.sceneReady = true;
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.sceneReady = false;
    });

    this.cameras.main.setBounds(0, 0, 2400, 680);
    this.physics.world.setBounds(0, 0, 2400, 740);

    if (this.input.keyboard) {
      this.cursors = this.input.keyboard.createCursorKeys();
      this.keyA = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.A, false);
      this.keyD = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.D, false);
      this.keyW = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.W, false);
      this.keySpace = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE, false);
      this.keyR = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.R, false);
    }

    this.generateTextures();
    this.buildLevel();
  }

  private hexToInt(hex: string | undefined, fallback: number): number {
    if (!hex) return fallback;
    const cleaned = hex.replace('#', '').trim();
    const parsed = Number.parseInt(cleaned, 16);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  private generateTextures() {
    if (!this.textures || !this.make) return;
    const w2d = this.getProject().world.world2d;
    const playerCol = this.hexToInt(w2d?.playerColor, 0x38bdf8);
    const groundCol = this.hexToInt(w2d?.groundColor, 0x0f172a);
    const accentCol = this.hexToInt(w2d?.accentColor, 0x7c3aed);

    if (this.textures.exists('gf-player')) this.textures.remove('gf-player');
    const pg = this.make.graphics({ x: 0, y: 0 });
    pg.fillStyle(playerCol, 1);
    pg.fillRoundedRect(0, 0, 30, 42, 6);
    pg.fillStyle(0xf8fafc, 0.95);
    pg.fillRoundedRect(6, 8, 18, 8, 3);
    pg.fillStyle(accentCol, 1);
    pg.fillRect(2, 26, 26, 5);
    pg.generateTexture('gf-player', 30, 42);
    pg.destroy();

    if (this.textures.exists('gf-plat-solid')) this.textures.remove('gf-plat-solid');
    const sg = this.make.graphics({ x: 0, y: 0 });
    sg.fillStyle(groundCol, 1);
    sg.fillRect(0, 0, 64, 64);
    sg.fillStyle(accentCol, 1);
    sg.fillRect(0, 0, 64, 5);
    sg.generateTexture('gf-plat-solid', 64, 64);
    sg.destroy();

    if (this.textures.exists('gf-plat-moving')) this.textures.remove('gf-plat-moving');
    const mg = this.make.graphics({ x: 0, y: 0 });
    mg.fillStyle(0x1d4ed8, 1);
    mg.fillRoundedRect(0, 0, 64, 24, 4);
    mg.fillStyle(0x38bdf8, 1);
    mg.fillRect(0, 0, 64, 4);
    mg.generateTexture('gf-plat-moving', 64, 24);
    mg.destroy();

    if (this.textures.exists('gf-hazard')) this.textures.remove('gf-hazard');
    const hg = this.make.graphics({ x: 0, y: 0 });
    hg.fillStyle(0xef4444, 1);
    hg.fillRect(0, 0, 32, 18);
    hg.fillStyle(0xfca5a5, 1);
    hg.fillRect(0, 0, 32, 4);
    hg.generateTexture('gf-hazard', 32, 18);
    hg.destroy();

    if (this.textures.exists('gf-shard')) this.textures.remove('gf-shard');
    const cg = this.make.graphics({ x: 0, y: 0 });
    cg.fillStyle(0x38bdf8, 0.35);
    cg.fillCircle(14, 14, 13);
    cg.fillStyle(0x7dd3fc, 1);
    cg.fillCircle(14, 14, 8);
    cg.lineStyle(2, 0xe0f2fe, 1);
    cg.strokeCircle(14, 14, 9);
    cg.generateTexture('gf-shard', 28, 28);
    cg.destroy();
  }

  private buildLevel() {
    const project = this.getProject();
    const w2d = project.world.world2d;
    if (!w2d) return;

    this.cameras.main.setBackgroundColor(w2d.skyTopColor || '#060919');
    this.physics.world.gravity.y = w2d.gravity || 1350;

    // Parallax twilight skyline
    for (let i = 0; i < 22; i++) {
      const bh = 100 + ((i * 59) % 160);
      const b = this.add.rectangle(i * 135 + 40, 560 - bh / 2, 92, bh, 0x0f172a, 0.65);
      b.setScrollFactor(0.25);
    }

    this.solidGroup = this.physics.add.staticGroup();
    this.hazardGroup = this.physics.add.staticGroup();
    this.collectibleGroup = this.physics.add.group({ allowGravity: false, immovable: true });
    this.movingPlatforms = [];

    const platforms = Array.isArray(w2d.platforms) ? w2d.platforms : [];
    const collectibles = Array.isArray(w2d.collectibles) ? w2d.collectibles : [];

    for (const plat of platforms) {
      if (plat.kind === 'hazard') {
        const hSprite = this.hazardGroup.create(
          plat.x + plat.w / 2,
          plat.y + plat.h / 2,
          'gf-hazard'
        ) as Phaser.Physics.Arcade.Sprite;
        hSprite.setDisplaySize(plat.w, plat.h);
        hSprite.refreshBody();
      } else if (plat.kind === 'moving') {
        const mImg = this.physics.add.image(
          plat.x + plat.w / 2,
          plat.y + plat.h / 2,
          'gf-plat-moving'
        );
        mImg.setDisplaySize(plat.w, plat.h);
        const body = mImg.body as Phaser.Physics.Arcade.Body;
        body.setAllowGravity(false);
        body.setImmovable(true);
        body.setSize(mImg.width, mImg.height);
        this.movingPlatforms.push({
          sprite: mImg,
          baseX: plat.x + plat.w / 2,
          phaseOffset: plat.x * 0.01,
        });
      } else {
        const sSprite = this.solidGroup.create(
          plat.x + plat.w / 2,
          plat.y + plat.h / 2,
          'gf-plat-solid'
        ) as Phaser.Physics.Arcade.Sprite;
        sSprite.setDisplaySize(plat.w, plat.h);
        sSprite.refreshBody();
      }
    }

    this.totalCollectibles = collectibles.length;
    this.collectedCount = 0;
    for (const c of collectibles) {
      const shard = this.collectibleGroup.create(c.x, c.y, 'gf-shard') as Phaser.Physics.Arcade.Sprite;
      shard.setData('value', c.value);
      this.tweens.add({
        targets: shard,
        y: c.y - 6,
        duration: 900,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.easeInOut',
      });
    }

    const sp = project.plan?.player?.spawnPosition || { x: 120, y: 240, z: 0 };
    this.player = this.physics.add.sprite(sp.x, sp.y, 'gf-player');
    this.player.setCollideWorldBounds(true);
    this.player.setDragX(950);
    this.player.setMaxVelocity(360, 950);

    this.physics.add.collider(this.player, this.solidGroup, () => {
      if (this.player.body?.blocked.down) {
        this.jumpsLeft = 2;
      }
    });

    for (const mp of this.movingPlatforms) {
      this.physics.add.collider(this.player, mp.sprite, () => {
        if (this.player.body?.blocked.down) {
          this.jumpsLeft = 2;
        }
      });
    }

    this.physics.add.overlap(this.player, this.hazardGroup, () => {
      if (this.time.now < this.invulnerableUntil) return;
      this.invulnerableUntil = this.time.now + 900;
      this.lives = Math.max(0, this.lives - 1);
      this.soundEngine.playImpact();
      if (this.lives === 0) {
        this.resetLevel();
      } else {
        this.player.setVelocityY(-360);
      }
    });

    this.physics.add.overlap(this.player, this.collectibleGroup, (_p, obj) => {
      const shard = obj as Phaser.Physics.Arcade.Sprite;
      const val = Number(shard.getData('value') || 100);
      shard.destroy();
      this.score += val;
      this.collectedCount += 1;
      this.soundEngine.playChime();
    });

    this.cameras.main.startFollow(this.player, true, 0.12, 0.12);
    this.score = 0;
    this.lives = 3;
    this.jumpsLeft = 2;
  }

  public triggerJump() {
    if (!this.player || !this.getPlaying()) return;
    if (this.player.body?.blocked.down) {
      this.jumpsLeft = 2;
    }
    if (this.jumpsLeft > 0) {
      this.player.setVelocityY(-540);
      this.jumpsLeft -= 1;
      this.soundEngine.playChime();
    }
  }

  public setSimulationPaused(paused: boolean) {
    if (!this.physics?.world) return;
    if (paused) this.physics.world.pause();
    else this.physics.world.resume();
  }

  public resetLevel() {
    if (!this.sceneReady || !this.scene) return;
    this.sceneReady = false;
    this.scene.restart();
  }

  public rebuildWorld() {
    if (!this.sceneReady || !this.textures || !this.make || !this.scene) return;
    this.sceneReady = false;
    this.generateTextures();
    this.scene.restart();
  }

  update(_time: number, delta: number) {
    if (!this.player || !this.getPlaying()) return;
    const dt = Math.min(0.05, delta / 1000);
    this.elapsed += dt;

    // Move kinematic moving platforms smoothly
    for (const mp of this.movingPlatforms) {
      const targetX = mp.baseX + Math.sin(this.elapsed * 1.8 + mp.phaseOffset) * 55;
      const body = mp.sprite.body as Phaser.Physics.Arcade.Body;
      const vx = (targetX - mp.sprite.x) / Math.max(0.008, dt);
      body.setVelocityX(vx);
    }

    const touch = this.getTouch();
    const moveLeft = Boolean(this.cursors?.left?.isDown || this.keyA?.isDown || touch.left);
    const moveRight = Boolean(this.cursors?.right?.isDown || this.keyD?.isDown || touch.right);

    if (moveRight) {
      this.player.setVelocityX(320);
      this.player.setFlipX(false);
    } else if (moveLeft) {
      this.player.setVelocityX(-320);
      this.player.setFlipX(true);
    }

    if (this.player.body?.blocked.down) {
      this.jumpsLeft = 2;
    }

    const jumpJustPressed =
      (this.cursors?.up && Phaser.Input.Keyboard.JustDown(this.cursors.up)) ||
      (this.keyW && Phaser.Input.Keyboard.JustDown(this.keyW)) ||
      (this.keySpace && Phaser.Input.Keyboard.JustDown(this.keySpace));
    if (jumpJustPressed) {
      this.soundEngine.unlock();
      this.triggerJump();
    }

    if (this.keyR && Phaser.Input.Keyboard.JustDown(this.keyR)) {
      this.resetLevel();
      return;
    }

    // Pit fall recovery
    if (this.player.y > 640) {
      this.lives = Math.max(0, this.lives - 1);
      this.soundEngine.playImpact();
      if (this.lives === 0) {
        this.resetLevel();
        return;
      }
      const sp = this.getProject().plan.player.spawnPosition || { x: 120, y: 240, z: 0 };
      this.player.setPosition(Math.max(sp.x, this.player.x - 120), 140);
      this.player.setVelocity(0, 0);
    }

    this.telemetryTimer += dt;
    if (this.telemetryTimer >= 0.12) {
      this.telemetryTimer = 0;
      const vx = Math.abs(this.player.body?.velocity.x || 0);
      this.emitTelemetry({
        score: this.score,
        lives: this.lives,
        speed: Math.round(vx),
        collected: this.collectedCount,
        totalCollectibles: this.totalCollectibles,
        fps: Math.round(this.game.loop.actualFps || 60),
      });
    }
  }
}
