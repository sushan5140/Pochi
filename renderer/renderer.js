// Pochi renderer — owns position and appearance.
//
// There is exactly ONE clock in here: the requestAnimationFrame loop.
// Position is integrated in it, and every visual property (which sprite,
// which way she faces) is a pure function of state sampled inside the
// same frame. Nothing about her appearance is driven by its own timer,
// which is what makes pose and movement structurally unable to desync.
//
// main.js sends intent only ("go here, at this gait, in this state") and
// never positions her; this file is authoritative for where she actually
// is and reports back when she settles.

const wrap = document.getElementById('pochi-wrap');
const sprite = document.getElementById('pochi-sprite');
const bubble = document.getElementById('pochi-bubble');

// M2.1 L1: respect OS accessibility preferences without affecting gameplay.
const motionPreference = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
function reducedMotion() { return Boolean(motionPreference && motionPreference.matches); }

const DEBUG_EXPRESSIONS = ['happy', 'smug', 'angry', 'tired', 'laughing', 'judging', 'worried', 'sleepy'];
const RESOLVABLE = ['nagging_water', 'nagging_food', 'nagging_break', 'nagging_entertainment', 'nagging_debug_support', 'nagging_distraction'];

// Ping-pong through the 3 frames: contact -> passing -> opposite contact
// -> passing -> ... Frame 2 is the natural midpoint between either contact
// pose, so it gets visited twice per full gait cycle.
const WALK_SETS = {
  side: ['walk_1_contact_right', 'walk_2_passing', 'walk_3_contact_left'],
  front: ['walk_front_1', 'walk_front_2', 'walk_front_3'],
  back: ['walk_back_1', 'walk_back_2', 'walk_back_3']
};
const WALK_SEQUENCE = [0, 1, 2, 1];

// Pixels of real travel per frame advance — the parameter that keeps her
// feet "gripping" the ground. Because the pose advances per distance
// covered rather than per unit of time, the gait cadence scales with
// speed automatically: half speed means half cadence, with no foot
// sliding and nothing to keep in sync by hand. front/back frames read
// more subtly than the side profile, so they advance less often.
const STRIDE_PX = { side: 20, front: 28, back: 28 };

// Procedural secondary motion, per view set, in CSS px at the 144px display
// size. Measured cause: across the three back frames the torso is very
// nearly byte-identical (0.4-1.7% difference in the chest band) while the
// legs change 75-81% — so legs animate underneath a completely frozen body,
// which reads as a paper doll rather than a person. Real gait lifts the
// body over the stance leg at passing and drops it at contact, and sways
// slightly toward whichever leg is bearing weight. The art supplies none of
// that, so it's added here.
//
// Both are pure functions of distanceWalked — the SAME value that selects
// the frame — so they are locked to the stride by construction and cannot
// drift out of phase with it. That is the structural difference from the
// earlier free-running-timer bob, which oscillated independently of whether
// she was actually covering ground.
//
// side is left at 0: its art already carries real torso motion (8-10%
// chest-band change). front is left at 0 until its frames are registered —
// it has an unwanted scale/position wobble already, and adding motion on
// top would compound it.
const GAIT_BOB_PX = { side: 0, front: 0, back: 3 };
const GAIT_SWAY_PX = { side: 0, front: 0, back: 1.5 };

const SPEEDS = { normal: 130, sleepy: 70 };
// M1.1 L1: speed ramps instead of snapping immediately to walking pace.
// Keep stride frames distance-based, so slowing down also slows the feet.
const WALK_ACCEL_PX_S2 = 320;
const WALK_BRAKE_PX_S2 = 440;
// M1.1 L2: stop and pivot on major mid-walk retargets, avoiding abrupt U-turns.
const SHARP_TURN_RAD = Math.PI / 3;
const TURN_RATE_RAD_S = Math.PI * 2; // 180 degrees in about half a second
const TURN_EPSILON_RAD = 0.025;
// M1.1 L3: shorter trips are strolls, not full-speed sprints. Long trips
// retain their original gait cap; sleepy mode keeps its stricter cap.
const SHORT_TRIP_PX = 120;
const SHORT_TRIP_MIN_FACTOR = 0.45;
// M1.2 L4: bounded, on-demand jump; vertical displacement is visual-only.
const JUMP_VELOCITY_PX_S = -220;
const JUMP_GRAVITY_PX_S2 = 750;
// M1.2 L5: brief, damped landing recovery (no extra screen movement).
const LANDING_RECOVERY_S = 0.28;
const LANDING_SQUASH = 0.12;
// M1.4 L10: gentle, timer-sampled idle breathing, no permanent rAF.
const BREATH_PERIOD_MS = 4000;
const BREATH_SAMPLE_MS = 500;
const BREATH_SCALE = 0.006;
// M1.4 L11: infrequent whole-sprite micro-expressions. These are an
// approximation until dedicated eyelid/eye sprites can be authored.
const BLINK_PERIOD_MS = 6100;
const BLINK_DURATION_MS = 180;
const EYE_GLANCE_PERIOD_MS = 9700;
const EYE_GLANCE_PX = 0.65;
// M1.4 L12: subtle, periodically resting posture shifts.
const POSTURE_PERIOD_MS = 11300;
const POSTURE_SHIFT_PX = 1.2;
const POSTURE_TILT_DEG = 0.65;
// M1.3 L7: gentle bounded momentum after dragging, before IPC dragEnd.
const GLIDE_MAX_SPEED = 260;
const GLIDE_DECELERATION = 900;
const GLIDE_MIN_SPEED = 35;
const GLIDE_SAMPLE_MAX_AGE_MS = 90;
// M1.3 L8: deliberate fast throws travel further and rebound softly once.
const THROW_TRIGGER_SPEED = 420;
const THROW_MAX_SPEED = 520;
const THROW_DECELERATION = 700;
const THROW_BOUNCE_FACTOR = 0.32;

// Sprite shown when she's stood still with no state-specific pose.
// poses/arms_crossed.png is the only full-body pose that's both upright
// (feet planted, not sitting/kicking/hugging a prop) and not mid-action,
// so it reads as a neutral standing idle rather than a freeze-frame.
const IDLE_STANDING = { kind: 'poses', name: 'arms_crossed' };

const IDLE_ALTERNATE_MS = 2500;
const DEBUG_PREVIEW_MS = 1500;
const DRAG_THRESHOLD_PX = 4;
// Mini-game live-testing surfaced a real gap the distance threshold alone
// can't close: this window runs setIgnoreMouseEvents(true, {forward:true})
// (see main.js), which means it keeps receiving every mousemove across the
// WHOLE screen, not just ones over the sprite, so it can detect re-entry
// for click-through. That's fine for normal clicks (a real click's press
// and release are effectively instantaneous), but a mousedown held open
// even a few milliseconds -- exactly what happens during the mini-game's
// fast repeat-tapping -- has a real chance of an unrelated, ordinary
// mousemove from elsewhere on the screen landing inside that window and
// getting misread as drag movement of THIS gesture, however large the
// distance threshold is (confirmed live: even a generous 40px threshold
// didn't help, since ordinary cross-screen mouse travel routinely exceeds
// that). A real deliberate drag is always held open noticeably longer than
// a tap before the user starts moving to relocate her, so gating on HOLD
// TIME rather than distance is the actual fix: ignore all movement for the
// first MINIGAME_DRAG_HOLD_MS of a gesture that began as a minigame tap.
// main.js still deliberately treats a genuine drag as "cancel the game"
// (grabbing her mid-session is a real, wanted escape hatch) -- this only
// changes how soon that escape hatch can arm, and only for gestures that
// started on a live round, the one interaction pattern fast enough to
// expose this.
const MINIGAME_DRAG_HOLD_MS = 150;
const MAX_FRAME_DT = 0.1; // clamp so a stalled frame can't teleport her
// Animation runs at 30fps, not 60. Every position write forces the
// compositor to redraw a fullscreen transparent always-on-top layer, which
// measured 44% of a core at 60fps for a single moving sprite. Motion stays
// continuous (position is integrated from real elapsed time, not frame
// count) — it's only sampled half as often, which is plenty for a walk.
const MIN_FRAME_MS = 1000 / 30;

// Named `sim`, not `pochi`: the preload script exposes `window.pochi` as a
// non-configurable global, and a top-level `const pochi` cannot shadow it —
// that combination is a SyntaxError that kills this whole file silently.
const sim = {
  x: 0,
  y: 0,
  targetX: 0,
  targetY: 0,
  moving: false,
  speed: SPEEDS.normal,
  cruiseSpeed: SPEEDS.normal,
  currentSpeed: 0,
  jumpY: 0,
  jumpVelocity: 0,
  landingTime: 0,
  glideVX: 0,
  glideVY: 0,
  gliding: false,
  throwing: false,
  throwBounces: 0,
  turning: false,
  heading: 0,
  modelHeading: Math.PI / 2,
  modelPhase: 0,
  modelStartDistance: 0,
  modelSettleTime: 0,
  modelArrivalPhase: 0,
  turnTarget: 0,
  distanceWalked: 0,
  walkSet: 'side',
  facingLeft: false
};

let latest = { state: 'idle', pose: null, expression: 'happy', dialogue: null };
let dragging = false;
let suppressClickUntil = 0;
// A drag may not produce a browser click (especially right-button drags).
// A short expiry prevents swallowing the next genuine click indefinitely.
const DRAG_CLICK_SUPPRESS_MS = 350;
function consumeDragClick(now) {
  const suppressed = suppressClickUntil > 0 && now <= suppressClickUntil;
  suppressClickUntil = 0;
  return suppressed;
}
let debugUntil = 0;
let debugIndex = 0;

// Last values written to the DOM, so the loop only touches it on change.
let lastTransform = '';
let lastSrc = '';
let lastSpriteTransform = '';
// Transform origin never varies; setting it per frame is unnecessary.
sprite.style.transformOrigin = '50% 100%';

let loopRunning = false;
let idleTimer = null;
let lastFrameTime = performance.now();

const modelV2 = window.location?.search === '?skin=model-v2' && !!window.PochiModelSpritesV2;
const modelReady = () => { render(performance.now()); scheduleIdleRefresh(); };
const modelSprites = modelV2
  ? window.PochiModelSpritesV2.create(window.Image, modelReady)
  : window.location?.search === '?skin=model' && window.PochiModelSprites
    ? window.PochiModelSprites.create(window.Image, modelReady) : null;

if (modelSprites) {
  sprite.addEventListener('error', () => {
    if (!modelSprites.owns(lastSrc)) return;
    modelSprites.disable();
    render(performance.now());
    scheduleIdleRefresh();
  });
}

function assetPath(kind, name) {
  return `../assets/${kind}/${name}.png`;
}

// View set follows the actual velocity vector: dominant axis wins, so a
// mostly-vertical diagonal still reads as front/back. Only updated while
// moving, so her facing persists sensibly once she stops.
function updateViewSet(ux, uy) {
  sim.modelHeading = Math.atan2(uy, ux);
  if (Math.abs(uy) > Math.abs(ux)) {
    sim.walkSet = uy < 0 ? 'back' : 'front';
  } else {
    sim.walkSet = 'side';
    sim.facingLeft = ux < 0;
  }
}

function adaptiveCruiseSpeed(distance, gaitSpeed) {
  const fraction = Math.min(1, Math.max(0, distance / SHORT_TRIP_PX));
  return gaitSpeed * (SHORT_TRIP_MIN_FACTOR + (1 - SHORT_TRIP_MIN_FACTOR) * fraction);
}

function shortestAngle(from, to) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

function faceHeading(angle) {
  updateViewSet(Math.cos(angle), Math.sin(angle));
}

function startJump() {
  if (dragging || sim.gliding || sim.jumpY !== 0 || sim.jumpVelocity !== 0 || sim.moving) return false;
  sim.landingTime = 0;
  sim.jumpVelocity = JUMP_VELOCITY_PX_S;
  ensureLoop();
  return true;
}

function updateJump(dt) {
  if (sim.jumpVelocity === 0 && sim.jumpY === 0) return;
  const nextVelocity = sim.jumpVelocity + JUMP_GRAVITY_PX_S2 * dt;
  sim.jumpY += (sim.jumpVelocity + nextVelocity) * 0.5 * dt;
  sim.jumpVelocity = nextVelocity;
  if (sim.jumpY >= 0) {
    sim.jumpY = 0;
    sim.jumpVelocity = 0;
    sim.landingTime = LANDING_RECOVERY_S;
  }
}

function landingScale() {
  if (sim.landingTime <= 0) return { x: 1, y: 1 };
  const progress = 1 - sim.landingTime / LANDING_RECOVERY_S;
  const damped = Math.sin(Math.PI * progress) * Math.exp(-3 * progress);
  return { x: 1 + LANDING_SQUASH * damped, y: 1 - LANDING_SQUASH * damped };
}

// Virtual desktop coordinates are local to the fullscreen overlay.
function clampToOverlay(x, y) {
  // Invalid IPC/pointer coordinates must never propagate NaN into transforms.
  x = Number.isFinite(x) ? x : sim.x;
  y = Number.isFinite(y) ? y : sim.y;
  const maxX = Math.max(0, window.innerWidth - 144);
  const maxY = Math.max(0, window.innerHeight - 144);
  return { x: Math.min(maxX, Math.max(0, x)), y: Math.min(maxY, Math.max(0, y)) };
}

function finishGlide() {
  if (!sim.gliding) return;
  sim.gliding = false;
  sim.throwing = false;
  sim.throwBounces = 0;
  sim.glideVX = 0;
  sim.glideVY = 0;
  window.pochi.dragEnd({ x: sim.x, y: sim.y });
}

function updateGlide(dt) {
  if (!sim.gliding) return;
  const speed = Math.hypot(sim.glideVX, sim.glideVY);
  if (speed <= GLIDE_MIN_SPEED) { finishGlide(); return; }
  const deceleration = sim.throwing ? THROW_DECELERATION : GLIDE_DECELERATION;
  const nextSpeed = Math.max(0, speed - deceleration * dt);
  const distance = (speed + nextSpeed) * 0.5 * dt;
  const proposedX = sim.x + sim.glideVX / speed * distance;
  const proposedY = sim.y + sim.glideVY / speed * distance;
  const bounded = clampToOverlay(proposedX, proposedY);
  const nx = bounded.x;
  const ny = bounded.y;
  const hitX = nx !== proposedX;
  const hitY = ny !== proposedY;
  sim.x = nx;
  sim.y = ny;
  sim.glideVX *= nextSpeed / speed;
  sim.glideVY *= nextSpeed / speed;
  if (hitX || hitY) {
    if (!sim.throwing || sim.throwBounces >= 1) {
      finishGlide();
      return;
    }
    sim.throwBounces += 1;
    if (hitX) sim.glideVX = -sim.glideVX * THROW_BOUNCE_FACTOR;
    if (hitY) sim.glideVY = -sim.glideVY * THROW_BOUNCE_FACTOR;
    // One soft rebound maximum; friction ends the remaining drift.
    if (Math.hypot(sim.glideVX, sim.glideVY) <= GLIDE_MIN_SPEED) {
      finishGlide();
      return;
    }
  }
  if (nextSpeed <= GLIDE_MIN_SPEED) finishGlide();
}

function stopMoving(reachedTarget) {
  if (!sim.moving) return;
  sim.moving = false;
  sim.currentSpeed = 0;
  sim.turning = false;
  sim.distanceWalked = 0;
  if (modelV2 && modelSprites.ready() && reachedTarget && sim.modelStartDistance >= window.PochiModelSpritesV2.START_PX && !reducedMotion()) {
    sim.modelArrivalPhase = sim.modelPhase;
    sim.modelSettleTime = window.PochiModelSpritesV2.SETTLE_S;
    ensureLoop();
  } else {
    sim.modelSettleTime = 0;
  }
  sim.modelStartDistance = 0;
  sim.modelPhase = 0;
  window.pochi.settled({ x: sim.x, y: sim.y, reachedTarget });
}

// The whole appearance rule, in one place. Walking frames come from
// distance travelled; everything else is a static sprite (with the
// pose/expression alternation for states that have both).
function spriteSrcFor(now) {
  if (now < debugUntil) {
    return assetPath('expressions', DEBUG_EXPRESSIONS[debugIndex]);
  }
  if (sim.turning) {
    return assetPath('walk_cycle', WALK_SETS[sim.walkSet][0]);
  }
  if (sim.moving) {
    const stride = STRIDE_PX[sim.walkSet];
    const i = Math.floor(sim.distanceWalked / stride) % WALK_SEQUENCE.length;
    return assetPath('walk_cycle', WALK_SETS[sim.walkSet][WALK_SEQUENCE[i]]);
  }
  if (latest.pose && Math.floor(now / IDLE_ALTERNATE_MS) % 2 === 0) {
    return assetPath('poses', latest.pose);
  }
  // Plain idle deliberately does NOT fall back to the expression sprite.
  // expressions/ is bust-only (chest-up), not full-body, so it doesn't match
  // the scale/framing used everywhere else on screen. IDLE_STANDING is the
  // one pose that's a neutral full-body upright stance.
  if (!latest.pose) {
    return assetPath(IDLE_STANDING.kind, IDLE_STANDING.name);
  }
  return assetPath('expressions', latest.expression || 'happy');
}

// Vertical bob and lateral sway for the current point in the gait, keyed off
// distance travelled so it stays welded to the frame the walk cycle is
// showing. WALK_SEQUENCE is [contact, passing, contact, passing], one frame
// advance per STRIDE_PX, so a full gait cycle is 4 advances and a single
// step is 2.
function gaitOffset() {
  if (!sim.moving) return { x: 0, y: 0 };
  const bobAmp = GAIT_BOB_PX[sim.walkSet] || 0;
  const swayAmp = GAIT_SWAY_PX[sim.walkSet] || 0;
  if (!bobAmp && !swayAmp) return { x: 0, y: 0 };

  const advances = sim.distanceWalked / STRIDE_PX[sim.walkSet];

  // One rise-and-fall per step: lowest exactly on the contact frames
  // (advance 0, 2), highest on the passing frames (advance 1, 3).
  const bobPhase = advances % 2;
  const y = -bobAmp * (1 - Math.cos(Math.PI * bobPhase)) / 2;

  // Weight shifts to the other leg each step, so sway runs on the full
  // 4-advance cycle: peaks at one passing, troughs at the opposite one.
  const swayPhase = advances % 4;
  const x = swayAmp * Math.sin((Math.PI * swayPhase) / 2);

  return { x, y };
}

function breathingScale(now) {
  if (reducedMotion()) return 1;
  if (sim.moving || sim.gliding || dragging || sim.jumpVelocity || sim.jumpY || sim.landingTime || latest.state !== 'idle') return 1;
  return 1 + BREATH_SCALE * (1 - Math.cos(2 * Math.PI * now / BREATH_PERIOD_MS)) / 2;
}

function idleMicroMotion(now) {
  if (reducedMotion()) return { blink: 1, glance: 0 };
  if (latest.state !== 'idle' || sim.moving || sim.gliding || dragging ||
      sim.jumpVelocity || sim.jumpY || sim.landingTime || debugUntil > now) {
    return { blink: 1, glance: 0 };
  }
  const phase = now % BLINK_PERIOD_MS;
  const blink = phase < BLINK_DURATION_MS
    ? 1 - 0.014 * Math.sin(Math.PI * phase / BLINK_DURATION_MS)
    : 1;
  const glancePhase = now % EYE_GLANCE_PERIOD_MS;
  const glance = glancePhase < 1200
    ? EYE_GLANCE_PX * Math.sin(Math.PI * glancePhase / 1200)
    : 0;
  return { blink, glance };
}

function idlePosture(now) {
  if (reducedMotion()) return { shift: 0, tilt: 0 };
  if (latest.state !== 'idle' || sim.moving || sim.gliding || dragging ||
      sim.jumpVelocity || sim.jumpY || sim.landingTime || debugUntil > now) {
    return { shift: 0, tilt: 0 };
  }
  const phase = now % POSTURE_PERIOD_MS;
  // Active only for the middle half of the cycle; never permanently leaning.
  if (phase < POSTURE_PERIOD_MS * 0.25 || phase > POSTURE_PERIOD_MS * 0.75) {
    return { shift: 0, tilt: 0 };
  }
  const progress = (phase / POSTURE_PERIOD_MS - 0.25) * 2;
  const envelope = Math.sin(Math.PI * progress) ** 2;
  return {
    shift: POSTURE_SHIFT_PX * envelope,
    tilt: POSTURE_TILT_DEG * envelope
  };
}

function modelV2State(now) {
  return {
    heading: sim.modelHeading, moving: sim.moving, turning: sim.turning,
    phase: sim.modelPhase, jumpY: sim.jumpY, jumpVelocity: sim.jumpVelocity,
    landing: sim.landingTime, reduce: reducedMotion(), now,
    pose: latest.pose, expression: latest.expression, state: latest.state, gait: latest.gait,
    dragging, gliding: sim.gliding, startDistance: sim.modelStartDistance,
    settleRemaining: sim.modelSettleTime, arrivalPhase: sim.modelArrivalPhase,
    debugExpression: now < debugUntil ? DEBUG_EXPRESSIONS[debugIndex] : null
  };
}

function renderedModelFrame(now) {
  if (modelV2) return modelSprites.frame(modelV2State(now));
  if (!modelSprites || now < debugUntil || dragging || sim.gliding) return null;
  const standing = latest.state === 'idle' && !latest.pose;
  const walking = latest.state === 'walking' && latest.gait !== 'sleepy' &&
    (!latest.pose || latest.pose === 'walking');
  if (!standing && !walking) return null;
  return modelSprites.frame({
    heading: sim.modelHeading, moving: sim.moving, turning: sim.turning,
    phase: sim.modelPhase, jumpY: sim.jumpY, jumpVelocity: sim.jumpVelocity,
    landing: sim.landingTime, reduce: reducedMotion(), now
  });
}

function render(now) {
  const transform = `translate3d(${sim.x.toFixed(2)}px, ${(sim.y + sim.jumpY).toFixed(2)}px, 0)`;
  if (transform !== lastTransform) {
    wrap.style.transform = transform;
    lastTransform = transform;
  }

  const modelFrame = renderedModelFrame(now);
  const src = modelFrame ? modelFrame.src : spriteSrcFor(now);
  if (src !== lastSrc) {
    sprite.src = src;
    lastSrc = src;
  }

  // Flip is listed last so it resolves first, leaving the bob/sway translate
  // in unmirrored screen space rather than being flipped along with her.
  const flip = (modelFrame ? modelFrame.flip : sim.walkSet === 'side' && sim.facingLeft) ? 'scaleX(-1)' : '';
  const gait = modelFrame ? { x: 0, y: 0 } : gaitOffset();
  const landing = landingScale();
  const recovery = sim.landingTime > 0 && !(modelV2 && modelFrame)
    ? `scale(${landing.x.toFixed(4)}, ${landing.y.toFixed(4)})` : '';
  const breath = modelFrame ? 1 : breathingScale(now);
  const micro = modelFrame ? { blink: 1, glance: 0 } : idleMicroMotion(now);
  const posture = modelFrame ? { shift: 0, tilt: 0 } : idlePosture(now);
  const breathe = breath !== 1 ? `scaleY(${breath.toFixed(4)})` : '';
  const glance = micro.glance ? `translateX(${micro.glance.toFixed(3)}px)` : '';
  const blink = micro.blink !== 1 ? `scaleY(${micro.blink.toFixed(4)})` : '';
  const shift = posture.shift ? `translateX(${posture.shift.toFixed(3)}px)` : '';
  const tilt = posture.tilt ? `rotate(${posture.tilt.toFixed(3)}deg)` : '';
  // Scale is centered at the feet by anchoring the transform origin.
  const spriteTransform = [
    (gait.x || gait.y) ? `translate(${gait.x.toFixed(2)}px, ${gait.y.toFixed(2)}px)` : '',
    recovery, breathe, blink, glance, shift, tilt, flip
  ].filter(Boolean).join(' ');
  if (spriteTransform !== lastSpriteTransform) {
    sprite.style.transform = spriteTransform;
    lastSpriteTransform = spriteTransform;
  }
}

// The loop only runs while something is genuinely animating. This window
// is a fullscreen transparent overlay, so an always-on rAF makes the
// compositor redraw the whole screen 60x a second even when she's stood
// still — which is most of the time, and cost ~26% of a core.
function isAnimating() {
  return sim.moving || sim.gliding || sim.jumpVelocity !== 0 || sim.jumpY !== 0 || sim.landingTime > 0 || (modelV2 && sim.modelSettleTime > 0) || dragging || performance.now() < debugUntil;
}

function ensureLoop() {
  // Transition to active motion cancels idle wakeups immediately. Otherwise
  // an old idle timeout can redraw the fullscreen transparent overlay mid-walk.
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (loopRunning) return;
  loopRunning = true;
  lastFrameTime = performance.now();
  requestAnimationFrame(loop);
}

// Declared before use by loop() below; see scheduleFrame().

function scheduleFrame() {
  requestAnimationFrame(loop);
}

function loop(now) {
  // Stay on rAF (vsync-aligned, no tearing) but only do work every other
  // frame. Pacing with setTimeout instead was measurably cheaper but landed
  // at ~22fps once the timer and the vsync wait stacked up; the extra ~3%
  // of a core buys a true, even 30fps, which matters more here.
  if (now - lastFrameTime < MIN_FRAME_MS - 1) {
    requestAnimationFrame(loop);
    return;
  }
  const dt = Math.min((now - lastFrameTime) / 1000, MAX_FRAME_DT);
  lastFrameTime = now;

  if (sim.moving && !dragging) {
    if (sim.turning) {
      // Stop before pivoting; turning in place never advances walk frames.
      sim.currentSpeed = Math.max(0, sim.currentSpeed - WALK_BRAKE_PX_S2 * dt);
      if (sim.currentSpeed <= 0) {
        const difference = shortestAngle(sim.heading, sim.turnTarget);
        const turnStep = Math.max(-TURN_RATE_RAD_S * dt,
          Math.min(TURN_RATE_RAD_S * dt, difference));
        sim.heading += turnStep;
        faceHeading(sim.heading);
        if (Math.abs(difference) <= TURN_EPSILON_RAD ||
            Math.abs(turnStep - difference) < 0.000001) {
          sim.heading = sim.turnTarget;
          faceHeading(sim.heading);
          sim.turning = false;
          if (modelV2) { sim.modelStartDistance = 0; sim.modelPhase = 0; }
        }
      }
    } else {
    const dx = sim.targetX - sim.x;
    const dy = sim.targetY - sim.y;
    const remaining = Math.hypot(dx, dy);
    if (remaining < 0.5) {
      sim.x = sim.targetX;
      sim.y = sim.targetY;
      stopMoving(true);
    } else {
      // Braking envelope: v^2 <= 2*a*distance. This makes arrival gentle
      // while retaining the existing max normal/sleepy speeds.
      const safeSpeed = Math.min(sim.cruiseSpeed * (modelV2 ? modelSprites.speedFactor(Math.atan2(dy, dx)) : 1), Math.sqrt(2 * WALK_BRAKE_PX_S2 * remaining));
      const rate = safeSpeed < sim.currentSpeed ? WALK_BRAKE_PX_S2 : WALK_ACCEL_PX_S2;
      const delta = rate * dt;
      const nextSpeed = sim.currentSpeed + Math.max(-delta, Math.min(delta, safeSpeed - sim.currentSpeed));
      const step = Math.min(remaining, (sim.currentSpeed + nextSpeed) * 0.5 * dt);
      sim.currentSpeed = nextSpeed;

      const ux = dx / remaining;
      const uy = dy / remaining;
      sim.x += ux * step;
      sim.y += uy * step;
      sim.distanceWalked += step;
      sim.heading = Math.atan2(uy, ux);
      updateViewSet(ux, uy);
      if (modelV2 && modelSprites.ready()) {
        const startPx = window.PochiModelSpritesV2.START_PX;
        const prior = sim.modelStartDistance;
        sim.modelStartDistance += step;
        const gaitStep = Math.max(0, sim.modelStartDistance - startPx) - Math.max(0, prior - startPx);
        sim.modelPhase = modelSprites.advance(sim.modelPhase, sim.modelHeading, gaitStep);
      } else if (modelSprites) sim.modelPhase = modelSprites.advance(sim.modelPhase, sim.modelHeading, step);

      if (step >= remaining || remaining - step < 0.5) {
        sim.x = sim.targetX;
        sim.y = sim.targetY;
        stopMoving(true);
      }
    }
    }
  }

  if (!dragging) updateJump(dt);
  if (sim.gliding) updateGlide(dt);
  if (sim.landingTime > 0) sim.landingTime = Math.max(0, sim.landingTime - dt);
  if (modelV2 && sim.modelSettleTime > 0) sim.modelSettleTime = Math.max(0, sim.modelSettleTime - dt);
  render(now);

  if (isAnimating()) {
    scheduleFrame();
  } else {
    // Standing still: hand off to a cheap timer that only wakes up when
    // the idle pose/expression is actually due to swap. Movement and
    // walk-frames are still driven solely by the rAF loop above — these
    // two never run at the same time, so nothing can desync.
    loopRunning = false;
    scheduleIdleRefresh();
  }
}

function scheduleIdleRefresh() {
  clearTimeout(idleTimer);
  idleTimer = null;
  if (isAnimating()) return;
  const now = performance.now();
  if (modelV2 && modelSprites.ready()) {
    const delay = modelSprites.idleDelay(modelV2State(now));
    if (delay === null) return;
    idleTimer = setTimeout(() => {
      if (isAnimating()) return;
      render(performance.now()); scheduleIdleRefresh();
    }, Math.max(16, delay));
    return;
  }
  const breathing = latest.state === 'idle' && !reducedMotion();
  if (!breathing && !latest.pose) return;
  const nextBoundary = (Math.floor(now / IDLE_ALTERNATE_MS) + 1) * IDLE_ALTERNATE_MS;
  const modelIdleDelay = breathing && renderedModelFrame(now) ? modelSprites.idleDelay(now) : null;
  const breathInterval = modelIdleDelay ?? BREATH_SAMPLE_MS;
  const delay = breathing
    ? Math.min(breathInterval, latest.pose ? nextBoundary - now : breathInterval)
    : nextBoundary - now;
  idleTimer = setTimeout(() => {
    if (isAnimating()) return;
    render(performance.now());
    scheduleIdleRefresh();
  }, Math.max(16, delay));
}

function applyState(data) {
  const priorState = latest.state;
  latest = data;
  debugUntil = 0; // a real state update always beats the debug preview

  if (data.dialogue) {
    bubble.textContent = data.dialogue;
    bubble.classList.add('visible');
  } else {
    bubble.classList.remove('visible');
  }

  // Chapter 23: sound is orthogonal to pose/expression/dialogue above —
  // playing it here means it fires exactly once per sendUpdate() from
  // main.js, regardless of what else that update changed.
  if (data.sound) {
    try { window.pochiSound.play(data.sound); } catch (_) { /* sound is enhancement, never load-bearing */ }
  }

  // While a release is still gliding, unrelated display updates must not
  // interrupt the drag-end handshake. Real movement/placement takes priority.
  if (sim.gliding && !data.place && !data.target && data.state === priorState) {
    return;
  }
  if (dragging) return; // user has hold of her; ignore positioning intent
  // Redundant updates in the same state must not cancel an in-flight jump
  // or the landing recovery. Only a real state/position change interrupts it.
  if (data.state !== priorState || data.place || data.target) {
    sim.jumpY = 0;
    sim.jumpVelocity = 0;
    sim.landingTime = 0;
  }

  if (data.place) {
    finishGlide();
    const position = clampToOverlay(data.place.x, data.place.y);
    sim.x = position.x;
    sim.y = position.y;
    sim.currentSpeed = 0;
    stopMoving(false);
  }

  if (data.target) {
    finishGlide();
    const target = clampToOverlay(data.target.x, data.target.y);
    const dx = target.x - sim.x;
    const dy = target.y - sim.y;
    // M2.3 L2: a target already beneath Pochi is an arrival, not a walk.
    // Acknowledge it even when stationary: main.js may be waiting on the
    // arrival IPC before scheduling the next wander leg.
    if (Math.hypot(dx, dy) <= 0.5) {
      sim.x = target.x;
      sim.y = target.y;
      sim.targetX = target.x;
      sim.targetY = target.y;
      if (sim.moving) stopMoving(true);
      else window.pochi.settled({ x: sim.x, y: sim.y, reachedTarget: true });
      render(performance.now());
      scheduleIdleRefresh();
      return;
    }
    if (modelV2 && !sim.moving) {
      sim.modelStartDistance = 0; sim.modelPhase = 0; sim.modelSettleTime = 0;
    }
    if (sim.moving) {
      const desiredHeading = Math.atan2(dy, dx);
      const difference = Math.abs(shortestAngle(sim.heading, desiredHeading));
      // A sharp retarget becomes a brief stop-and-pivot. Slight corrections
      // continue normally, avoiding jitter near the 60-degree threshold.
      if (difference >= SHARP_TURN_RAD) {
        sim.turning = true;
        sim.turnTarget = desiredHeading;
      } else if (sim.turning) {
        sim.turnTarget = desiredHeading;
      }
    }
    sim.targetX = target.x;
    sim.targetY = target.y;
    sim.speed = SPEEDS[data.gait] || SPEEDS.normal;
    sim.cruiseSpeed = adaptiveCruiseSpeed(Math.hypot(dx, dy), sim.speed);
    // distanceWalked deliberately carries over on a retarget, so being
    // redirected mid-stride continues the gait instead of hitching.
    sim.moving = true;
    ensureLoop();
  } else {
    stopMoving(false);
    render(performance.now());
    scheduleIdleRefresh();
  }
}

// Resizing the virtual desktop (dock/monitor changes) cannot strand Pochi
// outside the updated overlay. Finish a throw once, then restore in-bounds.
window.addEventListener('resize', () => {
  if (sim.gliding) finishGlide();
  const bounded = clampToOverlay(sim.x, sim.y);
  sim.x = bounded.x;
  sim.y = bounded.y;
  if (dragging && dragCandidate && dragCandidate.active) {
    // Keep drag sample anchors aligned after overlay size changes.
    dragCandidate.lastSample = { x: sim.x, y: sim.y, time: performance.now() };
    dragCandidate.velocity = { x: 0, y: 0 };
  }
  if (sim.moving) {
    const target = clampToOverlay(sim.targetX, sim.targetY);
    sim.targetX = target.x;
    sim.targetY = target.y;
  }
  render(performance.now());
});

// Repaint immediately when the OS motion preference changes. Avoid a
// standing timer when the user has asked for reduced motion.
if (motionPreference) {
  const onMotionPreferenceChange = () => {
    render(performance.now());
    scheduleIdleRefresh();
  };
  if (motionPreference.addEventListener) motionPreference.addEventListener('change', onMotionPreferenceChange);
  else if (motionPreference.addListener) motionPreference.addListener(onMotionPreferenceChange);
}

window.pochi.onState(applyState);
render(performance.now());
scheduleIdleRefresh();

// Debug/dev affordance: clicking Pochi while she's actively nagging about
// water/food/breaks acknowledges the nag; otherwise it previews the next
// expression. The preview is a timestamp the render function reads, not a
// timer that suspends anything — she keeps walking underneath it and the
// walk frames resume exactly in step when it expires.
sprite.addEventListener('click', (event) => {
  // Explicit opt-in: Ctrl+click performs one small jump, leaving the normal
  // click/double-click, nag resolution, and mini-game semantics untouched.
  if (consumeDragClick(performance.now())) return;
  if (event.ctrlKey && latest.state === 'idle') {
    startJump();
    return;
  }

  if (RESOLVABLE.includes(latest.state)) {
    window.pochi.resolveNag(latest.state.replace('nagging_', ''));
    return;
  }

  // Mini-game: a click only counts as a catch while a round is genuinely
  // live (latest.state === 'minigame_round'). Between rounds she's
  // showing 'minigame_miss'/'minigame_catch' instead, so a click during
  // those brief pauses correctly falls through to the debug-cycle below
  // rather than racing the main-process round timer.
  if (latest.state === 'minigame_round') {
    window.pochi.gameClick();
    return;
  }

  debugIndex = (debugIndex + 1) % DEBUG_EXPRESSIONS.length;
  debugUntil = performance.now() + DEBUG_PREVIEW_MS;
  ensureLoop(); // runs until the preview expires, then settles back
});

// Chapter 41: double-click starts/stops a Pomodoro session. main.js's
// toggle() owns the active/inactive decision — this just sends intent,
// same division of responsibility as every other click handler here.
// Known rough edge: the two single clicks a native dblclick fires before
// this handler runs still hit the click listener above (a resolve-nag or
// a debug-cycle flicker) before the toggle takes effect. Accepted for v1
// as the simplest implementation; a click/dblclick disambiguation timer
// would fix it at the cost of adding latency to the single-click nag
// resolve, which should stay instant since it's a real feature, not a
// dev affordance.
sprite.addEventListener('dblclick', () => {
  window.pochi.togglePomodoro();
});

// Click-through everywhere except directly over Pochi's sprite.
let lastIgnore = null;
window.addEventListener('mousemove', (event) => {
  const rect = sprite.getBoundingClientRect();
  const inside = event.clientX >= rect.left && event.clientX <= rect.right &&
    event.clientY >= rect.top && event.clientY <= rect.bottom;
  if (inside !== lastIgnore) {
    lastIgnore = inside;
    window.pochi.setIgnoreMouse(!inside);
  }
});

// Manual drag: right-click-drag, or left-click-and-hold-drag, relocates
// Pochi anywhere on screen and overrides whatever the wander logic was
// doing. A plain quick left click still falls through to the click handler
// above — drag only engages once the pointer moves past a small threshold,
// or immediately for right-click, which has no competing click behavior.
let dragCandidate = null;

sprite.addEventListener('contextmenu', (event) => event.preventDefault());

sprite.addEventListener('mousedown', (event) => {
  if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
  // Only primary/secondary buttons initiate a drag. Middle/auxiliary
  // buttons must not capture listeners or block the next real gesture.
  if (event.button !== 0 && event.button !== 2) return;
  if (dragCandidate) return;
  const rect = wrap.getBoundingClientRect();
  dragCandidate = {
    button: event.button,
    startX: event.clientX,
    startY: event.clientY,
    grabOffsetX: event.clientX - rect.left,
    grabOffsetY: event.clientY - rect.top,
    active: false,
    // Captured once, at gesture start -- a round transitioning mid-hold
    // (round -> catch/miss) shouldn't retroactively change how this
    // particular gesture is treated.
    isMinigameTap: latest.state === 'minigame_round',
    startTime: performance.now()
  };
  window.addEventListener('mousemove', onDragMove);
  window.addEventListener('mouseup', onDragUp);
  if (event.button === 2) event.preventDefault();
});

function beginDrag() {
  finishGlide();
  dragCandidate.active = true;
  dragCandidate.lastSample = { x: sim.x, y: sim.y, time: performance.now() };
  dragCandidate.velocity = { x: 0, y: 0 };
  stopMoving(false);
  sim.jumpY = 0;
  sim.jumpVelocity = 0;
  sim.landingTime = 0;
  dragging = true;
  debugUntil = 0;
  sprite.classList.add('is-dragging');
  window.pochi.setIgnoreMouse(false);
  window.pochi.dragStart();
  ensureLoop();
}

function onDragMove(event) {
  if (!dragCandidate) return;
  if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
  // If the initiating button is no longer held, the OS/browser dropped
  // mouseup. End safely with no invented release velocity or throw.
  // Synthetic forwarded events may omit buttons, so only inspect a number.
  if (typeof event.buttons === 'number' &&
      (event.buttons & (dragCandidate.button === 2 ? 2 : 1)) === 0) {
    cancelDragOnBlur();
    return;
  }

  if (!dragCandidate.active) {
    if (dragCandidate.button !== 2 && dragCandidate.isMinigameTap &&
        performance.now() - dragCandidate.startTime < MINIGAME_DRAG_HOLD_MS) {
      // Too soon to be an intentional drag -- a real tap-click, synthetic
      // or human, is released well inside this window; any movement seen
      // this early is unrelated screen-wide mouse traffic riding along on
      // forward:true, not this gesture actually moving anywhere.
      return;
    }
    const dist = Math.hypot(event.clientX - dragCandidate.startX, event.clientY - dragCandidate.startY);
    if (dragCandidate.button === 2 || dist > DRAG_THRESHOLD_PX) {
      beginDrag();
    } else {
      return;
    }
  }

  // Written straight into the simulation; the loop renders it next frame.
  const nextX = event.clientX - dragCandidate.grabOffsetX;
  const nextY = event.clientY - dragCandidate.grabOffsetY;
  const now = performance.now();
  const previous = dragCandidate.lastSample;
  const elapsed = now - previous.time;
  if (elapsed >= 8 && elapsed <= GLIDE_SAMPLE_MAX_AGE_MS) {
    dragCandidate.velocity = {
      x: (nextX - previous.x) * 1000 / elapsed,
      y: (nextY - previous.y) * 1000 / elapsed
    };
  } else {
    dragCandidate.velocity = { x: 0, y: 0 };
  }
  dragCandidate.lastSample = { x: nextX, y: nextY, time: now };
  const bounded = clampToOverlay(nextX, nextY);
  sim.x = bounded.x;
  sim.y = bounded.y;
}

// M2.1 L3: losing focus can swallow the mouseup. Cancel a held drag
// safely rather than leaving the pet in an endless dragging state.
function cancelDragOnBlur() {
  if (!dragCandidate) return;
  window.removeEventListener('mousemove', onDragMove);
  window.removeEventListener('mouseup', onDragUp);
  const wasDragging = dragCandidate.active;
  dragCandidate = null;
  if (!wasDragging) return;
  dragging = false;
  suppressClickUntil = 0;
  sprite.classList.remove('is-dragging');
  window.pochi.dragEnd({ x: sim.x, y: sim.y });
  render(performance.now());
  scheduleIdleRefresh();
}
window.addEventListener('blur', cancelDragOnBlur);

// M2.2 L1: Escape cancels a drag safely, including during an initial
// mouse hold. A held pet is released at its current bounded position;
// no throw momentum is inferred from an intentional cancellation.
window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !dragCandidate) return;
  event.preventDefault();
  cancelDragOnBlur();
});

function onDragUp(event) {
  // The OS may send mouseup from a different button during a gesture.
  // Ignore it until the button that began the drag is released.
  if (dragCandidate && event && typeof event.button === 'number' &&
      event.button !== dragCandidate.button) return;
  window.removeEventListener('mousemove', onDragMove);
  window.removeEventListener('mouseup', onDragUp);

  if (dragCandidate && dragCandidate.active) {
    const bounded = clampToOverlay(sim.x, sim.y);
    sim.x = bounded.x;
    sim.y = bounded.y;
    suppressClickUntil = dragCandidate.button === 0
      ? performance.now() + DRAG_CLICK_SUPPRESS_MS : 0;
    dragging = false;
    sprite.classList.remove('is-dragging');
    const age = performance.now() - dragCandidate.lastSample.time;
    const speed = Math.hypot(dragCandidate.velocity.x, dragCandidate.velocity.y);
    const isThrow = age <= GLIDE_SAMPLE_MAX_AGE_MS && speed >= THROW_TRIGGER_SPEED;
    const maxSpeed = isThrow ? THROW_MAX_SPEED : GLIDE_MAX_SPEED;
    const factor = speed > maxSpeed ? maxSpeed / speed : 1;
    if (age <= GLIDE_SAMPLE_MAX_AGE_MS && speed >= GLIDE_MIN_SPEED) {
      sim.throwing = isThrow;
      sim.throwBounces = 0;
      sim.glideVX = dragCandidate.velocity.x * factor;
      sim.glideVY = dragCandidate.velocity.y * factor;
      sim.gliding = true;
      ensureLoop();
    } else {
      window.pochi.dragEnd({ x: sim.x, y: sim.y });
    }
    scheduleIdleRefresh();
  }

  dragCandidate = null;
}
