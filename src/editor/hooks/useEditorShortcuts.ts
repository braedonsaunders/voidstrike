import { useEffect, useRef } from 'react';
import type { EditorConfig } from '../config/EditorConfig';

/** Whether a key press matches a shortcut such as "G", "Shift+I" or "Mod+Z" (Ctrl or Cmd). */
export function matchesShortcut(event: KeyboardEvent, shortcut: string): boolean {
  const parts = shortcut.toLowerCase().split('+');
  const key = parts.pop()!;
  if ((event.ctrlKey || event.metaKey) !== parts.includes('mod')) return false;
  if (event.shiftKey !== parts.includes('shift') || event.altKey !== parts.includes('alt')) {
    return false;
  }
  // Alt turns letters into symbols on some keyboards, so letters go by position
  if (/^[a-z]$/.test(key)) {
    return event.key.toLowerCase() === key || event.code === `Key${key.toUpperCase()}`;
  }
  return event.key.toLowerCase() === key;
}

/**
 * Runs actions by shortcut. The map's keys are shortcuts; tools and heights use
 * those from the configuration.
 */
export function useEditorShortcuts(
  config: EditorConfig,
  onTool: (id: string) => void,
  onElevation: (id: number) => void,
  actions: Readonly<Record<string, () => void>>
): void {
  const latest = useRef({ config, onTool, onElevation, actions });
  useEffect(() => {
    latest.current = { config, onTool, onElevation, actions };
  });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input:not([type=range]):not([type=checkbox]), textarea, select')) return;
      const current = latest.current;

      const action = Object.keys(current.actions).find((shortcut) => matchesShortcut(event, shortcut));
      if (action) {
        event.preventDefault();
        current.actions[action]();
        return;
      }
      const tool = current.config.tools.find(({ shortcut }) => matchesShortcut(event, shortcut));
      if (tool) {
        event.preventDefault();
        current.onTool(tool.id);
        return;
      }
      const level = current.config.terrain.elevations.find(
        ({ shortcut }) => shortcut && matchesShortcut(event, shortcut)
      );
      if (level) current.onElevation(level.id);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);
}
