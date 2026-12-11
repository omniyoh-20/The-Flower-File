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

  function getMarbleVein(x, y, z) {
    const swirl =
      Math.sin(x * 0.68 + y * 0.42 + z * 0.55) * 1.35 +
      Math.cos(y * 0.85 - x * 0.35) * 0.75;
    const veinBand = Math.exp(-Math.pow(Math.sin(swirl * 2.2), 2) * 18);
    const fineVein =
      Math.exp(-Math.pow(Math.sin(swirl * 4.7 + 1.1), 2) * 24) * 0.45;
    return clamp(veinBand + fineVein, 0, 1);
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
    const scaleR = 1.02;
    const yFloor = -19.4;

    const footStepsY = 18;
    const footStepsTheta = 128;
    for (let iy = 0; iy <= footStepsY; iy++) {
      const v = iy / footStepsY;
      const y = yFloor + v * 1.65;
      const plinthStep =
        v < 0.22
          ? lerp(4.35, 3.85, v / 0.22)
          : lerp(3.85, 2.35, smoothstep(0.22, 1.0, v));
      const radius = plinthStep * scaleR;

      for (let it = 0; it < footStepsTheta; it++) {
        const theta = (it / footStepsTheta) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        const x = cosT * radius;
        const z = sinT * radius;
        const vein = getMarbleVein(x, y, z);

        pts.push({
          x,
          y,
          z,
          nx: cosT * 0.88,
          ny: v < 0.22 ? 0.15 : 0.35,
          nz: sinT * 0.88,
          r: Math.round(lerp(236, 174, vein)),
          g: Math.round(lerp(234, 178, vein)),
          b: Math.round(lerp(238, 194, vein)),
          ao: lerp(0.72, 0.96, v),
        });
      }
    }

    const bodyStepsY = 108;
    const bodyStepsTheta = 212;
    const yBodyStart = yFloor + 1.55;
    const bodyHeight = 7.45;

    for (let iy = 0; iy <= bodyStepsY; iy++) {
      const v = iy / bodyStepsY;
      const y = yBodyStart + v * bodyHeight;

      const bellySwell = Math.sin(Math.pow(v, 0.82) * Math.PI) * 3.15;
      const collarPinch = -Math.exp(-Math.pow((v - 0.82) / 0.08, 2)) * 0.55;
      const lipFlare =
        v > 0.86
          ? Math.pow((v - 0.86) / 0.14, 1.35) * 1.15 +
            Math.sin(((v - 0.86) / 0.14) * Math.PI) * 0.22
          : 0;

      const radius = (2.35 + bellySwell + collarPinch + lipFlare) * scaleR;
      const collarAO =
        v > 0.74 && v < 0.88
          ? lerp(1.0, 0.76, Math.sin(((v - 0.74) / 0.14) * Math.PI))
          : 1.0;
      const footAO = v < 0.14 ? lerp(0.7, 1.0, v / 0.14) : 1.0;

      for (let it = 0; it < bodyStepsTheta; it++) {
        const theta = (it / bodyStepsTheta) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        const x = cosT * radius;
        const z = sinT * radius;

        const vein = getMarbleVein(x, y, z);
        const isLip = v > 0.91;

        let r = lerp(244, 176, vein);
        let g = lerp(242, 180, vein);
        let b = lerp(246, 198, vein);

        if (isLip) {
          r = lerp(252, 206, vein * 0.7);
          g = lerp(250, 208, vein * 0.7);
          b = lerp(254, 222, vein * 0.7);
        }

        pts.push({
          x,
          y,
          z,
          nx: cosT * 0.92,
          ny: isLip ? 0.34 : (v - 0.45) * 0.45,
          nz: sinT * 0.92,
          r: clamp(Math.round(r), 0, 255),
          g: clamp(Math.round(g), 0, 255),
          b: clamp(Math.round(b), 0, 255),
          ao: collarAO * footAO,
        });
      }
    }

    const yInnerBase = yBodyStart + bodyHeight - 0.45;
    const innerMaxR = (2.35 + 1.15) * scaleR;
    const innerRings = 22;

    for (let ir = 1; ir <= innerRings; ir++) {
      const u = ir / innerRings;
      const radius = u * innerMaxR;
      const count = Math.max(10, Math.round(u * 84));

      for (let it = 0; it < count; it++) {
        const theta = (it / count) * Math.PI * 2 + ir * 0.31;
        const bump = (hash(ir * 37 + it * 17) - 0.5) * 0.25;
        const y = yInnerBase - (1.0 - u) * 0.55 + bump;
        const depthAO = lerp(0.54, 0.92, u);

        pts.push({
          x: Math.cos(theta) * radius,
          y,
          z: Math.sin(theta) * radius,
          nx: 0.0,
          ny: 1.0,
          nz: 0.0,
          r: clamp(Math.round(88 + bump * 24), 0, 255),
          g: clamp(Math.round(132 + bump * 28), 0, 255),
          b: clamp(Math.round(96 + bump * 22), 0, 255),
          ao: depthAO,
        });
      }
    }

    return {
      points: pts,
      yBase: yInnerBase - 0.15,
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
        leanX: 1.4 + (rand() - 0.5) * 0.5,
        leanZ: 0.25 + (rand() - 0.5) * 0.35,
        height: 21.5 + rand() * 1.8,
        scale: 1.18,
        archDrop: 4.4 + rand() * 0.7,
        bellCount: 9,
        leafCount: 2,
        growStart: 0.04,
        growSpan: 0.78,
        seed: rand() * 30 + 1,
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
        const baseRad = isCenter ? 0.1 : 0.35 + rand() * 0.85;
        const spread = isCenter
          ? 0.7
          : (4.4 + ringT * 7.2 + rand() * 1.8) * (0.9 + rand() * 0.24);

        list.push({
          baseX: Math.cos(angle) * baseRad,
          baseZ: Math.sin(angle) * baseRad,
          leanX: Math.cos(angle) * spread,
          leanZ: Math.sin(angle) * spread,
          height:
            (isCenter ? 25.0 : 20.0 + (1 - ringT * 0.3) * 6.5) + rand() * 2.0,
          scale: isCenter ? 1.14 : 0.96 + rand() * 0.2,
          archDrop: 3.5 + rand() * 1.6,
          bellCount: 7 + Math.floor(rand() * 3),
          leafCount: isCenter ? 2 : 1 + (i % 2),
          growStart: i * 0.032 + rand() * 0.05,
          growSpan: 0.7 + rand() * 0.16,
          seed: rand() * 30 + 1,
        });
      }
      stalks = list;
      return;
    }

    const count = 8 + Math.floor(rand() * 3);
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.55;
      const baseRad = i === 0 ? rand() * 0.35 : 0.7 + rand() * 1.9;
      const spread = i === 0 ? 1.1 + rand() * 0.6 : 2.8 + rand() * 5.6;

      list.push({
        baseX: Math.cos(angle) * baseRad,
        baseZ: Math.sin(angle) * baseRad,
        leanX: Math.cos(angle) * spread + (rand() - 0.5) * 1.2,
        leanZ: Math.sin(angle) * spread + (rand() - 0.5) * 1.2,
        height: 18.5 + rand() * 7.5,
        scale: 0.9 + rand() * 0.24,
        archDrop: 3.2 + rand() * 1.5,
        bellCount: 7 + Math.floor(rand() * 3),
        leafCount: i < 4 ? 2 : 1,
        growStart: i * 0.04 + rand() * 0.055,
        growSpan: 0.68 + rand() * 0.16,
        seed: rand() * 30 + 1,
      });
    }
    stalks = list;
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

    const bandRadius = (maxRadius + 0.32) * ribbonGrow;
    const bandHalfH = 1.32 * ribbonGrow;
    const ySteps = 16;
    const thetaSteps = 140;

    for (let iy = 0; iy <= ySteps; iy++) {
      const v = iy / ySteps;
      const y = bandY - bandHalfH + v * (bandHalfH * 2);
      const cinch = 1.0 - Math.sin(v * Math.PI) * 0.07;
      const isTrimEdge =
        iy === 0 || iy === 1 || iy === ySteps - 1 || iy === ySteps;
      const bandAO = isTrimEdge ? 0.84 : 1.02;

      for (let it = 0; it < thetaSteps; it++) {
        const theta = (it / thetaSteps) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        const rFold =
          bandRadius * cinch + Math.sin(theta * 4 + v * 0.5) * 0.09 * ribbonGrow;

        const r = isTrimEdge ? 252 : 210;
        const g = isTrimEdge ? 236 : 240;
        const b = isTrimEdge ? 190 : 222;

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

    const bowY = bandY - 0.1;
    const bowZ = cz + bandRadius + 0.45;

    for (let side = -1; side <= 1; side += 2) {
      for (let loopLayer = 0; loopLayer < 2; loopLayer++) {
        const loopScale = loopLayer === 0 ? 1.0 : 0.72;
        for (let s = 0; s <= 42; s++) {
          const u = s / 42;
          const ang = u * Math.PI * 2;
          const lx =
            cx +
            side *
              (0.95 * loopScale +
                Math.cos(ang) * 2.15 * loopScale * ribbonGrow);
          const ly =
            bowY +
            (loopLayer === 0 ? 0.18 : -0.32) +
            Math.sin(ang) * 1.48 * loopScale * ribbonGrow;
          const lz = bowZ + Math.sin(ang) * 0.68 * loopScale;
          const isEdge = s % 8 === 0 || s % 8 === 1;
          const innerCreaseAO = lerp(0.66, 1.08, Math.abs(Math.cos(ang)));

          plotPixelPoint(
            lx,
            ly,
            lz,
            side * 0.6,
            0.35,
            0.75,
            isEdge ? 254 : 222,
            isEdge ? 242 : 246,
            isEdge ? 198 : 232,
            2,
            3,
            1,
            innerCreaseAO
          );
        }
      }

      for (let tStep = 0; tStep <= 36; tStep++) {
        const v = tStep / 36;
        const wave = Math.sin(elapsedSec * 2.1 + v * 3.6 + side) * 0.42 * v;
        const tx = cx + side * (1.1 + v * 2.05) + wave;
        const ty = bowY - 0.75 - v * (6.2 * ribbonGrow);
        const tz = bowZ + 0.22 + Math.cos(v * 2.8) * 0.3;
        const tailAO = lerp(0.76, 1.04, smoothstep(0, 0.35, v));
        const isTailTrim = tStep === 0 || tStep === 36;

        for (let w = -2; w <= 2; w++) {
          const edgeTrim = isTailTrim || Math.abs(w) === 2;
          plotPixelPoint(
            tx + w * 0.22,
            ty,
            tz,
            side * 0.35,
            0.2,
            0.9,
            edgeTrim ? 252 : 210,
            edgeTrim ? 236 : 240,
            edgeTrim ? 190 : 222,
            2,
            3,
            1,
            tailAO
          );
        }
      }
    }

    for (let k = 0; k < 24; k++) {
      const ang = (k / 24) * Math.PI * 2;
      plotPixelPoint(
        cx + Math.cos(ang) * 0.72,
        bowY + Math.sin(ang) * 0.85,
        bowZ + 0.34,
        Math.cos(ang) * 0.5,
        Math.sin(ang) * 0.5,
        0.85,
        252,
        238,
        194,
        2,
        3,
        1,
        1.06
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

  function renderBellBlossom(
    bx,
    by,
    bz,
    dirX,
    dirZ,
    bellScale,
    openT,
    swayPhase
  ) {
    if (openT <= 0.01) return;

    const flutter = 1.0 + Math.sin(swayPhase) * 0.05 * openT;
    const height = 1.25 * bellScale * openT * flutter;
    const topRad = 0.14 * bellScale * openT;
    const skirtRad = 0.68 * bellScale * openT * flutter;
    const tiltX = dirX * 0.24 * openT;
    const tiltZ = dirZ * 0.24 * openT;

    const vSteps = 12;
    const thetaSteps = 18;

    for (let iv = 0; iv <= vSteps; iv++) {
      const v = iv / vSteps;
      const bellProfile = Math.pow(v, 0.72);
      const rad = lerp(topRad, skirtRad, bellProfile);
      const y = by - v * height;
      const oxBase = tiltX * v;
      const ozBase = tiltZ * v;

      for (let it = 0; it < thetaSteps; it++) {
        const theta = (it / thetaSteps) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);

        const tooth =
          v > 0.78
            ? 1.0 + Math.cos(theta * 6) * 0.14 * ((v - 0.78) / 0.22)
            : 1.0;
        const flareY =
          v > 0.82 ? Math.cos(theta * 6) * 0.07 * ((v - 0.82) / 0.18) : 0;

        const rCur = rad * tooth;
        const px = bx + oxBase + cosT * rCur;
        const py = y + flareY;
        const pz = bz + ozBase + sinT * rCur;

        const ao = lerp(0.72, 1.12, v) * (0.86 + 0.14 * cosT);

        plotPixelPoint(
          px,
          py,
          pz,
          cosT * 0.82,
          -0.25 + v * 0.35,
          sinT * 0.82,
          248,
          246,
          240,
          2,
          3,
          1,
          ao
        );
      }
    }

    const coreY = by - height * 0.76;
    for (let k = 0; k < 6; k++) {
      const ang = (k / 6) * Math.PI * 2;
      plotPixelPoint(
        bx + tiltX * 0.75 + Math.cos(ang) * (0.14 * bellScale * openT),
        coreY,
        bz + tiltZ * 0.75 + Math.sin(ang) * (0.14 * bellScale * openT),
        Math.cos(ang) * 0.5,
        -0.8,
        Math.sin(ang) * 0.5,
        246,
        214,
        128,
        2,
        3,
        1,
        1.02
      );
    }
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
      (baseCamDist - activeCamDist) / Math.max(1, baseCamDist - minWheelCamDist),
      0,
      1
    );
    activeCenterX = 0.5 + panX;
    activeCenterY =
      lerp(currentMode === "single" ? 0.62 : 0.53, 0.64, activeZoomDetail) +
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
            74,
            152,
            88,
            2,
            2,
            1,
            stemAO
          );
        }
      }

      for (let lp = 0; lp < stalk.leafCount; lp++) {
        const attachT =
          currentMode === "bouquet"
            ? 0.23 + lp * 0.04
            : 0.03 + lp * 0.035;
        if (tipT < attachT) break;

        const leafGrow = smoothstep(attachT, attachT + 0.2, tipT);
        if (leafGrow <= 0.01) continue;

        const node = getStemPoint(stalk, attachT, elapsedSec);

        const outwardBaseAng = Math.atan2(
          node.z + stalk.leanZ * 0.25,
          node.x + stalk.leanX * 0.25
        );
        const leafAngle =
          currentMode === "bouquet"
            ? outwardBaseAng +
              (lp - 0.5) * 0.65 +
              Math.sin(elapsedSec * 1.8 + stalk.seed + lp) * 0.12 * leafGrow
            : stalk.seed * 2.1 +
              lp * 2.2 +
              Math.sin(elapsedSec * 1.8 + stalk.seed + lp) * 0.14 * leafGrow;

        const dirX = Math.cos(leafAngle);
        const dirZ = Math.sin(leafAngle);
        const leafLen =
          (8.8 - lp * 1.1) *
          stalk.scale *
          leafGrow *
          (currentMode === "single"
            ? 1.15
            : currentMode === "bouquet"
            ? 0.92
            : 1.0);

        for (let ls = 1; ls <= leafStepsBase; ls++) {
          const u = ls / leafStepsBase;
          const reach = u * leafLen;
          const bladeProfile = Math.pow(Math.sin(u * Math.PI), 0.72);
          const halfWidth = bladeProfile * 1.35 * stalk.scale * leafGrow;
          const lift =
            currentMode === "bouquet"
              ? Math.sin(u * Math.PI * 0.64) * (8.4 * leafGrow) - u * u * 1.3
              : Math.sin(u * Math.PI * 0.58) * (7.5 * leafGrow) - u * u * 1.6;
          const tipAO = lerp(0.66, 1.12, u);

          for (let w = -4; w <= 4; w++) {
            const wNorm = w / 4;
            const perpX = -dirZ * wNorm * halfWidth;
            const perpZ = dirX * wNorm * halfWidth;
            const veinAO = Math.abs(w) === 0 || Math.abs(w) === 2 ? 0.84 : 1.04;
            const archCup = (1.0 - wNorm * wNorm) * 0.25;

            plotPixelPoint(
              node.x + dirX * reach + perpX,
              node.y + lift + archCup,
              node.z + dirZ * reach + perpZ,
              dirX * 0.35 - dirZ * wNorm * 0.25,
              0.88,
              dirZ * 0.35 + dirX * wNorm * 0.25,
              86,
              166,
              98,
              2,
              2,
              1,
              tipAO * veinAO
            );
          }
        }
      }

      const bellCount = stalk.bellCount;
      for (let ib = 0; ib < bellCount; ib++) {
        const bellNorm = ib / Math.max(1, bellCount - 1);
        const bellT = 0.44 + bellNorm * 0.54;
        if (tipT < bellT - 0.02) break;

        const bellOpen = smoothstep(bellT - 0.02, bellT + 0.14, tipT);
        if (bellOpen <= 0.01) continue;

        const stemPt = getStemPoint(stalk, bellT, elapsedSec);
        const sideAng =
          stalk.seed * 1.9 +
          ib * 1.85 +
          Math.sin(elapsedSec * 2.1 + ib) * 0.12;
        const pedicelLen =
          (0.65 + (1.0 - bellNorm * 0.35) * 0.55) * stalk.scale * bellOpen;
        const dx = Math.cos(sideAng);
        const dz = Math.sin(sideAng);

        const bellX = stemPt.x + dx * pedicelLen;
        const bellY = stemPt.y - 0.12;
        const bellZ = stemPt.z + dz * pedicelLen;

        for (let pStep = 1; pStep <= 4; pStep++) {
          const pv = pStep / 4;
          plotPixelPoint(
            stemPt.x + dx * pedicelLen * pv,
            stemPt.y - pv * 0.12,
            stemPt.z + dz * pedicelLen * pv,
            dx,
            0.3,
            dz,
            78,
            156,
            92,
            2,
            2,
            1,
            0.92
          );
        }

        const sizeScale =
          (1.12 - bellNorm * 0.28) *
          stalk.scale *
          (currentMode === "single" ? 1.16 : 1.0);

        renderBellBlossom(
          bellX,
          bellY,
          bellZ,
          dx,
          dz,
          sizeScale,
          bellOpen,
          elapsedSec * 2.4 + ib * 0.9 + stalk.seed
        );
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
          r = 254;
          g = 238;
          b = 166;
        } else if (sp.tint === 1) {
          r = 246;
          g = 252;
          b = 248;
        } else if (sp.tint === 2) {
          r = 198;
          g = 244;
          b = 216;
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