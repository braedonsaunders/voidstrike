import { useEffect, useRef } from 'react';
import type { Selectable } from '@/engine/components/Selectable';
import { getRenderStateAdapter } from '@/engine/workers';
import { getLocalPlayerId, isHostilePlayer } from '@/store/gameSetupStore';
import { pilotBody, pilotReadout } from '@/store/pilotStore';
import { getDisplayFont } from '@/utils/fonts';
import { getAccent } from './accents';

const WIDTH = 520;
const HEIGHT = 46;
/** How much of the horizon fits on it, in radians. */
const SHOWN = Math.PI * 0.95;
const STEP = Math.PI / 12;
const NAMES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** Enemies further away than this are only on the map. */
const NOTICED = 55;

const wrap = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle));

function draw(context: CanvasRenderingContext2D, accent: string, font: string): void {
  // Clockwise from the top of the map
  const bearing = Math.PI / 2 - pilotReadout.heading;
  const toX = (angle: number): number => (angle / SHOWN) * WIDTH;
  const fade = (x: number): number => Math.max(0, 1 - (Math.abs(x) / (WIDTH / 2)) ** 3);
  context.clearRect(-WIDTH / 2, 0, WIDTH, HEIGHT);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  // A strip of shade, because the sky behind it can be as bright as the writing
  const shade = context.createLinearGradient(-WIDTH / 2, 0, WIDTH / 2, 0);
  shade.addColorStop(0, 'rgba(2, 10, 16, 0)');
  shade.addColorStop(0.25, 'rgba(2, 10, 16, 0.5)');
  shade.addColorStop(0.75, 'rgba(2, 10, 16, 0.5)');
  shade.addColorStop(1, 'rgba(2, 10, 16, 0)');
  context.fillStyle = shade;
  context.fillRect(-WIDTH / 2, 9, WIDTH, 29);

  for (let i = 0; i < 24; i++) {
    const x = toX(wrap(i * STEP - bearing));
    if (Math.abs(x) > WIDTH / 2) continue;
    context.globalAlpha = fade(x) * 0.9;
    context.fillStyle = accent;
    if (i % 3 === 0) {
      const name = NAMES[i / 3];
      context.font = `600 ${name.length === 1 ? 15 : 11}px ${font}`;
      context.fillText(name, x, 29);
      context.fillRect(x - 0.75, 12, 1.5, 7);
    } else {
      context.fillRect(x - 0.5, 14, 1, 5);
    }
  }

  const world = getRenderStateAdapter();
  const mark = (x: number, y: number, color: string, size: number): void => {
    const [dx, dy] = [x - pilotBody.x, y - pilotBody.y];
    const at = toX(wrap(Math.atan2(dx, -dy) - bearing));
    if (Math.abs(at) > WIDTH / 2) return;
    context.globalAlpha = fade(at);
    context.fillStyle = color;
    context.beginPath();
    context.moveTo(at, 10);
    context.lineTo(at - size, 10 - size * 1.4);
    context.lineTo(at + size, 10 - size * 1.4);
    context.fill();
  };
  const localPlayerId = getLocalPlayerId();
  for (const entity of world.getEntitiesWith('Transform', 'Selectable')) {
    const owner = entity.get<Selectable>('Selectable')!.playerId;
    const { x, y } = entity.get<{ x: number; y: number }>('Transform')!;
    if (isHostilePlayer(owner) && localPlayerId !== null) {
      const away = Math.hypot(x - pilotBody.x, y - pilotBody.y);
      if (away < NOTICED) mark(x, y, '#ff5a48', away < 18 ? 5.5 : 4);
    }
  }
  context.globalAlpha = 1;
  context.fillStyle = '#ffffff';
  context.fillRect(-1, 11, 2, 10);
}

/** Which way one looks, and where enemies are. */
export function PilotCompass({ race }: { race: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    const density = Math.max(1, window.devicePixelRatio);
    element.width = WIDTH * density;
    element.height = HEIGHT * density;
    context.setTransform(density, 0, 0, density, (WIDTH / 2) * density, 0);
    const font = getDisplayFont();
    let frame = 0;
    const loop = (): void => {
      frame = requestAnimationFrame(loop);
      draw(context, getAccent(race), font);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [race]);
  return <canvas ref={canvas} aria-hidden style={{ width: WIDTH, height: HEIGHT }} />;
}
