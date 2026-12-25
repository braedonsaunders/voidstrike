const ACCENTS: Record<string, string> = {
  dominion: '#7fd8ff',
  synthesis: '#6ff5e2',
  swarm: '#c4f05a',
};

/** What the display of a race glows in. The same as `--pilot-glow` in pilot.css. */
export const getAccent = (race: string): string => ACCENTS[race] ?? ACCENTS.dominion;
