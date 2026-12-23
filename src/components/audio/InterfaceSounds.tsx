'use client';

import { useEffect } from 'react';
import { playInterfaceSound } from '@/audio/interfaceSounds';
import { DEFAULT_RACE } from '@/data/races';

const CONTROLS = 'button, a[href], select, summary, [role="button"], [role="tab"], input';
/** Controls that are large enough to notice when the pointer enters them. */
const PROMINENT = '.menu-button, .home-button, .race-card';
const PRESS_VOLUME = 0.55;
const HOVER_VOLUME = 0.22;

function findControl(target: EventTarget | null, selector: string): Element | null {
  const control = target instanceof Element ? target.closest(selector) : null;
  return control?.matches(':disabled, [aria-disabled="true"]') ? null : control;
}

/**
 * What buttons sound like, everywhere and in the manner of the race whose colors
 * they wear. `data-sound` on a button or around it asks for another file, or for
 * silence with "none". Renders nothing: include once in the root layout.
 */
export function InterfaceSounds() {
  useEffect(() => {
    let hovered: Element | null = null;

    const handleClick = ({ target }: MouseEvent): void => {
      const control = findControl(target, CONTROLS);
      if (!control) return;
      const race = control.closest('[data-race]')?.getAttribute('data-race') ?? DEFAULT_RACE;
      const sound = control.closest('[data-sound]')?.getAttribute('data-sound') ?? `press_${race}`;
      if (sound !== 'none') playInterfaceSound(sound, PRESS_VOLUME);
    };
    const handleHover = ({ target }: PointerEvent): void => {
      const control = findControl(target, PROMINENT);
      if (control === hovered) return;
      hovered = control;
      // Asking before the first click would only make the browser complain
      if (control && navigator.userActivation?.hasBeenActive)
        playInterfaceSound('hover', HOVER_VOLUME);
    };
    document.addEventListener('click', handleClick, true);
    document.addEventListener('pointerover', handleHover, { passive: true });
    return () => {
      document.removeEventListener('click', handleClick, true);
      document.removeEventListener('pointerover', handleHover);
    };
  }, []);

  return null;
}
