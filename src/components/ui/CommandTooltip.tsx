'use client';

import { memo, ReactNode } from 'react';
import { CostDisplay, Cost } from './CostDisplay';

interface CommandTooltipProps {
  icon: ReactNode;
  label: string;
  shortcut: string;
  description?: string;
  cost?: Cost;
  currentMinerals?: number;
  currentPlasma?: number;
  currentSupply?: number;
  maxSupply?: number;
  className?: string;
}

/**
 * Tooltip content for command buttons showing icon, label, shortcut, description, and cost.
 */
function CommandTooltipInner({
  icon,
  label,
  shortcut,
  description,
  cost,
  currentMinerals,
  currentPlasma,
  currentSupply,
  maxSupply,
  className = '',
}: CommandTooltipProps) {
  return (
    <div className={`console-tooltip w-[320px] p-3 ${className}`}>
      {/* Header */}
      <div className="flex items-center gap-2 mb-1">
        <span className="text-void-100">{icon}</span>
        <span className="font-display text-[14px] font-semibold text-white">{label}</span>
        <kbd className="ml-auto rounded-sm border border-white/20 bg-white/10 px-1.5 font-mono text-[12px] text-white/80">
          {shortcut}
        </kbd>
      </div>

      {/* Description */}
      {description && <p className="text-[13px] leading-relaxed text-white/75">{description}</p>}

      {/* Cost */}
      {cost && (
        <div className="mt-2 pt-2 border-t border-white/10">
          <CostDisplay
            cost={cost}
            currentMinerals={currentMinerals}
            currentPlasma={currentPlasma}
            currentSupply={currentSupply}
            maxSupply={maxSupply}
          />
        </div>
      )}
    </div>
  );
}

export const CommandTooltip = memo(CommandTooltipInner);
