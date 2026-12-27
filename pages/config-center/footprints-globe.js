import { clamp, greatCircleLine, shownLegProgress, splitAntimeridian } from "./footprints-core.js";

export const GLOBE_PALETTE = Object.freeze({
  light: {
    ocean: ["#dceef4", "#a8d2df", "#79b7cd"], land: "#e9ede3", landLine: "#a8b8aa",
    graticule: "rgba(71,112,123,.18)", visited: "rgba(125,193,232,.50)", visitedLine: "#2f7fae",
    selected: "#1f7189", route: "#e0643e", future: "rgba(75,92,99,.25)", city: "#fff7ee",
  },
  dark: {
    ocean: ["#183444", "#102b3b", "#071a28"], land: "#263b42", landLine: "#58747b",
    graticule: "rgba(145,188,197,.14)", visited: "rgba(124,207,156,.42)", visitedLine: "#a8e6ba",
    selected: "#73d3ec", route: "#ffab80", future: "rgba(194,211,215,.26)", city: "#fff3e5",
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

  setData(data, frame = null) {
    this.data = data;
    this.frame = frame;
    this.routeGeometry = [];
    const cities = Array.isArray(data?.cities) ? data.cities : [];
    for (let i = 0; i < cities.length - 1; i += 1) {
      const from = cities[i], to = cities[i + 1];
      const points = greatCircleLine(from, to, 64);
      this.routeGeometry.push({ points, segments: splitAntimeridian(points) });
    }
    this.requestRender();
  }

  setFrame(frame) {
    this.frame = frame;
    if ((frame.status === "playing" || frame.status === "paused") && frame.leg) {
      const now = performance.now();
      const dt = this.lastFrameAt ? clamp((now - this.lastFrameAt) / 1000, 0, 0.15) : 0;
      this.lastFrameAt = now;
      const target = frame.level === "same_admin1" && frame.progress < 0.45 ? frame.leg.from : frame.leg.to;
      const goal = [-target.lon, -target.lat, 0];
      const amount = 1 - Math.exp(-4.2 * dt);
      this.rotation[0] += shortestDelta(this.rotation[0], goal[0]) * amount;
      this.rotation[1] += (goal[1] - this.rotation[1]) * amount;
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
   * 拖拽、滚轮和播放引擎的回调都可能比屏幕刷新更密；统一合并到最多 30 次的绘制，
   * 避免长帧占住主线程后还把事件全部积压成一串同步重绘。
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
    context.setLineDash?.([]);
    context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    context.clearRect(0, 0, this.width, this.height);
    const radius = Math.min(this.width, this.height) * 0.405 * this.scaleFactor;
    const cx = this.width / 2, cy = this.height / 2;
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
    const cityList = this.data?.cities || [];
    const frame = this.frame;
    const revealed = this.revealedCodes(frame, cityList);
    // 陆地和国界共用同一条当前路径：填完立刻描边，不再把 236 个国家投影第二遍。
    context.beginPath();
    this.path(this.countries);
    context.fillStyle = palette.land;
    context.fill();
    context.strokeStyle = palette.landLine;
    context.lineWidth = 0.8;
    context.stroke();
    if (this.dashLine) {
      context.strokeStyle = this.isDark ? "rgba(255,195,144,.72)" : "rgba(197,92,55,.72)";
      context.lineWidth = 1.25;
      context.setLineDash?.([5, 4]);
      context.beginPath(); this.path(this.dashLine); context.stroke();
      context.setLineDash?.([]);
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
    const selectedFeature = revealed.selected ? this.countryByCode.get(revealed.selected) : null;
    if (selectedFeature) {
      context.strokeStyle = palette.selected;
      context.lineWidth = 2.2;
      context.beginPath(); this.path(selectedFeature); context.stroke();
    }

    this.drawRoute(context, palette, frame, cityList);
    this.drawCities(context, palette, frame, cityList);
    context.restore();
    context.strokeStyle = this.isDark ? "rgba(163,224,239,.5)" : "rgba(52,119,142,.42)";
    context.lineWidth = 1.1;
    context.beginPath(); context.arc(cx, cy, radius, 0, Math.PI * 2); context.stroke();
    context.restore();
  }

  revealedCodes(frame, cities) {
    const all = new Set((this.data?.visited_countries || []).map((code) => String(code).toUpperCase()));
    const selected = this.options.getSelected?.();
    const selectedCode = selected?.type === "country" ? String(selected.id).toUpperCase() : "";
    if (!frame || frame.status === "idle" || frame.status === "done" || !frame.leg) {
      return { countries: all, selected: selectedCode };
    }
    const revealed = new Set(cities.slice(0, frame.cursor + 1).map((city) => String(city.country).toUpperCase()));
    if (frame.progress >= (frame.timeline?.drawStart ?? 0)) revealed.add(String(frame.leg.to.country).toUpperCase());
    return { countries: revealed, selected: selectedCode };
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

  drawCities(context, palette, frame, cities) {
    const center = [-this.rotation[0], -this.rotation[1]];
    const selected = this.options.getSelected?.();
    const active = frame && frame.status !== "idle";
    const reached = active ? frame.cursor + (frame.progress >= (frame.timeline?.drawEnd ?? 1) ? 1 : 0) : cities.length;
    for (let index = 0; index < cities.length; index += 1) {
      const city = cities[index];
      if (this.geoLib.geoDistance([city.lon, city.lat], center) >= Math.PI / 2) continue;
      const point = this.projection([city.lon, city.lat]);
      if (!point) continue;
      const revealed = !active || frame.status === "done" || index <= reached;
      if (!revealed) continue;
      const isCurrentCity = active && frame.leg && city.id === frame.leg.to.id && frame.status !== "done";
      const isHome = city.is_home;
      context.beginPath();
      context.arc(point[0], point[1], isCurrentCity ? 4.5 : 3.2, 0, Math.PI * 2);
      context.fillStyle = isCurrentCity ? palette.route : (isHome ? palette.selected : palette.city);
      context.fill();
      if (isCurrentCity || (selected?.type === "city" && selected.id === city.id)) {
        context.strokeStyle = palette.selected;
        context.lineWidth = 2;
        const pulse = isCurrentCity && frame.status === "playing" ? 6 + ((performance.now() / 28) % 9) : 6;
        context.beginPath(); context.arc(point[0], point[1], pulse, 0, Math.PI * 2); context.stroke();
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
      this.scaleFactor = clamp(this.scaleFactor * (event.deltaY > 0 ? 0.9 : 1.1), 0.72, 1.9);
      this.requestRender();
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
