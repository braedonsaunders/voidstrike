import type { CommandButtonData } from './types';

/** Keys that mean the same thing everywhere and are never handed to another command. */
const FIXED_COMMANDS = new Set([
  'move',
  'stop',
  'hold',
  'attack',
  'patrol',
  'back',
  'demolish',
  'rally',
]);

const FALLBACK_KEYS = 'QWERTYUIOPDFGJKLZXCVBN';

/**
 * Give every command its own key. Commands suggest one, usually their first
 * letter; when it is taken, the next free letter of the label is used.
 */
export function assignShortcuts(commands: CommandButtonData[]): CommandButtonData[] {
  const taken = new Set<string>();
  const assigned = new Map<string, string>();

  for (const { id, shortcut } of commands) {
    if (!FIXED_COMMANDS.has(id)) continue;
    taken.add(shortcut.toUpperCase());
    assigned.set(id, shortcut);
  }

  return commands.map((command) => {
    const fixed = assigned.get(command.id);
    if (fixed) return command;
    const letters = command.label.toUpperCase().replace(/[^A-Z]/g, '');
    const candidates = command.shortcut.toUpperCase() + letters + FALLBACK_KEYS;
    const shortcut = [...candidates].find((key) => !taken.has(key)) ?? '';
    taken.add(shortcut);
    return { ...command, shortcut };
  });
}
