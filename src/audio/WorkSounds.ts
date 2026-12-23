import * as THREE from 'three/webgpu';
import { RenderStateWorldAdapter } from '@/engine/workers/RenderStateAdapter';
import { AudioManager } from './AudioManager';

interface Position {
  x: number;
  y: number;
}

interface Worker {
  faction: string;
  isMining: boolean;
  isRepairing: boolean;
}

interface Site {
  faction: string;
  state: string;
}

const INTERVAL_MS = 420;
/** Meters from the middle of the screen in which work can be heard. */
const EARSHOT = 26;

const BUILDING_SOUNDS: Record<string, string> = {
  dominion: 'work_weld',
  synthesis: 'work_warp',
  swarm: 'work_grow',
};

/**
 * The sounds of a base at work: drills at the minerals, welding at a construction
 * site. Now and then one of those near the middle of the screen makes a sound, so
 * that a busy base sounds busy without a hundred sounds at once.
 */
export class WorkSounds {
  private readonly position = new THREE.Vector3();
  private lastTime = 0;
  private isMiningNext = false;

  public update(focus: Position): void {
    const now = performance.now();
    if (now - this.lastTime < INTERVAL_MS) return;
    this.lastTime = now + Math.random() * INTERVAL_MS * 0.6;
    // Takes turns, so that one cannot drown out the other
    this.isMiningNext = !this.isMiningNext;
    if (this.isMiningNext) this.playWorker(focus);
    else this.playSite(focus);
  }

  private playWorker(focus: Position): void {
    const work: Array<{ sound: string; at: Position }> = [];
    for (const entity of RenderStateWorldAdapter.getInstance().getEntitiesWith('Unit')) {
      const at = entity.get<Position>('Transform');
      const worker = entity.get<Worker>('Unit');
      if (!at || !worker || !isNear(at, focus)) continue;
      if (worker.isMining) work.push({ sound: `mine_${worker.faction}`, at });
      else if (worker.isRepairing) work.push({ sound: 'work_repair', at });
    }
    this.playOne(work);
  }

  private playSite(focus: Position): void {
    const work: Array<{ sound: string; at: Position }> = [];
    for (const entity of RenderStateWorldAdapter.getInstance().getEntitiesWith('Building')) {
      const at = entity.get<Position>('Transform');
      const site = entity.get<Site>('Building');
      if (!at || !site || site.state !== 'constructing' || !isNear(at, focus)) continue;
      work.push({ sound: BUILDING_SOUNDS[site.faction], at });
    }
    this.playOne(work);
  }

  private playOne(work: ReadonlyArray<{ sound: string; at: Position }>): void {
    if (work.length === 0) return;
    const { sound, at } = work[Math.floor(Math.random() * work.length)];
    if (!RenderStateWorldAdapter.getInstance().isVisible(at.x, at.y)) return;
    AudioManager.playAt(sound, this.position.set(at.x, 0, at.y));
  }
}

function isNear(a: Position, b: Position): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) < EARSHOT;
}
