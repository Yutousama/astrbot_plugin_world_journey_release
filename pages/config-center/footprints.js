import { PlaybackEngine, clamp } from "./footprints-core.js";
import { LocalGlobe } from "./footprints-globe.js";
import { TileFootprintsMap } from "./footprints-map.js";

const ASSET_BASE = new URL("./vendor/", import.meta.url);

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (name === "class") node.className = value;
    else if (name === "text") node.textContent = String(value);
    else if (name === "dataset") Object.assign(node.dataset, value);
    else if (name.startsWith("on") && typeof value === "function") node.addEventListener(name.slice(2), value);
    else if (["hidden", "disabled", "checked", "selected"].includes(name)) node[name] = Boolean(value);
    else node.setAttribute(name, value === true ? "" : String(value));
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function errorText(error) {
  const message = error?.message ? String(error.message) : String(error || "未知错误");
  return message.length > 260 ? `${message.slice(0, 260)}…` : message;
}

function withTimeout(promise, ms, message) {
  let timer = 0;
  return Promise.race([
    promise.finally(() => window.clearTimeout(timer)),
    new Promise((_, reject) => { timer = window.setTimeout(() => reject(new Error(message)), ms); }),
  ]);
}

function loadScript(url, attribute, ready, label) {
  if (ready()) return Promise.resolve();
  const existing = document.querySelector(`script[${attribute}]`);
  if (existing) {
    return new Promise((resolve, reject) => {
      existing.addEventListener("load", resolve, { once: true });
      existing.addEventListener("error", () => reject(new Error(`${label}脚本加载失败`)), { once: true });
    }).then(() => { if (!ready()) throw new Error(`${label}脚本加载后不可用`); });
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    script.setAttribute(attribute, "1");
    script.addEventListener("load", () => ready() ? resolve() : reject(new Error(`${label}脚本加载后不可用`)), { once: true });
    script.addEventListener("error", () => reject(new Error(`${label}脚本加载失败`)), { once: true });
    document.head.append(script);
  });
}

function loadStyle(url, attribute, label) {
  if (document.querySelector(`link[${attribute}]`)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = url;
    link.setAttribute(attribute, "1");
    link.addEventListener("load", resolve, { once: true });
    link.addEventListener("error", () => reject(new Error(`${label}样式加载失败`)), { once: true });
    document.head.append(link);
  });
}

async function preflightStyle(url) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 9000);
  try {
    const response = await fetch(url, { signal: controller.signal, credentials: "omit" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const style = await response.json();
    if (!style || style.version !== 8 || !Array.isArray(style.layers) || !style.sources || typeof style.sources !== "object") {
      throw new Error("不是有效的 MapLibre 样式");
    }
    return style;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * 边界是只读的地理数据，放 Cache API 里保存七天；不支持 Cache API 时退回浏览器普通缓存。
 * 更新失败时允许在期限内继续用旧副本，但不会用过期副本冒充刚加载的数据。
 */
async function fetchGeo(url) {
  const cacheName = "world-journey-footprint-boundaries-v1";
  const sevenDays = 7 * 24 * 60 * 60 * 1000;
  let cache = null;
  let stale = null;
  try {
    if (window.caches && window.isSecureContext !== false) cache = await window.caches.open(cacheName);
  } catch (_error) {
    cache = null;
  }
  if (cache) {
    try {
      const hit = await cache.match(url);
      if (hit) {
        const wrapped = await hit.json();
        if (wrapped && wrapped.data && Date.now() - Number(wrapped.savedAt || 0) < sevenDays) return wrapped.data;
        stale = wrapped?.data || null;
      }
    } catch (_error) {
      stale = null;
    }
  }
  try {
    const response = await fetch(url, { credentials: "omit" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!data || data.type !== "FeatureCollection" || !Array.isArray(data.features)) throw new Error("边界数据格式不正确");
    if (cache) {
      try {
        await cache.put(url, new Response(JSON.stringify({ savedAt: Date.now(), data }), {
          headers: { "content-type": "application/json" },
        }));
      } catch (_error) { /* 缓存配额不足不影响本次渲染 */ }
    }
    return data;
  } catch (error) {
    if (stale) return stale;
    throw error;
  }
}

function photoThumb(photo, index, host) {
  const button = h("button", {
    type: "button", class: "fp-photo-thumb is-loading", dataset: { photoIndex: String(index) },
    "aria-label": `查看旅拍：${photo.title || "未命名"}`,
  });
  const img = h("img", { alt: photo.title || "旅拍照片", loading: "lazy" });
  const placeholder = h("span", { class: "fp-photo-placeholder", "aria-hidden": "true" }, "旅拍");
  button.append(img, placeholder);
  Promise.resolve(host.getPhotoImage(photo, "thumb"))
    .then((dataUrl) => {
      if (!button.isConnected) return;
      img.src = dataUrl;
      button.classList.remove("is-loading", "is-error");
      button.classList.add("is-loaded");
    })
    .catch(() => {
      if (!button.isConnected) return;
      button.classList.remove("is-loading", "is-loaded");
      button.classList.add("is-error");
      placeholder.textContent = "这张暂时打不开";
    });
  return button;
}

export function mountFootprints(host) {
  return new FootprintsView(host);
}

class FootprintsView {
  constructor(host) {
    this.host = host;
    this.active = false;
    this.isDark = document.documentElement.dataset.theme === "dark";
    this.loaded = false;
    this.loading = false;
    this.data = null;
    this.photoById = new Map();
    this.selected = null;
    this.mode = "globe";
    this.modeChoice = "auto";
    this.mapView = null;
    this.globe = null;
    this.countriesData = null;
    this.admin1Data = null;
    this.globeAdmin1Promise = null;
    this.geoPromise = null;
    this.mapPromise = null;
    this.lastFrame = null;
    this.tileError = "";
    this.loadToken = 0;
    this.themeToken = 0;

    this.els = {
      pane: document.getElementById("pane-footprints"),
      summary: document.getElementById("footprints-summary"),
      stats: document.getElementById("footprints-stats"),
      play: document.getElementById("footprints-play-btn"),
      replay: document.getElementById("footprints-replay-btn"),
      speeds: document.getElementById("footprints-speed"),
      modeLabel: document.getElementById("footprints-mode-label"),
      modeSelect: document.getElementById("footprints-mode-select"),
      refresh: document.getElementById("footprints-refresh-btn"),
      notice: document.getElementById("footprints-notice"),
      noticeText: document.getElementById("footprints-notice-text"),
      retry: document.getElementById("footprints-retry-btn"),
      stage: document.getElementById("footprints-stage"),
      map: document.getElementById("footprints-map"),
      canvas: document.getElementById("footprints-globe"),
      loading: document.getElementById("footprints-loading"),
      empty: document.getElementById("footprints-empty"),
      viewStatus: document.getElementById("footprints-view-status"),
      playStatus: document.getElementById("footprints-play-status"),
      progressWrap: document.getElementById("footprints-progress-wrap"),
      progress: document.getElementById("footprints-progress"),
      progressLabel: document.getElementById("footprints-progress-label"),
      attribution: document.getElementById("footprints-attribution"),
      rotate: document.getElementById("footprints-rotate-btn"),
      reset: document.getElementById("footprints-reset-btn"),
      drawer: document.getElementById("footprints-drawer"),
    };
    this.engine = new PlaybackEngine({ route: [], onChange: (frame) => this.handleFrame(frame) });
    this.els.stage.dataset.mapMode = "globe";
    this.bindEvents();
    this.renderDrawer();
    this.updateControls(this.engine.frame());
  }

  bindEvents() {
    this.els.play.addEventListener("click", () => this.handlePlay());
    this.els.replay.addEventListener("click", () => this.handleReplay());
    this.els.refresh.addEventListener("click", () => void this.load({ force: true }));
    this.els.retry.addEventListener("click", () => {
      this.modeChoice = "auto";
      this.els.modeSelect.value = "auto";
      void this.load({ force: true });
    });
    this.els.speeds.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-speed]");
      if (!button) return;
      this.engine.setSpeed(button.dataset.speed);
    });
    this.els.modeSelect.addEventListener("change", () => {
      this.modeChoice = this.els.modeSelect.value === "globe" ? "globe" : "auto";
      this.engine.pause();
      void this.applyMode({ reason: "" }).catch((error) => this.showModeError(error));
    });
    this.els.rotate.addEventListener("click", () => {
      if (!this.globe) return;
      this.globe.setAutoRotate(!this.globe.autoRotate);
      this.updateRotateLabel();
    });
    this.els.reset.addEventListener("click", () => this.resetView());
    this.els.drawer.addEventListener("click", (event) => {
      const photoButton = event.target.closest("button[data-photo-index]");
      if (photoButton) {
        const list = this.selectedPhotos();
        this.host.openLightboxForList(list, Number(photoButton.dataset.photoIndex));
        return;
      }
      const action = event.target.closest("[data-fp-action]");
      if (!action) return;
      const kind = action.dataset.fpAction;
      if (kind === "city") this.selectCity(action.dataset.id, action.dataset.visitOrder);
      else if (kind === "country") this.selectCountry(action.dataset.id);
      else if (kind === "admin1") this.selectAdmin(action.dataset.id);
      else if (kind === "overview") this.selectOverview();
    });
  }

  setActive(active) {
    this.active = Boolean(active);
    if (this.active) {
      this.els.pane.dataset.active = "true";
      if (!this.loaded && !this.loading) void this.load();
      else if (this.loaded) {
        if (this.mapView) this.mapView.resize();
        if (this.globe) this.globe.setActive(true);
        if (this.mode === "tile" && this.mapView && this.mapView.isDark !== this.isDark) void this.switchTheme();
      }
    } else {
      delete this.els.pane.dataset.active;
      if (this.engine.status === "playing") this.engine.pause();
      this.mapView?.stop();
      this.globe?.setActive(false);
      if (this.mapView) this.mapView.resize();
    }
  }

  setTheme(isDark) {
    const dark = Boolean(isDark);
    if (this.isDark === dark && this.loaded) return;
    this.isDark = dark;
    this.globe?.setTheme(dark);
    if (this.active && this.mode === "tile" && this.mapView) void this.switchTheme();
  }

  async load({ force = false } = {}) {
    if (this.loading) return;
    if (this.loaded && !force) return;
    if (!force && !this.active) return;
    this.loading = true;
    const token = ++this.loadToken;
    this.clearNotice();
    this.setLoading(true);
    this.els.empty.hidden = true;
    let failed = false;
    try {
      const [data, photos] = await Promise.all([
        this.host.apiGet("footprints"),
        this.host.getPhotos({ force }),
      ]);
      if (token !== this.loadToken) return;
      if (!data || !Array.isArray(data.cities) || !Array.isArray(data.visits)
        || !Array.isArray(data.route) || !data.map) {
        throw new Error("足迹数据格式不正确");
      }
      this.data = data;
      this.photoById = new Map((photos || []).filter((photo) => photo?.id).map((photo) => [photo.id, photo]));
      this.loaded = true;
      this.selected = null;
      this.engine.setRoute(data.visits);
      this.els.modeLabel.hidden = !(data.map.base_url && !data.map.offline);
      this.els.modeSelect.value = this.modeChoice;
      this.renderStats();
      this.renderDrawer();
      this.els.empty.hidden = data.visits.length > 0;
      if (this.active) {
        await this.applyMode({ reason: "" });
      } else {
        this.ensureDataWarning();
      }
    } catch (error) {
      if (token !== this.loadToken) return;
      failed = true;
      this.showFatal(error);
    } finally {
      if (token === this.loadToken) {
        this.loading = false;
        if (!failed) this.setLoading(false);
      }
    }
  }

  setLoading(loading) {
    if (!this.els.loading) return;
    if (loading) {
      this.els.loading.replaceChildren(
        h("span", { class: "spinner", "aria-hidden": "true" }),
        h("span", { text: "正在找她走过的路…" }),
      );
      this.els.loading.classList.remove("state-card-error");
      this.els.loading.hidden = false;
    } else {
      this.els.loading.hidden = true;
    }
  }

  showFatal(error) {
    if (!this.els.loading) return;
    this.els.loading.replaceChildren(
      h("h3", { text: "足迹暂时打不开" }),
      h("p", { text: errorText(error) }),
      h("button", { type: "button", class: "btn btn-primary btn-small", text: "重试", onclick: () => void this.load({ force: true }) }),
    );
    this.els.loading.classList.add("state-card-error");
    this.els.loading.hidden = false;
  }

  showModeError(error) {
    this.engine.pause();
    this.showFatal(error);
  }

  renderStats() {
    const data = this.data;
    if (!data) return;
    const stats = data.stats || {};
    const visits = this.routeStops();
    this.els.stats.replaceChildren(
      h("span", { class: "stat-chip", text: `${stats.visits ?? visits.length} 站` }),
      h("span", { class: "stat-chip", text: `${stats.countries || 0} 国` }),
      h("span", { class: "stat-chip", text: `${stats.admin1 || 0} 省/州` }),
      h("span", { class: "stat-chip", text: `${stats.cities || 0} 城` }),
      h("span", { class: "stat-chip", text: `${stats.photos || 0} 张旅拍` }),
    );
    const uniqueCities = new Set(visits.map((visit) => visit.id)).size;
    this.els.summary.textContent = visits.length
      ? `从${visits[0].name}出发，她已经走过 ${visits.length} 站，到访 ${uniqueCities} 座城市。点地图上的亮点看旅拍。`
      : "她走过的地方，以及路上拍下的风景。";
  }

  clearNotice() {
    this.els.notice.hidden = true;
    this.els.noticeText.textContent = "";
    this.els.retry.hidden = true;
  }

  showNotice(text, { retry = false, error = false } = {}) {
    this.els.notice.hidden = false;
    this.els.noticeText.textContent = text;
    this.els.retry.hidden = !retry;
    this.els.notice.dataset.kind = error ? "error" : "info";
  }

  ensureDataWarning() {
    if (this.data?.warnings?.length) this.showNotice(this.data.warnings.join("；"));
  }

  async applyMode({ reason = "" } = {}) {
    const canTile = Boolean(this.data?.map?.base_url && !this.data.map.offline);
    this.els.modeLabel.hidden = !canTile;
    if (!canTile || this.modeChoice === "globe") {
      const offlineNotice = this.data?.map?.offline ? "当前为离线模式，使用本地 3D 地球视图。" : "";
      await this.showGlobe(reason || offlineNotice, Boolean(reason));
      return;
    }
    try {
      await this.showTile(reason);
    } catch (error) {
      await this.fallbackToGlobe(error);
    }
  }

  styleUrl() {
    return `${this.data.map.base_url}/styles/${this.isDark ? "dark" : "light"}.json`;
  }

  async loadMapLibre() {
    await loadStyle(new URL("./maplibre/maplibre-gl.css", ASSET_BASE).href, "data-wj-maplibre-css", "地图");
    await withTimeout(
      loadScript(new URL("./maplibre/maplibre-gl.js", ASSET_BASE).href, "data-wj-maplibre-js", () => Boolean(window.maplibregl), "地图"),
      12_000, "地图脚本加载超时",
    );
    return window.maplibregl;
  }

  async ensureGlobeResources() {
    if (this.geoPromise) return this.geoPromise;
    this.geoPromise = (async () => {
      await withTimeout(
        loadScript(new URL("./world-journey-geo.js", ASSET_BASE).href, "data-wj-geo-js", () => Boolean(window.WorldJourneyGeo), "本地地球"),
        10_000, "本地地球脚本加载超时",
      );
      const response = await fetch(new URL("./world-110m.topo.json", ASSET_BASE).href);
      if (!response.ok) throw new Error("本地地球边界读取失败");
      this.worldTopology = await response.json();
      const dashResponse = await fetch(new URL("./china-nine-dash-line.geojson", ASSET_BASE).href);
      this.dashLine = dashResponse.ok ? await dashResponse.json() : null;
      this.geoLib = window.WorldJourneyGeo;
      return { geoLib: this.geoLib, topology: this.worldTopology, dashLine: this.dashLine };
    })();
    return this.geoPromise;
  }

  async ensureGlobe() {
    const { geoLib, topology, dashLine } = await this.ensureGlobeResources();
    if (!this.globe) {
      const reducedMotion = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      this.globe = new LocalGlobe(this.els.canvas, geoLib, topology, {
        reducedMotion,
        getSelected: () => this.selected,
        onSelectCity: (id) => this.selectCity(id),
        onSelectCountry: (code) => this.selectCountry(code),
        onRotateState: () => this.updateRotateLabel(),
        onGesture: () => this.handleGlobeGesture(),
      }, dashLine);
      this.globe.setTheme(this.isDark);
    }
    return this.globe;
  }

  /**
   * 本地地球的省州边界随包提供，读取和解码放在国家底图显示之后异步进行；
   * 失败时只记录日志，国家与城市足迹照常显示。下次切回地球会重试。
   */
  ensureGlobeAdmin1(globe = this.globe) {
    if (!globe) return Promise.resolve();
    if (!this.globeAdmin1Promise) {
      this.globeAdmin1Promise = (async () => {
        const response = await fetch(new URL("./world-admin1.topo.json", ASSET_BASE).href);
        if (!response.ok) throw new Error(`本地省州边界读取失败（HTTP ${response.status}）`);
        const topology = await response.json();
        if (topology?.type !== "Topology" || !topology.objects?.admin1) throw new Error("本地省州边界格式不正确");
        const geoLib = this.geoLib || window.WorldJourneyGeo;
        if (!geoLib || typeof geoLib.topoFeature !== "function") throw new Error("本地省州边界解码器未就绪");
        return geoLib.topoFeature(topology, topology.objects.admin1);
      })();
    }
    return this.globeAdmin1Promise
      .then((collection) => { (this.globe || globe)?.setAdmin1(collection); })
      .catch((error) => {
        this.globeAdmin1Promise = null;
        console.warn("本地省州边界读取失败，继续显示国家与城市足迹：", errorText(error));
      });
  }

  updateRotateLabel() {
    const rotating = Boolean(this.globe?.autoRotate);
    this.els.rotate.hidden = !(this.mode === "globe");
    this.els.rotate.textContent = rotating ? "暂停自转" : "恢复自转";
    this.els.rotate.setAttribute("aria-pressed", rotating ? "true" : "false");
  }

  async showGlobe(reason = "", retry = false) {
    if (this.mapView) {
      this.mapView.destroy();
      this.mapView = null;
    }
    this.mode = "globe";
    this.els.stage.dataset.mapMode = "globe";
    this.els.map.hidden = true;
    this.els.canvas.hidden = false;
    this.els.rotate.hidden = false;
    this.els.attribution.textContent = "Natural Earth · 本地地球视图";
    const globe = await this.ensureGlobe();
    void this.ensureGlobeAdmin1(globe);
    globe.setTheme(this.isDark);
    globe.setData(this.data, this.engine.frame());
    globe.setActive(this.active);
    if (this.engine.frame().status === "playing" && globe.autoRotate) globe.setAutoRotate(false);
    this.updateRotateLabel();
    this.renderDrawer();
    if (reason) this.showNotice(reason, { retry });
    else this.ensureDataWarning();
    this.updateViewStatus(this.engine.frame());
    this.setLoading(false);
  }

  async showTile(reason = "") {
    this.clearNotice();
    const base = this.data.map.base_url;
    const styleUrl = this.styleUrl();
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2");
    if (!gl) throw new Error("浏览器没有可用的 WebGL2");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    const [maplibregl, style, countries] = await Promise.all([
      this.loadMapLibre(), preflightStyle(styleUrl), fetchGeo(`${base}/boundaries/countries.geojson`),
    ]);
    if (!style) throw new Error("地图样式为空");
    this.countriesData = countries;
    this.globe?.setActive(false);
    this.els.canvas.hidden = true;
    this.els.map.hidden = false;
    if (this.mapView) {
      this.mapView.destroy();
      this.mapView = null;
    }
    try {
      const view = new TileFootprintsMap({
        maplibregl, container: this.els.map, baseUrl: base, styleUrl, isDark: this.isDark,
        data: this.data, countries,
        onSelectCity: (id) => this.selectCity(id),
        onSelectCountry: (code) => this.selectCountry(code),
        onSelectAdmin: (code) => this.selectAdmin(code),
        onGesture: () => this.handleMapGesture(),
        onFatal: (error) => void this.fallbackToGlobe(error),
        onZoom: (zoom) => this.onMapZoom(zoom),
      });
      await view.init();
      this.mapView = view;
      this.mode = "tile";
      this.els.stage.dataset.mapMode = "tile";
      this.els.rotate.hidden = true;
      this.els.attribution.textContent = "Protomaps © OpenStreetMap contributors";
      this.setLoading(false);
      this.mapView.setData(this.data, this.engine.frame());
      this.mapView.setFrame(this.engine.frame());
      this.mapView.resize();
      this.renderDrawer();
      if (this.data.warnings?.length) this.showNotice(this.data.warnings.join("；"));
      this.updateViewStatus(this.engine.frame());
      void this.loadAdmin1();
    } catch (error) {
      this.mapView?.destroy();
      this.mapView = null;
      throw error;
    }
  }

  async fallbackToGlobe(error) {
    if (!this.data) return;
    this.modeChoice = "auto";
    this.els.modeSelect.value = "auto";
    this.mapView?.destroy();
    this.mapView = null;
    try {
      await this.showGlobe("瓦片地图暂时不可用，已切换本地地球视图", true);
    } catch (fallbackError) {
      this.showFatal(fallbackError);
    }
    console.warn("足迹瓦片视图不可用，已切换本地地球：", errorText(error));
  }

  async loadAdmin1() {
    try {
      const collection = await fetchGeo(`${this.data.map.base_url}/boundaries/admin1.geojson`);
      this.admin1Data = collection;
      if (this.mapView && this.mode === "tile") this.mapView.setAdmin1(collection);
      if (this.selected) this.renderDrawer();
    } catch (_error) {
      if (this.mode === "tile") this.showNotice("一级行政区边界暂时没读到，国家与城市足迹仍可查看。");
    }
  }

  async switchTheme() {
    if (!this.mapView || this.mode !== "tile") return;
    const token = ++this.themeToken;
    const previousDark = !this.isDark;
    try {
      await preflightStyle(this.styleUrl());
      if (token !== this.themeToken || !this.mapView) return;
      await this.mapView.switchStyle(this.styleUrl(), this.isDark);
    } catch (_error) {
      if (previousDark !== this.isDark) {
        await this.fallbackToGlobe(new Error("切换主题后的地图样式不可用"));
      }
    }
  }

  handleFrame(frame) {
    this.lastFrame = frame;
    if (this.mode === "tile" && this.mapView) this.mapView.setFrame(frame);
    else if (this.globe) this.globe.setFrame(frame);
    this.updateControls(frame);
    this.updateViewStatus(frame);
  }

  updateControls(frame) {
    const count = this.routeStops().length;
    this.els.play.disabled = count === 0;
    this.els.replay.disabled = count < 2;
    const playText = frame.status === "playing" ? "暂停" : frame.status === "paused" ? "继续" : frame.status === "done" ? "再播一次" : "播放";
    if (this.els.play.textContent !== playText) this.els.play.textContent = playText;
    const pressed = frame.status === "playing" ? "true" : "false";
    if (this.els.play.getAttribute("aria-pressed") !== pressed) this.els.play.setAttribute("aria-pressed", pressed);
    for (const button of this.els.speeds.querySelectorAll("button[data-speed]")) {
      const value = button.dataset.speed === frame.speed ? "true" : "false";
      if (button.getAttribute("aria-pressed") !== value) button.setAttribute("aria-pressed", value);
    }
    this.els.progressWrap.hidden = frame.status === "idle" || count === 0;
    this.els.playStatus.hidden = frame.status === "idle" || count === 0;
    if (frame.status === "idle") return;
    const max = Math.max(1, frame.stationCount - 1);
    if (Number(this.els.progress.max) !== max) this.els.progress.max = max;
    const value = frame.status === "done" ? frame.stationCount - 1 : clamp(frame.cursor + frame.progress, 0, frame.stationCount - 1);
    if (Math.abs(Number(this.els.progress.value) - value) > 0.0001) this.els.progress.value = value;
    let progressLabel = "";
    let playStatus = "";
    if (frame.status === "done") {
      progressLabel = `已走完 ${frame.stationCount} 站`;
      playStatus = "足迹播放完成";
    } else if (frame.leg) {
      const state = frame.status === "playing" ? "正在播放" : "已暂停";
      progressLabel = `第 ${frame.cursor + 1} / ${frame.stationCount} 站 · ${frame.leg.from.name} → ${frame.leg.to.name}`;
      playStatus = `${state} · 第 ${frame.cursor + 1} / ${frame.stationCount} 站`;
    }
    // 进度条的数值可以逐帧更新，长文本只在切站或开始/暂停时写入，减少无关的回流。
    if (progressLabel && this.els.progressLabel.textContent !== progressLabel) this.els.progressLabel.textContent = progressLabel;
    if (playStatus && this.els.playStatus.textContent !== playStatus) this.els.playStatus.textContent = playStatus;
  }

  updateViewStatus(frame) {
    if (!this.data) return;
    if (frame.status !== "idle" && frame.status !== "done") return;
    if (this.mode === "tile" && this.mapView) this.onMapZoom(frame.status === "done" ? 6.5 : this.mapView.map.getZoom());
    else this.els.viewStatus.textContent = "本地 3D 地球 · 点亮国家与省州，点击亮点看旅拍";
  }

  onMapZoom(zoom) {
    if (this.engine.frame().status !== "idle") return;
    if (zoom >= 6) this.els.viewStatus.textContent = "城市视图 · 点击定位点看旅拍";
    else if (zoom >= 3) this.els.viewStatus.textContent = "省 / 州视图 · 点击定位点看旅拍";
    else this.els.viewStatus.textContent = "全球视图 · 国家点亮";
  }

  handlePlay() {
    const count = this.routeStops().length;
    if (!count) return;
    if (count === 1) {
      this.engine.pause();
      const city = this.routeStops()[0];
      this.selectCity(city.id);
      this.showNotice(`已经走完这段旅程，目前只有${city.name}这一站。`);
      return;
    }
    if (this.engine.status === "playing") this.engine.pause();
    else {
      if (this.mode === "globe" && this.globe?.autoRotate) this.globe.setAutoRotate(false);
      this.engine.play();
    }
  }

  handleReplay() {
    if (this.routeStops().length < 2) return;
    this.selected = null;
    this.renderDrawer();
    this.engine.replay();
  }

  handleMapGesture() {
    if (this.engine.status === "playing") {
      if (this.mapView) this.mapView.skipNextCamera = true;
      this.engine.pause();
    }
  }

  handleGlobeGesture() {
    if (this.engine.status === "playing") this.engine.pause();
  }

  resetView() {
    if (this.engine.status === "playing") this.engine.pause();
    if (this.mode === "tile" && this.mapView) this.mapView.resetView();
    else this.globe?.resetView();
  }

  countryFeatures() {
    return this.countriesData?.features || this.globe?.countries?.features || [];
  }

  countryName(code) {
    const feature = this.countryFeatures().find((item) => String(item.properties?.iso_a2 || "").toUpperCase() === code);
    return feature?.properties?.name_zh || feature?.properties?.name_en || code || "未知国家";
  }

  adminName(code) {
    const key = String(code || "").toUpperCase();
    const feature = this.admin1Data?.features?.find((item) => item.properties?.iso_3166_2 === code)
      || this.globe?.admin1ByCode.get(key)?.[0];
    return feature?.properties?.name_zh
      || this.data?.cities?.find((city) => city.admin1 === code)?.admin1_name
      || code;
  }

  routeStops() { return this.data?.visits || this.data?.cities || []; }

  cityById(id) { return this.data?.cities?.find((city) => city.id === id) || null; }

  visitsForCity(id) { return this.routeStops().filter((visit) => visit.id === id); }

  visitById(visitId) { return this.routeStops().find((visit) => visit.visit_id === visitId) || null; }

  visitForCity(id, visitOrder = null) {
    const visits = this.visitsForCity(id);
    if (!visits.length) return null;
    if (visitOrder !== null && visitOrder !== undefined && visitOrder !== "") {
      const exact = visits.find((visit) => Number(visit.visit_order) === Number(visitOrder));
      if (exact) return exact;
    }
    // 从地图定位点进入同城详情时，默认看最近一次到访。
    return visits[visits.length - 1];
  }

  pauseForSelection() {
    if (this.engine.status === "playing") this.engine.pause();
  }

  selectCity(id, visitOrder = null) {
    const city = this.cityById(id);
    if (!city) return;
    const visit = this.visitForCity(id, visitOrder);
    this.pauseForSelection();
    this.selected = { type: "city", id, visitId: visit?.visit_id || "" };
    this.renderDrawer();
    if (this.mode === "tile" && this.mapView) {
      this.mapView.playbackBase = { cursor: this.engine.frame().cursor, view: this.mapView.cityView(city) };
      this.mapView.focusCity(city);
    } else {
      this.globe?.focusCity(city);
    }
  }

  selectCountry(code) {
    const normalized = String(code || "").toUpperCase();
    const cities = this.data?.cities.filter((city) => city.country === normalized) || [];
    if (!cities.length) return;
    this.pauseForSelection();
    this.selected = { type: "country", id: normalized };
    this.renderDrawer();
    if (this.mode === "tile" && this.mapView) this.mapView.focusCountry(normalized);
    else this.globe?.focusCountry(cities);
  }

  selectAdmin(code) {
    const cities = this.data?.cities.filter((city) => city.admin1 === code) || [];
    if (!cities.length) return;
    this.pauseForSelection();
    this.selected = { type: "admin1", id: code };
    this.renderDrawer();
    if (this.mode === "tile" && this.mapView) this.mapView.focusAdmin(code);
    else this.globe?.focusCountry(cities);
  }

  selectOverview() {
    this.selected = null;
    this.renderDrawer();
  }

  selectedCities() {
    if (!this.selected) return [];
    if (this.selected.type === "city") {
      const visit = this.selected.visitId
        ? this.visitById(this.selected.visitId)
        : this.visitForCity(this.selected.id);
      return visit ? [visit] : [];
    }
    return this.routeStops().filter((city) => this.selected.type === "country"
      ? city.country === this.selected.id
      : city.admin1 === this.selected.id);
  }

  selectedPhotos(cities = this.selectedCities()) {
    const ids = [];
    for (const city of cities) for (const id of city.photo_ids || []) if (!ids.includes(id)) ids.push(id);
    return ids.map((id) => this.photoById.get(id)).filter(Boolean);
  }

  renderDrawer() {
    const drawer = this.els.drawer;
    if (!this.data) {
      drawer.replaceChildren(h("div", { class: "fp-drawer-empty", text: "足迹会在这里按国家整理。" }));
      return;
    }
    const cities = this.data.cities || [];
    if (!cities.length) {
      drawer.replaceChildren(
        h("div", { class: "fp-drawer-empty" },
          h("strong", { text: "还没有足迹" }),
          h("span", { text: "她第一次出门后，城市、日记与旅拍会在这里连起来。" }),
        ),
      );
      return;
    }
    if (!this.selected) {
      drawer.replaceChildren(this.renderOverview());
      return;
    }
    if (this.selected.type === "city") {
      const visit = this.selected.visitId
        ? this.visitById(this.selected.visitId)
        : this.visitForCity(this.selected.id);
      if (!visit) { this.selected = null; drawer.replaceChildren(this.renderOverview()); return; }
      drawer.replaceChildren(this.renderCityDetail(visit));
      return;
    }
    const selectedCities = this.selectedCities();
    if (this.selected.type === "country") drawer.replaceChildren(this.renderRegionDetail(
      this.countryName(this.selected.id), "国家", selectedCities,
    ));
    else drawer.replaceChildren(this.renderRegionDetail(this.adminName(this.selected.id), "省 / 州", selectedCities));
  }

  renderOverview() {
    const data = this.data;
    const visits = this.routeStops();
    const groups = new Map();
    for (const visit of visits) {
      const code = visit.country || "??";
      if (!groups.has(code)) groups.set(code, []);
      groups.get(code).push(visit);
    }
    const children = [
      h("div", { class: "fp-drawer-head" },
        h("p", { class: "fp-kicker", text: "旅程总览" }),
        h("h3", { text: `去过 ${data.stats.countries} 个国家` }),
        h("p", { class: "fp-drawer-sub", text: `点亮 ${data.stats.admin1} 个省 / 州，留下 ${visits.length} 次到访（${data.stats.cities} 座城市）。` }),
      ),
    ];
    for (const [code, cities] of groups) {
      const photoCount = cities.reduce((sum, city) => sum + (city.photo_count || 0), 0);
      const uniqueCount = new Set(cities.map((city) => city.id)).size;
      const cityCount = cities.length > uniqueCount ? `${uniqueCount} 城 · ${cities.length} 站` : `${uniqueCount} 城`;
      children.push(h("section", { class: "fp-country-group" },
        h("button", {
          type: "button", class: "fp-country-heading", dataset: { fpAction: "country", id: code },
          "aria-label": `查看${this.countryName(code)}的足迹`,
        },
        h("span", { text: this.countryName(code) }),
        h("span", { class: "fp-group-count", text: `${cityCount}${photoCount ? ` · ${photoCount} 张旅拍` : ""}` }),
        ),
        h("div", { class: "fp-city-list" }, cities.map((city) => {
          const placeTag = city.is_home ? (city.visit_order === 0 ? "出发地" : "回家") : (city.is_here ? "现在这里" : "");
          const tags = [city.admin1_name || city.region || city.country, placeTag, city.is_revisit ? "重访" : ""].filter(Boolean);
          const date = city.visit_date ? String(city.visit_date).slice(5) : "";
          const activity = city.photo_count ? `${city.photo_count} 张` : (city.diary_count ? `${city.diary_count} 篇日记` : "到访");
          return h("button", {
            type: "button", class: "fp-city-row",
            dataset: { fpAction: "city", id: city.id, visitOrder: String(city.visit_order) },
          },
          h("span", { class: "fp-city-order", text: String((city.visit_order || 0) + 1).padStart(2, "0") }),
          h("span", { class: "fp-city-row-main" },
            h("strong", { text: city.name }),
            h("small", { text: tags.join(" · ") }),
          ),
          h("span", { class: "fp-city-row-meta", text: [date, activity].filter(Boolean).join(" · ") }),
          );
        })),
      ));
    }
    return h("div", { class: "fp-drawer-content" }, children);
  }

  renderCityDetail(city) {
    const country = this.countryName(city.country);
    const photos = this.selectedPhotos([city]);
    const cityVisits = this.visitsForCity(city.id).length;
    const children = [
      h("div", { class: "fp-drawer-head" },
        h("button", { type: "button", class: "fp-back-btn", dataset: { fpAction: "overview" }, text: "‹ 全部足迹" }),
        h("p", { class: "fp-kicker", text: `第 ${(city.visit_order || 0) + 1} 站${city.is_revisit ? " · 重访" : ""}` }),
        h("h3", { text: city.name }),
        h("p", {
          class: "fp-drawer-sub",
          text: `${city.admin1_name || city.region || ""} · ${country}${city.visit_date ? ` · 到访 ${city.visit_date}` : ""}${cityVisits > 1 ? ` · 共到访 ${cityVisits} 次` : ""}`,
        }),
        h("div", { class: "fp-detail-chips" },
          h("span", { class: "stat-chip", text: `${city.photo_count || 0} 张旅拍` }),
          h("span", { class: "stat-chip", text: `${city.diary_count || 0} 篇日记` }),
          city.last_date ? h("span", { class: "stat-chip", text: `最近 ${city.last_date}` }) : null,
        ),
      ),
    ];
    children.push(this.renderPhotos(photos, `这一次到访还没有${city.name}的旅拍。`));
    return h("div", { class: "fp-drawer-content" }, children);
  }

  renderRegionDetail(name, kicker, cities) {
    const photos = this.selectedPhotos(cities);
    const names = [...new Set(cities.map((city) => city.name))];
    const visitCount = cities.length > names.length ? ` · ${cities.length} 站` : "";
    const children = [
      h("div", { class: "fp-drawer-head" },
        h("button", { type: "button", class: "fp-back-btn", dataset: { fpAction: "overview" }, text: "‹ 全部足迹" }),
        h("p", { class: "fp-kicker", text: `${kicker} · ${names.length} 座城市${visitCount}` }),
        h("h3", { text: name }),
        h("p", { class: "fp-drawer-sub", text: `到访 ${names.join("、")}` }),
      ),
    ];
    children.push(h("div", { class: "fp-region-cities" }, cities.map((city) => h("button", {
      type: "button", class: "fp-mini-city",
      dataset: { fpAction: "city", id: city.id, visitOrder: String(city.visit_order ?? "") },
    }, h("strong", { text: city.is_revisit ? `${city.name} · 重访` : city.name }),
    h("small", { text: `${city.photo_count || 0} 张旅拍 · ${city.diary_count || 0} 篇日记${city.visit_date ? ` · ${String(city.visit_date).slice(5)}` : ""}` })))));
    children.push(this.renderPhotos(photos, "这一带还没有旅拍。"));
    return h("div", { class: "fp-drawer-content" }, children);
  }

  renderPhotos(photos, emptyText) {
    if (!photos.length) return h("p", { class: "fp-drawer-empty", text: emptyText });
    return h("div", { class: "fp-photo-section" },
      h("div", { class: "fp-section-title" }, h("span", { text: "此地的旅拍" }), h("small", { text: `点击看大图 · 共 ${photos.length} 张` })),
      h("div", { class: "fp-photo-grid" }, photos.map((photo, index) => photoThumb(photo, index, this.host))),
    );
  }
}
