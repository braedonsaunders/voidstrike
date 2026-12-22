/** The hole in the console behind which the renderer draws the portrait. */
let element: HTMLElement | null = null;

export function setPortraitElement(next: HTMLElement | null): void {
  element = next;
}

/** Where the portrait goes on the screen, or null if there is none. */
export function getPortraitRect(): DOMRect | null {
  return element?.getBoundingClientRect() ?? null;
}
