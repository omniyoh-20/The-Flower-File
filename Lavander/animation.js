(function () {
  const canvas = document.getElementById("pixel-stage");
  if (!canvas) return;

  const ctx = canvas.getContext("2d", { alpha: true });
  const resetViewBtn = document.getElementById("reset-view-btn");
  const regrowBtn = document.getElementById("regrow-btn");
  const pauseBtn = document.getElementById("pause-btn");
  const lobbyBtn = document.getElementById("lobby-btn");
  const modeButtons = Array.from(document.querySelectorAll(".mode-btn"));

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
      lerp(0.34, 0.98, smoothstep(0.05, 0.58, tonal)) + highlightT * 0.38;

    const shadowTintR = 0.72;
    const shadowTintG = 0.74;
    const shadowTintB = 1.18;
    const midTintR = 1.0;
    const midTintG = 0.99;
    const midTintB = 1.02;
    const highTintR = 1.14;
    const highTintG = 1.07;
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

    const r = baseR * exposure * gradeR + rim * 44 + spec * 56;
    const g = baseG * exposure * gradeG + rim * 38 + spec * 50;
    const b = baseB * exposure * gradeB + rim * 62 + spec * 42;

    const vibrance = lerp(1.16, 1.34, 1.0 - shadowT * 0.6);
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
      currentMode === "single" ? 0.68 : currentMode === "bouquet" ? 1.04 : 1.0;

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

  function buildVesselPoints(mode) {
    if (mode !== "pot") {
      return {
        points: [],
        yBase: -12.5,
        scaleR: 1.0,
      };
    }

    const pts = [];
    const scaleR = 1.0;
    const scaleH = 1.0;
    const yFloor = -19.2;

    const saucerStepsY = 14;
    const saucerStepsTheta = 120;
    for (let iy = 0; iy <= saucerStepsY; iy++) {
      const v = iy / saucerStepsY;
      const lipCurve = Math.sin(v * Math.PI) * 0.14;
      const y = yFloor + v * (1.15 * scaleH);
      const radius = (5.45 + v * 1.55 + lipCurve) * scaleR;
      const baseShade = 0.76 + v * 0.24;

      for (let it = 0; it < saucerStepsTheta; it++) {
        const theta = (it / saucerStepsTheta) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        const isFootLip = iy === 0 || iy === saucerStepsY;

        pts.push({
          x: cosT * radius,
          y,
          z: sinT * radius,
          nx: cosT * 0.85,
          ny: isFootLip ? 0.45 : 0.3,
          nz: sinT * 0.85,
          r: Math.round((isFootLip ? 242 : 228) * baseShade),
          g: Math.round((isFootLip ? 200 : 182) * baseShade),
          b: Math.round((isFootLip ? 182 : 168) * baseShade),
          ao: lerp(0.68, 0.96, v),
        });
      }
    }

    const potStepsY = 96;
    const potStepsTheta = 200;
    const yBodyStart = yFloor + 1.0 * scaleH;
    const bodyHeight = 6.7 * scaleH;

    for (let iy = 0; iy <= potStepsY; iy++) {
      const v = iy / potStepsY;
      const y = yBodyStart + v * bodyHeight;
      const bellyCurve = Math.sin(v * Math.PI * 0.76) * 1.95 + v * 1.05;
      const ridgeWave = Math.sin(v * Math.PI * 28) * 0.045;
      let radius = (4.55 + bellyCurve + ridgeWave) * scaleR;

      const isLowerShadow = v < 0.16;
      if (isLowerShadow) {
        radius -= (0.16 - v) * 0.85 * scaleR;
      }

      const isRim = v > 0.84;
      if (isRim) {
        const rimT = (v - 0.84) / 0.16;
        radius += (Math.sin(rimT * Math.PI) * 0.58 + 0.3) * scaleR;
      }

      const isUpperBand = v > 0.64 && v < 0.72;
      const isLowerBand = v > 0.16 && v < 0.21;
      const isFineTrim =
        Math.abs(v - 0.25) < 0.014 ||
        Math.abs(v - 0.54) < 0.014 ||
        Math.abs(v - 0.78) < 0.014;

      const underRimAO =
        v > 0.76 && v <= 0.84 ? lerp(1.0, 0.72, (v - 0.76) / 0.08) : 1.0;
      const baseAO = v < 0.18 ? lerp(0.66, 1.0, v / 0.18) : 1.0;

      for (let it = 0; it < potStepsTheta; it++) {
        const theta = (it / potStepsTheta) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);

        let r = 240;
        let g = 196;
        let b = 180;

        if (isRim) {
          r = 252;
          g = 224;
          b = 206;
        } else if (isFineTrim) {
          r = 222;
          g = 168;
          b = 156;
        } else if (isUpperBand || isLowerBand) {
          r = 212;
          g = 152;
          b = 148;
          if (it % 7 === 0) {
            r = 250;
            g = 226;
            b = 196;
          }
        }

        if (sinT > 0.78 && v > 0.29 && v < 0.52) {
          const eyeDistL = Math.hypot(
            theta - (Math.PI * 0.5 - 0.24),
            (v - 0.43) * 2.2
          );
          const eyeDistR = Math.hypot(
            theta - (Math.PI * 0.5 + 0.24),
            (v - 0.43) * 2.2
          );
          const cheekDistL = Math.hypot(
            theta - (Math.PI * 0.5 - 0.36),
            (v - 0.355) * 2.2
          );
          const cheekDistR = Math.hypot(
            theta - (Math.PI * 0.5 + 0.36),
            (v - 0.355) * 2.2
          );
          const smileDist = Math.hypot(
            (theta - Math.PI * 0.5) * 1.1,
            (v - 0.345) * 2.6
          );

          if (eyeDistL < 0.072 || eyeDistR < 0.072) {
            r = 58;
            g = 40;
            b = 64;
          } else if (cheekDistL < 0.086 || cheekDistR < 0.086) {
            r = 246;
            g = 132;
            b = 162;
          } else if (smileDist < 0.082 && v < 0.36) {
            r = 78;
            g = 50;
            b = 72;
          }
        }

        pts.push({
          x: cosT * radius,
          y,
          z: sinT * radius,
          nx: cosT * 0.92,
          ny: isRim ? 0.32 : -0.06 + ridgeWave * 1.6,
          nz: sinT * 0.92,
          r,
          g,
          b,
          ao: underRimAO * baseAO,
        });
      }
    }

    const ySoilBase = yBodyStart + bodyHeight - 0.22 * scaleH;
    const soilMaxR = 7.5 * scaleR;
    const soilRings = 24;

    for (let ir = 1; ir <= soilRings; ir++) {
      const u = ir / soilRings;
      const radius = u * soilMaxR;
      const count = Math.max(10, Math.round(u * 92));

      for (let it = 0; it < count; it++) {
        const theta = (it / count) * Math.PI * 2 + ir * 0.31;
        const bump = (hash(ir * 37 + it * 17) - 0.5) * 0.42;
        const y = ySoilBase + (1.0 - u * u) * 0.72 * scaleH + bump;
        const centerAO = lerp(0.58, 1.02, smoothstep(0.1, 0.86, u));
        const mossHint = hash(ir * 71 + it * 29) > 0.68;

        pts.push({
          x: Math.cos(theta) * radius,
          y,
          z: Math.sin(theta) * radius,
          nx: 0.0,
          ny: 1.0,
          nz: 0.0,
          r: clamp(Math.round((mossHint ? 98 : 112) + bump * 38), 0, 255),
          g: clamp(Math.round((mossHint ? 136 : 84) + bump * 34), 0, 255),
          b: clamp(Math.round((mossHint ? 90 : 76) + bump * 28), 0, 255),
          ao: centerAO,
        });
      }
    }

    return {
      points: pts,
      yBase: ySoilBase + 0.15 * scaleH,
      scaleR,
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

  function generateStalkVariations(seedVal, mode) {
    const rand = createSeededRand(seedVal);
    const list = [];

    if (mode === "single") {
      list.push({
        baseX: 0,
        baseZ: 0.15,
        leanX: (rand() - 0.5) * 0.7,
        leanZ: 0.25 + (rand() - 0.5) * 0.4,
        height: 24.0 + rand() * 2.4,
        scale: 1.18,
        sCurveAmp: 0.48 + rand() * 0.2,
        sCurveFreq: 1.15,
        whorlCount: 16,
        hueShift: 0.3 + rand() * 0.2,
        growStart: 0.04,
        growSpan: 0.78,
        seed: rand() * 30 + 1,
        archPower: 1.4,
      });
      stalks = list;
      return;
    }

    if (mode === "bouquet") {
      const count = 12 + Math.floor(rand() * 3);
      for (let i = 0; i < count; i++) {
        const isCenter = i === 0;
        const ringT = i / Math.max(1, count - 1);
        const angle = isCenter
          ? rand() * Math.PI * 2
          : (i / (count - 1)) * Math.PI * 2 + (rand() - 0.5) * 0.45;
        const baseRad = isCenter ? 0.08 : 0.22 + rand() * 0.65;
        const spread = isCenter
          ? 0.18
          : (3.6 + ringT * 6.8 + rand() * 1.9) * (0.85 + rand() * 0.28);

        list.push({
          baseX: Math.cos(angle) * baseRad,
          baseZ: Math.sin(angle) * baseRad,
          leanX: Math.cos(angle) * spread,
          leanZ: Math.sin(angle) * spread,
          height:
            (isCenter ? 28.5 : 22.0 + (1 - ringT * 0.35) * 8.5) + rand() * 2.6,
          scale: isCenter ? 1.12 : 0.92 + rand() * 0.22,
          sCurveAmp: 0.36 + rand() * 0.48,
          sCurveFreq: 1.05 + rand() * 0.65,
          whorlCount: 14 + Math.floor(rand() * 3),
          hueShift: rand(),
          growStart: i * 0.032 + rand() * 0.05,
          growSpan: 0.7 + rand() * 0.16,
          seed: rand() * 30 + 1,
          archPower: 1.56,
        });
      }
      stalks = list;
      return;
    }

    const count = 9 + Math.floor(rand() * 3);
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.6;
      const baseRad = i === 0 ? rand() * 0.4 : 0.75 + rand() * 2.05;
      const spread = i === 0 ? 0.45 + rand() * 0.7 : 2.6 + rand() * 6.2;

      list.push({
        baseX: Math.cos(angle) * baseRad,
        baseZ: Math.sin(angle) * baseRad,
        leanX: Math.cos(angle) * spread + (rand() - 0.5) * 1.4,
        leanZ: Math.sin(angle) * spread + (rand() - 0.5) * 1.4,
        height: 21.0 + rand() * 10.5,
        scale: 0.88 + rand() * 0.28,
        sCurveAmp: 0.35 + rand() * 0.6,
        sCurveFreq: 1.0 + rand() * 0.65,
        whorlCount: 13 + Math.floor(rand() * 3),
        hueShift: rand(),
        growStart: i * 0.04 + rand() * 0.055,
        growSpan: 0.68 + rand() * 0.16,
        seed: rand() * 30 + 1,
        archPower: 1.5,
      });
    }
    stalks = list;
  }

  generateStalkVariations(variationSeed, currentMode);

  function getStemPoint(stalk, t, elapsedSec) {
    const yBase = vesselData.yBase;
    const arch = Math.pow(t, stalk.archPower || 1.5);
    const sCurve =
      Math.sin(t * Math.PI * stalk.sCurveFreq + stalk.seed) *
      stalk.sCurveAmp *
      t;

    const spatialPhase =
      (stalk.baseX + stalk.leanX * t) * 0.13 +
      (stalk.baseZ + stalk.leanZ * t) * 0.1 +
      elapsedSec * 1.55;

    const breezeEnvelope =
      0.58 +
      0.36 * Math.sin(elapsedSec * 0.78 + stalk.seed * 0.4) +
      0.16 * Math.sin(elapsedSec * 2.05 + stalk.seed);

    const waveX =
      Math.sin(spatialPhase) * 1.85 + Math.sin(spatialPhase * 1.7 + 0.9) * 0.75;
    const waveZ =
      Math.cos(spatialPhase * 0.85 + 0.5) * 1.35 +
      Math.sin(spatialPhase * 1.4) * 0.55;

    const flex = Math.pow(t, 1.52);
    const swayX = waveX * breezeEnvelope * flex * 1.25;
    const swayZ = waveZ * breezeEnvelope * flex * 1.15;
    const bendDip = (swayX * swayX + swayZ * swayZ) * 0.045;

    const x = stalk.baseX + stalk.leanX * arch + sCurve + swayX;
    const y = yBase + stalk.height * t - bendDip;
    const z =
      stalk.baseZ +
      stalk.leanZ * arch +
      Math.cos(t * Math.PI * stalk.sCurveFreq + stalk.seed) *
        (stalk.sCurveAmp * 0.82) *
        t +
      swayZ;

    return { x, y, z };
  }

  function renderBouquetRibbon(elapsedSec, rawProgress) {
    if (currentMode !== "bouquet") return;

    const ribbonGrow = smoothstep(0.22, 0.52, rawProgress);
    if (ribbonGrow <= 0.01) return;

    const bandY = vesselData.yBase + 6.4;
    const cx = Math.sin(elapsedSec * 1.4) * 0.25 * ribbonGrow;
    const cz = Math.cos(elapsedSec * 1.15) * 0.2 * ribbonGrow;

    const bandHalfH = 0.68 * ribbonGrow;
    const bandRadius = 1.32 * ribbonGrow;
    const ySteps = 9;
    const thetaSteps = 84;

    for (let iy = 0; iy <= ySteps; iy++) {
      const v = iy / ySteps;
      const y = bandY - bandHalfH + v * (bandHalfH * 2);
      const isTrimEdge = iy === 0 || iy === ySteps;
      const bandAO = isTrimEdge ? 0.82 : 1.0;

      for (let it = 0; it < thetaSteps; it++) {
        const theta = (it / thetaSteps) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        const rFold = bandRadius + Math.sin(theta * 3) * 0.05;

        const r = isTrimEdge ? 246 : 222;
        const g = isTrimEdge ? 200 : 114;
        const b = isTrimEdge ? 146 : 158;

        plotPixelPoint(
          cx + cosT * rFold,
          y,
          cz + sinT * rFold,
          cosT * 0.9,
          0.12,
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

    const bowY = bandY - 0.1;
    const bowZ = cz + bandRadius + 0.35;

    for (let side = -1; side <= 1; side += 2) {
      for (let s = 0; s <= 26; s++) {
        const u = s / 26;
        const ang = u * Math.PI * 2;
        const lx = cx + side * (0.45 + Math.cos(ang) * 1.15 * ribbonGrow);
        const ly = bowY + Math.sin(ang) * 0.85 * ribbonGrow;
        const lz = bowZ + Math.sin(ang) * 0.45;
        const isEdge = s % 7 === 0;
        const innerCreaseAO = lerp(0.68, 1.05, Math.abs(Math.cos(ang)));

        plotPixelPoint(
          lx,
          ly,
          lz,
          side * 0.6,
          0.35,
          0.75,
          isEdge ? 248 : 228,
          isEdge ? 206 : 124,
          isEdge ? 152 : 168,
          2,
          3,
          1,
          innerCreaseAO
        );
      }

      for (let tStep = 0; tStep <= 24; tStep++) {
        const v = tStep / 24;
        const wave = Math.sin(elapsedSec * 2.2 + v * 3.4 + side) * 0.25 * v;
        const tx = cx + side * (0.65 + v * 1.15) + wave;
        const ty = bowY - 0.55 - v * (3.6 * ribbonGrow);
        const tz = bowZ + 0.15 + Math.cos(v * 2.5) * 0.25;
        const tailAO = lerp(0.75, 1.02, smoothstep(0, 0.35, v));

        for (let w = -1; w <= 1; w++) {
          plotPixelPoint(
            tx + w * 0.22,
            ty,
            tz,
            side * 0.35,
            0.2,
            0.9,
            222,
            116,
            160,
            2,
            3,
            1,
            tailAO
          );
        }
      }
    }

    for (let k = 0; k < 14; k++) {
      const ang = (k / 14) * Math.PI * 2;
      plotPixelPoint(
        cx + Math.cos(ang) * 0.42,
        bowY + Math.sin(ang) * 0.48,
        bowZ + 0.22,
        Math.cos(ang) * 0.5,
        Math.sin(ang) * 0.5,
        0.85,
        248,
        204,
        148,
        2,
        3,
        1,
        1.05
      );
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

    ctx.drawImage(offCanvas, drawX, drawY, drawW, drawH);
  }

  function renderScene(elapsedSec) {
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
      (baseCamDist - activeCamDist) / (baseCamDist - minWheelCamDist),
      0,
      1
    );
    activeCenterX = 0.5 + panX;
    activeCenterY =
      lerp(currentMode === "single" ? 0.62 : 0.53, 0.64, activeZoomDetail) +
      panY;

    updateResetViewVisibility();

    if (currentMode === "pot" && activeZoomDetail < 0.72) {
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

    const stemStepsBase = 112;
    const leafStepsBase = 24;
    const floretSubPts = 12;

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

        const radius = (0.34 - t * 0.15) * stalk.scale;
        const ringPts = 9;
        const stemAO = lerp(0.58, 1.06, smoothstep(0.0, 0.65, t));

        for (let k = 0; k < ringPts; k++) {
          const ang = (k / ringPts) * Math.PI * 2;
          const nx = Math.cos(ang);
          const nz = Math.sin(ang);

          plotPixelPoint(
            pt.x + nx * radius,
            pt.y,
            pt.z + nz * radius,
            nx,
            0.16,
            nz,
            66,
            138,
            82,
            2,
            2,
            1,
            stemAO
          );
        }
      }

      const leafPairs = currentMode === "single" ? 8 : 6;
      for (let lp = 0; lp < leafPairs; lp++) {
        const attachT = 0.08 + lp * 0.072;
        if (tipT < attachT) break;

        const leafGrow = smoothstep(attachT, attachT + 0.17, tipT);
        if (leafGrow <= 0.01) continue;

        const node = getStemPoint(stalk, attachT, elapsedSec);
        const pairAngle = stalk.seed * 1.7 + lp * 1.45;
        const leafFlutter =
          Math.sin(elapsedSec * 2.2 + stalk.seed + lp * 0.9) * 0.26 * leafGrow;

        for (let side = 0; side < 2; side++) {
          const azimuth = pairAngle + side * Math.PI + leafFlutter;
          const dirX = Math.cos(azimuth);
          const dirZ = Math.sin(azimuth);
          const leafLen =
            (4.2 - lp * 0.22) *
            stalk.scale *
            leafGrow *
            (currentMode === "single" ? 1.15 : 1.0);

          for (let ls = 1; ls <= leafStepsBase; ls++) {
            const u = ls / leafStepsBase;
            const reach = u * leafLen;
            const lift =
              Math.sin(u * Math.PI * 0.72) * (2.15 * leafGrow) -
              u * u * 0.45 +
              leafFlutter * u * 1.15;
            const halfWidth = Math.sin(u * Math.PI) * 0.38 * stalk.scale;
            const tipLightAO = lerp(0.62, 1.12, u);

            for (let w = -2; w <= 2; w++) {
              const perpX = -dirZ * w * halfWidth;
              const perpZ = dirX * w * halfWidth;
              const creaseAO = w === 0 ? 0.76 : 1.04;
              const creaseY = w === 0 ? 0.05 : -Math.abs(w) * 0.02;

              plotPixelPoint(
                node.x + dirX * reach + perpX,
                node.y + lift + creaseY,
                node.z + dirZ * reach + perpZ,
                dirX * 0.4 - dirZ * w * 0.18,
                0.85,
                dirZ * 0.4 + dirX * w * 0.18,
                82,
                156,
                98,
                2,
                2,
                1,
                tipLightAO * creaseAO
              );
            }
          }
        }
      }

      const whorlCount = stalk.whorlCount;
      for (let iw = 0; iw < whorlCount; iw++) {
        const whorlNorm = iw / Math.max(1, whorlCount - 1);
        const whorlT = 0.48 + whorlNorm * 0.48;
        if (tipT < whorlT - 0.02) break;

        const bloom = smoothstep(whorlT - 0.02, whorlT + 0.13, tipT);
        if (bloom <= 0.01) continue;

        const center = getStemPoint(stalk, whorlT, elapsedSec);
        const envelope = Math.sin(
          Math.pow(whorlNorm, 0.76) * Math.PI * 0.86 + 0.24
        );
        const whorlRadius =
          (0.86 + envelope * 1.12) *
          stalk.scale *
          bloom *
          (currentMode === "single" ? 1.14 : 1.0);
        const floretsInWhorl = Math.max(6, Math.round(7 + envelope * 5));

        for (let c = 0; c < 6; c++) {
          const cAng = (c / 6) * Math.PI * 2 + iw * 0.5;
          plotPixelPoint(
            center.x + Math.cos(cAng) * (whorlRadius * 0.36),
            center.y - 0.18,
            center.z + Math.sin(cAng) * (whorlRadius * 0.36),
            Math.cos(cAng),
            -0.3,
            Math.sin(cAng),
            76,
            106,
            136,
            2,
            2,
            1,
            0.62
          );
        }

        for (let f = 0; f < floretsInWhorl; f++) {
          const floretPhase = hash(s * 97 + iw * 31 + f * 13 + stalk.seed);
          const floretOpen = smoothstep(
            floretPhase * 0.3,
            floretPhase * 0.3 + 0.68,
            bloom
          );
          const blossomFlutter =
            1.0 +
            Math.sin(elapsedSec * 2.5 + iw * 0.75 + f * 1.1) * 0.06 * floretOpen;

          const fAng =
            (f / floretsInWhorl) * Math.PI * 2 +
            iw * 0.72 +
            (1.0 - floretOpen) * 0.35;
          const openRadius = whorlRadius * lerp(0.52, 1.22, floretOpen);
          const fx = center.x + Math.cos(fAng) * openRadius;
          const fy =
            center.y +
            ((f % 2) - 0.5) * 0.44 * floretOpen +
            (1.0 - floretOpen) * 0.16;
          const fz = center.z + Math.sin(fAng) * openRadius;

          const outX = Math.cos(fAng);
          const outZ = Math.sin(fAng);

          const colorMix = clamp(
            whorlNorm * 0.52 + (f % 3) * 0.2 + stalk.hueShift * 0.24,
            0,
            1
          );
          const baseR = clamp(Math.round(156 + colorMix * 86), 0, 255);
          const baseG = clamp(Math.round(80 + colorMix * 80), 0, 255);
          const baseB = clamp(Math.round(238 + colorMix * 16), 0, 255);

          const cupRad =
            (0.48 + envelope * 0.18) * floretOpen * blossomFlutter;

          for (let sp = 0; sp < floretSubPts; sp++) {
            const lobeT = sp / floretSubPts;
            const lobeAng = lobeT * Math.PI * 2;
            const fiveLobe =
              0.64 +
              0.36 * Math.pow(Math.abs(Math.cos(lobeAng * 2.5)), 0.75);
            const flare = lerp(0.32, 1.38, floretOpen) * fiveLobe;

            const cupLift =
              (flare - 0.35) * 0.44 * floretOpen +
              Math.sin(lobeAng * 2) * 0.09;

            const ox =
              outX * flare * cupRad - outZ * Math.sin(lobeAng) * cupRad * 0.72;
            const oy = cupLift;
            const oz =
              outZ * flare * cupRad + outX * Math.sin(lobeAng) * cupRad * 0.72;

            const throatAO = lerp(0.48, 1.14, clamp(flare / 1.25, 0, 1));

            const nx = outX * 0.75 + Math.cos(lobeAng) * 0.45;
            const ny = 0.45 + Math.sin(lobeAng) * 0.4;
            const nz = outZ * 0.75 + Math.sin(lobeAng) * 0.45;
            const nLen = Math.hypot(nx, ny, nz) || 1;

            plotPixelPoint(
              fx + ox,
              fy + oy,
              fz + oz,
              nx / nLen,
              ny / nLen,
              nz / nLen,
              baseR,
              baseG,
              baseB,
              2,
              3,
              1,
              throatAO
            );
          }
        }
      }

      if (tipT > 0.9) {
        const crownBloom = smoothstep(0.9, 1.0, tipT);
        const top = getStemPoint(stalk, 1.0, elapsedSec);
        for (let b = 0; b < 10; b++) {
          const ang = (b / 10) * Math.PI * 2;
          const r = 0.46 * crownBloom * stalk.scale;
          plotPixelPoint(
            top.x + Math.cos(ang) * r,
            top.y + 0.44 * crownBloom + (b % 2) * 0.28,
            top.z + Math.sin(ang) * r,
            Math.cos(ang) * 0.6,
            0.7,
            Math.sin(ang) * 0.6,
            234,
            176,
            252,
            2,
            3,
            1,
            1.08
          );
        }
      }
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
          r = 252;
          g = 228;
          b = 148;
        } else if (sp.tint === 1) {
          r = 238;
          g = 228;
          b = 252;
        } else if (sp.tint === 2) {
          r = 214;
          g = 162;
          b = 248;
        } else {
          r = 196;
          g = 242;
          b = 214;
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

  function setArrangementMode(nextMode) {
    if (!VALID_MODES.includes(nextMode)) return;
    currentMode = nextMode;

    modeButtons.forEach((btn) => {
      const active = btn.dataset.mode === currentMode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });

    vesselData = buildVesselPoints(currentMode);
    generateStalkVariations(variationSeed, currentMode);
    resizePixelCanvas();

    const now = performance.now();
    startTime = now;
    lastFrameTime = now;
    animTimeSec = 0.05;
    isRegrowDone = false;
    targetPanX = 0;
    targetPanY = 0;
    currentCamDist = closeCamDist;
    wheelCamDist = baseCamDist;
    updateResetViewVisibility();
    renderScene(animTimeSec);
  }

  modeButtons.forEach((btn) => {
    btn.addEventListener("click", function () {
      setArrangementMode(btn.dataset.mode);
    });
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

  window.addEventListener("mouseup", endGrab);
  window.addEventListener("blur", endGrab);

  canvas.addEventListener(
    "touchstart",
    function (e) {
      if (e.touches.length === 2) {
        endGrab();
        pinchStartDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        pinchStartCam = wheelCamDist;
      } else if (e.touches.length === 1) {
        const t = e.touches[0];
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
    function () {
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

    if (!isMotionPaused) {
      animTimeSec += dt;
    }

    renderScene(animTimeSec);
    requestAnimationFrame(animate);
  }

  window.addEventListener("load", function () {
    resizePixelCanvas();
    const now = performance.now();
    startTime = now;
    lastFrameTime = now;
    renderScene(animTimeSec);
  });

  renderScene(animTimeSec);
  requestAnimationFrame(animate);
})();