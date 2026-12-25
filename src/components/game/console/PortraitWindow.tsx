import { Eye } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getPilotController } from '@/pilot/current';
import { getPortraitSubject } from '@/rendering/portraitSubject';
import { setPortraitElement } from './portraitElement';

const REFRESH_INTERVAL_MS = 250;

/** Glass in front of the portrait, which `Portrait` draws right onto the game's canvas. */
export function PortraitWindow() {
  const [isEmpty, setIsEmpty] = useState(true);
  const [canEnter, setCanEnter] = useState(false);
  useEffect(() => {
    const refresh = (): void => {
      setIsEmpty(getPortraitSubject() === null);
      setCanEnter((getPilotController()?.getCandidate() ?? null) !== null);
    };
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
      {canEnter && (
        <button
          onClick={() => getPilotController()?.enter()}
          className="portrait-enter pointer-events-auto absolute inset-x-5 bottom-4"
          title="See through its eyes and steer it yourself (Enter)"
        >
          <Eye className="h-3.5 w-3.5" />
          Take control
          <kbd>⏎</kbd>
        </button>
      )}
    </div>
  );
}
