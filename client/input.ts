export type Action = 'interact' | 'mask' | 'ping' | 'wave' | 'point' | 'dance';
const ACTIONS: Record<string, Action> = {
  KeyE: 'interact', KeyR: 'mask', KeyQ: 'ping', Digit1: 'wave', Digit2: 'point', Digit3: 'dance',
};

/** Keyboard and mouse, read only while the game has the mouse. */
export class Input {
  private keys = new Set<string>();
  /** Lets automated tests play without a captured mouse. */
  forced = false;
  onLook: (dx: number, dy: number) => void = () => {};
  onAction: (a: Action) => void = () => {};
  onLock: (locked: boolean) => void = () => {};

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
    document.addEventListener('pointerlockchange', () => {
      this.keys.clear();
      this.onLock(document.pointerLockElement === this.el);
    });
  }

  get active() { return this.forced || document.pointerLockElement === this.el; }
  async lock() {
    try { await this.el.requestPointerLock(); } catch { /* refused just after Esc: the menu stays up to click again */ }
  }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }

  private has(...k: string[]) { return this.active && k.some((c) => this.keys.has(c)); }
  get moveX() { return +this.has('KeyD', 'ArrowRight') - +this.has('KeyA', 'ArrowLeft'); }
  get moveZ() { return +this.has('KeyS', 'ArrowDown') - +this.has('KeyW', 'ArrowUp'); }
  get sprint() { return this.has('ShiftLeft', 'ShiftRight'); }
  get crouch() { return this.has('KeyC'); }
  get jump() { return this.has('Space'); }
}
