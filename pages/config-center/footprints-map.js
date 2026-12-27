import {
  LEG_TIMELINES, boundsOfPoints, cameraPhase, clampView, easeInOut, fitBounds, greatCircleLine,
  interpolateView, pointAlongPath, progressSpan, shownLegProgress, splitAntimeridian, unwrapLongitudes,
  viewFittingPathFromStart,
} from "./footprints-core.js";

export const FOOTPRINTS_MAP_PALETTE = Object.freeze({
  light: {
    visitedFill: "#86cdea", visitedLine: "#2f7eae", adminFill: "#96d0ee", adminLine: "#347fa8",
    countryFillOpacity: ["interpolate", ["linear"], ["zoom"], 0, 0.42, 2.4, 0.32, 3.2, 0],
    adminFillOpacity: ["interpolate", ["linear"], ["zoom"], 2.5, 0, 3.2, 0.36, 5.5, 0.28, 6.2, 0.12],
    route: "#d9512e", future: "#6b7779", home: "#1c748a", cityText: "#ffffff", current: "#fff5dc",
  },
  dark: {
    visitedFill: "#7ccfa0", visitedLine: "#a7e6b9", adminFill: "#88d4a4", adminLine: "#b4e8c2",
    countryFillOpacity: ["interpolate", ["linear"], ["zoom"], 0, 0.38, 2.4, 0.30, 3.2, 0],
    adminFillOpacity: ["interpolate", ["linear"], ["zoom"], 2.5, 0, 3.2, 0.34, 5.5, 0.27, 6.2, 0.12],
    route: "#ffa078", future: "#9caeb2", home: "#75d7ee", cityText: "#17252b", current: "#241c17",
  },
});

// 即使两座城市很近，也留出一小段拉远/收近，避免镜头全程钉在同一缩放级别。
const CITY_FOLLOW_ZOOM_GAP = 0.9;

// 省级视图从 zoom 3 开始：到访城市的定位点与旅拍徽标此时就显示。
export const FOOTPRINT_MARKER_MIN_ZOOM = 3;

function emptyCollection() {
  return { type: "FeatureCollection", features: [] };
}

function routeFeatureCollection(geometry, cursor, progress, status, level) {
  const features = [];
  geometry.forEach((leg, index) => {
    let state = "future";
    let segments = leg.segments;
    if (status === "done") state = "done";
    else if (status !== "idle") {
      if (index < cursor) state = "done";
      else if (index === cursor) {
        state = "current";
        const fraction = shownLegProgress(level, progress);
        if (fraction < 1) {
          const count = Math.max(2, Math.ceil(leg.points.length * fraction));
          segments = splitAntimeridian(leg.points.slice(0, count));
        }
      }
    }
    segments.forEach((segment, segmentIndex) => features.push({
      type: "Feature",
      properties: { leg: index, segment: segmentIndex, state },
      geometry: { type: "LineString", coordinates: segment },
    }));
  });
  return { type: "FeatureCollection", features };
}

export class TileFootprintsMap {
  constructor({ maplibregl, container, baseUrl, styleUrl, isDark, data, countries, onSelectCity, onSelectCountry, onSelectAdmin, onGesture, onFatal, onZoom }) {
    this.maplibregl = maplibregl;
    this.container = container;
    this.baseUrl = baseUrl;
    this.styleUrl = styleUrl;
    this.isDark = Boolean(isDark);
    this.data = data;
    this.countries = countries;
    this.admin1 = null;
    this.onSelectCity = onSelectCity;
    this.onSelectCountry = onSelectCountry;
    this.onSelectAdmin = onSelectAdmin;
    this.onGesture = onGesture;
    this.onFatal = onFatal;
    this.onZoom = onZoom;
    this.map = null;
    this.markers = [];
    this.active = false;
    this.frame = null;
    this.playbackBase = null;
    this.playbackCursor = -1;
    this.arrivedCursor = -1;
    this.gestureLock = false;
    this.skipNextCamera = false;
    this.destroyed = false;
    this.styleGeneration = 0;
  }

  async init() {
    const container = this.container;
    try {
      this.map = new this.maplibregl.Map({
        container,
        style: this.styleUrl,
        center: [20, 25],
        zoom: 1.35,
        minZoom: 0.5,
        maxZoom: 14,
        attributionControl: false,
        renderWorldCopies: true,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
      });
      this.map.touchZoomRotate?.disableRotation?.();
    } catch (error) {
      throw new Error(`地图初始化失败：${error?.message || error}`);
    }
    await new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("地图样式加载超时")), 12_000);
      const loaded = () => { window.clearTimeout(timer); resolve(); };
      this.map.once("load", loaded);
      this.map.once("error", (event) => {
        if (this.map.loaded()) return;
        window.clearTimeout(timer);
        reject(new Error(event?.error?.message || "地图样式加载失败"));
      });
    });
    this.installOverlays();
    this.bindMapEvents();
    this.setData(this.data, this.frame);
    this.map.resize();
    this.map.jumpTo({ center: [20, 25], zoom: 1.35 });
    return this;
  }

  bindMapEvents() {
    this.map.on("dragstart", (event) => {
      if (event?.originalEvent) this.handleGesture();
    });
    this.container.addEventListener("wheel", () => this.handleGesture(), { passive: true, capture: true });
    this.map.on("click", (event) => {
      if (this.gestureLock) return;
      const layers = ["footprint-admin1-fill", "footprint-countries-fill"].filter((id) => this.map.getLayer(id));
      if (!layers.length) return;
      const hit = this.map.queryRenderedFeatures(event.point, { layers });
      if (!hit.length) return;
      const feature = hit[0];
      const code = String(feature.properties?.iso_a2 || "").toUpperCase();
      if (feature.layer.id === "footprint-admin1-fill" && feature.properties?.iso_3166_2) {
        this.onSelectAdmin?.(String(feature.properties.iso_3166_2));
      } else if (code) this.onSelectCountry?.(code);
    });
    this.map.on("zoomend", () => this.updateMarkerVisibility());
    this.map.on("move", () => this.updateMarkerVisibility());
    this.map.on("webglcontextlost", () => {
      if (!this.destroyed) this.onFatal?.(new Error("地图绘图上下文丢失"));
    });
  }

  handleGesture() {
    if (this.gestureLock) return;
    this.playbackBase = { cursor: this.playbackCursor, view: this.currentView() };
    this.onGesture?.();
  }

  currentView() {
    if (!this.map) return { center: [20, 25], zoom: 1.35 };
    const center = this.map.getCenter();
    return { center: [center.lng, center.lat], zoom: this.map.getZoom() };
  }

  viewport() {
    const rect = this.container.getBoundingClientRect();
    return { width: Math.max(300, rect.width || 960), height: Math.max(300, rect.height || 600) };
  }

  symbolBeforeId() {
    const layers = this.map.getStyle()?.layers || [];
    return layers.find((layer) => layer.type === "symbol")?.id;
  }

  countrySourceId() {
    const style = this.map.getStyle();
    if (style?.sources?.countries_std) return "countries_std";
    if (style?.sources?.["footprint-countries"]) return "footprint-countries";
    this.map.addSource("footprint-countries", { type: "geojson", data: this.countries });
    return "footprint-countries";
  }

  installOverlays() {
    if (!this.map?.getStyle()) return;
    const palette = FOOTPRINTS_MAP_PALETTE[this.isDark ? "dark" : "light"];
    const source = this.countrySourceId();
    if (!this.map.getSource("footprint-admin1")) {
      this.map.addSource("footprint-admin1", { type: "geojson", data: this.admin1 || emptyCollection(), generateId: false });
    }
    if (!this.map.getSource("footprint-route")) {
      this.map.addSource("footprint-route", { type: "geojson", data: emptyCollection(), lineMetrics: false });
    }
    const before = this.symbolBeforeId();
    const add = (layer) => {
      if (this.map.getLayer(layer.id)) return;
      if (before && this.map.getLayer(before)) this.map.addLayer(layer, before);
      else this.map.addLayer(layer);
    };
    const countryFilter = (codes) => codes.length
      ? ["in", ["get", "iso_a2"], ["literal", codes]]
      : ["==", ["get", "iso_a2"], "__none__"];
    const adminFilter = (codes) => codes.length
      ? ["in", ["get", "iso_3166_2"], ["literal", codes]]
      : ["==", ["get", "iso_3166_2"], "__none__"];
    add({
      id: "footprint-countries-fill", type: "fill", source,
      filter: countryFilter(this.data.visited_countries || []),
      paint: {
        "fill-color": palette.visitedFill,
        "fill-opacity": palette.countryFillOpacity,
      },
    });
    add({
      id: "footprint-countries-outline", type: "line", source,
      filter: countryFilter(this.data.visited_countries || []),
      paint: {
        "line-color": palette.visitedLine,
        "line-width": ["interpolate", ["linear"], ["zoom"], 0, 1.1, 4, 1.6],
        "line-opacity": ["interpolate", ["linear"], ["zoom"], 0, 0.95, 2.4, 0.7, 3.2, 0],
      },
    });
    add({
      id: "footprint-admin1-fill", type: "fill", source: "footprint-admin1",
      filter: adminFilter(this.data.visited_admin1 || []),
      paint: {
        "fill-color": palette.adminFill,
        "fill-opacity": palette.adminFillOpacity,
      },
    });
    add({
      id: "footprint-admin1-outline", type: "line", source: "footprint-admin1",
      filter: adminFilter(this.data.visited_admin1 || []),
      paint: {
        "line-color": palette.adminLine,
        "line-width": ["interpolate", ["linear"], ["zoom"], 2.5, 0.8, 6, 1.8],
        "line-opacity": ["interpolate", ["linear"], ["zoom"], 2.5, 0, 3.2, 0.9, 6.2, 0.66],
      },
    });
    add({
      id: "footprint-route-future", type: "line", source: "footprint-route",
      filter: ["==", ["get", "state"], "future"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": palette.future, "line-width": 1.2, "line-opacity": 0.34,
        "line-dasharray": [1.1, 1.4],
      },
    });
    add({
      id: "footprint-route-line", type: "line", source: "footprint-route",
      filter: ["==", ["get", "state"], "done"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": palette.route, "line-width": 3, "line-opacity": 0.92,
      },
    });
    add({
      id: "footprint-route-active", type: "line", source: "footprint-route",
      filter: ["==", ["get", "state"], "current"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": palette.route, "line-width": 3.4, "line-opacity": 0.98 },
    });
    this.setData(this.data, this.frame);
  }

  async switchStyle(url, isDark) {
    const generation = ++this.styleGeneration;
    await new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("地图样式切换超时")), 10_000);
      const installed = () => {
        if (generation !== this.styleGeneration) return;
        window.clearTimeout(timer);
        this.isDark = Boolean(isDark);
        this.styleUrl = url;
        this.installOverlays();
        resolve();
      };
      try {
        this.map.once("style.load", installed);
        this.map.setStyle(url, { diff: false });
      } catch (error) {
        window.clearTimeout(timer);
        reject(error);
      }
    });
  }

  setAdmin1(collection) {
    this.admin1 = collection;
    const source = this.map?.getSource("footprint-admin1");
    source?.setData?.(collection || emptyCollection());
  }

  setData(data, frame = null) {
    this.data = data;
    this.frame = frame;
    this.arrivedCursor = -1;
    if (!this.map) return;
    const routeStops = Array.isArray(data.visits) ? data.visits : data.cities;
    this.routeGeometry = [];
    for (let i = 0; i < routeStops.length - 1; i += 1) {
      const from = routeStops[i], to = routeStops[i + 1];
      const points = greatCircleLine(from, to, 72);
      this.routeGeometry.push({
        points, segments: splitAntimeridian(points), follow: unwrapLongitudes(points),
      });
    }
    this.rebuildMarkers();
    this.updateOverlayData();
  }

  rebuildMarkers() {
    for (const marker of this.markers) marker.remove();
    this.markers = [];
    if (!this.map) return;
    for (const city of this.data.cities || []) {
      const button = document.createElement("button");
      button.type = "button";
      // 与本地 3D 地球一致：纯色圆点只表达出发地 / 当前目标 / 普通到访城市，
      // 不在圆点上叠旅拍数量；数量、日记数等仍在右侧详情里展示。
      button.className = `fp-map-marker${city.is_home ? " is-home" : ""}`;
      button.dataset.cityId = city.id;
      button.setAttribute("aria-label", `${city.name}，${city.photo_count ? `${city.photo_count} 张旅拍` : "没有旅拍"}`);
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        this.playbackBase = { cursor: this.playbackCursor, view: this.currentView() };
        this.onGesture?.();
        this.onSelectCity?.(city.id);
      });
      button.addEventListener("animationend", (event) => {
        if (event.animationName === "fp-map-arrival-flash") button.classList.remove("is-arrived");
      });
      const marker = new this.maplibregl.Marker({ element: button, anchor: "center" }).setLngLat([city.lon, city.lat]).addTo(this.map);
      this.markers.push(marker);
    }
    this.updateMarkerVisibility();
  }

  revealedCodes() {
    const frame = this.frame;
    const cities = this.data.visits || this.data.cities || [];
    if (!frame || frame.status === "idle" || frame.status === "done" || !frame.leg) {
      return {
        countries: new Set((this.data.visited_countries || []).map((code) => String(code).toUpperCase())),
        admin1: new Set(this.data.visited_admin1 || []),
      };
    }
    const reached = cities.slice(0, frame.cursor + 1);
    const countries = new Set(reached.map((city) => String(city.country).toUpperCase()));
    const admin1 = new Set(reached.map((city) => city.admin1).filter(Boolean));
    if (frame.progress >= (frame.timeline?.drawStart ?? 0)) {
      countries.add(String(frame.leg.to.country).toUpperCase());
      if (frame.leg.to.admin1) admin1.add(frame.leg.to.admin1);
    }
    return { countries, admin1 };
  }

  updateOverlayData() {
    if (!this.map || !this.map.getStyle()) return;
    const state = this.frame?.status || "idle";
    const cursor = this.frame?.cursor ?? 0;
    const progress = this.frame?.progress ?? 0;
    const route = routeFeatureCollection(this.routeGeometry || [], cursor, progress, state, this.frame?.level);
    this.map.getSource("footprint-route")?.setData?.(route);
    const revealed = this.revealedCodes();
    const countries = [...revealed.countries].filter((code) => (this.data.visited_countries || []).includes(code));
    const admin1 = [...revealed.admin1].filter((code) => (this.data.visited_admin1 || []).includes(code));
    if (this.map.getLayer("footprint-countries-fill")) {
      const filter = countries.length ? ["in", ["get", "iso_a2"], ["literal", countries]] : ["==", ["get", "iso_a2"], "__none__"];
      this.map.setFilter("footprint-countries-fill", filter);
      this.map.setFilter("footprint-countries-outline", filter);
    }
    if (this.map.getLayer("footprint-admin1-fill")) {
      const filter = admin1.length ? ["in", ["get", "iso_3166_2"], ["literal", admin1]] : ["==", ["get", "iso_3166_2"], "__none__"];
      this.map.setFilter("footprint-admin1-fill", filter);
      this.map.setFilter("footprint-admin1-outline", filter);
    }
    this.updateMarkerVisibility();
  }

  updateMarkerVisibility() {
    if (!this.map) return;
    const zoom = this.map.getZoom();
    const frame = this.frame;
    const active = frame && frame.status !== "idle" && frame.status !== "done";
    const cities = this.data?.cities || [];
    const targetId = active && frame.leg
      ? frame.leg.to.id
      : String(this.data?.here_id || cities.find((city) => city.is_here)?.id || "");
    for (const marker of this.markers) {
      const element = marker.getElement();
      const id = element.dataset.cityId;
      const show = zoom >= FOOTPRINT_MARKER_MIN_ZOOM || (active && id === targetId);
      element.classList.toggle("is-zoomed-out", !show);
      element.classList.toggle("is-current", Boolean(targetId) && id === targetId);
    }
    this.onZoom?.(zoom);
  }

  fitCities(cities, minZoom, maxZoom) {
    const bounds = boundsOfPoints(cities.map((city) => [city.lon, city.lat]));
    const view = fitBounds(bounds, { ...this.viewport(), padding: 68, minZoom, maxZoom });
    return view || { center: [20, 25], zoom: 1.35 };
  }

  countryView(code) {
    const cities = (this.data.cities || []).filter((city) => city.country === code);
    return this.fitCities(cities, 2.8, 4.8);
  }

  adminView(code) {
    const cities = (this.data.cities || []).filter((city) => city.admin1 === code);
    return this.fitCities(cities, 5.8, 7.5);
  }

  cityView(city) {
    return { center: [city.lon, city.lat], zoom: 6.5 };
  }

  followPath(legIndex, leg) {
    const geometry = this.routeGeometry?.[legIndex];
    if (geometry?.follow?.length) return geometry.follow;
    return unwrapLongitudes(greatCircleLine(leg.from, leg.to, 72));
  }

  cameraForFrame(frame) {
    const timeline = LEG_TIMELINES[frame.level] || LEG_TIMELINES.cross_country;
    const leg = frame.leg;
    const base = this.playbackBase?.cursor === frame.cursor ? this.playbackBase.view : this.currentView();
    const city = this.cityView(leg.to);
    const followPoints = this.followPath(frame.cursor, leg);
    // 以出发点为屏幕中心时把整条大圆弧装进视口，画线期间缩放保持不动。
    const follow = viewFittingPathFromStart(followPoints, {
      ...this.viewport(), padding: 68, minZoom: 0.5, maxZoom: city.zoom - CITY_FOLLOW_ZOOM_GAP,
    }) || { center: [leg.from.lon, leg.from.lat], zoom: city.zoom };
    const destination = pointAlongPath(followPoints, 1) || [leg.to.lon, leg.to.lat];
    const phase = cameraPhase(frame.level, frame.progress);
    if (phase === "zoom-out") {
      return interpolateView(base, follow, progressSpan(frame.progress, 0, timeline.outEnd));
    }
    if (phase === "follow") {
      const tip = pointAlongPath(followPoints, shownLegProgress(frame.level, frame.progress)) || follow.center;
      return { center: tip, zoom: follow.zoom };
    }
    if (phase === "zoom-in") {
      const amount = easeInOut(progressSpan(frame.progress, timeline.drawEnd, timeline.inEnd));
      return { center: destination, zoom: follow.zoom + (city.zoom - follow.zoom) * amount };
    }
    // 抵达并放大完成后原地停留，让目标点的闪烁能看清，再进入下一段。
    return { center: destination, zoom: city.zoom };
  }

  maybeFlashArrival(frame) {
    if (!frame?.leg || frame.status !== "playing") return;
    const timeline = LEG_TIMELINES[frame.level] || LEG_TIMELINES.cross_country;
    if (frame.progress < timeline.inEnd || this.arrivedCursor === frame.cursor) return;
    this.arrivedCursor = frame.cursor;
    const marker = this.markers.find((item) => item.getElement().dataset.cityId === frame.leg.to.id);
    const element = marker?.getElement();
    if (!element) return;
    element.classList.remove("is-arrived");
    void element.offsetWidth;
    // 三下脉冲跟着速度档位一起变快或变慢，不会在快档拖到下一段。
    element.style.setProperty("--fp-arrive-pulse", `${Math.max(90, Math.round(200 / (frame.factor || 1)))}ms`);
    element.classList.add("is-arrived");
  }

  setFrame(frame) {
    const previous = this.frame;
    if (previous && (frame.cursor < previous.cursor
      || (frame.cursor === previous.cursor && frame.progress < previous.progress - 1e-9))) {
      // 重播或换了一条路线：允许再次触发到站闪烁。
      this.arrivedCursor = -1;
    }
    this.frame = frame;
    if (!this.map) return;
    if (frame.status === "idle") {
      this.playbackBase = null;
      this.playbackCursor = -1;
      this.arrivedCursor = -1;
    } else if (frame.cursor !== this.playbackCursor) {
      this.playbackBase = {
        cursor: frame.cursor,
        view: frame.cursor === 0 && frame.leg ? this.cityView(frame.leg.from) : this.currentView(),
      };
      this.playbackCursor = frame.cursor;
    }
    if (frame.status === "done") this.arrivedCursor = -1;
    this.updateOverlayData();
    this.maybeFlashArrival(frame);
    if (this.skipNextCamera) {
      this.skipNextCamera = false;
      return;
    }
    if (frame.status !== "idle" && frame.leg) {
      const view = this.cameraForFrame(frame);
      if (view) this.applyView(view);
    }
  }

  applyView(view) {
    if (!this.map || !view) return;
    const safe = clampView(view, 0.5, 14);
    this.map.jumpTo({ center: safe.center, zoom: safe.zoom });
  }

  focusCountry(code) {
    this.applyView(this.countryView(code));
  }

  focusAdmin(code) {
    this.applyView(this.adminView(code));
  }

  focusCity(city) {
    this.applyView(this.cityView(city));
  }

  resetView() {
    this.playbackBase = null;
    this.playbackCursor = -1;
    this.applyView(this.fitCities(this.data.cities || [], 1.2, 4.5));
  }

  resize() { this.map?.resize(); this.updateMarkerVisibility(); }
  stop() {
    if (!this.map) return;
    this.map.stop();
  }
  destroy() {
    this.destroyed = true;
    for (const marker of this.markers) marker.remove();
    this.markers = [];
    this.map?.remove();
    this.map = null;
  }
}
