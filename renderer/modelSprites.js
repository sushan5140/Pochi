'use strict';

(() => {
  const ROOT = '../assets/model-sprites/';
  const VIEWS = ['side', 'front-side', 'front', 'front-side',
    'side', 'back-side', 'back', 'back-side'];
  const COUNTS = { walk: 12, idle: 6, jump: 3 };
  const IDLE_FRAME_MS = 600;

  function framePath(clip, view, frame) {
    return ROOT + `${clip}-${view}-${String(frame).padStart(2, '0')}.webp`;
  }

  function create(ImageType, onReady) {
    let frames = null;
    let disabled = false;

    // Hold decoded images for the session. A broken or incomplete pack never
    // replaces any of the original sprites.
    const requested = new Map();
    for (const view of new Set(VIEWS)) {
      for (const [clip, count] of Object.entries(COUNTS)) {
        for (let i = 0; i < count; i++) {
          const path = framePath(clip, view, i);
          const image = new ImageType();
          image.src = path;
          requested.set(path, image);
        }
      }
    }
    Promise.all([...requested.values()].map(image => image.decode())).then(() => {
      if (disabled) return;
      frames = requested;
      onReady();
    }, () => { disabled = true; });

    return {
      disable() { disabled = true; frames = null; },
      owns(path) { return typeof path === 'string' && path.startsWith(ROOT); },
      advance(phase, heading, distance) {
        // A heading change changes projected stride length, not the current foot.
        const stride = Math.hypot(45 * Math.cos(heading), 34 * Math.sin(heading));
        return (phase + distance / stride) % 1;
      },
      frame({ heading, moving, turning, phase, jumpY, jumpVelocity, landing, reduce, now }) {
        if (!frames) return null;
        const octant = ((Math.round(heading / (Math.PI / 4)) % 8) + 8) % 8;
        const view = VIEWS[octant];
        const flip = octant >= 3 && octant <= 5;
        let clip = 'idle';
        let index = 0;
        if (!reduce) {
          if (jumpY || jumpVelocity) {
            clip = 'jump';
            index = jumpY < -17 ? 1 : jumpVelocity < 0 ? 0 : 2;
          } else if (moving && !turning) {
            clip = 'walk';
            index = Math.floor(phase * COUNTS.walk);
          } else if (!turning && !landing) {
            index = Math.floor(now / IDLE_FRAME_MS) % COUNTS.idle;
          }
        }
        return { src: framePath(clip, view, index), flip };
      },
      idleDelay(now) { return frames ? IDLE_FRAME_MS - (now % IDLE_FRAME_MS) : null; }
    };
  }

  window.PochiModelSprites = { create };
})();
