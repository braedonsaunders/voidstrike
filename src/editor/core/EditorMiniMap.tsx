'use client';

import { useEffect, useRef } from 'react';
import { drawTerrain } from '@/rendering/terrainColors';
import type { EditorConfig, EditorMapData } from '../config/EditorConfig';
import { getObjectType } from '../objects';

const SIZE = 170;
const VIEW_REFRESH_MS = 60;

export interface EditorMiniMapProps {
  config: EditorConfig;
  map: EditorMapData;
  /** The corners of the visible ground, in map coordinates. */
  getView: () => Array<{ x: number; y: number }>;
  onNavigate: (x: number, y: number) => void;
}

/** The whole map at a glance. Click or drag to look somewhere else. */
export function EditorMiniMap({ config, map, getView, onNavigate }: EditorMiniMapProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const terrainRef = useRef<HTMLCanvasElement | null>(null);

  const { width, height, terrain, biomeId, objects } = map;
  const scale = SIZE / Math.max(width, height);

  useEffect(() => {
    terrainRef.current = drawTerrain({ width, height, terrain, biome: biomeId });
  }, [width, height, terrain, biomeId]);

  useEffect(() => {
    const draw = (): void => {
      const canvas = canvasRef.current;
      const context = canvas?.getContext('2d');
      if (!canvas || !context || !terrainRef.current) return;
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.drawImage(terrainRef.current, 0, 0, canvas.width, canvas.height);
      context.scale(canvas.width / width, canvas.height / height);

      for (const object of objects) {
        const type = getObjectType(config, object);
        if (!type || type.category === 'decorations') continue;
        context.fillStyle = type.color;
        context.beginPath();
        context.arc(object.x, object.y, (type.category === 'bases' ? 3 : 2) / scale, 0, Math.PI * 2);
        context.fill();
      }

      const view = getView();
      if (view.length === 0) return;
      context.strokeStyle = '#ffffff';
      context.lineWidth = 1.5 / scale;
      context.beginPath();
      view.forEach(({ x, y }, i) => (i === 0 ? context.moveTo(x, y) : context.lineTo(x, y)));
      context.closePath();
      context.stroke();
    };
    draw();
    const timer = setInterval(draw, VIEW_REFRESH_MS);
    return () => clearInterval(timer);
  }, [config, objects, terrain, biomeId, width, height, scale, getView]);

  const navigate = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!(event.buttons & 1)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const bounds = event.currentTarget.getBoundingClientRect();
    onNavigate(
      ((event.clientX - bounds.left) / bounds.width) * width,
      ((event.clientY - bounds.top) / bounds.height) * height
    );
  };

  return (
    <canvas
      ref={canvasRef}
      aria-label="Map overview"
      width={Math.round(width * scale * 2)}
      height={Math.round(height * scale * 2)}
      onPointerDown={navigate}
      onPointerMove={navigate}
      className="block cursor-pointer rounded-lg border border-void-800 shadow-2xl"
      style={{ width: width * scale, height: height * scale }}
    />
  );
}
