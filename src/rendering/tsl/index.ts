/**
 * TSL (Three.js Shading Language) Module
 *
 * WebGPU-compatible rendering components for VOIDSTRIKE.
 * All components automatically compile to WGSL (WebGPU) or GLSL (WebGL fallback).
 */

export { createWebGPURenderer, type RenderContext } from './WebGPURenderer';

export { GameRenderPipeline } from './GameRenderPipeline';

// Map effects
export { TSLMapBorderFog } from './MapBorderFog';

// Fog of War
export { TSLFogOfWar, type TSLFogOfWarConfig } from './FogOfWar';

// Terrain Material
export { TSLTerrainMaterial } from './TerrainMaterial';
