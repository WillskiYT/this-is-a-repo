export type Action = 'interact' | 'mask' | 'ping' | 'wave' | 'point' | 'dance' | 'drop' | 'lights' | 'flip' | 'map';
const ACTIONS: Record<string, Action> = {
  KeyE: 'interact', KeyR: 'mask', KeyQ: 'ping', Digit1: 'wave', Digit2: 'point', Digit3: 'dance',
  KeyG: 'drop', KeyF: 'lights', KeyT: 'flip', KeyM: 'map',
};

/** Keyboard and mouse, read only while the game has the mouse. */
export class Input {
  private keys = new Set<string>();
  /** Lets automated tests play without a captured mouse. */
  forced = false;
  onLook: (dx: number, dy: number) => void = () => {};
  onAction: (a: Action) => void = () => {};
  onLock: (locked: boolean) => void = () => {};
  /** Left mouse button went down or up. */
  onTrigger: (down: boolean) => void = () => {};
  /** True while we wait for the browser to hand the mouse over. */
  onWaiting: (on: boolean) => void = () => {};
  private wanted = 0;

  constructor(private el: HTMLElement) {
    addEventListener('keydown', (e) => {
      if (!this.active || e.target instanceof HTMLInputElement) return;
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      const a = ACTIONS[e.code];
      if (a) this.onAction(a);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    addEventListener('mousemove', (e) => {
      // Some browsers report one huge jump right after capture: ignore it.
      if (this.active && Math.abs(e.movementX) < 400 && Math.abs(e.movementY) < 400) this.onLook(e.movementX, e.movementY);
    });
    addEventListener('mousedown', (e) => { if (this.active && e.button === 0) this.onTrigger(true); });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.onTrigger(false); });
    document.addEventListener('pointerlockchange', () => {
      this.keys.clear();
      this.onLock(document.pointerLockElement === this.el);
    });
  }

  get active() { return this.forced || document.pointerLockElement === this.el; }
  async lock() {
    // Browsers refuse for about a second after Esc. Keep asking while the click still counts.
    const id = ++this.wanted, until = performance.now() + 3000;
    let ok = false;
    while (!ok && id === this.wanted && performance.now() < until) {
      try { await this.el.requestPointerLock(); ok = document.pointerLockElement === this.el || await this.settled(); } catch { /* not yet */ }
      if (!ok) { this.onWaiting(true); await new Promise((r) => setTimeout(r, 200)); }
    }
    // Still refused: leave the request on screen, the next click will do it.
    if (id === this.wanted && ok) this.onWaiting(false);
    return ok;
  }
  /** Older browsers answer with an event instead of a promise. */
  private settled() {
    return new Promise<boolean>((r) => {
      const end = () => { document.removeEventListener('pointerlockchange', end); document.removeEventListener('pointerlockerror', end); r(document.pointerLockElement === this.el); };
      document.addEventListener('pointerlockchange', end); document.addEventListener('pointerlockerror', end);
      setTimeout(end, 400);
    });
  }
  unlock() { this.wanted++; if (document.pointerLockElement) document.exitPointerLock(); }

  private has(...k: string[]) { return this.active && k.some((c) => this.keys.has(c)); }
  get moveX() { return +this.has('KeyD', 'ArrowRight') - +this.has('KeyA', 'ArrowLeft'); }
  get moveZ() { return +this.has('KeyS', 'ArrowDown') - +this.has('KeyW', 'ArrowUp'); }
  get sprint() { return this.has('ShiftLeft', 'ShiftRight'); }
  get crouch() { return this.has('KeyC'); }
  get horn() { return this.has('KeyH'); }
  get jump() { return this.has('Space'); }
}
