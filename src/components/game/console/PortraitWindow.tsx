import { useEffect, useState } from 'react';
import { getPortraitSubject } from '@/rendering/portraitSubject';
import { setPortraitElement } from './portraitElement';

const REFRESH_INTERVAL_MS = 250;

/** Glass in front of the portrait, which `Portrait` draws right onto the game's canvas. */
export function PortraitWindow() {
  const [isEmpty, setIsEmpty] = useState(true);
  useEffect(() => {
    const refresh = (): void => setIsEmpty(getPortraitSubject() === null);
    refresh();
    const interval = setInterval(refresh, REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  return (
    // Larger than the opening, whose edges are not quite straight
    <div ref={setPortraitElement} className="absolute -inset-3">
      {/* With nobody to show, the battlefield would be seen through the hole */}
      {isEmpty && <div className="console-glass absolute inset-0" />}
      <div className="portrait-glass absolute inset-3" />
    </div>
  );
}
