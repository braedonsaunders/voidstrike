/** What a key does while somebody steers a unit, by where it is on the keyboard. */
export type PilotAction =
  | 'leave'
  | 'next'
  | 'view'
  | 'use'
  | 'attack'
  | 'lead'
  | 'jump'
  | 'dodge'
  | 'support'
  | 'swap'
  | 'help'
  | 'slower'
  | 'faster'
  | { ability: number };

const ACTIONS: Record<string, PilotAction> = {
  Enter: 'leave',
  NumpadEnter: 'leave',
  Escape: 'leave',
  Tab: 'next',
  KeyV: 'view',
  KeyE: 'use',
  KeyF: 'attack',
  KeyG: 'lead',
  KeyH: 'help',
  KeyX: 'support',
  KeyT: 'swap',
  Minus: 'slower',
  NumpadSubtract: 'slower',
  Equal: 'faster',
  NumpadAdd: 'faster',
  Space: 'jump',
  ShiftLeft: 'dodge',
  ShiftRight: 'dodge',
  KeyQ: { ability: 0 },
};
for (let i = 0; i < 9; i++) ACTIONS[`Digit${i + 1}`] = { ability: i };

const FORWARD = ['KeyW', 'ArrowUp'];
const BACK = ['KeyS', 'ArrowDown'];
const LEFT = ['KeyA', 'ArrowLeft'];
const RIGHT = ['KeyD', 'ArrowRight'];

/** Some mice report a leap now and then that nobody made. In pixels. */
const BIGGEST_MOVE = 400;
/** A click is shorter than it takes to tell the simulation about it. */
const SHORTEST_PRESS_MS = 110;
/** The page loses the mouse before it learns that it has lost the focus. */
const FOCUS_DELAY_MS = 80;

export interface PilotDeviceListener {
  act(action: PilotAction): void;
  /** Escape gave the mouse back. */
  leave(): void;
  /** The mouse is somewhere else, or back again. */
  setMouseFree(isFree: boolean): void;
}

/**
 * PilotDevice - Keyboard and mouse while somebody steers a unit.
 *
 * It comes before everything else that listens, and lets nothing through that would give
 * orders. The mouse is caught, so that it never runs into the edge of the screen. Where a
 * browser does not allow that, looking around still works as far as the mouse gets.
 */
export class PilotDevice {
  private readonly keys = new Set<string>();
  private readonly buttons = new Set<number>();
  private lookX = 0;
  private lookY = 0;
  private pressedAt = -Infinity;
  private clicks = 0;
  private isActive = false;
  private isFree = false;
  /** Whether the browser ever let us have the mouse. */
  private hasCaught = false;
  private isLettingGo = false;
  private readonly abort: (() => void)[] = [];

  constructor(
    private readonly element: HTMLElement,
    private readonly listener: PilotDeviceListener
  ) {}

  public start(): void {
    if (this.isActive) return;
    this.isActive = true;
    this.isFree = false;
    this.hasCaught = false;
    this.isLettingGo = false;
    this.release();
    const listen = <K extends keyof WindowEventMap>(
      type: K,
      handler: (event: WindowEventMap[K]) => void
    ): void => {
      const options = { capture: true, passive: false };
      window.addEventListener(type, handler, options);
      this.abort.push(() => window.removeEventListener(type, handler, options));
    };
    listen('keydown', (event) => this.handleKey(event, true));
    listen('keyup', (event) => this.handleKey(event, false));
    listen('mousemove', (event) => this.handleMove(event));
    listen('mousedown', (event) => this.handleButton(event, true));
    listen('mouseup', (event) => this.handleButton(event, false));
    listen('contextmenu', (event) => this.isTaken(event) && swallow(event));
    listen('wheel', (event) => this.isTaken(event) && swallow(event));
    listen('blur', () => {
      this.release();
      if (!document.pointerLockElement) this.setFree(true);
    });
    const followLock = (): void => this.handleLock();
    document.addEventListener('pointerlockchange', followLock);
    this.abort.push(() => document.removeEventListener('pointerlockchange', followLock));
    this.catchMouse();
  }

  public stop(): void {
    if (!this.isActive) return;
    this.isActive = false;
    for (const stop of this.abort) stop();
    this.abort.length = 0;
    this.release();
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /** Gives the mouse back for a menu. A click takes it again. */
  public letGo(): void {
    if (!this.isActive || this.isFree) return;
    this.isLettingGo = true;
    this.release();
    if (document.pointerLockElement) document.exitPointerLock();
    this.setFree(true);
  }

  /** How far the mouse has moved since the last time, in pixels. */
  public takeLook(): { x: number; y: number } {
    const look = { x: this.lookX, y: this.lookY };
    this.lookX = this.lookY = 0;
    return look;
  }

  /** Where to, with 1 for ahead and to the right. Never longer than 1. */
  public getMove(): { ahead: number; right: number } {
    const isHeld = (codes: string[]): number => (codes.some((code) => this.keys.has(code)) ? 1 : 0);
    const ahead = isHeld(FORWARD) - isHeld(BACK);
    const right = isHeld(RIGHT) - isHeld(LEFT);
    const share = ahead !== 0 && right !== 0 ? Math.SQRT1_2 : 1;
    return { ahead: ahead * share, right: right * share };
  }

  /** The same for a wheel and two pedals, which can all be used at once. */
  public getDrive(): { throttle: number; rudder: number; isBraking: boolean } {
    const isHeld = (codes: string[]): number => (codes.some((code) => this.keys.has(code)) ? 1 : 0);
    return {
      throttle: isHeld(FORWARD) - isHeld(BACK),
      rudder: isHeld(RIGHT) - isHeld(LEFT),
      isBraking: this.keys.has('Space'),
    };
  }

  /** For aircraft: 1 to climb, -1 to go down. */
  public getClimb(): number {
    const isHeld = (...codes: string[]): boolean => codes.some((code) => this.keys.has(code));
    return (isHeld('Space') ? 1 : 0) - (isHeld('KeyC') ? 1 : 0);
  }

  public isFiring(now: number): boolean {
    return this.buttons.has(0) || now - this.pressedAt < SHORTEST_PRESS_MS;
  }

  /** How often it was clicked since the last time somebody asked. */
  public takeClicks(): number {
    const { clicks } = this;
    this.clicks = 0;
    return clicks;
  }

  /** Whether somebody aims or shoots, even with the mouse at rest. */
  public isBusy(): boolean {
    return this.buttons.size > 0;
  }

  public isZooming(): boolean {
    return this.buttons.has(2);
  }

  private release(): void {
    this.keys.clear();
    this.buttons.clear();
    this.pressedAt = -Infinity;
    this.lookX = this.lookY = 0;
  }

  private catchMouse(): void {
    // Older browsers return nothing, and others refuse right after it was given back
    const request = this.element.requestPointerLock?.() as Promise<void> | undefined;
    request?.catch?.(() => {});
  }

  private setFree(isFree: boolean): void {
    if (isFree === this.isFree) return;
    this.isFree = isFree;
    this.listener.setMouseFree(isFree);
  }

  private handleLock(): void {
    if (document.pointerLockElement === this.element) {
      this.hasCaught = true;
      this.isLettingGo = false;
      this.setFree(false);
      return;
    }
    this.release();
    if (this.isLettingGo || !this.hasCaught) return;
    // Escape, or another window. Only one of them means to get out
    setTimeout(() => {
      if (!this.isActive || document.pointerLockElement) return;
      if (document.hasFocus() && !document.hidden) this.listener.leave();
      else this.setFree(true);
    }, FOCUS_DELAY_MS);
  }

  /** Menus and dialogs above the view get their own input. */
  private isTaken(event: Event): boolean {
    if (!this.isFree) return true;
    const { target } = event;
    return !(target instanceof Element && target.closest('.pointer-events-auto, [role=dialog]'));
  }

  private handleKey(event: KeyboardEvent, isDown: boolean): void {
    const { code } = event;
    // Those of the browser and the menu
    if (/^F(5|10|11|12)$/.test(code) || event.metaKey || event.ctrlKey || event.altKey) {
      if (code === 'F10' && isDown) this.letGo();
      return;
    }
    // Somebody types, or a dialog is open
    if (event.target instanceof Element && event.target.closest('input, textarea, select')) return;
    if (this.isFree && document.querySelector('[aria-modal=true]')) return;
    swallow(event);
    if (!isDown) {
      this.keys.delete(code);
      return;
    }
    if (event.repeat) return;
    this.keys.add(code);
    const action = ACTIONS[code];
    if (action) this.listener.act(action);
  }

  private handleMove(event: MouseEvent): void {
    if (this.isFree) return;
    swallow(event);
    const { movementX, movementY } = event;
    if (Math.abs(movementX) > BIGGEST_MOVE || Math.abs(movementY) > BIGGEST_MOVE) return;
    this.lookX += movementX;
    this.lookY += movementY;
  }

  private handleButton(event: MouseEvent, isDown: boolean): void {
    if (!this.isTaken(event)) return;
    swallow(event);
    if (!isDown) {
      this.buttons.delete(event.button);
      return;
    }
    if (this.isFree) {
      this.setFree(false);
      this.catchMouse();
      return;
    }
    // Some browsers only let go of the mouse for a click, and not for a key
    if (!document.pointerLockElement) this.catchMouse();
    this.buttons.add(event.button);
    if (event.button !== 0) return;
    this.pressedAt = performance.now();
    this.clicks++;
  }
}

function swallow(event: Event): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}
