/** The font of headings. Its real name is only known once the page is built. */
export function getDisplayFont(): string {
  const name = getComputedStyle(document.documentElement).getPropertyValue('--font-orbitron');
  return `${name || 'Orbitron'}, Arial, sans-serif`;
}
