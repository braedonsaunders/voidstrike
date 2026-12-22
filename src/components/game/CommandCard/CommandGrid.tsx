'use client';

import { memo } from 'react';
import { CommandButton } from '@/components/ui/CommandButton';
import { EmptySlot } from '@/components/ui/EmptySlot';
import { GameIcon } from '@/components/ui/GameIcon';
import { COMMAND_SLOTS } from './constants';
import type { CommandButtonData } from './types';

interface CommandGridProps {
  commands: CommandButtonData[];
  onHover: (id: string | null) => void;
  onDisabledClick: (command: CommandButtonData) => void;
}

/** Command buttons in four columns and three rows. */
export const CommandGrid = memo(function CommandGrid({
  commands,
  onHover,
  onDisabledClick,
}: CommandGridProps) {
  return (
    <div className="grid grid-cols-4 gap-1.5">
      {commands.map((command) => (
        <div
          key={command.id}
          className="relative"
          onMouseEnter={() => onHover(command.id)}
          onMouseLeave={() => onHover(null)}
        >
          <CommandButton
            icon={<GameIcon id={command.icon ?? command.id} className="h-9 w-9" />}
            label={command.label}
            shortcut={command.shortcut}
            onClick={command.action}
            onDisabledClick={() => onDisabledClick(command)}
            isDisabled={command.isDisabled}
            hasCost={command.cost !== undefined}
            isBackButton={command.id === 'back'}
          />
        </div>
      ))}
      {Array.from({ length: COMMAND_SLOTS - commands.length }, (_, index) => (
        <EmptySlot key={`empty-${index}`} />
      ))}
    </div>
  );
});
