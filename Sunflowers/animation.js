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

  // Sunflower colour families. Each stem gets one, so a pot is a mixed bunch.
  const FLOWER_PALETTES = [
    // classic gold
    {
      base: [236, 168, 20], tip: [252, 212, 48], edge: [255, 232, 110], deep: [196, 120, 10],
      disc: [[48, 28, 16], [92, 56, 24], [150, 112, 40]],
    },
    // golden orange
    {
      base: [240, 140, 24], tip: [252, 190, 50], edge: [255, 220, 110], deep: [190, 84, 14],
      disc: [[52, 30, 16], [96, 58, 24], [156, 108, 38]],
    },
    // lemon
    {
      base: [244, 206, 40], tip: [255, 238, 110], edge: [255, 250, 176], deep: [214, 160, 24],
      disc: [[56, 38, 18], [100, 70, 26], [160, 124, 44]],
    },
    // red ring (bicolour)
    {
      base: [150, 40, 24], tip: [226, 150, 30], edge: [252, 214, 80], deep: [96, 22, 18],
      disc: [[34, 18, 14], [66, 34, 20], [130, 86, 34]],
    },
  ];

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

  function getPalette(stalk) {
    const i = Math.floor(hash(stalk.seed * 4.3 + 1.7) * FLOWER_PALETTES.length);
    return FLOWER_PALETTES[Math.min(i, FLOWER_PALETTES.length - 1)];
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
      currentMode === "single" ? 0.86 : currentMode === "bouquet" ? 1.04 : 1.07;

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

  // ---------------------------------------------------------------------
  // Yellow Bodice Vase with Ornamented "for mami" Label
  // ---------------------------------------------------------------------

  const VASE_YELLOW = [248, 198, 32];
  const VASE_DEEP_GOLD = [218, 152, 12];
  const VASE_GOLD_TRIM = [238, 190, 64];
  const VASE_CREAM = [250, 246, 225];
  const TAU = Math.PI * 2;

  // Bold 4x6 pixel font for crisp readability on the low-res pixel canvas
  const FONT_FOR_MAMI = {
    f: [
      [0, 1, 1, 1],
      [1, 1, 0, 0],
      [1, 1, 1, 0],
      [1, 1, 0, 0],
      [1, 1, 0, 0],
      [1, 1, 0, 0],
    ],
    o: [
      [0, 1, 1, 0],
      [1, 1, 1, 1],
      [1, 1, 0, 1],
      [1, 1, 0, 1],
      [1, 1, 1, 1],
      [0, 1, 1, 0],
    ],
    r: [
      [1, 1, 1, 0],
      [1, 1, 0, 1],
      [1, 1, 1, 0],
      [1, 1, 0, 1],
      [1, 1, 0, 1],
      [1, 1, 0, 1],
    ],
    m: [
      [1, 0, 0, 1],
      [1, 1, 1, 1],
      [1, 1, 1, 1],
      [1, 1, 0, 1],
      [1, 1, 0, 1],
      [1, 1, 0, 1],
    ],
    a: [
      [0, 1, 1, 0],
      [1, 1, 1, 1],
      [1, 1, 0, 1],
      [1, 1, 1, 1],
      [1, 1, 0, 1],
      [1, 1, 0, 1],
    ],
    i: [
      [0, 1, 1, 0],
      [0, 0, 0, 0],
      [0, 1, 1, 0],
      [0, 1, 1, 0],
      [0, 1, 1, 0],
      [0, 1, 1, 0],
    ],
  };

  function sampleWord(chars, lx, ly, centerY) {
    const charW = 0.34;
    const charH = 0.54;
    const gap = 0.12;
    const totalW = chars.length * charW + (chars.length - 1) * gap;

    const localY = centerY + charH * 0.5 - ly;
    if (localY < 0 || localY >= charH) return false;
    const row = Math.floor((localY / charH) * 6);

    const startX = -totalW * 0.5;
    const localX = lx - startX;
    if (localX < 0 || localX >= totalW) return false;

    const stride = charW + gap;
    const charIdx = Math.floor(localX / stride);
    const inCharX = localX - charIdx * stride;
    if (charIdx < 0 || charIdx >= chars.length || inCharX >= charW) return false;

    const col = Math.floor((inCharX / charW) * 4);
    const glyph = FONT_FOR_MAMI[chars[charIdx]];
    return !!(glyph && glyph[row] && glyph[row][col]);
  }

  function renderLabelPixel(hx, vy) {
    const lx = hx;
    const ly = vy - 5.05;

    const halfW = 3.1;
    const halfH = 1.68;

    const er = Math.hypot(lx / halfW, ly / halfH);
    if (er > 1.06) return null;

    // Outer scalloped gold frame
    if (er >= 0.93) {
      const ang = Math.atan2(ly, lx);
      return {
        col: Math.sin(ang * 20) > 0 ? VASE_GOLD_TRIM : [196, 128, 10],
        isText: false,
      };
    }
    // Inner gold pinstripe
    if (er >= 0.86) {
      return { col: [236, 188, 56], isText: false };
    }

    // Crisp dark text: "for" on top, "mami" below
    if (
      sampleWord(["f", "o", "r"], lx, ly, 0.42) ||
      sampleWord(["m", "a", "m", "i"], lx, ly, -0.42)
    ) {
      return { col: [36, 16, 4], isText: true };
    }

    // Top & bottom gold filigree dots
    if (Math.hypot(lx, Math.abs(ly) - 1.15) < 0.16) {
      return { col: VASE_DEEP_GOLD, isText: false };
    }

    return { col: VASE_CREAM, isText: false };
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
    const yFloor = -18.6;
    const H = 10.2;
    const yTop = yFloor + H;

    const bodiceRadius = (yl) => {
      const v = yl / H;
      if (v < 0.22) {
        return 3.65 + Math.pow(1 - v / 0.22, 2) * 0.7;
      } else if (v < 0.50) {
        const t = (v - 0.22) / 0.28;
        return lerp(3.65, 2.48, Math.sin((t * Math.PI) / 2));
      } else if (v < 0.82) {
        const t = (v - 0.50) / 0.32;
        return lerp(2.48, 3.75, Math.sin((t * Math.PI) / 2));
      } else {
        const t = (v - 0.82) / 0.18;
        return lerp(3.75, 3.95, t);
      }
    };

    function push(x, y, z, nx, ny, nz, r, g, b, ao, size) {
      const l = Math.hypot(nx, ny, nz) || 1;
      pts.push({
        x,
        y,
        z,
        nx: nx / l,
        ny: ny / l,
        nz: nz / l,
        r: clamp(Math.round(r), 0, 255),
        g: clamp(Math.round(g), 0, 255),
        b: clamp(Math.round(b), 0, 255),
        ao: ao === undefined ? 1.0 : ao,
        size: size === undefined ? 1 : size,
      });
    }

    const stepsY = 145;
    const stepsTheta = 220;

    for (let iy = 0; iy <= stepsY; iy++) {
      const v = iy / stepsY;
      const yl = v * H;
      const y = yFloor + yl;

      const baseRad = bodiceRadius(yl);
      const isFoot = yl < 1.1;
      const isRim = yl > H - 0.5;
      const aoY = lerp(0.82, 1.04, smoothstep(0.0, 0.8, yl));

      for (let it = 0; it < stepsTheta; it++) {
        const theta = (it / stepsTheta) * TAU;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        const speck = (hash(iy * 13.7 + it * 3.1) - 0.5) * 5;

        const flute = 0.08 * Math.pow(Math.sin(theta * 12 + yl * 0.4), 2);
        const radius = baseRad + flute;

        let col = [
          VASE_YELLOW[0] + speck,
          VASE_YELLOW[1] + speck,
          VASE_YELLOW[2] + speck,
        ];
        let ptSize = 1;

        if (isRim) {
          col = [
            VASE_GOLD_TRIM[0] + speck,
            VASE_GOLD_TRIM[1] + speck,
            VASE_GOLD_TRIM[2] + speck,
          ];
        } else if (isFoot) {
          col = [
            VASE_DEEP_GOLD[0] + speck,
            VASE_DEEP_GOLD[1] + speck,
            VASE_DEEP_GOLD[2] + speck,
          ];
        } else {
          const hx = (Math.PI / 2 - theta) * baseRad;
          const labelHit =
            sinT > 0.08 && Math.abs(hx) < 3.6 && yl > 3.1 && yl < 7.0
              ? renderLabelPixel(hx, yl)
              : null;

          if (labelHit) {
            col = labelHit.col;
            if (labelHit.isText) ptSize = 2;
          } else {
            const isWaistBand =
              Math.abs(yl - 3.1) < 0.15 || Math.abs(yl - 7.0) < 0.15;
            if (isWaistBand) {
              col = [
                VASE_GOLD_TRIM[0] + speck,
                VASE_GOLD_TRIM[1] + speck,
                VASE_GOLD_TRIM[2] + speck,
              ];
            }
          }
        }

        push(
          cosT * radius,
          y,
          sinT * radius,
          cosT,
          isRim ? 0.22 : -0.05,
          sinT,
          col[0],
          col[1],
          col[2],
          aoY,
          ptSize
        );
      }
    }

    const lipRings = 6;
    const Rtop = bodiceRadius(H);
    for (let ir = 0; ir <= lipRings; ir++) {
      const u = ir / lipRings;
      const radius = lerp(Rtop - 0.22, Rtop + 0.18, u);
      const count = Math.max(40, Math.round(radius * 60));
      for (let it = 0; it < count; it++) {
        const theta = (it / count) * TAU;
        push(
          Math.cos(theta) * radius,
          yTop,
          Math.sin(theta) * radius,
          0,
          1,
          0,
          VASE_GOLD_TRIM[0] + 12,
          VASE_GOLD_TRIM[1] + 18,
          VASE_GOLD_TRIM[2] + 20,
          1.0,
          1
        );
      }
    }

    const soilRings = 22;
    const innerMaxR = Rtop - 0.25;
    for (let ir = 1; ir <= soilRings; ir++) {
      const u = ir / soilRings;
      const radius = u * innerMaxR;
      const count = Math.max(10, Math.round(u * 96));

      for (let it = 0; it < count; it++) {
        const theta = (it / count) * TAU + ir * 0.31;
        const bump = (hash(ir * 37 + it * 17) - 0.5) * 0.25;
        push(
          Math.cos(theta) * radius,
          yTop - 0.3 - (1.0 - u) * 0.25 + bump * 0.5,
          Math.sin(theta) * radius,
          0,
          1,
          0,
          92 + bump * 40,
          68 + bump * 30,
          52 + bump * 24,
          lerp(0.56, 0.92, u),
          1
        );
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
        flowerCount: 2,
        leafCount: 6,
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
            (isCenter ? 24.0 : 18.0 + (1 - ringT * 0.3) * 5.5) + rand() * 2.0,
          scale: isCenter ? 1.12 : 0.96 + rand() * 0.18,
          archDrop: 0.8 + rand() * 0.8,
          flowerCount: i % 3 === 0 ? 2 : 1,
          leafCount: 4 + (i % 3),
          growStart: i * 0.038 + rand() * 0.05,
          growSpan: 0.7 + rand() * 0.16,
          seed: rand() * 30 + 1,
        });
      }
      stalks = list;
      initStalkState(list);
      return;
    }

    const count = 4 + Math.floor(rand() * 3);
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.55;
      const baseRad = i === 0 ? rand() * 0.3 : 0.7 + rand() * 1.5;
      const spread = i === 0 ? 0.8 + rand() * 0.5 : 3.0 + rand() * 4.0;

      list.push({
        baseX: Math.cos(angle) * baseRad,
        baseZ: Math.sin(angle) * baseRad,
        leanX: Math.cos(angle) * spread + (rand() - 0.5) * 1.0,
        leanZ: Math.sin(angle) * spread + (rand() - 0.5) * 1.0,
        height: 17.0 + rand() * 6.5,
        scale: 0.96 + rand() * 0.2,
        archDrop: 0.8 + rand() * 0.9,
        flowerCount: i % 2 === 0 ? 2 : 1,
        leafCount: 5 + (i % 2),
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

  // ---------------------------------------------------------------------
  // Yellow Bouquet Ribbon
  // ---------------------------------------------------------------------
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

        const r = isTrimEdge ? 254 : isStripe ? 255 : 242;
        const g = isTrimEdge ? 228 : isStripe ? 238 : 194;
        const b = isTrimEdge ? 136 : isStripe ? 160 : 36;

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
              isEdge ? 255 : Math.round(lerp(236, 252, sheen)),
              isEdge ? 228 : Math.round(lerp(185, 218, sheen)),
              isEdge ? 130 : Math.round(lerp(20, 72, sheen)),
              2,
              3,
              1,
              lerp(0.72, 1.06, a) * (0.9 + 0.1 * sheen)
            );
          }
        }
      }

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
            edgeTrim ? 255 : 238,
            edgeTrim ? 222 : 180,
            edgeTrim ? 120 : 32,
            2,
            3,
            1,
            tailAO
          );
        }
      }
    }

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
          254,
          212,
          54,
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

  function renderSunflowerBloom(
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
    seed,
    pal
  ) {
    if (appear <= 0.02) return;

    const f = smoothstep(0.2, 0.95, bloom);

    const aLen = Math.hypot(axX, axY, axZ) || 1;
    const Ax = axX / aLen;
    const Ay = axY / aLen;
    const Az = axZ / aLen;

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

    const Rd = 0.95 * size * appear;
    const L = 1.75 * size * appear * (1 + Math.sin(phase) * 0.025 * f);
    const rot = seed * 0.9;

    function P(x, y, z, nx, ny, nz, r, g, b, ao) {
      const l = Math.hypot(nx, ny, nz) || 1;
      plotPixelPoint(
        x,
        y,
        z,
        nx / l,
        ny / l,
        nz / l,
        Math.round(r),
        Math.round(g),
        Math.round(b),
        2,
        3,
        1,
        ao
      );
    }

    for (let ri = 0; ri <= 4; ri++) {
      const rr = ri / 4;
      const count = ri === 0 ? 1 : ri * 9;
      for (let a = 0; a < count; a++) {
        const th = (a / count) * TAU + rot;
        const ct = Math.cos(th);
        const st = Math.sin(th);
        const Rx = e1x * ct + e2x * st;
        const Ry = e1y * ct + e2y * st;
        const Rz = e1z * ct + e2z * st;
        const rad = Rd * 1.04 * rr;
        const back = 0.34 * size * appear * (1 - rr * rr * 0.6);
        P(
          cx + Rx * rad - Ax * back,
          cy + Ry * rad - Ay * back,
          cz + Rz * rad - Az * back,
          -Ax + Rx * rr * 0.6,
          -Ay + Ry * rr * 0.6,
          -Az + Rz * rr * 0.6,
          84,
          112,
          52,
          0.8
        );
      }
    }

    const NB = 13;
    for (let k = 0; k < NB; k++) {
      const phi = (k / NB) * TAU + rot * 0.5;
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      const Rx = e1x * cp + e2x * sp;
      const Ry = e1y * cp + e2y * sp;
      const Rz = e1z * cp + e2z * sp;
      const Sx = Ay * Rz - Az * Ry;
      const Sy = Az * Rx - Ax * Rz;
      const Sz = Ax * Ry - Ay * Rx;

      const len = (0.95 + 0.25 * hash(k * 3.3 + seed)) * size * appear;
      const wMax = 0.36 * size * appear;
      const NU = 7;
      const stp = len / NU;

      let ox = cx + Rx * Rd * 0.8 - Ax * 0.2 * size * appear;
      let oy = cy + Ry * Rd * 0.8 - Ay * 0.2 * size * appear;
      let oz = cz + Rz * Rd * 0.8 - Az * 0.2 * size * appear;

      for (let iu = 0; iu <= NU; iu++) {
        const u = iu / NU;
        const el = lerp(1.28, -0.45, f) - u * 0.35;
        const ce = Math.cos(el);
        const se = Math.sin(el);
        if (iu > 0) {
          ox += (Rx * ce + Ax * se) * stp;
          oy += (Ry * ce + Ay * se) * stp;
          oz += (Rz * ce + Az * se) * stp;
        }
        const nx = Rx * se - Ax * ce;
        const ny = Ry * se - Ay * ce;
        const nz = Rz * se - Az * ce;

        const hw = wMax * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(u, 0.6))), 0.9);
        const cr = lerp(62, 118, u);
        const cg = lerp(112, 152, u);
        const cb = lerp(50, 62, u);

        for (let w = -2; w <= 2; w++) {
          const wn = w / 2;
          const edge = Math.abs(wn);
          P(
            ox + Sx * wn * hw,
            oy + Sy * wn * hw,
            oz + Sz * wn * hw,
            nx,
            ny,
            nz,
            cr + edge * 12,
            cg + edge * 10,
            cb,
            lerp(0.66, 1.0, u)
          );
        }
      }
    }

    const NP = 20;
    for (let lay = 0; lay < 2; lay++) {
      for (let ip = 0; ip < NP; ip++) {
        const jit = hash(ip * 3.17 + lay * 7.7 + seed);
        const phi = ((ip + lay * 0.5) / NP) * TAU + rot + (jit - 0.5) * 0.12;
        const cp = Math.cos(phi);
        const sp = Math.sin(phi);
        const Rx = e1x * cp + e2x * sp;
        const Ry = e1y * cp + e2y * sp;
        const Rz = e1z * cp + e2z * sp;
        const Sx = Ay * Rz - Az * Ry;
        const Sy = Az * Rx - Ax * Rz;
        const Sz = Ax * Ry - Ay * Rx;

        const lenVar = 0.86 + 0.28 * hash(ip * 5.3 + lay * 2.1 + seed * 1.3);
        const Lp = L * lerp(0.62, 1.0, f) * (lay ? 0.9 : 1) * lenVar;
        const r0 = Rd * lerp(0.3, 0.92, f) * (lay ? 0.95 : 1);
        const aOff = (lay ? -0.07 : 0.0) * size * appear;
        const Wp = 0.47 * size * appear * (lay ? 0.94 : 1);
        const twist = (hash(ip * 1.9 + lay * 4.7 + seed) - 0.5) * 0.35 * f;
        const NU = 10;
        const stp = Lp / NU;

        let ox = cx + Rx * r0 + Ax * aOff;
        let oy = cy + Ry * r0 + Ay * aOff;
        let oz = cz + Rz * r0 + Az * aOff;

        for (let iu = 0; iu <= NU; iu++) {
          const u = iu / NU;
          const elOpen =
            lerp(0.2, -0.3, Math.pow(u, 1.3)) +
            twist +
            0.04 * Math.sin(phase + ip * 0.9);
          const elClosed = lerp(1.15, 1.7, u);
          const el = lerp(elClosed, elOpen, f);
          const ce = Math.cos(el);
          const se = Math.sin(el);
          if (iu > 0) {
            ox += (Rx * ce + Ax * se) * stp;
            oy += (Ry * ce + Ay * se) * stp;
            oz += (Rz * ce + Az * se) * stp;
          }

          const Pfx = -Rx * se + Ax * ce;
          const Pfy = -Ry * se + Ay * ce;
          const Pfz = -Rz * se + Az * ce;
          const sgn = lerp(-1, 1, smoothstep(0.35, 0.7, f));

          const prof = Math.pow(
            Math.max(0, Math.sin(Math.PI * Math.pow(u, 0.62))),
            0.85
          );
          const hw = Wp * prof;

          const tB = smoothstep(0.0, 0.4, u);
          const tT = smoothstep(0.4, 1.0, u);
          let rr0 = lerp(lerp(pal.deep[0], pal.base[0], tB), pal.tip[0], tT);
          let gg0 = lerp(lerp(pal.deep[1], pal.base[1], tB), pal.tip[1], tT);
          let bb0 = lerp(lerp(pal.deep[2], pal.base[2], tB), pal.tip[2], tT);
          const budMix = (1 - f) * lerp(0.9, 0.05, smoothstep(0.35, 0.95, u));
          const ao = lerp(0.55, 1.08, Math.pow(u, 0.7)) * (lay ? 0.86 : 1);

          for (let iw = -3; iw <= 3; iw++) {
            const wn = iw / 3;
            const edge = Math.abs(wn);
            const cup = wn * wn * hw * 0.3;

            let r = rr0;
            let g = gg0;
            let b = bb0;
            const em = smoothstep(0.7, 1.0, edge) * 0.35;
            r = lerp(r, pal.edge[0], em);
            g = lerp(g, pal.edge[1], em);
            b = lerp(b, pal.edge[2], em);
            if (edge < 0.18) {
              r *= 0.92;
              g *= 0.92;
              b *= 0.92;
            }
            r = lerp(r, 112, budMix);
            g = lerp(g, 150, budMix);
            b = lerp(b, 56, budMix);

            P(
              ox + Sx * wn * hw + Pfx * cup,
              oy + Sy * wn * hw + Pfy * cup,
              oz + Sz * wn * hw + Pfz * cup,
              Pfx * sgn,
              Pfy * sgn,
              Pfz * sgn,
              r,
              g,
              b,
              ao
            );
          }
        }
      }
    }

    const M = 200;
    const dome = 0.38 * size * appear;
    for (let i = 0; i < M; i++) {
      const rr = Math.sqrt((i + 0.5) / M);
      const th = i * 2.39996323 + rot;
      const ct = Math.cos(th);
      const st = Math.sin(th);
      const Rx = e1x * ct + e2x * st;
      const Ry = e1y * ct + e2y * st;
      const Rz = e1z * ct + e2z * st;
      const rad = Rd * rr * 0.98;
      const h = dome * (1 - rr * rr);

      const d0 = pal.disc[0];
      const d1 = pal.disc[1];
      const d2 = pal.disc[2];
      let c;
      if (rr < 0.5) {
        const t = rr / 0.5;
        c = [lerp(d0[0], d1[0], t), lerp(d0[1], d1[1], t), lerp(d0[2], d1[2], t)];
      } else {
        const t = (rr - 0.5) / 0.5;
        c = [lerp(d1[0], d2[0], t), lerp(d1[1], d2[1], t), lerp(d1[2], d2[2], t)];
      }
      const dark = i & 1 ? 0.84 : 1.0;
      c = [c[0] * dark, c[1] * dark, c[2] * dark];
      if (rr > 0.82 && hash(i * 7.3 + seed) > 0.5) {
        c = [222, 178, 54];
      }

      P(
        cx + Rx * rad + Ax * h,
        cy + Ry * rad + Ay * h,
        cz + Rz * rad + Az * h,
        Ax + Rx * rr * 0.7,
        Ay + Ry * rr * 0.7,
        Az + Rz * rr * 0.7,
        c[0],
        c[1],
        c[2],
        lerp(0.8, 1.06, rr)
      );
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

    const pedLen = (0.3 + (1.0 - cfg.norm) * 1.0) * stalk.scale * appear;
    const rise = pedLen * 0.5;

    for (let pStep = 1; pStep <= 7; pStep++) {
      const pv = pStep / 7;
      plotPixelPoint(
        stemPt.x + dx * pedLen * pv,
        stemPt.y + rise * pv,
        stemPt.z + dz * pedLen * pv,
        dx,
        0.3,
        dz,
        78,
        126,
        62,
        2,
        2,
        1,
        0.95
      );
    }

    const openMix = smoothstep(0.1, 0.6, bloom);

    let sizeScale =
      (0.62 + 0.38 * cfg.norm) *
      stalk.scale *
      (currentMode === "single" ? 1.1 : 1.0);
    if (isBud && key === hoverKey) sizeScale *= 1.12;

    const axisX = lerp(dx * 0.3, dx * 0.55, openMix);
    const axisY = lerp(1.0, 0.28, openMix);
    const axisZ = lerp(dz * 0.3, dz * 0.4 + 0.85, openMix);
    const aLen = Math.hypot(axisX, axisY, axisZ) || 1;

    const neck = 0.55 * sizeScale * appear;
    const baseX = stemPt.x + dx * pedLen + (axisX / aLen) * neck;
    const baseY = stemPt.y + rise + (axisY / aLen) * neck;
    const baseZ = stemPt.z + dz * pedLen + (axisZ / aLen) * neck;

    const pal = getPalette(stalk);

    renderSunflowerBloom(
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
      stalk.seed + cfg.salt * 3.1,
      pal
    );

    if (isBud && appear > 0.5) {
      const wx = baseX + (axisX / aLen) * sizeScale * 1.1;
      const wy = baseY + (axisY / aLen) * sizeScale * 1.1;
      const wz = baseZ + (axisZ / aLen) * sizeScale * 1.1;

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
          pr: sizeScale * 1.6 * fs,
          wx,
          wy,
          wz,
        });
      }

      const pulse =
        Math.sin(uiTimeSec * 2.2 + stalk.seed * 1.7 + cfg.salt * 2.3) * 0.5 +
        0.5;
      if (pulse > 0.6) {
        const al = (pulse - 0.6) / 0.4;
        plotSparklePixel(
          wx + 0.25,
          wy + sizeScale * 1.3,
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
        currentMode === "single" ? 0.54 : currentMode === "pot" ? 0.47 : 0.53,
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
          p.size || 1,
          p.ao
        );
      }
    }

    const stemStepsBase = 104;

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

        const radius = (0.36 - t * 0.1) * stalk.scale;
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
            78, 126, 62,
            2,
            2,
            1,
            stemAO
          );
        }
      }

      for (let lp = 0; lp < stalk.leafCount; lp++) {
        const leafNorm = lp / Math.max(1, stalk.leafCount - 1);
        const attachT = 0.1 + leafNorm * 0.5;
        if (tipT < attachT) break;

        const leafGrow = smoothstep(attachT, attachT + 0.2, tipT);
        if (leafGrow <= 0.01) continue;

        const node = getStemPoint(stalk, attachT, elapsedSec);

        const leafAngle =
          stalk.seed * 2.1 +
          lp * 2.4 +
          Math.sin(elapsedSec * 1.6 + stalk.seed + lp) * 0.08 * leafGrow;

        const dirX = Math.cos(leafAngle);
        const dirZ = Math.sin(leafAngle);
        const leafLen =
          (5.6 - leafNorm * 2.0) *
          stalk.scale *
          leafGrow *
          (currentMode === "single"
            ? 1.12
            : currentMode === "bouquet"
            ? 0.92
            : 1.0);

        const leafSteps = 42;
        for (let ls = 1; ls <= leafSteps; ls++) {
          const u = ls / leafSteps;
          const reach = u * leafLen * 0.72;
          const isPetiole = u < 0.18;
          const v = clamp((u - 0.18) / 0.82, 0, 1);
          const bladeProfile = isPetiole
            ? 0.06
            : Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(v, 0.55))), 0.85);
          const serrate = 1 + 0.07 * Math.sin(u * 40 + stalk.seed + lp);
          const halfWidth =
            bladeProfile * 1.35 * stalk.scale * leafGrow * serrate;
          const lift = (u * 0.9 - u * u * 1.55) * leafLen;
          const tipAO = lerp(0.7, 1.1, u);

          for (let w = -8; w <= 8; w++) {
            const wNorm = w / 8;
            if (isPetiole && w !== 0) continue;
            const perpX = -dirZ * wNorm * halfWidth;
            const perpZ = dirX * wNorm * halfWidth;
            const channel = wNorm * wNorm * 0.35 * halfWidth;
            const edgeT = wNorm * wNorm;

            let lr;
            let lg;
            let lb;
            if (isPetiole) {
              lr = 78;
              lg = 126;
              lb = 62;
            } else if (w === 0) {
              lr = 128;
              lg = 176;
              lb = 92;
            } else {
              lr = lerp(54, 78, edgeT);
              lg = lerp(112, 140, edgeT);
              lb = lerp(48, 58, edgeT);
              const vx = u * 9 - Math.abs(wNorm) * 2.2;
              if (Math.abs(vx - Math.floor(vx) - 0.5) < 0.06) {
                lr = 96;
                lg = 150;
                lb = 70;
              }
            }

            plotPixelPoint(
              node.x + dirX * reach + perpX,
              node.y + lift + channel,
              node.z + dirZ * reach + perpZ,
              dirX * 0.3 + dirZ * wNorm * 0.4,
              0.86,
              dirZ * 0.3 - dirX * wNorm * 0.4,
              Math.round(lr),
              Math.round(lg),
              Math.round(lb),
              2,
              2,
              1,
              tipAO * (w === 0 ? 0.92 : 1.02)
            );
          }
        }
      }

      const flowerCount = stalk.flowerCount;
      for (let ib = 0; ib < flowerCount; ib++) {
        const norm = flowerCount === 1 ? 1 : ib / (flowerCount - 1);
        const bellT = flowerCount === 1 ? 0.97 : 0.7 + norm * 0.27;
        if (tipT < bellT - 0.06) break;

        const appear = smoothstep(bellT - 0.06, bellT + 0.03, tipT);
        if (appear <= 0.01) continue;

        let bloom = smoothstep(bellT - 0.02, 1.0, tipT) * 0.3;

        const isMain = norm > 0.9;
        const opens = isMain
          ? currentMode === "single" || hash(stalk.seed * 3.1 + 0.7) < 0.62
          : hash(stalk.seed * 3.7 + ib * 1.3 + 0.5) > 0.55;
        if (opens) {
          const delay = isMain
            ? 1.0 + hash(stalk.seed * 5.1 + 2.7) * 5.0
            : 5.0 + hash(stalk.seed * 5.1 + ib * 2.7) * 18.0;
          const duration = 7.0 + hash(stalk.seed * 2.3 + ib * 4.1) * 8.0;
          const lateT = elapsedSec - GROW_DURATION * 0.85 - delay;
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
          norm: 0.35,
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

    const pal = getPalette(stalk);
    const cols = [pal.tip, pal.base, [255, 244, 236]];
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