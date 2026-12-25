import { useEffect, useRef } from 'react';
import { pilotReadout, usePilotStore } from '@/store/pilotStore';
import { getAccent } from './accents';

/** Side of the picture, in pixels. */
const SIZE = 460;
const HIT_MS = 220;
const KILL_MS = 520;
const BLOW_MS = 1300;
const BLOW_RADIUS = 172;
const SWING_MS = 260;

const ENEMY = '#ff4d3d';
const FAR = '#ffb45c';
const FRIEND = '#5dff9b';
const GOLD = '#ffd24a';
const WEAK_MS = 420;
const PARRY_MS = 480;
/** Middle of the arc that shows how well it goes. */
const FOCUS_RADIUS = 46;

/**
 * The path again, wide and faint. Never use `shadowBlur` here: with every frame, it makes the
 * whole picture come up to a second late, because the browser blurs on the graphics card, too.
 */
function strokeGlow(context: CanvasRenderingContext2D, width: number, strength: number): void {
  const { globalAlpha, lineWidth } = context;
  for (const [reach, share] of [
    [1, 0.1],
    [0.55, 0.16],
    [0.25, 0.24],
  ]) {
    context.lineWidth = lineWidth + width * reach;
    context.globalAlpha = globalAlpha * share * strength;
    context.stroke();
  }
  context.globalAlpha = globalAlpha;
  context.lineWidth = lineWidth;
}

function line(
  context: CanvasRenderingContext2D,
  [x1, y1]: readonly [number, number],
  [x2, y2]: readonly [number, number]
): void {
  context.beginPath();
  context.moveTo(x1, y1);
  context.lineTo(x2, y2);
  context.stroke();
}

/** Three claws tear through the view, first from one side and then from the other. */
function drawClaws(context: CanvasRenderingContext2D, since: number, isMirrored: boolean): void {
  const share = since / SWING_MS;
  if (share >= 1) return;
  const head = Math.min(1, share * 2.4);
  const tail = Math.max(0, share * 1.6 - 0.6);
  context.save();
  context.scale(isMirrored ? -1 : 1, 1);
  context.globalAlpha = Math.min(1, (1 - share) * 2);
  for (const lane of [-1, 0, 1]) {
    const point = (t: number): [number, number] => [
      150 - t * 300 + lane * 14,
      -120 + t * 235 + lane * 44 + Math.sin(t * Math.PI) * 26,
    ];
    context.beginPath();
    const edge: [number, number][] = [];
    for (let i = 0; i <= 14; i++) {
      const t = tail + ((head - tail) * i) / 14;
      const [x, y] = point(t);
      const width = Math.sin((i / 14) * Math.PI) * (lane === 0 ? 8 : 5.5);
      context.lineTo(x, y - width);
      edge.push([x, y + width * 0.5]);
    }
    for (const [x, y] of edge.reverse()) context.lineTo(x, y);
    context.closePath();
    context.fillStyle = 'rgba(255, 236, 214, 0.92)';
    context.strokeStyle = '#ff3a20';
    context.lineWidth = 1;
    strokeGlow(context, 22, 1);
    context.fill();
  }
  context.restore();
}

/** Fine lines with marks, as in a telescopic sight. */
function drawScope(context: CanvasRenderingContext2D, reload: number, isOnTarget: boolean): void {
  context.globalAlpha = 0.9;
  context.strokeStyle = isOnTarget ? ENEMY : '#0c1418';
  context.lineWidth = 1.2;
  const end = SIZE / 2;
  for (const [x, y] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    line(context, [x * 7, y * 7], [x * end, y * end]);
    for (let mark = 1; mark <= 5; mark++) {
      const at = 7 + mark * 22;
      line(context, [x * at + y * 4, y * at + x * 4], [x * at - y * 4, y * at - x * 4]);
    }
  }
  context.fillStyle = isOnTarget ? ENEMY : '#ff5a3c';
  context.beginPath();
  context.arc(0, 0, 1.8, 0, Math.PI * 2);
  context.fill();
  if (reload < 1) {
    context.strokeStyle = '#7fd8ff';
    context.lineWidth = 2.5;
    context.beginPath();
    context.arc(0, 0, 60, -Math.PI / 2, -Math.PI / 2 + reload * Math.PI * 2);
    context.stroke();
  }
  context.globalAlpha = 1;
}

/** Where a turret points that has still to come around to the crosshairs. */
function drawGun(context: CanvasRenderingContext2D, reload: number): void {
  const { gun } = pilotReadout;
  if (!gun) return;
  const away = Math.hypot(gun.x, gun.y);
  // At the edge of the picture, it tells at least which side it is on
  const share = Math.min(1, (SIZE / 2 - 16) / Math.max(1, away));
  const [x, y] = [gun.x * share, gun.y * share];
  context.globalAlpha = Math.min(0.95, away / 14);
  for (const [width, color] of [
    [4, 'rgba(0, 0, 0, 0.5)'],
    [2, reload < 1 ? '#ffb45c' : '#ffffff'],
  ] as const) {
    context.lineWidth = width;
    context.strokeStyle = color;
    context.beginPath();
    context.arc(x, y, 11, 0, Math.PI * 2);
    context.stroke();
  }
  context.globalAlpha = 1;
}

/** Weak spots, focus, dodges and blocks. */
function drawSkill(
  context: CanvasRenderingContext2D,
  now: number,
  accent: string,
  isInScope: boolean
): void {
  const { head, isOnWeakSpot, focus, isBlocking, blockAt, parryAt } = pilotReadout;
  if (head && Math.hypot(head.x, head.y) < SIZE / 2 - 20) {
    // Corners around the head, that close in once it is in the crosshairs
    const size = Math.max(5, head.radius * 1.15) + (isOnWeakSpot ? 0 : 3);
    context.save();
    context.translate(head.x, head.y);
    context.rotate(Math.PI / 4);
    context.globalAlpha = isOnWeakSpot ? 1 : 0.5;
    context.strokeStyle = isOnWeakSpot ? GOLD : '#ffffff';
    context.lineWidth = isOnWeakSpot ? 2.4 : 1.4;
    for (const [x, y] of [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ]) {
      line(context, [x * size, y * size], [x * size * 0.45, y * size]);
      line(context, [x * size, y * size], [x * size, y * size * 0.45]);
    }
    context.restore();
  } else if (isOnWeakSpot) {
    context.globalAlpha = 0.95;
    context.fillStyle = GOLD;
    context.font = '600 11px Orbitron, sans-serif';
    context.textAlign = 'center';
    context.fillText('WEAK SPOT', 0, -30);
  }

  // Grows from both ends of a line, and glows when it is full
  if (focus > 0.02 && !isInScope) {
    const reach = focus * Math.PI * 0.36;
    const isFull = focus > 0.97;
    context.globalAlpha = 0.35 + focus * 0.6;
    context.strokeStyle = isFull ? GOLD : accent;
    context.lineWidth = 2 + focus * 1.8;
    const glow = isFull ? 16 + Math.sin(now / 90) * 6 : focus * 9;
    for (const side of [0, Math.PI]) {
      context.beginPath();
      context.arc(0, 0, FOCUS_RADIUS, side - reach, side + reach);
      strokeGlow(context, glow, 1);
      context.stroke();
    }
  }

  // Vehicles have it on their dashboard
  const left = pilotReadout.dodgeReadyAt - now;
  if (left > -260 && !usePilotStore.getState().status?.isVehicle) {
    const share = Math.min(1, 1 - left / (pilotReadout.dodgeSeconds * 1000));
    const width = 34;
    context.globalAlpha = left > 0 ? 0.7 : 1 + left / 260;
    context.fillStyle = 'rgba(0, 0, 0, 0.45)';
    context.fillRect(-width / 2, 58, width, 4);
    context.fillStyle = left > 0 ? accent : '#ffffff';
    context.fillRect(-width / 2, 58, width * share, 4);
  }

  const parry = 1 - (now - parryAt) / PARRY_MS;
  if (isBlocking || parry > 0) {
    const fresh = Math.max(0, 1 - (now - blockAt) / 280);
    context.strokeStyle = parry > 0 ? GOLD : accent;
    context.globalAlpha = Math.max(parry, 0.45 + fresh * 0.5);
    context.lineWidth = 3 + fresh * 4 + Math.max(0, parry) * 5;
    const radius = 92 + (parry > 0 ? (1 - parry) * 40 : 0);
    context.beginPath();
    context.arc(0, 0, radius, -Math.PI * 0.82, -Math.PI * 0.18);
    strokeGlow(context, 18, 1);
    context.stroke();
  }
  context.globalAlpha = 1;
}

/** Everything around the middle of the screen: where shots go, and where others come from. */
function draw(
  context: CanvasRenderingContext2D,
  now: number,
  accent: string,
  hasClaws: boolean
): void {
  const { status, target, isRiding } = usePilotStore.getState();
  const { spread, reload, hitAt, killAt, blows, zoom } = pilotReadout;
  context.clearRect(-SIZE / 2, -SIZE / 2, SIZE, SIZE);
  context.lineCap = 'round';
  const { swingAt, scope } = pilotReadout;
  if (hasClaws) drawClaws(context, now - swingAt, Math.floor(swingAt) % 2 === 0);
  const isInScope = scope > 0.5;
  if (isInScope) drawScope(context, reload, target?.kind === 'enemy');

  let color = accent;
  if (target?.kind === 'enemy') color = target.isInReach ? ENEMY : FAR;
  else if (target?.kind === 'friend') color = FRIEND;

  const strokeTwice = (width: number, stroke: () => void): void => {
    context.strokeStyle = 'rgba(0, 0, 0, 0.55)';
    context.lineWidth = width + 2;
    stroke();
    context.strokeStyle = color;
    context.lineWidth = width;
    stroke();
  };

  context.globalAlpha = isRiding ? 0.35 : 0.95;
  if (isInScope) {
    // It has lines of its own
  } else if (status?.isMelee) {
    // Blades have no aim, only a direction
    const lift = 15 + spread * 8;
    strokeTwice(2.2, () => {
      for (const side of [-1, 1]) {
        context.beginPath();
        context.arc(
          0,
          0,
          lift,
          side * 0.35 + (side < 0 ? Math.PI : 0) - 0.5,
          side * 0.35 + (side < 0 ? Math.PI : 0) + 0.5
        );
        context.stroke();
      }
    });
  } else {
    const gap = 5 + spread * 17 - zoom * 2;
    const length = 8 - zoom * 2;
    strokeTwice(2, () => {
      line(context, [-gap - length, 0], [-gap, 0]);
      line(context, [gap, 0], [gap + length, 0]);
      line(context, [0, gap], [0, gap + length]);
      if (zoom < 0.5) line(context, [0, -gap - length], [0, -gap]);
    });
  }
  context.fillStyle = color;
  context.beginPath();
  context.arc(0, 0, isInScope ? 0 : 1.6, 0, Math.PI * 2);
  context.fill();

  // Out of reach: a small arrow that says so without words
  if (target?.kind === 'enemy' && !target.isInReach) {
    context.globalAlpha = 0.9;
    strokeTwice(1.8, () => {
      line(context, [-6, 30], [0, 36]);
      line(context, [0, 36], [6, 30]);
    });
  }

  if (reload < 1 && !isRiding && !isInScope) {
    context.globalAlpha = 0.7;
    context.lineWidth = 2.5;
    context.strokeStyle = 'rgba(0, 0, 0, 0.4)';
    context.beginPath();
    context.arc(0, 0, 34, 0.25 * Math.PI, 0.75 * Math.PI);
    context.stroke();
    context.strokeStyle = accent;
    context.beginPath();
    context.arc(0, 0, 34, 0.75 * Math.PI - reload * 0.5 * Math.PI, 0.75 * Math.PI);
    context.stroke();
  }

  if (!isRiding) drawGun(context, reload);
  if (!isRiding) drawSkill(context, now, accent, isInScope);

  const isWeakHit = now - pilotReadout.weakAt < WEAK_MS && pilotReadout.weakAt >= hitAt - 30;
  const hit = 1 - (now - hitAt) / (isWeakHit ? WEAK_MS : HIT_MS);
  const kill = 1 - (now - killAt) / KILL_MS;
  if (hit > 0 || kill > 0) {
    const isKill = kill > 0;
    const share = Math.max(hit, kill);
    context.globalAlpha = Math.min(1, share * 1.6);
    context.strokeStyle = isKill ? ENEMY : isWeakHit ? GOLD : '#ffffff';
    context.lineWidth = isKill || isWeakHit ? 3.2 : 2.2;
    const inner = 8 + (1 - share) * (isKill ? 10 : 3);
    const outer = inner + (isKill ? 11 : 7);
    for (const [x, y] of [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ]) {
      line(context, [x * inner, y * inner], [x * outer, y * outer]);
      if (isWeakHit) strokeGlow(context, 14, share);
    }
    if (isKill) {
      context.lineWidth = 1.5;
      context.beginPath();
      context.arc(0, 0, 20 + (1 - share) * 26, 0, Math.PI * 2);
      context.stroke();
    }
  }

  for (const { angle, at, strength } of blows) {
    const left = 1 - (now - at) / BLOW_MS;
    if (left <= 0) continue;
    context.save();
    context.rotate(angle);
    context.globalAlpha = Math.min(1, left * 1.5) * (0.45 + strength * 0.55);
    const width = 0.2 + strength * 0.16;
    const glow = context.createRadialGradient(0, 0, BLOW_RADIUS - 22, 0, 0, BLOW_RADIUS + 26);
    glow.addColorStop(0, 'rgba(255, 60, 40, 0)');
    glow.addColorStop(0.42, 'rgba(255, 70, 45, 0.95)');
    glow.addColorStop(1, 'rgba(255, 40, 30, 0)');
    context.fillStyle = glow;
    context.beginPath();
    context.arc(0, 0, BLOW_RADIUS + 26, -Math.PI / 2 - width, -Math.PI / 2 + width);
    context.arc(
      0,
      0,
      BLOW_RADIUS - 22,
      -Math.PI / 2 + width * 0.8,
      -Math.PI / 2 - width * 0.8,
      true
    );
    context.fill();
    context.restore();
  }
  context.globalAlpha = 1;
}

export function PilotReticle({ race }: { race: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    const density = Math.max(1, window.devicePixelRatio);
    element.width = element.height = SIZE * density;
    context.setTransform(density, 0, 0, density, (SIZE / 2) * density, (SIZE / 2) * density);
    let frame = 0;
    const loop = (now: number): void => {
      frame = requestAnimationFrame(loop);
      draw(context, now, getAccent(race), race === 'swarm');
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [race]);
  return (
    <canvas
      ref={canvas}
      aria-hidden
      className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
      style={{ width: SIZE, height: SIZE }}
    />
  );
}
