'use strict';

// Local-only sprite clips rendered from the original painted model.
// The manifest records camera-projected stride at the actual 144px display size.
(() => {
  const ROOT = '../assets/model-sprites-v2/';
  const M = window.PochiV2Manifest;
  const STEP = Math.PI / 8;
  const START_PX = 5;
  const SETTLE_S = .18;
  const CACHE_FRAMES = 144;
  const POSE_MS = { dance: 180, laugh: 220 };
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const wrap = x => ((x % 1) + 1) % 1;
  const framePath = (clip, view, i) => ROOT + `${clip}-${view}-${String(i).padStart(2, '0')}.webp`;
  function direction(heading) {
    const x = Math.cos(heading), y = Math.sin(heading);
    const flip = x < -1e-9;
    const angle = Math.atan2(y, Math.abs(x));
    const i = clamp(Math.round(angle / STEP) + 4, 0, 8);
    const view = 'v' + i;
    return { view, flip, angleError: angle - (i - 4) * STEP, stride: M.views[view].stridePx };
  }
  function poseClip(pose, expr, state) {
    const e = expr || 'happy';
    if (pose === 'reading') return 'reading';
    if (pose === 'sleeping_pillow' || state === 'sleeping')
      return e === 'worried' ? 'sleep-worried' : e === 'tired' ? 'sleep-tired' : 'sleep';
    if (pose === 'water_bottle' || state === 'nagging_water')
      return e === 'angry' ? 'water-angry' : e === 'smug' ? 'water-smug' : 'water';
    if (pose === 'charger' || state === 'nagging_battery') return e === 'angry' ? 'charger-angry' : 'charger';
    if (pose === 'laughing_pose') return 'laugh';
    if (pose === 'dancing' || state === 'celebrating') return 'dance';
    if (pose === 'arms_crossed') {
      const key = 'arms-' + e;
      return M.poseClips[key] ? key : 'arms-crossed';
    }
    if (e === 'happy' && (!pose || pose === 'walking')) return 'idle';
    const key = 'expr-' + e;
    return M.poseClips[key] ? key : 'expr-happy';
  }
  function select(s) {
    const d = direction(s.heading);
    const poseView = Math.abs(Math.cos(s.heading)) > .38 ? 'three-quarter' : 'front';
    const pose = clip => ({ clip, view: poseView, flip: d.flip,
      index: s.reduce ? 0 : Math.floor(s.now / (POSE_MS[clip] || 650)) % M.poseClips[clip],
      interval: POSE_MS[clip] || 650 });
    const gait = (clip, index = 0, interval = null) => ({ ...d, clip, index, interval });
    if (s.dragging || s.gliding) return pose('hold');
    if (s.debugExpression) return pose(M.poseClips['expr-' + s.debugExpression] ? 'expr-' + s.debugExpression : 'expr-happy');
    if (!s.reduce && (s.jumpY || s.jumpVelocity || s.landing)) {
      return gait('jump', s.landing ? 2 : s.jumpY < -17 ? 1 : s.jumpVelocity < 0 ? 0 : 2);
    }
    if (s.turning || (s.reduce && s.moving)) return gait('idle');
    if (s.moving) {
      if (s.startDistance < START_PX) return gait('start', Math.min(3, Math.floor(s.startDistance / START_PX * 4)));
      return gait(s.gait === 'sleepy' ? 'sleepy-walk' : 'walk', Math.floor(wrap(s.phase) * 12));
    }
    const clip = poseClip(s.pose, s.expression, s.state);
    if (clip === 'idle') {
      if (!s.reduce && s.settleRemaining > 0) {
        const quarter = Math.round(wrap(s.arrivalPhase) * 4) % 4;
        return gait('settle' + quarter, clamp(Math.floor((1 - s.settleRemaining / SETTLE_S) * 3), 0, 2));
      }
      return gait('idle', s.reduce ? 0 : Math.floor(s.now / 600) % 6, 600);
    }
    return pose(clip);
  }

  function create(ImageType, onReady) {
    let active = false, disabled = false, last = null;
    let loading = false, pending = null, held = 0;
    const cache = new Map();
    const initial = { clip: 'idle', view: 'v8' };
    const key = s => s.clip + ':' + s.view;
    const count = s => (M.gaitClips[s.clip] || M.poseClips[s.clip]);
    const disable = () => { disabled = true; active = false; cache.clear(); pending = null; held = 0; last = null; };
    function touch(k) {
      const group = cache.get(k);
      if (!group) return null;
      cache.delete(k); cache.set(k, group);
      return group;
    }
    function trim(extra) {
      for (const [k, group] of cache) {
        if (held + extra <= CACHE_FRAMES) break;
        if (k === key(initial)) continue;
        cache.delete(k); held -= group.length;
      }
    }
    // At most one complete clip-view is decoding. Latest requested clip wins.
    // A neutral, decoded 3D image stays on screen while a new group loads.
    async function drain(s) {
      if (disabled || loading) return;
      loading = true;
      const k = key(s);
      try {
        const n = count(s);
        trim(n);
        const images = [];
        for (let i = 0; i < n; i++) {
          const im = new ImageType();
          im.src = framePath(s.clip, s.view, i);
          images.push(im);
        }
        await Promise.all(images.map(im => im.decode()));
        if (disabled) return;
        cache.set(k, images);
        held += n;
        active = true;
        loading = false;
        if (pending && key(pending) === k) pending = null;
        onReady();
        const next = pending;
        pending = null;
        if (next && !cache.has(key(next))) drain(next);
      } catch (_) {
        loading = false; disable(); onReady();
      }
    }
    drain(initial);
    function request(s) {
      if (cache.has(key(s)) || disabled) return;
      if (loading) pending = s;
      else drain(s);
    }
    return {
      disable,
      owns: p => typeof p === 'string' && p.startsWith(ROOT),
      ready: () => active,
      stats: () => ({ held, groups: cache.size, loading, disabled, budget: CACHE_FRAMES }),
      // Use only longitudinal displacement in the closest authored view.
      // Quantization error is bounded by half a 22.5 degree sector.
      advance(phase, heading, distance) {
        if (!active) return wrap(phase + distance / 45);
        const d = direction(heading);
        return wrap(phase + distance * Math.cos(d.angleError) / d.stride);
      },
      speedFactor(heading) {
        return active ? direction(heading).stride / M.views.v4.stridePx : 1;
      },
      frame(s) {
        if (!active) return null;
        const q = select(s);
        if (touch(key(q))) {
          last = { ...q, src: framePath(q.clip, q.view, q.index) };
          // Warm the next likely transition without blocking the visible clip.
          if (q.clip === 'start') request({ clip: s.gait === 'sleepy' ? 'sleepy-walk' : 'walk', view: q.view });
          else if (q.clip === 'walk' || q.clip === 'sleepy-walk') {
            const quarter = Math.round(wrap(s.phase) * 4) % 4;
            request({ clip: 'settle' + quarter, view: q.view });
          }
          return last;
        }
        request(q);
        if (last && last.view === q.view && last.flip === q.flip &&
            touch(key(last)) && ['start','walk','sleepy-walk','settle0','settle1','settle2','settle3','idle'].includes(last.clip) &&
            ['start','walk','sleepy-walk','settle0','settle1','settle2','settle3','idle'].includes(q.clip)) return last;
        // On a cache miss prefer a neutral 3D stance, never a differently
        // drawn character. If the relevant idle is cached, face correctly.
        const d = direction(s.heading);
        const neutral = { clip: 'idle', view: d.view, flip: d.flip };
        if (touch(key(neutral))) return { ...neutral, src: framePath('idle', d.view, 0) };
        return { clip: 'idle', view: 'v8', flip: false, src: framePath('idle', 'v8', 0) };
      },
      idleDelay(s) {
        if (!active || s.reduce) return null;
        const q = select(s);
        const interval = q.interval || 600;
        return interval - (s.now % interval);
      }
    };
  }

  if (M && M.version === 2) window.PochiModelSpritesV2 = { create, direction, select, poseClip, START_PX, SETTLE_S, CACHE_FRAMES };
})();
