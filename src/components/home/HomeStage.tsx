'use client';

import { useEffect, useRef, useState } from 'react';
import { initializeDefinitions } from '@/engine/definitions/bootstrap';
import { loadGroundTextures } from '@/rendering/groundTextures';
import { HOME_BIOME, HOME_MODELS, HomeScene } from '@/rendering/home/HomeScene';
import { loadModels } from '@/rendering/models/ModelLibrary';
import { requestAdapter } from '@/rendering/tsl/WebGPURenderer';
import { useUIStore } from '@/store/uiStore';

/** Frames until shaders are ready and light and the temporal filter have settled. */
const WARM_UP_MS = 900;

/** The battle behind the menu. Until it is ready, whatever is behind it stays visible. */
export function HomeStage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let scene: HomeScene | null = null;
    let hasLeft = false;
    let timer = 0;

    const open = async (): Promise<void> => {
      if (!(await requestAdapter())) return;
      await Promise.all([
        initializeDefinitions(),
        loadModels(HOME_MODELS),
        loadGroundTextures(HOME_BIOME),
      ]);
      if (hasLeft || !canvasRef.current) return;
      scene = await HomeScene.create(canvasRef.current, useUIStore.getState().graphicsSettings);
      if (hasLeft) {
        scene.dispose();
        return;
      }
      scene.start();
      timer = window.setTimeout(() => setIsOpen(true), WARM_UP_MS);
    };
    void open();

    return () => {
      hasLeft = true;
      window.clearTimeout(timer);
      scene?.dispose();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="absolute inset-0 h-full w-full transition-opacity duration-[1800ms]"
      style={{ opacity: isOpen ? 1 : 0 }}
    />
  );
}
