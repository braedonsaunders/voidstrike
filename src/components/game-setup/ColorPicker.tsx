'use client';

import { useId, useRef } from 'react';
import { PLAYER_COLORS } from '@/store/gameSetupStore';
import { hexToCSS } from './utils';

interface ColorPickerProps {
  colorId: string;
  label: string;
  isReadOnly: boolean;
  /** Whoever has the color already gets the old one in exchange. */
  onChange: (colorId: string) => void;
}

/** The player's color, which opens the other ones to choose from. */
export function ColorPicker({ colorId, label, isReadOnly, onChange }: ColorPickerProps) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const chosen = PLAYER_COLORS.find((color) => color.id === colorId);
  const background = hexToCSS(chosen?.hex ?? 0x808080);

  if (isReadOnly) {
    return (
      <span className="h-6 w-6 shrink-0 rounded-full" style={{ backgroundColor: background }} />
    );
  }

  const place = (): void => {
    if (!button.current || !menu.current) return;
    const { left, bottom } = button.current.getBoundingClientRect();
    Object.assign(menu.current.style, { left: `${left - 8}px`, top: `${bottom + 6}px` });
  };

  return (
    <>
      <button
        ref={button}
        popoverTarget={id}
        onClick={place}
        aria-label={`${label}: ${chosen?.name}`}
        title="Change color"
        className="h-6 w-6 shrink-0 rounded-full ring-white/70 transition-shadow hover:ring-2"
        style={{ backgroundColor: background }}
      />
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="group"
        aria-label={label}
        className="fixed inset-auto m-0 rounded-lg border border-white/15 bg-void-950 p-2 shadow-xl"
      >
        <div className="flex gap-2">
          {PLAYER_COLORS.map((color) => (
            <button
              key={color.id}
              onClick={() => {
                onChange(color.id);
                menu.current?.hidePopover();
              }}
              title={color.name}
              aria-label={color.name}
              aria-pressed={color.id === colorId}
              className={`h-7 w-7 rounded-full transition-transform hover:scale-110 ${
                color.id === colorId ? 'ring-2 ring-white ring-offset-2 ring-offset-void-950' : ''
              }`}
              style={{ backgroundColor: hexToCSS(color.hex) }}
            />
          ))}
        </div>
      </div>
    </>
  );
}
