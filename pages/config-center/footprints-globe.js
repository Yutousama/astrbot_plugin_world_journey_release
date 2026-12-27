import {
  LEG_TIMELINES, clamp, greatCircleLine, pointAlongPath, shownLegProgress, splitAntimeridian, unwrapLongitudes,
} from "./footprints-core.js";

// 滚轮最大放大到省级视图：球面足够看清省 / 州边界，但不再继续到市级街道细节。
export const GLOBE_MIN_SCALE = 0.72;
export const GLOBE_MAX_SCALE = 3;

export const GLOBE_PALETTE = Object.freeze({
  light: {
    ocean: ["#dceef4", "#a8d2df", "#79b7cd"], land: "#e9ede3", landLine: "#a8b8aa",
    adminLine: "rgba(96,128,130,.38)",
    graticule: "rgba(71,112,123,.18)", visited: "rgba(134,205,234,.50)", visitedLine: "#2f7fae",
    adminVisited: "rgba(150,212,244,.60)", adminVisitedLine: "#1d6f9c",
    selected: "#1c748a", route: "#d9512e", dash: "rgba(197,92,55,.72)",
    future: "rgba(75,92,99,.25)", city: "#fff7ee",
  },
  dark: {
    ocean: ["#183444", "#102b3b", "#071a28"], land: "#263b42", landLine: "#58747b",
    adminLine: "rgba(125,160,162,.28)",
    graticule: "rgba(145,188,197,.14)", visited: "rgba(124,207,160,.42)", visitedLine: "#a8e6ba",
    adminVisited: "rgba(150,230,178,.52)", adminVisitedLine: "#c7f2d5",
    selected: "#75d7ee", route: "#ffa078", dash: "rgba(255,195,144,.72)",
    future: "rgba(194,211,215,.26)", city: "#fff3e5",
  },
});

function shortestDelta(from, to) {
  let delta = (to - from + 540) % 360 - 180;
  if (!Number.isFinite(delta)) delta = 0;
  return delta;
}

/**
 * 本地 Canvas 2D 地球。只用正交投影画球面，所以没有 WebGL 也能工作。
 */
export class LocalGlobe {
  constructor(canvas, geoLib, worldTopology, options = {}, dashLine = null) {
    this.canvas = canvas;
    this.geoLib = geoLib;
    this.options = options;
    this.countries = geoLib.topoFeature(worldTopology, worldTopology.objects.countries);
    this.countryEntries = this.countries.features.map((feature) => ({
      feature, code: String(feature.properties?.iso_a2 || "").toUpperCase(),
    }));
    this.countryByCode = new Map(this.countryEntries.map((entry) => [entry.code, entry.feature]));
    this.graticule = geoLib.geoGraticule10();
    this.dashLine = dashLine;
    this.context = canvas.getContext("2d");
    this.gl = null;
    this.glCanvas = null;
    this.glProgram = null;
    this.glBuffer = null;
    this.glTexture = null;
    this.glHighlightTexture = null;
    this.glLocations = null;
    this.textureCanvas = null;
    this.textureContext = null;
    this.textureState = "";
    this.admin1 = null;
    this.admin1ByCode = new Map();
    this.admin1ByCountry = new Map();
    this.admin1Generation = 0;
    this.highlightCanvas = null;
    this.highlightContext = null;
    this.highlightReady = false;
    this.highlightTheme = "";
    this.highlightGeneration = -1;
    this.highlightCountries = new Set();
    this.highlightAdmin1 = new Set();
    this.isDark = false;
    this.active = false;
    this.autoRotate = !(options.reducedMotion === true);
    this.rotation = [-15, -24, 0];
    this.scaleFactor = 1;
    this.frame = null;
    this.data = null;
    this.raf = 0;
    this.paintRaf = 0;
    this.paintTimer = 0;
    this.paintPending = false;
    this.paintInterval = 1000 / 20;
    this.lastPaintAt = 0;
    this.lastAutoPaintAt = 0;
    this.lastTime = 0;
    this.drag = null;
    this.pointer = { x: 0, y: 0 };
    this.dragMoved = false;
    this.width = 0; this.height = 0;
    this.destroyed = false;
    this.routeGeometry = [];
    // 地球只是预览，不需要街道级曲线精度；较松的自适应采样显著降低 Canvas 投影成本。
    this.projection = geoLib.geoOrthographic().clipAngle(90).precision(1.25);
    this.path = geoLib.geoPath(this.projection, this.context);
    this.initWebGL();
    if (this.gl) this.paintInterval = 0;
    this.onFrameRequest = this.onFrameRequest.bind(this);
    this.onResize = () => { this.resize(); };
    this.bindEvents();
    if (typeof ResizeObserver === "function") {
      this.resizeObserver = new ResizeObserver(this.onResize);
      this.resizeObserver.observe(canvas);
    } else {
      window.addEventListener("resize", this.onResize);
    }
    this.resize();
  }

  setTheme(isDark) {
    this.isDark = Boolean(isDark);
    this.requestRender();
  }

  invalidateHighlight() {
    this.highlightReady = false;
    this.highlightTheme = "";
    this.highlightGeneration = -1;
    this.highlightCountries.clear();
    this.highlightAdmin1.clear();
  }

  /**
   * 本地地球的省州边界随包提供，按 iso_3166_2 取用。源数据里同一编码可能对应
   * 多个面片（都柏林各分区、豪勋爵岛、波黑各州等），所以一个编码保留一组要素。
   */
  setAdmin1(collection) {
    const features = Array.isArray(collection?.features) ? collection.features : [];
    if (!features.length || collection === this.admin1) return;
    this.admin1 = collection;
    this.admin1ByCode = new Map();
    this.admin1ByCountry = new Map();
    for (const feature of features) {
      const properties = feature.properties || {};
      const code = String(properties.iso_3166_2 || "").toUpperCase();
      const country = String(properties.iso_a2 || "").toUpperCase();
      if (!code) continue;
      if (!this.admin1ByCode.has(code)) this.admin1ByCode.set(code, []);
      this.admin1ByCode.get(code).push(feature);
      if (country) {
        if (!this.admin1ByCountry.has(country)) this.admin1ByCountry.set(country, []);
        this.admin1ByCountry.get(country).push(feature);
      }
    }
    this.admin1Generation += 1;
    // 底纹里的静态省界与高亮层都依赖新数据：只在数据到达时重画，不进入逐帧路径。
    this.textureState = "";
    this.invalidateHighlight();
    this.requestRender();
  }

  staticAdmin1Features() {
    if (!this.admin1ByCountry.size) return [];
    const countries = new Set((this.data?.visited_countries || []).map((code) => String(code).toUpperCase()));
    if (!countries.size) {
      for (const stop of (this.data?.visits || this.data?.cities || [])) {
        if (stop?.country) countries.add(String(stop.country).toUpperCase());
      }
    }
    const features = [];
    for (const country of countries) features.push(...(this.admin1ByCountry.get(country) || []));
    return features;
  }

  setData(data, frame = null) {
    this.data = data;
    this.frame = frame;
    this.routeGeometry = [];
    const stops = Array.isArray(data?.visits) ? data.visits : (Array.isArray(data?.cities) ? data.cities : []);
    for (let i = 0; i < stops.length - 1; i += 1) {
      const from = stops[i], to = stops[i + 1];
      const points = greatCircleLine(from, to, 64);
      this.routeGeometry.push({ points, segments: splitAntimeridian(points), follow: unwrapLongitudes(points) });
    }
    // 静态省界按“已到访国家”烘焙在底纹里；足迹数据变化后底纹和高亮层需要重画。
    this.textureState = "";
    this.invalidateHighlight();
    this.requestRender();
  }

  cameraForFrame(frame) {
    const leg = frame.leg;
    const timeline = frame.timeline || LEG_TIMELINES[frame.level] || LEG_TIMELINES.cross_country;
    const progress = clamp(Number(frame.progress) || 0, 0, 1);
    if (progress <= timeline.drawStart) {
      return { point: [leg.from.lon, leg.from.lat], follow: false };
    }
    if (progress <= timeline.drawEnd) {
      const geometry = this.routeGeometry[frame.cursor];
      if (geometry?.follow?.length) {
        const tip = pointAlongPath(geometry.follow, shownLegProgress(frame.level, progress));
        if (tip) return { point: tip, follow: true };
      }
    }
    return { point: [leg.to.lon, leg.to.lat], follow: false };
  }

  zoomBy(factor) {
    const numeric = Number(factor);
    if (!Number.isFinite(numeric) || numeric <= 0) return;
    this.scaleFactor = clamp(this.scaleFactor * numeric, GLOBE_MIN_SCALE, GLOBE_MAX_SCALE);
    this.requestRender();
  }

  setFrame(frame) {
    this.frame = frame;
    if ((frame.status === "playing" || frame.status === "paused") && frame.leg) {
      const now = performance.now();
      const dt = this.lastFrameAt ? clamp((now - this.lastFrameAt) / 1000, 0, 0.15) : 0;
      this.lastFrameAt = now;
      const amount = 1 - Math.exp(-4.2 * dt);
      // 点击播放后统一放大到最大（省级规格），不再继续到市级细节。
      if (this.scaleFactor < GLOBE_MAX_SCALE) {
        this.scaleFactor = Math.min(GLOBE_MAX_SCALE, this.scaleFactor + (GLOBE_MAX_SCALE - this.scaleFactor) * amount);
      }
      const camera = this.cameraForFrame(frame);
      if (camera.follow) {
        // 画线阶段把线头放在球心，和瓦片地图的跟随镜头一致。
        const lon = ((camera.point[0] + 540) % 360) - 180;
        this.rotation[0] = -lon;
        this.rotation[1] = clamp(-camera.point[1], -82, 82);
      } else {
        const goal = [-camera.point[0], -camera.point[1], 0];
        this.rotation[0] += shortestDelta(this.rotation[0], goal[0]) * amount;
        this.rotation[1] += (goal[1] - this.rotation[1]) * amount;
      }
    } else {
      this.lastFrameAt = 0;
    }
    this.requestRender();
  }

  setActive(active) {
    this.active = Boolean(active);
    if (this.active) {
      this.lastTime = 0;
      this.lastAutoPaintAt = 0;
      this.kick();
      this.requestRender();
    } else {
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = 0;
      if (this.paintRaf) cancelAnimationFrame(this.paintRaf);
      this.paintRaf = 0;
      if (this.paintTimer) clearTimeout(this.paintTimer);
      this.paintTimer = 0;
      this.paintPending = false;
    }
  }

  setAutoRotate(value) {
    const next = Boolean(value);
    if (next === this.autoRotate) return;
    this.autoRotate = next;
    this.options.onRotateState?.(this.autoRotate);
    if (!next) {
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
    this.kick();
  }

  resize() {
    if (this.destroyed) return;
    const rect = this.canvas.getBoundingClientRect();
    const cssWidth = Math.max(280, rect.width || this.canvas.parentElement?.clientWidth || 700);
    const cssHeight = Math.max(300, rect.height || this.canvas.parentElement?.clientHeight || 520);
    const rawDpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const maxPixels = 900_000;
    const dpr = Math.max(1, Math.min(rawDpr, Math.sqrt(maxPixels / Math.max(1, cssWidth * cssHeight))));
    this.width = cssWidth; this.height = cssHeight; this.dpr = dpr;
    this.canvas.width = Math.round(cssWidth * dpr);
    this.canvas.height = Math.round(cssHeight * dpr);
    if (this.glCanvas) {
      this.glCanvas.width = this.canvas.width;
      this.glCanvas.height = this.canvas.height;
    }
    this.requestRender();
  }

  kick() {
    if (!this.active || this.raf || this.destroyed) return;
    if (!this.autoRotate) return;
    this.raf = requestAnimationFrame(this.onFrameRequest);
  }

  onFrameRequest(now) {
    this.raf = 0;
    if (!this.active || this.destroyed) return;
    if (!this.autoRotate) return;
    if (!this.lastAutoPaintAt || now - this.lastAutoPaintAt >= this.paintInterval) {
      const dt = this.lastTime ? clamp((now - this.lastTime) / 1000, 0, 0.12) : 0;
      this.lastTime = now;
      this.lastAutoPaintAt = now;
      // 正值经度移动应让地球向东转：屏幕上的地理点向左移动，符合通常地球仪手感。
      this.rotation[0] -= 3.2 * dt;
      this.render();
    }
    this.kick();
  }

  /**
   * 拖拽、滚轮和播放引擎的回调都可能比屏幕刷新更密；统一合并到下一帧绘制一次。
   * WebGL 快路径不设固定帧率上限（跟随显示刷新，目标 60fps）；Canvas 2D 回退路径仍按
   * paintInterval 限流，避免每帧重算整份世界边界占满主线程。
   */
  requestRender() {
    if (this.destroyed) return;
    this.paintPending = true;
    if (this.paintRaf || this.paintTimer) return;
    const wait = Math.max(0, this.paintInterval - (performance.now() - this.lastPaintAt));
    if (wait > 0) {
      this.paintTimer = setTimeout(() => {
        this.paintTimer = 0;
        this.flushRequestedPaint();
      }, wait);
      return;
    }
    this.flushRequestedPaint();
  }

  flushRequestedPaint() {
    if (this.destroyed || !this.paintPending || this.paintRaf) return;
    this.paintRaf = requestAnimationFrame(() => {
      this.paintRaf = 0;
      if (this.destroyed || !this.paintPending) return;
      this.paintPending = false;
      this.render();
    });
  }

  render() {
    if (this.destroyed || !this.context || !this.width) return;
    this.lastPaintAt = performance.now();
    const context = this.context;
    const palette = GLOBE_PALETTE[this.isDark ? "dark" : "light"];
    const radius = Math.min(this.width, this.height) * 0.405 * this.scaleFactor;
    const cx = this.width / 2, cy = this.height / 2;
    const visitList = this.data?.visits || this.data?.cities || [];
    const cityList = this.data?.cities || visitList;
    const frame = this.frame;
    const revealed = this.revealedCodes(frame, visitList);
    if (this.gl && this.renderWebGLGlobe(radius, cx, cy, palette, revealed)) {
      this.renderWebGLOverlay(context, palette, radius, cx, cy, cityList, visitList, revealed);
      return;
    }
    context.setLineDash?.([]);
    context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    context.clearRect(0, 0, this.width, this.height);
    context.save();
    const glow = context.createRadialGradient(cx, cy, radius * 0.9, cx, cy, radius * 1.3);
    glow.addColorStop(0, this.isDark ? "rgba(61,142,164,.38)" : "rgba(116,181,201,.28)");
    glow.addColorStop(1, "rgba(80,150,180,0)");
    context.fillStyle = glow;
    context.beginPath(); context.arc(cx, cy, radius * 1.3, 0, Math.PI * 2); context.fill();
    this.projection.scale(radius).translate([cx, cy]).rotate(this.rotation);
    const ocean = context.createRadialGradient(cx - radius * 0.38, cy - radius * 0.38, radius * 0.08, cx, cy, radius);
    ocean.addColorStop(0, palette.ocean[0]);
    ocean.addColorStop(0.65, palette.ocean[1]);
    ocean.addColorStop(1, palette.ocean[2]);
    context.fillStyle = ocean;
    context.beginPath(); context.arc(cx, cy, radius, 0, Math.PI * 2); context.fill();
    context.save();
    context.beginPath(); context.arc(cx, cy, radius, 0, Math.PI * 2); context.clip();
    context.lineWidth = 0.7;
    context.strokeStyle = palette.graticule;
    context.beginPath(); this.path(this.graticule); context.stroke();
    // 陆地和国界共用同一条当前路径：填完立刻描边，不再把 236 个国家投影第二遍。
    context.beginPath();
    this.path(this.countries);
    context.fillStyle = palette.land;
    context.fill();
    context.strokeStyle = palette.landLine;
    context.lineWidth = 0.8;
    context.stroke();
    if (this.dashLine) {
      context.strokeStyle = palette.dash;
      context.lineWidth = 1.25;
      context.setLineDash?.([5, 4]);
      context.beginPath(); this.path(this.dashLine); context.stroke();
      context.setLineDash?.([]);
    }
    // Canvas 2D 回退只为已到访国家画省界，避免把全部 1761 个一级行政区拖进低频路径。
    const admin1Features = this.staticAdmin1Features();
    if (admin1Features.length) {
      context.strokeStyle = palette.adminLine;
      context.lineWidth = 0.7;
      context.lineJoin = "round";
      context.beginPath();
      this.path({ type: "FeatureCollection", features: admin1Features });
      context.stroke();
    }
    // 只遍历真正点亮的国家，而不是每帧扫完整份世界边界。
    for (const code of revealed.countries) {
      const feature = this.countryByCode.get(String(code).toUpperCase());
      if (!feature) continue;
      context.beginPath(); this.path(feature);
      context.fillStyle = palette.visited;
      context.fill();
      context.strokeStyle = palette.visitedLine;
      context.lineWidth = 1.2;
      context.stroke();
    }
    // 已到访省 / 州只画当前点亮集合；静态省界是否画全由省州数据到达情况决定。
    if (revealed.admin1.size && this.admin1ByCode.size) {
      const features = [];
      for (const code of revealed.admin1) features.push(...(this.admin1ByCode.get(String(code).toUpperCase()) || []));
      if (features.length) {
        context.beginPath();
        this.path({ type: "FeatureCollection", features });
        context.fillStyle = palette.adminVisited;
        context.fill();
        context.strokeStyle = palette.adminVisitedLine;
        context.lineWidth = 1.1;
        context.lineJoin = "round";
        context.stroke();
        // 省州高亮之后把点亮国家的国界描回去，保持“国界粗、省界细”的层级。
        for (const code of revealed.countries) {
          const feature = this.countryByCode.get(String(code).toUpperCase());
          if (!feature) continue;
          context.beginPath(); this.path(feature);
          context.strokeStyle = palette.visitedLine;
          context.lineWidth = 1.2;
          context.stroke();
        }
      }
    }
    const selectedFeature = revealed.selected ? this.countryByCode.get(revealed.selected) : null;
    if (selectedFeature) {
      context.strokeStyle = palette.selected;
      context.lineWidth = 2.2;
      context.beginPath(); this.path(selectedFeature); context.stroke();
    }
    if (revealed.selectedAdmin) {
      for (const feature of this.admin1ByCode.get(revealed.selectedAdmin) || []) {
        context.beginPath(); this.path(feature);
        context.strokeStyle = palette.selected;
        context.lineWidth = 2.2;
        context.stroke();
      }
    }

    this.drawRoute(context, palette, frame, visitList);
    this.drawCities(context, palette, frame, cityList, visitList);
    context.restore();
    context.strokeStyle = this.isDark ? "rgba(163,224,239,.5)" : "rgba(52,119,142,.42)";
    context.lineWidth = 1.1;
    context.beginPath(); context.arc(cx, cy, radius, 0, Math.PI * 2); context.stroke();
    context.restore();
  }

  initWebGL() {
    if (typeof document === "undefined" || typeof this.geoLib.geoEquirectangular !== "function") return;
    try {
      const glCanvas = document.createElement("canvas");
      const attributes = {
        alpha: true, antialias: false, premultipliedAlpha: false,
        preserveDrawingBuffer: false, powerPreference: "high-performance",
      };
      const gl = glCanvas.getContext("webgl", attributes) || glCanvas.getContext("experimental-webgl", attributes);
      if (!gl) return;
      const vertexSource = "attribute vec2 aPosition; void main() { gl_Position = vec4(aPosition, 0.0, 1.0); }";
      const fragmentSource = [
        "#ifdef GL_FRAGMENT_PRECISION_HIGH",
        "precision highp float;",
        "#else",
        "precision mediump float;",
        "#endif",
        "uniform sampler2D uTexture;",
        "uniform sampler2D uHighlight;",
        "uniform vec2 uCenter;",
        "uniform float uRadius;",
        "uniform float uRotLon;",
        "uniform float uRotLat;",
        "void main() {",
        "  vec2 p = (gl_FragCoord.xy - uCenter) / uRadius;",
        "  float d = dot(p, p);",
        "  if (d > 1.0) discard;",
        "  float z = sqrt(max(0.0, 1.0 - d));",
        "  float lat = asin(clamp(p.y, -1.0, 1.0));",
        "  float lon = atan(p.x, z);",
        "  float cp = cos(lat);",
        "  float x = cos(lon) * cp;",
        "  float y = sin(lon) * cp;",
        "  float zz = sin(lat);",
        "  float cosLat = cos(uRotLat), sinLat = sin(uRotLat);",
        "  float lam1 = atan(y, x * cosLat + zz * sinLat);",
        "  float phi1 = asin(clamp(zz * cosLat - x * sinLat, -1.0, 1.0));",
        "  float lam = lam1 - uRotLon;",
        "  vec2 uv = vec2(lam / 6.283185307179586 + 0.5, phi1 / 3.141592653589793 + 0.5);",
        "  vec4 baseColor = texture2D(uTexture, uv);",
        "  vec4 highlight = texture2D(uHighlight, uv);",
        "  gl_FragColor = vec4(mix(baseColor.rgb, highlight.rgb, highlight.a), 1.0);",
        "}",
      ].join("\n");
      const compile = (type, source) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
          gl.deleteShader(shader);
          return null;
        }
        return shader;
      };
      const vertex = compile(gl.VERTEX_SHADER, vertexSource);
      const fragment = compile(gl.FRAGMENT_SHADER, fragmentSource);
      if (!vertex || !fragment) return;
      const program = gl.createProgram();
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.linkProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        return;
      }
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
        -1, -1, 1, -1, -1, 1,
        -1, 1, 1, -1, 1, 1,
      ]), gl.STATIC_DRAW);
      const texture = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      // 点亮国家与已到访省州单独画在一张透明高亮底纹上，只在揭示集合变化或主题
      // 变化时重画 / 上传；旋转、拖拽和播放的每一帧仍只由 GPU 混合两张静态纹理。
      const highlightTexture = gl.createTexture();
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, highlightTexture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.activeTexture(gl.TEXTURE0);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      this.gl = gl;
      this.glCanvas = glCanvas;
      this.glProgram = program;
      this.glBuffer = buffer;
      this.glTexture = texture;
      this.glHighlightTexture = highlightTexture;
      this.glLocations = {
        position: gl.getAttribLocation(program, "aPosition"),
        texture: gl.getUniformLocation(program, "uTexture"),
        highlight: gl.getUniformLocation(program, "uHighlight"),
        center: gl.getUniformLocation(program, "uCenter"),
        radius: gl.getUniformLocation(program, "uRadius"),
        rotLon: gl.getUniformLocation(program, "uRotLon"),
        rotLat: gl.getUniformLocation(program, "uRotLat"),
      };
      glCanvas.addEventListener("webglcontextlost", (event) => {
        event.preventDefault();
        this.gl = null;
        this.textureState = "";
        this.paintInterval = 1000 / 20;
        this.requestRender();
      });
    } catch (_error) {
      this.gl = null;
      this.glCanvas = null;
    }
  }

  drawEquirectangularTexture(context, palette) {
    const width = 2048;
    const height = 1024;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = 1;
    context.setLineDash?.([]);
    context.clearRect(0, 0, width, height);
    const ocean = context.createLinearGradient(0, 0, 0, height);
    ocean.addColorStop(0, palette.ocean[0]);
    ocean.addColorStop(0.62, palette.ocean[1]);
    ocean.addColorStop(1, palette.ocean[2]);
    context.fillStyle = ocean;
    context.fillRect(0, 0, width, height);
    const projection = this.geoLib.geoEquirectangular()
      .scale(width / (2 * Math.PI))
      .translate([width / 2, height / 2])
      .precision(0.75);
    const path = this.geoLib.geoPath(projection, context);
    context.strokeStyle = palette.graticule;
    context.lineWidth = 1.1;
    context.beginPath();
    path(this.graticule);
    context.stroke();
    // 陆地、省界和国界只在上传纹理时投影；随后每帧只由 GPU 旋转采样同一张纹理。
    // 先把陆地填出来，再把省界压在陆地之上、国界压在省界之上。
    context.beginPath();
    path(this.countries);
    context.fillStyle = palette.land;
    context.fill();
    const admin1Features = this.staticAdmin1Features();
    if (admin1Features.length) {
      context.beginPath();
      path({ type: "FeatureCollection", features: admin1Features });
      context.strokeStyle = palette.adminLine;
      context.lineWidth = 0.8;
      context.lineJoin = "round";
      context.stroke();
    }
    context.beginPath();
    path(this.countries);
    context.strokeStyle = palette.landLine;
    context.lineWidth = 1;
    context.stroke();
    if (this.dashLine) {
      context.strokeStyle = palette.dash;
      context.lineWidth = 1.5;
      context.setLineDash?.([6, 5]);
      context.beginPath();
      path(this.dashLine);
      context.stroke();
      context.setLineDash?.([]);
    }
  }

  ensureGlobeTexture(palette) {
    const key = this.isDark ? "dark" : "light";
    if (this.glTexture && this.textureState === key) return true;
    if (!this.textureCanvas) {
      this.textureCanvas = document.createElement("canvas");
      this.textureCanvas.width = 2048;
      this.textureCanvas.height = 1024;
      this.textureContext = this.textureCanvas.getContext("2d");
    }
    if (!this.textureContext) return false;
    this.drawEquirectangularTexture(this.textureContext, palette);
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.glTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.textureCanvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.textureState = key;
    return true;
  }

  uploadHighlightTexture() {
    const gl = this.gl;
    if (!gl || !this.glHighlightTexture) return;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.glHighlightTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.highlightCanvas);
    gl.activeTexture(gl.TEXTURE0);
  }

  /**
   * 点亮国家与已到访省州共用的高亮底纹，是唯一做等距圆柱投影的地方。
   * 播放推进时揭示集合通常只增不减，所以只补画新增的国家 / 省州；重播、切主题、
   * 数据变化或新省州数据到达时整张重画。旋转时每帧仍只采样两张静态纹理。
   */
  syncHighlightTexture(palette, revealed) {
    if (!this.gl || !this.glHighlightTexture) return false;
    if (!this.highlightCanvas) {
      this.highlightCanvas = document.createElement("canvas");
      this.highlightCanvas.width = 2048;
      this.highlightCanvas.height = 1024;
      this.highlightContext = this.highlightCanvas.getContext("2d");
    }
    const context = this.highlightContext;
    if (!context) return false;
    const width = this.highlightCanvas.width;
    const height = this.highlightCanvas.height;
    const theme = this.isDark ? "dark" : "light";
    const countries = revealed.countries || new Set();
    const adminCodes = revealed.admin1 || new Set();
    let reset = !this.highlightReady || this.highlightTheme !== theme
      || this.highlightGeneration !== this.admin1Generation;
    if (!reset) {
      for (const code of this.highlightCountries) {
        if (!countries.has(code)) { reset = true; break; }
      }
      if (!reset) {
        for (const code of this.highlightAdmin1) {
          if (!adminCodes.has(code)) { reset = true; break; }
        }
      }
    }
    if (reset) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.globalAlpha = 1;
      context.setLineDash?.([]);
      context.clearRect(0, 0, width, height);
      this.highlightCountries.clear();
      this.highlightAdmin1.clear();
    }
    const newCountries = [...countries].filter((code) => !this.highlightCountries.has(code));
    const newAdmin1 = [...adminCodes].filter((code) => !this.highlightAdmin1.has(code));
    let changed = reset;
    let drew = false;
    if (newCountries.length || newAdmin1.length) {
      const projection = this.geoLib.geoEquirectangular()
        .scale(width / (2 * Math.PI))
        .translate([width / 2, height / 2])
        .precision(0.75);
      const path = this.geoLib.geoPath(projection, context);
      const countryFeatures = [];
      for (const code of newCountries) {
        const key = String(code).toUpperCase();
        const feature = this.countryByCode.get(key);
        if (!feature) continue;
        countryFeatures.push(feature);
        this.highlightCountries.add(key);
      }
      if (countryFeatures.length) {
        context.beginPath();
        path({ type: "FeatureCollection", features: countryFeatures });
        context.fillStyle = palette.visited;
        context.fill();
        changed = true;
        drew = true;
      }
      const adminFeatures = [];
      for (const code of newAdmin1) {
        const key = String(code).toUpperCase();
        const features = this.admin1ByCode.get(key) || [];
        if (!features.length) continue;
        adminFeatures.push(...features);
        this.highlightAdmin1.add(key);
      }
      if (adminFeatures.length) {
        context.beginPath();
        path({ type: "FeatureCollection", features: adminFeatures });
        context.fillStyle = palette.adminVisited;
        context.fill();
        context.strokeStyle = palette.adminVisitedLine;
        context.lineWidth = 1.8;
        context.lineJoin = "round";
        context.stroke();
        changed = true;
        drew = true;
      }
    }
    if (changed && (reset || drew)) this.uploadHighlightTexture();
    this.highlightReady = true;
    this.highlightTheme = theme;
    this.highlightGeneration = this.admin1Generation;
    return true;
  }

  renderWebGLGlobe(radius, cx, cy, palette, revealed) {
    if (!this.gl || !this.glCanvas) return false;
    try {
      if (!this.ensureGlobeTexture(palette)) return false;
      if (!this.syncHighlightTexture(palette, revealed)) return false;
      const gl = this.gl;
      const width = this.glCanvas.width;
      const height = this.glCanvas.height;
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(this.glProgram);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.glBuffer);
      gl.enableVertexAttribArray(this.glLocations.position);
      gl.vertexAttribPointer(this.glLocations.position, 2, gl.FLOAT, false, 0, 0);
      gl.uniform2f(this.glLocations.center, width / 2, height / 2);
      gl.uniform1f(this.glLocations.radius, radius * (width / this.width));
      gl.uniform1f(this.glLocations.rotLon, this.rotation[0] * Math.PI / 180);
      gl.uniform1f(this.glLocations.rotLat, this.rotation[1] * Math.PI / 180);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.glHighlightTexture);
      gl.uniform1i(this.glLocations.highlight, 1);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.glTexture);
      gl.uniform1i(this.glLocations.texture, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      return true;
    } catch (_error) {
      this.gl = null;
      this.textureState = "";
      this.paintInterval = 1000 / 20;
      return false;
    }
  }

  renderWebGLOverlay(context, palette, radius, cx, cy, cityList, visitList, revealed) {
    context.setLineDash?.([]);
    context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    context.globalAlpha = 1;
    context.clearRect(0, 0, this.width, this.height);
    context.save();
    const glow = context.createRadialGradient(cx, cy, radius * 0.9, cx, cy, radius * 1.3);
    glow.addColorStop(0, this.isDark ? "rgba(61,142,164,.38)" : "rgba(116,181,201,.28)");
    glow.addColorStop(1, "rgba(80,150,180,0)");
    context.fillStyle = glow;
    context.beginPath(); context.arc(cx, cy, radius * 1.3, 0, Math.PI * 2); context.fill();
    context.beginPath(); context.arc(cx, cy, radius, 0, Math.PI * 2); context.clip();
    context.drawImage(this.glCanvas, 0, 0, this.width, this.height);
    context.restore();
    this.projection.scale(radius).translate([cx, cy]).rotate(this.rotation);
    const frame = this.frame;
    const shown = revealed || this.revealedCodes(frame, visitList || this.data?.visits || this.data?.cities || []);
    const cities = cityList || this.data?.cities || visitList || this.data?.visits || [];
    const stops = visitList || this.data?.visits || this.data?.cities || [];
    context.save();
    context.beginPath(); context.arc(cx, cy, radius, 0, Math.PI * 2); context.clip();
    // 点亮国家与省州的填充都在高亮底纹里；覆盖层只描边、画选中态、路线和城市，
    // 并且国界描在省界之上，保持“国界粗、省界细”的层级。
    for (const code of shown.countries) {
      const feature = this.countryByCode.get(String(code).toUpperCase());
      if (!feature) continue;
      context.beginPath();
      this.path(feature);
      context.strokeStyle = palette.visitedLine;
      context.lineWidth = 1.2;
      context.stroke();
    }
    const selectedFeature = shown.selected ? this.countryByCode.get(shown.selected) : null;
    if (selectedFeature) {
      context.beginPath();
      this.path(selectedFeature);
      context.strokeStyle = palette.selected;
      context.lineWidth = 2.2;
      context.stroke();
    }
    if (shown.selectedAdmin) {
      for (const feature of this.admin1ByCode.get(shown.selectedAdmin) || []) {
        context.beginPath();
        this.path(feature);
        context.strokeStyle = palette.selected;
        context.lineWidth = 2.2;
        context.stroke();
      }
    }
    this.drawRoute(context, palette, frame, stops);
    this.drawCities(context, palette, frame, cities, stops);
    context.restore();
    context.strokeStyle = this.isDark ? "rgba(163,224,239,.5)" : "rgba(52,119,142,.42)";
    context.lineWidth = 1.1;
    context.beginPath(); context.arc(cx, cy, radius, 0, Math.PI * 2); context.stroke();
  }

  revealedCodes(frame, visits) {
    const allCountries = new Set((this.data?.visited_countries || []).map((code) => String(code).toUpperCase()));
    if (!allCountries.size) {
      for (const stop of visits) if (stop?.country) allCountries.add(String(stop.country).toUpperCase());
    }
    const providedAdmin1 = (this.data?.visited_admin1 || []).map((code) => String(code).toUpperCase()).filter(Boolean);
    const allAdmin1 = new Set(providedAdmin1);
    if (!allAdmin1.size) {
      for (const stop of visits) if (stop?.admin1) allAdmin1.add(String(stop.admin1).toUpperCase());
    }
    const selected = this.options.getSelected?.();
    const selectedCode = selected?.type === "country" ? String(selected.id).toUpperCase() : "";
    const selectedAdmin = selected?.type === "admin1" ? String(selected.id).toUpperCase() : "";
    if (!frame || frame.status === "idle" || frame.status === "done" || !frame.leg) {
      return { countries: allCountries, admin1: allAdmin1, selected: selectedCode, selectedAdmin };
    }
    const reached = visits.slice(0, frame.cursor + 1);
    const countries = new Set(reached.map((city) => String(city.country).toUpperCase()));
    const admin1 = new Set(reached.map((city) => String(city.admin1 || "").toUpperCase()).filter(Boolean));
    if (frame.progress >= (frame.timeline?.drawStart ?? 0)) {
      countries.add(String(frame.leg.to.country).toUpperCase());
      if (frame.leg.to.admin1) admin1.add(String(frame.leg.to.admin1).toUpperCase());
    }
    // 和国家的揭示节奏保持一致：省份要等当前这一段开始画线后才点亮，
    // 并在暂停、重播、切换主题时随同一个 frame 一起变化。
    for (const code of [...admin1]) if (!allAdmin1.has(code)) admin1.delete(code);
    for (const code of [...countries]) if (!allCountries.has(code)) countries.delete(code);
    return { countries, admin1, selected: selectedCode, selectedAdmin };
  }

  drawRoute(context, palette, frame, cities) {
    if (!this.routeGeometry.length) return;
    const cursor = frame?.cursor ?? 0;
    const playing = frame && frame.status !== "idle";
    const done = frame?.status === "done";
    const groups = { future: [], done: [], current: [] };
    context.lineCap = "round";
    context.lineJoin = "round";
    this.routeGeometry.forEach((leg, index) => {
      const future = !playing || (!done && index > cursor);
      const isDone = done || (playing && index < cursor);
      const isCurrent = playing && !done && index === cursor;
      const fraction = isCurrent ? shownLegProgress(frame.level, frame.progress) : (isDone ? 1 : 0);
      const points = isCurrent && fraction < 1
        ? leg.points.slice(0, Math.max(2, Math.ceil(leg.points.length * fraction)))
        : leg.points;
      const segments = isCurrent && fraction < 1 ? splitAntimeridian(points) : leg.segments;
      const target = future ? groups.future : (isCurrent ? groups.current : groups.done);
      for (const segment of segments) target.push(segment);
    });
    // 同一状态的线段一次成路径、一次描边；未播放时只有一条浅色全路线。
    const styles = {
      future: { color: palette.future, alpha: 1, width: 1.2 },
      done: { color: palette.route, alpha: 0.88, width: 2 },
      current: { color: palette.route, alpha: 0.96, width: 2.8 },
    };
    for (const name of ["future", "done", "current"]) {
      const lines = groups[name];
      if (!lines.length) continue;
      context.beginPath();
      this.path({ type: "MultiLineString", coordinates: lines });
      context.strokeStyle = styles[name].color;
      context.globalAlpha = styles[name].alpha;
      context.lineWidth = styles[name].width;
      context.stroke();
    }
    context.globalAlpha = 1;
  }

  drawCities(context, palette, frame, cities, visits = cities) {
    const center = [-this.rotation[0], -this.rotation[1]];
    const selected = this.options.getSelected?.();
    const active = frame && frame.status !== "idle";
    const done = frame?.status === "done";
    let revealedCityIds = null;
    if (active && !done) {
      const reached = frame.cursor + 1 + (frame.progress >= (frame.timeline?.drawEnd ?? 1) ? 1 : 0);
      revealedCityIds = new Set(visits.slice(0, reached).map((visit) => visit.id));
    }
    // 播放时「当前」是当前段的目标城市；未播放或播放完成后是 here_id 指向的所在地城市。
    // 所在地同时是出发地时仍以橙色当前点显示，外层青蓝光环保留出发地的含义。
    const playingTarget = frame && (frame.status === "playing" || frame.status === "paused") && frame.leg
      ? frame.leg.to.id : "";
    const hereId = this.data?.here_id || cities.find((city) => city.is_here)?.id || "";
    const currentCityId = String(playingTarget || hereId);
    for (let index = 0; index < cities.length; index += 1) {
      const city = cities[index];
      if (this.geoLib.geoDistance([city.lon, city.lat], center) >= Math.PI / 2) continue;
      const point = this.projection([city.lon, city.lat]);
      if (!point) continue;
      const revealed = revealedCityIds === null || revealedCityIds.has(city.id);
      if (!revealed) continue;
      const isCurrentCity = Boolean(currentCityId) && city.id === currentCityId;
      const isHome = city.is_home;
      context.beginPath();
      context.arc(point[0], point[1], isCurrentCity ? 4.5 : 3.2, 0, Math.PI * 2);
      context.fillStyle = isCurrentCity ? palette.route : (isHome ? palette.selected : palette.city);
      context.fill();
      if (isCurrentCity || (selected?.type === "city" && selected.id === city.id)) {
        context.strokeStyle = palette.selected;
        context.lineWidth = 2;
        const pulse = isCurrentCity && frame?.status === "playing" ? 6 + ((performance.now() / 28) % 9) : 6;
        context.beginPath(); context.arc(point[0], point[1], pulse, 0, Math.PI * 2); context.stroke();
      } else if (!isHome) {
        // 普通到访城市圆点用奶白色，与浅蓝 / 浅绿的点亮区域形成区分，再加一圈同色系描边。
        context.strokeStyle = palette.visitedLine;
        context.lineWidth = 1.1;
        context.beginPath(); context.arc(point[0], point[1], 3.2, 0, Math.PI * 2); context.stroke();
      }
    }
  }

  bindEvents() {
    this.canvas.addEventListener("pointerdown", (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      this.drag = { x: event.clientX, y: event.clientY, rotation: [...this.rotation], moved: false };
      this.canvas.setPointerCapture?.(event.pointerId);
      this.options.onGesture?.();
      if (this.autoRotate) this.setAutoRotate(false);
    });
    this.canvas.addEventListener("pointermove", (event) => {
      if (!this.drag) return;
      const dx = event.clientX - this.drag.x;
      const dy = event.clientY - this.drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) this.drag.moved = true;
      this.rotation[0] = this.drag.rotation[0] + dx * 0.32;
      this.rotation[1] = clamp(this.drag.rotation[1] - dy * 0.28, -82, 82);
      this.requestRender();
    });
    const release = () => {
      if (this.drag) this.dragMoved = Boolean(this.drag.moved);
      this.drag = null;
    };
    this.canvas.addEventListener("pointerup", release);
    this.canvas.addEventListener("pointercancel", release);
    this.canvas.addEventListener("wheel", (event) => {
      event.preventDefault();
      this.options.onGesture?.();
      this.zoomBy(event.deltaY > 0 ? 0.9 : 1.1);
    }, { passive: false });
    this.canvas.addEventListener("click", (event) => {
      if (this.drag?.moved || this.dragMoved) { this.dragMoved = false; return; }
      const rect = this.canvas.getBoundingClientRect();
      const x = event.clientX - rect.left, y = event.clientY - rect.top;
      this.handleHit(x, y);
    });
    this.canvas.addEventListener("keydown", (event) => {
      if (event.key === "ArrowLeft") this.rotation[0] -= 6;
      else if (event.key === "ArrowRight") this.rotation[0] += 6;
      else if (event.key === "ArrowUp") this.rotation[1] = clamp(this.rotation[1] + 5, -82, 82);
      else if (event.key === "ArrowDown") this.rotation[1] = clamp(this.rotation[1] - 5, -82, 82);
      else return;
      event.preventDefault(); this.requestRender();
    });
  }

  handleHit(x, y) {
    const projected = this.projection.invert?.([x, y]);
    if (!projected || !Number.isFinite(projected[0])) return;
    const center = [-this.rotation[0], -this.rotation[1]];
    if (this.geoLib.geoDistance(projected, center) > Math.PI / 2 - 0.015) return;
    let best = null;
    for (const city of this.data?.cities || []) {
      if (this.geoLib.geoDistance([city.lon, city.lat], center) >= Math.PI / 2) continue;
      const point = this.projection([city.lon, city.lat]);
      if (!point) continue;
      const distance = Math.hypot(point[0] - x, point[1] - y);
      if (distance <= 15 && (!best || distance < best.distance)) best = { city, distance };
    }
    if (best) {
      this.options.onSelectCity?.(best.city.id);
      return;
    }
    for (const feature of this.countries.features) {
      if (this.geoLib.geoContains(feature, projected)) {
        this.options.onSelectCountry?.(String(feature.properties?.iso_a2 || "").toUpperCase());
        return;
      }
    }
  }

  resetView() {
    this.rotation = [-15, -24, 0];
    this.scaleFactor = 1;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.lastTime = 0;
    this.requestRender();
    this.kick();
  }

  focusCity(city) {
    if (!city) return;
    this.setAutoRotate(false);
    this.rotation = [-city.lon, -city.lat, 0];
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.lastTime = 0;
    this.requestRender();
  }

  focusCountry(cities) {
    const target = Array.isArray(cities) && cities.length ? cities[0] : null;
    if (target) this.focusCity(target);
  }

  destroy() {
    this.destroyed = true;
    this.active = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.paintRaf) cancelAnimationFrame(this.paintRaf);
    if (this.paintTimer) clearTimeout(this.paintTimer);
    this.raf = 0; this.paintRaf = 0; this.paintTimer = 0;
    this.paintPending = false;
    this.resizeObserver?.disconnect();
    window.removeEventListener("resize", this.onResize);
  }
}
