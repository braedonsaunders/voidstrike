import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { requestAdapter } from './tsl/WebGPURenderer';

/** Loads textures that stay compressed on the graphics card. Dispose of it when done. */
export async function createTextureLoader(): Promise<KTX2Loader> {
  const features = (await requestAdapter())?.features;
  const has = (name: GPUFeatureName): boolean => features?.has(name) ?? false;
  const loader = new KTX2Loader().setTranscoderPath('/basis/');
  (loader as unknown as { workerConfig: object }).workerConfig = {
    astcSupported: has('texture-compression-astc'),
    etc1Supported: has('texture-compression-etc2'),
    etc2Supported: has('texture-compression-etc2'),
    dxtSupported: has('texture-compression-bc'),
    bptcSupported: has('texture-compression-bc'),
    pvrtcSupported: false,
  };
  return loader;
}
