import { describe, expect, it, vi } from 'vitest';
import type { CameraFocus } from '@/rendering/Camera';
import { RTSCamera } from '@/rendering/Camera';

const FOCUS: CameraFocus = { x: 30, z: 40, directionX: 1, directionZ: 0 };

describe('RTSCamera with somebody else at the wheel', () => {
  const createCamera = (): RTSCamera => {
    vi.stubGlobal('window', { addEventListener: () => {}, innerWidth: 1600, innerHeight: 900 });
    vi.stubGlobal('document', { addEventListener: () => {} });
    const camera = new RTSCamera(16 / 9, 200, 200);
    camera.setScreenDimensions(1600, 900);
    camera.setTerrainHeightFunction(() => 0);
    camera.setPosition(100, 100);
    return camera;
  };

  it('shows its own view again once they let go, even in the middle of a frame', () => {
    const camera = createCamera();
    let isLeaving = false;
    camera.setDriver({
      update: () => {
        // The way back ends here, but there is still an answer to give
        if (isLeaving) camera.setDriver(null);
        return FOCUS;
      },
    });
    camera.update(16);
    expect(camera.getViewCorners()).toHaveLength(3);

    isLeaving = true;
    camera.update(16);
    expect(camera.isDriven()).toBe(false);
    expect(camera.getViewCorners()).toHaveLength(4);

    camera.setPosition(150, 60);
    camera.update(16);
    const { minX, maxX, minZ, maxZ } = camera.getViewportBounds();
    expect(minX).toBeLessThan(150);
    expect(maxX).toBeGreaterThan(150);
    expect(minZ).toBeLessThan(60);
    expect(maxZ).toBeGreaterThan(60);
  });
});
