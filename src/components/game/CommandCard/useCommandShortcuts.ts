import { useEffect, useRef } from 'react';
import { InputManager } from '@/engine/input/InputManager';
import type { CommandButtonData } from './types';

/**
 * Trigger commands with the key shown on their button.
 *
 * Runs before the general game shortcuts, so a key on the card always does what
 * the card says.
 */
export function useCommandShortcuts(
  commands: CommandButtonData[],
  onDisabled: (command: CommandButtonData) => void
): void {
  const latest = useRef({ commands, onDisabled });
  useEffect(() => {
    latest.current = { commands, onDisabled };
  });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (document.querySelector('[aria-modal=true]')) return;
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select')) {
        return;
      }
      // While choosing a target, keys belong to that mode
      if (InputManager.getInstanceSync()?.getContext() !== 'gameplay') return;

      const key = event.key === 'Escape' ? 'ESC' : event.key.toUpperCase();
      const command = latest.current.commands.find(
        ({ shortcut }) => shortcut.toUpperCase() === key
      );
      if (!command) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (command.isDisabled) {
        if (!event.repeat) latest.current.onDisabled(command);
      } else {
        command.action();
      }
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, []);
}
