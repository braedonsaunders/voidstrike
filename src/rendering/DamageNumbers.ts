import { DEFAULT_ALTITUDE, getAltitude, getModelSize } from '@/data/models';
import type { EventBus } from '@/engine/core/EventBus';
import { getPlayerColor } from '@/store/gameSetupStore';
import { getPilotedId, isPiloting } from '@/store/pilotStore';
import { getDisplayFont } from '@/utils/fonts';
import type { RTSCamera } from './Camera';

/** Hits on the same target within this time are added up. */
const MERGE_SECONDS = 0.4;
const LIFE_SECONDS = 0.8;
const FADE_SECONDS = 0.3;
/** How far numbers rise, in pixels. */
const RISE = 36;
/** Meters above the head of whoever was hit. */
const GAP = 1.2;
const MAX_NUMBERS = 60;
const HEAVY_DAMAGE = 50;
const MISS_COLOR = '#a8a8b0';

interface FloatingText {
  text: string;
  damage: number;
  color: string;
  isStrong: boolean;
  x: number;
  y: number;
  height: number;
  /** Seconds since the last hit. */
  age: number;
  drift: number;
}

interface DamageEvent {
  attackerEntityId?: number;
  targetId: number;
  damage: number;
  targetPos: { x: number; y: number };
  targetHeight?: number;
  isKillingBlow?: boolean;
  targetIsFlying?: boolean;
  targetUnitType?: string;
  targetPlayerId?: string;
}

/**
 * DamageNumbers - Shows how much damage was dealt above whoever took it. Drawn on
 * a canvas of its own, to be sharp at any resolution of the 3D view. The canvas
 * is only there while it has something to show.
 */
export class DamageNumbers {
  private readonly canvas = document.createElement('canvas');
  private readonly context = this.canvas.getContext('2d')!;
  /** By target, or a unique negative number for misses. */
  private readonly texts = new Map<number, FloatingText>();
  private readonly unsubscribers: (() => void)[];
  private readonly font = getDisplayFont();
  private missCount = 0;

  constructor(
    eventBus: EventBus,
    private readonly container: HTMLElement,
    private readonly camera: RTSCamera,
    private readonly getHeightAt: (x: number, y: number) => number
  ) {
    this.canvas.className = 'pointer-events-none absolute inset-0 z-10 h-full w-full';
    this.canvas.hidden = true;
    container.append(this.canvas);
    this.unsubscribers = [
      eventBus.on<DamageEvent>('damage:dealt', (event) => this.addDamage(event)),
      eventBus.on<{ targetPos: { x: number; y: number } }>('combat:miss', ({ targetPos }) =>
        this.addMiss(targetPos)
      ),
      eventBus.on<{ entityId?: number }>('unit:died', ({ entityId }) => {
        const text = entityId !== undefined && this.texts.get(entityId);
        if (text) text.isStrong = true;
      }),
    ];
  }

  private addDamage(event: DamageEvent): void {
    // In the middle of a battle, everybody else's would be in the way
    if (isPiloting() && event.attackerEntityId !== getPilotedId()) return;
    const { targetId, targetPos, targetUnitType, targetPlayerId = 'unknown' } = event;
    const previous = this.texts.get(targetId);
    const isSameFight = previous !== undefined && previous.age < MERGE_SECONDS;
    if (!previous && this.texts.size >= MAX_NUMBERS) return;

    const damage = event.damage + (isSameFight ? previous.damage : 0);
    const size = targetUnitType ? getModelSize(targetUnitType).height : (event.targetHeight ?? 2);
    const altitude = targetUnitType ? getAltitude(targetUnitType) : DEFAULT_ALTITUDE;
    const ground = this.getHeightAt(targetPos.x, targetPos.y);
    this.texts.set(targetId, {
      text: String(Math.round(damage)),
      damage,
      color: `#${getPlayerColor(targetPlayerId).toString(16).padStart(6, '0')}`,
      isStrong: Boolean(event.isKillingBlow) || damage >= HEAVY_DAMAGE,
      x: targetPos.x,
      y: targetPos.y,
      height: ground + (event.targetIsFlying ? altitude : 0) + size + GAP,
      age: 0,
      drift: isSameFight ? previous.drift : (Math.random() - 0.5) * 16,
    });
  }

  private addMiss({ x, y }: { x: number; y: number }): void {
    if (this.texts.size >= MAX_NUMBERS) return;
    this.texts.set(--this.missCount, {
      text: 'MISS',
      damage: 0,
      color: MISS_COLOR,
      isStrong: false,
      x,
      y,
      height: this.getHeightAt(x, y) + 2 + GAP,
      age: 0,
      drift: 0,
    });
  }

  public update(deltaSeconds: number): void {
    const { canvas, context, texts } = this;
    canvas.hidden = texts.size === 0;
    if (canvas.hidden) return;

    const { clientWidth, clientHeight } = this.container;
    const density = window.devicePixelRatio;
    const width = Math.round(clientWidth * density);
    const height = Math.round(clientHeight * density);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    } else {
      context.resetTransform();
      context.clearRect(0, 0, width, height);
    }

    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.lineJoin = 'round';
    context.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    for (const [id, text] of texts) {
      text.age += deltaSeconds;
      if (text.age >= LIFE_SECONDS) texts.delete(id);
      else this.draw(text, density);
    }
  }

  private draw(text: FloatingText, density: number): void {
    const { context } = this;
    const place = this.camera.worldToScreen(text.x, text.y, text.height);
    if (!place) return;
    const progress = text.age / LIFE_SECONDS;
    const rise = RISE * (1 - (1 - progress) ** 3);
    const pop = 1 + 0.45 * Math.exp(-text.age * 16);
    const scale = density * pop;
    context.setTransform(
      scale,
      0,
      0,
      scale,
      (place.x + text.drift * progress) * density,
      (place.y - rise) * density
    );
    context.globalAlpha = Math.min(1, (LIFE_SECONDS - text.age) / FADE_SECONDS);
    context.font = `700 ${text.isStrong ? 17 : 12}px ${this.font}`;
    context.lineWidth = 3.5;
    context.strokeText(text.text, 0, 0);
    // Players' colors can be dark, so mix in white
    context.fillStyle = `color-mix(in srgb, ${text.color} 55%, white)`;
    context.fillText(text.text, 0, 0);
  }

  public dispose(): void {
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.canvas.remove();
  }
}
