import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

/** Which compressed texture formats the graphics card can read. */
async function getTextureSupport(): Promise<Record<string, boolean>> {
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  if (adapter) {
    const has = (name: string): boolean => adapter.features.has(name as GPUFeatureName);
    return {
      astcSupported: has('texture-compression-astc'),
      etc1Supported: has('texture-compression-etc2'),
      etc2Supported: has('texture-compression-etc2'),
      dxtSupported: has('texture-compression-bc'),
      bptcSupported: has('texture-compression-bc'),
      pvrtcSupported: false,
    };
  }
  const gl = document.createElement('canvas').getContext('webgl2');
  const has = (name: string): boolean => !!gl?.getExtension(name);
  return {
    astcSupported: has('WEBGL_compressed_texture_astc'),
    etc1Supported: has('WEBGL_compressed_texture_etc1'),
    etc2Supported: has('WEBGL_compressed_texture_etc'),
    dxtSupported: has('WEBGL_compressed_texture_s3tc'),
    bptcSupported: has('EXT_texture_compression_bptc'),
    pvrtcSupported: has('WEBGL_compressed_texture_pvrtc'),
  };
}

/** Loads textures that stay compressed on the graphics card. Dispose of it when done. */
export async function createTextureLoader(): Promise<KTX2Loader> {
  const loader = new KTX2Loader().setTranscoderPath('/basis/');
  (loader as unknown as { workerConfig: object }).workerConfig = await getTextureSupport();
  return loader;
}
