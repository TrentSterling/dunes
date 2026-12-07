// trontpad.js: browser Gamepad API input for Tront web games. No dependencies.
//
//   import { TrontPad } from './trontpad.js';
//   const pad = new TrontPad();            // hot-plug is automatic
//   // each frame:
//   pad.poll();
//   const [mx, my] = pad.move;              // shaped left stick, y DOWN like the screen
//   const [cx, cy] = pad.look;              // shaped right stick (finer near centre)
//   if (pad.pressed('A')) jump();           // A = Cross on PlayStation
//   label.text = pad.glyph('A');            // "Cross" on a DualSense, "A" on Xbox
//   pad.rumble(0.6, 120);                   // where the browser supports it
//   TrontPad.overlay(pad);                  // dev overlay (canvas, toggle with F9)
//
// Buttons use Xbox position names: A B X Y L1 R1 L2 R2 Back Start L3 R3 DUp DDown DLeft DRight Home Touchpad.
// The most recently used pad drives the game; virtual pads are ignored while a real one is present.

const STANDARD = ['A', 'B', 'X', 'Y', 'L1', 'R1', 'L2', 'R2', 'Back', 'Start', 'L3', 'R3', 'DUp', 'DDown', 'DLeft', 'DRight', 'Home', 'Touchpad'];

export const Shaping = {
  MOVE: { inner: 0.12, outer: 0.92, curve: 1.0, sensitivity: 1.0 },
  CAMERA: { inner: 0.10, outer: 0.95, curve: 1.6, sensitivity: 1.0 },
  MENU: { inner: 0.45, outer: 0.9, curve: 1.0, sensitivity: 1.0 },
};

/** Radial deadzone + outer clamp + response curve. Keeps direction. */
export function shape(x, y, s = Shaping.MOVE) {
  x = Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0;
  y = Number.isFinite(y) ? Math.max(-1, Math.min(1, y)) : 0;
  const m = Math.hypot(x, y);
  if (m <= s.inner || m < 1e-6) return [0, 0];
  let t = Math.min(1, Math.max(0, (m - s.inner) / Math.max(1e-4, s.outer - s.inner)));
  t = Math.min(1, Math.pow(t, Math.max(0.05, s.curve)) * s.sensitivity);
  return [(x / m) * t, (y / m) * t];
}

export function shapeTrigger(v, inner = 0.04, outer = 0.96) {
  if (!(v > inner)) return 0;
  return Math.min(1, (v - inner) / (outer - inner));
}

/** 'DualSense' | 'DualShock 4' | 'Xbox' | 'Nintendo' | 'Generic' from a Gamepad.id. */
export function classify(id = '') {
  const s = id.toLowerCase();
  if (/054c.*(0ce6|0df2)|dualsense/.test(s)) return 'DualSense';
  if (/054c|dualshock|wireless controller/.test(s)) return 'DualShock 4';
  if (/045e|xbox|xinput/.test(s)) return 'Xbox';
  if (/057e|nintendo|pro controller|joy-con/.test(s)) return 'Nintendo';
  return 'Generic';
}

export function looksVirtual(id = '') {
  return /virtual|oculus|vjoy|vigem|steam|emulat|synthetic|28de/i.test(id);
}

const PS = { A: 'Cross', B: 'Circle', X: 'Square', Y: 'Triangle', L1: 'L1', R1: 'R1', L2: 'L2', R2: 'R2', Back: 'Create', Start: 'Options', Home: 'PS' };
const XB = { A: 'A', B: 'B', X: 'X', Y: 'Y', L1: 'LB', R1: 'RB', L2: 'LT', R2: 'RT', Back: 'View', Start: 'Menu', Home: 'Home' };
const NIN = { A: 'B', B: 'A', X: 'Y', Y: 'X', L1: 'L', R1: 'R', L2: 'ZL', R2: 'ZR', Back: '-', Start: '+', Home: 'Home' };

export function glyph(family, button) {
  const t = family === 'DualSense' || family === 'DualShock 4' ? PS : family === 'Nintendo' ? NIN : XB;
  if (family === 'DualShock 4' && button === 'Back') return 'Share';
  return t[button] || button;
}

export class TrontPad {
  constructor({ move = Shaping.MOVE, look = Shaping.CAMERA, menu = Shaping.MENU } = {}) {
    this.shaping = { move, look, menu };
    this.index = null; // active pad index
    this.held = new Set();
    this.prev = new Set();
    this.move = [0, 0];
    this.look = [0, 0];
    this.raw = { left: [0, 0], right: [0, 0], lt: 0, rt: 0 };
    this.lt = 0;
    this.rt = 0;
    this.family = null;
    this.id = '';
    this.mapping = '';
    this._menuDir = [0, 0];
    this.menuStep = [0, 0]; // one step per push, for lists and grids
    if (typeof window !== 'undefined') {
      window.addEventListener('gamepaddisconnected', (e) => {
        if (e.gamepad.index === this.index) this.index = null;
      });
    }
  }

  static pads() {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return [];
    return [...navigator.getGamepads()].filter(Boolean).filter((g) => g.connected);
  }

  poll() {
    const pads = TrontPad.pads();
    const anyReal = pads.some((g) => !looksVirtual(g.id));
    const usable = pads.filter((g) => !(anyReal && looksVirtual(g.id)));
    // Keep the pad in use while it is busy; switch only when it goes idle and another is busy.
    const busy = (g) => g.buttons.some((b) => b.pressed) || g.axes.some((a) => Math.abs(a) > 0.5);
    const current = usable.find((g) => g.index === this.index);
    if (!current || !busy(current)) {
      const next = usable.filter(busy).sort((a, b) => looksVirtual(a.id) - looksVirtual(b.id))[0];
      if (next) this.index = next.index;
    }
    if (this.index === null || !usable.some((g) => g.index === this.index)) this.index = usable[0]?.index ?? null;
    const g = usable.find((p) => p.index === this.index);
    this.prev = this.held;
    this.held = new Set();
    if (!g) {
      this.move = [0, 0]; this.look = [0, 0]; this.lt = this.rt = 0; this.family = null; this.id = '';
      return;
    }
    this.id = g.id;
    this.mapping = g.mapping;
    this.family = classify(g.id);
    const b = (i) => g.buttons[i] || { pressed: false, value: 0 };
    STANDARD.forEach((name, i) => { if (b(i).pressed) this.held.add(name); });
    const lt = shapeTrigger(b(6).value), rt = shapeTrigger(b(7).value);
    this.raw = { left: [g.axes[0] || 0, g.axes[1] || 0], right: [g.axes[2] || 0, g.axes[3] || 0], lt: b(6).value, rt: b(7).value };
    this.lt = lt; this.rt = rt;
    if (lt >= 0.35) this.held.add('L2');
    if (rt >= 0.35) this.held.add('R2');
    this.move = shape(...this.raw.left, this.shaping.move);
    this.look = shape(...this.raw.right, this.shaping.look);
    const menu = shape(...this.raw.left, this.shaping.menu);
    const dir = [
      Math.sign(Math.round(menu[0])) || (this.held.has('DRight') ? 1 : this.held.has('DLeft') ? -1 : 0),
      Math.sign(Math.round(menu[1])) || (this.held.has('DDown') ? 1 : this.held.has('DUp') ? -1 : 0),
    ];
    this.menuStep = dir.map((d, i) => (d !== 0 && d !== this._menuDir[i] ? d : 0));
    this._menuDir = dir;
  }

  down(name) { return this.held.has(name); }
  pressed(name) { return this.held.has(name) && !this.prev.has(name); }
  released(name) { return !this.held.has(name) && this.prev.has(name); }
  glyph(name) { return glyph(this.family || 'Xbox', name); }
  get active() { return this.index !== null; }

  /** Rumble 0..1 for ms. Returns false where the browser can't. */
  rumble(strength = 0.5, ms = 100, weak = strength) {
    const g = TrontPad.pads().find((p) => p.index === this.index);
    const a = g && g.vibrationActuator;
    if (!a || !a.playEffect) return false;
    a.playEffect('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: weak }).catch(() => {});
    return true;
  }

  /** Dev overlay on its own canvas: live buttons, sticks, triggers, deadzones, identity. F9 toggles. */
  static overlay(pad, { key = 'F9', visible = true } = {}) {
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 360; c.height = 250;
    Object.assign(c.style, { position: 'fixed', right: '8px', top: '8px', zIndex: 99999, pointerEvents: 'none', display: visible ? 'block' : 'none' });
    document.body.appendChild(c);
    window.addEventListener('keydown', (e) => { if (e.key === key) c.style.display = c.style.display === 'none' ? 'block' : 'none'; });
    const ctx = c.getContext('2d');
    const stick = (x0, y0, raw, shaped, s) => {
      const r = 40;
      ctx.strokeStyle = '#567'; ctx.beginPath(); ctx.arc(x0, y0, r, 0, 7); ctx.stroke();
      ctx.strokeStyle = '#a44'; ctx.beginPath(); ctx.arc(x0, y0, r * s.inner, 0, 7); ctx.stroke();
      ctx.strokeStyle = '#4a4'; ctx.beginPath(); ctx.arc(x0, y0, r * s.outer, 0, 7); ctx.stroke();
      ctx.fillStyle = '#888'; ctx.fillRect(x0 + raw[0] * r - 3, y0 + raw[1] * r - 3, 6, 6);
      ctx.fillStyle = '#ffcc38'; ctx.fillRect(x0 + shaped[0] * r - 3, y0 + shaped[1] * r - 3, 6, 6);
    };
    const draw = () => {
      if (c.style.display !== 'none') {
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.fillStyle = 'rgba(10,12,24,0.85)'; ctx.fillRect(0, 0, c.width, c.height);
        ctx.font = '12px monospace'; ctx.fillStyle = '#eee';
        const pads = TrontPad.pads();
        ctx.fillText(`pads ${pads.length}  active: ${pad.active ? pad.family : 'none'}  (${pad.mapping || 'no mapping'})`, 8, 16);
        ctx.fillStyle = '#9ab'; ctx.fillText((pad.id || '').slice(0, 52), 8, 32);
        stick(70, 90, pad.raw.left, pad.move, pad.shaping.move);
        stick(190, 90, pad.raw.right, pad.look, pad.shaping.look);
        ctx.fillStyle = '#334'; ctx.fillRect(260, 50, 20, 80); ctx.fillRect(300, 50, 20, 80);
        ctx.fillStyle = '#ffcc38'; ctx.fillRect(260, 130 - 80 * pad.lt, 20, 80 * pad.lt); ctx.fillRect(300, 130 - 80 * pad.rt, 20, 80 * pad.rt);
        ctx.fillStyle = '#ccc'; ctx.fillText(pad.glyph('L2'), 260, 145); ctx.fillText(pad.glyph('R2'), 300, 145);
        let x = 8, y = 170;
        for (const n of STANDARD) {
          const label = pad.glyph(n);
          const w = ctx.measureText(label).width + 10;
          if (x + w > c.width - 8) { x = 8; y += 20; }
          ctx.fillStyle = pad.down(n) ? '#ffcc38' : '#2a3048'; ctx.fillRect(x, y - 12, w, 16);
          ctx.fillStyle = pad.down(n) ? '#000' : '#aab'; ctx.fillText(label, x + 5, y);
          x += w + 4;
        }
        ctx.fillStyle = '#789'; ctx.fillText(`rumble: ${pads.find((p) => p.index === pad.index)?.vibrationActuator ? 'yes' : 'no'}   F9 hides`, 8, c.height - 8);
      }
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
    return c;
  }
}

if (typeof window !== 'undefined') window.TrontPad = TrontPad;
