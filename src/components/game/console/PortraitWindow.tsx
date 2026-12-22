import { setPortraitElement } from './portraitElement';

/** Glass in front of the portrait, which `Portrait` draws right onto the game's canvas. */
export function PortraitWindow() {
  return (
    // Larger than the opening, whose edges are not quite straight
    <div ref={setPortraitElement} className="absolute -inset-3">
      <div className="portrait-glass absolute inset-3" />
    </div>
  );
}
