// Node checks for controller input: shaping of bound pad inputs and pad-specific button names.
// Run: node tools/pad-unit.mjs
import assert from 'node:assert/strict';
import { padValue, padName, padShort, DEFAULT_BINDINGS } from '../public/js/controls.js';
import { TrontPad, classify } from '../public/js/trontpad.js';

const pad = (axes = [0, 0, 0, 0], set = {}) => ({
  index: 0, id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', connected: true, mapping: 'standard', axes,
  buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: (set[i] || 0) > 0.3, value: set[i] || 0 })),
});

// radial deadzone: a diagonal inside 8 % is dead on both axes, outside it keeps direction
assert.equal(padValue(pad([0.05, 0.05]), 'a0+'), 0);
assert.equal(padValue(pad([0.05, 0.05]), 'a1+'), 0);
const v = padValue(pad([0.5, 0]), 'a0+');
assert.ok(Math.abs(v - (0.5 - 0.08) / 0.92) < 1e-9, 'on-axis response matches the old axial curve');
assert.equal(padValue(pad([0.5, 0]), 'a0-'), 0);
assert.ok(padValue(pad([-1, 0]), 'a0-') > 0.999);
// right stick bindings use their own pair
assert.ok(padValue(pad([0, 0, 0.6, 0]), 'a2+') > 0.5 && padValue(pad([0, 0, 0.6, 0]), 'a0+') === 0);
// analog triggers: shaped, small rest noise ignored, full pull is 1
assert.equal(padValue(pad(undefined, { 7: 0.03 }), 'b7'), 0);
assert.ok(Math.abs(padValue(pad(undefined, { 7: 0.5 }), 'b7') - (0.5 - 0.04) / 0.92) < 1e-9);
assert.equal(padValue(pad(undefined, { 6: 1 }), 'b6'), 1);
// digital triggers that only report pressed still count
assert.equal(padValue({ axes: [], buttons: Object.assign(Array(8).fill({ pressed: false, value: 0 }), { 7: { pressed: true, value: 0 } }) }, 'b7'), 1);
// buttons stay as they were
assert.equal(padValue(pad(undefined, { 1: 1 }), 'b1'), 1);

// names per pad family
assert.equal(padName('b0', 'DualSense'), 'Cross');
assert.equal(padName('b1', 'DualSense'), 'Circle');
assert.equal(padName('b7', 'DualSense'), 'R2');
assert.equal(padName('b9', 'DualSense'), 'Options');
assert.equal(padName('b8', 'DualShock 4'), 'Share');
assert.equal(padName('b0', 'Xbox'), 'A');
assert.equal(padName('b7', 'Xbox'), 'RT');
assert.equal(padName('b4', 'Xbox'), 'LB');
assert.equal(padName('b8', 'Xbox'), 'View');
assert.equal(padName('b0'), 'A / Cross', 'no pad in hand keeps both names');
assert.equal(padName('b14', 'DualSense'), 'D-pad left');
assert.equal(padShort('a0-', 'Xbox'), 'Left stick');
assert.equal(padShort('b15', 'Xbox'), 'D-pad');
assert.equal(padShort('b12', 'Xbox'), 'D-pad up');
// every default pad binding has a name on both families
for (const [id, b] of Object.entries(DEFAULT_BINDINGS)) for (const c of b.pad) if (c) for (const f of ['DualSense', 'Xbox']) assert.ok(padName(c, f) && padName(c, f) !== '-', id);
assert.equal(classify(pad().id), 'DualSense');

// TrontPad with a simulated DualSense: menu steps once per push, Options edge fires once
let pads = [pad()];
Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => pads }, configurable: true });
const tp = new TrontPad();
tp.poll(); assert.ok(tp.active && tp.family === 'DualSense');
pads = [pad(undefined, { 13: 1 })]; tp.poll(); assert.equal(tp.menuStep[1], 1); tp.poll(); assert.equal(tp.menuStep[1], 0);
pads = [pad(undefined, { 9: 1 })]; tp.poll(); assert.ok(tp.pressed('Start')); tp.poll(); assert.ok(!tp.pressed('Start'));
assert.equal(tp.glyph('Start'), 'Options');
console.log('pad-unit: all checks pass');
