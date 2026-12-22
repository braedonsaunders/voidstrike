'use client';

import { useEffect, useState } from 'react';
import type { MapData } from '@/data/maps';
import { drawTerrain } from '@/rendering/terrainColors';

interface MapPreviewProps {
  map: MapData;
  /** Made in the editor by the player. */
  isCustom: boolean;
  isSelected: boolean;
  onSelect: () => void;
  onEdit: () => void;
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
      className={`relative overflow-hidden rounded-lg border-2 transition-colors ${
        isSelected
          ? 'border-void-400 shadow-[0_0_20px_rgba(132,61,255,0.4)]'
          : 'border-void-800/50 hover:border-void-600'
      }`}
    >
      <button onClick={onSelect} aria-pressed={isSelected} className="w-full text-left">
        <div
          className="h-24 w-full relative bg-black bg-contain bg-center bg-no-repeat"
          style={{ backgroundImage: thumbnail && `url(${thumbnail})` }}
        >
          <span className="absolute top-1 right-1 bg-black/70 px-1 py-0.5 rounded text-[9px] text-void-200">
            {map.maxPlayers} players
          </span>
          {isCustom && (
            <span className="absolute top-1 left-1 bg-void-600/90 px-1 py-0.5 rounded text-[9px] text-white">
              My map
            </span>
          )}
        </div>
        <div className="px-1.5 py-1 bg-void-950">
          <h3 className="font-display text-white text-[11px] leading-tight">{map.name}</h3>
          <p className="text-void-400 text-[9px] capitalize">
            {map.width}x{map.height} {map.biome ?? 'grassland'}
          </p>
        </div>
      </button>

      <button
        onClick={onEdit}
        className="absolute bottom-1 right-1 px-1.5 py-0.5 bg-void-700/80 hover:bg-void-600 text-void-200 text-[9px] rounded transition-colors"
        title={`Open ${map.name} in the map editor`}
      >
        Edit
      </button>
    </div>
  );
}
