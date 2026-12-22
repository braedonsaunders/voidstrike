'use client';

import { memo } from 'react';

interface EmptySlotProps {
  width?: number;
  height?: number;
  className?: string;
}

/**
 * Empty placeholder slot for command grid.
 */
function EmptySlotInner({ width = 72, height = 60, className = '' }: EmptySlotProps) {
  return (
    <div
      className={`rounded-md bg-white/[0.02] ${className}`}
      style={{ width: `${width}px`, height: `${height}px` }}
    />
  );
}

export const EmptySlot = memo(EmptySlotInner);
