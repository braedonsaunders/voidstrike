/**
 * Sets up three.js, on WebGPU where the browser has it and on WebGL 2 otherwise.
 */

import * as THREE from 'three/webgpu';
import { ClusteredLighting } from 'three/addons/lighting/ClusteredLighting.js';
import { debugInitialization } from '@/utils/debugLogger';

/** Instanced skinning, velocities and lights together need more than the defaults allow. */
const WANTED_LIMITS = [
  'maxVertexBuffers',
  'maxVertexAttributes',
  'maxSampledTexturesPerShaderStage',
  'maxStorageBuffersPerShaderStage',
  'maxStorageBufferBindingSize',
  'maxBufferSize',
  'maxTextureDimension2D',
  'maxColorAttachmentBytesPerSample',
] as const satisfies readonly (keyof GPUSupportedLimits)[];

const MAX_LIGHTS = 128;

export interface GpuAdapterInfo {
  name: string;
  vendor: string;
  architecture: string;
  isIntegrated: boolean;
}

export interface RenderContext {
  renderer: THREE.WebGPURenderer;
  isWebGPU: boolean;
  gpuInfo: GpuAdapterInfo | null;
}

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function describeAdapter({ description, device, vendor, architecture }: GPUAdapterInfo) {
  const name =
    description ||
    device ||
    [vendor, architecture].filter(Boolean).map(capitalize).join(' ') ||
    'Unknown GPU';
  // Apple chips have nothing faster to switch to, so there is nothing to warn about
  const isIntegrated =
    (vendor.toLowerCase() === 'intel' && !/arc/i.test(name)) || /radeon graphics/i.test(name);
  return { name, vendor, architecture, isIntegrated };
}

async function requestAdapter(): Promise<GPUAdapter | null> {
  try {
    return (await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })) ?? null;
  } catch (error) {
    debugInitialization.warn('[Renderer] No WebGPU adapter:', error);
    return null;
  }
}

export async function createWebGPURenderer(options: {
  canvas: HTMLCanvasElement;
  /** Called when the graphics card stops responding. Nothing can be drawn afterwards. */
  onDeviceLost: (message: string) => void;
}): Promise<RenderContext> {
  const adapter = await requestAdapter();
  const renderer = new THREE.WebGPURenderer({
    canvas: options.canvas,
    // Smooth edges come from the temporal upscaling
    antialias: false,
    powerPreference: 'high-performance',
    forceWebGL: adapter === null,
    requiredLimits: adapter
      ? Object.fromEntries(
          WANTED_LIMITS.filter((name) => adapter.limits[name] !== undefined).map((name) => [
            name,
            adapter.limits[name],
          ])
        )
      : {},
  });
  renderer.lighting = new ClusteredLighting(MAX_LIGHTS);
  renderer.toneMapping = THREE.NoToneMapping; // The render pipeline does it
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.onDeviceLost = ({ message }) => options.onDeviceLost(message);
  await renderer.init();

  const isWebGPU = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
  const gpuInfo = isWebGPU && adapter ? describeAdapter(adapter.info) : null;
  debugInitialization.log(`[Renderer] ${isWebGPU ? 'WebGPU' : 'WebGL 2'}`, gpuInfo);
  return { renderer, isWebGPU, gpuInfo };
}
