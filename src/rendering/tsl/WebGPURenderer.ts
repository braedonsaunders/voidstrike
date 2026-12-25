/**
 * Sets up three.js on WebGPU. Every current browser has it.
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
  /** Drawn by the processor, because there is nothing better. */
  isSoftware: boolean;
}

export interface RenderContext {
  renderer: THREE.WebGPURenderer;
  gpuInfo: GpuAdapterInfo;
}

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export function describeAdapter({ info }: GPUAdapter): GpuAdapterInfo {
  const { description, device, vendor, architecture } = info;
  const name =
    description ||
    device ||
    [vendor, architecture].filter(Boolean).map(capitalize).join(' ') ||
    'Unknown GPU';
  // Apple chips have nothing faster to switch to, so there is nothing to warn about
  const isIntegrated =
    (vendor.toLowerCase() === 'intel' && !/arc/i.test(name)) || /radeon graphics/i.test(name);
  const isSoftware =
    info.isFallbackAdapter === true || /swiftshader|llvmpipe|basic render/i.test(name);
  return { name, vendor, architecture, isIntegrated, isSoftware };
}

/** What to do for players whose browser is too old. */
export const NO_WEBGPU_MESSAGE =
  'this browser has no WebGPU. Update it, or use a current Chrome, Edge, Safari or Firefox';

export async function requestAdapter(): Promise<GPUAdapter | null> {
  try {
    return (await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })) ?? null;
  } catch (error) {
    debugInitialization.warn('[Renderer] No WebGPU adapter:', error);
    return null;
  }
}

export async function createWebGPURenderer(options: {
  canvas: HTMLCanvasElement;
  /** Whether anything but the sun gives light. Finding out what it reaches is not free. */
  hasDynamicLights?: boolean;
  /** Called when the graphics card stops responding. Nothing can be drawn afterwards. */
  onDeviceLost: (message: string) => void;
}): Promise<RenderContext> {
  const adapter = await requestAdapter();
  if (!adapter) throw new Error(NO_WEBGPU_MESSAGE);
  const renderer = new THREE.WebGPURenderer({
    canvas: options.canvas,
    // Smooth edges come from the temporal upscaling
    antialias: false,
    powerPreference: 'high-performance',
    requiredLimits: Object.fromEntries(
      WANTED_LIMITS.filter((name) => adapter.limits[name] !== undefined).map((name) => [
        name,
        adapter.limits[name],
      ])
    ),
  });
  if (options.hasDynamicLights ?? true) renderer.lighting = new ClusteredLighting(MAX_LIGHTS);
  renderer.toneMapping = THREE.NoToneMapping; // The render pipeline does it
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.onDeviceLost = ({ message }) => options.onDeviceLost(message);
  await renderer.init();

  const gpuInfo = describeAdapter(adapter);
  debugInitialization.log('[Renderer] WebGPU', gpuInfo);
  return { renderer, gpuInfo };
}
