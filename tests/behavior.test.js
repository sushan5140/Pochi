// Behavior regression tests: independent of Electron and real timers.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createStudyMode, MAX_LABEL_LENGTH } = require('../src/studyMode');
const { createPrivacyMode } = require('../src/privacy');
const { createAudioPlayer } = require('../src/audioPlayer');

test('study and project sessions use an independent injected elapsed clock', () => {
  let now = 100;
  const study = createStudyMode({ now: () => now });
  assert.equal(study.startStudy(), true);
  now = 350;
  assert.equal(study.startProject('  research  '), true);
  assert.equal(study.startStudy(), false);
  now = 900;
  assert.deepEqual(study.getStudySnapshot(), { active: true, elapsedMs: 800 });
  assert.deepEqual(study.getProjectSnapshot(), { active: true, label: 'research', elapsedMs: 550 });
  assert.equal(study.endStudy(), 800);
  assert.deepEqual(study.endProject(), { elapsedMs: 550, label: 'research' });
  assert.equal(study.endStudy(), null);
  assert.equal(study.endProject(), null);
  assert.equal(study.getStudySnapshot().elapsedMs, 0);
});

test('project rejects blank labels and truncates oversized labels', () => {
  const study = createStudyMode({ now: () => 0 });
  assert.equal(study.startProject('   '), false);
  assert.equal(study.startProject('x'.repeat(MAX_LABEL_LENGTH + 10)), true);
  assert.equal(study.getProjectSnapshot().label.length, MAX_LABEL_LENGTH);
  assert.equal(study.startProject('replacement'), false);
});

function miniHarness(workArea = { x: 0, y: 0, width: 800, height: 600 }) {
  let now = 0;
  let allowed = true;
  let id = 0;
  const timers = new Map();
  const updates = [];
  const ended = [];
  const module = { exports: {} };
  const context = vm.createContext({
    module,
    Date: { now: () => now },
    setTimeout(fn) { timers.set(++id, fn); return id; },
    clearTimeout(timer) { timers.delete(timer); },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/miniGame.js'), 'utf8'), context);
  const game = module.exports.createMiniGame({
    sendUpdate: (update) => updates.push(update),
    screen: { getPrimaryDisplay: () => ({ workArea }) },
    spriteSize: 144,
    canContinue: () => allowed,
    onEnded: (normal, score) => ended.push([normal, score])
  });
  return {
    game, updates, ended, timers,
    deadline: module.exports.SESSION_MS,
    setNow(value) { now = value; },
    interrupt() { allowed = false; },
    fireTimer() {
      const next = timers.entries().next().value;
      assert.ok(next, 'expected a scheduled timer');
      timers.delete(next[0]);
      next[1]();
    }
  };
}

test('mini-game interruption rejects click without scoring or dispatching a catch', () => {
  const h = miniHarness();
  assert.equal(h.game.start(), true);
  h.interrupt();
  assert.equal(h.game.handleClick(), false);
  assert.equal(h.game.getScore(), 0);
  assert.equal(h.game.isActive(), false);
  assert.deepEqual(h.ended, [[false, 0]]);
  assert.equal(h.updates.length, 1);
  assert.equal(h.timers.size, 0);
});

test('mini-game interruption suppresses expired-round updates', () => {
  const h = miniHarness();
  h.game.start();
  h.interrupt();
  h.fireTimer();
  assert.deepEqual(h.ended, [[false, 0]]);
  assert.equal(h.updates.length, 1);
  assert.equal(h.timers.size, 0);
});

test('mini-game accepts a valid catch once and rejects a click at the deadline', () => {
  const h = miniHarness();
  h.game.start();
  assert.equal(h.game.handleClick(), true);
  assert.equal(h.game.handleClick(), false);
  assert.equal(h.game.getScore(), 1);
  h.setNow(h.deadline - 1);
  h.fireTimer();
  h.setNow(h.deadline);
  assert.equal(h.game.handleClick(), false);
  assert.deepEqual(h.ended, [[true, 1]]);
  assert.equal(h.timers.size, 0);
});

test('mini-game deadline suppresses miss updates and completes the session', () => {
  const h = miniHarness();
  h.game.start();
  h.setNow(h.deadline);
  h.fireTimer();
  assert.deepEqual(h.ended, [[true, 0]]);
  assert.equal(h.updates.length, 1);
  assert.equal(h.timers.size, 0);
});

test('do not disturb mutes audio without changing the saved sound level', () => {
  const privacy = createPrivacyMode();
  const settings = new Map();
  const store = {
    get: (key, fallback) => settings.has(key) ? settings.get(key) : fallback,
    set: (key, value) => settings.set(key, value)
  };
  const audio = createAudioPlayer({ store, privacy });
  audio.setLevel('high');
  assert.equal(audio.getEffectiveVolume(), 1);
  privacy.setDoNotDisturb(true);
  assert.equal(audio.getEffectiveVolume(), 0);
  assert.equal(audio.getLevel(), 'high');
  privacy.toggleDoNotDisturb();
  assert.equal(audio.getEffectiveVolume(), 1);
  audio.setLevel('invalid');
  assert.equal(audio.getLevel(), 'high');
});

test('audio reminder deduplication is category-scoped and resets on resolution', () => {
  const audio = createAudioPlayer({ store: { get: (_, fallback) => fallback, set() {} } });
  assert.deepEqual(audio.pickIfNew('battery', 'low', ['alarm']), ['alarm']);
  assert.deepEqual(audio.pickIfNew('water', 'due', ['water']), ['water']);
  assert.equal(audio.pickIfNew('battery', 'low', ['alarm']), null);
  audio.resetCategory('battery');
  assert.deepEqual(audio.pickIfNew('battery', 'low', ['alarm']), ['alarm']);
});

test('mini-game spawn fits narrow work areas without overflowing the sprite', () => {
  const area = { x: -220, y: 30, width: 150, height: 160 };
  const h = miniHarness(area);
  assert.equal(h.game.start(), true);
  const { x, y } = h.updates[0].place;
  assert.equal(x, area.x + 3);
  assert.equal(y, area.y + 8);
  assert.ok(x + 144 <= area.x + area.width);
  assert.ok(y + 144 <= area.y + area.height);
  h.game.cancel();
});

test('mini-game anchors oversized sprites at the available work area origin', () => {
  const area = { x: -100, y: 50, width: 100, height: 100 };
  const h = miniHarness(area);
  h.game.start();
  assert.equal(h.updates[0].place.x, area.x);
  assert.equal(h.updates[0].place.y, area.y);
  h.game.cancel();
});
