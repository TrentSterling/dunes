// Headless controller check with a simulated DualSense (navigator.getGamepads mocked). No window, no sound.
// Needs the local server: npm start (or DUNES_URL). Browser: DUNES_CHROME, else Playwright's headless shell.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const base = (process.env.DUNES_URL || 'http://127.0.0.1:5189').replace(/\/$/, '');
const out = process.env.DUNES_OUTPUT || 'artifacts/pad'; fs.mkdirSync(out, { recursive: true });
const report = { url: base, checks: [], errors: [] }, pass = (s) => { report.checks.push(s); console.log('PASS', s); };
function headlessShell() {
  if (process.env.DUNES_CHROME) return process.env.DUNES_CHROME;
  const root = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright');
  if (!fs.existsSync(root)) return undefined;
  const dirs = fs.readdirSync(root).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse();
  for (const d of dirs) { const exe = path.join(root, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'); if (fs.existsSync(exe)) return exe; }
  return undefined;
}
const browser = await chromium.launch({ executablePath: headlessShell(), headless: true, args: ['--ignore-gpu-blocklist', '--mute-audio'] });
const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
p.on('pageerror', (e) => report.errors.push(e.message));
const frames = (n = 4) => p.evaluate(async (n) => { for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame); }, n);
const setPad = (patch) => p.evaluate((patch) => { const s = window.__padState; if (patch.axes) s.axes = patch.axes; for (const [i, v] of Object.entries(patch.buttons || {})) s.buttons[i] = v; }, patch);
async function tap(i, n = 1) { for (let k = 0; k < n; k++) { await setPad({ buttons: { [i]: 1 } }); await frames(2); await setPad({ buttons: { [i]: 0 } }); await frames(2); } }
const game = (fn) => p.evaluate(fn);
try {
  await p.addInitScript(() => {
    localStorage.setItem('glamis-settings-v1', JSON.stringify({ quality: 'low', aiCount: 1, muted: true, showHelp: true }));
    window.__padState = { axes: [0, 0, 0, 0], buttons: Array(18).fill(0), rumbles: 0 };
    const s = window.__padState;
    const actuator = { type: 'dual-rumble', playEffect: () => { s.rumbles++; return Promise.resolve('complete'); } };
    navigator.getGamepads = () => [{
      index: 0, id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', connected: true, mapping: 'standard', timestamp: performance.now(),
      axes: [...s.axes], buttons: s.buttons.map((v) => ({ pressed: v > 0.3, touched: v > 0, value: v })), vibrationActuator: actuator,
    }];
    window.__textCalls = 0;
    for (const key of ['fillText', 'strokeText']) { const old = CanvasRenderingContext2D.prototype[key]; CanvasRenderingContext2D.prototype[key] = function (...a) { window.__textCalls++; return old.apply(this, a); }; }
  });
  await p.goto(base + '/?room=pad-qa-' + Date.now());
  await p.waitForFunction(() => window.__frames > 20, null, { timeout: 240000 });
  assert.ok(await game(() => __game.pad.active && __game.pad.family === 'DualSense'));
  const help = await game(() => ({ rows: __game.ui.helpRows, shortcuts: __game.ui.shortcuts }));
  report.help = help;
  assert.ok(help.shortcuts.includes('R2  THROTTLE') && help.shortcuts.includes('Circle or Cross  HANDBRAKE'), help.shortcuts);
  assert.ok(help.rows.some(([k]) => k === 'Left stick or D-pad'));
  pass('DualSense recognised; help and shortcut bar show PlayStation names');

  await setPad({ buttons: { 7: 0.5 } }); await p.waitForTimeout(900); await frames(2);
  const thr = await game(() => __game.input.throttle);
  assert.ok(Math.abs(thr - (0.5 - 0.04) / 0.92) < 0.02, 'half R2 gives half throttle: ' + thr);
  await setPad({ buttons: { 7: 0, 6: 0.7 } }); await frames(3);
  assert.ok(Math.abs(await game(() => __game.input.brake) - (0.7 - 0.04) / 0.92) < 0.02);
  await setPad({ buttons: { 6: 0 } });
  pass('Analog R2 throttle and L2 brake follow trigger travel');

  await setPad({ axes: [0.05, 0.05, 0, 0] }); await frames(4);
  assert.equal(await game(() => __game.input.steer), 0);
  await setPad({ axes: [0.5, 0, 0, 0] }); await frames(3);
  const steer = await game(() => __game.input.steer), want = ((0.5 - 0.08) / 0.92) ** 1.5;
  assert.ok(Math.abs(steer - want) < 0.01, 'steer ' + steer);
  await setPad({ axes: [0, 0, 0, 0] }); await frames(3);
  pass('Left stick steers with a radial deadzone and the original 1.5 response');

  const yaw0 = await game(() => __game.camera.position.clone());
  await setPad({ axes: [0, 0, 1, 0] }); await frames(20); await setPad({ axes: [0, 0, 0, 0] });
  const yaw1 = await game(() => __game.camera.position.clone());
  assert.ok(Math.hypot(yaw1.x - yaw0.x, yaw1.z - yaw0.z) > 0.2, 'right stick orbits the camera');
  pass('Right stick looks around');

  // landing from a short drop rumbles the pad
  await frames(30);
  const r0 = await game(() => window.__padState.rumbles);
  report.drop = await game(async () => {
    const c = __game.car, ys = [], m = __game.menu.open, a = __game.pad.active; c.pos.y += 4;
    for (let i = 0; i < 60; i++) { await new Promise(requestAnimationFrame); ys.push(+c.vel.y.toFixed(1)); }
    return { ys, menu: m, active: a, rumbles: window.__padState.rumbles };
  });
  assert.ok(report.drop.rumbles > r0, 'rumble on landing');
  pass('Hard landing plays a dual-rumble effect');

  await tap(9); await frames(2);
  assert.ok(await game(() => __game.menu.open && __game.ui.focusId === 'resume'));
  const hint = await game(() => __game.menu.padHint());
  assert.ok(hint.includes('CROSS  SELECT') && hint.includes('CIRCLE  BACK') && hint.includes('L1 R1  TABS'), hint);
  pass('Options opens the menu with RESUME focused and PlayStation hints in the footer');

  // find the controls tab with R1, then walk down it with the D-pad until it scrolls
  let found = false;
  for (let i = 0; i < 12 && !found; i++) {
    await tap(5); await frames(2);
    found = await game(() => __game.ui.hits.some((h) => h.id.startsWith('bind-')));
  }
  assert.ok(found, 'reached the controls tab with R1');
  const labels = await game(() => __game.ui.hits.filter((h) => h.id.startsWith('bind-throttle-pad-0')).map((h) => h.id));
  assert.ok(labels.length);
  // right from the tab list enters the content; down walks it row by row
  await tap(15);
  assert.ok(await game(() => !__game.ui.focusId.startsWith('tab-')), 'D-pad right leaves the tab list');
  const focusSeen = new Set();
  for (let i = 0; i < 30; i++) { await tap(13); focusSeen.add(await game(() => __game.ui.focusId)); }
  const nav = await game(() => ({ scroll: __game.menu.scroll, max: __game.menu.maxScroll, focus: __game.ui.focusId, vp: __game.menu.viewport, hit: __game.ui.hits.find((h) => h.id === __game.ui.focusId) }));
  report.nav = { ...nav, distinctFocus: focusSeen.size };
  assert.ok(focusSeen.size > 10 && nav.scroll > 0, 'D-pad walked focus and scrolled the list');
  const row0 = nav.focus.replace(/-(keys|pad)-\d$/, '');
  await tap(14); const right = await game(() => __game.ui.focusId);
  assert.ok(right !== nav.focus && right.startsWith(row0), 'D-pad left stays on the row: ' + right);
  assert.ok(nav.hit, 'focused control is on screen');
  await p.screenshot({ path: out + '/menu-controls.png' });
  pass('D-pad down walks focus through the bindings list and scrolls it');

  // rebinding a pad slot from the pad: Cross starts capture, next button is captured
  await game(() => { __game.ui.focusId = 'bind-camera-pad-1'; }); await frames(2);
  await tap(0); await frames(2);
  assert.ok(await game(() => __game.menu.capture?.kind === 'pad'));
  await tap(2); await frames(2);
  assert.equal(await game(() => __game.menu.bindings.camera.pad[1]), 'b2');
  assert.ok((await game(() => __game.menu.notice)).startsWith('Square assigned'));
  await game(() => { __game.menu.capture = null; });
  pass('Cross on a binding captures the next pad button, named Square');

  // name editor from the pad: on-screen keyboard, Cross types, Circle cancels
  await tap(4, 12); await frames(2);
  for (let i = 0; i < 12 && !(await game(() => __game.ui.hits.some((h) => h.id === 'edit-name'))); i++) await tap(5);
  await game(() => { __game.ui.focusId = 'edit-name'; }); await tap(0); await frames(2);
  assert.ok(await game(() => __game.menu.editor?.keyboard && __game.ui.focusId === 'letter-Q'));
  const before = await game(() => __game.menu.editor.value);
  await tap(0); assert.ok((await game(() => __game.menu.editor.value)).endsWith('Q') && before.length > 0); // the name starts selected, so Q replaces it
  await tap(1); assert.ok(await game(() => !__game.menu.editor && __game.menu.open));
  pass('Name editor opens its on-screen keyboard; Cross types, Circle cancels');

  await tap(1); await frames(2);
  assert.ok(await game(() => !__game.menu.open));
  pass('Circle closes the menu');

  // keyboard still drives
  await setPad({ axes: [0, 0, 0, 0] }); await p.keyboard.down('KeyW'); await frames(12);
  assert.ok(await game(() => __game.input.throttle > 0.9)); await p.keyboard.up('KeyW');
  pass('Keyboard throttle still works next to the pad');

  assert.equal(await game(() => window.__textCalls), 0);
  assert.deepEqual(report.errors, []);
  pass('No page errors and no Canvas2D text in the game without ?pad');

  await p.goto(base + '/?pad&room=pad-qa-' + Date.now());
  await p.waitForFunction(() => window.__frames > 5, null, { timeout: 240000 });
  assert.ok(await game(() => document.querySelectorAll('canvas').length >= 2 && window.__textCalls > 0));
  await p.screenshot({ path: out + '/overlay.png' });
  assert.deepEqual(report.errors, []);
  pass('?pad adds the TrontPad dev overlay canvas (F9 toggles)');
  report.passed = true;
} catch (e) {
  report.passed = false; report.failure = e.stack; process.exitCode = 1;
  await p.screenshot({ path: out + '/failure.png' }).catch(() => {});
} finally {
  report.verifiedUtc = new Date().toISOString();
  fs.writeFileSync(out + '/pad.json', JSON.stringify(report, null, 2));
  if (!report.passed) console.log(JSON.stringify(report, null, 2));
  await browser.close();
}
