/**
 * 足迹播放的纯逻辑：不碰 DOM，也不依赖 MapLibre。
 * 动画时间、镜头区间与球面几何都可以直接放进 Node 测试。
 */

// factor 表示段进度增长倍率：数值越大，游览越快。
export const SPEED_FACTORS = Object.freeze({ slow: 0.55, normal: 1, fast: 1.7 });
export const LEG_DURATIONS = Object.freeze({ same_admin1: 3200, cross_admin1: 4800, cross_country: 6400 });

/**
 * 每个阶段以 0–1 的路线进度表示，减速只改变走完这段所需的真实时间。
 * 镜头只拉远 → 以线头为中心平移并画线 → 抵达后定心放大 → 原地停留。
 * 拉远和收近都不再混着平移或画线，避免同时缩放、旋转造成眩晕。
 */
export const LEG_TIMELINES = Object.freeze({
  same_admin1: {
    outEnd: 0.20, drawStart: 0.20, drawEnd: 0.60, inEnd: 0.82,
  },
  cross_admin1: {
    outEnd: 0.20, drawStart: 0.20, drawEnd: 0.58, inEnd: 0.82,
  },
  cross_country: {
    outEnd: 0.18, drawStart: 0.18, drawEnd: 0.56, inEnd: 0.82,
  },
});

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function easeInOut(value) {
  const t = clamp(value, 0, 1);
  return t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2;
}

export function progressSpan(progress, start, end) {
  if (!(end > start)) return progress >= end ? 1 : 0;
  return clamp((progress - start) / (end - start), 0, 1);
}

/** 与显示无关的区间判定；没有行政区归属时按同国跨区处理。 */
export function planLegTransition(a, b) {
  if (!a || !b) throw new Error("planLegTransition 需要相邻两站");
  if (a.id && b.id && a.id === b.id) return { level: "same_admin1", samePlace: true };
  if (a.country && a.country === b.country && a.admin1 && a.admin1 === b.admin1) {
    return { level: "same_admin1", samePlace: false };
  }
  if (a.country && a.country === b.country) return { level: "cross_admin1", samePlace: false };
  return { level: "cross_country", samePlace: false };
}

export function boundsOfPoints(points) {
  const valid = (points || []).filter((point) => Number.isFinite(point?.[0]) && Number.isFinite(point?.[1]));
  if (!valid.length) return null;
  let west = valid[0][0], east = valid[0][0], south = valid[0][1], north = valid[0][1];
  for (const [lon, lat] of valid.slice(1)) {
    west = Math.min(west, lon); east = Math.max(east, lon);
    south = Math.min(south, lat); north = Math.max(north, lat);
  }
  return { west, south, east, north };
}

export function mergeBounds(...bounds) {
  const valid = bounds.filter(Boolean);
  if (!valid.length) return null;
  return {
    west: Math.min(...valid.map((b) => b.west)), east: Math.max(...valid.map((b) => b.east)),
    south: Math.min(...valid.map((b) => b.south)), north: Math.max(...valid.map((b) => b.north)),
  };
}

function mercatorX(lon) { return (lon + 180) / 360; }
function mercatorY(lat) {
  const phi = clamp(lat, -85.0511, 85.0511) * Math.PI / 180;
  return (1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2;
}

/** 依据容器大小、边距和缩放上下限，算一个不会把世界缩进一点点的视野。 */
export function fitBounds(bounds, { width = 960, height = 600, padding = 64, minZoom = 0, maxZoom = 18 } = {}) {
  if (!bounds) return null;
  const usableWidth = Math.max(120, width - padding * 2);
  const usableHeight = Math.max(120, height - padding * 2);
  const spanX = Math.abs(mercatorX(bounds.east) - mercatorX(bounds.west));
  const yNorth = mercatorY(bounds.north);
  const ySouth = mercatorY(bounds.south);
  const spanY = Math.abs(ySouth - yNorth);
  const zx = Math.log2(usableWidth / Math.max(1e-9, spanX * 256));
  const zy = Math.log2(usableHeight / Math.max(1e-9, spanY * 256));
  const zoom = clamp(Math.min(zx, zy), minZoom, maxZoom);
  return {
    center: [(bounds.west + bounds.east) / 2, (bounds.south + bounds.north) / 2],
    zoom,
  };
}

/**
 * 镜头中心固定在路径起点时，能把整条路径都装进视口的缩放。
 * 路径可以是跨日期线的连续经度；返回的 center 就是出发点坐标。
 */
export function viewFittingPathFromStart(points, { width = 960, height = 600, padding = 64, minZoom = 0, maxZoom = 18 } = {}) {
  const valid = (points || []).filter((point) => Number.isFinite(point?.[0]) && Number.isFinite(point?.[1]));
  if (!valid.length) return null;
  const [lon0, lat0] = valid[0];
  const x0 = mercatorX(lon0);
  const y0 = mercatorY(lat0);
  let halfX = 0;
  let halfY = 0;
  for (const [lon, lat] of valid) {
    halfX = Math.max(halfX, Math.abs(mercatorX(lon) - x0));
    halfY = Math.max(halfY, Math.abs(mercatorY(lat) - y0));
  }
  const usableWidth = Math.max(120, width - padding * 2);
  const usableHeight = Math.max(120, height - padding * 2);
  // 视野中心在出发点，路径最远处只能占半屏；换算时因此多除以 2。
  const zoomX = halfX > 0 ? Math.log2(usableWidth / (halfX * 512)) : Infinity;
  const zoomY = halfY > 0 ? Math.log2(usableHeight / (halfY * 512)) : Infinity;
  let zoom = Math.min(zoomX, zoomY);
  if (!Number.isFinite(zoom)) zoom = maxZoom;
  return { center: [lon0, lat0], zoom: clamp(zoom, minZoom, maxZoom) };
}

export function clampView(view, minZoom = 0, maxZoom = 18) {
  if (!view) return null;
  return { center: [view.center[0], view.center[1]], zoom: clamp(Number(view.zoom) || 0, minZoom, maxZoom) };
}

export function interpolateView(from, to, amount) {
  if (!from) return to ? { center: [...to.center], zoom: to.zoom } : null;
  if (!to) return { center: [...from.center], zoom: from.zoom };
  const t = easeInOut(amount);
  let deltaLon = to.center[0] - from.center[0];
  if (deltaLon > 180) deltaLon -= 360;
  if (deltaLon < -180) deltaLon += 360;
  let lon = from.center[0] + deltaLon * t;
  lon = ((lon + 540) % 360) - 180;
  return { center: [lon, from.center[1] + (to.center[1] - from.center[1]) * t], zoom: from.zoom + (to.zoom - from.zoom) * t };
}

function toXYZ([lon, lat]) {
  const lambda = lon * Math.PI / 180;
  const phi = lat * Math.PI / 180;
  return [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)];
}

function fromXYZ([x, y, z]) {
  return [Math.atan2(y, x) * 180 / Math.PI, Math.atan2(z, Math.hypot(x, y)) * 180 / Math.PI];
}

/** 球面最短弧的稠密经纬点；不依赖 d3，让纯逻辑测试与浏览器算法一致。 */
export function greatCircleLine(a, b, segments = 48) {
  const va = toXYZ([a.lon, a.lat]);
  const vb = toXYZ([b.lon, b.lat]);
  const dot = clamp(va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2], -1, 1);
  const omega = Math.acos(dot);
  if (omega < 1e-7) return [[a.lon, a.lat], [b.lon, b.lat]];
  const sin = Math.sin(omega);
  const result = [];
  const count = Math.max(2, Math.floor(segments));
  for (let i = 0; i <= count; i += 1) {
    const t = i / count;
    const ca = Math.sin((1 - t) * omega) / sin;
    const cb = Math.sin(t * omega) / sin;
    result.push(fromXYZ([va[0] * ca + vb[0] * cb, va[1] * ca + vb[1] * cb, va[2] * ca + vb[2] * cb]));
  }
  return result;
}

/** 把逐点归一化到 [-180,180] 的大圆弧展开成连续的经度，避免日期线处投影跳 360°。 */
export function unwrapLongitudes(points) {
  const valid = (points || []).filter((point) => Number.isFinite(point?.[0]) && Number.isFinite(point?.[1]));
  if (!valid.length) return [];
  let lon = valid[0][0];
  const result = [[lon, valid[0][1]]];
  for (let i = 1; i < valid.length; i += 1) {
    let delta = valid[i][0] - valid[i - 1][0];
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    lon += delta;
    result.push([lon, valid[i][1]]);
  }
  return result;
}

/** 沿连续经度的路径按比例取点；镜头画线头用它保持在正在生长的线端。 */
export function pointAlongPath(points, fraction) {
  if (!Array.isArray(points) || !points.length) return null;
  const last = points.length - 1;
  if (last === 0) return [points[0][0], points[0][1]];
  const numeric = Number(fraction);
  const scaled = clamp(Number.isFinite(numeric) ? numeric : 0, 0, 1) * last;
  const low = Math.floor(scaled);
  const high = Math.min(last, low + 1);
  const amount = scaled - low;
  const a = points[low];
  const b = points[high];
  return [a[0] + (b[0] - a[0]) * amount, a[1] + (b[1] - a[1]) * amount];
}

/** 把一条跨日期线的稠密线拆成不横穿整张地图的若干段。 */
export function splitAntimeridian(coordinates) {
  if (!Array.isArray(coordinates) || coordinates.length < 2) return [];
  const segments = [];
  let current = [coordinates[0]];
  for (let i = 1; i < coordinates.length; i += 1) {
    const previous = coordinates[i - 1];
    const point = coordinates[i];
    if (Math.abs(point[0] - previous[0]) > 180) {
      let delta = point[0] - previous[0];
      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;
      const seam = previous[0] >= 0 ? 180 : -180;
      const t = (seam - previous[0]) / delta;
      const edge = [seam, previous[1] + (point[1] - previous[1]) * t];
      current.push(edge);
      if (current.length >= 2) segments.push(current);
      current = [[-seam, edge[1]], point];
    } else {
      current.push(point);
    }
  }
  if (current.length >= 2) segments.push(current);
  return segments;
}

/** 路线被播放到 progress 时，当前线段已经画出多少。 */
export function shownLegProgress(level, progress) {
  const timeline = LEG_TIMELINES[level] || LEG_TIMELINES.cross_country;
  return progressSpan(progress, timeline.drawStart, timeline.drawEnd);
}

/** 当前镜头阶段：拉远、跟随线头、定心放大、到站停留。 */
export function cameraPhase(level, progress) {
  const timeline = LEG_TIMELINES[level] || LEG_TIMELINES.cross_country;
  const value = clamp(progress, 0, 1);
  if (value < timeline.outEnd) return "zoom-out";
  if (value < timeline.drawEnd) return "follow";
  if (value < timeline.inEnd) return "zoom-in";
  return "hold";
}

function schedulerDefault() {
  if (typeof requestAnimationFrame === "function" && typeof cancelAnimationFrame === "function") {
    return { request: (fn) => requestAnimationFrame(fn), cancel: (id) => cancelAnimationFrame(id), now: () => performance.now() };
  }
  return {
    request: (fn) => setTimeout(() => fn(Date.now()), 16),
    cancel: (id) => clearTimeout(id),
    now: () => Date.now(),
  };
}

/**
 * 只负责“现在该播到哪”：暂停冻结 cursor/progress，继续从冻结点走。
 * 地图和地球读取同一份帧状态，手动拖动则由界面显式 pause 后继续。
 */
export class PlaybackEngine {
  constructor({ route, speed = "normal", onChange = () => {}, scheduler = schedulerDefault() }) {
    this.route = Array.isArray(route) ? route : [];
    this.speed = SPEED_FACTORS[speed] ? speed : "normal";
    this.onChange = onChange;
    this.scheduler = scheduler;
    this.status = "idle";
    this.cursor = 0;
    this.progress = 0;
    this.lastNow = 0;
    this.frameId = 0;
    this.generation = 0;
  }

  get factor() { return SPEED_FACTORS[this.speed]; }
  get stationCount() { return this.route.length; }
  get currentLeg() {
    if (this.cursor >= this.route.length - 1) return null;
    return { from: this.route[this.cursor], to: this.route[this.cursor + 1], index: this.cursor };
  }
  get level() {
    const leg = this.currentLeg;
    if (!leg) return "same_admin1";
    return planLegTransition(leg.from, leg.to).level;
  }
  frame() {
    const leg = this.currentLeg;
    return {
      status: this.status, speed: this.speed, factor: this.factor,
      cursor: this.cursor, stationCount: this.route.length,
      index: Math.min(this.cursor + 1, Math.max(1, this.route.length)),
      progress: this.progress, leg,
      level: this.level,
      timeline: leg ? LEG_TIMELINES[this.level] : null,
      generation: this.generation,
    };
  }
  emit() { this.onChange(this.frame()); }

  schedule() {
    if (this.status !== "playing") return;
    const generation = this.generation;
    this.frameId = this.scheduler.request((now) => {
      if (generation !== this.generation || this.status !== "playing") return;
      this.tick(now === undefined ? this.scheduler.now() : now);
    });
  }

  tick(now) {
    if (this.status !== "playing") return;
    if (!this.lastNow) this.lastNow = now;
    // 地图或本地 Canvas 渲染较慢时也不要让动画变成慢动作；离开页面时引擎会显式暂停。
    const elapsed = clamp(now - this.lastNow, 0, 300);
    this.lastNow = now;
    const leg = this.currentLeg;
    if (!leg) { this.finish(); return; }
    const duration = LEG_DURATIONS[this.level] || LEG_DURATIONS.cross_country;
    this.progress += elapsed * this.factor / duration;
    if (this.progress >= 1) {
      this.progress = 0;
      this.cursor += 1;
      if (this.cursor >= this.route.length - 1) {
        this.finish();
        return;
      }
      this.generation += 1;
      this.emit();
      this.schedule();
      return;
    }
    this.emit();
    this.schedule();
  }

  cancelFrame() {
    if (this.frameId) this.scheduler.cancel(this.frameId);
    this.frameId = 0;
    this.generation += 1;
  }

  play() {
    if (this.route.length < 2) return;
    if (this.status === "playing") return;
    if (this.status === "idle" || this.status === "done") {
      this.cursor = 0; this.progress = 0;
    }
    this.status = "playing";
    this.lastNow = 0;
    this.generation += 1;
    this.emit();
    this.schedule();
  }

  pause() {
    if (this.status !== "playing") return;
    this.cancelFrame();
    this.status = "paused";
    this.lastNow = 0;
    this.emit();
  }

  replay() {
    if (this.route.length < 2) return;
    this.cancelFrame();
    this.cursor = 0; this.progress = 0; this.lastNow = 0;
    this.status = "playing";
    this.generation += 1;
    this.emit();
    this.schedule();
  }

  reset() {
    this.cancelFrame();
    this.cursor = 0; this.progress = 0; this.lastNow = 0;
    this.status = "idle";
    this.emit();
  }

  setSpeed(speed) {
    if (!SPEED_FACTORS[speed]) return;
    this.speed = speed;
    this.emit();
  }

  setRoute(route) {
    this.cancelFrame();
    this.route = Array.isArray(route) ? route : [];
    this.cursor = 0; this.progress = 0; this.lastNow = 0;
    this.status = "idle";
    this.emit();
  }

  finish() {
    this.cancelFrame();
    this.cursor = Math.max(0, this.route.length - 1);
    this.progress = 1;
    this.status = "done";
    this.lastNow = 0;
    this.emit();
  }
}
