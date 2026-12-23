'use client';

import { Pencil } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { MapData } from '@/data/maps';
import { drawTerrain } from '@/rendering/terrainColors';

interface MapPreviewProps {
  map: MapData;
  /** Made in the editor by the player. */
  isCustom: boolean;
  isSelected: boolean;
  /** Left out where the map cannot be changed. */
  onSelect?: () => void;
  onEdit?: () => void;
}

const thumbnails = new WeakMap<MapData, string>();

/** The map seen from above, drawn once per map. */
function getThumbnail(map: MapData): string {
  let url = thumbnails.get(map);
  if (!url) {
    const canvas = drawTerrain(map);
    const context = canvas.getContext('2d')!;
    for (const { x, y } of map.expansions) {
      context.fillStyle = '#5bc8ff';
      context.fillRect(x - 3, y - 3, 6, 6);
    }
    for (const { x, y } of map.spawns) {
      context.fillStyle = '#ffffff';
      context.beginPath();
      context.arc(x, y, 7, 0, Math.PI * 2);
      context.fill();
    }
    url = canvas.toDataURL();
    thumbnails.set(map, url);
  }
  return url;
}

export function MapPreview({ map, isCustom, isSelected, onSelect, onEdit }: MapPreviewProps) {
  const [thumbnail, setThumbnail] = useState<string>();
  useEffect(() => {
    // Drawing needs a canvas, so it has to wait until the page runs in the browser
    const frame = requestAnimationFrame(() => setThumbnail(getThumbnail(map)));
    return () => cancelAnimationFrame(frame);
  }, [map]);

  return (
    <div
      className={`group relative overflow-hidden rounded-lg border-2 bg-black/50 transition-colors ${
        isSelected
          ? 'border-(--console-glow) shadow-[0_0_18px_-2px_var(--console-glow)]'
          : 'border-transparent hover:border-white/25'
      }`}
    >
      <button
        onClick={onSelect}
        disabled={!onSelect}
        aria-pressed={isSelected}
        className="w-full text-left"
      >
        <div className="relative aspect-16/10 overflow-hidden bg-black">
          {thumbnail && (
            // eslint-disable-next-line @next/next/no-img-element -- drawn in the browser
            <img
              src={thumbnail}
              alt=""
              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
            />
          )}
          {isCustom && (
            <span className="absolute left-2 top-2 rounded-sm bg-void-600 px-1.5 py-0.5 text-xs">
              My map
            </span>
          )}
        </div>
        <div className="px-3 py-2.5">
          <h3 className="truncate font-display text-sm">{map.name}</h3>
          <p className="mt-0.5 text-xs text-white/60">
            {map.maxPlayers} players, {map.width} × {map.height},{' '}
            <span className="capitalize">{map.biome}</span>
          </p>
        </div>
      </button>
      {onEdit && (
        <button
          onClick={onEdit}
          aria-label={`Open ${map.name} in the map editor`}
          title="Open in the map editor"
          className="absolute right-2 top-2 rounded-sm bg-black/60 p-1.5 text-white/80 transition-colors hover:bg-black hover:text-white"
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
