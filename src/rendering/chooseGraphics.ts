/**
 * What to start with on a machine whose player never chose any graphics. `AutoQuality` takes
 * it from there, but the first minute should not be a slide show that heats up the room.
 */

import { type GraphicsPresetName } from '@/data/graphicsSettings';
import { loadGraphicsSettings, useUIStore } from '@/store/uiStore';
import { describeAdapter, requestAdapter, type GpuAdapterInfo } from './tsl/WebGPURenderer';

const MEMORY_KEY = 'voidstrike_auto_graphics';
/** Raised when the presets have become lighter or heavier. */
const MEMORY_VERSION = 1;

/** Built into processors of the last years, and good for more than office work. */
const MODERN_INTEGRATED = /gen-?12|xe|rdna|adreno-?[78]|valhall|5th-?gen/i;

export function suggestPreset({
  vendor,
  architecture,
  isIntegrated,
  isSoftware,
}: GpuAdapterInfo): GraphicsPresetName {
  if (isSoftware) return 'low';
  if (/apple/i.test(vendor)) return 'high';
  if (!isIntegrated) return /nvidia|amd|intel/i.test(vendor) ? 'high' : 'low';
  return MODERN_INTEGRATED.test(architecture) ? 'medium' : 'low';
}

interface Memory {
  version: number;
  gpu: string;
  preset: GraphicsPresetName;
}

function recall(gpu: string): GraphicsPresetName | null {
  try {
    const memory = JSON.parse(localStorage.getItem(MEMORY_KEY) ?? 'null') as Memory | null;
    return memory?.version === MEMORY_VERSION && memory.gpu === gpu ? memory.preset : null;
  } catch {
    return null;
  }
}

/** Next time, start where this machine has turned out to be comfortable. */
export function rememberPreset(gpu: string, preset: GraphicsPresetName): void {
  try {
    const memory: Memory = { version: MEMORY_VERSION, gpu, preset };
    localStorage.setItem(MEMORY_KEY, JSON.stringify(memory));
  } catch {
    // Then it finds out again
  }
}

let isDecided = false;

/** Call before anything is drawn. Leaves alone what a player has chosen. */
export async function chooseGraphics(): Promise<void> {
  if (isDecided) return;
  const adapter = await requestAdapter();
  if (!adapter || isDecided) return;
  isDecided = true;
  const gpu = describeAdapter(adapter);
  useUIStore.getState().setGpuInfo(gpu);
  if (loadGraphicsSettings() !== null) return;
  useUIStore.getState().suggestGraphics(recall(gpu.name) ?? suggestPreset(gpu));
}
