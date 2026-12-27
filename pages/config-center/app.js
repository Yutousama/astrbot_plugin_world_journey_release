'use strict';

import { mountFootprints } from "./footprints.js";

(async () => {
  const bridge = window.AstrBotPluginView || window.AstrBotPluginPage;

  const $ = (id) => document.getElementById(id);
  const els = {
    heroLogo: $("hero-logo"),
    pageTitle: $("page-title"),
    tablist: $("tablist"),
    panes: $("panes"),
    tabButtons: {
      diary: $("tab-diary"),
      photos: $("tab-photos"),
      footprints: $("tab-footprints"),
      config: $("tab-config"),
    },
    tabPanels: {
      diary: $("pane-diary"),
      photos: $("pane-photos"),
      footprints: $("pane-footprints"),
      config: $("pane-config"),
    },
    diarySummary: $("diary-summary"),
    calendarTitle: $("calendar-title"),
    calendarGrid: $("calendar-grid"),
    calendarPrevBtn: $("calendar-prev-btn"),
    calendarNextBtn: $("calendar-next-btn"),
    calendarLatestBtn: $("calendar-latest-btn"),
    diaryReader: $("diary-reader"),
    diaryRefreshBtn: $("diary-refresh-btn"),
    photosSummary: $("photos-summary"),
    photosStats: $("photos-stats"),
    photosRefreshBtn: $("photos-refresh-btn"),
    photosState: $("photos-state"),
    photosGrid: $("photos-grid"),
    configError: $("config-error"),
    configErrorMessage: $("config-error-message"),
    configRetryBtn: $("config-retry-btn"),
    lightbox: $("lightbox"),
    lightboxBackdrop: $("lightbox-backdrop"),
    lightboxClose: $("lightbox-close"),
    lightboxPrev: $("lightbox-prev"),
    lightboxNext: $("lightbox-next"),
    lightboxImage: $("lightbox-image"),
    lightboxLoading: $("lightbox-loading"),
    lightboxError: $("lightbox-error"),
    lightboxTitle: $("lightbox-title"),
    lightboxMeta: $("lightbox-meta"),
    lightboxSpot: $("lightbox-spot"),
    lightboxPrompt: $("lightbox-prompt"),
    lightboxCounter: $("lightbox-counter"),
    refreshBtn: $("refresh-btn"),
    notice: $("notice"),
    noticeText: $("notice-text"),
    noticeClose: $("notice-close"),
    fatal: $("fatal"),
    fatalMessage: $("fatal-message"),
    fatalRetry: $("fatal-retry"),
    workspace: $("workspace"),
    search: $("search-input"),
    typeFilter: $("type-filter"),
    nav: $("group-nav"),
    loading: $("loading-state"),
    form: $("form"),
    saveBar: $("save-bar"),
    dirtySummary: $("dirty-summary"),
    resetAllBtn: $("reset-all-btn"),
    saveBtn: $("save-btn"),
  };

  const state = {
    activeTab: "diary",
    configLoading: false,
    diary: {
      loaded: false,
      loading: false,
      entries: [],
      selectedDate: "",
      month: "",
      error: "",
    },
    photos: {
      loaded: false,
      loading: false,
      items: [],
      error: "",
      thumbCache: new Map(),
      fullCache: new Map(),
      lightboxIndex: -1,
      lightboxItems: [],
      lightboxToken: 0,
      lastFocused: null,
      observer: null,
    },
    snapshot: null,
    fields: new Map(),
    values: new Map(),
    baselines: new Map(),
    errors: new Map(),
    clearSecrets: new Set(),
    fieldRoots: new Map(),
    uploading: new Set(),
    activeGroup: "",
    search: "",
    typeFilter: "all",
    saving: false,
    noticeTimer: 0,
    refreshTimer: 0,
    refreshArmed: false,
  };
  let footprintsView = null;

  const FIELD_RESET_LABEL = "撤销";

  function h(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs || {})) {
      if (value === undefined || value === null || value === false) continue;
      if (name === "class") node.className = value;
      else if (name === "text") node.textContent = value;
      else if (name === "dataset") Object.assign(node.dataset, value);
      else if (name.startsWith("on") && typeof value === "function") {
        node.addEventListener(name.slice(2), value);
      } else if (
        name === "checked" ||
        name === "disabled" ||
        name === "selected" ||
        name === "value" ||
        name === "hidden"
      ) {
        node[name] = value;
      } else {
        node.setAttribute(name, value === true ? "" : String(value));
      }
    }
    for (const child of children.flat()) {
      if (child === undefined || child === null || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function errorMessage(error) {
    const message = error && error.message ? String(error.message) : String(error || "未知错误");
    return message.length > 400 ? `${message.slice(0, 400)}…` : message;
  }

  function fieldId(key) {
    return `cfg-${String(key).replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  }

  function cloneUi(value) {
    return Array.isArray(value) ? value.slice() : value;
  }

  function formatNumber(value) {
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    if (value === null || value === undefined) return "";
    return String(value);
  }

  function ensureArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function controlCategory(field) {
    switch (field.control) {
      case "switch":
        return "switch";
      case "number":
        return "number";
      case "select":
        return "select";
      case "list":
      case "multiselect":
        return "list";
      case "files":
        return "files";
      case "secret":
        return "secret";
      default:
        return "text";
    }
  }

  function initialUiValue(field) {
    if (field.secret) return "";
    if (field.control === "switch") return Boolean(field.value);
    if (field.control === "number") return formatNumber(field.value);
    if (
      field.control === "list" ||
      field.control === "multiselect" ||
      field.control === "files"
    ) {
      return ensureArray(field.value).slice();
    }
    if (field.control === "json") {
      const text = JSON.stringify(field.value === undefined ? null : field.value, null, 2);
      return text === undefined ? "" : text;
    }
    return field.value === null || field.value === undefined ? "" : String(field.value);
  }

  function isFilterActive() {
    return Boolean(state.search.trim()) || state.typeFilter !== "all";
  }

  const TYPE_LABELS = {
    all: "全部类型",
    switch: "开关",
    number: "数字",
    text: "文本",
    select: "下拉",
    list: "列表",
    files: "文件",
    secret: "密钥",
  };

  function matchesFilter(field) {
    if (state.typeFilter !== "all" && controlCategory(field) !== state.typeFilter) return false;
    const query = state.search.trim().toLowerCase();
    if (!query) return true;
    const haystack = [
      field.label,
      field.key,
      field.hint,
      ...(Array.isArray(field.options) ? field.options.map(String) : []),
      ...(Array.isArray(field.labels) ? field.labels : []),
      ...(Array.isArray(field.suggestions) ? field.suggestions : []),
    ]
      .join("\n")
      .toLowerCase();
    return haystack.includes(query);
  }

  function setSnapshot(snapshot) {
    state.snapshot = snapshot;
    state.fields.clear();
    state.values.clear();
    state.baselines.clear();
    state.errors.clear();
    state.clearSecrets.clear();
    state.uploading.clear();
    for (const group of snapshot.groups) {
      for (const rawField of group.fields) {
        const field = { ...rawField, groupId: group.id, groupTitle: group.title };
        state.fields.set(field.key, field);
        const initial = initialUiValue(field);
        state.baselines.set(field.key, cloneUi(initial));
        state.values.set(field.key, cloneUi(initial));
      }
    }
    if (!snapshot.groups.some((group) => group.id === state.activeGroup)) {
      state.activeGroup = snapshot.groups.length ? snapshot.groups[0].id : "";
    }
  }

  function validateSnapshot(snapshot) {
    if (
      !snapshot ||
      typeof snapshot !== "object" ||
      typeof snapshot.revision !== "string" ||
      !Array.isArray(snapshot.groups)
    ) {
      throw new Error("配置接口返回的数据格式不正确");
    }
  }

  // ---------- 提示与状态 ----------

  function showNotice(message, kind = "info") {
    window.clearTimeout(state.noticeTimer);
    els.notice.hidden = false;
    els.notice.className = `notice notice-${kind}`;
    els.noticeText.textContent = message;
    if (kind === "success" || kind === "info") {
      state.noticeTimer = window.setTimeout(
        () => {
          els.notice.hidden = true;
        },
        kind === "success" ? 8000 : 4500,
      );
    }
  }

  function hideNotice() {
    window.clearTimeout(state.noticeTimer);
    els.notice.hidden = true;
  }

  function showFatal(message) {
    els.fatal.hidden = false;
    els.fatalMessage.textContent = message;
    if (els.tablist) els.tablist.hidden = true;
    if (els.panes) els.panes.hidden = true;
    els.workspace.hidden = true;
    els.saveBar.hidden = true;
    els.loading.hidden = true;
  }

  function applyContext(context) {
    if (!context) return;
    document.documentElement.dataset.theme = context.isDark ? "dark" : "light";
    const style = window.getComputedStyle(document.documentElement);
    const hasTokens = style.getPropertyValue("--astrbot-color-background").trim() !== "";
    document.documentElement.classList.toggle("no-host-tokens", !hasTokens);
    const displayName =
      typeof context.displayName === "string" ? context.displayName.trim() : "";
    if (displayName) {
      if (els.pageTitle) els.pageTitle.textContent = displayName;
      if (els.heroLogo) els.heroLogo.alt = displayName;
      document.title = displayName;
    } else if (typeof context.pageTitle === "string" && context.pageTitle) {
      document.title = context.pageTitle;
    }
    if (footprintsView) footprintsView.setTheme(Boolean(context.isDark));
  }

  // ---------- 顶部标签 ----------

  const TAB_ORDER = ["diary", "photos", "footprints", "config"];

  function setActiveTab(tab, { focus = false } = {}) {
    if (!TAB_ORDER.includes(tab) || state.saving) return;
    if (state.activeTab === tab) {
      if (focus && els.tabButtons[tab]) els.tabButtons[tab].focus({ preventScroll: true });
      return;
    }
    closeLightbox();
    disarmRefresh();
    state.activeTab = tab;
    for (const name of TAB_ORDER) {
      const selected = name === tab;
      const button = els.tabButtons[name];
      const panel = els.tabPanels[name];
      if (button) {
        button.setAttribute("aria-selected", selected ? "true" : "false");
        button.tabIndex = selected ? 0 : -1;
      }
      if (panel) panel.hidden = !selected;
    }
    if (focus && els.tabButtons[tab]) els.tabButtons[tab].focus({ preventScroll: true });
    if (tab === "diary") ensureDiaryLoaded();
    else if (tab === "photos") ensurePhotosLoaded();
    else if (tab === "footprints") {
      /* 足迹模块按标签激活状态按需加载，首屏不请求地图或边界。 */
    } else ensureConfigLoaded();
    if (footprintsView) footprintsView.setActive(tab === "footprints");
  }

  function handleTabKeydown(event) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    if (state.saving) return;
    event.preventDefault();
    const current = TAB_ORDER.indexOf(state.activeTab);
    let next = current;
    if (event.key === "ArrowLeft") next = (current + TAB_ORDER.length - 1) % TAB_ORDER.length;
    else if (event.key === "ArrowRight") next = (current + 1) % TAB_ORDER.length;
    else if (event.key === "Home") next = 0;
    else next = TAB_ORDER.length - 1;
    setActiveTab(TAB_ORDER[next], { focus: true });
  }

  async function loadBranding() {
    if (!els.heroLogo) return;
    try {
      const payload = await bridge.apiGet("branding");
      const src = payload && typeof payload.logo_data_url === "string" ? payload.logo_data_url : "";
      if (!/^data:image\//.test(src)) return;
      els.heroLogo.src = src;
      els.heroLogo.hidden = false;
    } catch (_error) {
      /* 图标加载失败不影响日记、旅拍和配置功能 */
    }
  }

  // ---------- 日记 ----------

  function diaryDateParts(dateKey) {
    const text = String(dateKey || "");
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (!match) {
      return { year: text.slice(0, 4), monthNumber: 0, month: text.slice(5, 7), day: text.slice(8, 10) || text, weekday: "" };
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day);
    const weekdays = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
    return {
      year: String(year),
      monthNumber: month,
      month: match[2],
      day: match[3],
      weekday: Number.isNaN(date.getTime()) ? "" : weekdays[date.getDay()],
    };
  }

  function diaryFullDate(dateKey) {
    const parts = diaryDateParts(dateKey);
    return parts.monthNumber ? `${parts.year}年${parts.monthNumber}月${Number(parts.day)}日` : String(dateKey || "");
  }

  function diaryShortDate(dateKey) {
    const parts = diaryDateParts(dateKey);
    return parts.monthNumber ? `${parts.monthNumber}月${Number(parts.day)}日` : String(dateKey || "");
  }

  function todayLocalDateKey() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }

  function isValidDiaryMonth(monthKey) {
    return /^\d{4}-(?:0[1-9]|1[0-2])$/.test(String(monthKey || ""));
  }

  function shiftDiaryMonth(monthKey, delta) {
    const match = /^(\d{4})-(\d{2})$/.exec(String(monthKey || ""));
    if (!match) return "";
    const date = new Date(Number(match[1]), Number(match[2]) - 1 + delta, 1);
    if (Number.isNaN(date.getTime())) return "";
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  }

  function diaryMonthLabel(monthKey) {
    const match = /^(\d{4})-(\d{2})$/.exec(String(monthKey || ""));
    return match ? `${match[1]}年${Number(match[2])}月` : "日记月历";
  }

  function diaryEntriesForMonth(monthKey) {
    return state.diary.entries.filter((entry) => entry.date.slice(0, 7) === monthKey);
  }

  function diaryPhotosForDate(dateKey) {
    return state.photos.items.filter((photo) => photo.date === dateKey);
  }

  function syncDiarySelectionAfterLoad() {
    if (!isValidDiaryMonth(state.diary.month)) {
      state.diary.month = (
        state.diary.selectedDate ||
        state.diary.entries[0]?.date ||
        todayLocalDateKey()
      ).slice(0, 7);
      if (!isValidDiaryMonth(state.diary.month)) {
        state.diary.month = todayLocalDateKey().slice(0, 7);
      }
    }
    if (state.diary.selectedDate) {
      if (state.diary.selectedDate.slice(0, 7) !== state.diary.month) {
        state.diary.month = state.diary.selectedDate.slice(0, 7);
      }
      return;
    }
    const inMonth = state.diary.entries.find((entry) => entry.date.slice(0, 7) === state.diary.month);
    if (inMonth) state.diary.selectedDate = inMonth.date;
  }

  function selectCalendarDate(dateKey) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || ""))) return;
    state.diary.selectedDate = dateKey;
    state.diary.month = dateKey.slice(0, 7);
    renderDiary();
    const narrow = typeof window.matchMedia === "function" && window.matchMedia("(max-width: 920px)").matches;
    if (narrow) {
      window.requestAnimationFrame(() => els.diaryReader.scrollIntoView({ block: "start", behavior: "smooth" }));
    } else {
      window.requestAnimationFrame(() => {
        const button = els.calendarGrid.querySelector(`.calendar-day[data-date="${dateKey}"]`);
        if (button) button.focus({ preventScroll: true });
      });
    }
  }

  function changeDiaryMonth(delta) {
    if (state.diary.loading) return;
    const currentMonth = isValidDiaryMonth(state.diary.month)
      ? state.diary.month
      : todayLocalDateKey().slice(0, 7);
    const nextMonth = shiftDiaryMonth(currentMonth, delta);
    if (!nextMonth) return;
    state.diary.month = nextMonth;
    const inMonth = diaryEntriesForMonth(nextMonth);
    state.diary.selectedDate = inMonth.length ? inMonth[0].date : "";
    renderDiary();
  }

  function goToLatestDiary() {
    if (!state.diary.entries.length) return;
    const latest = state.diary.entries[0];
    state.diary.month = latest.date.slice(0, 7);
    state.diary.selectedDate = latest.date;
    renderDiary();
  }

  function updateDiaryControls() {
    if (els.diaryRefreshBtn) els.diaryRefreshBtn.disabled = state.diary.loading;
    if (els.calendarPrevBtn) els.calendarPrevBtn.disabled = state.diary.loading;
    if (els.calendarNextBtn) els.calendarNextBtn.disabled = state.diary.loading;
    if (els.calendarLatestBtn) {
      els.calendarLatestBtn.disabled = state.diary.loading || !state.diary.entries.length;
    }
  }

  function diaryErrorCard() {
    const retry = h("button", {
      type: "button",
      class: "btn btn-primary",
      text: "重试",
      onclick: () => void loadDiary({ force: true }),
    });
    return h(
      "div",
      { class: "state-card state-card-error" },
      h("h2", { text: "日记暂时打不开" }),
      h("p", { text: state.diary.error || "请稍后再试。" }),
      retry,
    );
  }

  function renderDiarySummary() {
    if (!els.diarySummary) return;
    if (state.diary.loading && !state.diary.entries.length) {
      els.diarySummary.textContent = "正在翻她的日记…";
      return;
    }
    if (state.diary.error && !state.diary.entries.length) {
      els.diarySummary.textContent = "日记暂时打不开。";
      return;
    }
    if (!state.diary.entries.length) {
      els.diarySummary.textContent = "还没有日记。";
      return;
    }
    const cities = new Set(state.diary.entries.map((entry) => entry.city).filter(Boolean)).size;
    els.diarySummary.textContent = `共 ${state.diary.entries.length} 篇${cities ? ` · ${cities} 座城市` : ""}`;
  }

  function renderDiaryCalendar() {
    if (!els.calendarGrid) return;
    if (!isValidDiaryMonth(state.diary.month)) {
      state.diary.month = (state.diary.selectedDate || todayLocalDateKey()).slice(0, 7);
    }
    const monthKey = state.diary.month;
    if (els.calendarTitle) els.calendarTitle.textContent = diaryMonthLabel(monthKey);
    const match = /^(\d{4})-(\d{2})$/.exec(monthKey) || [];
    const year = Number(match[1]);
    const month = Number(match[2]);
    const fragment = document.createDocumentFragment();
    if (!year || !month) {
      els.calendarGrid.replaceChildren();
      return;
    }
    const firstWeekday = (new Date(year, month - 1, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, month, 0).getDate();
    const entryDates = new Set(state.diary.entries.map((entry) => entry.date));
    const photoCounts = new Map();
    for (const photo of state.photos.items) {
      if (photo.date && photo.date.slice(0, 7) === monthKey) {
        photoCounts.set(photo.date, (photoCounts.get(photo.date) || 0) + 1);
      }
    }
    const today = todayLocalDateKey();
    for (let index = 0; index < firstWeekday; index += 1) {
      fragment.append(h("span", { class: "calendar-day calendar-day-empty", "aria-hidden": "true" }));
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
      const dateKey = `${monthKey}-${String(day).padStart(2, "0")}`;
      const hasDiary = entryDates.has(dateKey);
      const photoCount = photoCounts.get(dateKey) || 0;
      const selected = dateKey === state.diary.selectedDate;
      const isToday = dateKey === today;
      const classes = ["calendar-day"];
      if (hasDiary) classes.push("has-diary");
      if (photoCount) classes.push("has-photos");
      if (selected) classes.push("is-selected");
      if (isToday) classes.push("is-today");
      const label = `${diaryFullDate(dateKey)}${hasDiary ? "，有日记" : ""}${photoCount ? `，${photoCount} 张旅拍` : ""}`;
      const button = h(
        "button",
        {
          type: "button",
          class: classes.join(" "),
          dataset: { date: dateKey },
          "aria-label": label,
          "aria-pressed": selected ? "true" : "false",
          "aria-current": isToday ? "date" : undefined,
        },
        h("span", { class: "calendar-day-number", text: String(day) }),
        h(
          "span",
          { class: "calendar-day-marks" },
          hasDiary ? h("span", { class: "calendar-diary-dot", "aria-hidden": "true" }) : null,
          photoCount ? h("span", { class: "calendar-photo-count", text: `${photoCount} 张` }) : null,
        ),
      );
      button.addEventListener("click", () => selectCalendarDate(dateKey));
      fragment.append(button);
    }
    els.calendarGrid.replaceChildren(fragment);
  }

  function scrollDiaryPhotos(button, direction) {
    const section = button.closest(".diary-photos");
    const scroller = section ? section.querySelector(".diary-photo-scroller") : null;
    if (!scroller || typeof scroller.scrollBy !== "function") return;
    const width = Number(scroller.clientWidth) || 0;
    const amount = Math.max(180, width * 0.75);
    scroller.scrollBy({ left: direction * amount, behavior: "smooth" });
  }

  function buildDiaryPhotoItem(photo, photoIndex) {
    const title = photo.title || "旅拍照片";
    const placeholder = h("span", { class: "photo-thumb-placeholder", text: "正在翻开…" });
    const img = h("img", { class: "photo-thumb", alt: "" });
    const wrap = h("span", { class: "photo-thumb-wrap diary-thumb-wrap" }, placeholder, img);
    const button = h(
      "button",
      {
        type: "button",
        class: "diary-photo-item",
        "aria-label": `查看大图：${title}`,
        title,
      },
      wrap,
      h("span", { class: "diary-photo-caption", text: title }),
    );
    button.addEventListener("click", () => openLightbox(photoIndex));
    fillPhotoThumb(wrap, img, placeholder, photo);
    return button;
  }

  function buildDiaryPhotosSection(dateKey) {
    const photos = [];
    state.photos.items.forEach((photo, index) => {
      if (photo.date === dateKey) photos.push({ photo, index });
    });
    if (!photos.length) return null;
    const scroller = h("div", { class: "diary-photo-scroller" });
    for (const item of photos) scroller.append(buildDiaryPhotoItem(item.photo, item.index));
    const heading = h(
      "div",
      { class: "diary-photos-heading" },
      h("h3", { text: "当天的旅拍" }),
      h("span", { class: "diary-photos-count", text: `${photos.length} 张` }),
    );
    let nav = null;
    if (photos.length > 1) {
      const previous = h("button", {
        type: "button",
        class: "calendar-nav-btn diary-photos-nav-btn",
        "aria-label": "向前查看旅拍",
        title: "向前查看",
        text: "‹",
      });
      previous.addEventListener("click", () => scrollDiaryPhotos(previous, -1));
      const next = h("button", {
        type: "button",
        class: "calendar-nav-btn diary-photos-nav-btn",
        "aria-label": "向后查看旅拍",
        title: "向后查看",
        text: "›",
      });
      next.addEventListener("click", () => scrollDiaryPhotos(next, 1));
      nav = h("div", { class: "diary-photos-nav" }, previous, next);
    }
    return h(
      "section",
      { class: "diary-photos", "aria-label": "当天的旅拍" },
      h("div", { class: "diary-photos-head" }, heading, nav),
      scroller,
    );
  }

  function renderDiaryReader() {
    const reader = els.diaryReader;
    if (!reader) return;
    if (state.diary.loading && !state.diary.entries.length) {
      reader.replaceChildren(
        h(
          "div",
          { class: "state-card" },
          h("span", { class: "spinner", "aria-hidden": "true" }),
          h("span", { text: "正在翻开日记…" }),
        ),
      );
      return;
    }
    if (state.diary.error && !state.diary.entries.length) {
      reader.replaceChildren(diaryErrorCard());
      return;
    }
    const selectedDate = state.diary.selectedDate;
    const entry = selectedDate
      ? state.diary.entries.find((item) => item.date === selectedDate)
      : null;
    if (!entry) {
      let title = "日记本还是空的";
      let message = "等她在旅途中写下第一篇，这里就会亮起来。";
      let hint = "自动写日记的时间可以在上方「配置」里的「日记」分组调整。";
      if (selectedDate) {
        title = "这一天没有留下日记";
        message = `${diaryFullDate(selectedDate)} 没有日记正文。点日历上的其他日期看看，或者去「旅拍」翻翻照片。`;
        hint = "";
      } else if (state.diary.entries.length) {
        title = `${diaryMonthLabel(state.diary.month)}还没有日记`;
        message = "点日历上的任意日期查看当天；有圆点的日期写着日记。";
        hint = "";
      }
      const empty = h(
        "div",
        { class: "diary-empty-card" },
        h("h3", { text: title }),
        h("p", { text: message }),
      );
      if (hint) empty.append(h("p", { text: hint }));
      const photosSection = selectedDate ? buildDiaryPhotosSection(selectedDate) : null;
      const wrapper = h("div", { class: "diary-article diary-article-empty" }, empty);
      if (photosSection) wrapper.append(photosSection);
      reader.replaceChildren(wrapper);
      return;
    }
    const parts = diaryDateParts(entry.date);
    const dateLabel = parts.monthNumber
      ? `${parts.year}年${parts.monthNumber}月${Number(parts.day)}日`
      : entry.date;
    const paragraphs = String(entry.body || "")
      .replace(/\r\n/g, "\n")
      .split(/\n\s*\n+/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (!paragraphs.length) paragraphs.push("这一篇没有留下正文。");
    const body = h("div", { class: "diary-body" });
    for (const text of paragraphs) body.append(h("p", { text }));
    const photosSection = buildDiaryPhotosSection(entry.date);
    const article = h(
      "article",
      { class: "diary-article" },
      h(
        "header",
        { class: "diary-reader-head" },
        h(
          "div",
          { class: "diary-dateblock" },
          h("span", { class: "diary-day", text: parts.day || dateLabel }),
          parts.monthNumber
            ? h("span", { class: "diary-yearmonth", text: `${parts.year}年${parts.monthNumber}月` })
            : null,
          h("span", { class: "diary-weekday", text: parts.weekday || dateLabel }),
        ),
        h("span", { class: "diary-location", text: entry.city || "不知道在哪" }),
      ),
      body,
      photosSection || null,
      h(
        "footer",
        { class: "diary-foot" },
        h("span", { text: "旅行日记" }),
        h("span", { text: `共 ${state.diary.entries.length} 篇` }),
      ),
    );
    reader.replaceChildren(article);
  }

  function renderDiary() {
    renderDiarySummary();
    renderDiaryCalendar();
    renderDiaryReader();
  }

  async function loadDiary({ force = false } = {}) {
    if (state.diary.loading) return;
    if (state.diary.loaded && !force) return;
    state.diary.loading = true;
    state.diary.error = "";
    updateDiaryControls();
    renderDiary();
    try {
      const payload = await bridge.apiGet("diary");
      const rawEntries = payload && Array.isArray(payload.entries) ? payload.entries : [];
      state.diary.entries = rawEntries
        .map((entry) => ({
          date: String(entry.date || "").trim(),
          city: String(entry.city || "").trim(),
          body: String(entry.body || ""),
        }))
        .filter((entry) => entry.date);
      state.diary.loaded = true;
    } catch (error) {
      const message = errorMessage(error);
      if (state.diary.entries.length > 0) {
        showNotice(`刷新日记失败：${message}`, "error");
      } else {
        state.diary.error = message;
        state.diary.loaded = false;
      }
    } finally {
      state.diary.loading = false;
      updateDiaryControls();
      syncDiarySelectionAfterLoad();
      renderDiary();
    }
  }

  function ensureDiaryLoaded() {
    if (!state.diary.loaded && !state.diary.loading) void loadDiary();
  }

  // ---------- 旅拍照片 ----------

  function photoMetaLine(photo) {
    const parts = [];
    if (photo.city) parts.push(photo.city);
    if (photo.date) parts.push(diaryFullDate(photo.date));
    return parts.join(" · ");
  }

  function updatePhotosControls() {
    if (els.photosRefreshBtn) els.photosRefreshBtn.disabled = state.photos.loading;
  }

  function showPhotosState(kind, title, message) {
    if (!els.photosState) return;
    els.photosGrid.hidden = true;
    els.photosGrid.replaceChildren();
    if (state.photos.observer) {
      try {
        state.photos.observer.disconnect();
      } catch (_error) {
        /* ignore */
      }
      state.photos.observer = null;
    }
    els.photosState.hidden = false;
    els.photosState.className =
      kind === "empty"
        ? "state-card photos-empty"
        : kind === "error"
          ? "state-card photos-error"
          : "state-card";
    if (kind === "loading") {
      els.photosState.replaceChildren(
        h("span", { class: "spinner", "aria-hidden": "true" }),
        h("span", { text: title || "正在整理她的旅拍…" }),
      );
      return;
    }
    const children = [h("h3", { text: title }), h("p", { text: message })];
    if (kind === "error") {
      children.push(
        h("button", {
          type: "button",
          class: "btn btn-primary",
          text: "重试",
          onclick: () => void loadPhotos({ force: true }),
        }),
      );
    }
    els.photosState.replaceChildren(...children);
  }

  function getPhotoImage(photo, variant) {
    const cache = variant === "full" ? state.photos.fullCache : state.photos.thumbCache;
    let promise = cache.get(photo.id);
    if (!promise) {
      promise = bridge
        .apiGet(`photos/${encodeURIComponent(photo.id)}`, { variant })
        .then((payload) => {
          if (!payload || typeof payload.data_url !== "string" || !payload.data_url.startsWith("data:image/")) {
            throw new Error("图片数据格式不正确");
          }
          return payload.data_url;
        });
      cache.set(photo.id, promise);
      promise.catch(() => {
        if (cache.get(photo.id) === promise) cache.delete(photo.id);
      });
    }
    return promise;
  }

  function fillPhotoThumb(wrap, img, placeholder, photo) {
    if (!wrap || !img || !placeholder) return;
    getPhotoImage(photo, "thumb")
      .then((dataUrl) => {
        if (wrap.isConnected === false) return;
        img.src = dataUrl;
        img.alt = photo.title || "旅拍照片";
        wrap.classList.remove("is-error");
        wrap.classList.add("is-loaded");
      })
      .catch(() => {
        if (wrap.isConnected === false) return;
        wrap.classList.remove("is-loaded");
        wrap.classList.add("is-error");
        placeholder.textContent = "图片暂时打不开";
      });
  }

  function loadPhotoThumb(card, photo) {
    fillPhotoThumb(
      card.querySelector(".photo-thumb-wrap"),
      card.querySelector(".photo-thumb"),
      card.querySelector(".photo-thumb-placeholder"),
      photo,
    );
  }

  function buildPhotoCard(photo, index) {
    const title = photo.title || "未命名";
    const meta = photoMetaLine(photo);
    const wrap = h(
      "span",
      { class: "photo-thumb-wrap" },
      h("span", { class: "photo-thumb-placeholder", text: "正在翻开…" }),
      h("img", { class: "photo-thumb", alt: "" }),
      photo.date ? h("span", { class: "photo-date-badge", text: diaryShortDate(photo.date) }) : null,
    );
    const body = h(
      "span",
      { class: "photo-card-body" },
      h("span", { class: "photo-card-title", text: title }),
      meta ? h("span", { class: "photo-card-meta", text: meta }) : null,
      photo.spot ? h("span", { class: "photo-card-spot", text: photo.spot }) : null,
    );
    const card = h(
      "button",
      {
        type: "button",
        class: "photo-card",
        dataset: { photoIndex: String(index) },
        "aria-label": `${title}${meta ? `，${meta}` : ""}`,
      },
      wrap,
      body,
    );
    card.addEventListener("click", () => openLightbox(index));
    return card;
  }

  function setupPhotoObserver() {
    if (state.photos.observer) {
      try {
        state.photos.observer.disconnect();
      } catch (_error) {
        /* ignore */
      }
      state.photos.observer = null;
    }
    const cards = Array.from(els.photosGrid.querySelectorAll(".photo-card"));
    const loadCard = (card) => {
      const index = Number(card.dataset.photoIndex);
      const photo = state.photos.items[index];
      if (photo) loadPhotoThumb(card, photo);
    };
    if (typeof window.IntersectionObserver === "function") {
      const observer = new window.IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          loadCard(entry.target);
        }
      }, { rootMargin: "320px 0px" });
      state.photos.observer = observer;
      for (const card of cards) observer.observe(card);
    } else {
      for (const card of cards) loadCard(card);
    }
  }

  function renderPhotoStats() {
    if (!els.photosStats) return;
    els.photosStats.replaceChildren();
    const items = state.photos.items;
    if (!items.length) return;
    const stats = [`共 ${items.length} 张`];
    const cities = new Set(items.map((photo) => photo.city).filter(Boolean)).size;
    if (cities) stats.push(`${cities} 座城市`);
    if (items[0] && items[0].date) stats.push(`最近 ${diaryShortDate(items[0].date)}`);
    for (const text of stats) els.photosStats.append(h("span", { class: "stat-chip", text }));
  }

  function renderPhotos() {
    updatePhotosControls();
    if (!els.photosGrid || !els.photosState) return;
    if (state.photos.loading && !state.photos.items.length) {
      showPhotosState("loading", "正在整理她的旅拍…");
      return;
    }
    if (!state.photos.items.length) {
      if (state.photos.error) {
        showPhotosState("error", "旅拍暂时打不开", state.photos.error);
      } else {
        showPhotosState("empty", "还没有旅拍照片", "她路上拍下的照片会出现在这里；也可以让她拍一张，再回来看看。");
      }
      renderPhotoStats();
      return;
    }
    els.photosState.hidden = true;
    els.photosGrid.hidden = false;
    const fragment = document.createDocumentFragment();
    state.photos.items.forEach((photo, index) => fragment.append(buildPhotoCard(photo, index)));
    els.photosGrid.replaceChildren(fragment);
    renderPhotoStats();
    setupPhotoObserver();
  }

  async function loadPhotos({ force = false } = {}) {
    if (state.photos.loading) return;
    if (state.photos.loaded && !force) return;
    state.photos.loading = true;
    state.photos.error = "";
    updatePhotosControls();
    if (!state.photos.items.length) renderPhotos();
    let ok = false;
    try {
      const payload = await bridge.apiGet("photos");
      const rawPhotos = payload && Array.isArray(payload.photos) ? payload.photos : [];
      state.photos.items = rawPhotos
        .filter((photo) => photo && typeof photo.id === "string" && photo.id)
        .map((photo) => ({
          id: String(photo.id),
          title: String(photo.title || "未命名"),
          city_id: String(photo.city_id || ""),
          city: String(photo.city || ""),
          date: String(photo.date || ""),
          spot: String(photo.spot || ""),
          at: String(photo.at || ""),
          prompt: String(photo.prompt || ""),
        }));
      state.photos.loaded = true;
      state.photos.error = "";
      state.photos.thumbCache.clear();
      state.photos.fullCache.clear();
      state.photos.lightboxToken += 1;
      if (state.photos.lightboxIndex >= 0) closeLightbox();
      ok = true;
    } catch (error) {
      const message = errorMessage(error);
      if (state.photos.items.length > 0) {
        showNotice(`刷新旅拍失败：${message}`, "error");
      } else {
        state.photos.error = message;
        state.photos.loaded = false;
      }
    } finally {
      state.photos.loading = false;
      updatePhotosControls();
      if (ok || !state.photos.items.length) renderPhotos();
      if (ok && state.diary.loaded) renderDiary();
    }
  }

  function ensurePhotosLoaded() {
    if (!state.photos.loaded && !state.photos.loading) void loadPhotos();
  }

  function renderLightboxMeta() {
    const index = state.photos.lightboxIndex;
    const total = state.photos.lightboxItems.length;
    const photo = state.photos.lightboxItems[index];
    if (!photo) return;
    els.lightboxTitle.textContent = photo.title || "未命名";
    els.lightboxMeta.textContent = photoMetaLine(photo) || "旅行中的一帧";
    els.lightboxSpot.textContent = photo.spot ? `拍摄地点 · ${photo.spot}` : "";
    els.lightboxPrompt.textContent = photo.prompt || "";
    els.lightboxCounter.textContent = `第 ${index + 1} / ${total} 张`;
    const multiple = total > 1;
    els.lightboxPrev.disabled = !multiple;
    els.lightboxNext.disabled = !multiple;
  }

  async function loadLightboxImage(index) {
    const token = ++state.photos.lightboxToken;
    const photo = state.photos.lightboxItems[index];
    if (!photo) return;
    els.lightboxLoading.hidden = false;
    els.lightboxError.hidden = true;
    els.lightboxImage.hidden = true;
    els.lightboxImage.removeAttribute("src");
    try {
      let dataUrl;
      try {
        dataUrl = await getPhotoImage(photo, "full");
      } catch (_fullError) {
        dataUrl = await getPhotoImage(photo, "thumb");
      }
      if (token !== state.photos.lightboxToken || state.photos.lightboxIndex !== index) return;
      els.lightboxImage.src = dataUrl;
      els.lightboxImage.alt = photo.title || "旅拍照片";
      els.lightboxImage.hidden = false;
      els.lightboxLoading.hidden = true;
    } catch (error) {
      if (token !== state.photos.lightboxToken || state.photos.lightboxIndex !== index) return;
      els.lightboxLoading.hidden = true;
      els.lightboxError.textContent = `这张照片暂时打不开：${errorMessage(error)}`;
      els.lightboxError.hidden = false;
    }
  }

  function openLightboxForList(items, index) {
    const list = Array.isArray(items) ? items.filter((item) => item && item.id) : [];
    const photo = list[index];
    if (!photo) return;
    state.photos.lightboxItems = list.slice();
    state.photos.lightboxIndex = index;
    const active = document.activeElement;
    state.photos.lastFocused =
      active && active !== document.body && typeof active.focus === "function" ? active : null;
    els.lightbox.hidden = false;
    document.body.classList.add("modal-open");
    renderLightboxMeta();
    if (els.lightboxClose) els.lightboxClose.focus({ preventScroll: true });
    void loadLightboxImage(index);
  }

  function openLightbox(index) {
    openLightboxForList(state.photos.items, index);
  }

  function closeLightbox() {
    if (!els.lightbox || els.lightbox.hidden) return;
    els.lightbox.hidden = true;
    state.photos.lightboxIndex = -1;
    state.photos.lightboxItems = [];
    state.photos.lightboxToken += 1;
    document.body.classList.remove("modal-open");
    els.lightboxImage.hidden = true;
    els.lightboxImage.removeAttribute("src");
    els.lightboxLoading.hidden = true;
    els.lightboxError.hidden = true;
    const previous = state.photos.lastFocused;
    state.photos.lastFocused = null;
    if (previous && document.contains(previous) && typeof previous.focus === "function") {
      previous.focus({ preventScroll: true });
    }
  }

  function goLightbox(delta) {
    const total = state.photos.lightboxItems.length;
    if (state.photos.lightboxIndex < 0 || total <= 1) return;
    const next = (state.photos.lightboxIndex + delta + total) % total;
    state.photos.lightboxIndex = next;
    renderLightboxMeta();
    void loadLightboxImage(next);
  }

  function ensureConfigLoaded() {
    if (state.snapshot || state.configLoading) return;
    els.configError.hidden = true;
    void loadSnapshot({ initial: true, inlineError: true }).catch(() => {});
  }

  // ---------- 草稿与校验 ----------

  function normalizedUi(field, value) {
    if (field.control === "number") {
      const raw = String(value === null || value === undefined ? "" : value).trim();
      if (raw === "") return "__number_empty__";
      const number = Number(raw);
      return Number.isFinite(number) ? number : `__number_invalid__:${raw}`;
    }
    return value;
  }

  function equalUi(field, left, right) {
    const a = normalizedUi(field, left);
    const b = normalizedUi(field, right);
    if (Array.isArray(a) || Array.isArray(b)) {
      return JSON.stringify(a) === JSON.stringify(b);
    }
    return Object.is(a, b);
  }

  function isFieldDirty(field) {
    if (field.secret) {
      const typed = String(state.values.get(field.key) ?? "");
      return typed !== "" || state.clearSecrets.has(field.key);
    }
    return !equalUi(field, state.values.get(field.key), state.baselines.get(field.key));
  }

  function dirtyKeys() {
    const keys = [];
    for (const field of state.fields.values()) {
      if (isFieldDirty(field)) keys.push(field.key);
    }
    return keys;
  }

  function validateField(field) {
    if (field.secret) return "";
    const key = field.key;
    const value = state.values.get(key);
    const type = field.type;

    if (field.control === "number") {
      const raw = String(value ?? "").trim();
      if (raw === "") return type === "int" ? "请输入整数。" : "请输入数字。";
      const number = Number(raw);
      if (!Number.isFinite(number)) return "请输入有效的数字。";
      if (type === "int" && !Number.isInteger(number)) return "请输入整数。";
      if (key === "report_image_probability" && (number < 0 || number > 1)) {
        return "概率必须在 0 到 1 之间。";
      }
      if (key === "sidecar_port" && (!Number.isInteger(number) || number < 0 || number > 65535)) {
        return "端口必须是 0 到 65535 的整数。";
      }
      return "";
    }

    if (key === "diary_write_time" || key === "auto_update_upstream_time") {
      const raw = String(value ?? "").trim();
      if (raw && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(raw)) {
        return "请填写 HH:MM（00:00–23:59），或留空。";
      }
    }
    if (key === "footprint_map_base_url") {
      const raw = String(value ?? "").trim();
      if (raw) {
        try {
          const url = new URL(raw);
          if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password || url.search || url.hash) {
            return "请填写 http:// 或 https:// 开头的完整基础地址，不要带账号、查询串或 # 片段。";
          }
          if (/\s/.test(raw)) return "地图地址不能包含空白。";
        } catch (_error) {
          return "请填写合法的 http:// 或 https:// 地址。";
        }
      }
    }
    if (field.control === "select") {
      const options = Array.isArray(field.options) ? field.options.map(String) : [];
      if (options.length && !options.includes(String(value ?? ""))) {
        return "请选择一个有效选项。";
      }
    }
    if (key === "extra_config" || key === "image_workflow") {
      const raw = String(value ?? "").trim();
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return "必须是 JSON 对象（不能是数组或字符串）。";
          }
        } catch (_error) {
          return "必须是合法的 JSON 对象。";
        }
      }
    }
    if (field.control === "json") {
      const raw = String(value ?? "").trim();
      if (raw) {
        try {
          JSON.parse(raw);
        } catch (_error) {
          return "必须是合法的 JSON。";
        }
      }
    }
    return "";
  }

  function validateDirtyField(field) {
    if (!field) return;
    if (!isFieldDirty(field)) {
      state.errors.delete(field.key);
      return;
    }
    const message = validateField(field);
    if (message) state.errors.set(field.key, message);
    else state.errors.delete(field.key);
  }

  function collectSubmission() {
    const changes = {};
    const clearSecrets = [];
    const invalid = [];
    for (const field of state.fields.values()) {
      if (!isFieldDirty(field)) continue;
      const key = field.key;
      if (field.secret) {
        const typed = String(state.values.get(key) ?? "");
        if (typed !== "") {
          changes[key] = typed;
        } else if (state.clearSecrets.has(key)) {
          clearSecrets.push(key);
        }
        continue;
      }
      const message = validateField(field);
      if (message) {
        state.errors.set(key, message);
        invalid.push(key);
        continue;
      }
      state.errors.delete(key);
      const ui = state.values.get(key);
      let value;
      if (field.type === "int" || field.type === "float") {
        value = Number(String(ui).trim());
      } else if (field.control === "list" || field.control === "multiselect") {
        value = ensureArray(ui)
          .map((item) => String(item).trim())
          .filter(Boolean);
      } else if (field.control === "files") {
        value = ensureArray(ui).slice();
      } else if (field.control === "switch") {
        value = Boolean(ui);
      } else if (field.control === "json") {
        try {
          value = JSON.parse(String(ui ?? "").trim() || "null");
        } catch (_error) {
          state.errors.set(key, "必须是合法的 JSON。");
          invalid.push(key);
          continue;
        }
      } else {
        value = String(ui ?? "");
        if (key === "diary_write_time" || key === "auto_update_upstream_time") value = value.trim();
      }
      changes[key] = value;
    }
    return { changes, clearSecrets, invalid };
  }

  // ---------- 交互状态同步 ----------

  function updateSaveBar() {
    const keys = state.snapshot ? dirtyKeys() : [];
    const pendingUploads = state.uploading.size;
    if (pendingUploads > 0) {
      els.dirtySummary.textContent = `有 ${pendingUploads} 个文件正在上传…`;
    } else if (keys.length > 0) {
      els.dirtySummary.textContent = `有 ${keys.length} 项修改尚未保存`;
    } else {
      els.dirtySummary.textContent = "没有未保存的修改";
    }
    els.saveBtn.textContent = state.saving ? "保存中…" : "保存并生效";
    els.saveBtn.disabled = state.saving || pendingUploads > 0 || keys.length === 0;
    els.resetAllBtn.disabled = state.saving || keys.length === 0;
    els.saveBtn.setAttribute("aria-busy", state.saving ? "true" : "false");
  }

  function updateSecretUi(root, field) {
    const key = field.key;
    const stateNode = root.querySelector(".secret-state");
    const clearBtn = root.querySelector(".secret-clear");
    const input = root.querySelector(".secret-input");
    const typed = String(state.values.get(key) ?? "") !== "";
    const cleared = state.clearSecrets.has(key);
    if (stateNode) {
      if (cleared) {
        stateNode.textContent = "保存后将清除已保存的值";
        stateNode.classList.remove("is-set");
      } else if (typed) {
        stateNode.textContent = "保存后将更新为新的值";
        stateNode.classList.remove("is-set");
      } else if (field.configured) {
        stateNode.textContent = "已设置（留空保持不变）";
        stateNode.classList.add("is-set");
      } else {
        stateNode.textContent = "未设置";
        stateNode.classList.remove("is-set");
      }
    }
    if (clearBtn) clearBtn.hidden = !field.configured || cleared;
    if (input) {
      input.placeholder = field.configured
        ? "已设置，留空保持不变"
        : "未设置，输入后保存";
      input.disabled = state.saving;
    }
  }

  function syncFieldUi() {
    for (const [key, root] of state.fieldRoots) {
      const field = state.fields.get(key);
      if (!field) continue;
      const message = state.errors.get(key) || "";
      root.classList.toggle("has-error", Boolean(message));
      const errorNode = root.querySelector(".field-error");
      if (errorNode) {
        errorNode.hidden = !message;
        errorNode.textContent = message;
      }
      const resetBtn = root.querySelector(".field-reset");
      if (resetBtn) resetBtn.hidden = !isFieldDirty(field);
      const control = root.querySelector(
        "input:not([type=checkbox]):not([type=file]), textarea, select",
      );
      if (control) {
        if (message) control.setAttribute("aria-invalid", "true");
        else control.removeAttribute("aria-invalid");
      }
      if (field.secret) updateSecretUi(root, field);
    }
  }

  function renderNav() {
    if (!state.snapshot) return;
    const dirtyByGroup = new Map();
    for (const key of dirtyKeys()) {
      const field = state.fields.get(key);
      if (!field) continue;
      dirtyByGroup.set(field.groupId, (dirtyByGroup.get(field.groupId) || 0) + 1);
    }
    const filterActive = isFilterActive();
    els.nav.replaceChildren();
    for (const group of state.snapshot.groups) {
      const dirtyCount = dirtyByGroup.get(group.id) || 0;
      const active = !filterActive && group.id === state.activeGroup;
      const button = h(
        "button",
        {
          type: "button",
          class: "group-btn",
          dataset: { group: group.id },
          "aria-current": active ? "true" : undefined,
          title: `${group.description || group.title}${dirtyCount ? ` · ${dirtyCount} 项未保存` : ""}`,
        },
        h("span", { class: "group-btn-title", text: group.title }),
        dirtyCount
          ? h("span", {
              class: "group-dirty",
              title: `${dirtyCount} 项未保存`,
              "aria-label": `${dirtyCount} 项未保存`,
            })
          : null,
        h("span", { class: "group-count", text: String(group.fields.length) }),
      );
      els.nav.append(button);
    }
  }

  // ---------- 字段控件 ----------

  function renderHint(hint) {
    if (!hint) return null;
    if (hint.length <= 140) return h("p", { class: "field-hint", text: hint });
    return h(
      "details",
      { class: "field-hint" },
      h("summary", { text: "查看说明" }),
      h("div", { class: "field-hint-body", text: hint }),
    );
  }

  function fieldBase(field) {
    const id = fieldId(field.key);
    const root = h("div", {
      class: "field",
      dataset: { key: field.key, control: field.control, type: field.type },
    });
    const label = h("label", { class: "field-label", for: id, text: field.label });
    const heading = h(
      "div",
      { class: "field-heading" },
      label,
      " ",
      h("code", { class: "field-key", text: field.key, title: "配置项变量名" }),
    );
    const resetBtn = h("button", {
      type: "button",
      class: "link-btn field-reset",
      title: "撤销此字段未保存的修改",
      text: FIELD_RESET_LABEL,
      hidden: true,
      onclick: () => resetField(field.key),
    });
    const head = h("div", { class: "field-head" }, heading, resetBtn);
    const control = h("div", { class: "field-control" });
    root.append(
      head,
      renderHint(field.hint) || "",
      control,
      h("p", { class: "field-error", role: "alert", hidden: true }),
    );
    return { id, root, control };
  }

  function renderInputControl(control, field, id) {
    const value = state.values.get(field.key);
    if (field.control === "number") {
      const input = h("input", {
        class: "text-input",
        type: "number",
        id,
        value: String(value ?? ""),
        step: field.type === "int" ? "1" : "any",
        inputmode: field.type === "int" ? "numeric" : "decimal",
        autocomplete: "off",
        spellcheck: "false",
      });
      if (field.key === "sidecar_port") {
        input.min = "0";
        input.max = "65535";
      }
      if (field.key === "report_image_probability") {
        input.min = "0";
        input.max = "1";
        input.step = "0.01";
      }
      input.addEventListener("input", () => {
        state.values.set(field.key, input.value);
        onFieldChanged(field);
      });
      control.append(input);
      return;
    }
    const input = h("input", {
      class: "text-input",
      type: "text",
      id,
      value: String(value ?? ""),
      autocomplete: "off",
      spellcheck: "false",
    });
    input.addEventListener("input", () => {
      state.values.set(field.key, input.value);
      onFieldChanged(field);
    });
    control.append(input);
  }

  function renderTextareaControl(control, field, id) {
    const isJsonLike =
      field.key === "extra_config" || field.key === "image_workflow" || field.control === "json";
    const textarea = h("textarea", {
      class: `textarea-input${isJsonLike ? " mono" : ""}`,
      id,
      rows: isJsonLike ? 6 : 4,
      spellcheck: isJsonLike ? "false" : "true",
    });
    textarea.value = String(state.values.get(field.key) ?? "");
    textarea.addEventListener("input", () => {
      state.values.set(field.key, textarea.value);
      onFieldChanged(field);
    });
    control.append(textarea);
  }

  function renderSelectControl(control, field, id) {
    const select = h("select", { class: "select-input", id });
    const options = Array.isArray(field.options) ? field.options.map(String) : [];
    const labels = Array.isArray(field.labels) ? field.labels.map(String) : [];
    const subtitles = Array.isArray(field.subtitles) ? field.subtitles.map(String) : [];
    const current = String(state.values.get(field.key) ?? "");
    let found = false;
    options.forEach((option, index) => {
      if (option === current) found = true;
      let label = labels[index] || (option === "" ? "（留空）" : option);
      if (subtitles[index]) label += ` — ${subtitles[index]}`;
      select.append(h("option", { value: option, text: label }));
    });
    if (!found) {
      select.append(
        h("option", {
          value: current,
          text: `${current === "" ? "（空）" : current}（当前值，不在可选项中）`,
        }),
      );
    }
    select.value = current;
    select.addEventListener("change", () => {
      state.values.set(field.key, select.value);
      onFieldChanged(field);
    });
    control.append(select);
  }

  function focusListInput(container, index) {
    const inputs = container.querySelectorAll(".list-input");
    const target = inputs[Math.max(0, Math.min(index, inputs.length - 1))];
    if (target) {
      target.focus();
      if (typeof target.setSelectionRange === "function") {
        const length = target.value.length;
        try {
          target.setSelectionRange(length, length);
        } catch (_error) {
          /* 部分输入类型不支持 selection，忽略即可 */
        }
      }
    }
  }

  function renderListEditor(control, field, id) {
    const key = field.key;
    const items = ensureArray(state.values.get(key));
    state.values.set(key, items);
    control.replaceChildren();
    const editor = h("div", { class: "list-editor" });
    if (items.length === 0) {
      editor.append(h("p", { class: "list-empty", text: "还没有条目，点下方按钮添加。" }));
    }
    items.forEach((item, index) => {
      const input = h("input", {
        class: "list-input",
        type: "text",
        value: String(item ?? ""),
        autocomplete: "off",
        spellcheck: "false",
        "aria-label": `${field.label} 第 ${index + 1} 项`,
      });
      if (index === 0) input.id = id;
      input.addEventListener("input", () => {
        items[index] = input.value;
        onFieldChanged(field);
      });
      const up = h("button", {
        class: "icon-btn",
        type: "button",
        title: "上移",
        "aria-label": `上移第 ${index + 1} 项`,
        disabled: index === 0,
        text: "↑",
      });
      up.addEventListener("click", () => {
        if (index <= 0) return;
        [items[index - 1], items[index]] = [items[index], items[index - 1]];
        renderListEditor(control, field, id);
        onFieldChanged(field);
        focusListInput(control, index - 1);
      });
      const down = h("button", {
        class: "icon-btn",
        type: "button",
        title: "下移",
        "aria-label": `下移第 ${index + 1} 项`,
        disabled: index === items.length - 1,
        text: "↓",
      });
      down.addEventListener("click", () => {
        if (index >= items.length - 1) return;
        [items[index + 1], items[index]] = [items[index], items[index + 1]];
        renderListEditor(control, field, id);
        onFieldChanged(field);
        focusListInput(control, index + 1);
      });
      const remove = h("button", {
        class: "icon-btn",
        type: "button",
        title: "移除",
        "aria-label": `移除第 ${index + 1} 项`,
        text: "×",
      });
      remove.addEventListener("click", () => {
        items.splice(index, 1);
        renderListEditor(control, field, id);
        onFieldChanged(field);
      });
      editor.append(
        h(
          "div",
          { class: "list-row" },
          input,
          h("div", { class: "row-tools" }, up, down, remove),
        ),
      );
    });
    const addBtn = h("button", {
      class: "btn btn-ghost",
      type: "button",
      text: "添加一项",
    });
    addBtn.addEventListener("click", () => {
      const array = ensureArray(state.values.get(key));
      array.push("");
      state.values.set(key, array);
      renderListEditor(control, field, id);
      onFieldChanged(field);
      focusListInput(control, array.length - 1);
    });
    editor.append(h("div", { class: "editor-actions" }, addBtn));
    control.append(editor);
  }

  function renderFileEditor(control, field, id) {
    const key = field.key;
    const items = ensureArray(state.values.get(key));
    state.values.set(key, items);
    control.replaceChildren();
    const editor = h("div", { class: "file-editor" });
    if (items.length === 0) {
      editor.append(h("p", { class: "file-empty", text: "还没有上传文件。" }));
    }
    items.forEach((item, index) => {
      const path = String(item ?? "");
      const name = path.split("/").pop() || path;
      const remove = h("button", {
        class: "icon-btn",
        type: "button",
        title: "从配置中移除（不会删除磁盘上的原文件）",
        "aria-label": `从配置中移除 ${name}`,
        text: "×",
      });
      remove.addEventListener("click", () => {
        items.splice(index, 1);
        renderFileEditor(control, field, id);
        onFieldChanged(field);
      });
      editor.append(
        h(
          "div",
          { class: "file-item" },
          h("span", { class: "file-name", title: path, text: name }),
          h("span", { class: "file-meta", text: "已存文件" }),
          remove,
        ),
      );
    });

    const uploading = state.uploading.has(key);
    const actions = h("div", { class: "editor-actions" });
    if (typeof bridge.upload === "function") {
      const allowed = Array.isArray(field.file_types) ? field.file_types : [];
      const input = h("input", {
        type: "file",
        id,
        accept: allowed.map((ext) => `.${ext}`).join(","),
      });
      input.disabled = uploading || state.saving;
      input.addEventListener("change", () => {
        const file = input.files && input.files[0];
        if (file) uploadFile(field, file, control, id);
      });
      actions.append(
        h(
          "label",
          { class: `upload-label${uploading || state.saving ? " is-disabled" : ""}` },
          uploading ? "上传中…" : "上传文件",
          input,
        ),
      );
    } else {
      actions.append(
        h("span", {
          class: "file-empty",
          text: "当前 AstrBot 的页面桥接不支持上传，请到原生插件配置页上传此文件。",
        }),
      );
    }
    editor.append(actions);
    control.append(editor);
  }

  async function uploadFile(field, file, control, id) {
    const key = field.key;
    if (state.uploading.has(key) || state.saving) return;
    state.uploading.add(key);
    state.errors.delete(key);
    if (control.isConnected) renderFileEditor(control, field, id);
    syncFieldUi();
    renderNav();
    updateSaveBar();
    try {
      const result = await bridge.upload(`config/files/${encodeURIComponent(key)}`, file);
      const path = result && typeof result.path === "string" ? result.path : "";
      if (!path) throw new Error("上传接口没有返回文件路径");
      const items = ensureArray(state.values.get(key));
      if (!items.includes(path)) items.push(path);
      state.values.set(key, items);
      state.uploading.delete(key);
      if (control.isConnected) renderFileEditor(control, field, id);
      else refreshAll();
      onFieldChanged(field);
    } catch (error) {
      state.uploading.delete(key);
      state.errors.set(key, `上传失败：${errorMessage(error)}`);
      if (control.isConnected) renderFileEditor(control, field, id);
      else refreshAll();
      syncFieldUi();
      renderNav();
      updateSaveBar();
    }
  }

  function renderSecretControl(control, field, id) {
    const key = field.key;
    const input = h("input", {
      class: "text-input secret-input",
      type: "password",
      id,
      value: String(state.values.get(key) ?? ""),
      placeholder: field.configured ? "已设置，留空保持不变" : "未设置，输入后保存",
      autocomplete: "new-password",
      spellcheck: "false",
      "aria-label": field.label,
    });
    input.addEventListener("input", () => {
      state.values.set(key, input.value);
      if (input.value !== "") state.clearSecrets.delete(key);
      onFieldChanged(field);
    });
    const clearBtn = h("button", {
      type: "button",
      class: "btn btn-ghost secret-clear",
      text: "清除已保存的值",
      onclick: () => {
        state.values.set(key, "");
        input.value = "";
        state.clearSecrets.add(key);
        state.errors.delete(key);
        onFieldChanged(field);
      },
    });
    const status = h("span", { class: "secret-state" });
    control.append(h("div", { class: "secret-row" }, input, clearBtn, status));
  }

  function renderField(field) {
    const { id, root, control } = fieldBase(field);
    switch (field.control) {
      case "switch": {
        const checkbox = h("input", {
          type: "checkbox",
          id,
          checked: Boolean(state.values.get(field.key)),
        });
        const stateText = h("span", {
          class: "switch-state",
          text: checkbox.checked ? "已开启" : "已关闭",
        });
        checkbox.addEventListener("change", () => {
          state.values.set(field.key, checkbox.checked);
          stateText.textContent = checkbox.checked ? "已开启" : "已关闭";
          onFieldChanged(field);
        });
        control.append(
          h(
            "label",
            { class: "switch", for: id },
            checkbox,
            h("span", { class: "switch-track", "aria-hidden": "true" }),
            stateText,
          ),
        );
        break;
      }
      case "number":
      case "input":
        renderInputControl(control, field, id);
        break;
      case "textarea":
      case "json":
        renderTextareaControl(control, field, id);
        break;
      case "select":
        renderSelectControl(control, field, id);
        break;
      case "list":
      case "multiselect":
        renderListEditor(control, field, id);
        break;
      case "files":
        renderFileEditor(control, field, id);
        break;
      case "secret":
        renderSecretControl(control, field, id);
        break;
      default:
        renderInputControl(control, field, id);
        break;
    }
    state.fieldRoots.set(field.key, root);
    return root;
  }

  function onFieldChanged(field) {
    validateDirtyField(field);
    syncFieldUi();
    renderNav();
    updateSaveBar();
  }

  // ---------- 渲染与筛选 ----------

  function makeGroupSection(group, fields) {
    const titleId = `group-title-${group.id}`;
    const section = h("section", {
      class: "group-section",
      "aria-labelledby": titleId,
    });
    const heading = [h("h2", { id: titleId, text: group.title })];
    if (group.description) heading.push(h("p", { text: group.description }));
    heading.push(h("span", { class: "group-head-count", text: `${fields.length} 项` }));
    section.append(h("div", { class: "group-head" }, ...heading));
    for (const field of fields) {
      section.append(renderField(field));
    }
    return section;
  }

  function clearFilters() {
    state.search = "";
    state.typeFilter = "all";
    els.search.value = "";
    els.typeFilter.value = "all";
    refreshAll();
  }

  function filteredHeading(total) {
    const parts = [];
    if (state.search.trim()) parts.push(`关键词「${state.search.trim()}」`);
    if (state.typeFilter !== "all") parts.push(`类型「${TYPE_LABELS[state.typeFilter] || state.typeFilter}」`);
    const clearBtn = h("button", {
      type: "button",
      class: "btn btn-ghost",
      text: "清除筛选",
      onclick: clearFilters,
    });
    return h(
      "div",
      { class: "results-head" },
      h("h2", { text: "筛选结果" }),
      h("p", { text: `${parts.join(" · ")} · 共 ${total} 项` }),
      clearBtn,
    );
  }

  function renderForm() {
    if (!state.snapshot) return;
    els.loading.hidden = true;
    els.form.hidden = false;
    state.fieldRoots.clear();
    const fragment = document.createDocumentFragment();
    if (isFilterActive()) {
      let total = 0;
      const sections = [];
      for (const group of state.snapshot.groups) {
        const fields = group.fields
          .map((field) => state.fields.get(field.key))
          .filter((field) => field && matchesFilter(field));
        if (!fields.length) continue;
        total += fields.length;
        sections.push(makeGroupSection(group, fields));
      }
      if (total === 0) {
        fragment.append(
          h(
            "div",
            { class: "empty-card" },
            h("p", { text: "没有匹配的配置项，试试换一个关键词或清除筛选。" }),
            h("button", {
              type: "button",
              class: "btn btn-ghost",
              text: "清除筛选",
              onclick: clearFilters,
            }),
          ),
        );
      } else {
        fragment.append(filteredHeading(total));
        sections.forEach((section) => fragment.append(section));
      }
    } else {
      const group = state.snapshot.groups.find((item) => item.id === state.activeGroup);
      if (group) {
        const fields = group.fields.map((field) => state.fields.get(field.key)).filter(Boolean);
        fragment.append(makeGroupSection(group, fields));
      } else {
        fragment.append(
          h("div", { class: "empty-card", text: "这个分组暂时没有可配置项。" }),
        );
      }
    }
    els.form.replaceChildren(fragment);
    syncFieldUi();
    updateSaveBar();
  }

  function refreshAll() {
    if (!state.snapshot) return;
    renderNav();
    renderForm();
  }

  function selectGroup(groupId) {
    if (state.saving) return;
    state.activeGroup = groupId;
    state.search = "";
    state.typeFilter = "all";
    els.search.value = "";
    els.typeFilter.value = "all";
    refreshAll();
    window.requestAnimationFrame(() => {
      els.form.scrollIntoView({ block: "start", behavior: "smooth" });
    });
  }

  function resetField(key) {
    const field = state.fields.get(key);
    if (!field) return;
    state.values.set(key, cloneUi(state.baselines.get(key)));
    state.errors.delete(key);
    if (field.secret) state.clearSecrets.delete(key);
    refreshAll();
  }

  function resetAll() {
    if (state.saving) return;
    for (const field of state.fields.values()) {
      state.values.set(field.key, cloneUi(state.baselines.get(field.key)));
    }
    state.errors.clear();
    state.clearSecrets.clear();
    refreshAll();
  }

  function focusInvalid(keys) {
    const first = state.fields.get(keys[0]);
    if (!first) return;
    state.activeGroup = first.groupId;
    state.search = "";
    state.typeFilter = "all";
    els.search.value = "";
    els.typeFilter.value = "all";
    refreshAll();
    window.requestAnimationFrame(() => {
      const root = state.fieldRoots.get(first.key);
      if (!root) return;
      root.scrollIntoView({ block: "center", behavior: "smooth" });
      const control = root.querySelector("input, textarea, select, button");
      if (control) control.focus({ preventScroll: true });
    });
  }

  // ---------- 读取与保存 ----------

  function hasDirty() {
    return state.snapshot ? dirtyKeys().length > 0 : false;
  }

  function setSaving(busy) {
    state.saving = busy;
    els.form.inert = busy;
    els.form.classList.toggle("is-busy", busy);
    els.form.setAttribute("aria-busy", busy ? "true" : "false");
    els.refreshBtn.disabled = busy || !state.snapshot;
    updateSaveBar();
  }

  async function loadSnapshot({ initial = false, inlineError = false } = {}) {
    state.configLoading = true;
    els.refreshBtn.disabled = true;
    if (initial) {
      els.configError.hidden = true;
      els.loading.hidden = false;
      els.workspace.hidden = true;
      els.saveBar.hidden = true;
    }
    try {
      const snapshot = await bridge.apiGet("config");
      validateSnapshot(snapshot);
      setSnapshot(snapshot);
      state.search = "";
      state.typeFilter = "all";
      els.search.value = "";
      els.typeFilter.value = "all";
      els.configError.hidden = true;
      els.loading.hidden = true;
      els.workspace.hidden = false;
      els.saveBar.hidden = false;
      els.refreshBtn.disabled = state.saving;
      refreshAll();
      return snapshot;
    } catch (error) {
      if (inlineError) {
        els.loading.hidden = true;
        els.workspace.hidden = true;
        els.saveBar.hidden = true;
        els.configErrorMessage.textContent = `读取配置失败：${errorMessage(error)}`;
        els.configError.hidden = false;
      } else if (initial || !state.snapshot) {
        showFatal(`读取配置失败：${errorMessage(error)}`);
      } else {
        showNotice(`刷新配置失败：${errorMessage(error)}`, "error");
      }
      throw error;
    } finally {
      state.configLoading = false;
      els.refreshBtn.disabled = state.saving || !state.snapshot;
    }
  }

  function disarmRefresh() {
    window.clearTimeout(state.refreshTimer);
    state.refreshArmed = false;
    els.refreshBtn.textContent = "刷新";
    els.refreshBtn.classList.remove("btn-danger");
    els.refreshBtn.classList.add("btn-ghost");
  }

  async function refreshFromServer() {
    if (state.saving) return;
    disarmRefresh();
    try {
      await loadSnapshot();
      showNotice("已刷新为当前配置。", "success");
    } catch (_error) {
      /* loadSnapshot 已提示 */
    }
  }

  function handleRefresh() {
    if (state.saving || !state.snapshot) return;
    if (hasDirty()) {
      if (!state.refreshArmed) {
        state.refreshArmed = true;
        els.refreshBtn.textContent = "确认放弃修改并刷新";
        els.refreshBtn.classList.remove("btn-ghost");
        els.refreshBtn.classList.add("btn-danger");
        showNotice("页面有未保存的修改：再次点击「刷新」会放弃这些修改。", "warning");
        window.clearTimeout(state.refreshTimer);
        state.refreshTimer = window.setTimeout(disarmRefresh, 6000);
        return;
      }
    }
    void refreshFromServer();
  }

  async function saveAll() {
    if (state.saving || !state.snapshot) return;
    if (state.uploading.size > 0) {
      showNotice("请等待图片上传完成后再保存。", "warning");
      return;
    }
    const submission = collectSubmission();
    if (submission.invalid.length > 0) {
      focusInvalid(submission.invalid);
      showNotice(`有 ${submission.invalid.length} 项填写有误，请检查标红的字段。`, "error");
      return;
    }
    const changeCount = Object.keys(submission.changes).length + submission.clearSecrets.length;
    if (changeCount === 0) {
      showNotice("没有需要保存的改动。", "info");
      return;
    }
    disarmRefresh();
    setSaving(true);
    let result = null;
    let saveError = null;
    try {
      result = await bridge.apiPost("config/save", {
        revision: state.snapshot.revision,
        changes: submission.changes,
        clear_secrets: submission.clearSecrets,
      });
    } catch (error) {
      saveError = error;
    }
    if (saveError) {
      setSaving(false);
      showNotice(`保存失败：${errorMessage(saveError)}`, "error");
      return;
    }
    try {
      await loadSnapshot();
    } catch (_error) {
      /* loadSnapshot 已提示刷新失败 */
    } finally {
      setSaving(false);
    }
    const message = result && typeof result.message === "string" ? result.message : "配置已保存。";
    const reload = result && result.reload && typeof result.reload === "object" ? result.reload : null;
    const kind = message.includes("没有需要保存的改动")
      ? "info"
      : reload && !reload.ok
        ? "warning"
        : "success";
    showNotice(message, kind);
  }

  // ---------- 启动 ----------

  function bindEvents() {
    els.tablist.addEventListener("keydown", handleTabKeydown);
    els.tablist.addEventListener("click", (event) => {
      const button = event.target instanceof Element
        ? event.target.closest("button[data-tab]")
        : null;
      if (!button) return;
      setActiveTab(button.dataset.tab);
    });
    els.refreshBtn.addEventListener("click", handleRefresh);
    els.resetAllBtn.addEventListener("click", resetAll);
    els.saveBtn.addEventListener("click", saveAll);
    els.noticeClose.addEventListener("click", hideNotice);
    els.fatalRetry.addEventListener("click", () => {
      window.location.reload();
    });
    els.configRetryBtn.addEventListener("click", () => {
      if (state.configLoading) return;
      els.configError.hidden = true;
      void loadSnapshot({ initial: !state.snapshot, inlineError: true }).catch(() => {});
    });
    els.diaryRefreshBtn.addEventListener("click", () => {
      void loadDiary({ force: true });
    });
    els.calendarPrevBtn.addEventListener("click", () => changeDiaryMonth(-1));
    els.calendarNextBtn.addEventListener("click", () => changeDiaryMonth(1));
    els.calendarLatestBtn.addEventListener("click", goToLatestDiary);
    els.photosRefreshBtn.addEventListener("click", () => {
      void loadPhotos({ force: true });
    });
    els.lightboxClose.addEventListener("click", closeLightbox);
    els.lightboxBackdrop.addEventListener("click", closeLightbox);
    els.lightboxPrev.addEventListener("click", () => goLightbox(-1));
    els.lightboxNext.addEventListener("click", () => goLightbox(1));
    document.addEventListener("keydown", (event) => {
      if (els.lightbox.hidden) return;
      if (event.key === "Escape") {
        event.preventDefault();
        closeLightbox();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        goLightbox(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        goLightbox(1);
      }
    });
    els.search.addEventListener("input", () => {
      state.search = els.search.value;
      refreshAll();
    });
    els.typeFilter.addEventListener("change", () => {
      state.typeFilter = els.typeFilter.value;
      refreshAll();
    });
    els.nav.addEventListener("click", (event) => {
      const button = event.target instanceof Element
        ? event.target.closest("button[data-group]")
        : null;
      if (!button) return;
      selectGroup(button.dataset.group);
    });
    window.addEventListener("beforeunload", (event) => {
      if (!hasDirty()) return;
      event.preventDefault();
      event.returnValue = "";
    });
  }

  bindEvents();
  if (!bridge) {
    showFatal("没有找到 AstrBot 的页面桥接（AstrBotPluginView / AstrBotPluginPage）。请从 AstrBot WebUI 的插件页面打开本视图。");
    return;
  }
  let context = null;
  try {
    context = typeof bridge.ready === "function" ? await bridge.ready() : bridge.getContext();
  } catch (error) {
    showFatal(`连接 AstrBot 页面桥接失败：${errorMessage(error)}`);
    return;
  }
  applyContext(context);
  if (typeof bridge.onContext === "function") {
    try {
      bridge.onContext(applyContext);
    } catch (_error) {
      /* 主题监听失败不影响配置读取 */
    }
  }
  async function getPhotosForFootprints({ force = false } = {}) {
    if (force) await loadPhotos({ force: true });
    else if (!state.photos.loaded && !state.photos.loading) await loadPhotos();
    while (state.photos.loading) {
      await new Promise((resolve) => window.setTimeout(resolve, 30));
    }
    return state.photos.items.slice();
  }
  try {
    footprintsView = mountFootprints({
      apiGet: (path, query) => bridge.apiGet(path, query),
      getPhotos: getPhotosForFootprints,
      getPhotoImage,
      openLightboxForList,
    });
    footprintsView.setTheme(Boolean(context.isDark));
    footprintsView.setActive(state.activeTab === "footprints");
  } catch (error) {
    console.error("足迹模块初始化失败", error);
    showNotice(`足迹模块初始化失败：${errorMessage(error)}`, "error");
  }
  void loadBranding();
  void loadDiary();
  void loadPhotos();
})();
