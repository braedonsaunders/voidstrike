const UNSEEN = 0;

/**
 * Marks the cells of the largest connected area with 1. Cells touch along their
 * sides and corners.
 */
export function findReachableCells(walkable: Uint8Array, width: number): Uint8Array {
  const height = walkable.length / width;
  const areas = new Uint32Array(walkable.length);
  const queue = new Uint32Array(walkable.length);
  let areaCount = 0;
  let largest = 0;
  let largestSize = 0;

  for (let start = 0; start < walkable.length; start++) {
    if (!walkable[start] || areas[start] !== UNSEEN) continue;
    const area = ++areaCount;
    let size = 0;
    let end = 1;
    queue[0] = start;
    areas[start] = area;
    while (size < end) {
      const cell = queue[size++];
      const x = cell % width;
      const y = (cell - x) / width;
      for (let nextY = Math.max(0, y - 1); nextY <= Math.min(height - 1, y + 1); nextY++) {
        for (let nextX = Math.max(0, x - 1); nextX <= Math.min(width - 1, x + 1); nextX++) {
          const next = nextY * width + nextX;
          if (!walkable[next] || areas[next] !== UNSEEN) continue;
          areas[next] = area;
          queue[end++] = next;
        }
      }
    }
    if (size > largestSize) {
      largest = area;
      largestSize = size;
    }
  }
  return Uint8Array.from(areas, (area) => (area !== UNSEEN && area === largest ? 1 : 0));
}
