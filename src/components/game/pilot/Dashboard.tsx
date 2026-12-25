import { useEffect, useRef } from 'react';
import { pilotReadout } from '@/store/pilotStore';
import { getDisplayFont } from '@/utils/fonts';
import { getAccent } from './accents';

const WIDTH = 232;
const HEIGHT = 116;
/** Everything here is smaller than it would be in our world, and should feel as fast. */
const KILOMETERS_PER_HOUR = 8;
const DIAL = { x: 60, y: 62, radius: 50, from: Math.PI * 0.75, to: Math.PI * 2.25 };
const HULL = { x: 176, y: 58 };
/** The needle lags a little, like any other. Share of the way for each frame. */
const NEEDLE = 0.25;

function drawDial(
  context: CanvasRenderingContext2D,
  font: string,
  accent: string,
  speed: number,
  share: number
): void {
  const { x, y, radius, from, to } = DIAL;
  const arc = (start: number, end: number): void => {
    context.beginPath();
    context.arc(x, y, radius, from + (to - from) * start, from + (to - from) * end);
    context.stroke();
  };
  context.lineCap = 'butt';
  context.lineWidth = 7;
  context.strokeStyle = 'rgba(0, 0, 0, 0.45)';
  arc(0, 1);
  // The last part is only for boosts
  const most = 1.55;
  const reached = Math.min(1, share / most);
  context.strokeStyle = share > 1.02 ? '#ffb347' : accent;
  arc(0, Math.max(0.004, reached));
  context.lineWidth = 1.5;
  context.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  for (let i = 0; i <= 10; i++) {
    const angle = from + ((to - from) * i) / 10;
    const inner = radius - (i % 5 === 0 ? 11 : 7);
    context.beginPath();
    context.moveTo(x + Math.cos(angle) * inner, y + Math.sin(angle) * inner);
    context.lineTo(x + Math.cos(angle) * (radius - 5), y + Math.sin(angle) * (radius - 5));
    context.stroke();
  }
  context.textAlign = 'center';
  context.fillStyle = '#ffffff';
  context.font = `600 27px ${font}`;
  context.fillText(String(Math.round(Math.abs(speed) * KILOMETERS_PER_HOUR)), x, y + 8);
  context.fillStyle = accent;
  context.font = `600 9px ${font}`;
  context.fillText(speed < -0.2 ? 'REVERSE' : 'KM/H', x, y + 24);
}

/** From above, with the line of sight always up: where the hull points below it. */
function drawHull(context: CanvasRenderingContext2D, accent: string, now: number): void {
  context.save();
  context.translate(HULL.x, HULL.y);
  context.lineJoin = 'round';
  context.save();
  context.rotate(pilotReadout.hull);
  context.lineWidth = 2;
  context.strokeStyle = accent;
  context.fillStyle = 'rgba(0, 0, 0, 0.35)';
  context.beginPath();
  context.moveTo(-14, 24);
  context.lineTo(-14, -15);
  context.lineTo(-7, -25);
  context.lineTo(7, -25);
  context.lineTo(14, -15);
  context.lineTo(14, 24);
  context.closePath();
  context.fill();
  context.stroke();
  context.restore();
  context.fillStyle = '#ffffff';
  context.beginPath();
  context.arc(0, 0, 6.5, 0, Math.PI * 2);
  context.fill();
  context.fillRect(-1.6, -36, 3.2, 34);
  context.restore();

  // A boost, ready or on its way back
  const left = pilotReadout.dodgeReadyAt - now;
  const share = left > 0 ? 1 - left / (pilotReadout.dodgeSeconds * 1000) : 1;
  context.fillStyle = 'rgba(0, 0, 0, 0.45)';
  context.fillRect(HULL.x - 30, 100, 60, 5);
  context.fillStyle = share >= 1 ? '#ffb347' : accent;
  context.fillRect(HULL.x - 30, 100, 60 * Math.max(0, share), 5);
}

/** How fast it goes, where the hull points, and whether there is another boost. */
export function Dashboard({ race }: { race: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    const density = Math.max(1, window.devicePixelRatio);
    element.width = WIDTH * density;
    element.height = HEIGHT * density;
    context.setTransform(density, 0, 0, density, 0, 0);
    const font = getDisplayFont();
    const accent = getAccent(race);
    let [speed, share] = [0, 0];
    let frame = 0;
    const loop = (now: number): void => {
      frame = requestAnimationFrame(loop);
      speed += (pilotReadout.speed - speed) * NEEDLE;
      share += (pilotReadout.share - share) * NEEDLE;
      context.clearRect(0, 0, WIDTH, HEIGHT);
      drawDial(context, font, accent, speed, share);
      drawHull(context, accent, now);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [race]);
  return <canvas ref={canvas} aria-hidden style={{ width: WIDTH, height: HEIGHT }} />;
}
