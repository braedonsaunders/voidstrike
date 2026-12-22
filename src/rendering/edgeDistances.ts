const CORNERS = [
  [0, 0],
  [0, 1],
  [1, 0],
  [1, 1],
] as const;

/**
 * Distance from every corner of the grid to the edge of an area, and 0 outside of
 * it. Where the map ends does not count as an edge.
 */
export function getEdgeDistances(
  width: number,
  height: number,
  isInArea: (x: number, y: number) => boolean
): Float32Array {
  const stride = width + 1;
  const distances = new Float32Array(stride * (height + 1));
  const isOnMap = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height;
  for (let y = 0; y <= height; y++) {
    for (let x = 0; x <= width; x++) {
      const isInside = CORNERS.every(
        ([dx, dy]) => !isOnMap(x - dx, y - dy) || isInArea(x - dx, y - dy)
      );
      distances[y * stride + x] = isInside ? Infinity : 0;
    }
  }

  // Two sweeps spread the distances over the whole map
  const relax = (index: number, neighbor: number, step: number): void => {
    distances[index] = Math.min(distances[index], distances[neighbor] + step);
  };
  for (let y = 0; y <= height; y++) {
    for (let x = 0; x <= width; x++) {
      const index = y * stride + x;
      if (x > 0) relax(index, index - 1, 1);
      if (y > 0) relax(index, index - stride, 1);
      if (x > 0 && y > 0) relax(index, index - stride - 1, Math.SQRT2);
      if (x < width && y > 0) relax(index, index - stride + 1, Math.SQRT2);
    }
  }
  for (let y = height; y >= 0; y--) {
    for (let x = width; x >= 0; x--) {
      const index = y * stride + x;
      if (x < width) relax(index, index + 1, 1);
      if (y < height) relax(index, index + stride, 1);
      if (x < width && y < height) relax(index, index + stride + 1, Math.SQRT2);
      if (x > 0 && y < height) relax(index, index + stride - 1, Math.SQRT2);
    }
  }
  return distances;
}
