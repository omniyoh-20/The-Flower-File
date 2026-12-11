(function () {
  const canvas = document.getElementById("pixel-stage");
  if (!canvas) return;

  const ctx = canvas.getContext("2d", { alpha: true });
  const resetViewBtn = document.getElementById("reset-view-btn");
  const regrowBtn = document.getElementById("regrow-btn");
  const pauseBtn = document.getElementById("pause-btn");
  const lobbyBtn = document.getElementById("lobby-btn");

  const VALID_MODES = ["pot", "single", "bouquet"];
  let currentMode = "pot";
  const GROW_DURATION = 8.4;

  let pWidth = 340;
  let pHeight = 250;
  let zBuf = new Float32Array(pWidth * pHeight);
  let rBuf = new Uint8Array(pWidth * pHeight);
  let gBuf = new Uint8Array(pWidth * pHeight);
  let bBuf = new Uint8Array(pWidth * pHeight);
  let glowBuf = new Uint8Array(pWidth * pHeight);
  let matBuf = new Uint8Array(pWidth * pHeight);

  const offCanvas = document.createElement("canvas");
  const offCtx = offCanvas.getContext("2d");
  offCanvas.width = pWidth;
  offCanvas.height = pHeight;
  let imgData = offCtx.createImageData(pWidth, pHeight);

  const BAYER_4X4 = [
    [0 / 16 - 0.46875, 8 / 16 - 0.46875, 2 / 16 - 0.46875, 10 / 16 - 0.46875],
    [12 / 16 - 0.46875, 4 / 16 - 0.46875, 14 / 16 - 0.46875, 6 / 16 - 0.46875],
    [3 / 16 - 0.46875, 11 / 16 - 0.46875, 1 / 16 - 0.46875, 9 / 16 - 0.46875],
    [15 / 16 - 0.46875, 7 / 16 - 0.46875, 13 / 16 - 0.46875, 5 / 16 - 0.46875],
  ];

  const KEY_LIGHT = (function () {
    const lx = -0.58;
    const ly = 0.72;
    const lz = 0.38;
    const len = Math.hypot(lx, ly, lz);
    return { x: lx / len, y: ly / len, z: lz / len };
  })();

  const FILL_LIGHT = (function () {
    const lx = 0.76;
    const ly = -0.18;
    const lz = 0.62;
    const len = Math.hypot(lx, ly, lz);
    return { x: lx / len, y: ly / len, z: lz / len };
  })();

  const SPEC_HALF = (function () {
    const hx = KEY_LIGHT.x;
    const hy = KEY_LIGHT.y;
    const hz = KEY_LIGHT.z + 1.0;
    const len = Math.hypot(hx, hy, hz) || 1;
    return { x: hx / len, y: hy / len, z: hz / len };
  })();

  let isMotionPaused = false;
  let isRegrowDone = false;
  let isPhoneDevice = false;
  let isPortraitViewport = false;

  const fixedRotY = 0;
  const cosFixed = Math.cos(fixedRotY);
  const sinFixed = Math.sin(fixedRotY);

  let fovMultiplier = 1.62;
  let baseCamDist = 65.0;
  let closeCamDist = 37.0;
  let minWheelCamDist = 23.0;
  let maxWheelCamDist = 92.0;
  let currentCamDist = closeCamDist;
  let wheelCamDist = baseCamDist;
  let activeCamDist = baseCamDist;
  let activeCenterX = 0.5;
  let activeCenterY = 0.53;
  let activeZoomDetail = 0;

  let panX = 0;
  let panY = 0;
  let targetPanX = 0;
  let targetPanY = 0;

  let variationSeed = 1.0;
  let stalks = [];
  let startTime = performance.now();
  let lastFrameTime = startTime;
  let animTimeSec = 0.05;
  let uiTimeSec = 0;
  let hoverKey = null;
  let hitTargets = [];
  const particles = [];
  const lastDraw = { x: 0, y: 0, w: 1, h: 1 };

  function hash(n) {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return x - Math.floor(x);
  }

  function clamp(val, min, max) {
    return val < min ? min : val > max ? max : val;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function organicGrowCurve(t) {
    const c = clamp(t, 0, 1);
    const eased = 1 - Math.pow(1 - c, 2.55);
    const settle =
      c > 0.68 && c < 1.0
        ? Math.sin(((c - 0.68) / 0.32) * Math.PI * 1.25) * 0.016 * (1 - c)
        : 0;
    return clamp(eased + settle, 0, 1.01);
  }

  function applyStudioGhibliLighting(
    baseR,
    baseG,
    baseB,
    keyDot,
    fillDot,
    rim,
    spec,
    aoFactor
  ) {
    const tonal = clamp(
      (0.14 + keyDot * 0.78 + fillDot * 0.22 + rim * 0.42) * aoFactor,
      0.04,
      1.35
    );

    const shadowT = 1.0 - smoothstep(0.08, 0.44, tonal);
    const highlightT = smoothstep(0.56, 1.02, tonal);

    const exposure =
      lerp(0.36, 1.0, smoothstep(0.05, 0.58, tonal)) + highlightT * 0.34;

    const shadowTintR = 0.74;
    const shadowTintG = 0.78;
    const shadowTintB = 1.14;
    const midTintR = 1.0;
    const midTintG = 1.01;
    const midTintB = 0.99;
    const highTintR = 1.13;
    const highTintG = 1.08;
    const highTintB = 0.92;

    const gradeR = lerp(
      lerp(midTintR, shadowTintR, shadowT),
      highTintR,
      highlightT
    );
    const gradeG = lerp(
      lerp(midTintG, shadowTintG, shadowT),
      highTintG,
      highlightT
    );
    const gradeB = lerp(
      lerp(midTintB, shadowTintB, shadowT),
      highTintB,
      highlightT
    );

    const r = baseR * exposure * gradeR + rim * 40 + spec * 52;
    const g = baseG * exposure * gradeG + rim * 42 + spec * 48;
    const b = baseB * exposure * gradeB + rim * 50 + spec * 40;

    const vibrance = lerp(1.14, 1.3, 1.0 - shadowT * 0.6);
    const avg = (r + g + b) / 3;

    return [
      clamp(Math.round(avg + (r - avg) * vibrance), 0, 255),
      clamp(Math.round(avg + (g - avg) * vibrance), 0, 255),
      clamp(Math.round(avg + (b - avg) * vibrance), 0, 255),
    ];
  }

  function updateResetViewVisibility() {
    if (!resetViewBtn) return;
    const isPanned = Math.hypot(targetPanX, targetPanY) > 0.008;
    const isZoomed =
      isRegrowDone && Math.abs(wheelCamDist - baseCamDist) > 1.2;
    const showBtn = isPanned || isZoomed;
    resetViewBtn.classList.toggle("is-visible", showBtn);
    resetViewBtn.setAttribute("aria-hidden", String(!showBtn));
  }

  function resetToFullView() {
    targetPanX = 0;
    targetPanY = 0;
    wheelCamDist = baseCamDist;
    updateResetViewVisibility();
  }

  function resizePixelCanvas() {
    const vw = window.innerWidth || document.documentElement.clientWidth || 960;
    const vh = window.innerHeight || document.documentElement.clientHeight || 640;
    const coarsePointer =
      window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
    const mobileUA =
      /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
        navigator.userAgent || ""
      );

    isPhoneDevice =
      vw <= 768 || (coarsePointer && Math.min(vw, vh) <= 820) || mobileUA;
    isPortraitViewport = vh > vw;

    document.body.classList.toggle("is-phone", isPhoneDevice);
    document.body.classList.toggle("is-portrait", isPortraitViewport);

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(vw * dpr));
    canvas.height = Math.max(1, Math.round(vh * dpr));

    const pixelBlock = isPhoneDevice ? (isPortraitViewport ? 2.1 : 2.4) : 2.35;
    const targetW = clamp(Math.round(vw / pixelBlock), 190, 580);
    const targetH = clamp(Math.round(vh / pixelBlock), 170, 480);

    const aspectRatio = vw / Math.max(1, vh);
    const modeScale =
      currentMode === "single" ? 0.68 : currentMode === "bouquet" ? 1.04 : 1.07;

    if (aspectRatio < 0.85) {
      const narrowBoost = clamp(0.86 / Math.max(0.42, aspectRatio), 1.02, 1.82);
      baseCamDist = 66.0 * narrowBoost * modeScale;
      closeCamDist = 39.0 * narrowBoost * modeScale;
      minWheelCamDist = 24.0 * narrowBoost * modeScale;
      maxWheelCamDist = 96.0 * narrowBoost * modeScale;
      fovMultiplier = 1.56;
    } else if (aspectRatio < 1.25) {
      baseCamDist = 70.0 * modeScale;
      closeCamDist = 41.0 * modeScale;
      minWheelCamDist = 24.0 * modeScale;
      maxWheelCamDist = 94.0 * modeScale;
      fovMultiplier = 1.6;
    } else {
      baseCamDist = 65.0 * modeScale;
      closeCamDist = 37.0 * modeScale;
      minWheelCamDist = 23.0 * modeScale;
      maxWheelCamDist = 90.0 * modeScale;
      fovMultiplier = 1.64;
    }

    if (isRegrowDone) {
      wheelCamDist = clamp(wheelCamDist, minWheelCamDist, maxWheelCamDist);
    }

    if (targetW !== pWidth || targetH !== pHeight) {
      pWidth = targetW;
      pHeight = targetH;
      const len = pWidth * pHeight;
      zBuf = new Float32Array(len);
      rBuf = new Uint8Array(len);
      gBuf = new Uint8Array(len);
      bBuf = new Uint8Array(len);
      glowBuf = new Uint8Array(len);
      matBuf = new Uint8Array(len);
      offCanvas.width = pWidth;
      offCanvas.height = pHeight;
      imgData = offCtx.createImageData(pWidth, pHeight);
    }
  }

  function plotPixelPoint(
    wx,
    wy,
    wz,
    nx,
    ny,
    nz,
    baseR,
    baseG,
    baseB,
    glowFlag,
    matType,
    pointSize,
    aoFactor
  ) {
    const rx = wx * cosFixed + wz * sinFixed;
    const rz = -wx * sinFixed + wz * cosFixed;

    const depth = activeCamDist - rz;
    if (depth <= 4.0) return;

    const fovScale = (pHeight * fovMultiplier) / depth;
    const cx = Math.round(pWidth * activeCenterX + rx * fovScale);
    const cy = Math.round(pHeight * activeCenterY - wy * fovScale);

    const rnx = nx * cosFixed + nz * sinFixed;
    const rnz = -nx * sinFixed + nz * cosFixed;

    const keyDot = Math.max(
      0,
      rnx * KEY_LIGHT.x + ny * KEY_LIGHT.y + rnz * KEY_LIGHT.z
    );
    const fillDot = Math.max(
      0,
      rnx * FILL_LIGHT.x + ny * FILL_LIGHT.y + rnz * FILL_LIGHT.z
    );
    const rim = Math.pow(1.0 - Math.max(0, rnz), 2.15) * 0.52;
    const specDot = Math.max(
      0,
      rnx * SPEC_HALF.x + ny * SPEC_HALF.y + rnz * SPEC_HALF.z
    );
    const spec = Math.pow(specDot, 18) * 0.65;

    const [vr, vg, vb] = applyStudioGhibliLighting(
      baseR,
      baseG,
      baseB,
      keyDot,
      fillDot,
      rim,
      spec,
      aoFactor !== undefined ? aoFactor : 1.0
    );

    const rad = pointSize || 1;
    for (let dy = -rad; dy <= rad; dy++) {
      const py = cy + dy;
      if (py < 0 || py >= pHeight) continue;
      const rowOff = py * pWidth;
      for (let dx = -rad; dx <= rad; dx++) {
        if (dx * dx + dy * dy > rad * rad + 0.35) continue;
        const px = cx + dx;
        if (px < 0 || px >= pWidth) continue;
        const idx = rowOff + px;
        if (rz >= zBuf[idx]) {
          zBuf[idx] = rz;
          rBuf[idx] = vr;
          gBuf[idx] = vg;
          bBuf[idx] = vb;
          glowBuf[idx] = glowFlag || 0;
          matBuf[idx] = matType || 0;
        }
      }
    }
  }

  function getMarbleVein(x, y, z) {
    const swirl =
      Math.sin(x * 0.68 + y * 0.42 + z * 0.55) * 1.35 +
      Math.cos(y * 0.85 - x * 0.35) * 0.75;
    const veinBand = Math.exp(-Math.pow(Math.sin(swirl * 2.2), 2) * 18);
    const fineVein =
      Math.exp(-Math.pow(Math.sin(swirl * 4.7 + 1.1), 2) * 24) * 0.45;
    return clamp(veinBand + fineVein, 0, 1);
  }

  function distSeg(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const t = clamp(
      ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1),
      0,
      1
    );
    return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
  }

  function inTriangle(px, py, ax, ay, bx, by, cx, cy) {
    const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
    const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
    const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
    const neg = d1 < 0 || d2 < 0 || d3 < 0;
    const pos = d1 > 0 || d2 > 0 || d3 > 0;
    return !(neg && pos);
  }

  // A little crayon drawing of a child holding a flower.
  // hx = horizontal position across the front of the cylinder (0 = centre)
  // vy = height above the cylinder's base
  function childArt(hx, vy, base) {
    let cr = base[0];
    let cg = base[1];
    let cb = base[2];

    const wx = hx + 0.07 * Math.sin(vy * 4.3 + hx * 1.7);
    const wy = vy + 0.07 * Math.sin(hx * 5.1 + vy * 2.3);
    const grainBase = Math.floor(hx * 16) * 31.7 + Math.floor(vy * 16) * 17.3;

    function paint(r, g, b, cov, salt) {
      if (cov <= 0.01) return;
      const nz = hash(grainBase + salt * 5.3);
      const c = clamp(cov * (0.6 + 0.5 * nz), 0, 1);
      cr = lerp(cr, r, c);
      cg = lerp(cg, g, c);
      cb = lerp(cb, b, c);
    }
    const stroke = (d, hw) => 1 - smoothstep(hw * 0.55, hw, d);
    const disc = (x, y, r) =>
      1 - smoothstep(r - 0.1, r, Math.hypot(wx - x, wy - y));
    const hatch = (k) => 0.78 + 0.22 * Math.sin((wx + wy) * k);

    // sun
    const sunX = -3.0;
    const sunY = 6.9;
    const sd = Math.hypot(wx - sunX, wy - sunY);
    if (sd < 1.5) {
      paint(252, 214, 64, disc(sunX, sunY, 0.62) * hatch(26), 1);
      paint(240, 150, 40, stroke(Math.abs(sd - 0.62), 0.1), 2);
      for (let k = 0; k < 8; k++) {
        const ang = (k * Math.PI) / 4;
        const d = distSeg(
          wx,
          wy,
          sunX + Math.cos(ang) * 0.86,
          sunY + Math.sin(ang) * 0.86,
          sunX + Math.cos(ang) * 1.28,
          sunY + Math.sin(ang) * 1.28
        );
        paint(248, 176, 48, stroke(d, 0.1), 3 + k);
      }
    }

    // grass
    if (wy < 2.5) {
      paint(
        96,
        184,
        86,
        stroke(Math.abs(wy - 1.55 - 0.05 * Math.sin(wx * 3)), 0.1),
        20
      );
      const bi = Math.round((wx + 4.9) / 0.5);
      for (let q = bi - 1; q <= bi + 1; q++) {
        const bx = -4.9 + q * 0.5;
        const hh = 0.5 + 0.4 * hash(q * 7.3 + 1.0);
        const lean = (hash(q * 3.1 + 2.0) - 0.5) * 0.35;
        const d = distSeg(wx, wy, bx, 1.55, bx + lean, 1.55 + hh);
        const odd = q & 1;
        paint(
          odd ? 70 : 118,
          odd ? 160 : 196,
          odd ? 78 : 92,
          stroke(d, 0.09),
          21 + q
        );
      }
    }

    // small flowers beside the child
    if (wx < -1.6 && wy > 1.4 && wy < 4.3) {
      paint(70, 160, 78, stroke(distSeg(wx, wy, -2.3, 1.6, -2.3, 3.4), 0.09), 40);
      paint(226, 60, 72, disc(-2.3, 3.6, 0.3), 41);
    }
    if (wx > 1.9 && wy > 1.4 && wy < 4.3) {
      paint(70, 160, 78, stroke(distSeg(wx, wy, 2.65, 1.6, 2.65, 3.1), 0.09), 42);
      paint(250, 206, 60, disc(2.65, 3.3, 0.3), 43);
      paint(238, 146, 40, disc(2.65, 3.3, 0.12), 44);
    }

    // handwritten name near the top of the vase
    if (wy > 7.5 && wy < 9.5 && wx > -2.1 && wx < 3.1) {
      const baseY = 8.15;
      const pitch = 0.95;
      const x0 = 0.5 - pitch * 2;
      const ink = [58, 92, 206];
      const hw = 0.11;
      const letterIdx = Math.round((wx - x0 - 0.3) / pitch);
      for (let li = letterIdx - 1; li <= letterIdx + 1; li++) {
        if (li < 0 || li > 4) continue;
        const lx = wx - (x0 + li * pitch);
        const ly = wy - baseY;
        if (lx < -0.3 || lx > 1.0) continue;
        let d = 9;
        const poly = (pts) => {
          for (let i = 0; i < pts.length - 1; i++) {
            d = Math.min(
              d,
              distSeg(lx, ly, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1])
            );
          }
        };
        const ell = (cx, cy, rx, ry) => {
          const e = Math.abs(Math.hypot((lx - cx) / rx, (ly - cy) / ry) - 1);
          d = Math.min(d, e * Math.min(rx, ry));
        };
        if (li === 0) {
          // y
          poly([[0.0, 0.7], [0.28, 0.1]]);
          poly([[0.6, 0.7], [0.35, -0.05], [0.12, -0.38], [-0.08, -0.3]]);
        } else if (li === 1) {
          // o
          ell(0.32, 0.35, 0.3, 0.35);
        } else if (li === 2) {
          // h
          poly([[0.05, 1.3], [0.05, 0.0]]);
          poly([[0.05, 0.4], [0.15, 0.64], [0.32, 0.72], [0.5, 0.62], [0.56, 0.4], [0.56, 0.0]]);
        } else if (li === 3) {
          // a
          ell(0.28, 0.35, 0.27, 0.35);
          poly([[0.55, 0.7], [0.55, 0.0], [0.7, 0.05]]);
        } else {
          // n
          poly([[0.05, 0.7], [0.05, 0.0]]);
          poly([[0.05, 0.4], [0.15, 0.62], [0.32, 0.72], [0.5, 0.62], [0.56, 0.4], [0.56, 0.0]]);
        }
        paint(ink[0], ink[1], ink[2], stroke(d, hw), 100 + li);
      }
    }

    if (wx > -1.9 && wx < 2.2) {
      const ink = [84, 58, 66];

      // legs + shoes
      paint(ink[0], ink[1], ink[2], stroke(distSeg(wx, wy, -0.15, 3.0, -0.3, 2.1), 0.11), 54);
      paint(ink[0], ink[1], ink[2], stroke(distSeg(wx, wy, 0.45, 3.0, 0.6, 2.1), 0.11), 55);
      paint(214, 60, 60, disc(-0.38, 1.95, 0.26), 56);
      paint(214, 60, 60, disc(0.68, 1.95, 0.26), 57);

      // shorts
      if (wx > -0.55 && wx < 0.85 && wy > 3.0 && wy < 3.7) {
        paint(214, 172, 100, 0.95 * hatch(22), 58);
      }
      const dShorts = Math.min(
        distSeg(wx, wy, -0.5, 3.0, 0.8, 3.0),
        distSeg(wx, wy, -0.5, 3.0, -0.5, 3.7),
        distSeg(wx, wy, 0.8, 3.0, 0.8, 3.7)
      );
      paint(140, 100, 50, stroke(dShorts, 0.1), 59);

      // striped shirt
      if (wx > -0.55 && wx < 0.85 && wy > 3.7 && wy < 5.2) {
        paint(70, 130, 220, 0.95 * (0.75 + 0.25 * Math.sin(wy * 14)), 64);
      }
      const dShirt = Math.min(
        distSeg(wx, wy, -0.5, 3.7, -0.5, 5.2),
        distSeg(wx, wy, 0.8, 3.7, 0.8, 5.2),
        distSeg(wx, wy, -0.5, 3.7, 0.8, 3.7),
        distSeg(wx, wy, -0.5, 5.2, 0.8, 5.2)
      );
      paint(30, 70, 150, stroke(dShirt, 0.1), 65);

      // arms
      paint(ink[0], ink[1], ink[2], stroke(distSeg(wx, wy, -0.5, 4.95, -1.3, 4.3), 0.11), 60);
      paint(ink[0], ink[1], ink[2], stroke(distSeg(wx, wy, 0.8, 4.95, 1.5, 5.25), 0.11), 61);

      // held flower
      paint(66, 154, 74, stroke(distSeg(wx, wy, 1.5, 5.25, 1.58, 6.85), 0.1), 62);
      for (let p = 0; p < 5; p++) {
        const pa = (p / 5) * Math.PI * 2 + 0.4;
        paint(
          244,
          120,
          176,
          disc(1.58 + Math.cos(pa) * 0.3, 7.15 + Math.sin(pa) * 0.3, 0.22),
          63 + p
        );
      }
      paint(250, 214, 60, disc(1.58, 7.15, 0.16), 70);

      // head + ears
      paint(250, 214, 176, disc(-0.66, 6.0, 0.17) * 0.9, 90);
      paint(250, 214, 176, disc(0.96, 6.0, 0.17) * 0.9, 91);
      paint(ink[0], ink[1], ink[2], stroke(Math.abs(Math.hypot(wx + 0.66, wy - 6.0) - 0.17), 0.07), 92);
      paint(ink[0], ink[1], ink[2], stroke(Math.abs(Math.hypot(wx - 0.96, wy - 6.0) - 0.17), 0.07), 93);

      const hd = Math.hypot(wx - 0.15, wy - 6.0);
      paint(250, 214, 176, disc(0.15, 6.0, 0.78) * 0.9, 71);

      // short brown hair cap + spikes
      const cap = smoothstep(6.4, 6.6, wy) * disc(0.15, 6.0, 0.8);
      paint(100, 62, 38, cap * 0.95, 74);
      paint(ink[0], ink[1], ink[2], stroke(Math.abs(hd - 0.78), 0.1), 72);
      for (let j = -3; j <= 3; j++) {
        const d = distSeg(
          wx,
          wy,
          0.15 + j * 0.2,
          6.68 - Math.abs(j) * 0.05,
          0.15 + j * 0.3,
          7.38 - Math.abs(j) * 0.13
        );
        paint(100, 62, 38, stroke(d, 0.11), 75 + j);
      }

      // face
      paint(ink[0], ink[1], ink[2], disc(-0.12, 6.15, 0.11), 80);
      paint(ink[0], ink[1], ink[2], disc(0.42, 6.15, 0.11), 81);
      paint(240, 140, 150, disc(-0.38, 5.85, 0.13) * 0.7, 82);
      paint(240, 140, 150, disc(0.68, 5.85, 0.13) * 0.7, 83);
      if (wy < 5.85) {
        const sm = Math.abs(Math.hypot(wx - 0.15, wy - 5.95) - 0.34);
        paint(210, 50, 60, stroke(sm, 0.09), 84);
      }
    }

    return [
      clamp(Math.round(cr), 0, 255),
      clamp(Math.round(cg), 0, 255),
      clamp(Math.round(cb), 0, 255),
    ];
  }

  function buildVesselPoints(mode) {
    if (mode !== "pot") {
      return {
        points: [],
        yBase: -12.5,
        scaleR: 1.0,
      };
    }

    const pts = [];
    const R = 3.5;
    const yFloor = -18.6;
    const H = 10.2;
    const yTop = yFloor + H;

    const stepsY = 140;
    const stepsTheta = 220;

    for (let iy = 0; iy <= stepsY; iy++) {
      const v = iy / stepsY;
      const yl = v * H;
      const y = yFloor + yl;

      const bevel = 1.0 - 0.05 * (1.0 - smoothstep(0.0, 0.35, yl));
      const lip = yl > H - 0.7 ? 0.12 * smoothstep(H - 0.7, H - 0.5, yl) : 0;
      const radius = R * bevel + lip;

      const isRim = yl > H - 0.7;
      const isFoot = yl < 0.5;
      const aoY = lerp(0.8, 1.0, smoothstep(0.0, 0.8, yl));

      for (let it = 0; it < stepsTheta; it++) {
        const theta = (it / stepsTheta) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        const x = cosT * radius;
        const z = sinT * radius;

        const speck = (hash(iy * 13.7 + it * 3.1) - 0.5) * 6;
        let col = [246 + speck, 242 + speck, 232 + speck];

        if (isRim || isFoot) {
          col = [232 + speck, 158 + speck, 190 + speck];
          if (isRim && yl > H - 0.16) col = [248, 206, 224];
        } else if (sinT > 0.05) {
          const hx = (Math.PI / 2 - theta) * R;
          if (Math.abs(hx) < 4.9) {
            col = childArt(hx, yl, col);
          }
        }

        pts.push({
          x,
          y,
          z,
          nx: cosT,
          ny: isRim ? 0.12 : 0.0,
          nz: sinT,
          r: clamp(Math.round(col[0]), 0, 255),
          g: clamp(Math.round(col[1]), 0, 255),
          b: clamp(Math.round(col[2]), 0, 255),
          ao: aoY,
        });
      }
    }

    // top lip of the rim
    const lipRings = 5;
    for (let ir = 0; ir <= lipRings; ir++) {
      const u = ir / lipRings;
      const radius = lerp(R - 0.25, R + 0.12, u);
      const count = Math.max(40, Math.round(radius * 60));
      for (let it = 0; it < count; it++) {
        const theta = (it / count) * Math.PI * 2;
        pts.push({
          x: Math.cos(theta) * radius,
          y: yTop,
          z: Math.sin(theta) * radius,
          nx: 0,
          ny: 1,
          nz: 0,
          r: 248,
          g: 210,
          b: 226,
          ao: 1.0,
        });
      }
    }

    // soil
    const soilRings = 22;
    const innerMaxR = R - 0.25;
    for (let ir = 1; ir <= soilRings; ir++) {
      const u = ir / soilRings;
      const radius = u * innerMaxR;
      const count = Math.max(10, Math.round(u * 96));

      for (let it = 0; it < count; it++) {
        const theta = (it / count) * Math.PI * 2 + ir * 0.31;
        const bump = (hash(ir * 37 + it * 17) - 0.5) * 0.25;
        pts.push({
          x: Math.cos(theta) * radius,
          y: yTop - 0.3 - (1.0 - u) * 0.25 + bump * 0.5,
          z: Math.sin(theta) * radius,
          nx: 0,
          ny: 1,
          nz: 0,
          r: clamp(Math.round(92 + bump * 40), 0, 255),
          g: clamp(Math.round(68 + bump * 30), 0, 255),
          b: clamp(Math.round(52 + bump * 24), 0, 255),
          ao: lerp(0.56, 0.92, u),
        });
      }
    }

    return {
      points: pts,
      yBase: yTop - 0.55,
      scaleR: 1.0,
    };
  }

  let vesselData = buildVesselPoints(currentMode);

  function createSeededRand(seedVal) {
    let s = Math.floor(Math.abs(seedVal * 99991 + 12345)) % 4294967296;
    if (s === 0) s = 1337;
    return function () {
      s = (s * 1664525 + 1013904223) % 4294967296;
      return s / 4294967296;
    };
  }

  function initStalkState(list) {
    for (let i = 0; i < list.length; i++) {
      list[i].clicks = [];
      list[i].extras = [];
    }
  }

  function generateStalkVariations(seedVal, mode) {
    const rand = createSeededRand(seedVal);
    const list = [];

    if (mode === "single") {
      list.push({
        baseX: 0,
        baseZ: 0.15,
        leanX: 0.7 + (rand() - 0.5) * 0.5,
        leanZ: 0.2 + (rand() - 0.5) * 0.35,
        height: 24.0 + rand() * 1.8,
        scale: 1.2,
        archDrop: 0.9 + rand() * 0.5,
        flowerCount: 4,
        leafCount: 8,
        growStart: 0.04,
        growSpan: 0.78,
        seed: rand() * 30 + 1,
      });
      stalks = list;
    initStalkState(list);
      return;
    }

    if (mode === "bouquet") {
      const count = 7 + Math.floor(rand() * 3);
      for (let i = 0; i < count; i++) {
        const isCenter = i === 0;
        const ringT = i / Math.max(1, count - 1);
        const angle = isCenter
          ? rand() * Math.PI * 2
          : (i / (count - 1)) * Math.PI * 2 + (rand() - 0.5) * 0.45;
        const baseRad = isCenter ? 0.1 : 0.35 + rand() * 0.85;
        const spread = isCenter
          ? 0.5
          : (3.0 + ringT * 5.0 + rand() * 1.4) * (0.9 + rand() * 0.24);

        list.push({
          baseX: Math.cos(angle) * baseRad,
          baseZ: Math.sin(angle) * baseRad,
          leanX: Math.cos(angle) * spread,
          leanZ: Math.sin(angle) * spread,
          height:
            (isCenter ? 26.0 : 20.0 + (1 - ringT * 0.3) * 5.5) + rand() * 2.0,
          scale: isCenter ? 1.12 : 0.96 + rand() * 0.18,
          archDrop: 0.8 + rand() * 0.8,
          flowerCount: 3 + (i % 2),
          leafCount: 5 + (i % 3),
          growStart: i * 0.038 + rand() * 0.05,
          growSpan: 0.7 + rand() * 0.16,
          seed: rand() * 30 + 1,
        });
      }
      stalks = list;
    initStalkState(list);
      return;
    }

    const count = 5 + Math.floor(rand() * 3);
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.55;
      const baseRad = i === 0 ? rand() * 0.3 : 0.7 + rand() * 1.5;
      const spread = i === 0 ? 0.8 + rand() * 0.5 : 2.2 + rand() * 4.0;

      list.push({
        baseX: Math.cos(angle) * baseRad,
        baseZ: Math.sin(angle) * baseRad,
        leanX: Math.cos(angle) * spread + (rand() - 0.5) * 1.0,
        leanZ: Math.sin(angle) * spread + (rand() - 0.5) * 1.0,
        height: 17.0 + rand() * 6.5,
        scale: 0.96 + rand() * 0.2,
        archDrop: 0.8 + rand() * 0.9,
        flowerCount: 3 + (i % 2),
        leafCount: 6 + (i % 2),
        growStart: i * 0.05 + rand() * 0.055,
        growSpan: 0.68 + rand() * 0.16,
        seed: rand() * 30 + 1,
      });
    }
    stalks = list;
    initStalkState(list);
  }

  generateStalkVariations(variationSeed, currentMode);

  function getStemPoint(stalk, t, elapsedSec) {
    const yBase = vesselData.yBase;
    const archOut = Math.pow(t, 1.35);
    const tipDroop =
      Math.pow(Math.max(0, t - 0.45) / 0.55, 1.85) * stalk.archDrop;

    const spatialPhase =
      (stalk.baseX + stalk.leanX * t) * 0.12 +
      (stalk.baseZ + stalk.leanZ * t) * 0.1 +
      elapsedSec * 1.45;

    const breezeEnvelope =
      0.55 +
      0.34 * Math.sin(elapsedSec * 0.72 + stalk.seed * 0.4) +
      0.15 * Math.sin(elapsedSec * 1.95 + stalk.seed);

    const waveX =
      Math.sin(spatialPhase) * 1.6 + Math.sin(spatialPhase * 1.65 + 0.8) * 0.65;
    const waveZ =
      Math.cos(spatialPhase * 0.85 + 0.4) * 1.2 +
      Math.sin(spatialPhase * 1.35) * 0.45;

    const flex = Math.pow(t, 1.45);
    const swayX = waveX * breezeEnvelope * flex * 1.1;
    const swayZ = waveZ * breezeEnvelope * flex * 1.0;

    const x = stalk.baseX + stalk.leanX * archOut + swayX;
    const y = yBase + stalk.height * t - tipDroop - swayX * swayX * 0.025;
    const z = stalk.baseZ + stalk.leanZ * archOut + swayZ;

    return { x, y, z };
  }

  function renderBouquetRibbon(elapsedSec, rawProgress) {
    if (currentMode !== "bouquet") return;

    const ribbonGrow = smoothstep(0.18, 0.48, rawProgress);
    if (ribbonGrow <= 0.01) return;

    const bandY = vesselData.yBase + 4.3;

    let sumX = 0;
    let sumZ = 0;
    let sampleCount = 0;
    const stemPointsAtBand = [];

    for (let s = 0; s < stalks.length; s++) {
      const stalk = stalks[s];
      const tApprox = clamp(
        (bandY - vesselData.yBase) / stalk.height,
        0.05,
        0.6
      );
      const pt = getStemPoint(stalk, tApprox, elapsedSec);
      sumX += pt.x;
      sumZ += pt.z;
      sampleCount++;
      stemPointsAtBand.push(pt);
    }

    const cx = sampleCount > 0 ? sumX / sampleCount : 0;
    const cz = sampleCount > 0 ? sumZ / sampleCount : 0;

    let maxRadius = 1.65;
    for (let i = 0; i < stemPointsAtBand.length; i++) {
      const d = Math.hypot(
        stemPointsAtBand[i].x - cx,
        stemPointsAtBand[i].z - cz
      );
      if (d > maxRadius) maxRadius = d;
    }

    // wide satin band, slightly flared at the top and bottom
    const bandRadius = (maxRadius + 0.32) * ribbonGrow;
    const bandHalfH = 1.75 * ribbonGrow;
    const ySteps = 22;
    const thetaSteps = 150;

    for (let iy = 0; iy <= ySteps; iy++) {
      const v = iy / ySteps;
      const y = bandY - bandHalfH + v * (bandHalfH * 2);
      const flare = 1.0 + Math.pow(Math.abs(v - 0.5) * 2, 3) * 0.06;
      const isTrimEdge = iy <= 1 || iy >= ySteps - 1;
      const isStripe = iy === 5 || iy === ySteps - 5;
      const bandAO = isTrimEdge ? 0.86 : 1.02;

      for (let it = 0; it < thetaSteps; it++) {
        const theta = (it / thetaSteps) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        const rFold =
          bandRadius * flare + Math.sin(theta * 5 + v * 0.8) * 0.07 * ribbonGrow;

        const r = isTrimEdge ? 222 : isStripe ? 236 : 172;
        const g = isTrimEdge ? 196 : isStripe ? 214 : 136;
        const b = isTrimEdge ? 244 : isStripe ? 250 : 214;

        plotPixelPoint(
          cx + cosT * rFold,
          y,
          cz + sinT * rFold,
          cosT * 0.9,
          0.14,
          sinT * 0.9,
          r,
          g,
          b,
          2,
          3,
          1,
          bandAO
        );
      }
    }

    // bow: two petal-shaped loops each side, a knot, and two notched tails
    const bowY = bandY;
    const bowZ = cz + bandRadius + 0.5;

    const loops = [
      { tilt: 0.5, len: 3.3, wid: 1.15, drop: 0.0 },
      { tilt: -0.16, len: 2.7, wid: 0.95, drop: -0.12 },
    ];

    for (let side = -1; side <= 1; side += 2) {
      for (let li = 0; li < loops.length; li++) {
        const lp = loops[li];
        const len = lp.len * ribbonGrow;
        const wid = lp.wid * ribbonGrow;
        const Dx = side * Math.cos(lp.tilt);
        const Dy = Math.sin(lp.tilt);
        const Px = -Dy * side;
        const Py = Math.abs(Dx);
        const wobble = Math.sin(elapsedSec * 1.7 + li + side) * 0.05;

        for (let s = 0; s <= 30; s++) {
          const a = s / 30;
          const prof = Math.pow(Math.sin(Math.PI * Math.pow(a, 0.85)), 0.8);
          const w = wid * prof * (1.0 - 0.25 * a);
          const along = 0.25 + a * len;

          for (let k = -4; k <= 4; k++) {
            const kn = k / 4;
            const isEdge = Math.abs(kn) > 0.85;
            const lx = cx + Dx * along + Px * kn * w;
            const ly = bowY + lp.drop + Dy * along + Py * kn * w + wobble * a;
            const lz = bowZ + Math.sin(Math.PI * a) * 0.38 - Math.abs(kn) * 0.12;

            const sheen = 1.0 - Math.abs(kn);
            plotPixelPoint(
              lx,
              ly,
              lz,
              side * 0.45,
              0.25 + kn * 0.2,
              0.85,
              isEdge ? 228 : Math.round(lerp(168, 204, sheen)),
              isEdge ? 204 : Math.round(lerp(130, 176, sheen)),
              isEdge ? 248 : Math.round(lerp(210, 238, sheen)),
              2,
              3,
              1,
              lerp(0.72, 1.06, a) * (0.9 + 0.1 * sheen)
            );
          }
        }
      }

      // tails with a V-cut end
      for (let tStep = 0; tStep <= 44; tStep++) {
        const v = tStep / 44;
        const wave = Math.sin(elapsedSec * 2.0 + v * 4.2 + side) * 0.38 * v;
        const tx = cx + side * (0.7 + v * 2.6) + wave;
        const ty = bowY - 0.7 - v * (6.8 * ribbonGrow);
        const tz = bowZ + 0.2 + Math.cos(v * 2.6) * 0.3;
        const tailAO = lerp(0.76, 1.04, smoothstep(0, 0.35, v));

        for (let w = -5; w <= 5; w++) {
          const wn = w / 5;
          if (v > 1 - 0.14 * (1 - Math.abs(wn))) continue;
          const edgeTrim = Math.abs(w) >= 4 || v > 0.94;
          plotPixelPoint(
            tx + w * 0.2,
            ty + Math.abs(wn) * 0.1,
            tz,
            side * 0.35,
            0.2,
            0.9,
            edgeTrim ? 226 : 176,
            edgeTrim ? 202 : 140,
            edgeTrim ? 248 : 216,
            2,
            3,
            1,
            tailAO
          );
        }
      }
    }

    // knot
    for (let ky = -3; ky <= 3; ky++) {
      for (let kx = -3; kx <= 3; kx++) {
        if (kx * kx + ky * ky > 10) continue;
        plotPixelPoint(
          cx + kx * 0.15,
          bowY + ky * 0.17,
          bowZ + 0.5 - (kx * kx + ky * ky) * 0.03,
          kx * 0.2,
          ky * 0.2,
          0.9,
          206,
          176,
          238,
          2,
          3,
          1,
          1.06
        );
      }
    }
  }

  const sparkles = [];
  for (let i = 0; i < 165; i++) {
    const isBackground = i >= 62;
    const angle = hash(i * 17 + 3) * Math.PI * 2;
    const radius = isBackground
      ? 11.5 + hash(i * 29 + 7) * 26.0
      : 5.0 + hash(i * 29 + 7) * 12.5;
    const y = isBackground
      ? -18.5 + hash(i * 41 + 11) * 46.0
      : -4.0 + hash(i * 41 + 11) * 30.0;

    sparkles.push({
      angle,
      radius,
      baseY: y,
      isBackground,
      phase: hash(i * 53 + 19) * Math.PI * 2,
      speed: 1.8 + hash(i * 67 + 23) * 3.5,
      driftSpeed: (hash(i * 79 + 31) - 0.5) * (isBackground ? 0.14 : 0.34),
      bobAmp: 0.45 + hash(i * 83 + 37) * 1.2,
      tint: i % 4,
    });
  }

  function plotSparklePixel(wx, wy, wz, r, g, b, isBackground, starSize) {
    const rx = wx;
    const rz = isBackground ? -16.0 - Math.abs(wz) * 0.65 : wz;

    const depth = activeCamDist - rz;
    if (depth <= 4.0) return;

    const fovScale = (pHeight * fovMultiplier) / depth;
    const cx = Math.round(pWidth * activeCenterX + rx * fovScale);
    const cy = Math.round(pHeight * activeCenterY - wy * fovScale);
    const zBias = isBackground ? 0.0 : 1.25;
    const zVal = rz + zBias;

    const setPix = (px, py, mul) => {
      if (px < 0 || px >= pWidth || py < 0 || py >= pHeight) return;
      const idx = py * pWidth + px;
      if (zVal >= zBuf[idx]) {
        zBuf[idx] = zVal;
        rBuf[idx] = clamp(Math.round(r * mul), 0, 255);
        gBuf[idx] = clamp(Math.round(g * mul), 0, 255);
        bBuf[idx] = clamp(Math.round(b * mul), 0, 255);
        glowBuf[idx] = 1;
        matBuf[idx] = 4;
      }
    };

    setPix(cx, cy, 1.0);
    if (starSize >= 1) {
      setPix(cx - 1, cy, 0.85);
      setPix(cx + 1, cy, 0.85);
      setPix(cx, cy - 1, 0.85);
      setPix(cx, cy + 1, 0.85);
    }
    if (starSize >= 2) {
      setPix(cx - 2, cy, 0.55);
      setPix(cx + 2, cy, 0.55);
      setPix(cx, cy - 2, 0.55);
      setPix(cx, cy + 2, 0.55);
    }
  }

  function compositeDitheredPixels() {
    const data = imgData.data;
    const ditherSpread = 15;
    const quantStep = 16;

    for (let y = 0; y < pHeight; y++) {
      const bayerRow = BAYER_4X4[y & 3];
      const rowOff = y * pWidth;

      for (let x = 0; x < pWidth; x++) {
        const idx = rowOff + x;
        const pOff = idx * 4;

        if (matBuf[idx] === 0) {
          data[pOff] = 0;
          data[pOff + 1] = 0;
          data[pOff + 2] = 0;
          data[pOff + 3] = 0;
          continue;
        }

        const isSparkle = matBuf[idx] === 4;
        const dither = isSparkle ? 0 : bayerRow[x & 3] * ditherSpread;
        const step = isSparkle ? 1 : quantStep;

        data[pOff] = clamp(
          Math.round((rBuf[idx] + dither) / step) * step,
          0,
          255
        );
        data[pOff + 1] = clamp(
          Math.round((gBuf[idx] + dither) / step) * step,
          0,
          255
        );
        data[pOff + 2] = clamp(
          Math.round((bBuf[idx] + dither) / step) * step,
          0,
          255
        );
        data[pOff + 3] = 255;
      }
    }

    offCtx.putImageData(imgData, 0, 0);

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = false;

    const viewAspect = canvas.width / Math.max(1, canvas.height);
    const pixAspect = pWidth / Math.max(1, pHeight);
    let drawW;
    let drawH;
    let drawX;
    let drawY;

    if (viewAspect > pixAspect) {
      drawH = canvas.height;
      drawW = drawH * pixAspect;
      drawX = (canvas.width - drawW) * 0.5;
      drawY = 0;
    } else {
      drawW = canvas.width;
      drawH = drawW / pixAspect;
      drawX = 0;
      drawY = (canvas.height - drawH) * 0.5;
    }

    lastDraw.x = drawX;
    lastDraw.y = drawY;
    lastDraw.w = drawW;
    lastDraw.h = drawH;
    ctx.drawImage(offCanvas, drawX, drawY, drawW, drawH);
  }

  function renderStargazerBloom(
    cx,
    cy,
    cz,
    axX,
    axY,
    axZ,
    size,
    appear,
    bloom,
    phase,
    seed
  ) {
    if (appear <= 0.02) return;

    const f = smoothstep(0.22, 0.95, bloom);
    const flutter = 1.0 + Math.sin(phase) * 0.035 * f;

    const aLen = Math.hypot(axX, axY, axZ) || 1;
    const Ax = axX / aLen;
    const Ay = axY / aLen;
    const Az = axZ / aLen;

    // basis perpendicular to the flower axis
    let e1x = -Ay;
    let e1y = Ax;
    let e1z = 0;
    const e1l = Math.hypot(e1x, e1y, e1z) || 1;
    e1x /= e1l;
    e1y /= e1l;
    e1z /= e1l;
    const e2x = Ay * e1z - Az * e1y;
    const e2y = Az * e1x - Ax * e1z;
    const e2z = Ax * e1y - Ay * e1x;

    const L = lerp(1.55, 2.7, f) * size * appear * flutter;
    const W = lerp(0.36, 0.8, f) * size * appear;
    const budR = 0.5 * size * appear;
    const rot = seed * 0.7;

    const N = 17;
    const WS = 6;

    for (let k = 0; k < 6; k++) {
      const inner = k & 1;
      const phi = (k * Math.PI) / 3 + rot;
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      const Rx = e1x * cp + e2x * sp;
      const Ry = e1y * cp + e2y * sp;
      const Rz = e1z * cp + e2z * sp;

      // side tangent = A x R
      const Sx = Ay * Rz - Az * Ry;
      const Sy = Az * Rx - Ax * Rz;
      const Sz = Ax * Ry - Ay * Rx;

      const wMul = inner ? 1.2 : 0.9;
      let ox = cx;
      let oy = cy;
      let oz = cz;
      const stp = L / N;

      for (let iu = 0; iu <= N; iu++) {
        const u = iu / N;
        const el = lerp(0.62, -0.32, Math.pow(u, 0.9));
        const ce = Math.cos(el);
        const se = Math.sin(el);

        if (iu > 0) {
          ox += (Rx * ce + Ax * se) * stp;
          oy += (Ry * ce + Ay * se) * stp;
          oz += (Rz * ce + Az * se) * stp;
        }

        const rb =
          budR * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(u, 0.8))), 0.9);
        const bxp = cx + Ax * u * L * 0.97 + Rx * rb;
        const byp = cy + Ay * u * L * 0.97 + Ry * rb;
        const bzp = cz + Az * u * L * 0.97 + Rz * rb;

        const X = lerp(bxp, ox, f);
        const Y = lerp(byp, oy, f);
        const Z = lerp(bzp, oz, f);

        // normal (open: faces the sky side, bud: faces outward)
        let nx = lerp(Rx * 0.9 + Ax * 0.2, Ax * ce - Rx * se, f);
        let ny = lerp(Ry * 0.9 + Ay * 0.2, Ay * ce - Ry * se, f);
        let nz = lerp(Rz * 0.9 + Az * 0.2, Az * ce - Rz * se, f);
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl;
        ny /= nl;
        nz /= nl;

        const prof = Math.pow(
          Math.max(0, Math.sin(Math.PI * Math.pow(u, inner ? 0.7 : 0.8))),
          0.8
        );
        let hw = Math.max(prof, 0.12 * (1 - u)) * W * wMul;
        if (inner) hw *= 1 + 0.07 * Math.sin(u * 24 + k * 1.7) * f;

        for (let iw = -WS; iw <= WS; iw++) {
          const wn = iw / WS;
          const edge = Math.abs(wn);

          const cup = -wn * wn * 0.18 * hw * f;
          const ruffle = inner
            ? 0.06 * size * f * Math.sin(u * 15 + wn * 4 + k) * edge
            : 0;
          const off = cup + ruffle;

          const px = X + Sx * wn * hw + nx * off;
          const py = Y + Sy * wn * hw + ny * off;
          const pz = Z + Sz * wn * hw + nz * off;

          // colour
          const tA = smoothstep(0.0, 0.55, u);
          const tB = smoothstep(0.55, 1.0, u);
          let r = lerp(196, 238, tA);
          let g = lerp(36, 112, tA);
          let b = lerp(98, 160, tA);
          r = lerp(r, 244, tB);
          g = lerp(g, 160, tB);
          b = lerp(b, 194, tB);

          const m = smoothstep(0.78, 1.0, edge) * 0.5;
          r = lerp(r, 252, m);
          g = lerp(g, 226, m);
          b = lerp(b, 234, m);

          if (edge < 0.1 && u > 0.1) {
            r = lerp(r, 178, 0.5);
            g = lerp(g, 34, 0.5);
            b = lerp(b, 92, 0.5);
          }

          if (u < 0.12) {
            r = 176;
            g = 196;
            b = 92;
          }

          if (
            u > 0.14 &&
            u < 0.68 &&
            edge < 0.72 &&
            hash(seed * 7.1 + k * 13.3 + iu * 3.7 + iw * 1.9) > 0.84
          ) {
            r = 122;
            g = 16;
            b = 64;
          }

          const budMix = (1 - f) * lerp(0.85, 0.45, u);
          r = lerp(r, 132, budMix);
          g = lerp(g, 178, budMix);
          b = lerp(b, 100, budMix);

          const ao =
            lerp(0.7, 1.1, Math.pow(u, 0.6)) * (0.9 + 0.1 * (1 - edge));

          plotPixelPoint(
            px,
            py,
            pz,
            nx,
            ny,
            nz,
            Math.round(r),
            Math.round(g),
            Math.round(b),
            2,
            3,
            1,
            f < 0.4 ? Math.max(ao, 0.9) : ao
          );
        }
      }
    }

    // stamens + pistil
    const sf = smoothstep(0.45, 1.0, f);
    if (sf > 0.05) {
      const filLen = 1.55 * size * sf * appear;
      for (let k = 0; k < 6; k++) {
        const ang = (k * Math.PI) / 3 + rot + 0.5;
        const cp = Math.cos(ang);
        const sp = Math.sin(ang);
        const Rx = e1x * cp + e2x * sp;
        const Ry = e1y * cp + e2y * sp;
        const Rz = e1z * cp + e2z * sp;
        const Sx = Ay * Rz - Az * Ry;
        const Sy = Az * Rx - Ax * Rz;
        const Sz = Ax * Ry - Ay * Rx;

        let tx = 0;
        let ty = 0;
        let tz = 0;
        for (let s = 0; s <= 6; s++) {
          const t = s / 6;
          const up = filLen * 0.55 * Math.sin(t * Math.PI * 0.5);
          const out = filLen * 0.62 * Math.pow(t, 1.5);
          tx = cx + Ax * up + Rx * out;
          ty = cy + Ay * up + Ry * out;
          tz = cz + Az * up + Rz * out;
          plotPixelPoint(tx, ty, tz, Rx, 0.4, Rz, 240, 236, 214, 2, 3, 1, 0.98);
        }
        for (let j = -2; j <= 2; j++) {
          const pollen = Math.abs(j) === 1;
          plotPixelPoint(
            tx + Sx * j * 0.12 * size,
            ty + Sy * j * 0.12 * size,
            tz + Sz * j * 0.12 * size,
            Rx,
            0.5,
            Rz,
            pollen ? 230 : 140,
            pollen ? 140 : 58,
            pollen ? 50 : 36,
            2,
            3,
            1,
            1.0
          );
        }
      }

      const pLen = 2.0 * size * sf * appear;
      const R0x = e1x * Math.cos(rot) + e2x * Math.sin(rot);
      const R0y = e1y * Math.cos(rot) + e2y * Math.sin(rot);
      const R0z = e1z * Math.cos(rot) + e2z * Math.sin(rot);
      let sx = cx;
      let sy = cy;
      let sz = cz;
      for (let s = 0; s <= 8; s++) {
        const t = s / 8;
        sx = cx + Ax * pLen * t + R0x * 0.35 * size * sf * t * t;
        sy = cy + Ay * pLen * t + R0y * 0.35 * size * sf * t * t;
        sz = cz + Az * pLen * t + R0z * 0.35 * size * sf * t * t;
        plotPixelPoint(sx, sy, sz, Ax, Ay, Az, 246, 232, 222, 2, 3, 1, 1.0);
      }
      for (let j = 0; j < 3; j++) {
        const a2 = (j / 3) * Math.PI * 2;
        plotPixelPoint(
          sx + Math.cos(a2) * 0.1 * size,
          sy + 0.05 * size,
          sz + Math.sin(a2) * 0.1 * size,
          Ax,
          Ay,
          Az,
          200,
          226,
          140,
          2,
          3,
          1,
          1.05
        );
      }
    }
  }

  function drawFlowerSlot(stalkIdx, stalk, slotKey, tipT, elapsedSec, cfg) {
    const key = stalkIdx + ":" + slotKey;
    const appear = cfg.appear;
    let bloom = cfg.bloom;

    const clicked = cfg.clickAt != null;
    if (clicked) {
      const p = smoothstep(0, 1, clamp((uiTimeSec - cfg.clickAt) / 3.4, 0, 1));
      bloom = lerp(bloom, 1.0, p);
    }
    const isBud = !clicked && bloom < 0.55;

    const stemPt = getStemPoint(stalk, Math.min(cfg.bellT, tipT), elapsedSec);
    const sideAng = cfg.sideAng + Math.sin(elapsedSec * 1.9 + cfg.salt) * 0.08;
    const dx = Math.cos(sideAng);
    const dz = Math.sin(sideAng);

    const pedLen = (1.3 + (1.0 - cfg.norm) * 0.8) * stalk.scale * appear;
    const rise = pedLen * 0.55;

    const baseX = stemPt.x + dx * pedLen;
    const baseY = stemPt.y + rise;
    const baseZ = stemPt.z + dz * pedLen;

    for (let pStep = 1; pStep <= 7; pStep++) {
      const pv = pStep / 7;
      plotPixelPoint(
        stemPt.x + dx * pedLen * pv,
        stemPt.y + rise * pv,
        stemPt.z + dz * pedLen * pv,
        dx,
        0.3,
        dz,
        66,
        132,
        78,
        2,
        2,
        1,
        0.95
      );
    }

    // buds point up/outward; open flowers tilt up and toward the viewer
    const openMix = smoothstep(0.1, 0.6, bloom);
    const axisX = lerp(dx * 0.5, dx * 0.42, openMix);
    const axisY = lerp(1.0, 0.74, openMix);
    const axisZ = lerp(dz * 0.5, dz * 0.42 + 0.46, openMix);

    let sizeScale =
      (1.0 - cfg.norm * 0.12) *
      stalk.scale *
      (currentMode === "single" ? 1.12 : 1.0);
    if (isBud && key === hoverKey) sizeScale *= 1.12;

    renderStargazerBloom(
      baseX,
      baseY,
      baseZ,
      axisX,
      axisY,
      axisZ,
      sizeScale,
      appear,
      bloom,
      elapsedSec * 2.2 + cfg.salt * 0.9 + stalk.seed,
      stalk.seed + cfg.salt * 3.1
    );

    if (isBud && appear > 0.5) {
      const aLen = Math.hypot(axisX, axisY, axisZ) || 1;
      const wx = baseX + (axisX / aLen) * sizeScale * 0.9;
      const wy = baseY + (axisY / aLen) * sizeScale * 0.9;
      const wz = baseZ + (axisZ / aLen) * sizeScale * 0.9;

      const rz = -wx * sinFixed + wz * cosFixed;
      const rx = wx * cosFixed + wz * sinFixed;
      const depth = activeCamDist - rz;
      if (depth > 4.0) {
        const fs = (pHeight * fovMultiplier) / depth;
        hitTargets.push({
          key,
          stalkIdx,
          slotKey,
          px: pWidth * activeCenterX + rx * fs,
          py: pHeight * activeCenterY - wy * fs,
          pr: sizeScale * 1.5 * fs,
          wx,
          wy,
          wz,
        });
      }

      // little twinkle to hint that the bud can be tapped
      const pulse =
        Math.sin(uiTimeSec * 2.2 + stalk.seed * 1.7 + cfg.salt * 2.3) * 0.5 +
        0.5;
      if (pulse > 0.6) {
        const al = (pulse - 0.6) / 0.4;
        plotSparklePixel(
          wx + 0.25,
          wy + sizeScale * 1.1,
          wz + 0.4,
          Math.round(255 * al),
          Math.round(236 * al),
          Math.round(170 * al),
          false,
          al > 0.75 ? 2 : 1
        );
      }
    }
  }

  function renderScene(elapsedSec) {
    hitTargets = [];
    zBuf.fill(-1e6);
    matBuf.fill(0);
    glowBuf.fill(0);

    const rawProgress = clamp(elapsedSec / GROW_DURATION, 0, 1);
    isRegrowDone = rawProgress >= 1.0;

    const pullBackCurve = smoothstep(0.38, 0.96, rawProgress);
    const autoCamDist = lerp(closeCamDist, baseCamDist, pullBackCurve);

    if (!isRegrowDone) {
      currentCamDist = autoCamDist;
      wheelCamDist = baseCamDist;
    } else {
      currentCamDist += (wheelCamDist - currentCamDist) * 0.16;
    }

    panX += (targetPanX - panX) * 0.22;
    panY += (targetPanY - panY) * 0.22;

    activeCamDist = currentCamDist;
    activeZoomDetail = clamp(
      (baseCamDist - activeCamDist) / Math.max(1, baseCamDist - minWheelCamDist),
      0,
      1
    );
    activeCenterX = 0.5 + panX;
    activeCenterY =
      lerp(
        currentMode === "single" ? 0.62 : currentMode === "pot" ? 0.47 : 0.53,
        0.64,
        activeZoomDetail
      ) +
      panY;

    updateResetViewVisibility();

    if (currentMode === "pot" && activeZoomDetail < 0.85) {
      const potPts = vesselData.points;
      for (let i = 0; i < potPts.length; i++) {
        const p = potPts[i];
        plotPixelPoint(
          p.x,
          p.y,
          p.z,
          p.nx,
          p.ny,
          p.nz,
          p.r,
          p.g,
          p.b,
          0,
          1,
          1,
          p.ao
        );
      }
    }

    const stemStepsBase = 104;
    const leafStepsBase = 30;

    for (let s = 0; s < stalks.length; s++) {
      const stalk = stalks[s];
      const stalkWindow = clamp(
        (rawProgress - stalk.growStart) / stalk.growSpan,
        0,
        1
      );
      const localProgress = organicGrowCurve(stalkWindow);

      if (localProgress <= 0.001) continue;

      const tipT = clamp(localProgress, 0, 1.01);
      const stemSteps = Math.max(10, Math.round(tipT * stemStepsBase));

      for (let i = 0; i <= stemSteps; i++) {
        const t = (i / stemSteps) * tipT;
        const pt = getStemPoint(stalk, t, elapsedSec);

        const radius = (0.24 - t * 0.09) * stalk.scale;
        const ringPts = 8;
        const stemAO = lerp(0.62, 1.06, smoothstep(0.0, 0.7, t));

        for (let k = 0; k < ringPts; k++) {
          const ang = (k / ringPts) * Math.PI * 2;
          const nx = Math.cos(ang);
          const nz = Math.sin(ang);

          plotPixelPoint(
            pt.x + nx * radius,
            pt.y,
            pt.z + nz * radius,
            nx,
            0.18,
            nz,
            66,
            128,
            74,
            2,
            2,
            1,
            stemAO
          );
        }
      }

      for (let lp = 0; lp < stalk.leafCount; lp++) {
        const leafNorm = lp / Math.max(1, stalk.leafCount - 1);
        const attachT = 0.05 + leafNorm * 0.5;
        if (tipT < attachT) break;

        const leafGrow = smoothstep(attachT, attachT + 0.18, tipT);
        if (leafGrow <= 0.01) continue;

        const node = getStemPoint(stalk, attachT, elapsedSec);

        const leafAngle =
          stalk.seed * 2.1 +
          lp * 2.4 +
          Math.sin(elapsedSec * 1.6 + stalk.seed + lp) * 0.1 * leafGrow;

        const dirX = Math.cos(leafAngle);
        const dirZ = Math.sin(leafAngle);
        const leafLen =
          (4.6 - leafNorm * 1.9) *
          stalk.scale *
          leafGrow *
          (currentMode === "single"
            ? 1.12
            : currentMode === "bouquet"
            ? 0.92
            : 1.0);

        for (let ls = 1; ls <= leafStepsBase; ls++) {
          const u = ls / leafStepsBase;
          const reach = u * leafLen * 0.92;
          const bladeProfile = Math.pow(
            Math.max(0, Math.sin(Math.PI * Math.pow(u, 0.75))),
            0.85
          );
          const halfWidth = bladeProfile * 0.36 * stalk.scale * leafGrow;
          const lift = (u * 0.55 - u * u * 0.75) * leafLen;
          const tipAO = lerp(0.7, 1.1, u);

          for (let w = -3; w <= 3; w++) {
            const wNorm = w / 3;
            const perpX = -dirZ * wNorm * halfWidth;
            const perpZ = dirX * wNorm * halfWidth;
            const veinAO = w === 0 ? 0.86 : 1.04;
            const archCup = (1.0 - wNorm * wNorm) * 0.12;

            plotPixelPoint(
              node.x + dirX * reach + perpX,
              node.y + lift + archCup,
              node.z + dirZ * reach + perpZ,
              dirX * 0.35 - dirZ * wNorm * 0.25,
              0.88,
              dirZ * 0.35 + dirX * wNorm * 0.25,
              62,
              130,
              74,
              2,
              2,
              1,
              tipAO * veinAO
            );
          }
        }
      }

      const flowerCount = stalk.flowerCount;
      for (let ib = 0; ib < flowerCount; ib++) {
        const norm = ib / Math.max(1, flowerCount - 1);
        const bellT = 0.64 + norm * 0.34;
        if (tipT < bellT - 0.06) break;

        const appear = smoothstep(bellT - 0.06, bellT + 0.04, tipT);
        if (appear <= 0.01) continue;

        let bloom =
          smoothstep(bellT + 0.02, bellT + 0.22, tipT) * (1 - norm * 0.6);

        // some of the upper buds keep opening, slowly, once the plant has grown
        const slowPick = hash(stalk.seed * 3.7 + ib * 1.3 + 0.5);
        if (norm > 0.3 && slowPick > 0.45) {
          const delay = 3.0 + hash(stalk.seed * 5.1 + ib * 2.7) * 22.0;
          const duration = 28.0 + hash(stalk.seed * 2.3 + ib * 4.1) * 24.0;
          const lateT = elapsedSec - GROW_DURATION - delay;
          const extra = smoothstep(0.0, 1.0, clamp(lateT / duration, 0, 1));
          bloom = lerp(bloom, 1.0, extra);
        }

        drawFlowerSlot(s, stalk, ib, tipT, elapsedSec, {
          bellT,
          norm,
          appear,
          bloom,
          salt: ib,
          sideAng: stalk.seed * 1.9 + ib * 2.4,
          clickAt: stalk.clicks[ib] == null ? null : stalk.clicks[ib],
        });
      }

      // buds that sprouted after someone tapped a flower
      for (let ex = 0; ex < stalk.extras.length; ex++) {
        const e = stalk.extras[ex];
        if (tipT < e.t) continue;
        const appear = smoothstep(
          0,
          1,
          clamp((uiTimeSec - e.born) / 2.0, 0, 1)
        );
        if (appear <= 0.01) continue;

        drawFlowerSlot(s, stalk, "x" + ex, tipT, elapsedSec, {
          bellT: e.t,
          norm: 0.85,
          appear,
          bloom: 0,
          salt: 10 + ex,
          sideAng: e.ang,
          clickAt: e.clickAt,
        });
      }
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      const age = uiTimeSec - p.born;
      if (age > p.life) {
        particles.splice(i, 1);
        continue;
      }
      if (age < 0) continue;
      const fade = 1 - age / p.life;
      const k = 0.35 + 0.65 * fade;
      plotPixelPoint(
        p.x + p.vx * age,
        p.y + p.vy * age - 1.8 * age * age,
        p.z + p.vz * age,
        0,
        0.8,
        0.6,
        Math.round(p.r * k),
        Math.round(p.g * k),
        Math.round(p.b * k),
        2,
        3,
        1,
        1.1
      );
    }

    renderBouquetRibbon(elapsedSec, rawProgress);

    const sparkleActivation = smoothstep(0.28, 0.8, rawProgress);
    if (sparkleActivation > 0.01) {
      for (let i = 0; i < sparkles.length; i++) {
        const sp = sparkles[i];
        const twinkle = Math.sin(elapsedSec * sp.speed + sp.phase);
        const visibility = (twinkle * 0.5 + 0.5) * sparkleActivation;

        if (visibility < 0.05) continue;

        const curAngle = sp.angle + elapsedSec * sp.driftSpeed;
        const curY =
          sp.baseY + Math.sin(elapsedSec * 1.4 + sp.phase) * sp.bobAmp;
        const wx = Math.cos(curAngle) * sp.radius;
        const wz = Math.sin(curAngle) * sp.radius;

        const starSize = visibility > 0.78 ? 2 : visibility > 0.42 ? 1 : 0;

        let r;
        let g;
        let b;
        if (sp.tint === 0) {
          r = 254;
          g = 238;
          b = 166;
        } else if (sp.tint === 1) {
          r = 246;
          g = 252;
          b = 248;
        } else if (sp.tint === 2) {
          r = 252;
          g = 204;
          b = 226;
        } else {
          r = 218;
          g = 228;
          b = 254;
        }

        const depthDim = sp.isBackground ? 0.86 : 0.96;
        const alpha = clamp(
          ((visibility - 0.04) / 0.96) * depthDim,
          0.26,
          0.95
        );

        plotSparklePixel(
          wx,
          curY,
          wz,
          Math.round(r * alpha),
          Math.round(g * alpha),
          Math.round(b * alpha),
          sp.isBackground,
          starSize
        );
      }
    }

    compositeDitheredPixels();
  }

  function syncModeButtonsUI() {
    const modeBar = document.getElementById("mode-bar");
    if (modeBar) {
      modeBar.style.pointerEvents = "auto";
      modeBar.style.zIndex = "50";
    }
    const allModeBtns = Array.from(document.querySelectorAll(".mode-btn"));
    allModeBtns.forEach((btn) => {
      const active = btn.dataset.mode === currentMode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
      btn.style.pointerEvents = "auto";
      btn.style.position = "relative";
      btn.style.zIndex = "51";
    });
  }

  function setArrangementMode(nextMode) {
    if (!VALID_MODES.includes(nextMode)) return;
    currentMode = nextMode;
    syncModeButtonsUI();

    resizePixelCanvas();
    vesselData = buildVesselPoints(currentMode);
    generateStalkVariations(variationSeed, currentMode);
    particles.length = 0;
    hoverKey = null;

    const now = performance.now();
    startTime = now;
    lastFrameTime = now;
    animTimeSec = 0.05;
    isRegrowDone = false;
    targetPanX = 0;
    targetPanY = 0;
    panX = 0;
    panY = 0;
    currentCamDist = baseCamDist;
    wheelCamDist = baseCamDist;
    activeZoomDetail = 0;
    updateResetViewVisibility();
    renderScene(animTimeSec);
  }

  function bindModeControls() {
    const allModeBtns = Array.from(document.querySelectorAll(".mode-btn"));
    allModeBtns.forEach((btn) => {
      if (btn.dataset.lotvBound === "1") return;
      btn.dataset.lotvBound = "1";
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        setArrangementMode(btn.dataset.mode);
      });
    });
  }

  bindModeControls();
  syncModeButtonsUI();

  document.addEventListener("click", function (e) {
    const btn =
      e.target && e.target.closest ? e.target.closest(".mode-btn") : null;
    if (!btn || !btn.dataset || !btn.dataset.mode) return;
    e.preventDefault();
    e.stopPropagation();
    setArrangementMode(btn.dataset.mode);
  });

  resizePixelCanvas();
  window.addEventListener("resize", resizePixelCanvas);
  window.addEventListener("orientationchange", function () {
    setTimeout(resizePixelCanvas, 120);
  });

  window.addEventListener(
    "wheel",
    function (e) {
      if (!isRegrowDone) return;
      e.preventDefault();
      const step = clamp(e.deltaY, -180, 180) * 0.035;
      wheelCamDist = clamp(wheelCamDist + step, minWheelCamDist, maxWheelCamDist);
      updateResetViewVisibility();
    },
    { passive: false }
  );

  let isGrabbing = false;
  let grabTimer = null;
  let pointerDownX = 0;
  let pointerDownY = 0;
  let lastDragX = 0;
  let lastDragY = 0;
  let pinchStartDist = 0;
  let pinchStartCam = baseCamDist;

  function beginGrab(x, y) {
    hoverKey = null;
    canvas.style.cursor = "";
    isGrabbing = true;
    lastDragX = x;
    lastDragY = y;
    canvas.classList.add("is-grabbing");
  }

  function endGrab() {
    if (grabTimer) {
      clearTimeout(grabTimer);
      grabTimer = null;
    }
    isGrabbing = false;
    canvas.classList.remove("is-grabbing");
  }

  canvas.addEventListener("mousedown", function (e) {
    if (e.button !== 0) return;
    if (performance.now() - lastTouchTime < 700) return;
    mouseDownOnCanvas = true;
    pointerDownTime = performance.now();
    pointerDownX = e.clientX;
    pointerDownY = e.clientY;
    lastDragX = e.clientX;
    lastDragY = e.clientY;

    grabTimer = setTimeout(function () {
      beginGrab(lastDragX, lastDragY);
    }, 130);
  });

  window.addEventListener("mousemove", function (e) {
    if (!grabTimer && !isGrabbing) return;
    if (!isGrabbing) {
      if (Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY) > 4) {
        clearTimeout(grabTimer);
        grabTimer = null;
        beginGrab(e.clientX, e.clientY);
      }
      return;
    }

    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    const dx = (e.clientX - lastDragX) / vw;
    const dy = (e.clientY - lastDragY) / vh;
    lastDragX = e.clientX;
    lastDragY = e.clientY;

    targetPanX = clamp(targetPanX + dx, -0.45, 0.45);
    targetPanY = clamp(targetPanY + dy, -0.45, 0.45);
    updateResetViewVisibility();
  });

  function findBudAt(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const k = rect.width / Math.max(1, canvas.width);
    let best = null;
    let bestRatio = 1;
    for (let i = 0; i < hitTargets.length; i++) {
      const t = hitTargets[i];
      const sx = rect.left + (lastDraw.x + (t.px / pWidth) * lastDraw.w) * k;
      const sy = rect.top + (lastDraw.y + (t.py / pHeight) * lastDraw.h) * k;
      const rad = Math.max(
        (t.pr / pWidth) * lastDraw.w * k,
        isPhoneDevice ? 30 : 20
      );
      const ratio = Math.hypot(clientX - sx, clientY - sy) / rad;
      if (ratio < bestRatio) {
        bestRatio = ratio;
        best = t;
      }
    }
    return best;
  }

  function bloomBud(t) {
    const stalk = stalks[t.stalkIdx];
    if (!stalk) return;

    if (typeof t.slotKey === "number") {
      if (stalk.clicks[t.slotKey] != null) return;
      stalk.clicks[t.slotKey] = uiTimeSec;
    } else {
      const e = stalk.extras[parseInt(String(t.slotKey).slice(1), 10)];
      if (!e || e.clickAt != null) return;
      e.clickAt = uiTimeSec;
    }

    // petal burst
    const cols = [
      [246, 140, 184],
      [252, 226, 120],
      [255, 244, 236],
    ];
    for (let i = 0; i < 18; i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = 1.0 + Math.random() * 2.6;
      const c = cols[i % 3];
      particles.push({
        x: t.wx,
        y: t.wy,
        z: t.wz,
        vx: Math.cos(ang) * sp,
        vy: 0.8 + Math.random() * 2.2,
        vz: Math.sin(ang) * sp * 0.6 + 0.6,
        born: uiTimeSec,
        life: 1.1 + Math.random() * 0.9,
        r: c[0],
        g: c[1],
        b: c[2],
      });
    }

    // a fresh bud sprouts on the same stem a moment later
    if (stalk.extras.length < 6) {
      let tNew = 0.56 + Math.random() * 0.43;
      for (let tries = 0; tries < 10; tries++) {
        let clash = false;
        for (let i = 0; i < stalk.extras.length; i++) {
          if (Math.abs(stalk.extras[i].t - tNew) < 0.05) clash = true;
        }
        if (!clash) break;
        tNew = 0.56 + Math.random() * 0.43;
      }
      stalk.extras.push({
        t: tNew,
        ang: Math.random() * Math.PI * 2,
        born: uiTimeSec + 1.8,
        clickAt: null,
      });
    }
  }

  let mouseDownOnCanvas = false;
  let pointerDownTime = 0;
  let tapCandidate = false;
  let lastTouchTime = -1e9;

  canvas.addEventListener("mousemove", function (e) {
    if (isGrabbing) return;
    const t = findBudAt(e.clientX, e.clientY);
    const k = t ? t.key : null;
    if (k !== hoverKey) {
      hoverKey = k;
      canvas.style.cursor = k ? "pointer" : "";
    }
  });

  canvas.addEventListener("mouseleave", function () {
    hoverKey = null;
    canvas.style.cursor = "";
  });

  window.addEventListener("mouseup", function (e) {
    const wasCanvas = mouseDownOnCanvas;
    mouseDownOnCanvas = false;
    if (
      wasCanvas &&
      e.button === 0 &&
      Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY) < 6 &&
      performance.now() - pointerDownTime < 500
    ) {
      const t = findBudAt(e.clientX, e.clientY);
      if (t) bloomBud(t);
    }
    endGrab();
  });
  window.addEventListener("blur", endGrab);

  canvas.addEventListener(
    "touchstart",
    function (e) {
      lastTouchTime = performance.now();
      if (e.touches.length !== 1) tapCandidate = false;
      if (e.touches.length === 2) {
        endGrab();
        pinchStartDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        pinchStartCam = wheelCamDist;
      } else if (e.touches.length === 1) {
        const t = e.touches[0];
        tapCandidate = true;
        pointerDownTime = performance.now();
        pointerDownX = t.clientX;
        pointerDownY = t.clientY;
        lastDragX = t.clientX;
        lastDragY = t.clientY;
        grabTimer = setTimeout(function () {
          beginGrab(lastDragX, lastDragY);
        }, 130);
      }
    },
    { passive: true }
  );

  canvas.addEventListener(
    "touchmove",
    function (e) {
      if (e.touches.length === 2 && isRegrowDone && pinchStartDist > 0) {
        const curDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        const scale = pinchStartDist / Math.max(10, curDist);
        wheelCamDist = clamp(
          pinchStartCam * scale,
          minWheelCamDist,
          maxWheelCamDist
        );
        updateResetViewVisibility();
      } else if (e.touches.length === 1 && (grabTimer || isGrabbing)) {
        const t = e.touches[0];
        if (!isGrabbing) {
          if (Math.hypot(t.clientX - pointerDownX, t.clientY - pointerDownY) > 4) {
            clearTimeout(grabTimer);
            grabTimer = null;
            beginGrab(t.clientX, t.clientY);
          }
          return;
        }
        const vw = Math.max(1, window.innerWidth);
        const vh = Math.max(1, window.innerHeight);
        const dx = (t.clientX - lastDragX) / vw;
        const dy = (t.clientY - lastDragY) / vh;
        lastDragX = t.clientX;
        lastDragY = t.clientY;

        targetPanX = clamp(targetPanX + dx, -0.45, 0.45);
        targetPanY = clamp(targetPanY + dy, -0.45, 0.45);
        updateResetViewVisibility();
      }
    },
    { passive: true }
  );

  canvas.addEventListener(
    "touchend",
    function (e) {
      lastTouchTime = performance.now();
      if (tapCandidate && e.changedTouches && e.changedTouches.length) {
        const t = e.changedTouches[0];
        if (
          Math.hypot(t.clientX - pointerDownX, t.clientY - pointerDownY) < 8 &&
          performance.now() - pointerDownTime < 500
        ) {
          const hit = findBudAt(t.clientX, t.clientY);
          if (hit) bloomBud(hit);
        }
      }
      tapCandidate = false;
      pinchStartDist = 0;
      endGrab();
    },
    { passive: true }
  );

  function togglePause() {
    isMotionPaused = !isMotionPaused;
    if (!pauseBtn) return;
    pauseBtn.textContent = isMotionPaused ? "RESUME" : "PAUSE";
    pauseBtn.setAttribute("aria-pressed", String(isMotionPaused));
    pauseBtn.classList.toggle("is-paused", isMotionPaused);
  }

  function triggerRegrow() {
    variationSeed += 1 + Math.random() * 19.7;
    generateStalkVariations(variationSeed, currentMode);
    particles.length = 0;
    hoverKey = null;

    const now = performance.now();
    startTime = now;
    lastFrameTime = now;
    animTimeSec = 0;
    isRegrowDone = false;
    currentCamDist = closeCamDist;
    wheelCamDist = baseCamDist;
    updateResetViewVisibility();
    renderScene(animTimeSec);
  }

  if (resetViewBtn) {
    resetViewBtn.addEventListener("click", resetToFullView);
  }

  if (pauseBtn) {
    pauseBtn.addEventListener("click", togglePause);
  }

  if (regrowBtn) {
    regrowBtn.addEventListener("click", triggerRegrow);
  }

  if (lobbyBtn) {
    lobbyBtn.addEventListener("click", function () {
      // Hook up lobby navigation here when ready, e.g. window.location.href = "lobby.html";
    });
  }

  function animate(now) {
    const dt = Math.min((now - lastFrameTime) * 0.001, 0.1);
    lastFrameTime = now;
    uiTimeSec += dt;

    if (!isMotionPaused) {
      animTimeSec += dt;
    }

    renderScene(animTimeSec);
    requestAnimationFrame(animate);
  }

  window.addEventListener("load", function () {
    bindModeControls();
    syncModeButtonsUI();
    resizePixelCanvas();
    const now = performance.now();
    startTime = now;
    lastFrameTime = now;
    renderScene(animTimeSec);
  });

  renderScene(animTimeSec);
  requestAnimationFrame(animate);
})();