/** Pure input mapping, kept free of DOM types so it can be unit tested. */

export interface DriveInput {
  throttle: number; // 0..1
  brake: number; // 0..1  (S / LT — brakes, then reverses when stopped)
  steer: number; // -1 (left) .. 1 (right)
  handbrake: boolean;
}

export type Action = 'camera' | 'enterExit' | 'reset' | 'pause' | 'map' | 'mute';

export const KEY_BINDINGS = {
  throttle: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  handbrake: ['Space'],
  camera: ['KeyC'],
  enterExit: ['KeyE'],
  reset: ['KeyR'],
  pause: ['Escape', 'KeyP'],
  map: ['KeyM'],
  mute: ['KeyV'],
} as const;

/** Standard Gamepad mapping (https://w3c.github.io/gamepad/#remapping). */
export const PAD = {
  A: 0, B: 1, X: 2, Y: 3, LT: 6, RT: 7, BACK: 8, START: 9, DPAD_DOWN: 13,
} as const;

export const PAD_ACTIONS: Record<Action, number> = {
  camera: PAD.Y,
  enterExit: PAD.B,
  reset: PAD.BACK,
  pause: PAD.START,
  map: PAD.DPAD_DOWN,
  mute: PAD.X,
};

export const STICK_DEADZONE = 0.15;

export function applyDeadzone(v: number, dz = STICK_DEADZONE): number {
  const a = Math.abs(v);
  if (a < dz) return 0;
  return Math.sign(v) * Math.min(1, (a - dz) / (1 - dz));
}

export interface PadSnapshot {
  axes: readonly number[];
  buttons: readonly number[]; // analog values 0..1
}

export function keyboardDrive(down: ReadonlySet<string>): DriveInput {
  const any = (codes: readonly string[]) => codes.some((c) => down.has(c));
  return {
    throttle: any(KEY_BINDINGS.throttle) ? 1 : 0,
    brake: any(KEY_BINDINGS.brake) ? 1 : 0,
    steer: (any(KEY_BINDINGS.right) ? 1 : 0) - (any(KEY_BINDINGS.left) ? 1 : 0),
    handbrake: any(KEY_BINDINGS.handbrake),
  };
}

export function padDrive(pad: PadSnapshot): DriveInput {
  return {
    throttle: pad.buttons[PAD.RT] ?? 0,
    brake: pad.buttons[PAD.LT] ?? 0,
    steer: applyDeadzone(pad.axes[0] ?? 0),
    handbrake: (pad.buttons[PAD.A] ?? 0) > 0.5,
  };
}

/** Combine sources: the strongest input on each axis wins. */
export function mergeDrive(a: DriveInput, b: DriveInput): DriveInput {
  return {
    throttle: Math.max(a.throttle, b.throttle),
    brake: Math.max(a.brake, b.brake),
    steer: Math.abs(a.steer) >= Math.abs(b.steer) ? a.steer : b.steer,
    handbrake: a.handbrake || b.handbrake,
  };
}
