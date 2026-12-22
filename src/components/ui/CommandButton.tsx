'use client';

import { memo } from 'react';
import { GameIcon, showsModel } from './GameIcon';

interface CommandButtonProps {
  /** Decides on the picture. */
  icon: string;
  label: string;
  shortcut: string;
  onClick: () => void;
  onDisabledClick?: () => void;
  isDisabled?: boolean;
  isActive?: boolean;
}

/** One order in the command card: a picture and its key. */
export const CommandButton = memo(function CommandButton({
  icon,
  label,
  shortcut,
  onClick,
  onDisabledClick,
  isDisabled = false,
  isActive = false,
}: CommandButtonProps) {
  return (
    <button
      aria-label={label}
      aria-disabled={isDisabled}
      aria-pressed={isActive}
      onClick={isDisabled ? onDisabledClick : onClick}
      className="command-button relative h-full w-full"
    >
      <GameIcon
        id={icon}
        className={showsModel(icon) ? 'm-[7%] h-[86%] w-[86%]' : 'h-full w-full'}
      />
      <kbd className="absolute left-[4px] top-[1px] font-display text-[12px] font-bold text-white">
        {shortcut === 'Delete' ? 'Del' : shortcut}
      </kbd>
    </button>
  );
});
