import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import { CALM_SHORE, getSwell, type Swell } from './swell';

/** Cells of the picture of what moves the water, and their size in meters. */
const CELLS = 288;
const CELL = 0.5;
export const FIELD_SIZE = CELLS * CELL;
/** The picture follows the view in steps, because its cells have to stay where they are. */
const STEP = 16;
const STEP_SECONDS = 1 / 30;
const MOST_STEPS = 3;
/** Share of the difference to its neighbors that a cell makes up for in a step. */
const STIFFNESS = 0.07;
const DAMPING = 0.982;
/** Of ripples, in meters. More does not fit into the picture. */
export const MOST_RIPPLE = 0.5;
const FOAM_FADE = 0.0045;
/** Nobody has to calculate still water. In seconds. */
const REST_SECONDS = 12;

/** Something that lies in the water. */
export interface Hull {
  x: number;
  y: number;
  heading: number;
  length: number;
  width: number;
  /** In meters per second. */
  speed: number;
}

/**
 * WaterSurface - How the water moves: swell everywhere, and around the view also what
 * ships, shots and explosions do to it.
 *
 * Ripples run by themselves: every cell is pulled towards its neighbors, which is all it
 * takes for wakes to spread and to be thrown back by the shore.
 */
export class WaterSurface {
  /** Height in red and green, foam in blue, and what a hull covers in alpha. */
  public readonly texture: THREE.DataTexture;
  /** In seconds. */
  public readonly uTime = uniform(0);
  /** Where on the map the picture begins. */
  public readonly uOrigin = uniform(new THREE.Vector2());

  private readonly heights = new Float32Array(CELLS * CELLS);
  private readonly speeds = new Float32Array(CELLS * CELLS);
  private readonly foam = new Float32Array(CELLS * CELLS);
  private readonly cover = new Float32Array(CELLS * CELLS);
  private readonly isOpen = new Uint8Array(CELLS * CELLS);
  private readonly pixels = new Uint8Array(CELLS * CELLS * 4);
  private readonly swell: Swell = { height: 0, slopeX: 0, slopeY: 0 };
  private hulls: Hull[] = [];
  private originX = NaN;
  private originY = NaN;
  private left = 0;
  private restless = 0;
  private isDetailed = true;

  constructor(
    private readonly width: number,
    private readonly height: number,
    /** From every corner of the grid to the closest shore, 0 on land. */
    private readonly shore: Float32Array,
    /** Things that stand in the water. */
    private readonly rocks: readonly { x: number; y: number; radius: number }[]
  ) {
    this.texture = new THREE.DataTexture(this.pixels, CELLS, CELLS, THREE.RGBAFormat);
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.moveTo(0, 0);
  }

  /** Without details there is only the swell. */
  public setDetail(isDetailed: boolean): void {
    this.isDetailed = isDetailed;
  }

  /** In meters, 0 on land. */
  public getShoreDistance(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 0;
    const [left, top] = [Math.floor(x), Math.floor(y)];
    const [fx, fy] = [x - left, y - top];
    const stride = this.width + 1;
    const at = top * stride + left;
    const { shore } = this;
    const upper = shore[at] * (1 - fx) + shore[at + 1] * fx;
    const lower = shore[at + stride] * (1 - fx) + shore[at + stride + 1] * fx;
    return upper * (1 - fy) + lower * fy;
  }

  public isWater(x: number, y: number): boolean {
    return this.getShoreDistance(x, y) > 0.3;
  }

  /** How the swell lifts and tilts something at a place. The result is used again. */
  public getSwell(x: number, y: number): Readonly<Swell> {
    const share = Math.min(1, this.getShoreDistance(x, y) / CALM_SHORE);
    return getSwell(x, y, this.uTime.value, share, this.swell);
  }

  /** Tell every frame what lies in the water. */
  public setHulls(hulls: Hull[]): void {
    this.hulls = hulls;
    if (hulls.length > 0) this.restless = REST_SECONDS;
  }

  /** Something falls in. `radius` is in meters. */
  public splash(x: number, y: number, radius: number): void {
    this.restless = REST_SECONDS;
    const reach = Math.max(1, radius);
    this.stamp(x, y, reach * 1.3, (index, away) => {
      const share = away / 1.3;
      // Pushed down in the middle and up around it
      this.speeds[index] += (share < 0.6 ? -0.1 : 0.09) * Math.min(1.6, reach) * (1 - away);
      this.foam[index] = Math.max(this.foam[index], (1 - away * away) * 0.95);
    });
  }

  /** `x` and `y` are where the view is. */
  public update(deltaSeconds: number, x: number, y: number): void {
    this.uTime.value += deltaSeconds;
    if (!this.isDetailed) return;
    this.restless -= deltaSeconds;
    if (this.restless <= 0) return;
    const wantedX = Math.round((x - FIELD_SIZE / 2) / STEP) * STEP;
    const wantedY = Math.round((y - FIELD_SIZE / 2) / STEP) * STEP;
    if (wantedX !== this.originX || wantedY !== this.originY) this.moveTo(wantedX, wantedY);
    this.left += deltaSeconds;
    let steps = 0;
    for (; this.left >= STEP_SECONDS && steps < MOST_STEPS; steps++) {
      this.left -= STEP_SECONDS;
      this.disturb();
      this.spread();
    }
    if (steps === MOST_STEPS) this.left = 0;
    if (steps > 0) this.paint();
  }

  /** Keeps what the old and the new place have in common. */
  private moveTo(x: number, y: number): void {
    const [dx, dy] = [(x - this.originX) / CELL, (y - this.originY) / CELL];
    const isFar = !(Math.abs(dx) < CELLS && Math.abs(dy) < CELLS);
    for (const values of [this.heights, this.speeds, this.foam]) {
      const old = isFar ? null : values.slice();
      values.fill(0);
      if (!old) continue;
      const [first, last] = [Math.max(0, -dx), Math.min(CELLS, CELLS - dx)];
      for (let row = Math.max(0, -dy); row < Math.min(CELLS, CELLS - dy); row++) {
        const from = (row + dy) * CELLS + dx;
        values.set(old.subarray(from + first, from + last), row * CELLS + first);
      }
    }
    this.originX = x;
    this.originY = y;
    this.uOrigin.value.set(x, y);
    for (let row = 0; row < CELLS; row++) {
      for (let column = 0; column < CELLS; column++) {
        const isEdge = row === 0 || column === 0 || row === CELLS - 1 || column === CELLS - 1;
        const isWet =
          this.getShoreDistance(x + (column + 0.5) * CELL, y + (row + 0.5) * CELL) > 0.2;
        this.isOpen[row * CELLS + column] = isWet && !isEdge ? 1 : 0;
      }
    }
    for (const rock of this.rocks) {
      this.stamp(rock.x, rock.y, rock.radius * 0.8, (index) => (this.isOpen[index] = 0));
    }
  }

  /** Calls back for every cell within a circle, with how far out it is, 0-1. */
  private stamp(
    x: number,
    y: number,
    radius: number,
    change: (index: number, away: number) => void
  ): void {
    const [cx, cy] = [(x - this.originX) / CELL - 0.5, (y - this.originY) / CELL - 0.5];
    const reach = radius / CELL;
    for (let row = Math.ceil(cy - reach); row <= cy + reach; row++) {
      if (row < 0 || row >= CELLS) continue;
      for (let column = Math.ceil(cx - reach); column <= cx + reach; column++) {
        if (column < 0 || column >= CELLS) continue;
        const away = Math.hypot(column - cx, row - cy) / reach;
        if (away <= 1) change(row * CELLS + column, away);
      }
    }
  }

  /** Ships push the water aside at the bow, and it falls in behind them. */
  private disturb(): void {
    this.cover.fill(0);
    const { speeds, foam, cover } = this;
    const time = this.uTime.value;
    this.hulls.forEach(({ x, y, heading, length, width, speed }, number) => {
      const [ax, ay] = [Math.cos(heading), -Math.sin(heading)];
      const [halfLength, halfWidth] = [length * 0.46, width * 0.42];
      const pace = Math.min(1, speed / 4);
      const rock = Math.sin(time * 1.7 + number * 2.4) * 0.0035;
      const reach = halfLength * 1.35 + 0.8;
      const [cx, cy] = [x - this.originX - CELL / 2, y - this.originY - CELL / 2];
      this.stamp(x, y, reach, (index) => {
        const column = index % CELLS;
        const [dx, dy] = [column * CELL - cx, ((index - column) / CELLS) * CELL - cy];
        const along = (dx * ax + dy * ay) / halfLength;
        const across = Math.abs(dx * ay - dy * ax) / halfWidth;
        // Pointed at the bow and wide at the stern
        const beam = along > 0 ? Math.sqrt(Math.max(0.02, 1 - along * along)) : 1;
        const out = Math.max(Math.abs(along), across / beam);
        if (out < 1.25) cover[index] = Math.max(cover[index], Math.min(1, (1.25 - out) * 3));
        if (out < 1.05) speeds[index] += along * (1 - across * 0.4) * pace * 0.03 + rock;
        if (out > 0.75 && out < 1.3) {
          const bow = along > 0.35 ? pace * 0.16 : pace * 0.05;
          foam[index] = Math.min(1, Math.max(foam[index], 0.3) + bow);
        }
        if (along < -0.85 && along > -1.35 && across < 0.8) {
          foam[index] = Math.min(1, foam[index] + pace * 0.22);
        }
      });
    });
  }

  private spread(): void {
    const { heights, speeds, foam, isOpen } = this;
    for (let row = 1; row < CELLS - 1; row++) {
      const start = row * CELLS;
      for (let i = start + 1; i < start + CELLS - 1; i++) {
        if (isOpen[i] === 0) continue;
        const around = heights[i - 1] + heights[i + 1] + heights[i - CELLS] + heights[i + CELLS];
        speeds[i] = (speeds[i] + (around - heights[i] * 4) * STIFFNESS) * DAMPING;
      }
    }
    for (let i = 0; i < heights.length; i++) {
      if (isOpen[i] === 0) continue;
      heights[i] += speeds[i];
      if (foam[i] > 0) foam[i] = Math.max(0, foam[i] * 0.987 - FOAM_FADE);
    }
  }

  private paint(): void {
    const { heights, foam, cover, pixels } = this;
    for (let i = 0; i < heights.length; i++) {
      // In two bytes, or the waves would have steps
      const height = Math.min(1, Math.max(0, heights[i] / (2 * MOST_RIPPLE) + 0.5)) * 65535;
      const high = height >> 8;
      pixels[i * 4] = high;
      pixels[i * 4 + 1] = height - high * 256;
      pixels[i * 4 + 2] = foam[i] * 255;
      pixels[i * 4 + 3] = cover[i] * 255;
    }
    this.texture.needsUpdate = true;
  }

  public dispose(): void {
    this.texture.dispose();
  }
}
