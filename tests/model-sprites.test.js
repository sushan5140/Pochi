'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const moduleCode = fs.readFileSync(path.join(root, 'renderer/modelSprites.js'), 'utf8');
const rendererCode = fs.readFileSync(path.join(root, 'renderer/renderer.js'), 'utf8');

function harness({ optIn = true, broken = false } = {}) {
  let applyState;
  let clock = 0;
  const events = [];
  const timers = [];
  const frames = [];
  const requested = [];
  const motion = { matches: false, addEventListener() {} };
  const element = () => ({
    src: '', style: {}, handlers: {}, classList: { add() {}, remove() {} },
    addEventListener(name, handler) { this.handlers[name] = handler; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 144, bottom: 144 }; }
  });
  const positions = { 'pochi-wrap': element(), 'pochi-sprite': element(), 'pochi-bubble': element() };
  class Image {
    set src(value) { this.path = value; requested.push(value); }
    decode() {
      return broken && this.path.includes('jump-back-01') ? Promise.reject(new Error('missing frame')) : Promise.resolve();
    }
  }
  const context = vm.createContext({
    window: {
      location: { search: optIn ? '?skin=model' : '' },
      Image, innerWidth: 1000, innerHeight: 700, matchMedia: () => motion,
      addEventListener() {}, removeEventListener() {},
      pochi: {
        onState: cb => { applyState = cb; },
        settled: info => events.push(['settled', info]),
        resolveNag: type => events.push(['nag', type]),
        setIgnoreMouse: () => true
      },
      pochiSound: { play() {} }
    },
    document: { getElementById: key => positions[key] },
    requestAnimationFrame: cb => frames.push(cb),
    performance: { now: () => clock },
    setTimeout: (fn, delay) => { timers.push({ fn, delay }); return timers.length; },
    clearTimeout() {}
  });
  vm.runInContext(moduleCode, context);
  vm.runInContext(rendererCode, context);
  const run = code => vm.runInContext(code, context);
  return {
    send: data => applyState(data), run, requested, timers, frames, events, motion,
    sprite: positions['pochi-sprite'],
    tick(time) { clock = time; run(`render(${time})`); },
    settled: () => new Promise(resolve => setImmediate(resolve))
  };
}

test('model mode is local opt-in and default does not request model downloads', async () => {
  const off = harness({ optIn: false });
  assert.match(off.sprite.src, /poses\/arms_crossed\.png$/);
  assert.equal(off.requested.length, 0);
  const on = harness();
  assert.match(on.sprite.src, /poses\/arms_crossed\.png$/);
  await on.settled();
  assert.match(on.sprite.src, /model-sprites\/idle-front-00\.webp$/);
  assert.equal(new Set(on.requested).size, 105);
  for (const url of on.requested) {
    const image = fs.readFileSync(path.join(root, 'renderer', url));
    assert.equal(image.toString('ascii', 0, 4), 'RIFF');
    assert.equal(image.toString('ascii', 8, 12), 'WEBP');
  }
});

test('a missing model frame and a later decode failure each keep original sprites usable', async () => {
  const broken = harness({ broken: true });
  await broken.settled();
  assert.match(broken.sprite.src, /poses\/arms_crossed\.png$/);
  const on = harness();
  await on.settled();
  on.sprite.handlers.error();
  assert.match(on.sprite.src, /poses\/arms_crossed\.png$/);
  on.tick(1600);
  assert.match(on.sprite.src, /poses\/arms_crossed\.png$/);
});

test('eight directions advance by distance and mirror only left-facing frames', async () => {
  const h = harness();
  await h.settled();
  h.send({ state: 'walking', target: { x: 420, y: 180 }, pose: 'walking' });
  const expected = [['side', false], ['front-side', false], ['front', false], ['front-side', true],
    ['side', true], ['back-side', true], ['back', false], ['back-side', false]];
  for (const [i, [view, left]] of expected.entries()) {
    h.run(`faceHeading(${i} * Math.PI/4); sim.modelPhase = 0; render(0)`);
    const start = h.sprite.src;
    assert.match(start, new RegExp(`walk-${view}-00\\.webp$`));
    assert.equal((h.sprite.style.transform || '').includes('scaleX(-1)'), left);
    h.run('sim.modelPhase = modelSprites.advance(sim.modelPhase, sim.modelHeading, 13); render(0)');
    const step = h.sprite.src;
    assert.notEqual(step, start, view);
    h.run('render(3612)');
    assert.equal(h.sprite.src, step, 'walk frame is independent of elapsed time');
  }
});

test('pivot, reduced motion, and jump use the correct presentation without advancing the gait', async () => {
  const h = harness();
  await h.settled();
  h.send({ state: 'walking', target: { x: 420, y: 180 } });
  h.run('sim.distanceWalked = 19; sim.modelPhase = .37; sim.turning = true; faceHeading(Math.PI); render(400)');
  assert.match(h.sprite.src, /idle-side-00\.webp$/);
  assert.equal(h.run('sim.distanceWalked'), 19);
  assert.equal(h.run('sim.modelPhase'), .37);
  h.run('sim.turning = false; faceHeading(Math.PI / 2); render(400)');
  assert.match(h.sprite.src, /walk-front-04\.webp$/);
  h.motion.matches = true;
  h.run('sim.turning = false; render(400)');
  assert.match(h.sprite.src, /idle-front-00\.webp$/);
  h.motion.matches = false;
  h.send({ state: 'idle' });
  h.sprite.handlers.click({ ctrlKey: true });
  h.run('render(100)');
  assert.match(h.sprite.src, /jump-front-00\.webp$/);
  h.run('sim.jumpY = -26; render(140)');
  assert.match(h.sprite.src, /jump-front-01\.webp$/);
});

test('idle uses timer samples, and reminders keep sprite and click priority', async () => {
  const h = harness();
  await h.settled();
  h.tick(850);
  assert.match(h.sprite.src, /idle-front-01\.webp$/);
  assert.equal(h.frames.length, 0, 'settled idle has no continuous rAF');
  h.run('scheduleIdleRefresh()');
  assert.equal(h.timers.at(-1).delay, 350);
  h.send({ state: 'nagging_water', pose: 'water_bottle', expression: 'worried', dialogue: 'Water.' });
  assert.match(h.sprite.src, /poses\/water_bottle\.png$/);
  h.sprite.handlers.click({ ctrlKey: false });
  assert.deepEqual(h.events.at(-1), ['nag', 'water']);
});

test('sleepy movement and state-specific poses use the original animation', async () => {
  const h = harness();
  await h.settled();
  h.send({ state: 'walking', target: { x: 300, y: 0 }, gait: 'sleepy', pose: 'walking' });
  h.tick(100);
  assert.match(h.sprite.src, /walk_cycle\/walk_1_contact_right\.png$/);
  h.send({ state: 'idle', pose: 'reading' });
  assert.match(h.sprite.src, /poses\/reading\.png$/);
});
