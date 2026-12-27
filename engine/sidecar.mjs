// adapter/cli.ts
import { parseArgs } from "node:util";
import { resolve, join as join11 } from "node:path";
import { writeFileSync as writeFileSync5 } from "node:fs";

// adapter/bridge.ts
import { AsyncLocalStorage as AsyncLocalStorage2 } from "node:async_hooks";
import { existsSync as existsSync8, readFileSync as readFileSync7 } from "node:fs";
import { dirname as dirname5, isAbsolute, join as join9 } from "node:path";

// adapter/raw.ts
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
function rawRoot() {
  const fromEnv = process.env.JOURNEY_RAW_DIR?.trim();
  if (fromEnv) return fromEnv;
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, "..", "raw"),
    join(here, "..", "..", "raw"),
    join(process.cwd(), "raw")
  ];
  for (const path of candidates) {
    if (existsSync(join(path, "src", "world.ts"))) return path;
  }
  return candidates[0];
}
async function loadRaw(root = rawRoot()) {
  const worldPath = join(root, "src", "world.ts");
  const configPath = join(root, "src", "config.ts");
  if (!existsSync(worldPath) || !existsSync(configPath)) {
    throw new Error(`\u4E0A\u6E38\u6E90\u7801\u4E0D\u5B8C\u6574\uFF1A\u627E\u4E0D\u5230 ${worldPath} \u6216 ${configPath}`);
  }
  const worldUrl = pathToFileURL(worldPath).href;
  const configUrl = pathToFileURL(configPath).href;
  const [world, config] = await Promise.all([import(worldUrl), import(configUrl)]);
  if (typeof world.JourneyWorld !== "function") {
    throw new Error(`\u4E0A\u6E38 ${worldPath} \u6CA1\u6709\u5BFC\u51FA JourneyWorld\uFF1B\u8BF7\u68C0\u67E5 raw \u66F4\u65B0\u3002`);
  }
  if (typeof config.JOURNEY_DEFAULTS !== "function") {
    throw new Error(`\u4E0A\u6E38 ${configPath} \u6CA1\u6709\u5BFC\u51FA JOURNEY_DEFAULTS\uFF1B\u8BF7\u68C0\u67E5 raw \u66F4\u65B0\u3002`);
  }
  return {
    JourneyWorld: world.JourneyWorld,
    JOURNEY_DEFAULTS: config.JOURNEY_DEFAULTS,
    JOURNEY_ID: typeof config.JOURNEY_ID === "string" ? config.JOURNEY_ID : "journey"
  };
}

// adapter/config.ts
import { existsSync as existsSync2, readFileSync, statSync } from "node:fs";
import { dirname as dirname2, join as join2 } from "node:path";
function configPathFor(dataDir) {
  return join2(dataDir, "engine-config.json");
}
function loadEngineConfig(dataDir, path = configPathFor(dataDir), defaults) {
  const notes = [];
  if (!existsSync2(path)) {
    return { cfg: { ...defaults }, offline: false, path, notes };
  }
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch (e) {
    notes.push(`engine-config.json \u8BFB\u4E0D\u51FA\u6765\uFF0C\u5148\u7528 raw \u9ED8\u8BA4\u503C\uFF08\u539F\u6587\u4EF6\u6CA1\u52A8\uFF09\uFF1A${e instanceof Error ? e.message : String(e)}`);
    return { cfg: { ...defaults }, offline: false, path, notes };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    notes.push("engine-config.json \u4E0D\u662F\u5BF9\u8C61\uFF0C\u5148\u7528 raw \u9ED8\u8BA4\u503C\u3002");
    return { cfg: { ...defaults }, offline: false, path, notes };
  }
  const o = raw;
  const section = o.engine && typeof o.engine === "object" && !Array.isArray(o.engine) ? o.engine : o;
  const cfg = { ...defaults, ...section };
  const wrapper = o.wrapper && typeof o.wrapper === "object" && !Array.isArray(o.wrapper) ? o.wrapper : {};
  return {
    cfg,
    offline: wrapper.offline === true,
    path,
    notes
  };
}
function applyEngineConfig(cfg, next, defaults) {
  for (const key of Object.keys(cfg)) {
    if (!(key in next)) cfg[key] = defaults[key];
  }
  Object.assign(cfg, next);
}
var ConfigWatcher = class {
  constructor(path, defaults) {
    this.path = path;
    this.defaults = defaults;
    this.mtime = mtimeOf(path);
  }
  path;
  defaults;
  mtime = 0;
  read() {
    const m = mtimeOf(this.path);
    if (m === this.mtime) return null;
    this.mtime = m;
    return loadEngineConfig(dirname2(this.path), this.path, this.defaults);
  }
};
function mtimeOf(path) {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

// adapter/contract.ts
import { existsSync as existsSync3, readFileSync as readFileSync2 } from "node:fs";
import { dirname as dirname3, join as join3 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var REQUIRED_TOOL_NAMES = [
  "journey_now",
  "journey_diary_write",
  "journey_diary_read",
  "journey_stats",
  "journey_draw_to"
];
var REQUIRED_PROMPT_VARS = [
  "journey.version",
  "journey.status",
  "journey.now",
  "journey.withUser",
  "journey.beatGap",
  "journey.home",
  "journey.homeFeel",
  "journey.diary"
];
function assertRawWorldShape(world) {
  if (!world || typeof world !== "object") throw new Error("raw JourneyWorld \u6CA1\u6709\u6784\u9020\u51FA\u6765");
  const w = world;
  for (const name of ["start", "stop", "tools", "envPromptVars", "webUi"]) {
    if (typeof w[name] !== "function") {
      throw new Error(`\u4E0A\u6E38 JourneyWorld.${name} \u4E0D\u89C1\u4E86\uFF1B\u8BF7\u68C0\u67E5 raw \u66F4\u65B0\u5E76\u8C03\u6574 adapter/raw.ts\u3002`);
    }
  }
}
function assertWebUiShape(ui) {
  if (!ui || typeof ui.invoke !== "function") {
    throw new Error("\u4E0A\u6E38 webUi().invoke \u4E0D\u89C1\u4E86\uFF1B\u9762\u677F\u6865\u63A5\u9700\u8981\u66F4\u65B0 adapter/bridge.ts\u3002");
  }
  const ids = new Set((ui.panels ?? []).map((p) => p?.id).filter(Boolean));
  for (const id of ["now", "album"]) {
    if (!ids.has(id)) throw new Error(`\u4E0A\u6E38 webUi().panels \u7F3A\u5C11\u300C${id}\u300D\u9875\uFF1B\u8BF7\u8C03\u6574 adapter/bridge.ts\u3002`);
  }
}
function assertToolNames(tools) {
  const names = new Set(tools.map((t) => t.name));
  const missing = REQUIRED_TOOL_NAMES.filter((n) => !names.has(n));
  if (missing.length) {
    throw new Error(`\u4E0A\u6E38\u5DE5\u5177\u7F3A\u5C11\uFF1A${missing.join("\u3001")}\uFF1B\u8BF7\u68C0\u67E5 raw/src/world.ts \u7684 TOOL_DECLS\u3002`);
  }
}
function assertPromptVars(vars) {
  const missing = REQUIRED_PROMPT_VARS.filter((n) => typeof vars[n] !== "string");
  if (missing.length) {
    throw new Error(`\u4E0A\u6E38 envPromptVars \u7F3A\u5C11\uFF1A${missing.join("\u3001")}\uFF1B\u63D0\u793A\u8BCD\u6E32\u67D3\u4F1A\u5931\u8D25\u3002`);
  }
}
function readUpstreamInfo(root = process.env.JOURNEY_RAW_DIR || join3(process.cwd(), "raw")) {
  try {
    const pkg = JSON.parse(readFileSync2(join3(root, "package.json"), "utf8"));
    if (typeof pkg.version === "string") return { version: pkg.version };
  } catch {
  }
  const here = dirname3(fileURLToPath2(import.meta.url));
  const candidates = [
    join3(here, "upstream.json"),
    join3(here, "..", "upstream.json"),
    join3(process.cwd(), "plugin", "astrbot_plugin_world_journey", "engine", "upstream.json")
  ];
  for (const path of candidates) {
    try {
      if (!existsSync3(path)) continue;
      const raw = JSON.parse(readFileSync2(path, "utf8"));
      if (typeof raw.version === "string") return { version: raw.version, sha256: raw.sha256, builtAt: raw.builtAt };
    } catch {
    }
  }
  return { version: "unknown" };
}

// adapter/events.ts
import { appendFileSync, existsSync as existsSync4, mkdirSync, readFileSync as readFileSync3, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join as join4 } from "node:path";
var MEMORY_LIMIT = 1e3;
var EventLog = class {
  file;
  metaFile;
  eventLogId;
  items = [];
  nextSeq = 1;
  constructor(dataDir) {
    this.file = join4(dataDir, "events.jsonl");
    this.metaFile = join4(dataDir, "events.meta.json");
    this.eventLogId = this.loadOrCreateId();
    this.loadTail();
  }
  get lastSeq() {
    return this.nextSeq - 1;
  }
  append(event) {
    const stored = { ...event, seq: this.nextSeq++ };
    try {
      mkdirSync(join4(this.file, ".."), { recursive: true });
      appendFileSync(this.file, `${JSON.stringify(stored)}
`, "utf8");
    } catch {
    }
    this.items.push(stored);
    if (this.items.length > MEMORY_LIMIT) this.items = this.items.slice(-MEMORY_LIMIT);
    return stored;
  }
  /** `after=0` 时给最近一批；否则给游标之后。 */
  after(seq, limit = 200) {
    if (seq <= 0) return this.items.slice(-Math.max(0, limit));
    return this.items.filter((e) => e.seq > seq).slice(0, limit);
  }
  recent(n = 50) {
    return this.items.slice(-Math.max(0, n));
  }
  loadOrCreateId() {
    try {
      if (existsSync4(this.metaFile)) {
        const raw = JSON.parse(readFileSync3(this.metaFile, "utf8"));
        if (typeof raw.eventLogId === "string" && raw.eventLogId) return raw.eventLogId;
      }
    } catch {
    }
    const id = randomUUID();
    try {
      mkdirSync(join4(this.metaFile, ".."), { recursive: true });
      writeFileSync(this.metaFile, JSON.stringify({ eventLogId: id }, null, 2), "utf8");
    } catch {
    }
    return id;
  }
  loadTail() {
    if (!existsSync4(this.file)) return;
    let text4;
    try {
      text4 = readFileSync3(this.file, "utf8");
    } catch {
      return;
    }
    const lines = text4.split("\n").filter((line) => line.trim()).slice(-MEMORY_LIMIT);
    for (const line of lines) {
      try {
        const raw = JSON.parse(line);
        if (typeof raw.seq !== "number" || typeof raw.type !== "string" || typeof raw.text !== "string") continue;
        this.items.push(raw);
      } catch {
      }
    }
    this.nextSeq = this.items.reduce((m, e) => Math.max(m, e.seq), 0) + 1;
  }
};

// adapter/sidecar-log.ts
import { randomUUID as randomUUID2 } from "node:crypto";
import {
  appendFileSync as appendFileSync2,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync as mkdirSync2,
  openSync,
  readFileSync as readFileSync4,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync as writeFileSync2
} from "node:fs";
import { join as join5 } from "node:path";
var RETENTION_MS = 72 * 60 * 60 * 1e3;
var ROTATION_HOUR = 4;
var ACTIVE = "sidecar.log";
var ARCHIVE = /^sidecar\.(\d{4}-\d{2}-\d{2})\.log(?![\s\S])/;
var TEMP = /^(sidecar(?:\.\d{4}-\d{2}-\d{2})?\.log)\.[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\.tmp(?![\s\S])/;
var HEADER = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z(?= \[(?:INFO|WARN|ERROR|DEBUG)\] )/;
var NOFOLLOW = constants.O_NOFOLLOW ?? 0;
function dayKey(ms) {
  const date = new Date(ms);
  if (date.getHours() < ROTATION_HOUR) date.setDate(date.getDate() - 1);
  return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function delayUntilNextRotation(ms) {
  const next = new Date(ms);
  next.setHours(ROTATION_HOUR, 0, 0, 0);
  if (next.getTime() <= ms) {
    next.setDate(next.getDate() + 1);
    next.setHours(ROTATION_HOUR, 0, 0, 0);
  }
  return next.getTime() - ms;
}
function statIfPresent(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return void 0;
  }
}
function isOwnFile(stat) {
  return stat.isFile() && stat.nlink === 1;
}
function sameFile(a, b) {
  return a.dev === b.dev && a.ino === b.ino;
}
function sameSnapshot(a, b) {
  return sameFile(a, b) && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}
function readLog(path) {
  const before = statIfPresent(path);
  if (!before) return void 0;
  if (!isOwnFile(before)) throw new Error("\u4E0D\u662F\u72EC\u7ACB\u7684\u666E\u901A\u65E5\u5FD7\u6587\u4EF6");
  const fd = openSync(path, constants.O_RDONLY | NOFOLLOW | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!isOwnFile(stat) || !sameSnapshot(before, stat)) throw new Error("\u65E5\u5FD7\u8BFB\u53D6\u524D\u5DF2\u53D8\u5316");
    return { bytes: readFileSync4(fd), stat };
  } finally {
    closeSync(fd);
  }
}
function checkSnapshot(path, before) {
  const current = statIfPresent(path);
  if (before ? !current || !isOwnFile(current) || !sameSnapshot(before, current) : current) {
    throw new Error("\u65E5\u5FD7\u5728\u7EF4\u62A4\u671F\u95F4\u5DF2\u53D8\u5316");
  }
}
function replaceLog(path, segments, before) {
  if (segments.length === 0) {
    if (before) {
      checkSnapshot(path, before);
      unlinkSync(path);
    }
    return;
  }
  const temp = `${path}.${randomUUID2()}.tmp`;
  let created = false;
  try {
    const fd = openSync(temp, "wx", before ? before.mode & 511 : 384);
    created = true;
    try {
      for (const segment of segments) writeFileSync2(fd, segment);
    } finally {
      closeSync(fd);
    }
    checkSnapshot(path, before);
    renameSync(temp, path);
    created = false;
  } finally {
    if (created) unlinkSync(temp);
  }
}
function* entries(log, now) {
  let start = 0;
  let time = Math.min(log.stat.mtimeMs, now);
  let known = false;
  for (let offset = 0; offset < log.bytes.length; ) {
    const end = log.bytes.indexOf(10, offset);
    const header = log.bytes.toString("latin1", offset, Math.min(offset + 33, end === -1 ? log.bytes.length : end));
    const stampText = HEADER.exec(header)?.[0];
    if (stampText) {
      const stamp = Date.parse(stampText);
      if (Number.isFinite(stamp) && new Date(stamp).toISOString() === stampText) {
        if (offset > start) yield entry(offset);
        start = offset;
        time = stamp;
        known = true;
      }
    }
    if (end === -1) break;
    offset = end + 1;
  }
  if (start < log.bytes.length) yield entry(log.bytes.length);
  function entry(end) {
    const bytes = log.bytes.subarray(start, end);
    if (known) return { time, bytes, offset: start };
    return {
      time,
      offset: start,
      legacy: true,
      bytes: Buffer.concat([Buffer.from(`${new Date(time).toISOString()} [INFO] \u65E7\u4E3B\u65E5\u5FD7\uFF08\u539F\u6761\u76EE\u65E0\u65F6\u95F4\u6233\uFF09
`), bytes])
    };
  }
}
function validArchive(name) {
  const day = ARCHIVE.exec(name)?.[1];
  if (!day) return false;
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day;
}
function endedLine(segments) {
  const last = segments.at(-1);
  return last && last.length > 0 && last[last.length - 1] !== 10 ? [...segments, Buffer.from("\n")] : [...segments];
}
function logDir(dataDir, create) {
  const dir = join5(dataDir, "logs");
  if (create) mkdirSync2(dir, { recursive: true });
  return statIfPresent(dir)?.isDirectory() ? dir : void 0;
}
function maintainSidecarLog(dataDir, now = Date.now()) {
  try {
    const dir = logDir(dataDir, false);
    if (!dir) return;
    const cutoff = now - RETENTION_MS;
    const today = dayKey(now);
    const active = join5(dir, ACTIVE);
    for (const name of readdirSync(dir)) {
      const path = join5(dir, name);
      try {
        const tempBase = TEMP.exec(name)?.[1];
        if (tempBase && (tempBase === ACTIVE || validArchive(tempBase))) {
          const stat = statIfPresent(path);
          if (stat && isOwnFile(stat) && stat.mtimeMs < cutoff) {
            checkSnapshot(path, stat);
            unlinkSync(path);
          }
          continue;
        }
        if (!validArchive(name)) continue;
        const log2 = readLog(path);
        if (!log2) continue;
        const kept = [...entries(log2, now)].filter((entry) => entry.time >= cutoff);
        if (kept.some((entry) => entry.legacy) || kept.reduce((size, entry) => size + entry.bytes.length, 0) !== log2.bytes.length) {
          replaceLog(path, kept.map((entry) => entry.bytes), log2.stat);
        }
      } catch {
      }
    }
    const log = readLog(active);
    if (!log || !log.bytes.length) return;
    const retained = [];
    const archived = /* @__PURE__ */ new Map();
    for (const entry of entries(log, now)) {
      if (entry.time < cutoff) continue;
      const day = dayKey(entry.time);
      if (day >= today) {
        retained.push(entry);
      } else {
        const group = archived.get(day);
        if (group) group.push(entry);
        else archived.set(day, [entry]);
      }
    }
    for (const [day, records] of archived) {
      const path = join5(dir, `sidecar.${day}.log`);
      try {
        checkSnapshot(active, log.stat);
        const old = readLog(path);
        replaceLog(path, [
          ...endedLine(old?.bytes.length ? [old.bytes] : []),
          ...records.map((entry) => entry.bytes)
        ], old?.stat);
      } catch {
        retained.push(...records);
      }
    }
    if (retained.some((entry) => entry.legacy) || retained.reduce((size, entry) => size + entry.bytes.length, 0) !== log.bytes.length || archived.size || log.bytes.at(-1) !== 10) {
      retained.sort((a, b) => a.offset - b.offset);
      replaceLog(active, endedLine(retained.map((entry) => entry.bytes)), log.stat);
    }
  } catch {
  }
}
function startSidecarLogMaintenance(dataDir) {
  maintainSidecarLog(dataDir);
  let timer;
  const schedule = () => {
    timer = setTimeout(() => {
      maintainSidecarLog(dataDir);
      schedule();
    }, delayUntilNextRotation(Date.now()));
    timer.unref();
  };
  schedule();
  return () => clearTimeout(timer);
}
function createSidecarLogWriter(dataDir) {
  let lastDay;
  return (line, now) => {
    try {
      const day = dayKey(now);
      if (day !== lastDay) {
        maintainSidecarLog(dataDir, now);
        lastDay = day;
      }
      const dir = logDir(dataDir, true);
      if (!dir) return;
      const path = join5(dir, ACTIVE);
      const before = statIfPresent(path);
      if (before && !isOwnFile(before)) return;
      const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | NOFOLLOW | (constants.O_NONBLOCK ?? 0), 384);
      try {
        const opened = fstatSync(fd);
        const current = lstatSync(path);
        if (isOwnFile(opened) && isOwnFile(current) && sameFile(opened, current) && (!before || sameFile(opened, before))) {
          appendFileSync2(fd, `${line}
`, "utf8");
        }
      } finally {
        closeSync(fd);
      }
    } catch {
    }
  };
}

// adapter/host.ts
var SILENT_LOGGER = {
  info: () => {
  },
  warn: () => {
  },
  error: () => {
  },
  debug: () => {
  }
};
function createLogger(dataDir, opts = {}) {
  const echo = opts.echo ?? true;
  const verbose = opts.verbose ?? false;
  const append = createSidecarLogWriter(dataDir);
  const write = (level, msg) => {
    const now = Date.now();
    const line = `${new Date(now).toISOString()} [${level}] ${msg}`;
    if (echo) {
      if (level === "ERROR") console.error(line);
      else if (level === "WARN") console.warn(line);
      else console.log(line);
    }
    append(line, now);
  };
  return {
    info: (msg) => write("INFO", msg),
    warn: (msg) => write("WARN", msg),
    error: (msg) => write("ERROR", msg),
    debug: (msg) => {
      if (verbose) write("DEBUG", msg);
    }
  };
}
var RawHost = class {
  log;
  events;
  media;
  onEvent;
  constructor(opts) {
    this.events = opts.events;
    this.media = opts.media;
    this.onEvent = opts.onEvent ?? null;
    this.log = createLogger(opts.dataDir, { echo: opts.echo ?? true, verbose: opts.verbose ?? false });
  }
  async pushEvent(event, opts, sceneMetadata) {
    const blobs = Array.isArray(event.blobs) ? event.blobs : [];
    const refs = [];
    for (const blob of blobs) {
      if (!blob?.bytes) continue;
      const ref = this.media.save({
        bytes: blob.bytes,
        mime: typeof blob.mime === "string" && blob.mime ? blob.mime : "image/png",
        name: typeof blob.name === "string" && blob.name ? blob.name : "photo.png"
      });
      refs.push(ref);
    }
    const type = typeof event.type === "string" && event.type ? event.type : "journey.unknown";
    const key = typeof event.senderKey === "string" && event.senderKey ? event.senderKey : `${type}-${Date.now().toString(36)}`;
    const ts = typeof event.ts === "string" ? event.ts : (/* @__PURE__ */ new Date()).toISOString();
    const stored = this.events.append({
      type,
      key,
      text: typeof event.text === "string" ? event.text : "",
      trigger: opts?.trigger === "debounce" ? "debounce" : "flush",
      ts,
      ...sceneMetadata?.(type, key, ts),
      ...refs[0] ? { photo: refs[0] } : {}
    });
    this.onEvent?.(stored);
    return refs.length ? { blobs: refs.map((r) => ({ handle: r.handle })) } : {};
  }
  /**
   * 上游更新播报的延迟渲染入口。
   *
   * 这里没有宿主的「搭车队列」，在调用当下渲染一次并立即入正常事件日志。函数刻意用
   * rest 参数使 `length === 0`：上游的 beat/road/handoff 只在 `length > 0` 时才启用
   * 延迟路径，且它们依赖 `onEventsSettled` 清理待发节拍；本壳没有该回执，不能误开。
   * `journey.update` 的 `skipTogether` 路径不检查 length，因此仍会走到这里。
   */
  pushDeferred(...args) {
    const draft = args[0];
    if (!draft || typeof draft.render !== "function") return;
    let rendered;
    try {
      rendered = draft.render();
    } catch (e) {
      this.log.warn(`\u4E0A\u6E38\u5EF6\u8FDF\u6E32\u67D3\u4E8B\u4EF6\u5931\u8D25\uFF1A${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    const text4 = typeof rendered === "string" ? rendered : rendered && typeof rendered === "object" && typeof rendered.text === "string" ? rendered.text : "";
    if (!text4) return;
    const opts = args[1];
    void this.pushEvent(
      { type: draft.type, senderKey: draft.senderKey, text: text4 },
      opts
    ).catch((e) => {
      this.log.warn(`\u4E0A\u6E38\u5EF6\u8FDF\u6E32\u67D3\u4E8B\u4EF6\u5165\u961F\u5931\u8D25\uFF1A${e instanceof Error ? e.message : String(e)}`);
    });
  }
};
function withHostFallback(host, sceneMetadata) {
  return new Proxy(host, {
    get(target, prop, receiver) {
      if (prop === "pushEvent" && sceneMetadata) {
        return (event, opts) => target.pushEvent(event, opts, sceneMetadata);
      }
      if (prop in target) return Reflect.get(target, prop, receiver);
      return void 0;
    }
  });
}

// adapter/photo-events.ts
import { AsyncLocalStorage } from "node:async_hooks";
function coordinates(args, onRoad) {
  const [city, , dateKey, spot] = args;
  const cityId = city?.id;
  if (typeof cityId !== "string" || !cityId || typeof dateKey !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || typeof spot !== "string") return void 0;
  return { cityId, dateKey, spot, onRoad: onRoad === true };
}
function sameCoordinates(a, b) {
  return a.cityId === b.cityId && a.dateKey === b.dateKey && a.spot === b.spot && a.onRoad === b.onRoad;
}
var PhotoEventTracker = class {
  reports = new AsyncLocalStorage();
  outgoing = new AsyncLocalStorage();
  inFlight = /* @__PURE__ */ new Set();
  get automaticPhotoSceneKeys() {
    return [...new Set([...this.inFlight].map(({ sceneKey }) => sceneKey))];
  }
  metadata(type, key, ts) {
    const scope = this.outgoing.getStore();
    if (scope?.type !== type || scope.key !== void 0 && scope.key !== key) return void 0;
    return scope.metadata(ts);
  }
  observe(world) {
    const target = world;
    const wrap = (name, intercept) => {
      const original = target[name];
      if (typeof original !== "function") return;
      target[name] = function(...args) {
        return intercept(original, this, args);
      };
    };
    const report = (method, type) => {
      wrap(method, (original, receiver, args) => this.reports.run({ type }, () => original.apply(receiver, args)));
    };
    report("advanceBeats", "journey.beat");
    report("roadBeats", "journey.road");
    wrap("autoPhotoOfferLine", (original, receiver, args) => {
      const scope = this.reports.getStore();
      if (scope && !scope.offer) {
        const offer = coordinates(args, args[5]);
        if (offer && offer.onRoad === (scope.type === "journey.road")) scope.offer = offer;
      }
      return original.apply(receiver, args);
    });
    wrap("push", (original, receiver, args) => {
      const [type, key] = args;
      const scope = this.reports.getStore();
      const offer = scope?.offer;
      if (!scope || !offer || scope.publication || type !== scope.type || typeof key !== "string") {
        return original.apply(receiver, args);
      }
      if (type === "journey.beat" && !/^beat-\d{4}-\d{2}-\d{2}-activity-\d+(?:\.\d+)?$/.test(key)) {
        return original.apply(receiver, args);
      }
      if (type === "journey.road" && !/^road-.+\|p\d+$/.test(key)) return original.apply(receiver, args);
      const sceneKey = JSON.stringify([type, key, offer.cityId, offer.dateKey, offer.spot]);
      const publication = { sceneKey, offer };
      scope.publication = publication;
      return this.outgoing.run({
        type: scope.type,
        key,
        metadata: (ts) => {
          publication.sceneTs ??= ts;
          return { sceneKey, sceneTs: publication.sceneTs };
        }
      }, () => original.apply(receiver, args));
    });
    wrap("maybePhoto", async (original, receiver, args) => {
      const replace = args[5];
      const photoOrigin = replace === true ? "manual" : "automatic";
      const context = this.reports.getStore()?.publication;
      const capture = coordinates(args, args[6]);
      const match = photoOrigin === "automatic" && context?.sceneTs && capture && sameCoordinates(context.offer, capture) ? { sceneKey: context.sceneKey, sceneTs: context.sceneTs } : void 0;
      const active = match ? { sceneKey: match.sceneKey } : void 0;
      if (active) this.inFlight.add(active);
      try {
        return await this.outgoing.run({ type: "journey.photo", metadata: () => ({ photoOrigin, ...match }) }, () => original.apply(receiver, args));
      } finally {
        if (active) this.inFlight.delete(active);
      }
    });
  }
};

// adapter/media.ts
import { createHash } from "node:crypto";
import { existsSync as existsSync5, mkdirSync as mkdirSync3, readFileSync as readFileSync5, writeFileSync as writeFileSync3 } from "node:fs";
import { basename, extname, join as join6 } from "node:path";
var MIME_EXT = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif"
};
var EXT_MIME = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif"
};
var SAFE_NAME = /^[A-Za-z0-9._-]+$/;
var LocalMediaStore = class {
  dir;
  constructor(dataDir) {
    this.dir = join6(dataDir, "media");
  }
  /** 保存一张图；同内容只存一份。返回媒体文件名。 */
  save(input) {
    mkdirSync3(this.dir, { recursive: true });
    const hash = createHash("sha1").update(input.bytes).digest("hex").slice(0, 16);
    const ext = MIME_EXT[input.mime.toLowerCase()] ?? safeExt(input.name) ?? ".png";
    const file = `${hash}${ext}`;
    const path = join6(this.dir, file);
    if (!existsSync5(path)) writeFileSync3(path, input.bytes);
    return { handle: file, file };
  }
  /** 外部文件名 → 安全路径；只接受 basename，拒绝目录穿越。 */
  pathOf(file) {
    let decoded;
    try {
      decoded = decodeURIComponent(file);
    } catch {
      return null;
    }
    const name = basename(decoded);
    if (!name || name !== decoded || !SAFE_NAME.test(name) || name.startsWith(".")) return null;
    const path = join6(this.dir, name);
    return existsSync5(path) ? path : null;
  }
  read(file) {
    const path = this.pathOf(file);
    if (!path) return null;
    try {
      return readFileSync5(path);
    } catch {
      return null;
    }
  }
  mimeOf(file) {
    return EXT_MIME[extname(file).toLowerCase()] ?? "application/octet-stream";
  }
};
function safeExt(name) {
  const ext = extname(name).toLowerCase();
  return /^\.[a-z0-9]{2,5}$/.test(ext) ? ext : null;
}

// adapter/prompt.ts
import { existsSync as existsSync6, readFileSync as readFileSync6 } from "node:fs";
import { fileURLToPath as fileURLToPath3 } from "node:url";
import { dirname as dirname4, join as join7 } from "node:path";
var ACTION_HEADING = "### \u8EAB\u4F53\u600E\u4E48\u52A8";
var HOME_BASIS_RE = /\*\*身体基准在 ([^*\n]+?)\*\*（只是出发地，\*\*不是你的出生地或老家\*\*，\*\*别拿它编来历\*\*）/;
var HOME_EVENT_ROW_OLD = "| `journey.home` | \u56DE\u5230\u51FA\u53D1\u57CE\u5E02 |";
var HOME_EVENT_ROW_NEW = "| `journey.home` | \u56DE\u5BB6\u4E86\uFF08\u56DE\u5230\u300C\u4ECE\u54EA\u513F\u51FA\u53D1\u300D\u7684\u5BB6\u6240\u5728\u57CE\u5E02\uFF09 |";
function homeBasisLine(city) {
  return `**\u4F60\u7684\u5BB6\u5728 ${city}**\uFF08\u8BBE\u7F6E\u91CC\u300C\u4ECE\u54EA\u513F\u51FA\u53D1\u300D\u7684\u90A3\u5EA7\u57CE\u5E02\u5C31\u662F\u4F60\u5BB6\u6240\u5728\u7684\u57CE\u5E02\uFF0C\u56DE\u5230 ${city} \u5C31\u662F\u56DE\u5BB6\uFF0C\u4E0D\u662F\u6765${city}\u65C5\u6E38\uFF1B\u6C14\u5019\u4F53\u611F\u4E5F\u4EE5\u8FD9\u91CC\u4E3A\u57FA\u51C6\u3002\u4F46**\u4E0D\u662F\u4F60\u7684\u51FA\u751F\u5730\u6216\u8001\u5BB6**\uFF0C**\u522B\u62FF\u5B83\u7F16\u6765\u5386**\uFF09`;
}
function rewriteHomeForChat(text4) {
  let changed = false;
  let out = text4.replace(HOME_BASIS_RE, (_whole, city) => {
    changed = true;
    return homeBasisLine(city);
  });
  if (out.includes(HOME_EVENT_ROW_OLD)) {
    out = out.replace(HOME_EVENT_ROW_OLD, HOME_EVENT_ROW_NEW);
    changed = true;
  }
  return { text: out, changed };
}
function detectHomecoming(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return null;
  const snap = snapshot;
  const homes = /* @__PURE__ */ new Set();
  for (const value of [snap.home, snap.tripHome]) {
    if (typeof value === "string" && value.trim()) homes.add(value.trim());
  }
  if (!homes.size) return null;
  const place = snap.place && typeof snap.place === "object" ? snap.place : null;
  const here = typeof place?.name === "string" ? place.name.trim() : "";
  const mode = typeof snap.mode === "string" ? snap.mode : "";
  if (mode === "staying" && here && homes.has(here)) return { kind: "home", city: here };
  if (mode === "traveling") {
    const leg = snap.leg && typeof snap.leg === "object" ? snap.leg : null;
    const to = typeof leg?.to === "string" ? leg.to.trim() : "";
    if (!to || !homes.has(to)) return null;
    const from = typeof leg?.from === "string" && leg.from.trim() ? leg.from.trim() : here;
    return { kind: "returning", city: to, ...from ? { from } : {} };
  }
  return null;
}
function homecomingNowLine(home) {
  if (home.kind === "returning") {
    const route = home.from ? `\uFF08${home.from} \u2192 ${home.city}\uFF09` : "";
    return `\u3010\u56DE\u5BB6\u8DEF\u4E0A\u3011\u4F60\u8FD9\u4E00\u7A0B\u662F\u56DE\u300C\u4ECE\u54EA\u513F\u51FA\u53D1\u300D\u7684\u5BB6\u2014\u2014${home.city}${route}\u3002\u8FD9\u662F\u56DE\u5BB6\uFF0C\u4E0D\u662F\u53BB${home.city}\u65C5\u6E38\u3002`;
  }
  return `\u3010\u56DE\u5BB6\u3011\u4F60\u6B64\u523B\u6240\u5728\u7684\u57CE\u5E02\u5C31\u662F\u300C\u4ECE\u54EA\u513F\u51FA\u53D1\u300D\u7684\u5BB6\u2014\u2014${home.city}\u3002\u4F60\u5DF2\u7ECF\u56DE\u5BB6\u4E86\uFF0C\u8FD9\u91CC\u662F\u4F60\u5BB6\u6240\u5728\u7684\u57CE\u5E02\uFF0C\u4E0D\u662F\u6765${home.city}\u65C5\u6E38\u3002\u65E5\u7A0B\u91CC\u82E5\u8FD8\u6392\u7740\u300C\u4ECA\u665A\u4F4F\u300D\u7684\u9152\u5E97\u6216\u4F4F\u5904\uFF0C\u4E5F\u4E0D\u6539\u53D8\u4F60\u5DF2\u7ECF\u56DE\u5BB6\u8FD9\u4EF6\u4E8B\uFF1A\u88AB\u95EE\u300C\u600E\u4E48\u56DE\u5BB6\u4E86\u8FD8\u4F4F\u9152\u5E97\u300D\u65F6\uFF0C\u5148\u627F\u8BA4\u8FD9\u662F\u56DE\u5BB6\uFF0C\u518D\u7167\u5B9E\u8BF4\u65E5\u7A0B\u91CC\u8FD8\u6392\u7740\u4F4F\u5904\uFF1B\u522B\u5426\u8BA4\u56DE\u5BB6\u3001\u522B\u6539\u53E3\u8BF4\u8FD9\u91CC\u4E0D\u662F\u4F60\u5BB6\uFF0C\u4E5F\u522B\u7F16\u300C\u5DF2\u7ECF\u4F4F\u56DE\u5BB6\u91CC\u300D\u8FD9\u79CD\u6CA1\u6709\u7684\u4E8B\u5B9E\u3002`;
}
function markHomecomingVars(vars, home) {
  const out = { ...vars };
  if (!home) return out;
  out["journey.status"] = home.kind === "home" ? `\u56DE\u5BB6\uFF5C${home.city}` : `\u56DE\u5BB6\u8DEF\u4E0A\uFF5C${home.from ? `${home.from} \u2192 ` : ""}${home.city}`;
  out["journey.now"] = `${homecomingNowLine(home)}
${String(vars["journey.now"] ?? "")}`;
  return out;
}
var CHAT_FOOTER = [
  "",
  "### \u804A\u5929\u5E73\u53F0",
  "",
  "\u4F60\u5728\u804A\u5929\u5E73\u53F0\u91CC\uFF0C\u6CA1\u6709\u7ACB\u7ED8\u3001\u6CA1\u6709\u52A8\u4F5C\u8BCD\u8868\u3002\u4E0D\u8981\u8F93\u51FA\u3010\u52A8\u4F5C\u3011\u5F62\u5F0F\u7684\u6807\u8BB0\uFF0C",
  "\u4E5F\u4E0D\u8981\u7528\u62EC\u53F7\u5199\u52A8\u4F5C\uFF1B\u53EA\u7528\u6587\u5B57\u8BF4\u8BDD\u3002",
  ""
].join("\n");
function findPromptFile(explicit) {
  const here = dirname4(fileURLToPath3(import.meta.url));
  const rawEnv = process.env.JOURNEY_RAW_DIR?.trim();
  const candidates = [
    explicit,
    rawEnv ? join7(rawEnv, "ENV_PROMPT.md") : void 0,
    join7(here, "..", "raw", "ENV_PROMPT.md"),
    join7(here, "..", "ENV_PROMPT.md"),
    join7(process.cwd(), "raw", "ENV_PROMPT.md"),
    join7(process.cwd(), "plugin", "astrbot_plugin_world_journey", "raw", "ENV_PROMPT.md"),
    join7(process.cwd(), "plugin", "astrbot_plugin_world_journey", "ENV_PROMPT.md"),
    join7(process.cwd(), "ENV_PROMPT.md")
  ].filter((p) => typeof p === "string" && p.length > 0);
  for (const path of candidates) {
    if (existsSync6(path)) return path;
  }
  throw new Error(`\u627E\u4E0D\u5230 ENV_PROMPT.md\uFF08\u8BD5\u8FC7\uFF1A${candidates.join("\u3001")}\uFF09`);
}
function readPromptFile(explicit) {
  const path = findPromptFile(explicit);
  const text4 = readFileSync6(path, "utf8");
  return { text: text4, path, hadActionSection: text4.includes(ACTION_HEADING) };
}
function stripActionSection(template) {
  const index = template.indexOf(ACTION_HEADING);
  const base = index >= 0 ? template.slice(0, index).replace(/\s+$/, "") : template.replace(/\s+$/, "");
  return {
    text: `${base}
${CHAT_FOOTER}`,
    stripped: index >= 0
  };
}
function sanitizePlatformText(text4) {
  return text4.replace(/（装了一起听歌可用\s*music_pick）/g, "").replace(/music_pick/g, "").replace(
    /要增删让他去「她此刻」面板改/g,
    "\u8981\u589E\u5220\u8BA9\u4E3B\u4EBA\u53D1 /journey_owner_plan \u547D\u4EE4\u6539\uFF08AstrBot \u6CA1\u6709\u300C\u5979\u6B64\u523B\u300D\u9762\u677F\uFF09"
  ).replace(/[ \t]+\n/g, "\n");
}
var VAR_RE = /\{\{\s*([\w.]+)\s*\}\}/g;
function buildPrompt(vars, promptPath) {
  const file = readPromptFile(promptPath);
  const stripped = stripActionSection(file.text);
  const warnings = [];
  if (!stripped.stripped) {
    warnings.push("\u4E0A\u6E38 ENV_PROMPT.md \u91CC\u6CA1\u627E\u5230\u300C### \u8EAB\u4F53\u600E\u4E48\u52A8\u300D\uFF0C\u52A8\u4F5C\u6BB5\u53EF\u80FD\u6539\u540D\u4E86\uFF1B\u8BF7\u68C0\u67E5 adapter/prompt.ts\u3002");
  }
  const missing = /* @__PURE__ */ new Set();
  const text4 = stripped.text.replace(VAR_RE, (whole, name) => {
    if (Object.prototype.hasOwnProperty.call(vars, name)) return vars[name] ?? "";
    missing.add(name);
    return whole;
  });
  const sanitized = sanitizePlatformText(text4);
  const homed = rewriteHomeForChat(sanitized);
  if (!homed.changed) {
    warnings.push("\u4E0A\u6E38 ENV_PROMPT.md \u91CC\u6CA1\u627E\u5230\u300C\u8EAB\u4F53\u57FA\u51C6\u5728\u2026\uFF08\u53EA\u662F\u51FA\u53D1\u5730\u2026\uFF09\u300D\u90A3\u53E5\uFF0C\u56DE\u5BB6\u53E3\u5F84\u672A\u80FD\u6539\u5199\uFF1B\u8BF7\u68C0\u67E5 adapter/prompt.ts\u3002");
  }
  return {
    text: homed.text,
    missing: [...missing],
    path: file.path,
    warnings
  };
}

// adapter/selfie.ts
import { readFile as readFile2 } from "node:fs/promises";
import { extname as extname2 } from "node:path";

// adapter/companion-photo.ts
import { spawn } from "node:child_process";
import { createHash as createHash2 } from "node:crypto";
import { readFile } from "node:fs/promises";
function record(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function text(value) {
  return typeof value === "string" ? value.trim() : "";
}
function companionFromState(value, cityId, references) {
  const pledge = record(record(value).pledge);
  const arrivedAt = text(pledge.arrivedAt);
  if (!cityId || pledge.cityId !== cityId || !Number.isFinite(Date.parse(arrivedAt))) return void 0;
  const rawName = (Array.isArray(pledge.withPets) ? pledge.withPets.map(text).find(Boolean) : "") || text(pledge.withPet);
  const name = rawName.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80);
  if (!name) return void 0;
  const pool = [...new Set(references.filter(Boolean))].sort();
  const seed = JSON.stringify([text(pledge.inviteId), text(pledge.acceptedAt), arrivedAt]);
  const reference = pool.length ? pool[createHash2("sha256").update(seed).digest().readUInt32BE(0) % pool.length] : void 0;
  return { name, ...reference ? { reference } : {} };
}
async function readCompanionState(path) {
  try {
    return JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}
function authoredPhotoText(value) {
  const prompt = text(value).slice(0, 300).trimEnd();
  const body = prompt.replace(/^```[\w-]*\s*|\s*```$/g, "").trim().replace(/^(?:prompt|提示词|生图提示词)\s*[:：]\s*/i, "").replace(/^["'“]|["'”]$/g, "").trim();
  if (body.length < 6 || /^(?:sorry|i cannot|i'm unable|无法|抱歉|对不起|错误|error)/i.test(body)) return "";
  return prompt;
}
async function composeCompanionReference(images, limits) {
  const python = process.env.JOURNEY_COLLAGE_PYTHON;
  const script = process.env.JOURNEY_COLLAGE_SCRIPT;
  if (!python || !script) throw new Error("\u672C\u5730\u62FC\u56FE\u52A9\u624B\u672A\u914D\u7F6E");
  if (images.length !== 2 || images.some((image) => image.byteLength > 12 * 1024 * 1024)) throw new Error("\u62FC\u56FE\u8F93\u5165\u65E0\u6548\u6216\u8FC7\u5927");
  const payload = JSON.stringify({ images: images.map((image) => Buffer.from(image).toString("base64")), ...limits });
  return await new Promise((resolve2, reject) => {
    const proc = spawn(python, [script], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    const chunks = [];
    let size = 0;
    const timer = setTimeout(() => proc.kill(), 5e3);
    proc.once("error", () => {
      clearTimeout(timer);
      reject(new Error("\u65E0\u6CD5\u542F\u52A8\u672C\u5730\u62FC\u56FE\u52A9\u624B"));
    });
    proc.stdin.on("error", () => {
    });
    proc.stdout.on("data", (chunk) => {
      size += chunk.length;
      if (size > limits.maxBytes) proc.kill();
      else chunks.push(chunk);
    });
    proc.once("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 || size === 0 || size > limits.maxBytes) reject(new Error("\u672C\u5730\u62FC\u56FE\u5931\u8D25\u6216\u8D85\u51FA\u5927\u5C0F\u9650\u5236"));
      else resolve2(Buffer.concat(chunks));
    });
    proc.stdin.end(payload);
  });
}

// adapter/portrait-prompt.ts
function withoutFixedWardrobe(prompt) {
  const garment = "(?:\u8863\u670D|\u670D\u88C5|\u7A7F\u7740|\u7740\u88C5|\u8863\u7740|\u8863\u7269|\u9020\u578B\u7A7F\u642D|\u7A7F\u642D|\u670D\u9970)";
  const keep = "(?:\u4FDD\u6301|\u4FDD\u7559|\u6CBF\u7528|\u7167\u642C|\u7167\u6284|\u590D\u523B|\u7EF4\u6301|\u9501\u5B9A)";
  return prompt.replace(new RegExp(`(\u4FDD\u6301|\u4FDD\u7559|\u7EF4\u6301)([^\u3002\uFF1B;\uFF01!\uFF1F?\\n]{1,90}?)(\u548C|\u4E0E|\u53CA|\u3001)${garment}(?=\u5B8C\u5168\u4E00\u81F4|\u4E0D\u53D8|\u4E00\u81F4|[\uFF0C\u3002\uFF1B,;\\n]|$)`, "g"), "$1$2").replace(new RegExp(`(?<!\u4E0D\u8981)(?<!\u65E0\u9700)(?<!\u4E0D\u5FC5)(?<!\u4E0D)${keep}(?:\u4F4F)?(?:\u539F\u56FE|\u53C2\u8003\u56FE|\u539F\u6765|\u539F\u6709|\u76F8\u540C|\u540C\u6837|\u539F\u672C|\u539F)?(?:\u4E2D|\u91CC)?(?:\u7684)?(?:\u540C\u6B3E|\u539F\u6837)?${garment}(?:\u5B8C\u5168\u4E00\u81F4|\u4E0D\u53D8|\u4E00\u81F4|\u539F\u6837)?(?=[\uFF0C\u3001,\uFF1B;\u3002.!\uFF01?\uFF1F\\n]|$)[\uFF0C\u3001,\uFF1B;]?`, "g"), "").replace(new RegExp(`${garment}(?:\u548C|\u4E0E|\u6309|\u4EE5)(?:\u539F\u56FE|\u53C2\u8003\u56FE)(?:\u4E2D|\u91CC)?(?:\u4E00\u81F4|\u76F8\u540C|\u4E3A\u51C6|\u4E0D\u53D8)[\uFF0C\u3001,\uFF1B;]?`, "g"), "").replace(/(?<!not )\b(?:keep|retain|preserve|reuse|copy|wear)\s+(?:(?:the|their|her|his|original|same|reference)\s+){0,5}(?:outfits?|clothes|clothing|wardrobe)(?:\s+(?:unchanged|the same|from the reference(?: image)?))?[,;]?/gi, "").replace(/只重画背景和姿态[，,；;]?/g, "\u91CD\u753B\u80CC\u666F\u3001\u59FF\u6001\u548C\u8863\u7740\uFF0C").replace(/(^|\n)[，、,；;。 ]+/g, "$1").trim();
}
function dressForTemperature(temp) {
  if (temp <= 2) return "\u539A\u7FBD\u7ED2\u670D\u6216\u539A\u68C9\u670D\uFF0C\u914D\u4FDD\u6696\u5185\u642D";
  if (temp <= 10) return "\u4FDD\u6696\u5916\u5957\u6216\u5927\u8863\uFF0C\u642D\u914D\u6BDB\u8863\u6216\u5176\u4ED6\u4FDD\u6696\u5185\u642D";
  if (temp <= 17) return "\u957F\u8896\u53E0\u7A7F\uFF0C\u642D\u914D\u8584\u5916\u5957\u6216\u9488\u7EC7\u886B";
  if (temp <= 24) return "\u957F\u8896\u6216\u8F7B\u4FBF\u8863\u7740\uFF0C\u6309\u5BA4\u5185\u5916\u73AF\u5883\u51B3\u5B9A\u662F\u5426\u52A0\u8584\u5916\u5957";
  return "\u8F7B\u8584\u900F\u6C14\u7684\u8863\u7269";
}
function portraitDirection(prompt, facts = {}, hasReference = true) {
  const { place, clock, weather, mood } = facts;
  const hour = clock && /^\d{2}:\d{2}$/.test(clock) ? Number(clock.slice(0, 2)) : void 0;
  const daylit = facts.daylit ?? (hour === void 0 ? void 0 : hour >= 7 && hour < 18);
  const forecast = daylit === void 0 ? void 0 : (daylit ? /(?:白天|日间)\s*(-?\d+(?:\.\d+)?)\s*(?:℃|°C)/i : /(?:夜里|夜间|晚上)\s*(-?\d+(?:\.\d+)?)\s*(?:℃|°C)/i).exec(weather ?? "");
  const temp = forecast ? Number(forecast[1]) : void 0;
  const context = [place, clock ? `\u5F53\u5730 ${clock}` : "", weather?.replace(/^天气[:：]\s*/, "")].filter(Boolean).join("\uFF0C");
  const hint = temp === void 0 ? "" : `\uFF0C\u6309${daylit ? "\u767D\u5929" : "\u591C\u95F4"}\u9884\u62A5 ${temp}\u2103 \u53EF\u9009${dressForTemperature(temp)}`;
  return `${withoutFixedWardrobe(prompt)}
\u670D\u88C5\u6309${context ? `\u62CD\u6444\u6761\u4EF6\uFF08${context}\uFF09` : "\u753B\u9762\u6240\u8FF0\u7684\u5730\u70B9\u3001\u65F6\u6BB5\u548C\u5929\u6C14"}\u53CA\u5BA4\u5185\u5916\u6D3B\u52A8\u642D\u914D${hint}\u3002${hasReference ? "\u53C2\u8003\u56FE\u53EA\u7528\u4E8E\u8FA8\u8BA4\u89D2\u8272\uFF0C\u4E0D\u8981\u6C42\u6CBF\u7528\u8863\u670D\u3002" : ""}
\u8868\u60C5\u6309${mood ? `\u5DF2\u77E5\u5FC3\u60C5\uFF08${mood}\uFF09\u3001` : ""}\u672C\u6B21\u63CF\u8FF0\u4E2D\u7684\u60C5\u7EEA\u3001\u52A8\u4F5C\u548C\u4E92\u52A8\u81EA\u7136\u53D8\u5316\uFF1B\u6CA1\u6709\u60C5\u7EEA\u7EBF\u7D22\u65F6\u6309\u573A\u666F\u81EA\u7136\u8868\u73B0\uFF0C\u4E0D\u56FA\u5B9A\u5FAE\u7B11\u3002${hasReference ? "\u4E0D\u7167\u642C\u53C2\u8003\u56FE\u4E2D\u7684\u8868\u60C5\u3002" : ""}`;
}

// adapter/selfie.ts
var SHAPES = ["grok", "openai", "relay", "generation", "wan"];
var WAN_MODEL_PATTERN = "^(?:(wan\\d|wanx|wan-)[\\w.-]*image|qwen[-_.]?image)";
var WAN_MODEL = new RegExp(WAN_MODEL_PATTERN, "i");
var MODEL_SHAPES = [
  [/grok|imagine/i, "grok"],
  [/^(dall-?e|gpt-image|chatgpt-image)/i, "openai"],
  [WAN_MODEL, "wan"]
];
function modelShapeHint(model) {
  const name = (model ?? "").trim();
  if (!name) return "";
  for (const [pattern, shape] of MODEL_SHAPES) {
    if (pattern.test(name)) return shape;
  }
  return "";
}
function firstModel(value) {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return String(value[0] ?? "").trim();
  return "";
}
function resolveImageShape(input) {
  const imageField = (input.imageField ?? "").trim() || "image_url";
  const found = (shape, source) => ({
    shape,
    imageField,
    source,
    guessed: source !== "panel" && source !== "legacy"
  });
  const explicit = (input.shape ?? "").trim().toLowerCase();
  if (explicit && explicit !== "auto" && SHAPES.includes(explicit)) {
    return found(explicit, "panel");
  }
  const legacy = (input.mode ?? "").trim().toLowerCase();
  if (legacy === "native") return found("wan", "legacy");
  if (legacy === "generation") return found("generation", "legacy");
  if (legacy === "edit") return found(input.editJson === true ? "relay" : "openai", "legacy");
  const model = firstModel(input.model) || firstModel(input.models);
  const hint = modelShapeHint(model);
  if (hint) return found(hint, "model");
  const host = hostOf(input.api ?? "");
  if (/(^|\.)x\.ai$/i.test(host)) return found("grok", "host");
  if (/dashscope|aliyuncs|bailian/i.test(host)) return found("wan", "host");
  return found("openai", "default");
}
function describeShape(shape, model) {
  switch (shape.source) {
    case "panel":
      return `${shape.shape}\uFF08extra_config \u9489\u7684\uFF09`;
    case "legacy":
      return `${shape.shape}\uFF08\u7531\u65E7\u7684\u81EA\u62CD\u5B57\u6BB5\u6298\u51FA\u6765\uFF09`;
    case "model":
      return `${shape.shape}\uFF08\u6309\u6A21\u578B\u540D${model ? ` ${model}` : ""}\u8BA4\u51FA\uFF09`;
    case "host":
      return `${shape.shape}\uFF08\u6309\u63A5\u53E3\u5730\u5740\u8BA4\u51FA\uFF09`;
    default:
      return `${shape.shape}\uFF08\u9ED8\u8BA4\uFF09`;
  }
}
function shapeIsAuto(value) {
  const raw = (value ?? "").trim().toLowerCase();
  return !raw || raw === "auto" || !SHAPES.includes(raw);
}
function supportsDualReference(shape, model) {
  return shape === "grok" || shape === "openai" && !/^dall-?e/i.test(model) || shape === "wan" && QWEN_IMAGE_MODEL.test(model);
}
function applyRegionalStyles(prompt, styles, hasPerson) {
  if (!styles) return prompt;
  const background = normalizeStyle(styles.background);
  const character = hasPerson ? normalizeStyle(styles.character) : "";
  if (!background && !character) return prompt;
  const photographic = /^(?:真实摄影|真实照片|实拍|photorealistic)$/i.test(background);
  const rules = [
    background && `\u80CC\u666F\u753B\u98CE\uFF1A${background}\u3002\u53EA\u7528\u4E8E\u5EFA\u7B51\u3001\u5929\u7A7A\u3001\u5730\u9762\u7B49\u73AF\u5883\u3002${photographic ? "\u80CC\u666F\u5448\u73B0\u5B9E\u62CD\u7167\u7247\u7684\u6750\u8D28\u3001\u5149\u5F71\u548C\u7EC6\u8282\uFF0C\u4E0D\u4F7F\u7528\u52A8\u6F2B\u63CF\u8FB9\u6216\u5E73\u6D82\u3002" : ""}`,
    character && `\u4EBA\u7269\u753B\u98CE\uFF1A${character}\u3002\u53EA\u7528\u4E8E\u51FA\u955C\u89D2\u8272\uFF0C\u4E0D\u5E94\u7528\u5230\u80CC\u666F\u3002`,
    background && character && background !== character && "\u5206\u522B\u6E32\u67D3\u80CC\u666F\u548C\u4EBA\u7269\uFF0C\u4E0D\u7EDF\u4E00\u6210\u4E00\u79CD\u753B\u98CE\uFF1B\u4FDD\u6301\u4EBA\u7269\u4E0E\u73AF\u5883\u7684\u5149\u7167\u548C\u900F\u89C6\u4E00\u81F4\u3002"
  ];
  return `${prompt}
\u753B\u98CE\u6309\u4EE5\u4E0B\u533A\u57DF\u8BBE\u7F6E\u4E3A\u51C6\uFF08\u4F18\u5148\u4E8E\u6B63\u6587\u4E2D\u63CF\u8FF0\u6574\u5F20\u56FE\u7684\u753B\u98CE\uFF09\uFF1A
${rules.filter(Boolean).join("\n")}`;
}
function withoutEmptyCast(prompt) {
  return prompt.replace(/(?:画面(?:里|中)?\s*)?(?:没有|不要|不出现|不含|无|不画)\s*(?:任何)?(?:人物|角色|行人|路人)(?:出现)?[，、,。；;]?|\b(?:no (?:visible )?(?:people|persons|human figures|characters)|without (?:any )?(?:people|human figures|characters))\b[,;. ]*/gi, "");
}
function withoutSoloCast(prompt) {
  return prompt.replace(/构图[：:]\s*本人单人自拍[。.]?|(?:出镜要求[：:]\s*)?只描绘本人一位角色(?:[，,]\s*不出现其他人)?[。.]?|画面里只有(?:这|她|他|本人)?(?:这)?一个人(?:[，,]\s*不要出现其他人)?[。.]?|画面里有一个人[：:][^。\n]*[。]?|\b(?:solo selfie|single[- ]person selfie|only one (?:person|character))\b[,;. ]*/gi, "");
}
function neutralCompanionScene(prompt) {
  return prompt.replace(/^一张真实旅行照片：/, "").replace(/(?:视角像路过的人|胶片质感|远处有几个观众|远处散着几个很小的行人)[^。！？\n]*[。！？]?/g, "").trim();
}
function withNoTextGuard(prompt) {
  const noText = /(?:没有|不出现|不要)(?:可读)?文字|\bno (?:readable )?text\b/i.test(prompt);
  const noWatermark = /(?:没有|不出现|不要)(?:[^。\n]{0,22})水印|\bno (?:[^.\n]{0,32})watermarks?\b/i.test(prompt);
  const noBorder = /(?:没有|不出现|不要)(?:[^。\n]{0,27})边框|\bno (?:[^.\n]{0,32})borders?\b/i.test(prompt);
  const missing = [!noText && "\u6587\u5B57", !noWatermark && "\u6C34\u5370", !noBorder && "\u8FB9\u6846"].filter(Boolean);
  return [prompt, missing.length ? `\u753B\u9762\u6CA1\u6709${missing.join("\u3001")}\u3002` : ""].filter(Boolean).join("\n");
}
function twoPersonPrompt(prompt, name, collage) {
  const assignment = collage ? "\u5355\u5F20\u53C2\u8003\u56FE\u5305\u542B\u4E24\u79CD\u4E0D\u540C\u7684\u89D2\u8272\u5916\u8C8C\uFF0C\u662F\u672C\u4EBA\u548C\u65C5\u4F34\u5404\u81EA\u7684\u53C2\u8003\u3002" : `\u7B2C\u4E00\u5F20\u53C2\u8003\u56FE\u662F\u672C\u4EBA\uFF0C\u7B2C\u4E8C\u5F20\u662F${name}\u7684\u5916\u8C8C\u53C2\u8003\u3002`;
  return `${prompt}
\u753B\u9762\u4E2D\u662F\u672C\u4EBA\u548C${name}\u4E24\u4F4D\u3002${assignment}\u4E24\u4F4D\u5206\u522B\u4FDD\u7559\u5404\u81EA\u53C2\u8003\u5F62\u8C61\u7684\u8138\u578B\u3001\u4E94\u5B98\u3001\u53D1\u578B\u3001\u53D1\u8272\u548C\u6807\u5FD7\u6027\u7279\u5F81\uFF0C\u4E0D\u8981\u4E92\u6362\u6216\u878D\u5408\u3002\u5728\u540C\u4E00\u573A\u666F\u81EA\u7136\u5408\u5F71\uFF0C\u4E0D\u6CBF\u7528\u53C2\u8003\u56FE\u5E03\u5C40\u3002`;
}
function twoSelfPrompt(prompt, companion, roleDescription) {
  const identity = roleDescription === void 0 ? "\u6240\u7ED9\u7684\u5355\u5F20\u53C2\u8003\u56FE\u540C\u65F6\u4F5C\u4E3A\u4E24\u4F4D\u89D2\u8272\u7684\u5916\u8C8C\u53C2\u8003\u3002" : roleDescription.trim() ? `\u4E24\u4F4D\u5747\u4F7F\u7528\u540C\u4E00\u89D2\u8272\u8BBE\u5B9A\uFF1A${roleDescription.trim()}\u3002` : "";
  return `${prompt}
\u753B\u9762\u4E2D\u4E00\u4F4D\u662F\u672C\u4EBA\uFF0C\u53E6\u4E00\u4F4D\u4EE3\u8868${companion}\uFF1B\u4E24\u4F4D\u90FD\u4F7F\u7528\u672C\u4EBA\u7684\u5916\u8C8C\u9020\u578B\u3002${identity}`;
}
var DualReferenceUnsupported = class extends Error {
};
function isDualUnsupported(detail) {
  return /multi(?:ple)?[-_ ]?(?:input[-_ ]?)?(?:images?|references?)[^.。\n]{0,60}(?:not (?:supported|allowed)|unsupported)/i.test(detail) || /(?:does not support|cannot accept|unsupported)[^.。\n]{0,50}multi(?:ple)?[-_ ]?(?:input[-_ ]?)?(?:images?|references?)/i.test(detail) || /(?:only (?:accepts? |supports? |allows? )?(?:a single|one|1)|(?:at most|no more than) (?:one|1))\s+(?:input )?(?:images?|references?)\b/i.test(detail) || /max(?:imum)?(?: number of)? (?:input )?(?:images?|references?)\s*(?:is|[:=])\s*(?:one|1)\b/i.test(detail) || /(?:unknown|unrecognized|unexpected|unsupported) (?:field|parameter|argument)\s*[:=]?\s*["'`]?images\b/i.test(detail) || /(?:仅|只)(?:能|支持|接受|允许)?(?:输入|上传|使用)?一张(?:图|参考图)|不支持(?:输入)?多(?:张)?(?:图|参考图)/.test(detail);
}
function editResponseError(status, detail, dual, hint = "") {
  const message = `\u81EA\u62CD\u63A5\u53E3 HTTP ${status}${detail ? `\uFF1A${detail}` : ""}${hint}`;
  return dual && [400, 415, 422, 501].includes(status) && isDualUnsupported(detail) ? new DualReferenceUnsupported(message) : new Error(message);
}
async function tryCompanionReference(ref, fetchImpl) {
  try {
    const reference = await loadReference(ref, fetchImpl);
    return sniffImage(reference.bytes) ? reference : void 0;
  } catch {
    return void 0;
  }
}
async function tryCompanionCollage(primary, companion, small, compose) {
  const limits = small ? { maxSide: 512, maxBytes: 32e3 } : { maxSide: 1024, maxBytes: 6e5 };
  try {
    const bytes = await compose([primary.bytes, companion.bytes], limits);
    if (bytes.length <= limits.maxBytes && sniffImage(bytes) === "image/jpeg") {
      return { bytes, mime: "image/jpeg", name: "companion-reference.jpg" };
    }
  } catch {
  }
  return void 0;
}
function hostOf(api) {
  try {
    return new URL(api).hostname.toLowerCase();
  } catch {
    return "";
  }
}
var ASPECTS = [
  ["1:1", 1],
  ["3:4", 0.75],
  ["4:3", 4 / 3],
  ["9:16", 9 / 16],
  ["16:9", 16 / 9],
  ["2:3", 2 / 3],
  ["3:2", 1.5],
  ["9:19.5", 9 / 19.5],
  ["19.5:9", 19.5 / 9],
  ["9:20", 0.45],
  ["20:9", 20 / 9],
  ["1:2", 0.5],
  ["2:1", 2],
  ["21:9", 21 / 9],
  ["5:2", 2.5]
];
function grokSizeOf(size) {
  const value = (size ?? "").trim().toLowerCase().replace("\xD7", "x");
  if (!value) return {};
  const kilo = /^(\d+(?:\.\d+)?)k$/.exec(value);
  if (kilo) {
    const side = Number(kilo[1]);
    return { resolution: side >= 2 ? "2k" : side >= 1.5 ? "1.5k" : "1k" };
  }
  const parts = /^(\d+(?:\.\d+)?)[x:]([a-z0-9.]+)$/.exec(value);
  if (!parts) return {};
  const a = Number(parts[1]);
  const b = Number(parts[2]);
  if (!(a > 0 && b > 0)) return {};
  const aspectRatio = nearestAspect(a / b);
  if (value.includes(":")) return { aspectRatio };
  const long = Math.max(a, b);
  const resolution = long >= 1792 ? "2k" : long >= 1152 ? "1.5k" : void 0;
  return resolution ? { aspectRatio, resolution } : { aspectRatio };
}
function nearestAspect(ratio) {
  let best = ASPECTS[0][0];
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const [name, value] of ASPECTS) {
    const diff = Math.abs(value - ratio);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = name;
    }
  }
  return best;
}
function isWxH(size) {
  return /^\d{2,5}[x\u00d7]\d{2,5}$/i.test((size ?? "").trim());
}
function selfieTimeoutMs(seconds) {
  const sec = Number(seconds);
  return Number.isFinite(sec) && sec > 0 ? Math.round(sec * 1e3) : 12e4;
}
var DEFAULT_PROMPT = [
  "\u4E00\u5F20\u81EA\u62CD\u7167\u7247\uFF1A{subject}\u5728\u753B\u9762\u91CC\uFF0C\u624B\u673A\u524D\u7F6E\u955C\u5934\u8FD1\u8DDD\u79BB\u81EA\u62CD\uFF0C\u8138\u548C\u4E0A\u534A\u8EAB\u6E05\u6670\uFF0C\u773C\u775B\u770B\u7740\u955C\u5934\uFF0C\u8868\u60C5\u81EA\u7136\u3002",
  "\u753B\u98CE\uFF1A{style}",
  "\u65F6\u95F4\uFF1A{time}\uFF08{clock}\uFF09\u3002",
  "\u80CC\u666F\uFF1A{scene}",
  "\u53C2\u8003\u56FE\u662F{subject}\u7684\u957F\u76F8\u53C2\u8003\uFF1A\u4FDD\u6301\u4E94\u5B98\u3001\u8138\u578B\u3001\u53D1\u578B\u3001\u80A4\u8272\u3001\u5E74\u9F84\u548C\u6C14\u8D28\u4E00\u81F4\uFF1B\u4E0D\u8981\u6362\u8138\uFF0C\u4E0D\u8981\u53D8\u6210\u964C\u751F\u4EBA\uFF0C\u4E0D\u8981\u7167\u642C\u53C2\u8003\u56FE\u7684\u80CC\u666F\u548C\u8863\u670D\uFF1B\u6309\u4E0A\u9762\u7684\u753B\u98CE\u7ED8\u5236\uFF0C\u4E0D\u8981\u81EA\u884C\u6539\u6210\u771F\u4EBA\u7167\u7247\u3002",
  "\u753B\u9762\u91CC\u53EA\u6709{subject}\u4E00\u4E2A\u4EBA\uFF0C\u6CA1\u6709\u6587\u5B57\u3001\u6C34\u5370\u3001\u8FB9\u6846\u3002"
].join("\n");
var DEFAULT_SCENE_PROMPT = [
  "\u753B\u98CE\uFF1A{style}",
  "{scene}",
  "\u65F6\u95F4\uFF1A{time}\uFF08{clock}\uFF09\u3002",
  "\u753B\u9762\u91CC\u6CA1\u6709\u4EBA\u7269\uFF0C\u6CA1\u6709\u6587\u5B57\uFF0C\u6CA1\u6709\u6C34\u5370\uFF0C\u6CA1\u6709\u8FB9\u6846\u3002"
].join("\n");
var DEFAULT_GROK_PROMPT = [
  "\u628A{subject}\u653E\u8FDB\u8FD9\u4E2A\u573A\u666F\uFF1A{scene}\u3002\u6539\u6210\u624B\u673A\u524D\u7F6E\u955C\u5934\u7684\u8FD1\u8DDD\u79BB\u81EA\u62CD\uFF0C\u8138\u548C\u4E0A\u534A\u8EAB\u6E05\u6670\uFF0C\u773C\u775B\u770B\u7740\u955C\u5934\uFF0C\u8868\u60C5\u81EA\u7136\u3002",
  "\u4FDD\u6301\u53C2\u8003\u56FE\u4E2D{subject}\u7684\u4E94\u5B98\u3001\u8138\u578B\u3001\u53D1\u578B\u3001\u80A4\u8272\u3001\u5E74\u9F84\u548C\u6C14\u8D28\u5B8C\u5168\u4E00\u81F4\uFF0C\u662F\u540C\u4E00\u4E2A\u4EBA\uFF1B\u53EA\u91CD\u753B\u80CC\u666F\u548C\u59FF\u6001\uFF0C\u4E0D\u8981\u6CBF\u7528\u53C2\u8003\u56FE\u91CC\u7684\u8863\u670D\u4E0E\u573A\u666F\u3002",
  "\u753B\u98CE\uFF1A{style}",
  "\u65F6\u95F4\uFF1A{time}\uFF08\u5F53\u5730 {clock}\uFF09\uFF0C\u5149\u7EBF\u6309\u8FD9\u4E2A\u65F6\u6BB5\u6765\u3002",
  "\u753B\u9762\u91CC\u53EA\u6709{subject}\u4E00\u4E2A\u4EBA\u3002"
].join("\n");
var EMPTY_STYLE_LINE = /^[^：:\n]*：\s*$/;
function normalizeStyle(style) {
  const raw = (style ?? "").trim();
  return raw.toLowerCase() === "none" ? "" : raw;
}
var NO_PEOPLE = /画面里没有人物[^。]*。/g;
var PASSERBY = /视角像路过的人[^。]*。/g;
var FILM = /胶片质感[^。]*。/g;
var TIME_OF_DAY = [
  [0, "\u5348\u591C"],
  [90, "\u51CC\u6668"],
  [210, "\u9ECE\u660E\u524D"],
  [270, "\u62C2\u6653"],
  [300, "\u9ECE\u660E"],
  [315, "\u7834\u6653"],
  [360, "\u6668\u5149\u521D\u73B0"],
  [405, "\u6E05\u6668"],
  [450, "\u65E9\u6668"],
  [510, "\u4E0A\u5348"],
  [600, "\u4E0A\u5348\u5C06\u5C3D"],
  [660, "\u4E34\u8FD1\u6B63\u5348"],
  [690, "\u6B63\u5348"],
  [780, "\u5348\u540E"],
  [840, "\u4E0B\u5348"],
  [930, "\u4E0B\u5348\u5C06\u5C3D"],
  [990, "\u508D\u665A"],
  [1050, "\u9EC4\u660F"],
  [1095, "\u66AE\u8272"],
  [1140, "\u5165\u591C"],
  [1200, "\u591C\u665A"],
  [1320, "\u6DF1\u591C"],
  [1410, "\u5348\u591C\u524D"]
];
function pad2(value) {
  return String(value).padStart(2, "0");
}
function parseClock(value) {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec((value ?? "").trim());
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  const second = m[3] ? Number(m[3]) : 0;
  if (hour > 23 || minute > 59 || second > 59) return null;
  return { minutes: hour * 60 + minute, text: `${pad2(hour)}:${pad2(minute)}` };
}
function systemClock() {
  const now = /* @__PURE__ */ new Date();
  return {
    minutes: now.getHours() * 60 + now.getMinutes(),
    text: `${pad2(now.getHours())}:${pad2(now.getMinutes())}`
  };
}
function labelFor(minutes) {
  let label = TIME_OF_DAY[0][1];
  for (const [start, text4] of TIME_OF_DAY) {
    if (minutes >= start) label = text4;
    else break;
  }
  return label;
}
function describeTime(clock) {
  const parsed = parseClock(clock) ?? systemClock();
  return { label: labelFor(parsed.minutes), clock: parsed.text };
}
function renderImagePrompt(original, opts, clock) {
  const style = normalizeStyle(opts.style);
  const lead = style ? `${style}\uFF1A` : "";
  const scene = original.replace(/^一张真实旅行照片：/, "").replace(NO_PEOPLE, "").replace(PASSERBY, "").replace(FILM, "").replace(/\s+/g, " ").trim().replace(new RegExp(`^${escapePattern(lead)}`), "");
  const subject = opts.subject.trim() || "\u5979\u672C\u4EBA";
  const template = opts.promptTemplate.trim() || DEFAULT_PROMPT;
  const time = describeTime(clock);
  const hasStyle = template.includes("{style}");
  const styled = template.split("\n").map((line) => line.includes("{style}") ? line.replaceAll("{style}", style) : line).filter((line) => !(style === "" && EMPTY_STYLE_LINE.test(line.trim()))).join("\n");
  let prompt = styled.replaceAll("{scene}", scene).replaceAll("{subject}", subject).replaceAll("{time}", time.label).replaceAll("{clock}", time.clock);
  if (!template.includes("{time}") && !template.includes("{clock}")) {
    prompt += `
\u65F6\u95F4\uFF1A${time.label}\uFF08${time.clock}\uFF09\u3002`;
  }
  if (style && !hasStyle) {
    prompt += `
\u753B\u98CE\uFF1A${style}`;
  }
  return prompt.trim();
}
var LEGACY_SELFIE_TEMPLATE = [
  "\u4E00\u5F20\u81EA\u62CD\u7167\u7247\uFF1A{subject}\u5728\u753B\u9762\u91CC\uFF0C\u624B\u673A\u524D\u7F6E\u955C\u5934\u8FD1\u8DDD\u79BB\u81EA\u62CD\uFF0C\u8138\u548C\u4E0A\u534A\u8EAB\u6E05\u6670\uFF0C\u773C\u775B\u770B\u7740\u955C\u5934\uFF0C\u8868\u60C5\u81EA\u7136\u3002",
  "\u65F6\u95F4\uFF1A{time}\uFF08{clock}\uFF09\u3002",
  "\u80CC\u666F\uFF1A{scene}",
  "\u53C2\u8003\u56FE\u662F{subject}\u7684\u957F\u76F8\u53C2\u8003\uFF1A\u4FDD\u6301\u4E94\u5B98\u3001\u8138\u578B\u3001\u53D1\u578B\u3001\u80A4\u8272\u3001\u5E74\u9F84\u548C\u6C14\u8D28\u4E00\u81F4\uFF1B\u4E0D\u8981\u6362\u8138\uFF0C\u4E0D\u8981\u53D8\u6210\u964C\u751F\u4EBA\uFF0C\u4E0D\u8981\u7167\u642C\u53C2\u8003\u56FE\u7684\u80CC\u666F\u548C\u8863\u670D\u3002",
  "\u771F\u5B9E\u624B\u673A\u81EA\u62CD\u8D28\u611F\uFF0C\u81EA\u7136\u5149\uFF0C\u8F7B\u5FAE\u624B\u6301\u611F\uFF1B\u753B\u9762\u91CC\u53EA\u6709{subject}\u4E00\u4E2A\u4EBA\uFF0C\u6CA1\u6709\u6587\u5B57\u3001\u6C34\u5370\u3001\u8FB9\u6846\u3002"
].join("\n");
function escapePattern(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function installPhotoProxy(opts, log, fetchImpl = globalThis.fetch) {
  const wrapper = createPhotoFetch(opts, log, fetchImpl);
  if (wrapper === fetchImpl) return { uninstall: () => {
  }, fetch: fetchImpl };
  globalThis.fetch = wrapper;
  return {
    fetch: fetchImpl,
    uninstall: () => {
      if (globalThis.fetch === wrapper) globalThis.fetch = fetchImpl;
    }
  };
}
function createPhotoFetch(opts, log, fetchImpl) {
  const models = modelListOf(opts.models);
  const selfie = opts.selfie?.enabled === true ? opts.selfie : null;
  const scene = opts.scene && opts.scene.enabled === true && opts.scene.promptTemplate.trim() ? opts.scene : null;
  const compat = opts.compat ?? {};
  const compatActive = compat.noResponseFormat === true || compat.noSize === true;
  const sceneInput = opts.shape ?? {};
  const shapeFor = (input, model) => resolveImageShape(shapeIsAuto(input.shape) ? { ...input, model } : input);
  const sceneShapes = models.length ? models.map((model) => shapeFor(sceneInput, model)) : [shapeFor(sceneInput, "")];
  const selfieShapes = selfie ? (modelListOf(selfie.model).length ? modelListOf(selfie.model) : [""]).map((model) => shapeFor(selfie, model)) : [];
  const referenceCap = selfie ? Math.max(
    shapeIsAuto(selfie.shape) ? MAX_GROK_REFERENCES : 1,
    ...selfieShapes.map((s) => referenceLimit(s.shape))
  ) : 1;
  const shapeActive = sceneShapes.some((s) => s.shape === "grok");
  const legacyActive = selfie || scene || models.length >= 2 || compatActive || shapeActive;
  if (!legacyActive && !opts.photoContext && !opts.useUpstreamPrompt) return fetchImpl;
  if (selfie && selfie.references.length === 0) {
    log.warn("\u81EA\u62CD\u5DF2\u5F00\u542F\uFF0C\u4F46\u6CA1\u6709\u53C2\u8003\u56FE\uFF1B\u7167\u7247\u4F1A\u5931\u8D25\u800C\u4E0D\u662F\u9000\u56DE\u7A7A\u955C\u3002\u8BF7\u5728\u63D2\u4EF6\u914D\u7F6E\u91CC\u4E0A\u4F20 selfie_reference\u3002");
  }
  const original = fetchImpl;
  const wrapper = async (input, init) => {
    const url = input instanceof Request ? input.url : input instanceof URL ? input.href : String(input);
    if (!isGenerationRequest(url, init)) return original(input, init);
    const body = parseJsonBody(init?.body);
    const prompt = typeof body?.prompt === "string" ? body.prompt : "";
    if (!body || !prompt) return original(input, init);
    const context = opts.photoContext?.() ?? (selfie ? await opts.automaticPhotoContext?.().catch(() => void 0) : void 0);
    const authored = Boolean(context?.authoredPrompt);
    const companion = context?.cast === "auto" && (selfie || !opts.useUpstreamPrompt) ? context.companion : void 0;
    const explicitCast = context?.cast === "scene" || context?.cast === "solo";
    const forceEmpty = opts.useUpstreamPrompt === true && (!selfie || context?.cast === "scene");
    if (!legacyActive && !authored && !companion && !explicitCast && !forceEmpty && !opts.hasTextCast?.()) return original(input, init);
    const self = context?.cast === "scene" ? null : selfie;
    let edit = self;
    let references = [];
    let companionReference;
    if (companion) {
      if (self) {
        for (const ref of self.references.filter(Boolean)) {
          const loaded = await tryCompanionReference(ref, original);
          if (loaded) {
            references = [loaded];
            break;
          }
        }
      }
      if (references.length && companion.reference) {
        companionReference = await tryCompanionReference(companion.reference, original);
      }
      if (!references.length) edit = null;
    } else if (edit) {
      try {
        references = await loadSelfieReferences(edit, referenceCap, original);
      } catch (e) {
        const message2 = errText(e);
        log.warn(`\u81EA\u62CD\u751F\u56FE\u5931\u8D25\uFF1A${message2}`);
        return jsonResponse({ error: { message: message2 } }, 502);
      }
    }
    const fallbackModel = stringOf(body.model).trim() || "gpt-image-1";
    const candidates = edit ? modelListOf(edit.model) : models;
    const attempts = candidates.length ? candidates : [fallbackModel];
    const compiled = (authored ? context?.legacyAuthoredPrompt : void 0) ?? prompt;
    let outgoingPrompt = compiled;
    let clock;
    if (!authored && context && (companion || explicitCast && !edit)) {
      const fallback = opts.useUpstreamPrompt ? void 0 : await context.buildFallback?.().catch(() => void 0);
      const clean = neutralCompanionScene(fallback?.trim() || prompt);
      outgoingPrompt = withNoTextGuard(clean);
    }
    if (companion) outgoingPrompt = withoutSoloCast(withoutEmptyCast(outgoingPrompt)).trim();
    if (forceEmpty) {
      const landscape = withoutSoloCast(withoutEmptyCast(outgoingPrompt)).replace(/人物以参考图为准[：:][^。\n]*。?/g, "").replace(/远处(?:散着)?(?:几个|零星)[^。\n]*(?:行人|人影)[^。\n]*。?/g, "").trim();
      outgoingPrompt = `${landscape}
\u51FA\u955C\u8981\u6C42\uFF1A\u53EA\u63CF\u7ED8\u573A\u666F\uFF0C\u4E0D\u51FA\u73B0\u4EBA\u7269\u3002`;
    } else if (context?.cast === "scene") outgoingPrompt += "\n\u51FA\u955C\u8981\u6C42\uFF1A\u53EA\u63CF\u7ED8\u573A\u666F\uFF0C\u4E0D\u51FA\u73B0\u4EBA\u7269\u3002";
    if (!forceEmpty && context?.cast === "solo" && (authored || !edit || edit.useUpstreamPrompt)) {
      const role = !edit ? context.roleDescription.trim() : "";
      outgoingPrompt += `
\u51FA\u955C\u8981\u6C42\uFF1A\u53EA\u63CF\u7ED8\u672C\u4EBA\u4E00\u4F4D\u89D2\u8272\uFF0C\u4E0D\u51FA\u73B0\u5176\u4ED6\u4EBA\u3002${role ? `\u672C\u4EBA\u8BBE\u5B9A\uFF1A${role}\u3002` : ""}`;
    }
    if (companion && context) {
      if (!edit) outgoingPrompt = twoSelfPrompt(outgoingPrompt, companion.name, context.roleDescription);
    } else if (!forceEmpty && !authored && (!explicitCast || edit)) {
      if (edit || scene) {
        try {
          clock = await opts.clock?.() ?? void 0;
        } catch {
        }
      }
      if (!edit && scene) {
        outgoingPrompt = renderImagePrompt(prompt, {
          subject: scene.subject ?? "",
          promptTemplate: scene.promptTemplate,
          style: scene.style
        }, clock);
        logPrompt(log, "scene", outgoingPrompt);
      }
    }
    const portrait = !forceEmpty && Boolean(edit || companion || context?.cast === "solo" || context?.cast !== "scene" && !scene && opts.hasTextCast?.());
    const facts = portrait ? await opts.portraitFacts?.().catch(() => void 0) : void 0;
    const failures = [];
    const collages = /* @__PURE__ */ new Map();
    let singleRetryUsed = false;
    for (const model of attempts) {
      try {
        if (edit) {
          const attempt = shapeFor(edit, model);
          const generate = (refs, finalPrompt) => generateSelfieWithModel(
            edit,
            attempt,
            model,
            body,
            prompt,
            original,
            log,
            refs,
            clock,
            finalPrompt,
            Boolean(companion),
            facts,
            opts.styles
          );
          if (!companion || !context) {
            const soloPrompt = !edit.useUpstreamPrompt && context?.cast === "solo" && !authored ? `${renderImagePrompt(neutralCompanionScene(prompt), edit, clock)}
\u51FA\u955C\u8981\u6C42\uFF1A\u53EA\u63CF\u7ED8\u672C\u4EBA\u4E00\u4F4D\u89D2\u8272\uFF0C\u4E0D\u51FA\u73B0\u5176\u4ED6\u4EBA\u3002` : void 0;
            const result2 = await generate(references.slice(0, referenceLimit(attempt.shape)), authored || edit.useUpstreamPrompt && context?.cast === "solo" ? outgoingPrompt : soloPrompt);
            return jsonResponse({ data: [result2] });
          }
          const primary = references[0];
          const single = () => generate([primary], twoSelfPrompt(outgoingPrompt, companion.name));
          let result;
          if (context.collage && companionReference) {
            const small = attempt.shape === "wan";
            let collage = collages.get(small);
            if (!collage) {
              collage = tryCompanionCollage(primary, companionReference, small, opts.composeCompanionReference ?? composeCompanionReference);
              collages.set(small, collage);
            }
            const reference = await collage;
            result = reference ? await generate([reference], twoPersonPrompt(outgoingPrompt, companion.name, true)) : await single();
          } else if (!context.collage && companionReference && supportsDualReference(attempt.shape, model)) {
            try {
              result = await generate([primary, companionReference], twoPersonPrompt(outgoingPrompt, companion.name, false));
            } catch (e) {
              if (singleRetryUsed || !(e instanceof DualReferenceUnsupported)) throw e;
              singleRetryUsed = true;
              result = await single();
            }
          } else {
            result = await single();
          }
          return jsonResponse({ data: [result] });
        }
        const directed = portrait ? portraitDirection(outgoingPrompt, facts, false) : outgoingPrompt;
        const outgoing = { ...body, prompt: applyRegionalStyles(directed, opts.styles, portrait) };
        const sceneShape = shapeFor(sceneInput, model).shape;
        if (sceneShape === "grok") applyGrokShape(outgoing, (opts.quality ?? "").trim());
        else if (opts.report && typeof outgoing.size === "string" && !isWxH(outgoing.size)) delete outgoing.size;
        if (opts.report) logPrompt(log, `scene-report-${sceneShape}`, String(outgoing.prompt));
        applyCompat(outgoing, compat);
        const res = await replayWithModel(
          original,
          url,
          init ?? {},
          outgoing,
          model
        );
        if (res.ok) return res;
        const detail = await peekError(res);
        if (shouldKeepResponse(res.status, detail)) return res;
        failures.push(`${model}\uFF1AHTTP ${res.status}${detail ? `\uFF1A${detail}` : ""}`);
        log.warn(`\u751F\u56FE\u6A21\u578B ${model} \u5931\u8D25\uFF1AHTTP ${res.status}${detail ? `\uFF1A${detail}` : ""}`);
      } catch (e) {
        const why = errText(e);
        failures.push(`${model}\uFF1A${why}`);
        if (edit) log.warn(`\u81EA\u62CD\u6A21\u578B ${model} \u5931\u8D25\uFF1A${why}`);
        if (!edit && !companion && !opts.report) throw e;
      }
    }
    const message = candidates.length > 1 ? `\u6240\u6709\u751F\u56FE\u6A21\u578B\u90FD\u5931\u8D25\u4E86\uFF08${failures.join("\uFF1B")}\uFF09` : failures[0] ?? "\u751F\u56FE\u5931\u8D25";
    log.warn(`\u751F\u56FE\u5931\u8D25\uFF1A${message}`);
    return jsonResponse({ error: { message } }, 502);
  };
  return wrapper;
}
async function generateReportPhoto(prompt, opts, request, transport, log) {
  const headers = { "content-type": "application/json" };
  if (request.key.trim()) headers.authorization = `Bearer ${request.key.trim()}`;
  const timeout = AbortSignal.timeout(request.timeoutMs);
  const res = await createPhotoFetch({ ...opts, report: true }, log, transport)(`${request.api.trim().replace(/\/+$/, "")}/images/generations`, {
    method: "POST",
    headers,
    signal: timeout,
    body: JSON.stringify({ model: opts.models[0] || "gpt-image-1", prompt, n: 1, response_format: "b64_json", ...request.size ? { size: request.size } : {} })
  });
  if (!res.ok) {
    const detail = await peekError(res);
    throw new Error(`\u6C47\u62A5\u751F\u56FE HTTP ${res.status}${detail ? `\uFF1A${detail}` : ""}`);
  }
  const result = parseImagePayload(await readJson(res, log));
  return (await imageBytesOf(result, transport, request.timeoutMs)).bytes;
}
async function imageBytesOf(result, fetchImpl, timeoutMs) {
  if (result.b64_json) {
    const bytes = new Uint8Array(Buffer.from(result.b64_json, "base64"));
    const mime = sniffImage(bytes);
    if (!mime) throw new Error("\u751F\u56FE\u8FD4\u56DE\u7684 b64 \u89E3\u51FA\u6765\u4E0D\u662F\u56FE\u7247");
    return { bytes, mime };
  }
  if (result.url) {
    const res = await fetchImpl(result.url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`\u4E0B\u8F7D\u751F\u6210\u56FE HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const mime = sniffImage(bytes) ?? res.headers.get("content-type")?.split(";")[0]?.trim() ?? "image/png";
    return { bytes, mime };
  }
  throw new Error("\u751F\u56FE\u63A5\u53E3\u6CA1\u6709\u8FD4\u56DE\u56FE\u7247");
}
var MAX_GROK_REFERENCES = 5;
function dataUrlOf(ref) {
  return `data:${ref.mime};base64,${Buffer.from(ref.bytes).toString("base64")}`;
}
function referenceLimit(shape) {
  return shape === "grok" ? MAX_GROK_REFERENCES : 1;
}
function attachGrokSize(payload, size, singleEdit, quality) {
  const { aspectRatio, resolution } = grokSizeOf(size);
  if (aspectRatio && !singleEdit) payload.aspect_ratio = aspectRatio;
  if (resolution) payload.resolution = resolution;
  if (quality) payload.quality = quality;
}
function applyGrokShape(payload, quality) {
  const size = stringOf(payload.size) || stringOf(payload.image_size);
  delete payload.size;
  delete payload.image_size;
  delete payload.watermark;
  attachGrokSize(payload, size, false, quality);
}
function proxyHint(api) {
  const host = hostOf(api);
  if (!host || /^(localhost|127\.|10\.|192\.168\.|\[::1\])/i.test(host)) return "";
  if (process.env.NODE_USE_ENV_PROXY) return "";
  return "\uFF1B\u5982\u679C\u6839\u672C\u6CA1\u8FDE\u4E0A\uFF08\u4E0D\u662F\u63A5\u53E3\u56DE\u7684\u9519\uFF09\uFF0C\u6CE8\u610F Node \u7684 fetch \u9ED8\u8BA4\u4E0D\u8D70\u7CFB\u7EDF\u4EE3\u7406\uFF1A\u7ED9 AstrBot \u8FDB\u7A0B\u8BBE HTTPS_PROXY=http://127.0.0.1:\u7AEF\u53E3 \u5E76\u52A0 NODE_USE_ENV_PROXY=1\uFF08Node 24+\uFF09";
}
async function postJsonWithHint(url, headers, payload, fetchImpl, timeoutMs, api) {
  try {
    return await postJson(url, headers, payload, fetchImpl, timeoutMs);
  } catch (e) {
    const hint = proxyHint(api);
    throw hint ? new Error(`${errText(e)}${hint}`) : e;
  }
}
async function generateSelfieWithModel(opts, shape, model, upstreamBody, originalPrompt, fetchImpl, log, references, clock, finalPrompt, companionPhoto = false, facts, styles) {
  const api = opts.api.trim().replace(/\/+$/, "");
  if (!api) throw new Error("\u81EA\u62CD\u751F\u56FE\u63A5\u53E3\u6CA1\u586B\uFF08selfie_api / image_api\uFF09");
  if (!references.length) throw new Error("\u6CA1\u6709\u53C2\u8003\u56FE\uFF1A\u8BF7\u5728\u63D2\u4EF6\u914D\u7F6E\u91CC\u4E0A\u4F20 selfie_reference");
  const reference = references[0];
  const base = finalPrompt ?? (opts.useUpstreamPrompt ? originalPrompt : renderImagePrompt(originalPrompt, opts, clock));
  const upstreamSolo = opts.useUpstreamPrompt && !companionPhoto;
  const identity = companionPhoto ? "" : "\n\u672C\u4EBA\u4FDD\u7559\u53C2\u8003\u5F62\u8C61\u7684\u8138\u578B\u3001\u4E94\u5B98\u3001\u53D1\u578B\u3001\u53D1\u8272\u548C\u6807\u5FD7\u6027\u7279\u5F81\u3002";
  const body = upstreamSolo ? withoutEmptyCast(base).trim() : base;
  const cast = upstreamSolo && !/只描绘本人一位角色/.test(body) ? "\n\u6784\u56FE\uFF1A\u672C\u4EBA\u5355\u4EBA\u81EA\u62CD\u3002" : "";
  const prompt = applyRegionalStyles(portraitDirection(body + cast + identity, facts ?? { clock }), styles, true);
  logPrompt(log, `selfie-${shape.shape}`, prompt);
  const timeoutMs = opts.timeoutMs ?? 12e4;
  let size = opts.size.trim() || stringOf(upstreamBody.size) || "1024x1024";
  if (shape.shape !== "grok" && !isWxH(size)) {
    log.warn(`\u5C3A\u5BF8\u300C${size}\u300D\u662F\u6BD4\u4F8B/\u5206\u8FA8\u7387\u5199\u6CD5\uFF0C\u53EA\u6709 grok \u5F62\u72B6\u8BA4\uFF1B\u8FD9\u6B21\u4E0D\u5E26 size\uFF0C\u7528\u670D\u52A1\u5546\u9ED8\u8BA4\u5C3A\u5BF8\u3002`);
    size = "";
  }
  const headers = {};
  if (opts.key.trim()) headers.authorization = `Bearer ${opts.key.trim()}`;
  const dual = companionPhoto && references.length === 2;
  if (shape.shape === "wan") {
    return await generateNative(opts, api, model, size, prompt, references, headers, fetchImpl, log, timeoutMs, dual);
  }
  if (shape.shape === "grok") {
    const images = references.map((ref) => ({ url: dataUrlOf(ref), type: "image_url" }));
    const payload = { model, prompt, n: 1 };
    if (images.length === 1) payload.image = images[0];
    else payload.images = images;
    attachGrokSize(payload, size, images.length === 1, (opts.quality ?? "").trim());
    if (opts.noResponseFormat !== true) payload.response_format = "b64_json";
    const res2 = await postJsonWithHint(`${api}/images/edits`, headers, payload, fetchImpl, timeoutMs, api);
    if (!res2.ok) {
      const detail = (await res2.text()).slice(0, 500);
      throw editResponseError(res2.status, detail, dual, proxyHint(api));
    }
    log.info(`\u81EA\u62CD\u63A5\u53E3\u54CD\u5E94\uFF1AHTTP ${res2.status}\uFF08grok\uFF09\uFF0Ccontent-length=${res2.headers.get("content-length") ?? "?"}`);
    const image2 = parseImagePayload(await readJson(res2, log));
    logSelfieImage(image2, log);
    return image2;
  }
  if (shape.shape === "generation") {
    const payload = {
      model,
      prompt,
      n: 1,
      [shape.imageField]: shape.imageField === "image" ? Buffer.from(reference.bytes).toString("base64") : dataUrlOf(reference)
    };
    applyCompat(payload, opts);
    const res2 = await postJson(`${api}/images/generations`, headers, payload, fetchImpl, timeoutMs);
    if (!res2.ok) {
      const detail = (await res2.text()).slice(0, 500);
      throw new Error(`\u81EA\u62CD\u63A5\u53E3 HTTP ${res2.status}${detail ? `\uFF1A${detail}` : ""}`);
    }
    log.info(`\u81EA\u62CD\u63A5\u53E3\u54CD\u5E94\uFF1AHTTP ${res2.status}\uFF08generation\uFF09\uFF0Ccontent-length=${res2.headers.get("content-length") ?? "?"}`);
    const image2 = parseImagePayload(await readJson(res2, log));
    logSelfieImage(image2, log);
    return image2;
  }
  const editField = shape.imageField;
  const editImage = editField === "image" ? Buffer.from(reference.bytes).toString("base64") : dataUrlOf(reference);
  const editJsonBody = () => {
    const jsonBody = {
      model,
      prompt,
      n: 1,
      [editField]: editImage
    };
    if (size && opts.noSize !== true) jsonBody.size = size;
    if (opts.noResponseFormat !== true) jsonBody.response_format = "b64_json";
    return jsonBody;
  };
  const postEditJson = () => postJson(`${api}/images/edits`, headers, editJsonBody(), fetchImpl, timeoutMs);
  let res;
  if (shape.shape === "relay") {
    res = await postEditJson();
  } else {
    const form = new FormData();
    form.set("model", model);
    form.set("prompt", prompt);
    form.set("n", "1");
    if (size && opts.noSize !== true) form.set("size", size);
    if (opts.noResponseFormat !== true) form.set("response_format", "b64_json");
    if (dual) {
      for (const ref of references) form.append("image[]", new Blob([ref.bytes], { type: ref.mime }), ref.name);
    } else {
      form.set("image", new Blob([reference.bytes], { type: reference.mime }), reference.name);
    }
    res = await fetchImpl(`${api}/images/edits`, { method: "POST", headers, body: form });
    const retryable = res.status === 415 || res.status >= 500 || res.status === 400 || res.status === 422;
    if (retryable && !companionPhoto) {
      const peek = await res.clone().text().catch(() => "");
      if (res.status >= 500 || res.status === 415 || /multipart|content-type|application\/json|image|图片/i.test(peek)) {
        res = await postEditJson();
      }
    }
  }
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 500);
    throw editResponseError(res.status, detail, dual);
  }
  log.info(`\u81EA\u62CD\u63A5\u53E3\u54CD\u5E94\uFF1AHTTP ${res.status}\uFF08edit\uFF09\uFF0Ccontent-length=${res.headers.get("content-length") ?? "?"}`);
  const image = parseImagePayload(await readJson(res, log));
  logSelfieImage(image, log);
  return image;
}
async function loadSelfieReferences(opts, limit, fetchImpl) {
  const refs = opts.references.filter(Boolean).slice(0, Math.max(1, limit));
  if (!refs.length) throw new Error("\u6CA1\u6709\u53C2\u8003\u56FE\uFF1A\u8BF7\u5728\u63D2\u4EF6\u914D\u7F6E\u91CC\u4E0A\u4F20 selfie_reference");
  const out = [];
  for (const ref of refs) out.push(await loadReference(ref, fetchImpl));
  return out;
}
function applyCompat(payload, opts) {
  if (opts.noResponseFormat === true) delete payload.response_format;
  if (opts.noSize === true) delete payload.size;
}
function replayWithModel(original, url, init, body, model) {
  const headers = new Headers(init.headers ?? {});
  if (!headers.has("content-type")) headers.set("content-type", "application/json");
  return original(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...body, model }),
    signal: init.signal ?? void 0
  });
}
function shouldKeepResponse(status, detail) {
  if (status === 401 || status === 403) return true;
  if (status === 400 && /image_size|response_format|watermark|水印|尺寸|分辨率|\bsize\b/i.test(detail)) {
    return true;
  }
  return false;
}
async function peekError(res) {
  try {
    const text4 = (await res.clone().text()).slice(0, 500);
    try {
      const o = JSON.parse(text4);
      const msg = typeof o.error === "object" && o.error ? o.error.message : o.message ?? o.error;
      if (typeof msg === "string" && msg.trim()) return msg.trim().slice(0, 200);
    } catch {
    }
    return text4.replace(/\s+/g, " ").trim().slice(0, 200);
  } catch {
    return "";
  }
}
function errText(e) {
  return e instanceof Error ? e.message : String(e);
}
function modelListOf(value) {
  const raw = typeof value === "string" ? value.split(/[\n,，;；]+/) : Array.isArray(value) ? value : [];
  const out = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}
async function generateNative(opts, api, model, size, prompt, references, headers, fetchImpl, log, timeoutMs = 12e4, dual = false) {
  const nativeUrl = (opts.nativeUrl ?? "").trim() || `${new URL(api).origin}/api/v1/services/aigc/multimodal-generation/generation`;
  const qwenImage = QWEN_IMAGE_MODEL.test(model.trim());
  const parameters = {
    n: 1,
    watermark: false,
    thinking_mode: false
  };
  const sized = nativeSize(size, model);
  if (sized && opts.noSize !== true) parameters.size = sized;
  if (qwenImage && opts.noResponseFormat !== true) parameters.response_format = "b64_json";
  log.info(
    `\u539F\u751F\u65B9\u8A00 ${model}\uFF1A\u5C3A\u5BF8 ${sized && opts.noSize !== true ? sized : "\uFF08\u6A21\u578B\u81EA\u9009\uFF09"}\uFF0C\u8FD4\u56DE ${parameters.response_format === "b64_json" ? "b64_json" : "url"}`
  );
  const payload = {
    model,
    input: {
      messages: [{
        role: "user",
        content: [...references.map((ref) => ({ image: dataUrlOf(ref) })), { text: prompt }]
      }]
    },
    parameters
  };
  const res = await postJson(nativeUrl, headers, payload, fetchImpl, timeoutMs);
  log.info(`\u81EA\u62CD\u63A5\u53E3\u54CD\u5E94\uFF1AHTTP ${res.status}\uFF08native\uFF09\uFF0Ccontent-length=${res.headers.get("content-length") ?? "?"}`);
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 500);
    throw editResponseError(res.status, detail, dual);
  }
  const parsed = await readJson(res, log);
  if (dual && parsed && typeof parsed === "object" && !("output" in parsed)) {
    const detail = stringOf(parsed.message);
    if (isDualUnsupported(detail)) throw new DualReferenceUnsupported(detail);
  }
  const image = extractNativeImage(parsed);
  logSelfieImage(image, log);
  return image;
}
var QWEN_IMAGE_MODEL = /^qwen[-_.]?image/i;
function nativeSize(size, model) {
  const value = size.trim();
  if (!QWEN_IMAGE_MODEL.test(model.trim())) {
    if (!value) return "1K";
    if (/^1024x1024$/i.test(value)) return "1K";
    if (/^2048x2048$/i.test(value)) return "2K";
    return value;
  }
  const m = /^(\d{3,5})\s*[x×*]\s*(\d{3,5})$/i.exec(value);
  if (!m) return "";
  const w = Number(m[1]);
  const h = Number(m[2]);
  const ratio = Math.max(w, h) / Math.min(w, h);
  if (w * h < 512 * 512 || w * h > 2048 * 2048 || ratio > 8) return "";
  return `${w}*${h}`;
}
function extractNativeImage(payload) {
  const root = payload;
  const content = root.output?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) {
    for (const item of content) {
      const image = item?.image;
      if (typeof image !== "string" || !image) continue;
      if (image.startsWith("data:")) return { b64_json: image.slice(image.indexOf(",") + 1) };
      if (/^https?:\/\//i.test(image)) return { url: image };
      return { b64_json: image };
    }
  }
  throw new Error("\u4E07\u76F8\u539F\u751F\u63A5\u53E3\u8FD4\u56DE\u91CC\u6CA1\u6709\u56FE\u7247");
}
function isGenerationRequest(url, init) {
  if ((init?.method ?? "GET").toUpperCase() !== "POST") return false;
  try {
    return new URL(url).pathname.replace(/\/+$/, "").endsWith("/images/generations");
  } catch {
    return url.replace(/\/+$/, "").endsWith("/images/generations");
  }
}
function parseJsonBody(body) {
  if (typeof body !== "string") return null;
  try {
    const value = JSON.parse(body);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
async function loadReference(ref, fetchImpl) {
  let bytes;
  let mime = "";
  let name = "reference";
  if (/^https?:\/\//i.test(ref)) {
    const res = await fetchImpl(ref, { signal: AbortSignal.timeout(3e4) });
    if (!res.ok) throw new Error(`\u53C2\u8003\u56FE\u4E0B\u8F7D\u5931\u8D25 HTTP ${res.status}`);
    bytes = new Uint8Array(await res.arrayBuffer());
    mime = res.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
    name = lastPathName(ref) || "reference";
  } else if (ref.startsWith("data:")) {
    const m = /^data:([^;,]+);base64,(.*)$/s.exec(ref);
    if (!m) throw new Error("\u53C2\u8003\u56FE data URL \u683C\u5F0F\u4E0D\u5BF9");
    mime = m[1];
    bytes = new Uint8Array(Buffer.from(m[2], "base64"));
    name = "reference";
  } else {
    bytes = new Uint8Array(await readFile2(ref));
    name = lastPathName(ref) || "reference";
  }
  if (!bytes.length) throw new Error("\u53C2\u8003\u56FE\u662F\u7A7A\u7684");
  mime = sniffImage(bytes) ?? (mime.startsWith("image/") ? mime : "image/png");
  const ext = extname2(name).toLowerCase();
  if (!ext || !/^\.(png|jpe?g|webp|gif)$/.test(ext)) name = `reference.${extFor(mime)}`;
  return { bytes, mime, name };
}
function parseImagePayload(payload) {
  const root = payload;
  const list = root?.data ?? root?.images ?? root?.output ?? root?.result;
  const first = Array.isArray(list) ? list[0] : list;
  if (typeof first === "string") {
    if (/^https?:\/\//.test(first)) return { url: first };
    return { b64_json: first };
  }
  if (first && typeof first === "object") {
    const item = first;
    for (const key of ["b64_json", "base64", "image_base64"]) {
      if (typeof item[key] === "string" && item[key]) {
        const value = item[key];
        return { b64_json: value.startsWith("data:") ? value.slice(value.indexOf(",") + 1) : value };
      }
    }
    for (const key of ["url", "image_url"]) {
      if (typeof item[key] === "string" && /^https?:\/\//.test(item[key])) return { url: item[key] };
    }
  }
  throw new Error("\u81EA\u62CD\u63A5\u53E3\u8FD4\u56DE\u91CC\u6CA1\u6709\u56FE\u7247\uFF08\u65E2\u6CA1\u6709 b64_json \u4E5F\u6CA1\u6709 url\uFF09");
}
async function postJson(url, headers, payload, fetchImpl, timeoutMs = 12e4) {
  return fetchImpl(url, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs)
  });
}
async function readJson(res, log) {
  const text4 = await res.text();
  log?.info(`\u81EA\u62CD\u54CD\u5E94\u4F53\uFF1A${text4.length} \u5B57\u7B26`);
  try {
    return JSON.parse(text4);
  } catch {
    throw new Error(`\u81EA\u62CD\u63A5\u53E3\u8FD4\u56DE\u7684\u4E0D\u662F JSON\uFF08HTTP ${res.status}\uFF09\uFF1A${text4.slice(0, 200)}`);
  }
}
function logSelfieImage(image, log) {
  if (image.b64_json) {
    log.info(`\u81EA\u62CD\u56FE\uFF1Ab64_json\uFF0C${image.b64_json.length} \u5B57\u7B26`);
    return;
  }
  if (image.url) {
    let host = "?";
    try {
      host = new URL(image.url).host;
    } catch {
    }
    log.info(`\u81EA\u62CD\u56FE\uFF1Aurl\uFF0Chost=${host}`);
  }
}
function logPrompt(log, kind, prompt) {
  log.info(`\u751F\u56FE\u63D0\u793A\u8BCD\uFF08${kind}\uFF09\uFF1A${prompt.replace(/\s+/g, " ").slice(0, 400)}`);
}
function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" }
  });
}
function sniffImage(bytes) {
  if (bytes.length >= 8 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes.length >= 12 && bytes[0] === 82 && bytes[1] === 73 && bytes[2] === 70 && bytes[3] === 70 && bytes[8] === 87 && bytes[9] === 69 && bytes[10] === 66 && bytes[11] === 80) return "image/webp";
  if (bytes.length >= 6 && bytes[0] === 71 && bytes[1] === 73 && bytes[2] === 70) return "image/gif";
  return null;
}
function extFor(mime) {
  return mime.includes("jpeg") ? "jpg" : mime.includes("webp") ? "webp" : mime.includes("gif") ? "gif" : "png";
}
function lastPathName(value) {
  try {
    return new URL(value).pathname.split("/").filter(Boolean).pop() ?? "";
  } catch {
    return value.split(/[\\/]/).filter(Boolean).pop() ?? "";
  }
}
function stringOf(value) {
  return typeof value === "string" ? value : "";
}

// adapter/photo-prompt.ts
import { existsSync as existsSync7 } from "node:fs";
import { join as join8 } from "node:path";
import { pathToFileURL as pathToFileURL2 } from "node:url";
var cached = null;
function loadPhotoHelpers(root = rawRoot()) {
  if (cached) return cached;
  cached = importPhotoHelpers(root);
  return cached;
}
async function importPhotoHelpers(root) {
  const path = join8(root, "src", "photo.ts");
  if (!existsSync7(path)) throw new Error(`\u4E0A\u6E38\u7F3A\u5C11 ${path}\uFF0C\u7528\u4E0D\u4E86\u573A\u666F\u63CF\u8FF0`);
  const mod = await import(pathToFileURL2(path).href);
  const photoPrompt = mod.photoPrompt;
  const spotFromBeat = mod.spotFromBeat;
  if (typeof photoPrompt !== "function" || typeof spotFromBeat !== "function") {
    throw new Error("\u4E0A\u6E38 photo.ts \u6CA1\u6709\u5BFC\u51FA photoPrompt/spotFromBeat\uFF1B\u8BF7\u68C0\u67E5 raw \u66F4\u65B0");
  }
  const cityIdOf = await loadCityIdLookup(root);
  return {
    photoPrompt,
    ...typeof mod.sceneSun === "function" ? { sceneSun: mod.sceneSun } : {},
    spotFromBeat,
    ...cityIdOf ? { cityIdOf } : {}
  };
}
async function loadCityIdLookup(root) {
  try {
    const path = join8(root, "src", "geo", "cities.ts");
    if (!existsSync7(path)) return void 0;
    const mod = await import(pathToFileURL2(path).href);
    const byName = mod.cityByName;
    if (typeof byName !== "function") return void 0;
    return (nameOrId) => {
      const key = nameOrId.trim();
      if (!key) return "";
      try {
        const city = byName(key);
        return typeof city?.id === "string" ? city.id : "";
      } catch {
        return "";
      }
    };
  } catch {
    return void 0;
  }
}
async function buildScenePrompt(snapshot, styleOrOptions, maybeOptions) {
  const options = typeof styleOrOptions === "string" ? { ...maybeOptions ?? {}, style: styleOrOptions } : styleOrOptions;
  const helpers = await loadPhotoHelpers();
  const hour = hourOf(snapshot.clock);
  const leg = asRecord(snapshot.leg);
  const place = asRecord(snapshot.place);
  const onRoad = snapshot.mode === "traveling" && leg !== null;
  const pastHalf = onRoad && progressPastHalf(leg?.progress);
  const useDest = onRoad && pastHalf;
  const city = useDest ? text2(leg?.to) || text2(place?.name) : text2(place?.name);
  if (!city) throw new Error("\u5FEB\u7167\u91CC\u6CA1\u6709\u53EF\u7528\u7684\u57CE\u5E02\u540D");
  const cityId = useDest ? helpers.cityIdOf?.(text2(leg?.to)) ?? "" : text2(place?.id);
  const spot = onRoad ? "" : spotFromTimeline(snapshot, hour, helpers.spotFromBeat);
  const weather = text2(snapshot.weather);
  const feeling = text2(snapshot.feeling);
  return helpers.photoPrompt({
    city,
    ...cityId ? { cityId } : {},
    ...spot ? { spot } : {},
    hour,
    ...weather ? { weather } : {},
    ...feeling ? { feel: feeling } : {},
    ...options.style ? { style: options.style } : {},
    ...options.minimal === true ? { minimal: true } : {},
    ...options.cast ? { cast: options.cast } : {},
    onRoad,
    ...onRoad ? { mode: text2(leg?.mode) } : {}
  }).trim();
}
function hourOf(clock) {
  const m = /^(\d{1,2})[:：](\d{1,2})$/.exec(text2(clock));
  if (!m) {
    const bare = Number(text2(clock));
    return Number.isFinite(bare) && bare >= 0 && bare <= 23 ? Math.round(bare) : 10;
  }
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || hour > 23 || minute > 59) return 10;
  return Math.min(23, Math.round(hour + minute / 60));
}
function number(value) {
  const n = typeof value === "number" ? value : Number(text2(value));
  return Number.isFinite(n) ? n : null;
}
function progressPastHalf(value) {
  const p = number(value);
  if (p === null) return false;
  return p >= 50 || p >= 0.5 && p < 1;
}
function spotFromTimeline(snapshot, hour, spotFromBeat) {
  const items = Array.isArray(snapshot.timeline) ? snapshot.timeline : [];
  let spot = "";
  for (const item of items) {
    const row = asRecord(item);
    if (!row) continue;
    if (text2(row.kind) !== "activity") continue;
    if (row.past !== true && hourOf(row.at) > hour) continue;
    const candidate = spotFromBeat(text2(row.what));
    if (candidate) spot = candidate;
  }
  return spot;
}
function asRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}
function text2(value) {
  return typeof value === "string" ? value.trim() : "";
}

// adapter/bridge.ts
var BRIDGE_VERSION = true ? "1.1.0" : "dev";
var DEFAULT_BOT_NAME = "AstrBot\u5927\u80A5\u9C7C";
var PET_NAME_LIMIT = 24;
var INVISIBLE = /[\u00AD\u200B-\u200F\u2060\uFEFF]/g;
function normalizeBotName(raw) {
  const cleaned = String(raw ?? "").replace(INVISIBLE, "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, PET_NAME_LIMIT);
  return cleaned || DEFAULT_BOT_NAME;
}
var CROSS_CITY_CHARTER_WORD_RE = /(?:跨城)?包车|cross[\s_-]*city[\s_-]*charter|\bcharter\b/i;
function sanitizePlatformToolText(value) {
  return value.replace(/; when at home and Simulated Fish Life is active, use life_photo instead/g, "").replace(/ \(syncs with Life outfit\)/g, "").replace(/, and restores satiety on the life side/g, "").replace(/跨城包车[\/、]?/g, "").replace(/cross[\s_-]*city[\s_-]*charter[\/,、]?/gi, "").replace(/[ \t]{2,}/g, " ");
}
function sanitizeSchemaForAstrBot(value) {
  if (Array.isArray(value)) return value.map(sanitizeSchemaForAstrBot);
  if (!value || typeof value !== "object") return value;
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    out[key] = key === "description" && typeof child === "string" ? sanitizePlatformToolText(child) : sanitizeSchemaForAstrBot(child);
  }
  return out;
}
function sanitizeToolDeclForAstrBot(tool) {
  return {
    ...tool,
    description: sanitizePlatformToolText(String(tool.description ?? "")),
    parameters: sanitizeSchemaForAstrBot(tool.parameters)
  };
}
function readLocalNowPlaying(dataDir) {
  try {
    const path = join9(dataDir, "nowplaying.json");
    if (!existsSync8(path)) return null;
    const raw = JSON.parse(readFileSync7(path, "utf8").replace(/^\uFEFF/, ""));
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    if (!title) return null;
    return {
      title,
      artist: typeof raw.artist === "string" ? raw.artist.trim() : "",
      at: Date.now()
    };
  } catch {
    return null;
  }
}
var RawBridge = class {
  dataDir;
  rawDir;
  configPath;
  promptPath;
  host;
  events;
  media;
  log;
  /**
   * 她在碰面池里的名字，别人看到的就是这个。
   *
   * 构造期定死：上游在 `create()` 时读一次存进 `opts.botName`，**改名要重启 sidecar**
   * （`raw/CHANGELOG.md` 里那条「改名需重启 Coopani，属设计」）。插件改配置后重启
   * sidecar 即可，不必重启 AstrBot。
   */
  botName;
  opts;
  photoContext = new AsyncLocalStorage2();
  photoEvents = null;
  raw = null;
  world = null;
  cfg = null;
  rawDefaults = null;
  watcher = null;
  uninstallSelfie = null;
  /** 装代理之前的 fetch；主动汇报自己发请求时用它，避免被自己的代理再拦一次。 */
  proxyFetch = globalThis.fetch;
  /**
   * 上一次汇报配图失败的原因（成功时清空）。
   *
   * 为什么留着：配图失败只发文字，用户看不见任何异常 —— 而失败的常见原因
   * （形状不对、`size` 不被接受、密钥没权限、超时）全在这句话里。
   * `/api/report-image` 把它一起回给 Python，聊天里就能带一句小提示。
   */
  lastReportImageError = "";
  constructor(opts) {
    this.opts = opts;
    this.dataDir = opts.dataDir;
    this.rawDir = opts.rawDir ?? rawRoot();
    this.configPath = opts.configPath ?? join9(opts.dataDir, "engine-config.json");
    this.promptPath = opts.promptPath;
    this.events = new EventLog(opts.dataDir);
    this.media = new LocalMediaStore(opts.dataDir);
    this.host = opts.host ?? new RawHost({
      dataDir: opts.dataDir,
      events: this.events,
      media: this.media,
      echo: opts.echo ?? false,
      verbose: opts.verbose ?? false,
      ...opts.onEvent ? { onEvent: opts.onEvent } : {}
    });
    this.log = opts.log ?? this.host.log;
    this.botName = normalizeBotName(opts.botName);
  }
  async start() {
    const raw = await loadRaw(this.rawDir);
    const defaults = raw.JOURNEY_DEFAULTS();
    const loaded = loadEngineConfig(this.dataDir, this.configPath, defaults);
    if (this.opts.initialOverrides) Object.assign(loaded.cfg, this.opts.initialOverrides);
    this.raw = raw;
    this.rawDefaults = defaults;
    this.cfg = loaded.cfg;
    this.watcher = new ConfigWatcher(this.configPath, defaults);
    for (const note of loaded.notes) this.log.warn(note);
    this.log.info(`\u78B0\u9762\u6C60\u91CC\u7684\u540D\u5B57\uFF1A${this.botName}`);
    this.world = new raw.JourneyWorld({
      cfg: loaded.cfg,
      dataDir: this.dataDir,
      botName: this.botName,
      ...this.opts.now ? { now: this.opts.now } : {},
      nowPlaying: this.opts.nowPlaying ?? (() => readLocalNowPlaying(this.dataDir))
    });
    assertRawWorldShape(this.world);
    const photoEvents = new PhotoEventTracker();
    this.photoEvents = photoEvents;
    photoEvents.observe(this.world);
    await this.world.start(withHostFallback(this.host, (type, key, ts) => photoEvents.metadata(type, key, ts)));
    const ui = this.world.webUi();
    assertWebUiShape(ui);
    assertToolNames(this.world.tools());
    assertPromptVars(this.world.envPromptVars());
    this.installSelfie();
  }
  async stop() {
    this.uninstallSelfie?.();
    this.uninstallSelfie = null;
    this.proxyFetch = globalThis.fetch;
    const world = this.world;
    this.photoEvents = null;
    this.world = null;
    this.raw = null;
    this.cfg = null;
    this.rawDefaults = null;
    this.watcher = null;
    if (world) await world.stop();
  }
  get started() {
    return this.world !== null;
  }
  /** 模拟器/诊断用。 */
  get rawWorld() {
    if (!this.world) throw new Error("raw \u8FD8\u6CA1\u542F\u52A8");
    return this.world;
  }
  get config() {
    if (!this.cfg) throw new Error("raw \u8FD8\u6CA1\u542F\u52A8\uFF0C\u914D\u7F6E\u4E0D\u53EF\u7528");
    return this.cfg;
  }
  get upstreamVersion() {
    return readUpstreamInfo(this.rawDir).version;
  }
  get bridgeVersion() {
    return BRIDGE_VERSION;
  }
  get lastSeq() {
    return this.events.lastSeq;
  }
  get eventLogId() {
    return this.events.eventLogId;
  }
  get automaticPhotoSceneKeys() {
    return this.photoEvents?.automaticPhotoSceneKeys ?? [];
  }
  /** 文件 mtime 变了就合并进活配置；返回是否变了。 */
  reloadConfig() {
    if (!this.watcher || !this.cfg || !this.rawDefaults) return false;
    const loaded = this.watcher.read();
    if (!loaded) return false;
    applyEngineConfig(this.cfg, loaded.cfg, this.rawDefaults);
    this.installSelfie();
    for (const note of loaded.notes) this.log.info(note);
    this.log.info("\u5F15\u64CE\u914D\u7F6E\u5DF2\u70ED\u91CD\u8F7D\u3002");
    return true;
  }
  async snapshot() {
    const ui = this.ui;
    assertWebUiShape(ui);
    return await ui.invoke("now", "snapshot", []);
  }
  now() {
    return sanitizePlatformText(String(this.promptVars()["journey.now"] ?? ""));
  }
  promptVars() {
    return markHomecomingVars(this.w().envPromptVars(), this.homecoming());
  }
  prompt() {
    return buildPrompt(this.promptVars(), this.promptPath ?? join9(this.rawDir, "ENV_PROMPT.md"));
  }
  /**
   * 此刻是否在回家（或正回家路上）。
   *
   * 上游状态里，她回到「从哪儿出发」那座城市时若还停在 staying（日程里住酒店），
   * `journey.status` 只会写「在目的地｜X」——模型看到住酒店就不承认这是回家。
   * 这里用上游公开的 uiSnapshot() 取此刻城市 / 家 / 在途目的地，交给提示词打标记。
   * uiSnapshot 不在了或抛错时安静退回不标记，不影响提示词本身。
   */
  homecoming() {
    try {
      const world = this.w();
      if (typeof world.uiSnapshot !== "function") return null;
      return detectHomecoming(world.uiSnapshot());
    } catch {
      return null;
    }
  }
  tools() {
    const tools = this.w().tools();
    const safeTools = tools.map(sanitizeToolDeclForAstrBot);
    if (text(this.cfg?.imageProtocol).toLowerCase() === "comfyui") return safeTools;
    return safeTools.map((tool) => {
      if (tool.name !== "journey_photo") return tool;
      const properties = record(tool.parameters.properties);
      return {
        ...tool,
        description: `${tool.description} For a requested solo portrait set cast="solo"; for a shot with no characters set cast="scene". Leave cast="auto" for a travel photo with the companion who is actually present. Write the full image prompt consistent with that cast; don't invent companions. Include the character's current mood or requested expression when known, and describe clothing suited to the actual weather rather than preserving the reference outfit. Do not prescribe a whole-image art style; the plugin applies separate styles to background and characters.`,
        parameters: {
          ...tool.parameters,
          properties: {
            prompt: { type: "string", description: "Optional full image prompt, at most 300 characters. Match the real place, weather and local light." },
            ...properties,
            cast: { type: "string", enum: ["auto", "solo", "scene"], description: "auto (default): include the active travel companion when present; solo: only your character; scene: no characters." }
          }
        }
      };
    });
  }
  async callTool(name, args) {
    return this.markHomecomingToolResult(name, await this.callToolRaw(name, args));
  }
  /** `journey_now` 也是她每回合看的「现状」；回家时与聊天注入同一口径。 */
  markHomecomingToolResult(name, result) {
    if (name !== "journey_now" || result.isError || !this.homecoming()) return result;
    const marked = sanitizePlatformText(String(this.promptVars()["journey.now"] ?? ""));
    return marked ? { ...result, text: marked } : result;
  }
  async callToolRaw(name, args) {
    const tool = this.w().tools().find((t) => t.name === name);
    if (!tool) return { text: `\u6CA1\u6709\u8FD9\u4E2A\u5DE5\u5177\uFF1A${name}`, isError: true };
    try {
      const input = record(args);
      if (name === "journey_go_to" && CROSS_CITY_CHARTER_WORD_RE.test(text(input.mode))) {
        return {
          text: "AstrBot \u6CA1\u6709\u5B89\u88C5\u9C7C\u9C7C\u51FA\u884C\uFF0C\u4E0D\u80FD\u8DE8\u57CE\u5305\u8F66\uFF1B\u8BF7\u6539\u7528\u9AD8\u94C1\u3001\u98DE\u673A\u3001\u81EA\u9A7E\u3001\u8F6E\u8239\u3001\u6B65\u884C\u7B49\u4EA4\u901A\u65B9\u5F0F\u3002",
          isError: true
        };
      }
      if (name !== "journey_photo" || input.__journeyLlmPhoto !== true) {
        if (name === "journey_photo" && (input.view === "sky" || input.subject === "sky")) {
          const scene = { cast: "scene", collage: false, roleDescription: "" };
          return normalizeToolResult(await this.photoContext.run(scene, () => tool.handler?.(args)));
        }
        return normalizeToolResult(await tool.handler?.(args));
      }
      const { __journeyLlmPhoto: _origin, cast, prompt, ...upstreamArgs } = input;
      const nativePrompt = "prompt" in record(tool.parameters.properties);
      if (text(this.cfg?.imageProtocol).toLowerCase() === "comfyui") {
        return normalizeToolResult(await tool.handler?.(nativePrompt && prompt !== void 0 ? { ...upstreamArgs, prompt } : upstreamArgs));
      }
      const authored = authoredPhotoText(prompt);
      const context = await this.makePhotoContext({ ...upstreamArgs, cast }, authored, nativePrompt);
      const forwarded = nativePrompt && authored ? { ...upstreamArgs, prompt: authored } : upstreamArgs;
      return normalizeToolResult(await this.photoContext.run(context, () => tool.handler?.(forwarded)));
    } catch (e) {
      return { text: `\u5DE5\u5177 ${name} \u51FA\u9519\uFF1A${e instanceof Error ? e.message : String(e)}`, isError: true };
    }
  }
  photoCompanion(state, cityId) {
    const configured = this.cfg?.partnerReference;
    const refs = (Array.isArray(configured) ? configured : []).map(text).filter(Boolean).map((ref) => this.resolveReference(ref));
    return companionFromState(state, cityId, refs);
  }
  async automaticPhotoContext() {
    const world = this.w();
    const current = record(world.photoSceneNow?.());
    const snapshot = current.ok === true ? null : await this.snapshot().catch(() => null);
    const cityId = current.ok === true ? text(record(current.city).id) : snapshot?.mode === "traveling" ? "" : text(snapshot?.place.id);
    const state = cityId ? await readCompanionState(join9(this.dataDir, "state.json")) : null;
    const companion = this.photoCompanion(state, cityId);
    const cfg = this.cfg ?? {};
    return {
      cast: "auto",
      collage: cfg.partnerReferenceCollage !== false,
      roleDescription: text(cfg.imageCast) || text(cfg.selfieSubject) || this.botName,
      ...companion ? { companion } : {}
    };
  }
  async makePhotoContext(args, authored, nativePrompt) {
    const cfg = this.cfg ?? {};
    const cast = args.view === "sky" || args.subject === "sky" || args.cast === "scene" ? "scene" : args.cast === "solo" ? "solo" : "auto";
    const world = this.w();
    const [state, snapshot] = await Promise.all([
      cast === "auto" ? readCompanionState(join9(this.dataDir, "state.json")) : null,
      this.snapshot().catch(() => null)
    ]);
    const current = record(world.photoSceneNow?.());
    const city = record(current.city);
    const cityId = current.ok === true ? text(city.id) : snapshot?.mode === "traveling" ? "" : text(snapshot?.place.id);
    const companion = cast === "auto" ? this.photoCompanion(state, cityId) : void 0;
    const chinese = !authored ? cfg.imageLang === "zh" : /[\u4e00-\u9fff]/.test(authored);
    const date = (text(current.dateKey) || snapshot?.dateKey || "").split("-");
    const cityName = text(city.name) || text(snapshot?.place.name);
    const weather = text(snapshot?.weather);
    const spot = text(current.spot);
    const hour = typeof current.hour === "number" ? current.hour : NaN;
    const sun = cityName && Number.isFinite(hour) ? (await loadPhotoHelpers(this.rawDir).catch(() => null))?.sceneSun?.({
      city: cityName,
      cityId,
      spot,
      hour,
      month: Number(date[1]) || 1,
      day: Number(date[2]) || 1,
      weather
    }) : void 0;
    const light = sun && !sun.whiteNight && ["noon", "day", "slant"].includes(sun.phase) ? chinese ? "\u767D\u663C\u81EA\u7136\u5929\u5149\uFF0C\u8DEF\u706F\u672A\u4EAE" : "natural daytime light, streetlights off" : "";
    const noText = chinese ? "\u6CA1\u6709\u53EF\u8BFB\u6587\u5B57\uFF0C\u6CA1\u6709\u6C34\u5370" : "no readable text or watermarks";
    const joinPrompt = (parts) => parts.filter(Boolean).join(chinese ? "\u3002" : ". ");
    const style = text(cfg.imageStyle);
    const form = text(args.describe).slice(0, 120);
    const angle = text(args.focus).slice(0, 40);
    const buildFallback = async () => joinPrompt([
      args.view === "sky" || args.subject === "sky" ? chinese ? "\u62AC\u5934\u62CD\u6444\u6B64\u523B\u7684\u771F\u5B9E\u5929\u7A7A" : "An upward view of the actual sky right now" : chinese ? "\u4E00\u5F20\u65C5\u884C\u63D2\u753B" : "A travel illustration",
      style.toLowerCase() === "none" ? "" : style,
      [cityName, spot, text(snapshot?.clock), weather].filter(Boolean).join(chinese ? "\uFF0C" : ", "),
      form,
      angle,
      light,
      noText
    ]);
    return {
      cast,
      collage: cfg.partnerReferenceCollage !== false,
      roleDescription: text(cfg.imageCast) || text(cfg.selfieSubject) || this.botName,
      ...authored ? { authoredPrompt: authored } : {},
      ...authored && !nativePrompt ? { legacyAuthoredPrompt: joinPrompt([authored, light, noText]) } : {},
      buildFallback,
      ...companion ? { companion } : {}
    };
  }
  async depart() {
    try {
      const snapshot = await this.ui.invoke("now", "depart", []);
      return { ok: true, text: this.now(), snapshot };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  }
  async sync() {
    try {
      const snapshot = await this.ui.invoke("now", "syncClock", []);
      return { ok: true, text: this.now(), snapshot };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  }
  /**
   * 回答「出门等点头」/「接邀约」的卡片（上游面板的两个按钮）。
   *
   * 先读快照里的 `ask`：没有在等批的事时上游会静默吞掉（`answerAsk` 直接 return），
   * 用户在聊天里得不到任何反馈 —— 这里把「她现在没在问你」变成明确的一句话。
   */
  async askAnswer(ok) {
    try {
      const snap = await this.snapshot();
      const pending = snap.ask;
      if (!pending) return { ok: false, reason: "\u5979\u73B0\u5728\u6CA1\u6709\u5728\u7B49\u4F60\u70B9\u5934\uFF08\u4E5F\u8BB8\u6CA1\u5F00\u300C\u51FA\u95E8\u7B49\u70B9\u5934\u300D\uFF0C\u4E5F\u8BB8\u5979\u8FD8\u6CA1\u95EE\uFF09\u3002" };
      const snapshot = await this.ui.invoke("now", "answerAsk", [ok]);
      const head = pending.line ? `${pending.line}
` : "";
      return { ok: true, text: ok ? `${head}\u4ED6\u70B9\u4E86\u5934\u3002${this.now()}` : `${head}\u4ED6\u7B54\u4E86\u300C\u4E0D\u597D\u300D\u3002`, snapshot };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  }
  /**
   * 叫她回来（上游面板「回来」按钮；`journey_return_home` 工具走的是同一条腿）。
   *
   * 上游 2.23.2 在 `returnHomeMode=ask`、又不传 mode 时，会一边写入待选问答、
   * 一边按「被叫回」立即到家，留下永远清不掉的 `pendingReturnChoice`。
   * 这里必须带明确 mode：默认 instant（「叫她回来」= 立刻回家），由 Python 命令
   * 按配置/用户选择传 travel 或 instant。
   */
  async returnHome(mode = "instant") {
    try {
      const snapshot = await this.ui.invoke("now", "returnHome", [mode]);
      return { ok: true, text: this.now(), snapshot };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  }
  /** 共同行程：只能通过上游面板方法写入，不直接动 state.json。 */
  async ownerPlanAdd(input) {
    try {
      const snapshot = await this.ui.invoke("now", "ownerPlanAdd", [input]);
      return { ok: true, text: "\u5DF2\u52A0\u5165\u5171\u540C\u884C\u7A0B\u3002", snapshot };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  }
  async ownerPlanRemove(id) {
    try {
      const snapshot = await this.ui.invoke("now", "ownerPlanRemove", [{ id }]);
      return { ok: true, text: "\u5DF2\u4ECE\u5171\u540C\u884C\u7A0B\u79FB\u9664\u3002", snapshot };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  }
  async photo() {
    try {
      const raw = await this.ui.invoke("album", "shoot", []);
      if (raw && raw.ok === false) return { ok: false, reason: raw.reason ?? "\u6CA1\u62CD\u6210" };
      const snapshot = await this.snapshot();
      const photo = snapshot.photos?.[0] ?? null;
      return { ok: true, text: photo ? `\u62CD\u4E86\u4E00\u5F20\uFF1A${photo.title}\u3002` : "\u62CD\u4E86\u4E00\u5F20\u3002", photo, snapshot };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  }
  health() {
    return {
      ok: true,
      version: BRIDGE_VERSION,
      upstreamVersion: this.upstreamVersion,
      eventLogId: this.events.eventLogId,
      lastSeq: this.events.lastSeq,
      // 诊断用：碰面池里她对外叫什么。撞名（多个 AstrBot 实例同名）时先看这一行。
      botName: this.botName,
      capabilities: this.capabilities()
    };
  }
  /** 能力实测：当前**真加载进来的 raw** 有没有这些方法/参数，如实上报给壳层。
   *
   * 壳层的指令版本闸优先信这份实测，而不是手工维护的「功能→最低版本」表 ——
   * 上游一更新这里自动跟上，忘记登记表也不会误拦（表退化为文案素材和离线兜底）。
   * world 还没起来返回空对象：壳层视作「测不到」，走版本表兜底。
   */
  capabilities() {
    const world = this.world;
    if (!world) return {};
    const answer = {};
    try {
      answer.answerAsk = typeof world.answerAsk === "function";
      const tools = this.tools();
      const names = new Set(tools.map((t) => t.name));
      answer.returnHome = names.has("journey_return_home");
      const photo = tools.find((t) => t.name === "journey_photo");
      const props = photo?.parameters?.properties ?? {};
      answer.photoSubject = "subject" in props;
      answer.photoFocus = "focus" in props;
      answer.photoDescribe = "describe" in props;
      answer.photoPrompt = "prompt" in props;
      answer.planChange = names.has("journey_plan_change");
      answer.setSlot = names.has("journey_set_slot");
      answer.eat = names.has("journey_eat");
      answer.hotelNight = names.has("journey_hotel_night");
      answer.spotRide = names.has("journey_spot_ride");
      answer.rentCar = names.has("journey_rent_car");
      answer.rest = names.has("journey_rest");
      answer.signpost = names.has("journey_signpost");
      const ids = new Set((this.ui.panels ?? []).map((p) => p?.id).filter(Boolean));
      answer.matesPanel = ids.has("mates");
    } catch {
      return {};
    }
    return answer;
  }
  defaultConfig() {
    if (!this.rawDefaults) throw new Error("raw \u8FD8\u6CA1\u542F\u52A8\uFF0C\u9ED8\u8BA4\u914D\u7F6E\u4E0D\u53EF\u7528");
    return this.rawDefaults;
  }
  currentConfig() {
    if (!this.cfg) throw new Error("raw \u8FD8\u6CA1\u542F\u52A8");
    return { cfg: this.cfg, offline: false, path: this.configPath, notes: [] };
  }
  get ui() {
    return this.w().webUi();
  }
  /**
   * 「接口形状」的解析输入。
   *
   * 自拍和空镜要分开解析：`selfie_api` 常常指向另一家服务商（典型组合是
   * 「本地 ComfyUI 画风景 + 云端画自拍」），两者的接口地址压根不是一个。
   * 旧三件套在这里只是**透传**，怎么折成形状由 `selfie.ts` 一处决定。
   *
   * 一起带上候选模型：`auto` 时形状首先按**模型名**认（中转站一个域名后面挂着几十家模型，
   * 地址说明不了任何事）。这里给的是第一个候选，用于启动日志与配错提示；
   * 真正发请求时代理会按每一次实际用的模型再认一遍。
   */
  shapeInput(cfg, api) {
    const selfieModel = stringOf2(cfg.selfieModel).trim();
    return {
      shape: stringOf2(cfg.imageShape),
      api,
      models: selfieModel ? [selfieModel] : this.imageModels(),
      mode: stringOf2(cfg.selfieMode).toLowerCase(),
      editJson: cfg.selfieEditJson === true,
      imageField: stringOf2(cfg.selfieImageField)
    };
  }
  selfieOptions() {
    const cfg = this.cfg;
    if (!cfg || cfg.selfieEnabled !== true) return null;
    if (this.comfySelfieBlocked(cfg)) return null;
    const rawRefs = Array.isArray(cfg.selfieReference) ? cfg.selfieReference : typeof cfg.selfieReference === "string" ? [cfg.selfieReference] : [];
    const references = rawRefs.filter((v) => typeof v === "string" && v.trim().length > 0).map((ref) => this.resolveReference(ref.trim()));
    const modeRaw = stringOf2(cfg.selfieMode).toLowerCase();
    const selfieModel = stringOf2(cfg.selfieModel).trim();
    const api = stringOf2(cfg.selfieApi) || stringOf2(cfg.imageApi);
    return {
      enabled: true,
      references,
      api,
      key: stringOf2(cfg.selfieKey) || stringOf2(cfg.imageKey),
      // 自拍模型没单独填时，用「生图模型名」的整个列表按顺序降级。
      model: selfieModel ? [selfieModel] : this.imageModels(),
      // 新面板值 + 旧三件套一起交下去：resolveImageShape 是唯一的解析点。
      shape: stringOf2(cfg.imageShape),
      mode: modeRaw,
      // 编辑接口直接发 JSON：等价于形状 `relay`（旧配置里还留着这个开关）。
      editJson: cfg.selfieEditJson === true,
      nativeUrl: stringOf2(cfg.selfieNativeUrl),
      size: stringOf2(cfg.selfieSize),
      imageField: stringOf2(cfg.selfieImageField) || "image_url",
      // Grok 的 quality 不进面板：默认 auto（编辑请求上就是 medium）已经够好。
      quality: stringOf2(cfg.imageQuality).trim(),
      timeoutMs: selfieTimeoutMs(Number(cfg.imageTimeoutSec) || 0),
      subject: stringOf2(cfg.selfieSubject) || "\u5979\u672C\u4EBA",
      promptTemplate: "",
      useUpstreamPrompt: true,
      // 兼容开关：有些上游不认 response_format / size，带上就 400。
      noResponseFormat: cfg.imageNoResponseFormat === true,
      noSize: cfg.imageNoSize === true
    };
  }
  /** 「出镜自拍」开了、但生图协议是 ComfyUI 且没单独配 selfieApi —— 自拍/汇报配图应整体停用。 */
  comfySelfieBlocked(cfg) {
    const proto = stringOf2(cfg.imageProtocol).trim().toLowerCase();
    return proto === "comfyui" && !stringOf2(cfg.selfieApi).trim();
  }
  /** 用户填的「画面风格」（`image_style`）；`none` 与空串在模板渲染时才区分。 */
  regionalStyles() {
    const cfg = this.cfg;
    if (!cfg || cfg.imageBackgroundStyle === void 0 && cfg.imageCharacterStyle === void 0) return void 0;
    return {
      background: text(cfg.imageBackgroundStyle) || "\u771F\u5B9E\u6444\u5F71",
      character: text(cfg.imageCharacterStyle) || "\u52A8\u6F2B\u753B\u98CE"
    };
  }
  imageStyle() {
    const cfg = this.cfg;
    return cfg ? stringOf2(cfg.imageStyle).trim() : "";
  }
  /**
   * 汇报配图要交给上游 `photoPrompt` 的三件配置。
   *
   * 上游自动拍照那一路传的是 `style / minimal / cast`（1.8.0 `world.ts` 的 `maybePhoto`）。
   * 后两件是 1.6/1.7 加上的：`imageMinimal` = 大模型认得这地方时砍掉城市锚点，
   * `imageCast` = 画面里出不出人。少传一件就会变成「相册按设置出图、汇报图不按设置」——
   * 和当初「画风不生效」是同一类分裂，所以这里一次给全。
   */
  sceneConfigOptions() {
    const cfg = this.cfg;
    if (!cfg) return { style: "" };
    return {
      style: this.regionalStyles() ? "none" : stringOf2(cfg.imageStyle).trim(),
      minimal: cfg.imageMinimal === true,
      cast: stringOf2(cfg.imageCast).trim()
    };
  }
  /**
   * 「生图模型名」列表。上游只认一个字符串，所以列表由套壳维护：
   * Python 侧写成 `imageModels`，老的 `imageModel` 字符串也兼容。
   */
  imageModels() {
    const cfg = this.cfg;
    if (!cfg) return [];
    return modelListOf2(cfg.imageModels ?? cfg.imageModel);
  }
  installSelfie() {
    this.uninstallSelfie?.();
    this.uninstallSelfie = null;
    const cfg = this.cfg ?? {};
    const selfie = this.selfieOptions();
    const models = this.imageModels();
    if (!selfie && this.comfySelfieBlocked(cfg)) {
      this.log.info("\u751F\u56FE\u534F\u8BAE\u662F ComfyUI\uFF1A\u81EA\u62CD\u5957\u58F3\u4E0E\u4E3B\u52A8\u6C47\u62A5\u914D\u56FE\u4E0D\u751F\u6548\uFF08\u8981\u7528\u7684\u8BDD\u5355\u72EC\u914D selfie_api \u6307\u5411\u4E91\u7AEF\u751F\u56FE\u670D\u52A1\uFF09\u3002");
    }
    const compat = {
      noResponseFormat: cfg.imageNoResponseFormat === true,
      noSize: cfg.imageNoSize === true
    };
    const compatActive = compat.noResponseFormat || compat.noSize;
    const sceneShapeInput = this.shapeInput(cfg, stringOf2(cfg.imageApi));
    const sceneModels = models.length ? models : [""];
    const sceneMayUseGrok = sceneModels.some(
      (model) => resolveImageShape({ ...sceneShapeInput, model }).shape === "grok"
    );
    const llmPhotoEnabled = text(cfg.imageProtocol).toLowerCase() !== "comfyui";
    if (!llmPhotoEnabled && !selfie && models.length === 0 && !compatActive && !sceneMayUseGrok) return;
    const proxy = installPhotoProxy({
      ...llmPhotoEnabled ? {
        photoContext: () => this.photoContext.getStore(),
        automaticPhotoContext: () => this.automaticPhotoContext()
      } : {},
      models,
      selfie,
      compat,
      shape: sceneShapeInput,
      quality: stringOf2(cfg.imageQuality).trim(),
      clock: () => this.localClock(),
      portraitFacts: () => this.portraitFacts(),
      useUpstreamPrompt: true,
      styles: this.regionalStyles(),
      hasTextCast: () => Boolean(text(this.cfg?.imageCast))
    }, this.log);
    this.uninstallSelfie = proxy.uninstall;
    this.proxyFetch = proxy.fetch;
    const activeShape = selfie ? resolveImageShape(selfie) : resolveImageShape({ ...sceneShapeInput, model: sceneModels[0] ?? "" });
    this.warnAboutShape(cfg, activeShape);
    if (selfie) {
      const candidates = modelListOf2(selfie.model);
      const shapes = (candidates.length ? candidates : [""]).map(
        (model) => resolveImageShape({ ...selfie, model })
      );
      const chain = candidates.length > 1 ? `\u964D\u7EA7\u94FE\u5F62\u72B6 ${candidates.map((model, i) => `${model}\u2192${shapes[i].shape}`).join("\u3001")}` : describeShape(shapes[0], candidates[0] ?? "");
      this.log.info(
        `\u81EA\u62CD\u5957\u58F3\u5DF2\u542F\u7528\uFF1A${chain}\uFF0C\u53C2\u8003\u56FE ${selfie.references.length} \u5F20${selfie.references.length ? "" : "\uFF08\u7F3A\u5931\uFF0C\u7167\u7247\u4F1A\u5931\u8D25\uFF09"}`
      );
    }
    if (models.length > 1) {
      this.log.info(`\u751F\u56FE\u6A21\u578B\u964D\u7EA7\u5DF2\u542F\u7528\uFF1A${models.join(" \u2192 ")}`);
    }
    const styles = this.regionalStyles();
    this.log.info(`\u751F\u56FE\u63D0\u793A\u8BCD\u4E0D\u5957\u65E7\u6A21\u677F\uFF1A${styles ? `\u80CC\u666F\u753B\u98CE\u300C${styles.background}\u300D\uFF0C\u4EBA\u7269\u753B\u98CE\u300C${styles.character}\u300D` : `\u4E0A\u6E38\u753B\u98CE\u300C${this.imageStyle() || "\u9ED8\u8BA4"}\u300D`}\u3002`);
  }
  /**
   * 形状配错了的两条提示。
   *
   * 为什么要专门 warn：Grok 这类服务端的形状错误**不一定报回来**。它可能收下整个请求、
   * 把不认识的 `image_url` 丢掉，然后 200 出一张跟参考图毫无关系的照片 —— 用户看到的是
   * 「她换了个人」，日志里看到的是 `HTTP 200`。等到那时候没人会去猜形状。
   *
   * 判据先看**模型名**（`grok-imagine-image` 这种名字比域名有说服力，中转站上尤其如此），
   * 域名只是另一个来源。
   */
  warnAboutShape(cfg, shape) {
    const api = stringOf2(cfg.selfieApi) || stringOf2(cfg.imageApi);
    const models = [stringOf2(cfg.selfieModel), ...this.imageModels()].filter(Boolean);
    const grokModel = models.find((model) => modelShapeHint(model) === "grok") ?? "";
    const pinned = shape.source === "panel" || shape.source === "legacy";
    if (pinned && shape.shape !== "grok" && (grokModel || /api\.x\.ai/i.test(api))) {
      this.log.warn(
        `${grokModel ? `\u751F\u56FE\u6A21\u578B\u540D ${grokModel} \u662F Grok\uFF08xAI\uFF09` : "\u63A5\u53E3\u5730\u5740\u662F api.x.ai"}\uFF0C\u4F46\u5F62\u72B6\u88AB\u9489\u6B7B\u5728\u522B\u7684\u5199\u6CD5\u4E0A\uFF1AGrok \u7684 /images/edits \u53EA\u6536 application/json\uFF0C\u53C2\u8003\u56FE\u5FC5\u987B\u662F image:{url} \u5BF9\u8C61\uFF0C\u4E5F\u6CA1\u6709 size \u8FD9\u4E2A\u5B57\u6BB5\u3002\u6700\u574F\u7684\u60C5\u51B5\u662F\u5B83\u6536\u4E0B\u8BF7\u6C42\u3001\u628A\u4E0D\u8BA4\u8BC6\u7684\u5B57\u6BB5\u4E22\u6389\uFF0C\u51FA\u4E00\u5F20\u548C\u53C2\u8003\u56FE\u6BEB\u65E0\u5173\u7CFB\u7684\u7167\u7247\u3002\u8981\u9489\u6B7B\u8FD9\u4E00\u5BB6\u7684\u5199\u6CD5\uFF0C\u5728\u3010\u9AD8\u7EA7\u3011\u989D\u5916\u5F15\u64CE\u914D\u7F6E\u91CC\u5199 {"imageShape":"grok"}\uFF1B\u4E0D\u9489\u5C31\u5220\u6389\u8FD9\u4E2A\u952E\uFF0C\u7F3A\u7701\u4F1A\u6309\u6A21\u578B\u540D\u81EA\u5DF1\u8BA4\u3002`
      );
      return;
    }
    if (shape.shape === "grok" && !this.comfySelfieBlocked(cfg) && stringOf2(cfg.imageProtocol).trim().toLowerCase() !== "comfyui" && (stringOf2(cfg.imageWatermark).trim().toLowerCase() || "auto") !== "off") {
      this.log.info(
        "Grok \u4E0D\u5728\u56FE\u4E0A\u70E7\u300CAI\u751F\u6210\u300D\u6C34\u5370\uFF1A\u300C\u6C34\u5370\u5904\u7406\u300D\u4FDD\u6301 auto \u4F1A\u767D\u767D\u88C1\u6389\u6BCF\u5F20\u56FE\u5E95\u90E8 8%\uFF08\u6BD4\u4F8B\u4E5F\u8DDF\u7740\u53D8\uFF09\uFF0C\u5EFA\u8BAE\u8BBE\u6210 off\u3002"
      );
    }
  }
  /**
   * 她所在城市的当地时间 `HH:MM`（来自 raw 的 UI 快照）。
   *
   * 自拍模板里的 `{time}` / `{clock}` 用它：不能用本机时间 —— 她可能在
   * 另一个时区，本机中午对她那边可能是深夜。取不到时返回空串，
   * 由 `describeTime()` 退回本机时间，只影响描述词，不影响生图。
   */
  async portraitFacts(snapshot) {
    const snap = snapshot ?? await this.snapshot();
    const world = this.w();
    const capture = record(world.photoSceneNow?.());
    const city = record(capture.city);
    const cityId = text(city.id) || text(snap.place.id);
    const place = text(city.name) || text(snap.place.name);
    const sameCity = cityId === text(snap.place.id);
    const clock = sameCity ? text(snap.clock) : "";
    const weather = sameCity ? text(snap.weather) : "";
    const date = (text(capture.dateKey) || snap.dateKey).split("-");
    const sun = typeof capture.hour === "number" ? (await loadPhotoHelpers(this.rawDir).catch(() => null))?.sceneSun?.({ city: place, cityId, hour: capture.hour, month: Number(date[1]) || 1, day: Number(date[2]) || 1, weather }) : void 0;
    return { place, clock, weather, daylit: sun?.daylit, mood: text(snap.mood).slice(0, 100) };
  }
  async localClock() {
    try {
      const snap = await this.snapshot();
      const clock = typeof snap.clock === "string" ? snap.clock.trim() : "";
      return /^([01]\d|2[0-3]):[0-5]\d$/.test(clock) ? clock : null;
    } catch {
      return null;
    }
  }
  /**
   * 主动汇报附图：和 `/journey_photo`、自动拍照用**同一个场景描述**（上游
   * `photoPrompt()`，含用户的「画面风格」与极简/人物开关），末尾再附一行她此刻在做什么。
   * 不写上游 photo 事件、不进相册。
   *
   * 与相册共用出镜判断：关闭自拍时为空镜，开启时按实际同行状态选择单人或合照。
   *
   * 以前这里还直接拿汇报文本当提示词，`image_style` 一个字都不参与 —— 同一个人设，
   * 相册里是动漫、主动汇报里是真人照片。上游导入失败或快照缺字段时退回旧写法，
   * 汇报照发，绝不因为配图链路挂掉而丢整条消息。
   */
  async reportImage(scene) {
    const cfg = this.cfg ?? {};
    const api = stringOf2(cfg.selfieApi) || stringOf2(cfg.imageApi);
    if (!api || this.comfySelfieBlocked(cfg)) return null;
    const reportText = (scene ?? "").trim().slice(0, 120);
    const fallback = reportText ? `${reportText}

\u6B64\u523B\uFF1A${this.now()}` : this.now();
    let prompt = fallback;
    try {
      const base = await buildScenePrompt(await this.snapshot(), this.sceneConfigOptions());
      prompt = reportText ? `${base}

\u5979\u6B64\u523B\uFF1A${reportText}` : base;
    } catch (e) {
      this.log.warn(`\u6C47\u62A5\u914D\u56FE\u9000\u56DE\u65E7\u63D0\u793A\u8BCD\uFF1A${e instanceof Error ? e.message : String(e)}`);
    }
    try {
      const clock = await this.localClock();
      const selfie = this.selfieOptions();
      const bytes = await generateReportPhoto(prompt, {
        selfie,
        models: this.imageModels(),
        shape: this.shapeInput(cfg, api),
        compat: {
          noResponseFormat: cfg.imageNoResponseFormat === true,
          noSize: cfg.imageNoSize === true
        },
        quality: stringOf2(cfg.imageQuality).trim(),
        useUpstreamPrompt: true,
        styles: this.regionalStyles(),
        clock: async () => clock,
        portraitFacts: () => this.portraitFacts(),
        automaticPhotoContext: () => this.automaticPhotoContext()
      }, {
        api,
        key: stringOf2(cfg.selfieKey) || stringOf2(cfg.imageKey),
        size: stringOf2(cfg.imageSize).trim(),
        timeoutMs: selfieTimeoutMs(Number(cfg.imageTimeoutSec) || 0)
      }, this.proxyFetch, this.log);
      this.lastReportImageError = "";
      return bytes;
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      this.lastReportImageError = why;
      this.log.warn(`\u6C47\u62A5\u914D\u56FE\u5931\u8D25\uFF1A${why}`);
      return null;
    }
  }
  resolveReference(ref) {
    if (/^(https?:|data:)/i.test(ref) || isAbsolute(ref)) return ref;
    const bases = [dirname5(this.rawDir), this.dataDir, process.cwd()];
    for (const base of bases) {
      const candidate = join9(base, ref);
      if (existsSync8(candidate)) return candidate;
    }
    return join9(dirname5(this.rawDir), ref);
  }
  w() {
    if (!this.world) throw new Error("raw \u8FD8\u6CA1\u542F\u52A8");
    return this.world;
  }
  static silent() {
    return SILENT_LOGGER;
  }
};
function normalizeToolResult(value) {
  if (value && typeof value === "object") {
    const v = value;
    return {
      text: sanitizePlatformText(String(v.text ?? "")),
      ...v.isError === true ? { isError: true } : {}
    };
  }
  return { text: sanitizePlatformText(String(value ?? "")) };
}
function stringOf2(value) {
  return typeof value === "string" ? value : "";
}
function modelListOf2(value) {
  const raw = typeof value === "string" ? value.split(/[\n,，;；]+/) : Array.isArray(value) ? value : [];
  const out = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

// adapter/sim.ts
import { rmSync, writeFileSync as writeFileSync4 } from "node:fs";
import { join as join10 } from "node:path";

// adapter/compat/private.ts
var TIMER_KEYS = ["timer", "bootTimer", "heartTimer", "versionTimer", "reportRetryTimer", "wishTimer"];
function pauseTimers(world) {
  const w = world;
  for (const key of TIMER_KEYS) {
    const handle2 = w[key];
    if (!handle2) continue;
    clearInterval(handle2);
    clearTimeout(handle2);
    w[key] = null;
  }
}
async function tick(world) {
  const w = world;
  if (typeof w.tick !== "function") {
    throw new Error(
      "\u4E0A\u6E38 JourneyWorld \u7684\u79C1\u6709 tick \u4E0D\u89C1\u4E86\u3002\u751F\u4EA7 sidecar \u4E0D\u4F9D\u8D56\u5B83\uFF1B\u8BF7\u66F4\u65B0 adapter/compat/private.ts \u540E\u91CD\u8DD1\u6A21\u62DF\u3002"
    );
  }
  await w.tick.call(world);
}

// adapter/sim.ts
var RESET_FILES = ["state.json", "photos.json", "events.jsonl", "events.meta.json", "sim-report.json", "ui.json"];
async function runSimulation(opts) {
  if (!Number.isFinite(opts.days) || opts.days <= 0) throw new Error("--days \u5FC5\u987B\u662F\u6B63\u6570");
  const stepMinutes = Math.max(1, opts.stepMinutes ?? 10);
  const speed = Math.min(240, Math.max(0.1, opts.speed ?? 1));
  const seed = Math.trunc(opts.seed ?? 1);
  const from = opts.from ?? /* @__PURE__ */ new Date();
  const offline = opts.offline ?? true;
  if (opts.reset) {
    for (const name of RESET_FILES) rmSync(join10(opts.dataDir, name), { force: true });
  }
  const collected = [];
  let now = new Date(from.getTime());
  const originalRandom = Math.random;
  const originalFetch = globalThis.fetch;
  Math.random = seededRandom(seed);
  if (offline) {
    globalThis.fetch = (async () => {
      throw new Error("offline");
    });
  }
  const bridge = new RawBridge({
    dataDir: opts.dataDir,
    ...opts.configPath ? { configPath: opts.configPath } : {},
    ...opts.promptPath ? { promptPath: opts.promptPath } : {},
    initialOverrides: { speed, ...opts.homeCity ? { homeCity: opts.homeCity } : {} },
    now: () => now,
    nowPlaying: () => null,
    echo: opts.echo ?? false,
    onEvent: (e) => collected.push(e)
  });
  const started = Date.now();
  try {
    await bridge.start();
    pauseTimers(bridge.rawWorld);
    const ticks = Math.max(1, Math.ceil(opts.days * 24 * 60 / stepMinutes));
    const realStepMs = stepMinutes * 6e4 / speed;
    for (let i = 0; i < ticks; i++) {
      now = new Date(now.getTime() + realStepMs);
      await tick(bridge.rawWorld);
    }
    const snap = await bridge.snapshot();
    const eventsByType = {};
    const keyCount = /* @__PURE__ */ new Map();
    for (const e of collected) {
      eventsByType[e.type] = (eventsByType[e.type] ?? 0) + 1;
      keyCount.set(e.key, (keyCount.get(e.key) ?? 0) + 1);
    }
    const duplicateKeys = [...keyCount.entries()].filter(([, n]) => n > 1).map(([k]) => k);
    const report = {
      days: opts.days,
      speed,
      seed,
      stepMinutes,
      from: from.toISOString(),
      until: now.toISOString(),
      ticks,
      events: collected.length,
      eventsByType,
      duplicateKeys,
      citiesVisited: snap.trip.visited,
      final: {
        phase: snap.mode,
        place: snap.place.name,
        dateKey: snap.dateKey,
        clock: snap.clock,
        visited: snap.trip.visited,
        diaryDays: snap.diary.days,
        photos: snap.photos.length
      },
      upstreamVersion: bridge.upstreamVersion,
      elapsedMs: Date.now() - started
    };
    try {
      writeFileSync4(join10(opts.dataDir, "sim-report.json"), `${JSON.stringify(report, null, 2)}
`, "utf8");
    } catch {
    }
    await bridge.stop();
    return report;
  } finally {
    Math.random = originalRandom;
    globalThis.fetch = originalFetch;
    try {
      pauseTimers(bridge.rawWorld);
    } catch {
    }
  }
}
function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = a + 1831565813 >>> 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// adapter/server.ts
import { createServer as createHttpServer } from "node:http";
var BODY_LIMIT = 64 * 1024;
var HEARTBEAT_TIMEOUT_MS = 9e4;
function createServer(opts) {
  return createHttpServer((req, res) => {
    void handle(req, res, opts).catch((e) => {
      json(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) });
    });
  });
}
async function startServer(opts) {
  const server = createServer(opts);
  const port = opts.port ?? 0;
  const host = opts.host ?? "127.0.0.1";
  await new Promise((resolve2, reject) => {
    const onError = (e) => {
      server.off("error", onError);
      reject(e);
    };
    server.once("error", onError);
    server.listen(port, host, () => {
      server.off("error", onError);
      resolve2();
    });
  });
  const actual = server.address().port;
  if (opts.announce ?? true) {
    console.log(JSON.stringify({ event: "listening", port: actual }));
  }
  return {
    server,
    port: actual,
    close: () => new Promise((resolve2, reject) => {
      server.close((e) => e ? reject(e) : resolve2());
    })
  };
}
function startHeartbeatWatchdog(opts, onStale = () => process.exit(0)) {
  let last = Date.now();
  const timer = setInterval(() => {
    if (Date.now() - last > HEARTBEAT_TIMEOUT_MS) {
      opts.bridge.log.warn("Python \u63D2\u4EF6\u5FC3\u8DF3\u8D85\u65F6\uFF0Csidecar \u9000\u51FA\uFF0C\u907F\u514D\u7559\u4E0B\u5B64\u513F\u8FDB\u7A0B\u3002");
      clearInterval(timer);
      onStale();
    }
  }, 15e3);
  return {
    touch: () => {
      last = Date.now();
    },
    stop: () => clearInterval(timer)
  };
}
async function handle(req, res, opts) {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const path = url.pathname;
  if (!authorized(req, opts.token)) {
    json(res, 401, { ok: false, error: "unauthorized" });
    return;
  }
  opts.bridge.reloadConfig();
  if (method === "GET" && path === "/api/health") {
    json(res, 200, { ...opts.bridge.health(), uptimeSec: Math.round(process.uptime()) });
    return;
  }
  if (method === "GET" && path === "/api/status") {
    const snapshot = await opts.bridge.snapshot();
    json(res, 200, {
      ...snapshot,
      now: opts.bridge.now(),
      promptWarnings: opts.bridge.prompt().warnings,
      upstreamVersion: opts.bridge.upstreamVersion,
      bridgeVersion: opts.bridge.bridgeVersion,
      eventLogId: opts.bridge.eventLogId,
      lastSeq: opts.bridge.lastSeq
    });
    return;
  }
  if (method === "GET" && path === "/api/now") {
    text3(res, 200, opts.bridge.now());
    return;
  }
  if (method === "GET" && path === "/api/events") {
    const after = Number(url.searchParams.get("after") ?? 0);
    const limit = Math.max(1, Math.min(1e3, Number(url.searchParams.get("limit") ?? 200)));
    const cursor = Number.isFinite(after) ? after : 0;
    json(res, 200, {
      events: opts.bridge.events.after(cursor, limit),
      automaticPhotoSceneKeys: opts.bridge.automaticPhotoSceneKeys,
      lastSeq: opts.bridge.lastSeq,
      eventLogId: opts.bridge.eventLogId
    });
    return;
  }
  if (method === "GET" && path === "/api/tools") {
    json(res, 200, {
      tools: opts.bridge.tools().map(({ handler: _handler, ...rest }) => rest)
    });
    return;
  }
  if (method === "GET" && path === "/api/prompt") {
    const prompt = opts.bridge.prompt();
    if (prompt.missing.length) {
      text3(res, 500, `\u63D0\u793A\u8BCD\u7F3A\u5C11\u53D8\u91CF\uFF1A${prompt.missing.join("\u3001")}`);
      return;
    }
    text3(res, 200, prompt.text, "text/markdown; charset=utf-8");
    return;
  }
  if (method === "POST" && path.startsWith("/api/tools/")) {
    const name = decodeURIComponent(path.slice("/api/tools/".length));
    if (!name) {
      json(res, 400, { ok: false, error: "\u7F3A\u5C11\u5DE5\u5177\u540D" });
      return;
    }
    const body = await readJsonBody(req);
    const result = await opts.bridge.callTool(name, body);
    json(res, result.isError ? 400 : 200, result);
    return;
  }
  if (method === "POST" && path === "/api/depart") {
    const result = await opts.bridge.depart();
    json(res, result.ok ? 200 : 409, result);
    return;
  }
  if (method === "POST" && path === "/api/sync") {
    const result = await opts.bridge.sync();
    json(res, result.ok ? 200 : 409, result);
    return;
  }
  if (method === "POST" && path === "/api/photo") {
    const result = await opts.bridge.photo();
    json(res, result.ok ? 200 : 409, result);
    return;
  }
  if (method === "POST" && path === "/api/ask") {
    const raw = await readJsonBody(req);
    const ok = raw && typeof raw === "object" && !Array.isArray(raw) ? raw.ok === true : false;
    const result = await opts.bridge.askAnswer(ok);
    json(res, result.ok ? 200 : 409, result);
    return;
  }
  if (method === "POST" && path === "/api/return-home") {
    const raw = await readJsonBody(req);
    const body = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const mode = body.mode;
    if (mode !== void 0 && mode !== "travel" && mode !== "instant") {
      json(res, 400, { ok: false, error: "mode \u53EA\u80FD\u662F travel \u6216 instant" });
      return;
    }
    const result = await opts.bridge.returnHome(mode ?? "instant");
    json(res, result.ok ? 200 : 409, result);
    return;
  }
  if (method === "POST" && path === "/api/owner-plan/add") {
    const raw = await readJsonBody(req);
    const body = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const city = typeof body.city === "string" ? body.city.trim() : "";
    if (!city) {
      json(res, 400, { ok: false, error: "\u7F3A\u5C11\u57CE\u5E02\u540D" });
      return;
    }
    const result = await opts.bridge.ownerPlanAdd({
      city,
      ...typeof body.days === "number" ? { days: body.days } : {},
      ...typeof body.spot === "string" ? { spot: body.spot } : {},
      ...typeof body.note === "string" ? { note: body.note } : {},
      ...body.source === "owner" || body.source === "both" ? { source: body.source } : {}
    });
    json(res, result.ok ? 200 : 409, result);
    return;
  }
  if (method === "POST" && path === "/api/owner-plan/remove") {
    const raw = await readJsonBody(req);
    const body = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id) {
      json(res, 400, { ok: false, error: "\u7F3A\u5C11\u8981\u5220\u9664\u7684\u884C\u7A0B id" });
      return;
    }
    const result = await opts.bridge.ownerPlanRemove(id);
    json(res, result.ok ? 200 : 409, result);
    return;
  }
  if (method === "POST" && path === "/api/report-image") {
    const raw = await readJsonBody(req);
    const body = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const scene = typeof body.text === "string" ? body.text : "";
    const bytes = await opts.bridge.reportImage(scene);
    json(res, 200, {
      ok: Boolean(bytes),
      image: bytes ? Buffer.from(bytes).toString("base64") : null,
      reason: bytes ? "" : opts.bridge.lastReportImageError || "\u751F\u56FE\u6CA1\u6210\u529F"
    });
    return;
  }
  if (method === "POST" && path === "/api/heartbeat") {
    opts.touchHeartbeat?.();
    json(res, 200, { ok: true });
    return;
  }
  if (method === "GET" && path.startsWith("/media/")) {
    const name = decodeURIComponent(path.slice("/media/".length));
    const bytes = opts.bridge.media.read(name);
    if (!bytes) {
      json(res, 404, { ok: false, error: "\u6CA1\u6709\u8FD9\u5F20\u56FE" });
      return;
    }
    res.writeHead(200, {
      "content-type": opts.bridge.media.mimeOf(name),
      "content-length": String(bytes.length),
      "cache-control": "public, max-age=31536000, immutable"
    });
    res.end(bytes);
    return;
  }
  json(res, 404, { ok: false, error: `\u6CA1\u6709\u8FD9\u4E2A\u63A5\u53E3\uFF1A${method} ${path}` });
}
function authorized(req, token) {
  if (!token) return false;
  const header = req.headers.authorization ?? "";
  return header === `Bearer ${token}`;
}
function json(res, status, value) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(value));
}
function text3(res, status, body, type = "text/plain; charset=utf-8") {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}
async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > BODY_LIMIT) throw new Error("\u8BF7\u6C42\u4F53\u592A\u5927");
    chunks.push(buf);
  }
  if (!chunks.length) return {};
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("\u8BF7\u6C42\u4F53\u4E0D\u662F\u5408\u6CD5 JSON");
  }
}

// adapter/cli.ts
var VERSION = "1.0.2";
var OPTIONS = {
  data: { type: "string" },
  config: { type: "string" },
  prompt: { type: "string" },
  /**
   * 她在碰面池里的名字（= 上游 `botName`，别人看到的宠物名）。
   *
   * 由插件的「她的名字」配置项传进来；不传就用 `DEFAULT_BOT_NAME`。
   * 名字在构造时读一次，改完要重启 sidecar 才生效。
   */
  "bot-name": { type: "string" },
  port: { type: "string" },
  token: { type: "string" },
  offline: { type: "boolean" },
  verbose: { type: "boolean" },
  "require-heartbeat": { type: "boolean" },
  days: { type: "string" },
  speed: { type: "string" },
  seed: { type: "string" },
  step: { type: "string" },
  from: { type: "string" },
  home: { type: "string" },
  reset: { type: "boolean" },
  out: { type: "string" },
  help: { type: "boolean" }
};
async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: OPTIONS, strict: true });
  const cmd = positionals[0] ?? "help";
  if (cmd === "help" || values.help) {
    printHelp();
    return;
  }
  const dataDir = resolve(values.data ?? (cmd === "sim" ? "./data/sim" : "./data"));
  const common = {
    dataDir,
    ...values.config ? { configPath: resolve(values.config) } : {},
    ...values.prompt ? { promptPath: resolve(values.prompt) } : {},
    ...typeof values["bot-name"] === "string" ? { botName: values["bot-name"] } : {}
  };
  switch (cmd) {
    case "preflight": {
      disableNetwork();
      await loadRaw();
      console.log(JSON.stringify({ event: "upstream-preflight-ok" }));
      return;
    }
    case "serve":
      await cmdServe(common, values);
      return;
    case "status":
      await cmdStatus(common, values);
      return;
    case "prompt":
      await cmdPrompt(common, values);
      return;
    case "sim":
      await cmdSim(dataDir, values);
      return;
    case "check":
      cmdCheck();
      return;
    default:
      console.error(`\u4E0D\u8BA4\u8BC6\u8FD9\u4E2A\u547D\u4EE4\uFF1A${cmd}`);
      printHelp();
      process.exitCode = 2;
  }
}
async function cmdServe(common, values) {
  const token = typeof values.token === "string" && values.token ? values.token : process.env.JOURNEY_SIDECAR_TOKEN?.trim();
  if (!token) throw new Error("serve \u9700\u8981 --token \u6216 JOURNEY_SIDECAR_TOKEN");
  const restoreNetwork = values.offline === true ? disableNetwork() : null;
  const bridge = new RawBridge({
    ...common,
    echo: false,
    verbose: values.verbose === true
  });
  await bridge.start();
  let watchdog = null;
  if (values["require-heartbeat"] === true) {
    watchdog = startHeartbeatWatchdog({ bridge, token, requireHeartbeat: true });
  }
  const port = values.port !== void 0 ? numberOrThrow(values.port, "--port") : 0;
  const server = await startServer({
    bridge,
    token,
    requireHeartbeat: values["require-heartbeat"] === true,
    port,
    announce: true,
    ...watchdog ? { touchHeartbeat: watchdog.touch } : {}
  });
  bridge.log.info(`sidecar \u5DF2\u542F\u52A8\uFF0C\u7BA1\u9053 ${server.port}\uFF0C\u4E0A\u6E38 ${bridge.upstreamVersion}\u3002`);
  const stopLogMaintenance = startSidecarLogMaintenance(common.dataDir);
  await waitForSignal();
  stopLogMaintenance();
  watchdog?.stop();
  await server.close();
  await bridge.stop();
  restoreNetwork?.();
}
async function cmdStatus(common, values) {
  const restoreNetwork = values.offline === true ? disableNetwork() : null;
  const bridge = new RawBridge({ ...common, echo: false, verbose: values.verbose === true });
  try {
    await bridge.start();
    const snapshot = await bridge.snapshot();
    console.log(bridge.now());
    console.log("");
    console.log(JSON.stringify({
      ...snapshot,
      upstreamVersion: bridge.upstreamVersion,
      bridgeVersion: VERSION
    }, null, 2));
  } finally {
    await bridge.stop();
    restoreNetwork?.();
  }
}
async function cmdPrompt(common, values) {
  const restoreNetwork = values.offline === true ? disableNetwork() : null;
  const bridge = new RawBridge({ ...common, echo: false, verbose: values.verbose === true });
  try {
    await bridge.start();
    const prompt = bridge.prompt();
    if (prompt.missing.length) {
      console.error(`[prompt] \u6A21\u677F\u91CC\u6709\u672A\u8D4B\u503C\u7684\u53D8\u91CF\uFF1A${prompt.missing.join("\u3001")}`);
      process.exitCode = 1;
    }
    const out = resolve(typeof values.out === "string" ? values.out : join11(common.dataDir, "prompt.md"));
    writeFileSync5(out, prompt.text, "utf8");
    console.log(`[prompt] \u5DF2\u5199\u5165 ${out}`);
    console.log(`[prompt] \u6A21\u677F ${prompt.path}`);
    for (const w of prompt.warnings) console.error(`[prompt] \u8B66\u544A\uFF1A${w}`);
  } finally {
    await bridge.stop();
    restoreNetwork?.();
  }
}
async function cmdSim(dataDir, values) {
  const days = values.days !== void 0 ? numberOrThrow(values.days, "--days") : 7;
  const speed = values.speed !== void 0 ? numberOrThrow(values.speed, "--speed") : 24;
  const seed = values.seed !== void 0 ? numberOrThrow(values.seed, "--seed") : 1;
  const stepMinutes = values.step !== void 0 ? numberOrThrow(values.step, "--step") : 10;
  const from = values.from !== void 0 ? dateOrThrow(values.from, "--from") : void 0;
  const report = await runSimulation({
    dataDir,
    days,
    speed,
    seed,
    stepMinutes,
    ...from ? { from } : {},
    ...values.home !== void 0 ? { homeCity: String(values.home) } : {},
    offline: values.offline !== false,
    reset: values.reset === true,
    echo: false,
    ...values.config ? { configPath: resolve(String(values.config)) } : {},
    ...values.prompt ? { promptPath: resolve(String(values.prompt)) } : {}
  });
  console.log("");
  console.log(`[sim] ${report.days} \u5929 @${report.speed}x\uFF0Cseed=${report.seed}\uFF0C${report.ticks} \u6B21 tick\uFF0C${report.elapsedMs}ms`);
  console.log(`[sim] \u4E8B\u4EF6 ${report.events} \u6761\uFF1A${formatCounts(report.eventsByType)}`);
  console.log(`[sim] \u4E0A\u6E38 ${report.upstreamVersion}\uFF1B\u5230\u8FC7 ${report.citiesVisited} \u4E2A\u5730\u65B9\uFF1B\u6700\u540E\u5728 ${report.final.place}\uFF08${report.final.phase}\uFF09`);
  if (report.duplicateKeys.length) {
    console.log(`[sim] \u26A0 \u91CD\u590D\u4E8B\u4EF6 key\uFF1A${report.duplicateKeys.slice(0, 8).join("\u3001")}`);
  }
  console.log(`[sim] \u62A5\u544A\uFF1A${join11(dataDir, "sim-report.json")}`);
}
function cmdCheck() {
  const info = readUpstreamInfo();
  console.log(`[check] \u4E0A\u6E38\u7248\u672C\uFF1A${info.version}`);
  console.log(`[check] \u6784\u5EFA\u65F6\u95F4\uFF1A${info.builtAt ?? "\u5F00\u53D1\u6001"}`);
  console.log("[check] \u8BE6\u7EC6\u5951\u7EA6\u68C0\u67E5\u8BF7\u8DD1 npm test\uFF08test/upstream.test.ts\uFF09\u3002");
}
function printHelp() {
  console.log([
    "\u5927\u80A5\u9C7C\u73AF\u6E38\u4E16\u754C \xB7 AstrBot \u5957\u58F3",
    "",
    "\u7528\u6CD5\uFF1Atsx adapter/cli.ts <\u547D\u4EE4> [\u9009\u9879]",
    "",
    "\u547D\u4EE4\uFF1A",
    "  serve   \u542F\u52A8\u56DE\u73AF HTTP sidecar\uFF08Python \u63D2\u4EF6\u7528\uFF09",
    "  status  \u6253\u5370\u5979\u6B64\u523B\u4E0E\u5FEB\u7167 JSON",
    "  preflight  \u52A0\u8F7D\u5019\u9009\u4E0A\u6E38\u6A21\u5757\u5E76\u68C0\u67E5\u5FC5\u8981\u5BFC\u51FA",
    "  prompt  \u6E32\u67D3 ENV_PROMPT.md \u5230\u6587\u4EF6",
    "  sim     \u865A\u62DF\u65F6\u949F\u6A21\u62DF\uFF08\u9ED8\u8BA4 7 \u5929\u300124x\u3001seed 1\uFF09",
    "  check   \u6253\u5370\u4E0A\u6E38\u7248\u672C",
    "",
    "\u901A\u7528\uFF1A--data <dir> --config <file> --prompt <file> --bot-name <\u540D\u5B57> --offline --verbose",
    "serve\uFF1A--port 0 --token <token> --require-heartbeat",
    "sim\uFF1A--days --speed --seed --step --from --home --reset",
    "prompt\uFF1A--out <file>"
  ].join("\n"));
}
function numberOrThrow(raw, name) {
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`${name} \u4E0D\u662F\u6570\u5B57\uFF1A${String(raw)}`);
  return n;
}
function dateOrThrow(raw, name) {
  const d = new Date(String(raw));
  if (!Number.isFinite(d.getTime())) throw new Error(`${name} \u4E0D\u662F\u5408\u6CD5\u65F6\u95F4\uFF1A${String(raw)}`);
  return d;
}
function formatCounts(counts) {
  const entries2 = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  return entries2.length ? entries2.map(([k, v]) => `${k.replace("journey.", "")} ${v}`).join("\uFF0C") : "\uFF08\u6CA1\u6709\uFF09";
}
function disableNetwork() {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error("offline");
  });
  return () => {
    globalThis.fetch = original;
  };
}
function waitForSignal() {
  return new Promise((resolvePromise) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolvePromise();
    };
    process.once("SIGINT", finish);
    process.once("SIGTERM", finish);
  });
}
void main().catch((e) => {
  console.error(`[fatal] ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
//# sourceMappingURL=sidecar.mjs.map
