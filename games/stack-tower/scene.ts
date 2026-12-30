import type {
  AuthoritySnapshot,
  StackTowerBlockSnapshot,
  TowerBlock,
  TowerPlacement,
  TowerSnapshot,
} from "@derasarium/shared";
import { BLOCK_HEIGHT, PERFECT_PULSE_DURATION_TICKS, VIRTUAL_HEIGHT, VIRTUAL_WIDTH } from "./constants";
import {
  ATMOSPHERE_LEVELS,
  CAMERA_Y,
  HOVER,
  SLAB,
  TERRACE_WIDTH,
  TowerBackdrop,
  clamp,
  project,
  slabY,
  smooth,
  type View,
} from "./scene-art";
import { drawFallback } from "./scene-canvas";
import { STORED_LEVELS, TowerWorld, type SceneFrame, type Storey } from "./tower-world";

type Cut = { block: TowerBlock; time: number; axis: "x" | "z"; side: number };
type Position = { blocks: TowerBlock[]; active?: TowerBlock; tick: number };

function installCanvas(canvas: HTMLCanvasElement, host: HTMLElement): void {
  canvas.setAttribute("aria-hidden", "true");
  Object.assign(canvas.style, {
    position: "absolute",
    inset: "0",
    width: "100%",
    height: "100%",
    pointerEvents: "none",
  });
  host.appendChild(canvas);
}

function makeWorld(host: HTMLElement): TowerWorld | undefined {
  const canvas = document.createElement("canvas");
  try {
    const context = canvas.getContext("webgl2", { alpha: true, antialias: true, powerPreference: "low-power" });
    if (!context) return;
    const world = new TowerWorld(canvas, context);
    installCanvas(canvas, host);
    return world;
  } catch {
    canvas.remove();
    return;
  }
}

function cutFloor({ block: b, axis, time, side }: Cut): Storey {
  const drift = side * time * (62 + 18 * time);
  const roll = side * time * 2.35;
  return {
    block: { ...b, [axis]: b[axis] + drift },
    y: slabY(b.level) + HOVER - 580 * time ** 2,
    part: 2,
    rotation: [axis === "z" ? roll : time * 0.48, time * 0.42, axis === "x" ? -roll : time * 0.48],
  };
}

function classicBlock(b: StackTowerBlockSnapshot): TowerBlock {
  return { level: b.level, x: b.x + b.width / 2 - VIRTUAL_WIDTH / 2, w: b.width, z: 0, d: 220 };
}

export class TowerScene {
  private readonly backdrop = new TowerBackdrop();
  private readonly canvas = document.createElement("canvas");
  private readonly context = this.canvas.getContext("2d", { alpha: false });
  private readonly world?: TowerWorld;
  private readonly blocks: TowerBlock[] = [];
  private readonly cuts: Cut[] = [];
  private readonly v: View = {
    x: 0,
    y: 0,
    z: 0,
    width: 0,
    height: 0,
    scale: 1,
    sin: Math.SQRT1_2,
    cos: Math.SQRT1_2,
    perspective: 0,
  };
  private lastFrame = 0;
  private effect?: TowerPlacement;
  private age = 1;
  private seconds = 0;
  private altitude = 0;
  private lastTick = -1;
  private dpr = 1;
  private marker?: HTMLDivElement;
  private readonly host: HTMLElement;

  constructor(host: HTMLElement) {
    this.host = host;
    installCanvas(this.canvas, host);
    this.world = makeWorld(host);
  }

  draw(state: TowerSnapshot, reduced: boolean, outro: number, bestHeight: number): void {
    this.paint(
      { blocks: state.blocks, active: state.over ? undefined : state.active, tick: state.tick },
      reduced,
      outro,
      bestHeight,
      state.last,
    );
  }

  // Classic is a single horizontal lane. Convert left edges to centres once,
  // with no prediction, rounding, simulation or changes to the input snapshot.
  drawClassic(ctx: CanvasRenderingContext2D, state: AuthoritySnapshot, reduced: boolean): boolean {
    if (!state.tower?.length || !this.context) return false;
    this.paint(
      {
        blocks: state.tower.map(classicBlock),
        active: !state.gameOver && state.activeBlock ? classicBlock(state.activeBlock) : undefined,
        tick: state.tickCount,
      },
      reduced,
      0,
      0,
      undefined,
      state,
    );
    ctx.save();
    ctx.setTransform(ctx.canvas.width / VIRTUAL_WIDTH, 0, 0, ctx.canvas.height / VIRTUAL_HEIGHT, 0, 0);
    ctx.drawImage(this.canvas, 0, 0, VIRTUAL_WIDTH, VIRTUAL_HEIGHT);
    // Keep the original drop guides visible even at Classic's six-unit minimum.
    const target = state.tower.at(-1)!;
    if (!state.gameOver && state.activeBlock) {
      const b = classicBlock(target);
      const [, bottom] = project(this.v, b.x, slabY(b.level) + SLAB / 2, b.d / 2);
      const [, upper] = project(this.v, b.x, slabY(state.activeBlock.level) + HOVER + SLAB / 2, -b.d / 2);
      ctx.save();
      ctx.strokeStyle = "#fff5d7b0";
      ctx.lineWidth = 1.3;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      for (const edge of [b.x - b.w / 2, b.x + b.w / 2]) {
        const x = VIRTUAL_WIDTH / 2 + edge * this.v.scale;
        ctx.moveTo(x, upper - 14);
        ctx.lineTo(x, bottom);
      }
      ctx.stroke();
      ctx.restore();
    }
    if (this.world && !this.world.lost) ctx.drawImage(this.world.canvas, 0, 0, VIRTUAL_WIDTH, VIRTUAL_HEIGHT);
    ctx.fillStyle = "#06141cce";
    ctx.beginPath();
    ctx.roundRect(22, 20, 385, 62, 12);
    ctx.fill();
    ctx.font = "bold 24px system-ui";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fffaf0";
    ctx.fillText(`Score  ${state.score.toLocaleString("en-US")}`, 44, 50);
    ctx.fillStyle = "#ffd797";
    ctx.fillText(`Floors  ${state.blocksPlaced ?? 0}`, 245, 50);
    if (state.perfectStreak) {
      ctx.fillStyle = "#06141cce";
      ctx.beginPath();
      ctx.roundRect(VIRTUAL_WIDTH - 248, 20, 226, 62, 12);
      ctx.fill();
      ctx.fillStyle = "#92ffdb";
      ctx.textAlign = "center";
      ctx.fillText(`Perfect ×${state.perfectStreak}`, VIRTUAL_WIDTH - 135, 50);
    }
    ctx.restore();
    return true;
  }

  private paint(
    state: Position,
    reduced: boolean,
    outro: number,
    best: number,
    last?: TowerPlacement,
    classic?: AuthoritySnapshot,
  ): void {
    const top = state.blocks.at(-1);
    if (!top) return;
    const width = classic ? VIRTUAL_WIDTH : this.host.clientWidth;
    const height = classic ? VIRTUAL_HEIGHT : this.host.clientHeight;
    if (width < 1 || height < 1) return;
    const now = performance.now();
    const dt = Math.min(0.065, (now - (this.lastFrame || now)) / 1000);
    this.lastFrame = now;
    const pixels = this.world && !classic ? 3840 * 2160 : 3400000;
    const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(pixels / (width * height)));
    const v = this.v;
    const resized = width !== v.width || height !== v.height || dpr !== this.dpr;
    if (resized) {
      v.width = width;
      v.height = height;
      this.dpr = dpr;
      this.canvas.width = Math.max(1, Math.floor(width * dpr));
      this.canvas.height = Math.max(1, Math.floor(height * dpr));
      this.world?.resize(width, height, dpr);
    }

    const previous = this.blocks.at(-1);
    const reset =
      !previous ||
      state.tick < this.lastTick ||
      top.level < previous.level ||
      top.level > previous.level + state.blocks.length;
    if (reset) {
      this.seconds = 0;
      this.blocks.length = this.cuts.length = 0;
      this.effect = undefined;
    }
    if (!reduced) this.seconds += dt;
    this.lastTick = state.tick;
    // Keep history below the snapshot's sliding window for the final pullback.
    // A corrected or rejoined frame always replaces the window in full.
    if (this.blocks.length) {
      this.blocks.length = clamp(state.blocks[0].level - this.blocks[0].level, 0, this.blocks.length);
    }
    this.blocks.push(...state.blocks);
    if (this.blocks.length > STORED_LEVELS) this.blocks.splice(0, this.blocks.length - STORED_LEVELS);

    if (last && (this.effect?.block.level !== last.block.level || this.effect.grade !== last.grade)) {
      this.effect = last;
      this.age = reset ? 1 : 0;
      const trim = last.trim ?? (last.grade === "miss" ? last.block : undefined);
      if (trim && !reduced && !reset) {
        if (this.cuts.length >= 8) this.cuts.shift();
        this.cuts.push({ block: trim, time: 0, axis: last.axis, side: Math.sign(last.offset) || 1 });
      }
    } else this.age += dt;
    for (const cut of this.cuts) cut.time += dt;
    while (this.cuts[0]?.time > 1.3) this.cuts.shift();

    const follow = reduced || reset || resized ? 1 : 1 - Math.exp(-dt * 9.5);
    const pullback = reduced ? 0 : 1 - (1 - clamp(outro)) ** 3;
    const oldest = this.blocks[0];
    const stackHeight = Math.min(top.level - oldest.level, 61) * SLAB;
    const size = (top.w + top.d) / 2;
    // Fit either approach. In portrait, track the outer ends of the lane so
    // that the tower can fill more of the screen. Stay still near alignment.
    v.perspective = !classic && this.world && !this.world.lost ? 1 / 1950 : 0;
    const span =
      ((size + Math.min(300, Math.max(top.w, top.d) + 36)) * Math.SQRT2) / (1 - v.perspective * 222) + 35;
    const portrait = classic ? 0 : 1 - smooth(0.68, 1.42, width / height);
    const tight = reduced ? 0 : portrait * 0.155;
    const base = classic
      ? Math.min(width / 940, height / 535)
      : Math.min(width / Math.max(350, span * (1 - tight)), height / (345 + size * 0.78));
    const wide = Math.min(base * 0.72, (height * 0.62) / Math.max(540, stackHeight * CAMERA_Y + 260));
    const targetY =
      slabY(top.level) + (height * (0.089 - portrait * 0.057)) / base - stackHeight * 0.48 * pullback;
    let track = 0;
    if (tight && state.active) {
      const dx = state.active.x - top.x,
        dz = state.active.z - top.z;
      const depth = (dx + dz) * Math.SQRT1_2;
      const margin = ((width * 0.45) / base) * (1 - depth * v.perspective);
      const extent = (Math.abs(dx - dz) + size) * Math.SQRT1_2;
      track = Math.sign(dx - dz) * Math.max(0, extent - margin) * Math.SQRT1_2;
    }
    v.scale += (base + (wide - base) * pullback - v.scale) * follow;
    v.x += ((classic ? 0 : top.x + track + (oldest.x - top.x) * 0.4 * pullback) - v.x) * follow;
    v.y += (targetY - v.y) * follow;
    v.z += (top.z - track + (oldest.z - top.z) * 0.4 * pullback - v.z) * follow;
    v.sin = classic ? 0 : Math.SQRT1_2;
    v.cos = classic ? 1 : Math.SQRT1_2;
    // On an axis switch the new floor can arrive ahead of the camera spring.
    // Keep both extremities inside the lens without changing the block.
    if (!classic && state.active) {
      const b = state.active;
      for (const sign of [-1, 1]) {
        const dx = b.x + (sign * b.w) / 2 - v.x;
        const dz = b.z - (sign * b.d) / 2 - v.z;
        const limit = (width * 0.486 * (1 - (dx + dz) * v.sin * v.perspective)) / v.scale;
        const shift = sign * Math.max(0, sign * (dx - dz) * v.sin - limit) * v.cos;
        v.x += shift;
        v.z -= shift;
      }
    }
    this.altitude += (top.level - this.altitude) * follow;

    const floors: Storey[] = [];
    const first = Math.max(
      top.level - STORED_LEVELS + 1,
      Math.floor((v.y - ((height * 0.5) / v.scale + 175) / CAMERA_Y) / SLAB),
    );
    for (let level = first; level < 0; level++) {
      const side = level === -1 ? TERRACE_WIDTH : 370;
      floors.push({
        block: { level, x: 0, z: 0, w: side, d: side },
        y: slabY(level),
        part: level === -1 ? 3 : 0,
      });
    }
    const landing =
      !reduced && last && last.grade !== "miss" ? HOVER * Math.max(0, 1 - (this.age / 0.102) ** 2) : 0;
    for (const b of this.blocks) {
      if (b.level >= first)
        floors.push({ block: b, part: 0, y: slabY(b.level) + (b.level === top.level ? landing : 0) });
    }
    const lift: Storey | undefined = state.active && {
      block: state.active,
      y: slabY(state.active.level) + HOVER + landing,
      part: 1,
    };
    if (lift) floors.push(lift);
    if (!reduced && pullback < 0.86) {
      for (const cut of this.cuts) floors.push(cutFloor(cut));
      for (const p of classic?.fallingPieces?.slice(-8) ?? []) {
        const b = classicBlock({ ...p, level: Math.round(p.y / BLOCK_HEIGHT) });
        floors.push({
          block: b,
          part: 2,
          y: slabY(p.y / BLOCK_HEIGHT),
          rotation: [0, 0, Math.sign(p.vx) * (p.alpha - 1)],
        });
      }
    }

    const milestone = ATMOSPHERE_LEVELS.some((level) => level === top.level && level > 0);
    let contact =
      last && last.grade !== "miss" && (last.grade === "perfect" || milestone) ? this.age - 0.102 : -1;
    if (classic?.perfectPulseTicks) contact = (PERFECT_PULSE_DURATION_TICKS - classic.perfectPulseTicks) / 60;
    const frame: SceneFrame = {
      view: v,
      floors,
      top,
      lift,
      milestone,
      contact: reduced ? -1 : contact,
      altitude: this.altitude,
      seconds: reduced || classic ? -1 : this.seconds,
    };
    const fallback = !this.world || this.world.lost;
    if (this.context) {
      this.backdrop.draw(this.context, v, this.altitude, dpr, fallback);
      if (fallback) drawFallback(this.context, frame, dpr);
    }
    if (!fallback) this.world?.draw(frame);
    if (!classic) this.record(top, lift ? best : 0);
  }

  private record(top: TowerBlock, best: number): void {
    const v = this.v;
    const [, y] = project(v, top.x, slabY(best) + SLAB / 2, top.z);
    if (best <= top.level || best > top.level + 7 || y < 0.19 * v.height) {
      if (this.marker) this.marker.hidden = true;
      return;
    }
    if (!this.marker) {
      this.marker = document.createElement("div");
      this.marker.setAttribute("aria-hidden", "true");
      Object.assign(this.marker.style, {
        position: "absolute",
        left: "6%",
        right: "6%",
        height: "1px",
        background: "repeating-linear-gradient(90deg,#ffe3ab96 0 5px,transparent 5px 12px)",
        pointerEvents: "none",
      });
      this.host.insertBefore(this.marker, this.world?.canvas ?? null);
    }
    this.marker.hidden = false;
    this.marker.style.top = `${y}px`;
  }

  dispose(): void {
    this.world?.dispose();
    this.canvas.remove();
    this.marker?.remove();
  }
}
