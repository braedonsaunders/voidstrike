'use client';

import { memo } from 'react';
import { CommandButton } from '@/components/ui/CommandButton';
import { COMMAND_COLUMNS, COMMAND_SLOTS } from './constants';
import type { CommandButtonData } from './types';

interface CommandGridProps {
  commands: CommandButtonData[];
  onHover: (id: string | null) => void;
  onDisabledClick: (command: CommandButtonData) => void;
}

/** All slots of the command card. What leads back out of a menu is always in the last one. */
export const CommandGrid = memo(function CommandGrid({
  commands,
  onHover,
  onDisabledClick,
}: CommandGridProps) {
  const slots: (CommandButtonData | undefined)[] = Array.from({ length: COMMAND_SLOTS });
  commands
    .filter(({ id }) => id !== 'back')
    .forEach((command, index) => {
      slots[index] = command;
    });
  const back = commands.find(({ id }) => id === 'back');
  if (back) slots[COMMAND_SLOTS - 1] = back;

  return (
    <div
      className="grid h-full gap-[5px]"
      style={{
        gridTemplateColumns: `repeat(${COMMAND_COLUMNS}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${COMMAND_SLOTS / COMMAND_COLUMNS}, minmax(0, 1fr))`,
      }}
    >
      {slots.map((command, index) =>
        command ? (
          <div
            key={command.id}
            className="min-h-0"
            onMouseEnter={() => onHover(command.id)}
            onMouseLeave={() => onHover(null)}
          >
            <CommandButton
              icon={command.icon ?? command.id}
              label={command.label}
              shortcut={command.shortcut}
              onClick={command.action}
              onDisabledClick={() => onDisabledClick(command)}
              isDisabled={command.isDisabled}
            />
          </div>
        ) : (
          <div key={`empty-${index}`} className="command-slot" />
        )
      )}
    </div>
  );
});
