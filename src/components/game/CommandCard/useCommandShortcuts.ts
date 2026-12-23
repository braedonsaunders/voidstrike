import { useEffect, useRef } from 'react';
import { InputManager } from '@/engine/input/InputManager';
import { useGameStore } from '@/store/gameStore';
import type { CommandButtonData } from './types';

/** How often, and for how long, a key waits for the abilities of whoever was just selected. */
const RETRY_MS = 25;
const LONGEST_WAIT_MS = 500;

/**
 * Trigger commands with the key shown on their button.
 *
 * Runs before the general game shortcuts, so a key on the card always does what
 * the card says. The commands are read when the key is pressed and not when the card was
 * drawn: a click on a unit and its key, or B and S, often come within one frame.
 */
export function useCommandShortcuts(
  readCommands: () => CommandButtonData[],
  isIncomplete: () => boolean,
  onDisabled: (command: CommandButtonData) => void
): void {
  const latest = useRef({ readCommands, isIncomplete, onDisabled });
  useEffect(() => {
    latest.current = { readCommands, isIncomplete, onDisabled };
  });

  useEffect(() => {
    let retry: ReturnType<typeof setInterval> | undefined;

    const trigger = (key: string, isRepeat: boolean): boolean => {
      const command = latest.current
        .readCommands()
        .find(({ shortcut }) => shortcut.toUpperCase() === key);
      if (!command) return false;
      if (!command.isDisabled) command.action();
      else if (!isRepeat) latest.current.onDisabled(command);
      return true;
    };

    const triggerSoon = (key: string): void => {
      const { selectedUnits } = useGameStore.getState();
      const start = performance.now();
      retry = setInterval(() => {
        const isOver =
          performance.now() - start > LONGEST_WAIT_MS ||
          useGameStore.getState().selectedUnits !== selectedUnits;
        if (!isOver && latest.current.isIncomplete()) return;
        clearInterval(retry);
        if (!isOver) trigger(key, false);
      }, RETRY_MS);
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (document.querySelector('[aria-modal=true]')) return;
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select')) {
        return;
      }
      // While choosing a target, keys belong to that mode
      if (InputManager.getInstanceSync()?.getContext() !== 'gameplay') return;

      clearInterval(retry);
      const key = event.key === 'Escape' ? 'ESC' : event.key.toUpperCase();
      if (!trigger(key, event.repeat)) {
        if (!/^[A-Z]$/.test(key) || !latest.current.isIncomplete()) return;
        triggerSoon(key);
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      clearInterval(retry);
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, []);
}
