'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const moduleCode = fs.readFileSync(path.join(root, 'renderer/modelSpritesV2.js'), 'utf8');
const manifestCode = fs.readFileSync(path.join(root, 'assets/model-sprites-v2/manifest.js'), 'utf8');
const manifest = require('../assets/model-sprites-v2/manifest.json');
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
      return broken && this.path.includes('water-front-00') ? Promise.reject(new Error('missing frame')) : Promise.resolve();
    }
  }
  const context = vm.createContext({
    window: {
      location: { search: optIn ? '?skin=model-v2' : '' },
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
  vm.runInContext(manifestCode, context);
  vm.runInContext(moduleCode, context);
  vm.runInContext(rendererCode, context);
  const run = code => vm.runInContext(code, context);
  return {
    send: data => applyState(data), run, requested, timers, frames, events, motion,
    sprite: positions['pochi-sprite'],
    tick(time) { clock = time; run(`render(${time})`); },
    settled: async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); }
  };
}

const crypto = require('node:crypto');
const base = {state:'idle', expression:'happy', pose:null, now:0, heading:Math.PI/2,
  moving:false, turning:false, phase:0, startDistance:10, jumpY:0, jumpVelocity:0, landing:0,
  reduce:false, settleRemaining:0, arrivalPhase:0, dragging:false, gliding:false};
function select(h, props) {
  return h.run('window.PochiModelSpritesV2.select(' + JSON.stringify({...base,...props}) + ')');
}

test('P2.1/P2.2 is separate opt-in; default does not decode new assets', async () => {
  const off = harness({optIn:false}); await off.settled();
  assert.equal(off.requested.length,0); assert.match(off.sprite.src,/poses\/arms_crossed/);
  const on = harness(); await on.settled();
  assert.match(on.sprite.src,/model-sprites-v2\/idle-v8-00/);
  assert.ok(on.requested.length < 20);
  assert.equal(on.frames.length,0);
});
test('every one of 555 lossless frame files has the manifest SHA256 and a WebP signature', () => {
  const full = require('../art/p21-p22-manifest.json');
  let count=0, bytes=0;
  for (const [name, entry] of Object.entries(full.frames)) {
    const f=fs.readFileSync(path.join(root,'assets/model-sprites-v2',name));
    assert.equal(f.length,entry.bytes);
    assert.equal(crypto.createHash('sha256').update(f).digest('hex'),entry.sha256);
    assert.equal(f.toString('ascii',0,4),'RIFF');
    assert.equal(f.toString('ascii',8,12),'WEBP');
    assert.ok(Math.min(entry.bounds[0],entry.bounds[1],192-entry.bounds[2],192-entry.bounds[3])>=3);
    count++;bytes+=f.length;
  }
  assert.equal(count,manifest.frameCount); assert.equal(count,555);
  assert.equal(bytes,manifest.totalBytes);
});
test('sixteen headings use nine authored views, proper mirrors and calibrated projection', async () => {
  const h=harness();await h.settled();
  const used=new Set();
  for(let i=0;i<16;i++){
    const theta=i*Math.PI/8;
    const d=h.run(`window.PochiModelSpritesV2.direction(${theta})`);
    used.add(d.view+':'+d.flip);
    let [x,y]=manifest.views[d.view].projectedCyclePx;
    if(d.flip)x=-x;
    assert.ok(Math.abs(Math.atan2(Math.sin(Math.atan2(y,x)-theta),Math.cos(Math.atan2(y,x)-theta)))<2e-6);
    assert.ok(Math.abs(h.run(`modelSprites.advance(.13,${theta},${d.stride})`)-.13)<1e-6);
  }
  assert.equal(used.size,16);
  assert.ok(manifest.views.v8.stridePx<manifest.views.v4.stridePx*.4);
});
test('distance-driven phase stays continuous across gradual direction changes and is time-independent',async()=>{
  const h=harness();await h.settled();
  for(const theta of [0,Math.PI/8,Math.PI/4,Math.PI/2,Math.PI]){
    const d=h.run(`window.PochiModelSpritesV2.direction(${theta})`);
    const a=h.run(`modelSprites.advance(.21,${theta},${d.stride/4})`);
    assert.ok(Math.abs(a-.46)<1e-7);
  }
  const a=select(h,{moving:true,phase:.45,now:100});
  const b=select(h,{moving:true,phase:.45,now:9999});
  assert.equal(a.index,b.index);assert.equal(a.clip,'walk');
});
test('authored start, walk, sleepy gait, four phase-matched settles, pivot and jump precedence',async()=>{
  const h=harness();await h.settled();
  assert.equal(select(h,{moving:true,startDistance:0}).clip,'start');
  assert.equal(select(h,{moving:true,startDistance:4.9}).index,3);
  assert.equal(select(h,{moving:true,gait:'sleepy'}).clip,'sleepy-walk');
  for(let i=0;i<4;i++){
    const q=select(h,{settleRemaining:.16,arrivalPhase:i/4});
    assert.equal(q.clip,'settle'+i);assert.equal(q.index,0);
  }
  assert.equal(select(h,{moving:true,turning:true}).clip,'idle');
  assert.equal(select(h,{moving:true,jumpY:-24,jumpVelocity:-20}).index,1);
  assert.equal(select(h,{landing:.1}).clip,'jump');assert.equal(select(h,{landing:.1}).index,2);
  assert.equal(select(h,{gliding:true,jumpY:-24}).clip,'hold');
  assert.equal(select(h,{moving:true,debugExpression:'angry'}).clip,'expr-angry');
  assert.equal(select(h,{moving:true,reduce:true}).clip,'idle');
});
test('all original action names and expressions map to authored full-body 3D clips',async()=>{
  const h=harness();await h.settled();
  const expected={
    arms_crossed:'arms-crossed',reading:'reading',sleeping_pillow:'sleep',water_bottle:'water',
    charger:'charger',laughing_pose:'laugh',dancing:'dance',walking:'idle'
  };
  for(const [pose,clip] of Object.entries(expected)) {
    const q=select(h,{pose});
    assert.equal(q.clip,clip);assert.ok(manifest.poseClips[clip]||manifest.gaitClips[clip]);
    h.send({state:'idle',pose,expression:'happy'});
    await h.settled();assert.match(h.sprite.src,new RegExp('model-sprites-v2/'+clip+'-'));
  }
  for(const expression of ['smug','angry','tired','laughing','judging','worried','sleepy']){
    assert.equal(select(h,{expression}).clip,'expr-'+expression);
    h.send({state:'idle',pose:null,expression});await h.settled();
    assert.match(h.sprite.src,new RegExp('model-sprites-v2/expr-'+expression+'-'));
  }
});
test('reminder escalations stay 3D and preserve acknowledgment IPC',async()=>{
  const h=harness();await h.settled();
  for(const [state,pose,expression,clip] of [
    ['nagging_water','water_bottle','worried','water'],['nagging_water','water_bottle','angry','water-angry'],
    ['nagging_food','arms_crossed','smug','arms-smug'],['nagging_break','arms_crossed','angry','arms-angry'],
    ['nagging_battery','charger','worried','charger'],['nagging_battery','charger','angry','charger-angry'],
    ['nagging_sleep','sleeping_pillow','sleepy','sleep'],['sleeping','sleeping_pillow','tired','sleep-tired'],
    ['idle','sleeping_pillow','worried','sleep-worried']
  ]){
    h.send({state,pose,expression,dialogue:'Test'});await h.settled();
    assert.match(h.sprite.src,new RegExp('model-sprites-v2/'+clip+'-'));
  }
  h.send({state:'nagging_water',pose:'water_bottle',expression:'worried'});
  await h.settled();h.sprite.handlers.click({ctrlKey:false});
  assert.deepEqual(h.events.at(-1),['nag','water']);
});
test('decode failure after activation and visible-image error both restore complete 2D fallback',async()=>{
  const h=harness({broken:true});await h.settled();
  h.send({state:'nagging_water',pose:'water_bottle',expression:'worried'});
  assert.match(h.sprite.src,/model-sprites-v2\//,'3D persists pending decode');
  await h.settled();
  assert.equal(h.run('modelSprites.stats().disabled'),true);
  assert.match(h.sprite.src,/poses\/water_bottle\.png$/);
  const on=harness();await on.settled();on.sprite.handlers.error();
  assert.equal(on.run('modelSprites.stats().disabled'),true);
  assert.match(on.sprite.src,/poses\/arms_crossed\.png$/);
});
test('bounded clip cache never retains more than 144 decoded frames, including every gait/view',async()=>{
  const h=harness();await h.settled();
  for(let round=0;round<2;round++){
    for(let i=0;i<16;i++){
      h.run(`sim.modelHeading=${i*Math.PI/8}; sim.moving=true; sim.modelStartDistance=50; latest={state:'walking',gait:'${round?'sleepy':'normal'}'};render(0)`);
      await h.settled();
      assert.match(h.sprite.src,/model-sprites-v2\/(sleepy-)?walk-/);
      assert.ok(h.run('modelSprites.stats().held')<=144);
    }
  }
  assert.ok(h.requested.length>144);
});
test('reduced-motion pose stays frozen, and settled 3D poses use timer samples not rAF',async()=>{
  const h=harness();await h.settled();
  h.send({state:'idle',pose:'reading',expression:'happy'});await h.settled();
  h.tick(700);assert.match(h.sprite.src,/reading-front-01/);
  h.motion.matches=true;h.tick(700);assert.match(h.sprite.src,/reading-front-00/);
  const count=h.timers.length;h.run('scheduleIdleRefresh()');assert.equal(h.timers.length,count);
  assert.equal(h.frames.length,0);
});
test('actual short leg, mid-stride retarget, reversal and arrival preserve IPC and position',async()=>{
  const h=harness();await h.settled();
  h.send({state:'walking',target:{x:120,y:0},gait:'normal'});
  h.run('sim.modelStartDistance=10;sim.modelPhase=.37;sim.x=20;sim.y=0;sim.heading=0;faceHeading(0)');
  h.send({state:'walking',target:{x:130,y:20},gait:'normal'});
  assert.equal(h.run('sim.modelPhase'),.37);
  h.send({state:'walking',target:{x:1,y:0},gait:'normal'});
  assert.equal(h.run('sim.turning'),true);
  h.run('sim.turning=false;sim.x=1;sim.y=0;stopMoving(true);render(0)');
  assert.equal(h.run('sim.modelArrivalPhase'),.37);assert.ok(h.run('sim.modelSettleTime')>0);
  assert.equal(h.events.at(-1)[0],'settled');assert.equal(h.events.at(-1)[1].reachedTarget,true);
  h.send({state:'walking',target:{x:1,y:0}});
  assert.equal(h.events.at(-1)[1].reachedTarget,true);
  assert.equal(h.run('sim.moving'),false);
});
