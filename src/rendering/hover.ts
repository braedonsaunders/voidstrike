/** What the mouse points at, which gets a ring and its health shown. */
let hoveredId: number | null = null;

export function setHovered(id: number | null): void {
  hoveredId = id;
}

export const isHovered = (id: number): boolean => id === hoveredId;
