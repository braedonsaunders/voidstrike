'use client';

import { memo, ReactNode, MouseEvent } from 'react';

interface CommandButtonProps {
  icon: ReactNode;
  label: string;
  shortcut: string;
  onClick: () => void;
  onDisabledClick?: () => void;
  isDisabled?: boolean;
  hasCost?: boolean;
  isBackButton?: boolean;
  width?: number;
  height?: number;
  className?: string;
}

/**
 * Reusable command button for the command card grid.
 * Displays icon, label, and hotkey badge with disabled/back button variants.
 */
function CommandButtonInner({
  icon,
  label,
  shortcut,
  onClick,
  onDisabledClick,
  isDisabled = false,
  hasCost = false,
  isBackButton = false,
  width = 72,
  height = 60,
  className = '',
}: CommandButtonProps) {
  const handleClick = (e: MouseEvent) => {
    if (isDisabled) {
      e.preventDefault();
      onDisabledClick?.();
      return;
    }
    onClick();
  };

  return (
    <button
      className={`
        relative flex flex-col items-center justify-center
        rounded-md bg-white/5 transition-colors
        ${isDisabled ? 'opacity-35 cursor-not-allowed' : 'hover:bg-white/15 active:bg-white/10'}
        ${isBackButton ? 'bg-white/10' : ''}
        ${className}
      `}
      style={{ width: `${width}px`, height: `${height}px` }}
      onClick={handleClick}
      disabled={isDisabled && !onDisabledClick}
    >
      {/* Icon */}
      <span className="mb-0.5 text-void-100">{icon}</span>

      {/* Label */}
      <span className="text-[11px] text-void-300 w-full text-center truncate px-1 leading-none">
        {label}
      </span>

      {/* Hotkey badge */}
      <span className="absolute right-1 top-0.5 font-mono text-[10px] text-void-400">
        {shortcut}
      </span>

      {/* Can't afford indicator */}
      {hasCost && isDisabled && (
        <div className="absolute inset-0 border border-red-500/40 rounded-sm pointer-events-none" />
      )}
    </button>
  );
}

export const CommandButton = memo(CommandButtonInner);
