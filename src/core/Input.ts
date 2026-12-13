import {
  type Action, type DriveInput, type PadSnapshot, KEY_BINDINGS, PAD_ACTIONS,
  keyboardDrive, mergeDrive, padDrive,
} from './InputMap';

const ACTIONS: Action[] = ['camera', 'enterExit', 'reset', 'pause', 'map', 'mute'];

/** Keyboard + gamepad + on-screen touch. Call `poll()` once per frame, then read `drive` and `pressed()`. */
export class Input {
  drive: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  gamepadConnected = false;
  /** On-screen touch controls' current drive input, when present. */
  touch: DriveInput | null = null;

  private down = new Set<string>();
  private keyEdges = new Set<Action>();
  private frameEdges = new Set<Action>();
  private prevPadButtons: number[] = [];

  constructor(target: Window = window) {
    target.addEventListener('keydown', (e) => {
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (!e.repeat) {
        for (const a of ACTIONS) if ((KEY_BINDINGS[a] as readonly string[]).includes(e.code)) this.keyEdges.add(a);
      }
      this.down.add(e.code);
    });
    target.addEventListener('keyup', (e) => this.down.delete(e.code));
    target.addEventListener('blur', () => this.down.clear());
  }

  /** One-shot action from an on-screen button. */
  trigger(a: Action): void {
    this.keyEdges.add(a);
  }

  poll(): void {
    this.frameEdges = this.keyEdges;
    this.keyEdges = new Set();
    let drive = keyboardDrive(this.down);

    const pad = this.readPad();
    this.gamepadConnected = pad !== null;
    if (pad) {
      drive = mergeDrive(drive, padDrive(pad));
      for (const a of ACTIONS) {
        const b = PAD_ACTIONS[a];
        if ((pad.buttons[b] ?? 0) > 0.5 && (this.prevPadButtons[b] ?? 0) <= 0.5) this.frameEdges.add(a);
      }
      this.prevPadButtons = [...pad.buttons];
    }
    if (this.touch) drive = mergeDrive(drive, this.touch);
    this.drive = drive;
  }

  /** True only on the frame the action was first pressed. */
  pressed(a: Action): boolean {
    return this.frameEdges.has(a);
  }

  private readPad(): PadSnapshot | null {
    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (p && p.connected) return { axes: p.axes, buttons: p.buttons.map((b) => b.value) };
    }
    return null;
  }
}
