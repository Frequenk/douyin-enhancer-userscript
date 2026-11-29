// ==UserScript==
// @name 网页抖音体验增强
// @namespace Violentmonkey Scripts
// @match https://www.douyin.com/?*
// @match *://*.douyin.com/*
// @match *://*.iesdouyin.com/*
// @exclude *://lf-zt.douyin.com*
// @grant none
// @version 6.2
// @changelog 内容屏蔽的「平台提示」新增「购物标签」选项，默认关闭。全局关闭某个关键字检测范围时，对应的局部选项置灰并保留勾选。关键字列表按添加顺序倒序显示。
// @description 自动跳过直播、内容屏蔽（关键字/作者声明/平台提示，可自动不感兴趣）、跳过广告、最高分辨率、直播净化、分辨率筛选、AI智能筛选（支持智谱/Ollama）、极速模式、每日统计及本地目录同步
// @author Frequenk
// @license GPL-3.0 License
// @run-at document-start
// @downloadURL https://update.greasyfork.org/scripts/539942/%E7%BD%91%E9%A1%B5%E6%8A%96%E9%9F%B3%E4%BD%93%E9%AA%8C%E5%A2%9E%E5%BC%BA.user.js
// @updateURL https://update.greasyfork.org/scripts/539942/%E7%BD%91%E9%A1%B5%E6%8A%96%E9%9F%B3%E4%BD%93%E9%AA%8C%E5%A2%9E%E5%BC%BA.meta.js
// ==/UserScript==

(() => {
  // src/core/DirectoryDataStore.js
  var DirectoryDataStore = class {
    constructor({ dbName, folder, filename, features, readBrowser, decode, hasData, onLoad, controlTheme, preferDirectory }) {
      Object.assign(this, { dbName, folder, filename, features, readBrowser, decode, hasData, onLoad, controlTheme, preferDirectory });
      this.supported = typeof window.showDirectoryPicker === "function";
      this.timestampKey = `${dbName}-updated-at`;
      this.status = this.supported ? "\u6D4F\u89C8\u5668\u7F13\u5B58" : "\u4EC5\u652F\u6301\u6D4F\u89C8\u5668\u7F13\u5B58";
      this.listeners = /* @__PURE__ */ new Set();
      this.queue = Promise.resolve();
    }
    showStatus(text, detail = text) {
      this.status = text;
      this.detail = detail;
      for (const render of this.listeners)
        render();
    }
    markBrowserChanged() {
      localStorage.setItem(this.timestampKey, (/* @__PURE__ */ new Date()).toISOString());
    }
    async catalog(value) {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(this.dbName, 1);
        request.onupgradeneeded = () => request.result.createObjectStore("settings");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const transaction = db.transaction("settings", value ? "readwrite" : "readonly");
          const store = transaction.objectStore("settings");
          const request = value ? store.put(value, "directory") : store.get("directory");
          transaction.oncomplete = () => resolve(request.result);
          transaction.onabort = () => reject(transaction.error);
        });
      } finally {
        db.close();
      }
    }
    async fingerprint(data) {
      const bytes = new TextEncoder().encode(this.serialize(data));
      const hash = await crypto.subtle.digest("SHA-256", bytes);
      return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
    }
    serialize(data) {
      return JSON.stringify(data, (key, value) => {
        if (!value || typeof value !== "object" || Array.isArray(value))
          return value;
        return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
      });
    }
    async browserSnapshot() {
      return {
        data: await this.readBrowser(),
        updatedAt: localStorage.getItem(this.timestampKey)
      };
    }
    async restore() {
      var _a;
      if (!this.supported)
        return;
      try {
        const saved = await this.catalog();
        if (!saved)
          return;
        const root = (_a = saved.root) != null ? _a : saved;
        if (await root.queryPermission({ mode: "readwrite" }) !== "granted") {
          this.directoryToAuthorize = root;
          this.showStatus("\u9700\u91CD\u65B0\u6388\u6743", `\u4E0A\u6B21\u9009\u62E9\uFF1A${root.name}`);
          return;
        }
        await this.connect(root, saved, false);
      } catch (error) {
        this.showStatus("\u65E0\u6CD5\u6062\u590D\u76EE\u5F55", error.message);
      }
    }
    async select() {
      const root = await window.showDirectoryPicker({ mode: "readwrite" });
      await this.connectFromButton(root);
    }
    async reauthorize() {
      const root = this.directoryToAuthorize;
      if (!root)
        return;
      const permission = await root.requestPermission({ mode: "readwrite" });
      if (permission !== "granted") {
        this.showStatus("\u9700\u91CD\u65B0\u6388\u6743", `\u4E0A\u6B21\u9009\u62E9\uFF1A${root.name}`);
        return;
      }
      await this.connectFromButton(root, true);
    }
    async connectFromButton(root, reuseBaseline = false) {
      var _a;
      await ((_a = this.beforeConnect) == null ? void 0 : _a.call(this));
      const connection = this.queue.then(async () => {
        const saved = await this.catalog();
        await this.connect(root, saved, true, reuseBaseline);
      });
      this.queue = connection.catch(() => {
      });
      await connection;
    }
    async connect(root, saved, interactive, reuseBaseline = !interactive) {
      var _a, _b, _c;
      const sameRoot = (saved == null ? void 0 : saved.root) && await root.isSameEntry(saved.root);
      const sameActive = this.active && await root.isSameEntry(this.active.root);
      const folder = await root.getDirectoryHandle(this.folder, { create: true });
      let { file, raw } = await this.openFile(folder);
      const disk = raw ? this.decodeSnapshot(raw) : null;
      let browser = await this.browserSnapshot();
      let baseline = await this.fingerprint(browser.data);
      const working = sameActive ? this.active : browser;
      let selected = disk != null ? disk : working;
      if (disk && (!this.preferDirectory || sameActive && this.active.paused) && this.serialize(disk.data) !== this.serialize(working.data)) {
        const hasBrowserData = working.updatedAt || this.hasData(working.data);
        const accepted = reuseBaseline && sameRoot && saved.baseline === baseline;
        if (hasBrowserData && !accepted) {
          const choice = await this.choose(working.updatedAt, disk.updatedAt);
          if (choice === "cancel")
            return;
          if (choice === "browser") {
            browser = await this.browserSnapshot();
            baseline = await this.fingerprint(browser.data);
            selected = sameActive ? this.active : browser;
          }
        }
      }
      if (!disk || selected !== disk) {
        if (!disk)
          await ((_a = this.initializeDirectory) == null ? void 0 : _a.call(this, folder));
        selected = { data: selected.data, updatedAt: (_b = selected.updatedAt) != null ? _b : (/* @__PURE__ */ new Date()).toISOString() };
        raw = await this.write(file, selected, raw);
      }
      await this.catalog({ root, baseline });
      this.active = { ...selected, root, folder, file, raw };
      this.directoryToAuthorize = null;
      this.showStatus(root.name, `${root.name} / ${this.folder} / ${this.filename}`);
      (_c = this.onLoad) == null ? void 0 : _c.call(this, selected.data, interactive);
    }
    async openFile(folder) {
      try {
        const file = await folder.getFileHandle(this.filename);
        return { file, raw: await (await file.getFile()).text() };
      } catch (error) {
        if (error.name !== "NotFoundError")
          throw error;
        const file = await folder.getFileHandle(this.filename, { create: true });
        return { file, raw: await (await file.getFile()).text() };
      }
    }
    decodeSnapshot(raw) {
      const value = JSON.parse(raw);
      if ((value == null ? void 0 : value.version) === 1 && "data" in value) {
        if (value.updatedAt !== null && Number.isNaN(Date.parse(value.updatedAt))) {
          throw new Error("\u6570\u636E\u66F4\u65B0\u65F6\u95F4\u65E0\u6548");
        }
        return { data: this.decode(value.data), updatedAt: value.updatedAt };
      }
      return { data: this.decode(value), updatedAt: null };
    }
    async write(file, snapshot, expected) {
      const stream = await file.createWritable({ mode: "exclusive" });
      try {
        if (await (await file.getFile()).text() !== expected) {
          throw new DOMException("\u76EE\u5F55\u6570\u636E\u5DF2\u66F4\u65B0", "InvalidModificationError");
        }
        const raw = JSON.stringify({ version: 1, updatedAt: snapshot.updatedAt, data: snapshot.data }, null, 2);
        await stream.write(raw);
        await stream.close();
        return raw;
      } catch (error) {
        await stream.abort().catch(() => {
        });
        throw error;
      }
    }
    changed() {
      const active = this.active;
      active.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      if (active.paused || active.pending)
        return;
      active.pending = true;
      this.queue = this.queue.then(async () => {
        var _a, _b;
        active.pending = false;
        if (this.active !== active || active.paused)
          return;
        try {
          active.raw = await this.write(active.file, active, active.raw);
          this.showStatus(active.root.name);
        } catch (error) {
          if (error.name !== "InvalidModificationError")
            throw error;
          active.paused = true;
          const raw = await (await active.file.getFile()).text();
          const disk = this.decodeSnapshot(raw);
          const choice = await this.choose(active.updatedAt, disk.updatedAt);
          if (choice === "browser") {
            const savingTime = active.updatedAt;
            active.raw = await this.write(active.file, active, raw);
            active.paused = false;
            this.showStatus(active.root.name);
            if (active.updatedAt !== savingTime)
              this.changed();
          } else if (choice === "directory") {
            await ((_a = this.beforeConnect) == null ? void 0 : _a.call(this));
            this.active = { ...active, ...disk, raw, paused: false, pending: false };
            this.showStatus(active.root.name);
            (_b = this.onLoad) == null ? void 0 : _b.call(this, disk.data, true);
          } else {
            this.showStatus("\u540C\u6B65\u5DF2\u6682\u505C", "\u91CD\u65B0\u9009\u62E9\u76EE\u5F55\u53EF\u7EE7\u7EED\u5904\u7406\u51B2\u7A81");
          }
        }
      }).catch((error) => this.showStatus("\u4FDD\u5B58\u5931\u8D25", error.message));
    }
    async choose(browserTime, fileTime) {
      if (!document.body) {
        await new Promise((resolve) => document.addEventListener("DOMContentLoaded", resolve, { once: true }));
      }
      const format = (value) => value ? new Date(value).toLocaleString() : "\u6682\u65E0\u8BB0\u5F55";
      const host = document.createElement("div");
      const shadow = host.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = `
            dialog { position: fixed; inset: 0; margin: auto; box-sizing: border-box;
                width: min(420px, calc(100vw - 32px)); max-height: calc(100vh - 32px);
                overflow: auto; padding: 22px; border: 1px solid #806737; border-radius: 16px;
                background: #252322; color: #f8f5ef; box-shadow: 0 18px 60px #0009;
                font: 14px/1.5 system-ui, sans-serif; text-align: start; }
            dialog::backdrop { background: rgba(0,0,0,.62); }
            header { display: flex; align-items: center; gap: 10px; font-size: 18px; font-weight: 700; }
            .warning { display: grid; place-items: center; width: 30px; height: 30px; flex: none;
                border-radius: 50%; color: #2d220c; background: #ffcf5a; font-weight: 800; }
            .description { margin: 9px 0 14px; color: #d6cfc3; }
            dl { display: grid; gap: 8px; margin: 0 0 16px; }
            dl div { display: flex; justify-content: space-between; gap: 6px 12px; flex-wrap: wrap;
                padding: 8px 10px; border: 1px solid #49443c; border-radius: 8px; }
            dt { color: #d6cfc3; }
            dd { margin: 0; font-variant-numeric: tabular-nums; }
            form { display: flex; gap: 8px; flex-wrap: wrap; }
            button { flex: 1 0 auto; border: 1px solid #806737; border-radius: 8px; padding: 7px 10px;
                background: #413621; color: #fff4da; font: inherit; cursor: pointer; }
            button:hover { background: #564627; }
            button[value="cancel"] { flex: 0 0 auto; background: transparent; border-color: #665e51; color: #e2dbd0; }
            button:focus-visible { outline: 2px solid #ffcf5a; outline-offset: 2px; }
        `;
      const dialog = document.createElement("dialog");
      dialog.setAttribute("aria-label", "\u6570\u636E\u540C\u6B65\u51B2\u7A81");
      const heading = document.createElement("header");
      const icon = document.createElement("span");
      icon.className = "warning";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = "!";
      heading.append(icon, "\u6570\u636E\u540C\u6B65\u51B2\u7A81");
      const description = document.createElement("p");
      description.className = "description";
      description.textContent = "\u4E24\u4EFD\u6570\u636E\u4E0D\u4E00\u81F4\uFF0C\u8BF7\u9009\u62E9\u8981\u4FDD\u7559\u7684\u4E00\u4EFD\u3002";
      const info = document.createElement("dl");
      for (const [label, time] of [["\u6D4F\u89C8\u5668\u7F13\u5B58\u6700\u8FD1\u66F4\u65B0", browserTime], ["\u76EE\u5F55\u6570\u636E\u6700\u8FD1\u66F4\u65B0", fileTime]]) {
        const row = document.createElement("div");
        const term = document.createElement("dt");
        const value = document.createElement("dd");
        term.textContent = label;
        value.textContent = format(time);
        row.append(term, value);
        info.append(row);
      }
      const form = document.createElement("form");
      form.method = "dialog";
      for (const [value, text] of [["browser", "\u4FDD\u7559\u6D4F\u89C8\u5668\u7F13\u5B58"], ["directory", "\u4FDD\u7559\u76EE\u5F55\u6570\u636E"], ["cancel", "\u53D6\u6D88"]]) {
        const button = document.createElement("button");
        button.type = "submit";
        button.value = value;
        button.textContent = text;
        button.autofocus = value === "cancel";
        form.append(button);
      }
      dialog.append(heading, description, info, form);
      shadow.append(style, dialog);
      document.body.append(host);
      return new Promise((resolve) => {
        dialog.addEventListener("close", () => {
          resolve(dialog.returnValue || "cancel");
          host.remove();
        }, { once: true });
        dialog.showModal();
      });
    }
    createControls() {
      var _a;
      const {
        background = "#23272e",
        border = "#363c46",
        titleColor = "#f4f4f4",
        mutedColor = "#b9c1cb",
        buttonBackground = "#363c46",
        buttonBorder = "transparent",
        helpBorder = "#596472",
        radius = "10px"
      } = (_a = this.controlTheme) != null ? _a : {};
      const section = document.createElement("section");
      section.style.cssText = `min-width:0;background:${background};color:${titleColor};border:1px solid ${border};border-radius:${radius};padding:10px 12px;margin-bottom:12px;font-size:12px;line-height:1.7;`;
      const heading = document.createElement("div");
      heading.style.cssText = "display:flex;align-items:center;gap:6px;margin-bottom:8px";
      const title = document.createElement("strong");
      title.textContent = "\u6570\u636E\u7F13\u5B58\u76EE\u5F55";
      const help = document.createElement("button");
      help.type = "button";
      help.textContent = "?";
      help.setAttribute("aria-label", "\u67E5\u770B\u6570\u636E\u7F13\u5B58\u76EE\u5F55\u8BF4\u660E");
      help.setAttribute("aria-haspopup", "dialog");
      help.style.cssText = `width:18px;height:18px;border:1px solid ${helpBorder};border-radius:50%;color:${mutedColor};background:transparent;cursor:pointer;padding:0;font:inherit;line-height:16px`;
      help.addEventListener("click", () => this.showDirectoryHelp());
      const actions = document.createElement("div");
      actions.style.cssText = "display:flex;align-items:center;gap:6px;flex-wrap:wrap";
      const select = document.createElement("button");
      select.type = "button";
      select.textContent = "\u9009\u62E9\u76EE\u5F55";
      select.disabled = !this.supported;
      select.style.cssText = `flex:none;padding:4px 10px;border:1px solid ${buttonBorder};border-radius:6px;color:inherit;background:${buttonBackground};cursor:pointer;font:inherit`;
      const reconnect = document.createElement("button");
      reconnect.type = "button";
      reconnect.textContent = "\u91CD\u65B0\u6388\u6743";
      reconnect.style.cssText = select.style.cssText;
      const status = document.createElement("span");
      status.setAttribute("role", "status");
      status.style.cssText = `min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:${mutedColor}`;
      const render = () => {
        var _a2;
        if (!section.isConnected && section.dataset.mounted)
          this.listeners.delete(render);
        status.textContent = this.status;
        status.title = (_a2 = this.detail) != null ? _a2 : this.status;
        reconnect.hidden = !this.directoryToAuthorize;
      };
      this.listeners.add(render);
      render();
      queueMicrotask(() => {
        section.dataset.mounted = "true";
      });
      for (const [button, action] of [[select, () => this.select()], [reconnect, () => this.reauthorize()]]) {
        button.addEventListener("click", async () => {
          select.disabled = true;
          reconnect.disabled = true;
          try {
            await action();
          } catch (error) {
            if (error.name !== "AbortError")
              this.showStatus("\u76EE\u5F55\u64CD\u4F5C\u5931\u8D25", error.message);
          } finally {
            select.disabled = !this.supported;
            reconnect.disabled = false;
          }
        });
      }
      heading.append(title, help);
      actions.append(reconnect, select, status);
      section.append(heading, actions);
      return section;
    }
    showDirectoryHelp() {
      var _a, _b;
      const dialog = document.createElement("dialog");
      dialog.setAttribute("aria-label", "\u6570\u636E\u7F13\u5B58\u76EE\u5F55\u8BF4\u660E");
      const background = (_b = (_a = this.controlTheme) == null ? void 0 : _a.helpBackground) != null ? _b : "#23272e";
      dialog.style.cssText = `box-sizing:border-box;width:min(400px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:auto;padding:16px;border:1px solid rgba(255,255,255,.18);border-radius:12px;background:${background};color:#f4f4f4;box-shadow:0 12px 36px #0007;font:13px/1.6 system-ui;`;
      const header = document.createElement("div");
      header.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px";
      const title = document.createElement("strong");
      title.style.fontSize = "15px";
      title.textContent = "\u6570\u636E\u7F13\u5B58\u76EE\u5F55";
      const close = document.createElement("button");
      close.type = "button";
      close.textContent = "\u5173\u95ED";
      close.style.cssText = "border:1px solid rgba(255,255,255,.2);border-radius:6px;background:rgba(255,255,255,.08);color:inherit;padding:3px 9px;cursor:pointer;font:inherit";
      close.addEventListener("click", () => dialog.close());
      header.append(title, close);
      dialog.append(header);
      const sections = [
        ["\u6D4F\u89C8\u5668\u5982\u4F55\u8BFB\u5199", `\u811A\u672C\u901A\u8FC7\u6D4F\u89C8\u5668\u7684 File System Access API \u8BF7\u6C42\u76EE\u5F55\u8BFB\u5199\u6743\u9650\u3002\u9009\u4E2D\u76EE\u5F55\u540E\uFF0C\u4F1A\u5728\u91CC\u9762\u521B\u5EFA\u300C${this.folder}\u300D\u5B50\u6587\u4EF6\u5939\u5E76\u4FDD\u5B58\u6570\u636E\u3002\u672A\u9009\u76EE\u5F55\u65F6\u4F7F\u7528\u6D4F\u89C8\u5668\u7F13\u5B58\uFF0C\u6362\u6D4F\u89C8\u5668\u6216\u7528\u65E0\u75D5\u7A97\u53E3\u65F6\u53EF\u91CD\u65B0\u9009\u62E9\u76EE\u5F55\u3002`],
        ["\u4FDD\u5B58\u8303\u56F4", this.features],
        ["\u63A8\u8350\u5B9E\u8DF5", "\u63A8\u8350\u4F7F\u7528 OneDrive \u7B49\u4E91\u540C\u6B65\u672C\u5730\u6587\u4EF6\u5939\uFF0C\u5373\u53EF\u5B9E\u73B0\u914D\u7F6E\u5728\u591A\u8BBE\u5907\u7684\u81EA\u52A8\u4E91\u540C\u6B65"]
      ];
      for (const [heading, text] of sections) {
        const section = document.createElement("section");
        section.style.cssText = "margin-top:10px;padding-top:10px;border-top:1px solid rgba(255,255,255,.1)";
        const label = document.createElement("strong");
        label.textContent = heading;
        const description = document.createElement("p");
        description.style.cssText = "margin:4px 0 0;color:rgba(255,255,255,.74);font:inherit";
        description.textContent = text;
        section.append(label, description);
        dialog.append(section);
      }
      dialog.addEventListener("close", () => dialog.remove(), { once: true });
      document.body.append(dialog);
      dialog.showModal();
    }
  };

  // src/stats/StatsStore.js
  var STAT_FIELDS = [
    "videoCount",
    "watchTimeSec",
    "skipLiveCount",
    "skipAdCount",
    "blockKeywordCount",
    "aiLikeCount",
    "speedSkipCount"
  ];
  var SESSION_FOLDER = "\u6BCF\u65E5\u7EDF\u8BA1";
  var SESSION_FILENAME = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.json$/;
  var SESSION_HANDOFF_KEY = "douyin-enhancer-stats-session-handoff";
  var StatsStore = class {
    constructor(options = {}) {
      this.dbName = options.dbName || "douyin-enhancer-stats";
      this.storeName = options.storeName || "dailyStats";
      this.version = options.version || 1;
      this.directory = options.directory;
      this.db = null;
      this.sessionRecords = /* @__PURE__ */ new Map();
      this.trackingBaselines = /* @__PURE__ */ new Map();
    }
    async open() {
      var _a;
      if ((_a = this.directory) == null ? void 0 : _a.active) {
        await this.resumeInitialSession();
        return;
      }
      if (this.db)
        return this.db;
      return new Promise((resolve, reject) => {
        const request = indexedDB.open(this.dbName, this.version);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            db.createObjectStore(this.storeName, { keyPath: "date" });
          }
        };
        request.onsuccess = () => {
          this.db = request.result;
          resolve(this.db);
        };
        request.onerror = () => reject(request.error);
      });
    }
    async get(date) {
      var _a, _b;
      if ((_a = this.directory) == null ? void 0 : _a.active) {
        return (_b = (await this.getAll()).find((item) => item.date === date)) != null ? _b : null;
      }
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(this.storeName, "readonly");
        const store = tx.objectStore(this.storeName);
        const request = store.get(date);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error);
      });
    }
    async getForTracking(date) {
      var _a;
      const record = await this.get(date);
      if ((_a = this.directory) == null ? void 0 : _a.active) {
        const own = this.sessionRecords.get(date);
        this.trackingBaselines.set(date, Object.fromEntries(
          STAT_FIELDS.map((field) => {
            var _a2, _b;
            return [field, ((_a2 = record == null ? void 0 : record[field]) != null ? _a2 : 0) - ((_b = own == null ? void 0 : own[field]) != null ? _b : 0)];
          })
        ));
      }
      return record;
    }
    async put(record) {
      var _a;
      if ((_a = this.directory) == null ? void 0 : _a.active) {
        await this.putSessionRecord(record);
        return record;
      }
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(this.storeName, "readwrite");
        const store = tx.objectStore(this.storeName);
        store.put(record);
        tx.oncomplete = () => {
          var _a2;
          (_a2 = this.directory) == null ? void 0 : _a2.markBrowserChanged();
          resolve(record);
        };
        tx.onabort = () => reject(tx.error);
      });
    }
    async getAll() {
      var _a;
      if ((_a = this.directory) == null ? void 0 : _a.active)
        return this.readDirectoryStats();
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(this.storeName, "readonly");
        const store = tx.objectStore(this.storeName);
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject(request.error);
      });
    }
    async initializeDirectory(root) {
      const folder = await root.getDirectoryHandle(SESSION_FOLDER, { create: true });
      for await (const handle of folder.values()) {
        if (handle.kind === "file" && SESSION_FILENAME.test(handle.name) && (await handle.getFile()).size) {
          return;
        }
      }
      const records = await this.getAll();
      if (!records.length)
        return;
      const id = crypto.randomUUID();
      const file = await folder.getFileHandle(`${id}.json`, { create: true });
      await this.writeSession(file, id, records);
      sessionStorage.setItem(SESSION_HANDOFF_KEY, id);
    }
    async resumeInitialSession() {
      const id = sessionStorage.getItem(SESSION_HANDOFF_KEY);
      if (!id)
        return;
      const folder = await this.directory.active.folder.getDirectoryHandle(SESSION_FOLDER);
      const file = await folder.getFileHandle(`${id}.json`);
      const records = await this.readSession(file);
      this.sessionFile = file;
      this.sessionId = id;
      this.sessionRecords = new Map(records.map((record) => [record.date, record]));
      sessionStorage.removeItem(SESSION_HANDOFF_KEY);
    }
    async putSessionRecord(record) {
      var _a;
      const baseline = this.trackingBaselines.get(record.date);
      const delta = { date: record.date };
      for (const field of STAT_FIELDS) {
        delta[field] = ((_a = record[field]) != null ? _a : 0) - baseline[field];
      }
      const records = new Map(this.sessionRecords);
      records.set(record.date, delta);
      if (!this.sessionFile) {
        const folder = await this.directory.active.folder.getDirectoryHandle(SESSION_FOLDER, { create: true });
        this.sessionId = crypto.randomUUID();
        this.sessionFile = await folder.getFileHandle(`${this.sessionId}.json`, { create: true });
      }
      await this.writeSession(this.sessionFile, this.sessionId, Array.from(records.values()));
      this.sessionRecords = records;
    }
    async writeSession(file, id, records) {
      const stream = await file.createWritable({ mode: "exclusive" });
      try {
        await stream.write(JSON.stringify({ version: 1, id, records }));
        await stream.close();
      } catch (error) {
        await stream.abort().catch(() => {
        });
        throw error;
      }
    }
    async readSession(handle) {
      const raw = await (await handle.getFile()).text();
      if (!raw)
        return [];
      const session = JSON.parse(raw);
      if (session.version !== 1 || `${session.id}.json` !== handle.name || !Array.isArray(session.records)) {
        throw new Error(`\u7EDF\u8BA1\u4F1A\u8BDD\u6587\u4EF6\u683C\u5F0F\u65E0\u6548\uFF1A${handle.name}`);
      }
      return session.records;
    }
    async readDirectoryStats() {
      const active = this.directory.active;
      const totals = /* @__PURE__ */ new Map();
      const add = (record) => {
        var _a, _b, _c;
        const total = (_a = totals.get(record.date)) != null ? _a : { date: record.date };
        for (const field of STAT_FIELDS) {
          total[field] = ((_b = total[field]) != null ? _b : 0) + ((_c = record[field]) != null ? _c : 0);
        }
        totals.set(record.date, total);
      };
      let folder;
      try {
        folder = await active.folder.getDirectoryHandle(SESSION_FOLDER);
      } catch (error) {
        if (error.name !== "NotFoundError")
          throw error;
      }
      if (folder) {
        const handles = [];
        for await (const handle of folder.values()) {
          if (handle.kind === "file" && SESSION_FILENAME.test(handle.name))
            handles.push(handle);
        }
        for (let index = 0; index < handles.length; index += 32) {
          const batch = handles.slice(index, index + 32);
          const sessions = await Promise.all(batch.map((handle) => this.readSession(handle)));
          sessions.forEach((records) => records.forEach(add));
        }
      }
      return Array.from(totals.values()).sort((a, b) => a.date.localeCompare(b.date));
    }
    async getRange(startDate, endDate) {
      var _a;
      if ((_a = this.directory) == null ? void 0 : _a.active) {
        return (await this.getAll()).filter((item) => item.date >= startDate && item.date <= endDate);
      }
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(this.storeName, "readonly");
        const store = tx.objectStore(this.storeName);
        const range = IDBKeyRange.bound(startDate, endDate);
        const request = store.getAll(range);
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject(request.error);
      });
    }
  };

  // src/core/ScriptData.js
  var LIVE_DEFAULTS_KEY = "douyin-enhancer-live-defaults";
  var settingsKeys = /* @__PURE__ */ new Set([
    "douyin_ai_content",
    "douyin_ai_model",
    "douyin_ai_provider",
    "douyin_auto_clean_screen_enabled",
    "douyin_auto_like_enabled",
    "douyin_block_ai_contained_enabled",
    "douyin_block_ai_declared_enabled",
    "douyin_block_ai_generated_enabled",
    "douyin_block_desc_enabled",
    "douyin_block_fictional_enabled",
    "douyin_block_name_enabled",
    "douyin_block_personal_opinion_enabled",
    "douyin_block_shopping_enabled",
    "douyin_block_tags_enabled",
    "douyin_blocked_keyword_scopes",
    "douyin_blocked_keywords",
    "douyin_default_toggle_states",
    "douyin_press_r_enabled",
    "douyin_speed_mode_max_seconds",
    "douyin_speed_mode_min_seconds",
    "douyin_speed_mode_seconds",
    "douyin_speed_mode_type",
    "douyin_target_resolution",
    "douyin_zhipu_api_key",
    "douyin_zhipu_model",
    LIVE_DEFAULTS_KEY
  ]);
  var browserStats = new StatsStore();
  function normalizeSettings(settings) {
    if (!settings || Array.isArray(settings) || typeof settings !== "object" || Object.entries(settings).some(([key, value]) => !settingsKeys.has(key) || typeof value !== "string")) {
      throw new Error("\u811A\u672C\u6570\u636E\u6587\u4EF6\u683C\u5F0F\u65E0\u6548");
    }
    return settings;
  }
  var scriptData = new DirectoryDataStore({
    dbName: "douyin-enhancer-directory",
    folder: "\u7F51\u9875\u6296\u97F3\u4F53\u9A8C\u589E\u5F3A",
    filename: "\u811A\u672C\u8BBE\u7F6E.json",
    preferDirectory: true,
    features: "\u9ED8\u8BA4\u6309\u94AE\u4E0E\u81EA\u52A8\u884C\u4E3A\u3001\u5185\u5BB9\u5C4F\u853D\u3001AI \u559C\u597D\u3001\u5206\u8FA8\u7387\u7B5B\u9009\u3001\u6781\u901F\u6A21\u5F0F\u3001\u76F4\u64AD\u51C0\u5316\u548C\u6BCF\u65E5\u7EDF\u8BA1",
    controlTheme: {
      background: "rgba(255,255,255,0.05)",
      border: "rgba(255,255,255,0.10)",
      titleColor: "rgba(255,255,255,0.92)",
      mutedColor: "rgba(255,255,255,0.62)",
      buttonBackground: "rgba(255,255,255,0.08)",
      buttonBorder: "rgba(255,255,255,0.20)",
      helpBorder: "rgba(255,255,255,0.24)",
      helpBackground: "#171717",
      radius: "8px"
    },
    decode: normalizeSettings,
    hasData: (settings) => Object.keys(settings).length,
    readBrowser() {
      const settings = {};
      for (const key of settingsKeys) {
        const value = localStorage.getItem(key);
        if (value !== null)
          settings[key] = value;
      }
      return settings;
    },
    onLoad(data, interactive) {
      if (interactive)
        window.location.reload();
    }
  });
  scriptData.initializeDirectory = (folder) => browserStats.initializeDirectory(folder);
  var settingsStorage = {
    getItem(key) {
      var _a;
      if (scriptData.active)
        return (_a = scriptData.active.data[key]) != null ? _a : null;
      return localStorage.getItem(key);
    },
    setItem(key, value) {
      if (this.getItem(key) === value)
        return;
      if (scriptData.active) {
        scriptData.active.data[key] = value;
        scriptData.changed();
      } else {
        localStorage.setItem(key, value);
        scriptData.markBrowserChanged();
      }
    }
  };

  // src/core/NotificationManager.js
  var NotificationManager = class {
    constructor() {
      this.container = null;
    }
    createContainer() {
      if (this.container && document.body.contains(this.container))
        return;
      this.container = document.createElement("div");
      Object.assign(this.container.style, {
        position: "fixed",
        top: "100px",
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: "10001",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "10px"
      });
      document.body.appendChild(this.container);
    }
    showMessage(message, duration = 2e3) {
      this.createContainer();
      const messageElement = document.createElement("div");
      messageElement.textContent = message;
      Object.assign(messageElement.style, {
        background: "rgba(0, 0, 0, 0.8)",
        color: "white",
        padding: "10px 20px",
        borderRadius: "6px",
        fontSize: "14px",
        boxShadow: "0 2px 8px rgba(0, 0, 0, 0.15)",
        opacity: "0",
        transition: "opacity 0.3s ease-in-out, transform 0.3s ease-in-out",
        transform: "translateY(-20px)"
      });
      this.container.appendChild(messageElement);
      setTimeout(() => {
        messageElement.style.opacity = "1";
        messageElement.style.transform = "translateY(0)";
      }, 10);
      setTimeout(() => {
        messageElement.style.opacity = "0";
        messageElement.style.transform = "translateY(-20px)";
        setTimeout(() => {
          if (messageElement.parentElement) {
            messageElement.remove();
          }
          if (this.container && this.container.childElementCount === 0) {
            this.container.remove();
            this.container = null;
          }
        }, 300);
      }, duration);
    }
  };

  // src/core/ConfigManager.js
  var ConfigManager = class {
    constructor() {
      this.defaultToggleStatesFallback = {
        skipLive: "enabled",
        skipAd: "enabled",
        blockKeywords: "enabled",
        autoHighRes: "enabled",
        onlyResolution: "disabled",
        aiPreference: "disabled",
        speedMode: "disabled"
      };
      this.defaultVisibilityStatesFallback = {
        statsSummary: "visible"
      };
      this.defaultButtonStates = this.loadDefaultButtonStates();
      this.sessionButtonStates = { ...this.defaultButtonStates };
      this.config = {
        skipLive: { enabled: this.getDefaultEnabledState("skipLive"), key: "skipLive" },
        autoHighRes: { enabled: this.getDefaultEnabledState("autoHighRes"), key: "autoHighRes" },
        autoCleanScreen: {
          enabled: this.loadAutoCleanScreenSetting(),
          key: "autoCleanScreen"
        },
        blockKeywords: {
          enabled: this.getDefaultEnabledState("blockKeywords"),
          key: "blockKeywords",
          keywords: this.loadKeywords(),
          keywordScopes: this.loadKeywordScopes(),
          pressR: this.loadPressRSetting(),
          blockName: this.loadBlockNameSetting(),
          blockDesc: this.loadBlockDescSetting(),
          blockTags: this.loadBlockTagsSetting(),
          blockAIGenerated: this.loadBlockAIGeneratedSetting(),
          blockAIContained: this.loadBlockAIContainedSetting(),
          blockShopping: this.loadBlockShoppingSetting(),
          blockAIDeclared: this.loadBlockAIDeclaredSetting(),
          blockPersonalOpinion: this.loadBlockPersonalOpinionSetting(),
          blockFictional: this.loadBlockFictionalSetting()
        },
        skipAd: { enabled: this.getDefaultEnabledState("skipAd"), key: "skipAd" },
        onlyResolution: {
          enabled: this.getDefaultEnabledState("onlyResolution"),
          key: "onlyResolution",
          resolution: this.loadTargetResolution()
        },
        aiPreference: {
          enabled: this.getDefaultEnabledState("aiPreference"),
          key: "aiPreference",
          content: this.loadAiContent(),
          provider: this.loadAiProvider(),
          // Ollama 配置
          model: this.loadAiModel(),
          // 智谱配置
          zhipuApiKey: this.loadZhipuApiKey(),
          zhipuModel: this.loadZhipuModel(),
          autoLike: this.loadAutoLikeSetting()
        },
        speedMode: {
          enabled: this.getDefaultEnabledState("speedMode"),
          key: "speedMode",
          seconds: this.loadSpeedSeconds(),
          mode: this.loadSpeedModeType(),
          minSeconds: this.loadSpeedMinSeconds(),
          maxSeconds: this.loadSpeedMaxSeconds()
        }
      };
    }
    loadDefaultButtonStates() {
      let savedStates = {};
      try {
        savedStates = JSON.parse(settingsStorage.getItem("douyin_default_toggle_states") || "{}");
      } catch (error) {
        savedStates = {};
      }
      const states = {};
      Object.keys(this.defaultToggleStatesFallback).forEach((key) => {
        states[key] = this.normalizeDefaultButtonState(key, savedStates[key]);
      });
      Object.keys(this.defaultVisibilityStatesFallback).forEach((key) => {
        states[key] = this.normalizeDefaultButtonState(key, savedStates[key]);
      });
      return states;
    }
    isToggleButtonStateKey(key) {
      return key in this.defaultToggleStatesFallback;
    }
    isVisibilityButtonStateKey(key) {
      return key in this.defaultVisibilityStatesFallback;
    }
    normalizeDefaultButtonState(key, value) {
      if (this.isToggleButtonStateKey(key)) {
        if (value === "enabled" || value === "disabled" || value === "hidden") {
          return value;
        }
        if (typeof value === "boolean") {
          return value ? "enabled" : "disabled";
        }
        return this.defaultToggleStatesFallback[key];
      }
      if (this.isVisibilityButtonStateKey(key)) {
        if (value === "visible" || value === "hidden") {
          return value;
        }
        if (typeof value === "boolean") {
          return value ? "visible" : "hidden";
        }
        return this.defaultVisibilityStatesFallback[key];
      }
      return value;
    }
    getDefaultEnabledState(key) {
      return this.sessionButtonStates[key] === "enabled";
    }
    getDefaultButtonStates() {
      return { ...this.defaultButtonStates };
    }
    getSessionButtonStates() {
      return { ...this.sessionButtonStates };
    }
    isButtonVisibleInCurrentSession(key) {
      const state = this.sessionButtonStates[key];
      if (this.isToggleButtonStateKey(key)) {
        return state !== "hidden";
      }
      if (this.isVisibilityButtonStateKey(key)) {
        return state === "visible";
      }
      return true;
    }
    getDefaultEnabledStates() {
      return Object.keys(this.defaultToggleStatesFallback).reduce((states, key) => {
        states[key] = this.defaultButtonStates[key] === "enabled";
        return states;
      }, {});
    }
    getDefaultKeywordScopes() {
      return {
        name: true,
        desc: true,
        tags: true
      };
    }
    normalizeKeywordScopes(value) {
      const source = value && typeof value === "object" ? value : {};
      return {
        name: source.name !== false,
        desc: source.desc !== false,
        tags: source.tags !== false
      };
    }
    loadKeywords() {
      let savedKeywords = [];
      try {
        savedKeywords = JSON.parse(settingsStorage.getItem("douyin_blocked_keywords") || '["\u5E97", "\u7504\u9009"]');
      } catch (error) {
        savedKeywords = [];
      }
      return [...new Set(savedKeywords.filter((keyword) => typeof keyword === "string").map((keyword) => keyword.trim()).filter((keyword) => keyword.length > 0))];
    }
    loadKeywordScopes() {
      let savedScopes = {};
      try {
        savedScopes = JSON.parse(settingsStorage.getItem("douyin_blocked_keyword_scopes") || "{}");
      } catch (error) {
        savedScopes = {};
      }
      if (!savedScopes || typeof savedScopes !== "object" || Array.isArray(savedScopes)) {
        return {};
      }
      return Object.keys(savedScopes).reduce((scopes, keyword) => {
        if (typeof keyword === "string" && keyword.trim()) {
          scopes[keyword.trim()] = this.normalizeKeywordScopes(savedScopes[keyword]);
        }
        return scopes;
      }, {});
    }
    getKeywordScopes(keyword) {
      const storedScopes = this.config.blockKeywords.keywordScopes || {};
      return this.normalizeKeywordScopes(storedScopes[keyword]);
    }
    isKeywordScopeEnabled(keyword, scope) {
      return this.getKeywordScopes(keyword)[scope] !== false;
    }
    loadAutoCleanScreenSetting() {
      return settingsStorage.getItem("douyin_auto_clean_screen_enabled") === "true";
    }
    loadSpeedSeconds() {
      const value = parseInt(settingsStorage.getItem("douyin_speed_mode_seconds") || "6", 10);
      return Number.isFinite(value) ? Math.min(Math.max(value, 1), 3600) : 6;
    }
    loadSpeedModeType() {
      const mode = settingsStorage.getItem("douyin_speed_mode_type") || "fixed";
      return mode === "random" ? "random" : "fixed";
    }
    loadSpeedMinSeconds() {
      const value = parseInt(settingsStorage.getItem("douyin_speed_mode_min_seconds") || "5", 10);
      return Number.isFinite(value) ? Math.min(Math.max(value, 1), 3600) : 5;
    }
    loadSpeedMaxSeconds() {
      const value = parseInt(settingsStorage.getItem("douyin_speed_mode_max_seconds") || "10", 10);
      return Number.isFinite(value) ? Math.min(Math.max(value, 1), 3600) : 10;
    }
    loadAiContent() {
      return settingsStorage.getItem("douyin_ai_content") || "\u9732\u8138\u7684\u7F8E\u5973";
    }
    loadAiProvider() {
      return settingsStorage.getItem("douyin_ai_provider") || "ollama";
    }
    loadAiModel() {
      return settingsStorage.getItem("douyin_ai_model") || "qwen3-vl:4b";
    }
    loadZhipuApiKey() {
      return settingsStorage.getItem("douyin_zhipu_api_key") || "";
    }
    loadZhipuModel() {
      return settingsStorage.getItem("douyin_zhipu_model") || "glm-4.6v-flash";
    }
    loadTargetResolution() {
      return settingsStorage.getItem("douyin_target_resolution") || "4K";
    }
    loadPressRSetting() {
      return settingsStorage.getItem("douyin_press_r_enabled") !== "false";
    }
    loadAutoLikeSetting() {
      return settingsStorage.getItem("douyin_auto_like_enabled") !== "false";
    }
    loadBlockNameSetting() {
      return settingsStorage.getItem("douyin_block_name_enabled") !== "false";
    }
    loadBlockDescSetting() {
      return settingsStorage.getItem("douyin_block_desc_enabled") !== "false";
    }
    loadBlockTagsSetting() {
      return settingsStorage.getItem("douyin_block_tags_enabled") !== "false";
    }
    saveKeywords(keywords, scopes = {}) {
      const normalizedKeywords = [...new Set(keywords.filter((keyword) => typeof keyword === "string").map((keyword) => keyword.trim()).filter((keyword) => keyword.length > 0))];
      const normalizedScopes = normalizedKeywords.reduce((result, keyword) => {
        result[keyword] = this.normalizeKeywordScopes(scopes[keyword]);
        return result;
      }, {});
      this.config.blockKeywords.keywords = normalizedKeywords;
      this.config.blockKeywords.keywordScopes = normalizedScopes;
      settingsStorage.setItem("douyin_blocked_keywords", JSON.stringify(normalizedKeywords));
      settingsStorage.setItem("douyin_blocked_keyword_scopes", JSON.stringify(normalizedScopes));
    }
    saveAutoCleanScreenSetting(enabled) {
      this.config.autoCleanScreen.enabled = enabled;
      settingsStorage.setItem("douyin_auto_clean_screen_enabled", enabled.toString());
    }
    saveSpeedSeconds(seconds) {
      this.config.speedMode.seconds = seconds;
      settingsStorage.setItem("douyin_speed_mode_seconds", seconds.toString());
    }
    saveSpeedModeType(mode) {
      this.config.speedMode.mode = mode;
      settingsStorage.setItem("douyin_speed_mode_type", mode);
    }
    saveSpeedModeRange(minSeconds, maxSeconds) {
      this.config.speedMode.minSeconds = minSeconds;
      this.config.speedMode.maxSeconds = maxSeconds;
      settingsStorage.setItem("douyin_speed_mode_min_seconds", minSeconds.toString());
      settingsStorage.setItem("douyin_speed_mode_max_seconds", maxSeconds.toString());
    }
    saveAiContent(content) {
      this.config.aiPreference.content = content;
      settingsStorage.setItem("douyin_ai_content", content);
    }
    saveAiProvider(provider) {
      this.config.aiPreference.provider = provider;
      settingsStorage.setItem("douyin_ai_provider", provider);
    }
    saveAiModel(model) {
      this.config.aiPreference.model = model;
      settingsStorage.setItem("douyin_ai_model", model);
    }
    saveZhipuApiKey(apiKey) {
      this.config.aiPreference.zhipuApiKey = apiKey;
      settingsStorage.setItem("douyin_zhipu_api_key", apiKey);
    }
    saveZhipuModel(model) {
      this.config.aiPreference.zhipuModel = model;
      settingsStorage.setItem("douyin_zhipu_model", model);
    }
    saveTargetResolution(resolution) {
      this.config.onlyResolution.resolution = resolution;
      settingsStorage.setItem("douyin_target_resolution", resolution);
    }
    savePressRSetting(enabled) {
      this.config.blockKeywords.pressR = enabled;
      settingsStorage.setItem("douyin_press_r_enabled", enabled.toString());
    }
    saveAutoLikeSetting(enabled) {
      this.config.aiPreference.autoLike = enabled;
      settingsStorage.setItem("douyin_auto_like_enabled", enabled.toString());
    }
    saveBlockNameSetting(enabled) {
      this.config.blockKeywords.blockName = enabled;
      settingsStorage.setItem("douyin_block_name_enabled", enabled.toString());
    }
    saveBlockDescSetting(enabled) {
      this.config.blockKeywords.blockDesc = enabled;
      settingsStorage.setItem("douyin_block_desc_enabled", enabled.toString());
    }
    saveBlockTagsSetting(enabled) {
      this.config.blockKeywords.blockTags = enabled;
      settingsStorage.setItem("douyin_block_tags_enabled", enabled.toString());
    }
    loadBlockAIGeneratedSetting() {
      return settingsStorage.getItem("douyin_block_ai_generated_enabled") === "true";
    }
    saveBlockAIGeneratedSetting(enabled) {
      this.config.blockKeywords.blockAIGenerated = enabled;
      settingsStorage.setItem("douyin_block_ai_generated_enabled", enabled.toString());
    }
    loadBlockAIContainedSetting() {
      return settingsStorage.getItem("douyin_block_ai_contained_enabled") === "true";
    }
    saveBlockAIContainedSetting(enabled) {
      this.config.blockKeywords.blockAIContained = enabled;
      settingsStorage.setItem("douyin_block_ai_contained_enabled", enabled.toString());
    }
    loadBlockShoppingSetting() {
      return settingsStorage.getItem("douyin_block_shopping_enabled") === "true";
    }
    saveBlockShoppingSetting(enabled) {
      this.config.blockKeywords.blockShopping = enabled;
      settingsStorage.setItem("douyin_block_shopping_enabled", enabled.toString());
    }
    loadBlockAIDeclaredSetting() {
      return settingsStorage.getItem("douyin_block_ai_declared_enabled") === "true";
    }
    saveBlockAIDeclaredSetting(enabled) {
      this.config.blockKeywords.blockAIDeclared = enabled;
      settingsStorage.setItem("douyin_block_ai_declared_enabled", enabled.toString());
    }
    loadBlockPersonalOpinionSetting() {
      return settingsStorage.getItem("douyin_block_personal_opinion_enabled") === "true";
    }
    saveBlockPersonalOpinionSetting(enabled) {
      this.config.blockKeywords.blockPersonalOpinion = enabled;
      settingsStorage.setItem("douyin_block_personal_opinion_enabled", enabled.toString());
    }
    loadBlockFictionalSetting() {
      return settingsStorage.getItem("douyin_block_fictional_enabled") === "true";
    }
    saveBlockFictionalSetting(enabled) {
      this.config.blockKeywords.blockFictional = enabled;
      settingsStorage.setItem("douyin_block_fictional_enabled", enabled.toString());
    }
    saveDefaultEnabledState(key, enabled) {
      if (!this.isToggleButtonStateKey(key)) {
        return;
      }
      this.defaultButtonStates[key] = enabled ? "enabled" : "disabled";
      settingsStorage.setItem("douyin_default_toggle_states", JSON.stringify(this.defaultButtonStates));
    }
    saveDefaultEnabledStates(states) {
      Object.keys(states).forEach((key) => {
        if (this.isToggleButtonStateKey(key) || this.isVisibilityButtonStateKey(key)) {
          this.defaultButtonStates[key] = this.normalizeDefaultButtonState(key, states[key]);
        }
      });
      settingsStorage.setItem("douyin_default_toggle_states", JSON.stringify(this.defaultButtonStates));
    }
    applyButtonStatesToCurrentSession(states) {
      Object.keys(states).forEach((key) => {
        if (!this.isToggleButtonStateKey(key) && !this.isVisibilityButtonStateKey(key)) {
          return;
        }
        const normalizedState = this.normalizeDefaultButtonState(key, states[key]);
        this.sessionButtonStates[key] = normalizedState;
        if (this.isToggleButtonStateKey(key) && this.config[key]) {
          this.config[key].enabled = normalizedState === "enabled";
        }
      });
    }
    get(key) {
      return this.config[key];
    }
    setEnabled(key, value) {
      if (this.config[key]) {
        this.config[key].enabled = value;
      }
    }
    isEnabled(key) {
      var _a;
      return ((_a = this.config[key]) == null ? void 0 : _a.enabled) || false;
    }
  };

  // src/core/selectors.js
  var SELECTORS = {
    liveCard: "[data-e2e='feed-live']",
    activeVideo: "[data-e2e='feed-active-video']",
    resolutionOptions: [
      ".xgplayer-playing div.virtual > div.item",
      ".douyin-player-playclarity-setting .gear .virtual > .item"
    ].join(", "),
    accountName: '[data-e2e="feed-video-nickname"]',
    settingsPanel: [
      "xg-icon.xgplayer-autoplay-setting:not(.dy-enhancer-toolbar-button)",
      "dy-icon.douyin-player-autoplay-setting:not(.dy-enhancer-toolbar-button)"
    ].join(", "),
    adIndicator: 'svg[viewBox="0 0 30 16"]',
    videoElement: "video",
    videoDesc: '[data-e2e="video-desc"]',
    officialContentIndicator: ".safetyBar",
    shoppingAnchor: ".xgplayer-shop-anchor"
  };

  // src/utils/dom.js
  function isElementInViewport(el, text = "") {
    if (!el)
      return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth;
  }
  function getBestVisibleElement(elements) {
    if (!elements || elements.length === 0) {
      return null;
    }
    const visibleElements = Array.from(elements).filter(isElementInViewport);
    if (visibleElements.length === 0) {
      return null;
    }
    if (visibleElements.length === 1) {
      return visibleElements[0];
    }
    let bestCandidate = null;
    let minDistance = Infinity;
    for (const el of visibleElements) {
      const rect = el.getBoundingClientRect();
      const distance = Math.abs(rect.top);
      if (distance < minDistance) {
        minDistance = distance;
        bestCandidate = el;
      }
    }
    return bestCandidate;
  }
  function getVideoIdentity(container, videoEl = null) {
    var _a, _b, _c, _d, _e;
    const containerId = ((_a = container == null ? void 0 : container.getAttribute) == null ? void 0 : _a.call(container, "data-e2e-vid")) || ((_b = container == null ? void 0 : container.getAttribute) == null ? void 0 : _b.call(container, "data-e2e-aweme-id"));
    const infoId = (_d = (_c = container == null ? void 0 : container.querySelector) == null ? void 0 : _c.call(container, '[data-e2e="video-info"]')) == null ? void 0 : _d.getAttribute("data-e2e-aweme-id");
    const videoId = containerId || infoId;
    if (videoId) {
      return `id:${videoId}`;
    }
    const directSrc = (videoEl == null ? void 0 : videoEl.src) || (videoEl == null ? void 0 : videoEl.currentSrc);
    if (directSrc) {
      return directSrc;
    }
    const sourceEl = (_e = container == null ? void 0 : container.querySelector) == null ? void 0 : _e.call(container, "video[src], source[src]");
    const sourceSrc = (sourceEl == null ? void 0 : sourceEl.src) || (sourceEl == null ? void 0 : sourceEl.currentSrc);
    return sourceSrc || "";
  }
  function hasPlayableVideoSignal(videoEl) {
    return Boolean(
      videoEl && (videoEl.readyState >= 1 || videoEl.videoWidth > 0 || videoEl.videoHeight > 0 || Number.isFinite(videoEl.duration))
    );
  }
  function hasGalleryImages(container) {
    var _a;
    return Boolean((_a = container == null ? void 0 : container.querySelector) == null ? void 0 : _a.call(container, 'img[src*="aweme_images"]'));
  }

  // src/core/VideoController.js
  var VideoController = class {
    constructor(notificationManager, statsTracker = null) {
      this.skipCheckInterval = null;
      this.skipAttemptCount = 0;
      this.notificationManager = notificationManager;
      this.statsTracker = statsTracker;
    }
    skip(reason) {
      const tip = `\u8DF3\u8FC7\u89C6\u9891\uFF0C\u539F\u56E0\uFF1A${reason}`;
      if (reason) {
        this.notificationManager.showMessage(tip);
      }
      console.log(tip);
      if (!document.body)
        return;
      const videoBefore = this.getCurrentVideoKey();
      this.sendKeyEvent("ArrowDown");
      this.clearSkipCheck();
      this.startSkipCheck(videoBefore);
    }
    like() {
      this.notificationManager.showMessage("AI\u559C\u597D: \u2764\uFE0F \u81EA\u52A8\u70B9\u8D5E");
      if (this.statsTracker) {
        this.statsTracker.inc("aiLikeCount", 1);
      }
      this.sendKeyEvent("z", "KeyZ", 90);
    }
    pressR(reason = "\u5185\u5BB9\u5C4F\u853D") {
      this.notificationManager.showMessage(`${reason}: \u{1F6AB} \u4E0D\u611F\u5174\u8DA3`);
      this.sendKeyEvent("r", "KeyR", 82);
    }
    toggleCleanScreen() {
      this.sendKeyEvent("j", "KeyJ", 74);
    }
    sendKeyEvent(key, code = null, keyCode = null) {
      try {
        const event = new KeyboardEvent("keydown", {
          key,
          code: code || (key === "ArrowDown" ? "ArrowDown" : code),
          keyCode: keyCode || (key === "ArrowDown" ? 40 : keyCode),
          which: keyCode || (key === "ArrowDown" ? 40 : keyCode),
          bubbles: true,
          cancelable: true
        });
        document.body.dispatchEvent(event);
      } catch (error) {
        console.log("\u53D1\u9001\u952E\u76D8\u4E8B\u4EF6\u5931\u8D25:", error);
      }
    }
    getCurrentVideoKey() {
      const activeContainers = document.querySelectorAll(SELECTORS.activeVideo);
      const lastActiveContainer = getBestVisibleElement(activeContainers);
      if (!lastActiveContainer)
        return "";
      const videoEl = lastActiveContainer.querySelector(SELECTORS.videoElement);
      return getVideoIdentity(lastActiveContainer, videoEl);
    }
    clearSkipCheck() {
      if (this.skipCheckInterval) {
        clearInterval(this.skipCheckInterval);
        this.skipCheckInterval = null;
      }
      this.skipAttemptCount = 0;
    }
    startSkipCheck(urlBefore) {
      this.skipCheckInterval = setInterval(() => {
        if (this.skipAttemptCount >= 5) {
          this.notificationManager.showMessage("\u26A0\uFE0F \u8DF3\u8FC7\u5931\u8D25\uFF0C\u8BF7\u624B\u52A8\u64CD\u4F5C");
          this.clearSkipCheck();
          return;
        }
        this.skipAttemptCount++;
        const urlAfter = this.getCurrentVideoKey();
        if (urlAfter && urlAfter !== urlBefore) {
          console.log("\u89C6\u9891\u5DF2\u6210\u529F\u5207\u6362");
          this.clearSkipCheck();
          return;
        }
        const attemptMessage = `\u8DF3\u8FC7\u5931\u8D25\uFF0C\u6B63\u5728\u91CD\u8BD5 (${this.skipAttemptCount}/5)`;
        this.notificationManager.showMessage(attemptMessage, 1e3);
        console.log(attemptMessage);
        this.sendKeyEvent("ArrowDown");
      }, 500);
    }
  };

  // src/stats/StatsTracker.js
  var StatsTracker = class {
    constructor(store = new StatsStore(), options = {}) {
      this.store = store;
      this.flushIntervalMs = options.flushIntervalMs || 2e3;
      this.currentDate = null;
      this.currentRecord = null;
      this.flushTimer = null;
      this.timeRemainder = 0;
      this.revision = 0;
      this.flushedRevision = 0;
      this.flushQueue = Promise.resolve();
      this.updateHandlers = [];
    }
    async init() {
      await this.store.open();
      await this.ensureToday();
    }
    getStore() {
      return this.store;
    }
    getCurrentDate() {
      if (this.currentDate)
        return this.currentDate;
      return this.formatDate(/* @__PURE__ */ new Date());
    }
    onUpdate(handler) {
      this.updateHandlers.push(handler);
    }
    emitUpdate() {
      const snapshot = this.getSnapshot();
      this.updateHandlers.forEach((handler) => handler(snapshot));
    }
    formatDate(date) {
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, "0");
      const day = String(date.getDate()).padStart(2, "0");
      return `${year}-${month}-${day}`;
    }
    getEmptyRecord(dateStr) {
      const record = { date: dateStr };
      STAT_FIELDS.forEach((field) => {
        record[field] = 0;
      });
      return record;
    }
    async ensureToday() {
      const today = this.formatDate(/* @__PURE__ */ new Date());
      await this.ensureDate(today);
    }
    async ensureDate(dateStr) {
      var _a;
      if (this.currentDate === dateStr && this.currentRecord)
        return;
      if (((_a = this.dateChange) == null ? void 0 : _a.date) === dateStr)
        return this.dateChange.promise;
      const change = { date: dateStr, promise: this.loadDate(dateStr) };
      this.dateChange = change;
      try {
        await change.promise;
      } finally {
        if (this.dateChange === change)
          this.dateChange = null;
      }
    }
    async loadDate(dateStr) {
      await this.flush();
      const existing = await this.store.getForTracking(dateStr);
      this.currentDate = dateStr;
      this.currentRecord = existing || this.getEmptyRecord(dateStr);
      this.timeRemainder = 0;
      this.emitUpdate();
    }
    async maybeRollOver() {
      const today = this.formatDate(/* @__PURE__ */ new Date());
      if (this.currentDate !== today) {
        await this.ensureDate(today);
      }
    }
    inc(field, delta = 1) {
      if (!this.currentRecord)
        return;
      if (!STAT_FIELDS.includes(field))
        return;
      const value = Number.isFinite(delta) ? delta : 0;
      this.currentRecord[field] = (this.currentRecord[field] || 0) + value;
      this.revision++;
      this.scheduleFlush();
      this.emitUpdate();
    }
    addWatchTime(seconds) {
      if (!this.currentRecord)
        return;
      if (!Number.isFinite(seconds) || seconds <= 0)
        return;
      this.timeRemainder += seconds;
      const add = Math.floor(this.timeRemainder);
      if (add > 0) {
        this.timeRemainder -= add;
        this.inc("watchTimeSec", add);
      }
    }
    getSnapshot() {
      if (this.currentRecord) {
        return { ...this.currentRecord };
      }
      return this.getEmptyRecord(this.formatDate(/* @__PURE__ */ new Date()));
    }
    scheduleFlush() {
      if (this.flushTimer)
        return;
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        this.flush().catch(() => {
        });
      }, this.flushIntervalMs);
    }
    flush() {
      const result = this.flushQueue.then(async () => {
        if (!this.currentRecord || this.flushedRevision === this.revision)
          return;
        const revision = this.revision;
        await this.store.put({ ...this.currentRecord });
        this.flushedRevision = revision;
      });
      this.flushQueue = result.catch(() => {
      });
      return result;
    }
  };

  // src/ui/UIManager.js
  var UIFactory = class _UIFactory {
    static escapeHtml(value) {
      return String(value != null ? value : "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }
    static buildZhipuErrorDetails(errorDetails = {}) {
      const rows = [];
      if (errorDetails.status) {
        rows.push(`
                    <div style="margin-bottom: 10px;">
                        <div style="color: rgba(255,255,255,0.55); font-size: 12px; margin-bottom: 4px;">HTTP \u72B6\u6001</div>
                        <code style="display: block; background: rgba(255,255,255,0.08); padding: 8px 10px; border-radius: 6px; color: #fff; user-select: text;">${this.escapeHtml(errorDetails.status)}</code>
                    </div>
                `);
      }
      if (errorDetails.code) {
        rows.push(`
                    <div style="margin-bottom: 10px;">
                        <div style="color: rgba(255,255,255,0.55); font-size: 12px; margin-bottom: 4px;">\u9519\u8BEF\u4EE3\u7801</div>
                        <code style="display: block; background: rgba(255,255,255,0.08); padding: 8px 10px; border-radius: 6px; color: #fff; user-select: text;">${this.escapeHtml(errorDetails.code)}</code>
                    </div>
                `);
      }
      if (errorDetails.message) {
        rows.push(`
                    <div style="margin-bottom: 10px;">
                        <div style="color: rgba(255,255,255,0.55); font-size: 12px; margin-bottom: 4px;">\u9519\u8BEF\u4FE1\u606F</div>
                        <div style="background: rgba(255,255,255,0.08); padding: 8px 10px; border-radius: 6px; color: #fff; line-height: 1.6; user-select: text;">${this.escapeHtml(errorDetails.message)}</div>
                    </div>
                `);
      }
      if (errorDetails.rawResponse) {
        rows.push(`
                    <div>
                        <div style="color: rgba(255,255,255,0.55); font-size: 12px; margin-bottom: 4px;">\u539F\u59CB\u54CD\u5E94</div>
                        <pre style="margin: 0; white-space: pre-wrap; word-break: break-all; background: rgba(255,255,255,0.08); padding: 8px 10px; border-radius: 6px; color: #fff; font-size: 12px; line-height: 1.5; user-select: text;">${this.escapeHtml(errorDetails.rawResponse)}</pre>
                    </div>
                `);
      }
      if (rows.length === 0) {
        return "";
      }
      return `
                <div style="background: rgba(254,44,85,0.08); border: 1px solid rgba(254,44,85,0.25); padding: 15px; border-radius: 8px; margin-bottom: 20px;">
                    <div style="color: #fe2c55; font-size: 15px; margin-bottom: 12px; font-weight: bold;">\u63A5\u53E3\u8FD4\u56DE\u8BE6\u60C5</div>
                    ${rows.join("")}
                </div>
            `;
    }
    static createDialog(className, title, content, onSave, onCancel) {
      const existingDialog = document.querySelector(`.${className}`);
      if (existingDialog) {
        existingDialog.remove();
        return;
      }
      const dialog = document.createElement("div");
      dialog.className = className;
      Object.assign(dialog.style, {
        position: "fixed",
        top: "50%",
        left: "50%",
        transform: "translate(-50%, -50%)",
        background: "rgba(0, 0, 0, 0.9)",
        border: "1px solid rgba(255, 255, 255, 0.2)",
        borderRadius: "8px",
        padding: "20px",
        zIndex: "10000",
        minWidth: "250px"
      });
      dialog.innerHTML = `
                <div style="color: white; margin-bottom: 15px; font-size: 14px;">${title}</div>
                ${content}
                <div style="display: flex; gap: 10px; margin-top: 15px;">
                    <button class="dialog-confirm" style="flex: 1; padding: 5px; background: #fe2c55;
                            color: white; border: none; border-radius: 4px; cursor: pointer;">\u786E\u5B9A</button>
                    <button class="dialog-cancel" style="flex: 1; padding: 5px; background: rgba(255, 255, 255, 0.1);
                            color: white; border: 1px solid rgba(255, 255, 255, 0.3); border-radius: 4px; cursor: pointer;">\u53D6\u6D88</button>
                </div>
            `;
      document.body.appendChild(dialog);
      dialog.querySelector(".dialog-confirm").addEventListener("click", () => {
        if (onSave())
          dialog.remove();
      });
      dialog.querySelector(".dialog-cancel").addEventListener("click", () => {
        dialog.remove();
        if (onCancel)
          onCancel();
      });
      setTimeout(() => {
        document.addEventListener("click", function closeDialog(e) {
          if (!dialog.contains(e.target)) {
            dialog.remove();
            document.removeEventListener("click", closeDialog);
          }
        });
      }, 100);
      return dialog;
    }
    static createToggleButton(text, className, isEnabled, onToggle, onClick = null, shortcut = null, hostTag = "xg-icon") {
      const btnContainer = document.createElement(hostTag);
      const hostClass = hostTag === "dy-icon" ? "douyin-player-autoplay-setting" : "xgplayer-autoplay-setting";
      btnContainer.className = `${hostClass} dy-enhancer-toolbar-button dy-enhancer-toolbar-toggle ${className}`;
      const shortcutHint = shortcut ? `<div class="${hostTag === "dy-icon" ? "dyTips" : "xgTips"}"><span>${text.replace(/<[^>]*>/g, "")}</span><span class="shortcutKey">${shortcut}</span></div>` : "";
      btnContainer.innerHTML = `
                <div class="xgplayer-icon">
                    <div class="xgplayer-setting-label">
                        <button type="button" aria-checked="${isEnabled}" class="dy-enhancer-switch ${isEnabled ? "is-checked" : ""}">
                            <span class="dy-enhancer-switch-inner"></span>
                        </button>
                        <span class="xgplayer-setting-title" style="${onClick ? "cursor: pointer; text-decoration: underline;" : ""}">${text}</span>
                    </div>
                </div>${shortcutHint}`;
      const switchButton = btnContainer.querySelector("button");
      const applyToggleState = (state) => {
        UIManager.updateToggleButtons(className, state);
        onToggle(state);
      };
      const toggleFromUser = () => {
        const newState = switchButton.getAttribute("aria-checked") !== "true";
        applyToggleState(newState);
      };
      btnContainer.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "mouse" && e.button !== 0)
          return;
        e.preventDefault();
        e.stopPropagation();
        const titleElement = e.target.closest(".xgplayer-setting-title");
        if (onClick && titleElement) {
          onClick();
          return;
        }
        switchButton.focus({ preventScroll: true });
        toggleFromUser();
      }, true);
      btnContainer.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
      }, true);
      switchButton.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ")
          return;
        e.preventDefault();
        e.stopPropagation();
        toggleFromUser();
      });
      return btnContainer;
    }
    static createInfoButton(html, className, onClick = null, hostTag = "xg-icon") {
      const btnContainer = document.createElement(hostTag);
      btnContainer.className = `dy-enhancer-toolbar-button dy-enhancer-toolbar-info ${className}`;
      btnContainer.style.cursor = "pointer";
      btnContainer.innerHTML = `
                <div class="xgplayer-icon">
                    <div class="xgplayer-setting-label">
                        <span class="xgplayer-setting-title" style="cursor: pointer; font-weight: 600; display: inline-flex; align-items: center; gap: 8px;">
                            ${html}
                        </span>
                    </div>
                </div>`;
      if (onClick) {
        const handler = (e) => {
          e.preventDefault();
          e.stopPropagation();
          onClick();
        };
        btnContainer.addEventListener("pointerdown", handler);
      }
      return btnContainer;
    }
    // 智谱注册引导弹窗
    static showZhipuGuideDialog() {
      const existingGuide = document.querySelector(".zhipu-guide-dialog");
      if (existingGuide) {
        existingGuide.remove();
        return;
      }
      const dialog = document.createElement("div");
      dialog.className = "zhipu-guide-dialog";
      dialog.style.cssText = `
                position: fixed;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                background: rgba(0, 0, 0, 0.95);
                border: 2px solid rgba(254, 44, 85, 0.8);
                color: white;
                padding: 25px;
                border-radius: 12px;
                z-index: 10002;
                max-width: 420px;
                max-height: 85vh;
                overflow-y: auto;
                text-align: left;
                font-size: 14px;
                box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            `;
      const stepStyle = `background: rgba(255, 255, 255, 0.05); padding: 15px; border-radius: 8px; margin-bottom: 12px; border-left: 3px solid #fe2c55;`;
      const stepTitleStyle = `color: #fe2c55; font-size: 15px; font-weight: bold; margin-bottom: 8px;`;
      dialog.innerHTML = `
                <div style="text-align: center; margin-bottom: 20px;">
                    <div style="font-size: 24px; margin-bottom: 8px;">\u{1F511} \u5982\u4F55\u83B7\u53D6\u667A\u8C31 API Key</div>
                </div>

                <div style="${stepStyle}">
                    <div style="${stepTitleStyle}">\u6B65\u9AA4\u4E00\uFF1A\u6CE8\u518C\u8D26\u53F7</div>
                    <div style="color: rgba(255,255,255,0.8); line-height: 1.6;">
                        \u8BBF\u95EE <a href="https://www.bigmodel.cn/invite?icode=GrgfvImGKwdq1i6nWogBXQZ3c5owLmCCcMQXWcJRS8E%3D" target="_blank" style="color: #fe2c55; text-decoration: underline;">\u667A\u8C31\u5F00\u653E\u5E73\u53F0</a>\uFF0C\u70B9\u51FB\u53F3\u4E0A\u89D2\u300C\u6CE8\u518C/\u767B\u5F55\u300D<br>
                        \u4F7F\u7528\u624B\u673A\u53F7\u6216\u5FAE\u4FE1\u626B\u7801\u5B8C\u6210\u6CE8\u518C
                    </div>
                </div>

                <div style="${stepStyle}">
                    <div style="${stepTitleStyle}">\u6B65\u9AA4\u4E8C\uFF1A\u83B7\u53D6 API Key</div>
                    <div style="color: rgba(255,255,255,0.8); line-height: 1.6;">
                        \u767B\u5F55\u540E\u8FDB\u5165\u300C\u4E2A\u4EBA\u4E2D\u5FC3\u300D\u2192\u300CAPI Keys\u300D<br>
                        \u70B9\u51FB\u300C\u6DFB\u52A0\u65B0\u7684 API Key\u300D\u6309\u94AE\uFF0C\u590D\u5236\u751F\u6210\u7684 Key
                    </div>
                </div>

                <div style="text-align: center;">
                    <button class="zhipu-guide-close" style="
                        background: #fe2c55;
                        color: white;
                        border: none;
                        padding: 10px 30px;
                        border-radius: 6px;
                        cursor: pointer;
                        font-size: 14px;
                    ">\u6211\u77E5\u9053\u4E86</button>
                </div>
            `;
      document.body.appendChild(dialog);
      dialog.querySelector(".zhipu-guide-close").addEventListener("click", (e) => {
        e.stopPropagation();
        dialog.remove();
      });
      dialog.addEventListener("click", (e) => {
        e.stopPropagation();
      });
    }
    // 错误提示弹窗，根据服务商显示不同内容
    static showErrorDialog(provider = "ollama", errorDetails = null) {
      const dialog = document.createElement("div");
      dialog.className = "error-dialog-" + Date.now();
      dialog.style.cssText = `
                position: fixed;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                background: rgba(0, 0, 0, 0.95);
                border: 2px solid rgba(254, 44, 85, 0.8);
                color: white;
                padding: 25px;
                border-radius: 12px;
                z-index: 10001;
                max-width: 500px;
                max-height: 80vh;
                overflow-y: auto;
                text-align: left;
                font-size: 14px;
                box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            `;
      if (provider === "zhipu") {
        const errorDetailsHtml = this.buildZhipuErrorDetails(errorDetails);
        const zhipuErrorContent = errorDetailsHtml || `
                    <div style="background: rgba(254,44,85,0.08); border: 1px solid rgba(254,44,85,0.25); padding: 15px; border-radius: 8px; margin-bottom: 20px;">
                        <div style="color: rgba(255,255,255,0.8); line-height: 1.6;">\u672A\u83B7\u53D6\u5230\u5177\u4F53\u62A5\u9519\u5185\u5BB9</div>
                    </div>
                `;
        dialog.innerHTML = `
                    <div style="text-align: center; margin-bottom: 20px;">
                        <div style="font-size: 32px; margin-bottom: 10px;">\u26A0\uFE0F \u667A\u8C31 API \u8C03\u7528\u5931\u8D25</div>
                        <p style="color: #aaa; font-size: 13px;">\u4EE5\u4E0B\u4E3A\u63A5\u53E3\u8FD4\u56DE\u7684\u5177\u4F53\u62A5\u9519\u4FE1\u606F</p>
                    </div>

                    ${zhipuErrorContent}

                    <div style="text-align: center;">
                        <button class="zhipu-guide-btn" style="
                            background: transparent;
                            color: #fe2c55;
                            border: 1px solid #fe2c55;
                            padding: 8px 20px;
                            border-radius: 6px;
                            cursor: pointer;
                            font-size: 13px;
                            margin-right: 10px;
                        ">\u67E5\u770B\u6CE8\u518C\u6559\u7A0B</button>
                        <button class="error-dialog-close" style="
                            background: #fe2c55;
                            color: white;
                            border: none;
                            padding: 8px 20px;
                            border-radius: 6px;
                            cursor: pointer;
                            font-size: 13px;
                        ">\u5173\u95ED</button>
                    </div>
                `;
      } else {
        const commonStyle = `background: rgba(255, 255, 255, 0.1); padding: 8px; border-radius: 4px; font-family: monospace; margin: 5px 0; display: block; user-select: text;`;
        const h3Style = `color: #fe2c55; margin: 15px 0 8px 0; font-size: 15px; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 5px;`;
        dialog.innerHTML = `
                    <div style="text-align: center; margin-bottom: 20px;">
                        <div style="font-size: 32px; margin-bottom: 10px;">\u26A0\uFE0F \u8FDE\u63A5\u5931\u8D25</div>
                        <p style="color: #aaa; font-size: 13px;">\u8BF7\u786E\u4FDD <a href="https://ollama.com/" target="_blank" style="color: #fe2c55;">Ollama</a> \u5DF2\u8FD0\u884C\u5E76\u914D\u7F6E\u8DE8\u57DF\u8BBF\u95EE</p>
                    </div>

                    <div style="background: rgba(0,0,0,0.3); padding: 15px; border-radius: 8px; margin-bottom: 20px;">
                        <h3 style="${h3Style}">\u{1F5A5}\uFE0F Windows \u914D\u7F6E</h3>
                        <ol style="padding-left: 20px; margin: 0; line-height: 1.6;">
                            <li>\u6253\u5F00 <strong>\u63A7\u5236\u9762\u677F</strong> -> \u7CFB\u7EDF -> \u9AD8\u7EA7\u7CFB\u7EDF\u8BBE\u7F6E -> \u73AF\u5883\u53D8\u91CF</li>
                            <li>\u5728 <strong>\u7528\u6237\u53D8\u91CF</strong> \u70B9\u51FB\u65B0\u5EFA\uFF0C\u6DFB\u52A0\u4E24\u4E2A\u53D8\u91CF\uFF1A
                                <div style="${commonStyle}">
                                    OLLAMA_HOST = 0.0.0.0<br>
                                    OLLAMA_ORIGINS = *
                                </div>
                            </li>
                            <li>\u70B9\u51FB\u786E\u5B9A\u4FDD\u5B58\uFF0C\u91CD\u542F Ollama</li>
                        </ol>

                        <h3 style="${h3Style}">\u{1F34E} macOS \u914D\u7F6E</h3>
                        <div style="margin-bottom: 5px;">\u6253\u5F00\u7EC8\u7AEF\u8FD0\u884C\u4EE5\u4E0B\u547D\u4EE4\uFF0C\u7136\u540E\u91CD\u542F Ollama\uFF1A</div>
                        <code style="${commonStyle}">
                            launchctl setenv OLLAMA_HOST "0.0.0.0"<br>
                            launchctl setenv OLLAMA_ORIGINS "*"
                        </code>

                        <h3 style="${h3Style}">\u{1F427} Linux (systemd) \u914D\u7F6E</h3>
                        <div style="margin-bottom: 5px;">1. \u7F16\u8F91\u670D\u52A1\u914D\u7F6E: <code style="background:rgba(255,255,255,0.1); px-1">sudo systemctl edit ollama.service</code></div>
                        <div style="margin-bottom: 5px;">2. \u5728 <code style="color:#aaa">[Service]</code> \u4E0B\u65B9\u6DFB\u52A0\uFF1A</div>
                        <code style="${commonStyle}">
                            [Service]<br>
                            Environment="OLLAMA_HOST=0.0.0.0"<br>
                            Environment="OLLAMA_ORIGINS=*"
                        </code>
                        <div style="margin-top: 5px;">3. \u91CD\u542F\u670D\u52A1: <code style="background:rgba(255,255,255,0.1); px-1">sudo systemctl daemon-reload && sudo systemctl restart ollama</code></div>
                    </div>

                    <div style="text-align: center;">
                        <div class="error-dialog-close" style="margin-top: 10px; font-size: 14px; color: #fe2c55; cursor: pointer; text-decoration: underline;">\u5173\u95ED</div>
                    </div>
                `;
      }
      document.body.appendChild(dialog);
      dialog.querySelector(".error-dialog-close").addEventListener("click", () => {
        dialog.remove();
      });
      const guideBtn = dialog.querySelector(".zhipu-guide-btn");
      if (guideBtn) {
        guideBtn.addEventListener("click", () => {
          dialog.remove();
          _UIFactory.showZhipuGuideDialog();
        });
      }
      dialog.addEventListener("click", (e) => {
        if (e.target === dialog)
          dialog.remove();
      });
    }
  };
  var UIManager = class {
    constructor(config, videoController, notificationManager, statsTracker = null) {
      this.config = config;
      this.videoController = videoController;
      this.notificationManager = notificationManager;
      this.statsTracker = statsTracker;
      if (this.statsTracker) {
        this.statsTracker.onUpdate(() => {
          this.updateStatsSummaryText();
        });
      }
      this.initButtons();
    }
    initButtons() {
      this.buttonConfigs = [
        {
          type: "info",
          getHtml: () => this.getDefaultStateButtonHtml(),
          className: "default-states-button",
          onClick: () => this.showDefaultStatesDialog()
        },
        {
          type: "info",
          getHtml: () => this.getStatsLabelHtml(),
          className: "stats-summary-button",
          onClick: () => this.showStatsDialog(),
          defaultStateKey: "statsSummary",
          defaultStateType: "visibility",
          defaultStateLabel: "\u7EDF\u8BA1"
        },
        {
          text: "\u8DF3\u76F4\u64AD",
          className: "skip-live-button",
          configKey: "skipLive",
          defaultStateKey: "skipLive",
          defaultStateType: "toggle",
          shortcut: "="
        },
        {
          text: "\u8DF3\u5E7F\u544A",
          className: "skip-ad-button",
          configKey: "skipAd",
          defaultStateKey: "skipAd",
          defaultStateType: "toggle"
        },
        {
          text: "\u5185\u5BB9\u5C4F\u853D",
          className: "block-account-keyword-button",
          configKey: "blockKeywords",
          defaultStateKey: "blockKeywords",
          defaultStateType: "toggle",
          onClick: () => this.showKeywordDialog()
        },
        {
          text: "\u6700\u9AD8\u6E05",
          className: "auto-high-resolution-button",
          configKey: "autoHighRes",
          defaultStateKey: "autoHighRes",
          defaultStateType: "toggle"
        },
        {
          text: `${this.config.get("onlyResolution").resolution}\u7B5B\u9009`,
          className: "resolution-filter-button",
          configKey: "onlyResolution",
          defaultStateKey: "onlyResolution",
          defaultStateType: "toggle",
          onClick: () => this.showResolutionDialog()
        },
        {
          text: "AI\u559C\u597D",
          className: "ai-preference-button",
          configKey: "aiPreference",
          defaultStateKey: "aiPreference",
          defaultStateType: "toggle",
          onClick: () => this.showAiPreferenceDialog()
        },
        {
          text: this.getSpeedModeLabel(),
          className: "speed-mode-button",
          configKey: "speedMode",
          defaultStateKey: "speedMode",
          defaultStateType: "toggle",
          onClick: () => this.showSpeedDialog()
        }
      ];
    }
    insertButtons() {
      const parentEntries = Array.from(
        document.querySelectorAll(SELECTORS.settingsPanel)
      ).reduce((entries, panel) => {
        const parent = panel.parentNode;
        if (parent && !entries.some((entry) => entry.parent === parent)) {
          entries.push({ parent, anchor: panel });
        }
        return entries;
      }, []);
      parentEntries.forEach(({ parent, anchor }) => {
        var _a, _b;
        if (!parent)
          return;
        const isLegacyToolbar = ((_a = parent.classList) == null ? void 0 : _a.contains("xg-right-grid")) || ((_b = anchor == null ? void 0 : anchor.tagName) == null ? void 0 : _b.toLowerCase()) === "xg-icon";
        const hostTag = isLegacyToolbar ? "xg-icon" : "dy-icon";
        const flexDirection = getComputedStyle(parent).flexDirection;
        const isRowReverse = flexDirection === "row-reverse";
        const totalButtonCount = this.buttonConfigs.length;
        let toolbarGroup = Array.from(parent.children).find(
          (child) => {
            var _a2;
            return (_a2 = child.classList) == null ? void 0 : _a2.contains("dy-enhancer-toolbar-group");
          }
        );
        if (!toolbarGroup) {
          toolbarGroup = document.createElement("div");
          toolbarGroup.className = "dy-enhancer-toolbar-group";
        }
        if ((anchor == null ? void 0 : anchor.parentNode) === parent) {
          parent.insertBefore(toolbarGroup, anchor);
        } else if (toolbarGroup.parentNode !== parent) {
          parent.appendChild(toolbarGroup);
        }
        toolbarGroup.style.order = String(isRowReverse ? totalButtonCount + 1 : -(totalButtonCount + 1));
        this.buttonConfigs.forEach((config, index) => {
          Array.from(parent.children).filter((child) => {
            var _a2;
            return child !== toolbarGroup && ((_a2 = child.classList) == null ? void 0 : _a2.contains(config.className));
          }).forEach((child) => child.remove());
          let button = toolbarGroup.querySelector(`.${config.className}`);
          if (button && button.tagName !== hostTag.toUpperCase()) {
            button.remove();
            button = null;
          }
          const shouldRender = !config.defaultStateKey || this.config.isButtonVisibleInCurrentSession(config.defaultStateKey);
          if (!shouldRender) {
            if (button) {
              button.remove();
            }
            return;
          }
          if (!button) {
            if (config.type === "info") {
              button = UIFactory.createInfoButton(
                typeof config.getHtml === "function" ? config.getHtml() : config.text,
                config.className,
                config.onClick,
                hostTag
              );
            } else {
              button = UIFactory.createToggleButton(
                config.text,
                config.className,
                this.config.isEnabled(config.configKey),
                (state) => {
                  this.config.setEnabled(config.configKey, state);
                  if (config.configKey === "skipLive") {
                    this.notificationManager.showMessage(`\u529F\u80FD\u5F00\u5173: \u8DF3\u8FC7\u76F4\u64AD\u5DF2 ${state ? "\u2705" : "\u274C"}`);
                  } else if (config.configKey === "speedMode") {
                    document.dispatchEvent(new CustomEvent("douyin-speed-mode-updated"));
                  }
                },
                config.onClick,
                config.shortcut,
                hostTag
              );
            }
            toolbarGroup.appendChild(button);
          }
          button.style.order = String(index + 1);
          if (config.type !== "info") {
            const isEnabled = this.config.isEnabled(config.configKey);
            const switchEl = button.querySelector(".dy-enhancer-switch");
            if (switchEl && switchEl.getAttribute("aria-checked") !== String(isEnabled)) {
              switchEl.classList.toggle("is-checked", isEnabled);
              switchEl.setAttribute("aria-checked", String(isEnabled));
            }
          }
          const titleEl = button.querySelector(".xgplayer-setting-title");
          if (titleEl && config.type === "info") {
            const html = typeof config.getHtml === "function" ? config.getHtml() : config.text;
            if (titleEl.innerHTML !== html) {
              titleEl.innerHTML = html;
            }
          } else if (titleEl && typeof config.text === "string") {
            if (titleEl.textContent !== config.text) {
              titleEl.textContent = config.text;
            }
          }
        });
        if (!toolbarGroup.children.length) {
          toolbarGroup.remove();
        } else {
          const groupRect = toolbarGroup.getBoundingClientRect();
          const anchorRect = anchor == null ? void 0 : anchor.getBoundingClientRect();
          const isWrapped = Boolean(
            anchorRect && groupRect.width > 0 && groupRect.top > anchorRect.top + 1
          );
          toolbarGroup.classList.toggle("dy-enhancer-toolbar-group-wrapped", isWrapped);
        }
      });
    }
    static updateToggleButtons(className, isEnabled) {
      document.querySelectorAll(`.${className} .dy-enhancer-switch`).forEach((sw) => {
        sw.classList.toggle("is-checked", isEnabled);
        sw.setAttribute("aria-checked", String(isEnabled));
      });
    }
    updateSpeedModeText() {
      var _a;
      const label = this.getSpeedModeLabel();
      const speedButtonConfig = (_a = this.buttonConfigs) == null ? void 0 : _a.find((config) => config.configKey === "speedMode");
      if (speedButtonConfig) {
        speedButtonConfig.text = label;
      }
      document.querySelectorAll(".speed-mode-button .xgplayer-setting-title").forEach((el) => {
        el.textContent = label;
      });
    }
    getSpeedModeLabel() {
      const speedConfig = this.config.get("speedMode");
      console.log("speedConfig", speedConfig);
      if (speedConfig.mode === "random") {
        return `\u968F\u673A${speedConfig.minSeconds}-${speedConfig.maxSeconds}\u79D2`;
      }
      return `${speedConfig.seconds}\u79D2\u5207`;
    }
    updateResolutionText() {
      var _a;
      const resolution = this.config.get("onlyResolution").resolution;
      const resolutionButtonConfig = (_a = this.buttonConfigs) == null ? void 0 : _a.find((config) => config.configKey === "onlyResolution");
      if (resolutionButtonConfig) {
        resolutionButtonConfig.text = `${resolution}\u7B5B\u9009`;
      }
      document.querySelectorAll(".resolution-filter-button .xgplayer-setting-title").forEach((el) => {
        el.textContent = `${resolution}\u7B5B\u9009`;
      });
    }
    updateStatsSummaryText() {
      const html = this.getStatsLabelHtml();
      document.querySelectorAll(".stats-summary-button .xgplayer-setting-title").forEach((el) => {
        el.innerHTML = html;
      });
    }
    getStatsLabel() {
      if (!this.statsTracker)
        return "\u4ECA0 00:00:00";
      const snapshot = this.statsTracker.getSnapshot();
      const count = snapshot.videoCount || 0;
      const duration = this.formatDuration(snapshot.watchTimeSec || 0);
      return `\u4ECA${count} ${duration}`;
    }
    getStatsLabelHtml() {
      if (!this.statsTracker) {
        return `
                    <span class="stats-pill" style="background: rgba(255,255,255,0.12); color: rgba(255,255,255,0.96); padding: 2px 8px; border-radius: 999px; font-size: 11px; letter-spacing: 0.3px; border: 1px solid rgba(255,255,255,0.3); white-space: nowrap; line-height: 16px;">
                        \u4ECA 0 00:00:00
                    </span>
                `;
      }
      const snapshot = this.statsTracker.getSnapshot();
      const count = snapshot.videoCount || 0;
      const duration = this.formatDuration(snapshot.watchTimeSec || 0);
      return `
                <span class="stats-pill" style="background: rgba(255,255,255,0.12); color: rgba(255,255,255,0.96); padding: 2px 8px; border-radius: 999px; font-size: 11px; letter-spacing: 0.3px; border: 1px solid rgba(255,255,255,0.3); white-space: nowrap; line-height: 16px;">
                    \u4ECA ${count} ${duration}
                </span>
            `;
    }
    getDefaultStateButtonHtml() {
      return `
                <span class="default-state-pill" style="background: rgba(255,255,255,0.08); color: rgba(255,255,255,0.92); padding: 2px 8px; border-radius: 999px; font-size: 11px; letter-spacing: 0.3px; border: 1px solid rgba(255,255,255,0.22); white-space: nowrap; line-height: 16px;">
                    \u8BBE\u7F6E
                </span>
            `;
    }
    getDefaultStateItems() {
      return this.buttonConfigs.filter((config) => config.defaultStateKey).map((config) => ({
        key: config.defaultStateKey,
        label: config.defaultStateLabel || config.text,
        stateType: config.defaultStateType
      }));
    }
    parseDefaultToggleState(state) {
      return {
        visible: state !== "hidden",
        enabled: state === "enabled"
      };
    }
    getEyeIconSvg(isVisible) {
      if (isVisible) {
        return `
                    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                        <path d="M2 12s3.8-6 10-6 10 6 10 6-3.8 6-10 6-10-6-10-6Z"></path>
                        <circle cx="12" cy="12" r="2.8"></circle>
                    </svg>
                `;
      }
      return `
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path d="M3 3l18 18"></path>
                    <path d="M10.6 6.4A11.8 11.8 0 0 1 12 6c6.2 0 10 6 10 6a17.6 17.6 0 0 1-4.1 4.5"></path>
                    <path d="M6.5 6.8A17.9 17.9 0 0 0 2 12s3.8 6 10 6c1.4 0 2.6-.3 3.8-.8"></path>
                    <path d="M9.9 9.9A3 3 0 0 0 9 12c0 1.7 1.3 3 3 3 .8 0 1.5-.3 2.1-.9"></path>
                </svg>
            `;
    }
    getDefaultToggleRowHtml(item, currentState) {
      const { visible, enabled } = this.parseDefaultToggleState(currentState || "disabled");
      const hoverTip = UIFactory.escapeHtml("\u60F3\u8981\u9ED8\u8BA4\u542F\u7528\uFF0C\u8BF7\u5148\u5C55\u793A\u6309\u94AE");
      return `
                <div class="default-state-row default-state-row-toggle" data-default-key="${item.key}" data-state-type="${item.stateType}" data-current-state="${currentState || "disabled"}" data-visible="${visible}" data-enabled="${enabled}" style="display: flex; align-items: center; justify-content: space-between; gap: 12px 16px; padding: 10px 12px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px;">
                    <span style="color: white; font-size: 13px;">${item.label}</span>
                    <div class="default-state-controls">
                        <button type="button" class="default-state-master-switch ${enabled ? "is-checked" : ""} ${visible ? "" : "is-locked"}" aria-checked="${enabled}" aria-disabled="${!visible}" data-hover-tip="${hoverTip}">
                            <span class="default-state-master-switch-inner"></span>
                        </button>
                        <button type="button" class="default-state-eye-button ${visible ? "is-active" : ""}" aria-pressed="${visible}" title="${visible ? "\u9690\u85CF\u6309\u94AE" : "\u663E\u793A\u6309\u94AE"}">
                            ${this.getEyeIconSvg(visible)}
                        </button>
                    </div>
                </div>
            `;
    }
    getDefaultVisibilityRowHtml(item, currentState) {
      const isVisible = (currentState || "visible") === "visible";
      return `
                <div class="default-state-row default-state-row-visibility" data-default-key="${item.key}" data-state-type="${item.stateType}" data-current-state="${isVisible ? "visible" : "hidden"}" data-visible="${isVisible}" style="display: flex; align-items: center; justify-content: space-between; gap: 12px 16px; padding: 10px 12px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px;">
                    <span style="color: white; font-size: 13px;">${item.label}</span>
                    <button type="button" class="default-state-eye-button ${isVisible ? "is-active" : ""}" aria-pressed="${isVisible}" title="${isVisible ? "\u9690\u85CF\u6309\u94AE" : "\u663E\u793A\u6309\u94AE"}">
                        ${this.getEyeIconSvg(isVisible)}
                    </button>
                </div>
            `;
    }
    syncToggleDefaultStateRow(row) {
      const visible = row.dataset.visible === "true";
      const enabled = visible && row.dataset.enabled === "true";
      row.dataset.currentState = visible ? enabled ? "enabled" : "disabled" : "hidden";
      const switchButton = row.querySelector(".default-state-master-switch");
      if (switchButton) {
        switchButton.classList.toggle("is-checked", enabled);
        switchButton.classList.toggle("is-locked", !visible);
        switchButton.setAttribute("aria-checked", String(enabled));
        switchButton.setAttribute("aria-disabled", String(!visible));
      }
      const eyeButton = row.querySelector(".default-state-eye-button");
      if (eyeButton) {
        eyeButton.classList.toggle("is-active", visible);
        eyeButton.setAttribute("aria-pressed", String(visible));
        eyeButton.setAttribute("title", visible ? "\u9690\u85CF\u6309\u94AE" : "\u663E\u793A\u6309\u94AE");
        eyeButton.innerHTML = this.getEyeIconSvg(visible);
      }
    }
    syncVisibilityDefaultStateRow(row) {
      const visible = row.dataset.visible === "true";
      row.dataset.currentState = visible ? "visible" : "hidden";
      const eyeButton = row.querySelector(".default-state-eye-button");
      if (eyeButton) {
        eyeButton.classList.toggle("is-active", visible);
        eyeButton.setAttribute("aria-pressed", String(visible));
        eyeButton.setAttribute("title", visible ? "\u9690\u85CF\u6309\u94AE" : "\u663E\u793A\u6309\u94AE");
        eyeButton.innerHTML = this.getEyeIconSvg(visible);
      }
    }
    formatDuration(totalSeconds) {
      const seconds = Math.max(0, Math.floor(totalSeconds || 0));
      const h = String(Math.floor(seconds / 3600)).padStart(2, "0");
      const m = String(Math.floor(seconds % 3600 / 60)).padStart(2, "0");
      const s = String(seconds % 60).padStart(2, "0");
      return `${h}:${m}:${s}`;
    }
    showDefaultStatesDialog() {
      var _a;
      if (this.defaultStatesDialogBusy)
        return;
      this.defaultStatesDialogBusy = true;
      const existing = document.querySelector(".default-states-dialog");
      if (existing) {
        existing.remove();
        setTimeout(() => {
          this.defaultStatesDialogBusy = false;
        }, 120);
        return;
      }
      const defaultStates = this.config.getDefaultButtonStates();
      const autoCleanScreenEnabled = this.config.isEnabled("autoCleanScreen");
      const items = this.getDefaultStateItems();
      const toggleItems = items.filter((item) => item.stateType === "toggle");
      const visibilityItems = items.filter((item) => item.stateType === "visibility");
      const dialog = document.createElement("div");
      dialog.className = "default-states-dialog";
      dialog.style.cssText = `
                position: fixed;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                background: rgba(0, 0, 0, 0.95);
                border: 1px solid rgba(255, 255, 255, 0.2);
                border-radius: 10px;
                z-index: 10002;
                width: min(420px, 80vw);
                max-height: 82vh;
                overflow: auto;
                padding: 18px;
                color: white;
                font-size: 13px;
            `;
      dialog.innerHTML = `
                <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px;">
                    <div style="font-size: 16px; font-weight: 600;">\u6309\u94AE\u8BBE\u7F6E</div>
                    <button class="default-states-close-btn" style="background: transparent; border: 1px solid rgba(255,255,255,0.3); color: white; padding: 4px 10px; border-radius: 6px; cursor: pointer;">\u5173\u95ED</button>
                </div>
                <div style="font-size: 12px; line-height: 1.7; color: rgba(255,255,255,0.78); background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); border-radius: 8px; padding: 10px 12px; margin-bottom: 12px;">
                    \u8BBE\u7F6E\u6309\u94AE\u9ED8\u8BA4\u72B6\u6001\u548C\u81EA\u52A8\u884C\u4E3A\u3002\u773C\u775B\u63A7\u5236\u662F\u5426\u663E\u793A\uFF1B\u9690\u85CF\u65F6\u4F1A\u81EA\u52A8\u5173\u95ED\u9ED8\u8BA4\u5F00\u5173\u3002
                </div>
                <div style="display: flex; flex-direction: column; gap: 12px; margin-bottom: 14px;">
                    <div>
                        <div style="font-size: 12px; color: rgba(255,255,255,0.62); margin-bottom: 8px;">\u529F\u80FD\u6309\u94AE</div>
                        <div style="display: flex; flex-direction: column; gap: 8px;">
                            ${toggleItems.map((item) => `
                                ${this.getDefaultToggleRowHtml(item, defaultStates[item.key] || "disabled")}
                            `).join("")}
                        </div>
                    </div>
                    <div>
                        <div style="font-size: 12px; color: rgba(255,255,255,0.62); margin-bottom: 8px;">\u5DE5\u5177\u5165\u53E3</div>
                        <div style="display: flex; flex-direction: column; gap: 8px;">
                            ${visibilityItems.map((item) => `
                                ${this.getDefaultVisibilityRowHtml(item, defaultStates[item.key] || "visible")}
                            `).join("")}
                        </div>
                    </div>
                    <div>
                        <div style="font-size: 12px; color: rgba(255,255,255,0.62); margin-bottom: 8px;">\u7CFB\u7EDF\u529F\u80FD</div>
                        <div class="default-state-row default-state-row-system-toggle" data-enabled="${autoCleanScreenEnabled}" style="display: flex; align-items: center; justify-content: space-between; gap: 12px 16px; padding: 10px 12px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px;">
                            <div style="display: flex; flex-direction: column; gap: 4px; min-width: 0;">
                                <span style="color: white; font-size: 13px;">\u81EA\u52A8\u6E05\u5C4F <span style="color: rgba(255,255,255,0.5); font-size: 11px;">\uFF08\u9ED8\u8BA4\u89E6\u53D1\u6296\u97F3\u6E05\u5C4F\uFF0C\u7B49\u540C\u6309 J\uFF09</span></span>
                            </div>
                            <div class="default-state-controls">
                                <button type="button" class="default-state-master-switch ${autoCleanScreenEnabled ? "is-checked" : ""}" aria-checked="${autoCleanScreenEnabled}">
                                    <span class="default-state-master-switch-inner"></span>
                                </button>
                                <span aria-hidden="true" style="display: inline-flex; width: 28px; height: 28px; visibility: hidden;"></span>
                            </div>
                        </div>
                    </div>
                </div>
                <div style="display: flex; gap: 10px;">
                    <button class="default-states-save-btn" style="flex: 1; padding: 8px 10px; background: #fe2c55; color: white; border: none; border-radius: 6px; cursor: pointer;">\u4FDD\u5B58</button>
                    <button class="default-states-cancel-btn" style="flex: 1; padding: 8px 10px; background: rgba(255,255,255,0.08); color: white; border: 1px solid rgba(255,255,255,0.2); border-radius: 6px; cursor: pointer;">\u53D6\u6D88</button>
                </div>
            `;
      dialog.firstElementChild.after(scriptData.createControls());
      document.body.appendChild(dialog);
      const closeDialog = () => dialog.remove();
      dialog.querySelector(".default-states-close-btn").addEventListener("click", closeDialog);
      dialog.querySelector(".default-states-cancel-btn").addEventListener("click", closeDialog);
      dialog.querySelector(".default-states-save-btn").addEventListener("click", () => {
        var _a2;
        const nextStates = {};
        dialog.querySelectorAll(".default-state-row[data-default-key]").forEach((row) => {
          nextStates[row.dataset.defaultKey] = row.dataset.currentState;
        });
        this.config.saveDefaultEnabledStates(nextStates);
        this.config.applyButtonStatesToCurrentSession(nextStates);
        this.config.saveAutoCleanScreenSetting(((_a2 = dialog.querySelector(".default-state-row-system-toggle")) == null ? void 0 : _a2.dataset.enabled) === "true");
        this.insertButtons();
        document.dispatchEvent(new CustomEvent("douyin-speed-mode-updated"));
        this.notificationManager.showMessage("\u8BBE\u7F6E\u5DF2\u4FDD\u5B58");
        closeDialog();
      });
      (_a = dialog.querySelector(".default-state-row-system-toggle .default-state-master-switch")) == null ? void 0 : _a.addEventListener("click", () => {
        const row = dialog.querySelector(".default-state-row-system-toggle");
        if (!row)
          return;
        const enabled = row.dataset.enabled !== "true";
        row.dataset.enabled = String(enabled);
        const switchButton = row.querySelector(".default-state-master-switch");
        if (!switchButton)
          return;
        switchButton.classList.toggle("is-checked", enabled);
        switchButton.setAttribute("aria-checked", String(enabled));
      });
      dialog.querySelectorAll(".default-state-row").forEach((row) => {
        var _a2, _b, _c;
        if (row.dataset.stateType === "toggle") {
          this.syncToggleDefaultStateRow(row);
          (_a2 = row.querySelector(".default-state-master-switch")) == null ? void 0 : _a2.addEventListener("click", () => {
            if (row.dataset.visible !== "true") {
              return;
            }
            row.dataset.enabled = String(row.dataset.enabled !== "true");
            this.syncToggleDefaultStateRow(row);
          });
          (_b = row.querySelector(".default-state-eye-button")) == null ? void 0 : _b.addEventListener("click", () => {
            const nextVisible = row.dataset.visible !== "true";
            row.dataset.visible = String(nextVisible);
            row.dataset.enabled = String(nextVisible ? row.dataset.enabled === "true" : false);
            this.syncToggleDefaultStateRow(row);
          });
          return;
        }
        this.syncVisibilityDefaultStateRow(row);
        (_c = row.querySelector(".default-state-eye-button")) == null ? void 0 : _c.addEventListener("click", () => {
          row.dataset.visible = String(row.dataset.visible !== "true");
          this.syncVisibilityDefaultStateRow(row);
        });
      });
      setTimeout(() => {
        this.defaultStatesDialogBusy = false;
      }, 120);
    }
    async showStatsDialog() {
      if (!this.statsTracker)
        return;
      if (this.statsDialogBusy)
        return;
      this.statsDialogBusy = true;
      const existing = document.querySelector(".stats-dialog");
      if (existing) {
        existing.remove();
        setTimeout(() => {
          this.statsDialogBusy = false;
        }, 120);
        return;
      }
      const dialog = document.createElement("div");
      dialog.className = "stats-dialog";
      dialog.style.cssText = `
                position: fixed;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                background: rgba(0, 0, 0, 0.95);
                border: 1px solid rgba(255, 255, 255, 0.2);
                border-radius: 10px;
                z-index: 10002;
                width: min(900px, 80vw);
                max-height: 86vh;
                overflow: auto;
                padding: 20px;
                color: white;
                font-size: 13px;
            `;
      dialog.innerHTML = `
                <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px;">
                    <div style="font-size: 16px; font-weight: 600;">\u7EDF\u8BA1\u9762\u677F</div>
                    <button class="stats-close-btn" style="background: transparent; border: 1px solid rgba(255,255,255,0.3); color: white; padding: 4px 10px; border-radius: 6px; cursor: pointer;">\u5173\u95ED</button>
                </div>

                <div class="stats-summary-section" style="padding: 12px; border: 1px solid rgba(255,255,255,0.08); border-radius: 8px; margin-bottom: 16px;">
                    <div style="display: flex; align-items: center; margin-bottom: 10px;">
                        <div style="font-weight: 600;">\u7EDF\u8BA1\u6982\u89C8</div>
                        <div style="position: relative; display: inline-block; margin-left: auto;">
                            <select class="stats-range-select" style="background: rgba(0,0,0,0.6); color: white; border: 1px solid rgba(255,255,255,0.35); border-radius: 6px; padding: 4px 22px 4px 8px; appearance: none;">
                                <option value="day">\u672C\u65E5</option>
                                <option value="month">\u672C\u6708</option>
                                <option value="year">\u672C\u5E74</option>
                                <option value="all">\u6240\u6709</option>
                            </select>
                            <span style="position: absolute; right: 8px; top: 50%; transform: translateY(-50%); pointer-events: none; color: rgba(255,255,255,0.7);">\u25BC</span>
                        </div>
                    </div>
                    <div class="stats-summary-grid" style="display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px;"></div>
                </div>

                <div class="stats-year-section" style="padding: 12px; border: 1px solid rgba(255,255,255,0.12); border-radius: 10px; margin-bottom: 16px;">
                    <div style="display: flex; align-items: center; margin-bottom: 12px;">
                        <div style="font-weight: 700;">\u5E74\u5EA6\u89C6\u56FE</div>
                        <div style="position: relative; display: inline-block; margin-left: auto;">
                            <select class="stats-year-select" style="background: rgba(0,0,0,0.6); color: white; border: 1px solid rgba(255,255,255,0.35); border-radius: 6px; padding: 4px 22px 4px 8px; appearance: none;"></select>
                            <span style="position: absolute; right: 8px; top: 50%; transform: translateY(-50%); pointer-events: none; color: rgba(255,255,255,0.7);">\u25BC</span>
                        </div>
                    </div>
                    <div class="stats-heatmap-section" style="padding: 8px 6px; border: 1px solid rgba(255,255,255,0.08); border-radius: 8px; margin-bottom: 12px;">
                        <div style="font-weight: 600; margin-bottom: 6px;">\u5E74\u5EA6\u70ED\u529B\u56FE</div>
                        <div class="stats-heatmap" style="display: flex; gap: 4px; align-items: flex-start; padding-bottom: 4px; width: 100%;"></div>
                    </div>

                    <div class="stats-chart-section" style="padding: 10px; border: 1px solid rgba(255,255,255,0.08); border-radius: 8px; margin-bottom: 12px;">
                        <div style="font-weight: 600; margin-bottom: 6px;">\u6BCF\u4E2A\u6708\u5237\u89C6\u9891\u6570\u91CF</div>
                        <div class="stats-bar-video" style="height: 150px; display: flex; align-items: flex-end; gap: 6px; padding-top: 10px;"></div>
                    </div>

                    <div class="stats-chart-section" style="padding: 10px; border: 1px solid rgba(255,255,255,0.08); border-radius: 8px;">
                        <div style="font-weight: 600; margin-bottom: 6px;">\u6BCF\u4E2A\u6708\u5237\u89C6\u9891\u65F6\u95F4</div>
                        <div class="stats-bar-time" style="height: 150px; display: flex; align-items: flex-end; gap: 6px; padding-top: 10px;"></div>
                    </div>
                </div>

            `;
      document.body.appendChild(dialog);
      dialog.querySelector(".stats-close-btn").addEventListener("click", () => dialog.remove());
      dialog.addEventListener("click", (e) => {
        if (e.target === dialog)
          dialog.remove();
      });
      const rangeSelect = dialog.querySelector(".stats-range-select");
      const yearSelect = dialog.querySelector(".stats-year-select");
      const store = this.statsTracker.getStore();
      await this.statsTracker.flush();
      const allRecords = await store.getAll();
      const years = Array.from(new Set(allRecords.map((r) => Number((r.date || "").slice(0, 4))).filter(Boolean))).sort();
      const currentYear = (/* @__PURE__ */ new Date()).getFullYear();
      if (!years.includes(currentYear))
        years.push(currentYear);
      years.sort();
      yearSelect.innerHTML = years.map((year) => `<option value="${year}" ${year === currentYear ? "selected" : ""}>${year}</option>`).join("");
      const renderSummary = async () => {
        const range = rangeSelect.value;
        const records = await this.getRangeRecords(store, range);
        const summary = this.aggregate(records);
        const grid = dialog.querySelector(".stats-summary-grid");
        grid.innerHTML = this.renderSummaryCards(summary);
      };
      const renderYearViews = async () => {
        const year = Number(yearSelect.value);
        const yearRecords = await this.getYearRecords(store, year);
        this.renderHeatmap(dialog.querySelector(".stats-heatmap"), yearRecords, year);
        this.renderMonthlyBars(dialog.querySelector(".stats-bar-video"), yearRecords, "videoCount", (value) => `${value}`);
        this.renderMonthlyBars(dialog.querySelector(".stats-bar-time"), yearRecords, "watchTimeSec", (value) => this.formatDuration(value));
      };
      rangeSelect.addEventListener("change", renderSummary);
      yearSelect.addEventListener("change", renderYearViews);
      await renderSummary();
      await renderYearViews();
      setTimeout(() => {
        this.statsDialogBusy = false;
      }, 120);
    }
    async getRangeRecords(store, range) {
      const now = /* @__PURE__ */ new Date();
      const year = now.getFullYear();
      const month = now.getMonth();
      const day = now.getDate();
      const pad = (v) => String(v).padStart(2, "0");
      if (range === "day") {
        const dateStr = `${year}-${pad(month + 1)}-${pad(day)}`;
        const record = await store.get(dateStr);
        return record ? [record] : [];
      }
      if (range === "month") {
        const start = `${year}-${pad(month + 1)}-01`;
        const end = `${year}-${pad(month + 1)}-${pad(new Date(year, month + 1, 0).getDate())}`;
        return await store.getRange(start, end);
      }
      if (range === "year") {
        const start = `${year}-01-01`;
        const end = `${year}-12-31`;
        return await store.getRange(start, end);
      }
      return await store.getAll();
    }
    async getYearRecords(store, year) {
      const start = `${year}-01-01`;
      const end = `${year}-12-31`;
      return await store.getRange(start, end);
    }
    aggregate(records) {
      const summary = {};
      STAT_FIELDS.forEach((field) => {
        summary[field] = 0;
      });
      records.forEach((record) => {
        STAT_FIELDS.forEach((field) => {
          summary[field] += Number(record[field] || 0);
        });
      });
      return summary;
    }
    renderSummaryCards(summary) {
      const items = [
        { label: "\u5237\u89C6\u9891\u6570", value: summary.videoCount || 0 },
        { label: "\u5237\u89C6\u9891\u65F6\u957F", value: this.formatDuration(summary.watchTimeSec || 0) },
        { label: "\u5E73\u5747\u6BCF\u6761\u65F6\u957F", value: this.formatDuration(this.getAverageWatchTime(summary)) },
        { label: "\u8DF3\u8FC7\u76F4\u64AD", value: summary.skipLiveCount || 0 },
        { label: "\u8DF3\u8FC7\u5E7F\u544A", value: summary.skipAdCount || 0 },
        { label: "\u5173\u952E\u5B57\u5C4F\u853D", value: summary.blockKeywordCount || 0 },
        { label: "AI\u70B9\u8D5E", value: summary.aiLikeCount || 0 },
        { label: "\u6781\u901F\u8DF3\u8FC7", value: summary.speedSkipCount || 0 }
      ];
      return items.map((item) => `
                <div style="background: rgba(255,255,255,0.06); padding: 10px; border-radius: 8px;">
                    <div style="color: rgba(255,255,255,0.7); font-size: 12px; margin-bottom: 6px;">${item.label}</div>
                    <div style="font-size: 16px; font-weight: 600;">${item.value}</div>
                </div>
            `).join("");
    }
    getAverageWatchTime(summary) {
      const count = Number(summary.videoCount || 0);
      const time = Number(summary.watchTimeSec || 0);
      if (!Number.isFinite(count) || count <= 0)
        return 0;
      if (!Number.isFinite(time) || time <= 0)
        return 0;
      return Math.round(time / count);
    }
    renderHeatmap(container, records, year) {
      const dataMap = /* @__PURE__ */ new Map();
      records.forEach((record) => {
        dataMap.set(record.date, Number(record.videoCount || 0));
      });
      const startDate = new Date(year, 0, 1);
      const endDate = new Date(year, 11, 31);
      const totalDays = Math.floor((endDate - startDate) / 864e5) + 1;
      const startDay = startDate.getDay();
      const totalCells = startDay + totalDays;
      const weeks = Math.ceil(totalCells / 7);
      let max = 0;
      dataMap.forEach((value) => {
        if (value > max)
          max = value;
      });
      const zeroColor = "rgba(255,255,255,0.08)";
      const colors = ["#16351f", "#245c33", "#33a852", "#9be9a8"];
      const gap = 2;
      const containerWidth = container.getBoundingClientRect().width || 0;
      const labelColWidth = 32;
      const availableWidth = Math.max(0, containerWidth - labelColWidth - 6);
      const rawCell = weeks > 0 ? Math.floor((availableWidth - gap * (weeks - 1)) / weeks) : 10;
      const cellSize = Math.min(12, Math.max(8, rawCell || 10));
      const monthStarts = [];
      for (let m = 0; m < 12; m++) {
        const firstDay = new Date(year, m, 1);
        const dayIndex = Math.floor((firstDay - startDate) / 864e5);
        const cellIndex = dayIndex + startDay;
        const weekIndex = Math.floor(cellIndex / 7);
        monthStarts.push(weekIndex);
      }
      const monthLabels = [];
      for (let m = 0; m < 12; m++) {
        const start = monthStarts[m];
        const end = m === 11 ? weeks : monthStarts[m + 1];
        const span = Math.max(1, end - start);
        monthLabels.push(`<div style="grid-column: ${start + 1} / span ${span}; font-size: 11px; color: rgba(255,255,255,0.6);">${m + 1}\u6708</div>`);
      }
      const cells = [];
      for (let w = 0; w < weeks; w++) {
        for (let d = 0; d < 7; d++) {
          const cellIndex = w * 7 + d;
          const dayOffset = cellIndex - startDay;
          if (dayOffset < 0 || dayOffset >= totalDays) {
            cells.push('<div style="width: 100%; height: 100%; background: transparent;"></div>');
            continue;
          }
          const date = new Date(year, 0, 1 + dayOffset);
          const dateStr = `${year}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
          const value = dataMap.get(dateStr) || 0;
          const intensity = max === 0 ? 0 : Math.sqrt(value / max);
          const level = intensity > 0 ? Math.min(colors.length - 1, Math.floor(intensity * colors.length)) : 0;
          const title = `${dateStr} ${value}`;
          const color = value === 0 ? zeroColor : colors[level];
          cells.push(`<div title="${title}" style="width: 100%; height: 100%; background: ${color}; border-radius: 2px;"></div>`);
        }
      }
      const weekdayText = ["\u5468\u65E5", "", "\u5468\u4E00", "", "\u5468\u4E09", "", "\u5468\u4E94"];
      const weekdayLabels = weekdayText.map((text) => `
                <div style="font-size: 10px; color: rgba(255,255,255,0.55); display: flex; align-items: center; height: ${cellSize}px;">
                    ${text}
                </div>
            `).join("");
      container.innerHTML = `
                <div style="display: flex; gap: 6px; align-items: stretch;">
                    <div style="display: grid; grid-template-rows: repeat(7, ${cellSize}px); gap: ${gap}px; padding-top: 16px; width: ${labelColWidth}px;">
                        ${weekdayLabels}
                    </div>
                    <div style="flex: 1; min-width: 0;">
                        <div style="display: grid; grid-template-columns: repeat(${weeks}, ${cellSize}px); gap: ${gap}px; margin-bottom: 6px;">
                            ${monthLabels.join("")}
                        </div>
                        <div style="display: grid; grid-auto-flow: column; grid-template-columns: repeat(${weeks}, ${cellSize}px); grid-template-rows: repeat(7, ${cellSize}px); gap: ${gap}px; width: 100%;">
                            ${cells.join("")}
                        </div>
                    </div>
                </div>
            `;
    }
    renderMonthlyBars(container, records, field, valueFormatter) {
      const monthly = new Array(12).fill(0);
      records.forEach((record) => {
        const month = Number((record.date || "").slice(5, 7)) - 1;
        if (month >= 0 && month < 12) {
          monthly[month] += Number(record[field] || 0);
        }
      });
      const max = Math.max(...monthly, 1);
      container.innerHTML = monthly.map((value, index) => {
        const height = Math.round(value / max * 95) + 4;
        const label = `${index + 1}\u6708`;
        return `
                    <div style="flex: 1; display: flex; flex-direction: column; align-items: center; gap: 6px;">
                        <div style="height: ${height}px; width: 100%; background: rgba(254,44,85,0.7); border-radius: 4px 4px 0 0;"></div>
                        <div style="font-size: 11px; color: rgba(255,255,255,0.7);">${label}</div>
                        <div style="font-size: 11px; color: rgba(255,255,255,0.8);">${valueFormatter(value)}</div>
                    </div>
                `;
      }).join("");
    }
    showSpeedDialog() {
      const speedConfig = this.config.get("speedMode");
      const isRandom = speedConfig.mode === "random";
      const content = `
                <div style="margin-bottom: 15px; color: rgba(255, 255, 255, 0.8); font-size: 13px;">
                    <label style="display: flex; align-items: center; margin-bottom: 8px; cursor: pointer;">
                        <input type="radio" name="speed-mode-type" value="fixed" ${isRandom ? "" : "checked"}
                               style="margin-right: 8px;">
                        \u56FA\u5B9A\u65F6\u95F4\u6A21\u5F0F
                    </label>
                    <label style="display: flex; align-items: center; cursor: pointer;">
                        <input type="radio" name="speed-mode-type" value="random" ${isRandom ? "checked" : ""}
                               style="margin-right: 8px;">
                        \u968F\u673A\u65F6\u95F4\u6A21\u5F0F
                    </label>
                </div>
                <div class="speed-fixed-wrapper" style="display: ${isRandom ? "none" : "block"};">
                    <input type="number" class="speed-input" min="1" max="3600" value="${speedConfig.seconds}"
                        style="width: 100%; padding: 8px; background: rgba(255, 255, 255, 0.1);
                               color: white; border: 1px solid rgba(255, 255, 255, 0.3); border-radius: 4px;">
                </div>
                <div class="speed-random-wrapper" style="display: ${isRandom ? "flex" : "none"}; gap: 10px; align-items: center;">
                    <input type="number" class="speed-min-input" min="1" max="3600" value="${speedConfig.minSeconds}"
                        style="flex: 1; padding: 8px; background: rgba(255, 255, 255, 0.1); color: white; border: 1px solid rgba(255, 255, 255, 0.3); border-radius: 4px;">
                    <span style="color: rgba(255, 255, 255, 0.6);">\u2014</span>
                    <input type="number" class="speed-max-input" min="1" max="3600" value="${speedConfig.maxSeconds}"
                        style="flex: 1; padding: 8px; background: rgba(255, 255, 255, 0.1); color: white; border: 1px solid rgba(255, 255, 255, 0.3); border-radius: 4px;">
                </div>
                <div style="color: rgba(255, 255, 255, 0.5); font-size: 11px; margin-top: 12px;">
                    \u8303\u56F4\u9700\u5728 1-3600 \u79D2\u4E4B\u95F4\uFF0C\u968F\u673A\u6A21\u5F0F\u5C06\u5728\u533A\u95F4\u5185\u4E3A\u6BCF\u4E2A\u89C6\u9891\u751F\u6210\u4E00\u4E2A\u7B49\u5F85\u65F6\u95F4
                </div>
            `;
      const dialog = UIFactory.createDialog("speed-mode-time-dialog", "\u8BBE\u7F6E\u6781\u901F\u6A21\u5F0F", content, () => {
        const modeInput = dialog.querySelector('input[name="speed-mode-type"]:checked');
        const mode = modeInput ? modeInput.value : "fixed";
        if (mode === "fixed") {
          const input = dialog.querySelector(".speed-input");
          const value = parseInt(input.value, 10);
          if (!Number.isFinite(value) || value < 1 || value > 3600) {
            alert("\u8BF7\u8F93\u5165 1 - 3600 \u79D2\u4E4B\u95F4\u7684\u6574\u6570");
            return false;
          }
          this.config.saveSpeedModeType("fixed");
          this.config.saveSpeedSeconds(value);
          this.notificationManager.showMessage(`\u2699\uFE0F \u6781\u901F\u6A21\u5F0F: \u64AD\u653E\u65F6\u95F4\u5DF2\u8BBE\u4E3A ${value} \u79D2`);
        } else {
          const minInput = dialog.querySelector(".speed-min-input");
          const maxInput = dialog.querySelector(".speed-max-input");
          const minValue = parseInt(minInput.value, 10);
          const maxValue = parseInt(maxInput.value, 10);
          if (!Number.isFinite(minValue) || minValue < 1 || minValue > 3600 || !Number.isFinite(maxValue) || maxValue < 1 || maxValue > 3600) {
            alert("\u968F\u673A\u8303\u56F4\u9700\u5728 1 - 3600 \u79D2\u4E4B\u95F4");
            return false;
          }
          if (minValue > maxValue) {
            alert("\u6700\u5C0F\u65F6\u95F4\u4E0D\u80FD\u5927\u4E8E\u6700\u5927\u65F6\u95F4");
            return false;
          }
          this.config.saveSpeedModeType("random");
          this.config.saveSpeedModeRange(minValue, maxValue);
          this.notificationManager.showMessage(`\u2699\uFE0F \u6781\u901F\u6A21\u5F0F: \u5DF2\u8BBE\u4E3A\u968F\u673A ${minValue}-${maxValue} \u79D2`);
        }
        this.updateSpeedModeText();
        document.dispatchEvent(new CustomEvent("douyin-speed-mode-updated"));
        return true;
      });
      if (!dialog)
        return;
      const toggleVisibility = () => {
        const modeInput = dialog.querySelector('input[name="speed-mode-type"]:checked');
        const isRandomMode = modeInput && modeInput.value === "random";
        dialog.querySelector(".speed-fixed-wrapper").style.display = isRandomMode ? "none" : "block";
        dialog.querySelector(".speed-random-wrapper").style.display = isRandomMode ? "flex" : "none";
      };
      dialog.querySelectorAll('input[name="speed-mode-type"]').forEach((radio) => {
        radio.addEventListener("change", toggleVisibility);
      });
    }
    showAiPreferenceDialog() {
      const aiConfig = this.config.get("aiPreference");
      const currentContent = aiConfig.content;
      const currentProvider = aiConfig.provider;
      const currentOllamaModel = aiConfig.model;
      const currentZhipuApiKey = aiConfig.zhipuApiKey;
      const currentZhipuModel = aiConfig.zhipuModel;
      const autoLikeEnabled = aiConfig.autoLike;
      const zhipuModels = [
        { value: "glm-4.6v-flash", label: "GLM-4.6V-Flash (\u514D\u8D39, \u9AD8\u5CF0\u671F\u4E0D\u7A33\u5B9A)" },
        { value: "glm-4.6v-flashx", label: "GLM-4.6V-FlashX (\u4ED8\u8D39,\u6BD4GLM-4.6V\u54CD\u5E94\u5FEB)" },
        { value: "glm-4.6v", label: "GLM-4.6V (\u4ED8\u8D39)" }
      ];
      const isZhipuCustomModel = !zhipuModels.some((m) => m.value === currentZhipuModel);
      const ollamaModels = ["qwen3-vl:4b", "qwen2.5vl:7b"];
      const isOllamaCustomModel = !ollamaModels.includes(currentOllamaModel);
      const selectStyle = `width: 100%; padding: 8px; background: rgba(255, 255, 255, 0.1); color: white; border: 1px solid rgba(255, 255, 255, 0.3); border-radius: 4px; appearance: none; cursor: pointer;`;
      const inputStyle = `width: 100%; padding: 8px; background: rgba(255, 255, 255, 0.1); color: white; border: 1px solid rgba(255, 255, 255, 0.3); border-radius: 4px;`;
      const labelStyle = `color: rgba(255, 255, 255, 0.7); font-size: 12px; display: block; margin-bottom: 5px;`;
      const content = `
                <!-- \u60F3\u770B\u7684\u5185\u5BB9 -->
                <div style="margin-bottom: 15px;">
                    <label style="${labelStyle}">\u60F3\u770B\u4EC0\u4E48\u5185\u5BB9\uFF1F\uFF08\u4F8B\u5982\uFF1A\u9732\u8138\u7684\u7F8E\u5973\u3001\u732B\u54AA\uFF09</label>
                    <input type="text" class="ai-content-input" value="${currentContent}" placeholder="\u8F93\u5165\u4F60\u60F3\u770B\u7684\u5185\u5BB9" style="${inputStyle}">
                </div>

                <!-- \u670D\u52A1\u5546\u9009\u62E9 -->
                <div style="margin-bottom: 15px;">
                    <label style="${labelStyle}">AI\u670D\u52A1\u5546</label>
                    <div style="position: relative;">
                        <select class="ai-provider-select" style="${selectStyle}">
                            <option value="ollama" style="background: rgba(0, 0, 0, 0.9); color: white;" ${currentProvider === "ollama" ? "selected" : ""}>Ollama (\u672C\u5730\u90E8\u7F72\uFF0C\u63A8\u8350)</option>
                            <option value="zhipu" style="background: rgba(0, 0, 0, 0.9); color: white;" ${currentProvider === "zhipu" ? "selected" : ""}>\u667A\u8C31AI (\u5728\u7EBF)</option>
                        </select>
                        <span style="position: absolute; right: 10px; top: 50%; transform: translateY(-50%); pointer-events: none; color: rgba(255, 255, 255, 0.5);">\u25BC</span>
                    </div>
                </div>

                <!-- Ollama \u914D\u7F6E\u533A\u57DF -->
                <div class="ollama-config-section" style="display: ${currentProvider === "ollama" ? "block" : "none"}; padding: 15px; background: rgba(255, 255, 255, 0.03); border-radius: 8px; margin-bottom: 15px;">
                    <label style="${labelStyle}">Ollama \u6A21\u578B\u9009\u62E9</label>
                    <div style="position: relative;">
                        <select class="ollama-model-select" style="${selectStyle}">
                            <option value="qwen3-vl:4b" style="background: rgba(0, 0, 0, 0.9); color: white;" ${currentOllamaModel === "qwen3-vl:4b" ? "selected" : ""}>qwen3-vl:4b (\u63A8\u8350)</option>
                            <option value="qwen2.5vl:7b" style="background: rgba(0, 0, 0, 0.9); color: white;" ${currentOllamaModel === "qwen2.5vl:7b" ? "selected" : ""}>qwen2.5vl:7b</option>
                            <option value="custom" style="background: rgba(0, 0, 0, 0.9); color: white;" ${isOllamaCustomModel ? "selected" : ""}>\u81EA\u5B9A\u4E49\u6A21\u578B</option>
                        </select>
                        <span style="position: absolute; right: 10px; top: 50%; transform: translateY(-50%); pointer-events: none; color: rgba(255, 255, 255, 0.5);">\u25BC</span>
                    </div>
                    <input type="text" class="ollama-model-input" value="${isOllamaCustomModel ? currentOllamaModel : ""}" placeholder="\u8F93\u5165\u81EA\u5B9A\u4E49\u6A21\u578B\u540D\u79F0"
                        style="${inputStyle} margin-top: 10px; display: ${isOllamaCustomModel ? "block" : "none"};">
                    <div style="color: rgba(255, 255, 255, 0.5); font-size: 11px; margin-top: 10px;">
                        \u63D0\u793A\uFF1A\u9700\u8981\u5B89\u88C5 <a href="https://ollama.com/" target="_blank" style="color: #fe2c55; text-decoration: underline;">Ollama</a> \u5E76\u4E0B\u8F7D\u89C6\u89C9\u6A21\u578B
                    </div>
                </div>

                <!-- \u667A\u8C31\u914D\u7F6E\u533A\u57DF -->
                <div class="zhipu-config-section" style="display: ${currentProvider === "zhipu" ? "block" : "none"}; padding: 15px; background: rgba(255, 255, 255, 0.03); border-radius: 8px; margin-bottom: 15px;">
                    <label style="${labelStyle}">API Key</label>
                    <input type="password" class="zhipu-apikey-input" value="${currentZhipuApiKey}" placeholder="\u8F93\u5165\u667A\u8C31 API Key" style="${inputStyle}">
                    <div style="color: rgba(255, 255, 255, 0.5); font-size: 11px; margin-top: 8px;">
                        \u524D\u5F80 <a href="https://www.bigmodel.cn/invite?icode=GrgfvImGKwdq1i6nWogBXQZ3c5owLmCCcMQXWcJRS8E%3D" target="_blank" style="color: #fe2c55; text-decoration: underline;">\u667A\u8C31</a> \u6CE8\u518C\u83B7\u53D6\u514D\u8D39 API Key\uFF0C
                        <span class="zhipu-guide-trigger" style="color: #fe2c55; cursor: pointer; text-decoration: underline;">\u67E5\u770B\u6559\u7A0B</span>
                    </div>

                    <label style="${labelStyle} margin-top: 15px;">\u6A21\u578B\u9009\u62E9</label>
                    <div style="position: relative;">
                        <select class="zhipu-model-select" style="${selectStyle}">
                            ${zhipuModels.map((m) => `<option value="${m.value}" style="background: rgba(0, 0, 0, 0.9); color: white;" ${currentZhipuModel === m.value ? "selected" : ""}>${m.label}</option>`).join("")}
                            <option value="custom" style="background: rgba(0, 0, 0, 0.9); color: white;" ${isZhipuCustomModel ? "selected" : ""}>\u81EA\u5B9A\u4E49\u6A21\u578B</option>
                        </select>
                        <span style="position: absolute; right: 10px; top: 50%; transform: translateY(-50%); pointer-events: none; color: rgba(255, 255, 255, 0.5);">\u25BC</span>
                    </div>
                    <input type="text" class="zhipu-model-input" value="${isZhipuCustomModel ? currentZhipuModel : ""}" placeholder="\u8F93\u5165\u81EA\u5B9A\u4E49\u6A21\u578B\u540D\u79F0"
                        style="${inputStyle} margin-top: 10px; display: ${isZhipuCustomModel ? "block" : "none"};">
                    <div style="color: rgba(255, 255, 255, 0.5); font-size: 11px; margin-top: 10px; line-height: 1.7;">
                        <div>\u65E0\u8D44\u6E90\u5305\u65F6\u81EA\u52A8\u6309\u76EE\u5F55\u4EF7\u6263\u667A\u8C31\u7684\u8D26\u6237\u4F59\u989D</div>
                        <div style="margin-top: 6px;">\u63A8\u8350\u7279\u60E0\u4E13\u533A\u7684\u8FD9\u4E24\u4E2A\u5957\u9910</div>
                        <div>GLM-4.6V-FlashX\uFF1A2.9 \u5143 / 1000 \u4E07 token</div>
                        <div>GLM-4.6V\uFF1A5.9 \u5143 / 1000 \u4E07 token</div>
                        <div style="margin-top: 6px;">\u8FD9\u662F\u6211\u5728 2026 \u5E74 3 \u6708 12 \u65E5\u770B\u5230\u7684\u6D3B\u52A8\u63A8\u8350\uFF0C\u6D3B\u52A8\u53EF\u80FD\u53D8\u5316\u3002</div>
                        <div>\u5982\u53D8\u5316\u8BF7\u81EA\u884C\u67E5\u9605\u667A\u8C31\u5B98\u65B9\u6587\u6863\uFF0C\u9009\u62E9\u65B0\u7684\u6A21\u578B\u6216\u4F18\u60E0\u5957\u9910\u3002</div>
                    </div>
                </div>

                <!-- \u81EA\u52A8\u70B9\u8D5E\u9009\u9879 -->
                <div style="margin-bottom: 15px; padding: 10px; background: rgba(255, 255, 255, 0.05); border-radius: 6px;">
                    <label style="display: flex; align-items: center; cursor: pointer; color: white; font-size: 13px;">
                        <input type="checkbox" class="auto-like-checkbox" ${autoLikeEnabled ? "checked" : ""} style="margin-right: 8px; transform: scale(1.2);">
                        AI\u5224\u5B9A\u4E3A\u559C\u6B22\u7684\u5185\u5BB9\u5C06\u81EA\u52A8\u70B9\u8D5E\uFF08Z\u952E\uFF09
                    </label>
                    <div style="color: rgba(255, 255, 255, 0.5); font-size: 11px; margin-top: 5px; margin-left: 24px;">
                        \u5E2E\u52A9\u6296\u97F3\u7B97\u6CD5\u4E86\u89E3\u4F60\u559C\u6B22\u6B64\u7C7B\u5185\u5BB9
                    </div>
                </div>
            `;
      const dialog = UIFactory.createDialog("ai-preference-dialog", "\u8BBE\u7F6EAI\u559C\u597D", content, () => {
        const contentInput = dialog.querySelector(".ai-content-input");
        const providerSelect2 = dialog.querySelector(".ai-provider-select");
        const autoLikeCheckbox = dialog.querySelector(".auto-like-checkbox");
        const contentValue = contentInput.value.trim();
        const providerValue = providerSelect2.value;
        if (!contentValue) {
          alert("\u8BF7\u8F93\u5165\u60F3\u770B\u7684\u5185\u5BB9");
          return false;
        }
        if (providerValue === "zhipu") {
          const apiKeyInput = dialog.querySelector(".zhipu-apikey-input");
          const zhipuModelSelect2 = dialog.querySelector(".zhipu-model-select");
          const zhipuModelInput2 = dialog.querySelector(".zhipu-model-input");
          const apiKey = apiKeyInput.value.trim();
          if (!apiKey) {
            alert("\u8BF7\u8F93\u5165\u667A\u8C31 API Key\n\n\u{1F449} \u524D\u5F80\u667A\u8C31\u5F00\u653E\u5E73\u53F0\u514D\u8D39\u6CE8\u518C\u83B7\u53D6");
            UIFactory.showZhipuGuideDialog();
            return false;
          }
          let zhipuModel = zhipuModelSelect2.value === "custom" ? zhipuModelInput2.value.trim() : zhipuModelSelect2.value;
          if (!zhipuModel) {
            alert("\u8BF7\u9009\u62E9\u6216\u8F93\u5165\u6A21\u578B\u540D\u79F0");
            return false;
          }
          this.config.saveZhipuApiKey(apiKey);
          this.config.saveZhipuModel(zhipuModel);
        } else {
          const ollamaModelSelect2 = dialog.querySelector(".ollama-model-select");
          const ollamaModelInput2 = dialog.querySelector(".ollama-model-input");
          let ollamaModel = ollamaModelSelect2.value === "custom" ? ollamaModelInput2.value.trim() : ollamaModelSelect2.value;
          if (!ollamaModel) {
            alert("\u8BF7\u9009\u62E9\u6216\u8F93\u5165\u6A21\u578B\u540D\u79F0");
            return false;
          }
          this.config.saveAiModel(ollamaModel);
        }
        this.config.saveAiContent(contentValue);
        this.config.saveAiProvider(providerValue);
        this.config.saveAutoLikeSetting(autoLikeCheckbox.checked);
        const providerName = providerValue === "zhipu" ? "\u667A\u8C31AI" : "Ollama";
        this.notificationManager.showMessage(`\u{1F916} AI\u559C\u597D: \u5DF2\u5207\u6362\u5230 ${providerName}`);
        return true;
      });
      if (!dialog)
        return;
      const providerSelect = dialog.querySelector(".ai-provider-select");
      const ollamaSection = dialog.querySelector(".ollama-config-section");
      const zhipuSection = dialog.querySelector(".zhipu-config-section");
      providerSelect.addEventListener("change", (e) => {
        const isZhipu = e.target.value === "zhipu";
        ollamaSection.style.display = isZhipu ? "none" : "block";
        zhipuSection.style.display = isZhipu ? "block" : "none";
        if (isZhipu) {
          const apiKeyInput = dialog.querySelector(".zhipu-apikey-input");
          if (!apiKeyInput.value.trim()) {
            UIFactory.showZhipuGuideDialog();
          }
        }
      });
      const ollamaModelSelect = dialog.querySelector(".ollama-model-select");
      const ollamaModelInput = dialog.querySelector(".ollama-model-input");
      ollamaModelSelect.addEventListener("change", (e) => {
        ollamaModelInput.style.display = e.target.value === "custom" ? "block" : "none";
        if (e.target.value !== "custom")
          ollamaModelInput.value = "";
      });
      const zhipuModelSelect = dialog.querySelector(".zhipu-model-select");
      const zhipuModelInput = dialog.querySelector(".zhipu-model-input");
      zhipuModelSelect.addEventListener("change", (e) => {
        zhipuModelInput.style.display = e.target.value === "custom" ? "block" : "none";
        if (e.target.value !== "custom")
          zhipuModelInput.value = "";
      });
      const guideTrigger = dialog.querySelector(".zhipu-guide-trigger");
      if (guideTrigger) {
        guideTrigger.addEventListener("click", (e) => {
          e.stopPropagation();
          UIFactory.showZhipuGuideDialog();
        });
      }
      dialog.querySelector(".auto-like-checkbox").addEventListener("click", (e) => {
        e.stopPropagation();
      });
    }
    showKeywordDialog() {
      const blockConfig = this.config.get("blockKeywords");
      const scopeLabels = { name: "\u540D\u79F0", desc: "\u7B80\u4ECB", tags: "\u6807\u7B7E" };
      const globalScopes = {
        name: blockConfig.blockName,
        desc: blockConfig.blockDesc,
        tags: blockConfig.blockTags
      };
      const keywords = blockConfig.keywords;
      let tempKeywords = [...keywords];
      let tempKeywordScopes = Object.fromEntries(tempKeywords.map((keyword) => [
        keyword,
        this.config.normalizeKeywordScopes(blockConfig.keywordScopes[keyword])
      ]));
      const createDefaultKeywordScopes = () => this.config.getDefaultKeywordScopes();
      const updateList = () => {
        const container = document.querySelector(".keyword-list");
        if (!container)
          return;
        container.innerHTML = tempKeywords.length === 0 ? '<div style="color: rgba(255, 255, 255, 0.5); text-align: center;">\u6682\u65E0\u5173\u952E\u5B57</div>' : tempKeywords.map((keyword, index) => `
                        <div class="keyword-item" style="margin-bottom: 8px; padding: 10px; background: rgba(255, 255, 255, 0.05);
                               border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 6px;">
                            <div style="display: flex; align-items: center; gap: 10px;">
                                <span style="flex: 1; color: white; padding: 6px 10px; background: rgba(255, 255, 255, 0.08);
                                       border-radius: 4px;">${UIFactory.escapeHtml(keyword)}</span>
                                <button data-index="${index}" class="delete-keyword" style="padding: 5px 10px; background: #ff4757;
                                        color: white; border: none; border-radius: 4px; cursor: pointer;">\u5220\u9664</button>
                            </div>
                            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; margin-top: 8px;
                                   padding-left: 2px; color: rgba(255, 255, 255, 0.78); font-size: 12px;">
                                ${Object.entries(scopeLabels).map(([scope, label]) => `
                                    <label style="display: inline-flex; align-items: center;
                                           ${globalScopes[scope] ? "cursor: pointer;" : "opacity: 0.6; cursor: not-allowed;"}">
                                        <input type="checkbox" data-index="${index}" data-scope="${scope}"
                                               class="keyword-scope-checkbox" ${tempKeywordScopes[keyword][scope] ? "checked" : ""}
                                               ${globalScopes[scope] ? "" : "disabled"} style="margin-right: 4px;">
                                        ${label}${globalScopes[scope] ? "" : "\uFF08\u5168\u5C40\u5DF2\u5173\u95ED\uFF09"}
                                    </label>
                                `).join("")}
                            </div>
                        </div>
                    `).reverse().join("");
        container.onclick = (e) => {
          if (e.target.classList.contains("delete-keyword")) {
            e.stopPropagation();
            const index = parseInt(e.target.dataset.index);
            const keyword = tempKeywords[index];
            delete tempKeywordScopes[keyword];
            tempKeywords.splice(index, 1);
            updateList();
          }
        };
        container.onchange = (e) => {
          if (e.target.classList.contains("keyword-scope-checkbox")) {
            e.stopPropagation();
            const index = parseInt(e.target.dataset.index);
            const keyword = tempKeywords[index];
            if (tempKeywordScopes[keyword]) {
              tempKeywordScopes[keyword][e.target.dataset.scope] = e.target.checked;
            }
          }
        };
      };
      const pressREnabled = this.config.get("blockKeywords").pressR;
      const blockAIGeneratedEnabled = this.config.get("blockKeywords").blockAIGenerated;
      const blockAIContainedEnabled = this.config.get("blockKeywords").blockAIContained;
      const blockShoppingEnabled = this.config.get("blockKeywords").blockShopping;
      const blockAIDeclaredEnabled = this.config.get("blockKeywords").blockAIDeclared;
      const blockPersonalOpinionEnabled = this.config.get("blockKeywords").blockPersonalOpinion;
      const blockFictionalEnabled = this.config.get("blockKeywords").blockFictional;
      const content = `
                <div style="color: rgba(255, 255, 255, 0.7); margin-bottom: 15px; font-size: 12px;">
                    \u547D\u4E2D\u5173\u952E\u5B57\u6216\u5DF2\u542F\u7528\u7684\u5B98\u65B9\u6807\u8BC6\u89C4\u5219\u65F6\uFF0C\u6309\u4E0B\u65B9\u8BBE\u7F6E\u6807\u8BB0\u201C\u4E0D\u611F\u5174\u8DA3\u201D\u6216\u8DF3\u8FC7
                </div>

                <div style="margin-bottom: 15px; padding: 10px; background: rgba(255, 255, 255, 0.05); border-radius: 6px;">
                    <label style="display: flex; align-items: center; cursor: pointer; color: white; font-size: 13px;">
                        <input type="checkbox" class="press-r-checkbox" ${pressREnabled ? "checked" : ""}
                               style="margin-right: 8px; transform: scale(1.2);">
                        \u8DF3\u8FC7\u65F6\u81EA\u52A8\u6309R\u952E\uFF08\u4E0D\u611F\u5174\u8DA3\uFF09
                    </label>
                    <div style="color: rgba(255, 255, 255, 0.5); font-size: 11px; margin-top: 5px; margin-left: 24px;">
                        \u52FE\u9009\uFF1A\u544A\u8BC9\u6296\u97F3\u4F60\u4E0D\u559C\u6B22\uFF0C\u4F18\u5316\u63A8\u8350\u7B97\u6CD5<br>
                        \u4E0D\u52FE\uFF1A\u4EC5\u8DF3\u5230\u4E0B\u4E00\u4E2A\u89C6\u9891
                    </div>
                </div>

                <div style="margin-bottom: 15px; padding: 10px; background: rgba(255, 255, 255, 0.05); border-radius: 6px;">
                    <div style="color: rgba(255, 255, 255, 0.7); font-size: 12px; margin-bottom: 8px;">\u4F5C\u8005\u58F0\u660E\uFF1A</div>
                    <label style="display: flex; align-items: center; cursor: pointer; color: white; font-size: 13px; margin-bottom: 6px;">
                        <input type="checkbox" class="block-personal-opinion-checkbox" ${blockPersonalOpinionEnabled ? "checked" : ""}
                               style="margin-right: 8px; transform: scale(1.2);">
                        \u4E2A\u4EBA\u89C2\u70B9\uFF0C\u4EC5\u4F9B\u53C2\u8003
                    </label>
                    <label style="display: flex; align-items: center; cursor: pointer; color: white; font-size: 13px; margin-bottom: 6px;">
                        <input type="checkbox" class="block-fictional-checkbox" ${blockFictionalEnabled ? "checked" : ""}
                               style="margin-right: 8px; transform: scale(1.2);">
                        \u865A\u6784\u6F14\u7ECE\uFF0C\u4EC5\u4F9B\u5A31\u4E50
                    </label>
                    <label style="display: flex; align-items: center; cursor: pointer; color: white; font-size: 13px;">
                        <input type="checkbox" class="block-ai-declared-checkbox" ${blockAIDeclaredEnabled ? "checked" : ""}
                               style="margin-right: 8px; transform: scale(1.2);">
                        \u5185\u5BB9\u7531 AI \u751F\u6210
                    </label>
                </div>

                <div style="margin-bottom: 15px; padding: 10px; background: rgba(255, 255, 255, 0.05); border-radius: 6px;">
                    <div style="color: rgba(255, 255, 255, 0.7); font-size: 12px; margin-bottom: 8px;">\u5E73\u53F0\u63D0\u793A\uFF1A</div>
                    <label style="display: flex; align-items: center; cursor: pointer; color: white; font-size: 13px; margin-bottom: 6px;">
                        <input type="checkbox" class="block-ai-generated-checkbox" ${blockAIGeneratedEnabled ? "checked" : ""}
                               style="margin-right: 8px; transform: scale(1.2);">
                        \u7591\u4F3C\u4F7F\u7528\u4E86 AI \u751F\u6210\u6280\u672F\uFF0C\u8BF7\u8C28\u614E\u7504\u522B
                    </label>
                    <label style="display: flex; align-items: center; cursor: pointer; color: white; font-size: 13px;">
                        <input type="checkbox" class="block-ai-contained-checkbox" ${blockAIContainedEnabled ? "checked" : ""}
                               style="margin-right: 8px; transform: scale(1.2);">
                        \u4F5C\u54C1\u542B AI \u751F\u6210\u5185\u5BB9
                    </label>
                    <label style="display: flex; align-items: center; cursor: pointer; color: white; font-size: 13px;">
                        <input type="checkbox" class="block-shopping-checkbox" ${blockShoppingEnabled ? "checked" : ""}
                               style="margin-right: 8px; transform: scale(1.2);">
                        \u8D2D\u7269\u6807\u7B7E
                    </label>
                </div>

                <div style="margin-bottom: 15px; padding: 10px; background: rgba(255, 255, 255, 0.05); border-radius: 6px;">
                    <div style="color: rgba(255, 255, 255, 0.7); font-size: 12px; margin-bottom: 8px;">\u5168\u5C40\u5173\u952E\u5B57\u68C0\u6D4B\u8303\u56F4</div>
                    <div style="display: flex; flex-wrap: wrap; gap: 8px 14px; color: white; font-size: 13px;">
                        ${Object.entries(scopeLabels).map(([scope, label]) => `
                            <label style="display: inline-flex; align-items: center; cursor: pointer;">
                                <input type="checkbox" class="global-keyword-scope-checkbox" data-scope="${scope}"
                                       ${globalScopes[scope] ? "checked" : ""} style="margin-right: 4px;">
                                ${label}
                            </label>
                        `).join("")}
                    </div>
                    <div style="margin-top: 8px; color: rgba(255, 255, 255, 0.7); font-size: 12px;">
                        \u5173\u95ED\u67D0\u4E2A\u8303\u56F4\u540E\uFF0C\u6240\u6709\u5173\u952E\u5B57\u5728\u8BE5\u8303\u56F4\u5185\u6682\u505C\u68C0\u6D4B\uFF0C\u539F\u6709\u52FE\u9009\u4F1A\u4FDD\u7559\u3002
                    </div>
                </div>

                <div style="display: flex; gap: 10px; margin-bottom: 10px;">
                    <input type="text" class="keyword-input" placeholder="\u8F93\u5165\u65B0\u5173\u952E\u5B57"
                        style="flex: 1; padding: 8px; background: rgba(255, 255, 255, 0.1);
                               color: white; border: 1px solid rgba(255, 255, 255, 0.3); border-radius: 4px;">
                    <button class="add-keyword" style="padding: 8px 15px; background: #00d639;
                            color: white; border: none; border-radius: 4px; cursor: pointer;">\u6DFB\u52A0</button>
                </div>

                <div class="keyword-list" style="margin-bottom: 15px; max-height: 200px; overflow-y: auto;"></div>
            `;
      const dialog = UIFactory.createDialog("keyword-setting-dialog", "\u5185\u5BB9\u5C4F\u853D\u8BBE\u7F6E", content, () => {
        const pressRCheckbox = dialog.querySelector(".press-r-checkbox");
        const blockAIGeneratedCheckbox = dialog.querySelector(".block-ai-generated-checkbox");
        const blockAIContainedCheckbox = dialog.querySelector(".block-ai-contained-checkbox");
        const blockShoppingCheckbox = dialog.querySelector(".block-shopping-checkbox");
        const blockAIDeclaredCheckbox = dialog.querySelector(".block-ai-declared-checkbox");
        const blockPersonalOpinionCheckbox = dialog.querySelector(".block-personal-opinion-checkbox");
        const blockFictionalCheckbox = dialog.querySelector(".block-fictional-checkbox");
        this.config.saveKeywords(tempKeywords, tempKeywordScopes);
        this.config.saveBlockNameSetting(globalScopes.name);
        this.config.saveBlockDescSetting(globalScopes.desc);
        this.config.saveBlockTagsSetting(globalScopes.tags);
        this.config.savePressRSetting(pressRCheckbox.checked);
        this.config.saveBlockAIGeneratedSetting(blockAIGeneratedCheckbox.checked);
        this.config.saveBlockAIContainedSetting(blockAIContainedCheckbox.checked);
        this.config.saveBlockShoppingSetting(blockShoppingCheckbox.checked);
        this.config.saveBlockAIDeclaredSetting(blockAIDeclaredCheckbox.checked);
        this.config.saveBlockPersonalOpinionSetting(blockPersonalOpinionCheckbox.checked);
        this.config.saveBlockFictionalSetting(blockFictionalCheckbox.checked);
        this.notificationManager.showMessage("\u{1F6AB} \u5185\u5BB9\u5C4F\u853D: \u8BBE\u7F6E\u5DF2\u66F4\u65B0");
        return true;
      });
      dialog.style.maxHeight = "85vh";
      dialog.style.overflowY = "auto";
      dialog.style.boxSizing = "border-box";
      for (const checkbox of dialog.querySelectorAll(".global-keyword-scope-checkbox")) {
        checkbox.addEventListener("click", (e) => e.stopPropagation());
        checkbox.addEventListener("change", () => {
          globalScopes[checkbox.dataset.scope] = checkbox.checked;
          updateList();
        });
      }
      const addKeyword = () => {
        const input = dialog.querySelector(".keyword-input");
        const keyword = input.value.trim();
        if (keyword && !tempKeywords.includes(keyword)) {
          tempKeywords.push(keyword);
          tempKeywordScopes[keyword] = createDefaultKeywordScopes();
          updateList();
          dialog.querySelector(".keyword-list").scrollTop = 0;
          input.value = "";
        }
      };
      dialog.querySelector(".add-keyword").addEventListener("click", (e) => {
        e.stopPropagation();
        addKeyword();
      });
      dialog.querySelector(".keyword-input").addEventListener("keypress", (e) => {
        if (e.key === "Enter") {
          e.stopPropagation();
          addKeyword();
        }
      });
      dialog.querySelector(".keyword-input").addEventListener("click", (e) => {
        e.stopPropagation();
      });
      dialog.querySelector(".press-r-checkbox").addEventListener("click", (e) => {
        e.stopPropagation();
      });
      dialog.querySelector(".block-ai-generated-checkbox").addEventListener("click", (e) => {
        e.stopPropagation();
      });
      dialog.querySelector(".block-ai-contained-checkbox").addEventListener("click", (e) => {
        e.stopPropagation();
      });
      dialog.querySelector(".block-ai-declared-checkbox").addEventListener("click", (e) => {
        e.stopPropagation();
      });
      dialog.querySelector(".block-personal-opinion-checkbox").addEventListener("click", (e) => {
        e.stopPropagation();
      });
      dialog.querySelector(".block-fictional-checkbox").addEventListener("click", (e) => {
        e.stopPropagation();
      });
      updateList();
    }
    showResolutionDialog() {
      const currentResolution = this.config.get("onlyResolution").resolution;
      const resolutions = ["4K", "2K", "1080P", "720P", "540P"];
      const content = `
                <div style="margin-bottom: 15px;">
                    <label style="color: rgba(255, 255, 255, 0.7); font-size: 12px; display: block; margin-bottom: 5px;">
                        \u9009\u62E9\u8981\u7B5B\u9009\u7684\u5206\u8FA8\u7387
                    </label>
                    <div style="position: relative;">
                        <select class="resolution-select"
                            style="width: 100%; padding: 8px; background: rgba(255, 255, 255, 0.1);
                                   color: white; border: 1px solid rgba(255, 255, 255, 0.3); border-radius: 4px;
                                   appearance: none; cursor: pointer;">
                            ${resolutions.map(
        (res) => `<option value="${res}" style="background: rgba(0, 0, 0, 0.9); color: white;" ${currentResolution === res ? "selected" : ""}>${res}</option>`
      ).join("")}
                        </select>
                        <span style="position: absolute; right: 10px; top: 50%; transform: translateY(-50%);
                                   pointer-events: none; color: rgba(255, 255, 255, 0.5);">\u25BC</span>
                    </div>
                </div>

                <div style="color: rgba(255, 255, 255, 0.5); font-size: 11px; margin-bottom: 10px;">
                    \u63D0\u793A\uFF1A\u53EA\u64AD\u653E\u5305\u542B\u6240\u9009\u5206\u8FA8\u7387\u5173\u952E\u5B57\u7684\u89C6\u9891\uFF0C\u6CA1\u6709\u627E\u5230\u5219\u81EA\u52A8\u8DF3\u8FC7
                </div>
            `;
      const dialog = UIFactory.createDialog("resolution-dialog", "\u5206\u8FA8\u7387\u7B5B\u9009\u8BBE\u7F6E", content, () => {
        const resolutionSelect = dialog.querySelector(".resolution-select");
        const resolution = resolutionSelect.value;
        this.config.saveTargetResolution(resolution);
        this.updateResolutionText();
        this.notificationManager.showMessage(`\u2699\uFE0F \u5206\u8FA8\u7387\u7B5B\u9009: \u5DF2\u8BBE\u4E3A ${resolution}`);
        return true;
      });
    }
  };

  // src/ai/AIDetector.js
  var AIDetector = class {
    constructor(videoController, config) {
      this.videoController = videoController;
      this.config = config;
      this.API_URL = "http://localhost:11434/api/generate";
      this.checkSchedule = [0, 1e3, 2500, 4e3, 6e3, 8e3];
      this.requestEpoch = 0;
      this.reset();
    }
    reset() {
      this.cancel();
      this.currentCheckIndex = 0;
      this.checkResults = [];
      this.consecutiveYes = 0;
      this.consecutiveNo = 0;
      this.hasSkipped = false;
      this.stopChecking = false;
      this.hasLiked = false;
      this.isProcessing = false;
    }
    cancel() {
      this.requestEpoch++;
      this.stopChecking = true;
    }
    isCurrentRequest(epoch, videoKey) {
      return epoch === this.requestEpoch && !this.stopChecking && this.config.isEnabled("aiPreference") && videoKey === this.videoController.getCurrentVideoKey();
    }
    shouldCheck(videoPlayTime) {
      return !this.isProcessing && !this.stopChecking && !this.hasSkipped && this.currentCheckIndex < this.checkSchedule.length && videoPlayTime >= this.checkSchedule[this.currentCheckIndex];
    }
    async processVideo(videoEl, container = null) {
      if (this.isProcessing || this.stopChecking || this.hasSkipped)
        return;
      this.isProcessing = true;
      const epoch = this.requestEpoch;
      const videoKey = this.videoController.getCurrentVideoKey();
      try {
        const base64Image = await this.captureFrame(videoEl, container);
        if (!this.isCurrentRequest(epoch, videoKey))
          return;
        if (!base64Image) {
          console.log("\u3010AI\u68C0\u6D4B\u3011\u622A\u56FE\u4E3A\u7A7A\uFF0C\u7B49\u5F85\u4E0B\u4E00\u8F6E\u91CD\u8BD5");
          return;
        }
        const aiResponse = await this.callAI(base64Image);
        if (!this.isCurrentRequest(epoch, videoKey))
          return;
        this.handleResponse(aiResponse);
        this.currentCheckIndex++;
      } catch (error) {
        if (!this.isCurrentRequest(epoch, videoKey))
          return;
        console.error("AI\u5224\u65AD\u529F\u80FD\u51FA\u9519:", error);
        const provider = this.config.get("aiPreference").provider;
        UIFactory.showErrorDialog(provider, this.extractErrorDetails(provider, error));
        this.config.setEnabled("aiPreference", false);
        UIManager.updateToggleButtons("ai-preference-button", false);
        this.stopChecking = true;
      } finally {
        if (epoch === this.requestEpoch) {
          this.isProcessing = false;
        }
      }
    }
    async captureFrame(videoEl, container = null) {
      if (!(videoEl == null ? void 0 : videoEl.videoWidth) || !(videoEl == null ? void 0 : videoEl.videoHeight)) {
        return await this.captureImageFrame(videoEl, container);
      }
      return this.captureVideoFrame(videoEl);
    }
    async captureVideoFrame(videoEl) {
      const canvas = document.createElement("canvas");
      const maxSize = 500;
      const aspectRatio = videoEl.videoWidth / videoEl.videoHeight;
      let targetWidth, targetHeight;
      if (videoEl.videoWidth > videoEl.videoHeight) {
        targetWidth = Math.min(videoEl.videoWidth, maxSize);
        targetHeight = Math.round(targetWidth / aspectRatio);
      } else {
        targetHeight = Math.min(videoEl.videoHeight, maxSize);
        targetWidth = Math.round(targetHeight * aspectRatio);
      }
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(videoEl, 0, 0, targetWidth, targetHeight);
      return canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
    }
    async captureImageFrame(videoEl, container = null) {
      var _a;
      container = container || ((_a = videoEl == null ? void 0 : videoEl.closest) == null ? void 0 : _a.call(videoEl, "[data-e2e='feed-active-video']"));
      if (!container)
        return null;
      const images = container.querySelectorAll('img[src*="aweme_images"]');
      if (!images.length)
        return null;
      const visibleImg = Array.from(images).find((img) => {
        const rect = img.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && rect.left >= -10;
      }) || images[0];
      if (!visibleImg.src)
        return null;
      try {
        const img = await this.loadImageCORS(visibleImg.src);
        const maxSize = 500;
        const aspectRatio = img.naturalWidth / img.naturalHeight;
        let targetWidth, targetHeight;
        if (img.naturalWidth > img.naturalHeight) {
          targetWidth = Math.min(img.naturalWidth, maxSize);
          targetHeight = Math.round(targetWidth / aspectRatio);
        } else {
          targetHeight = Math.min(img.naturalHeight, maxSize);
          targetWidth = Math.round(targetHeight * aspectRatio);
        }
        const canvas = document.createElement("canvas");
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        canvas.getContext("2d").drawImage(img, 0, 0, targetWidth, targetHeight);
        return canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
      } catch (e) {
        console.log("\u3010AI\u68C0\u6D4B\u3011\u56FE\u96C6\u622A\u56FE\u5931\u8D25:", e.message);
        return null;
      }
    }
    loadImageCORS(url) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("\u56FE\u7247\u52A0\u8F7D\u5931\u8D25(\u53EF\u80FDCORS\u53D7\u9650)"));
        img.src = url;
      });
    }
    // 根据服务商选择调用方式
    async callAI(base64Image) {
      const provider = this.config.get("aiPreference").provider;
      if (provider === "zhipu") {
        return await this.callZhipuAI(base64Image);
      } else {
        return await this.callOllamaAI(base64Image);
      }
    }
    // Ollama 本地 API 调用
    async callOllamaAI(base64Image) {
      var _a;
      const content = this.config.get("aiPreference").content;
      const model = this.config.get("aiPreference").model;
      const response = await fetch(this.API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          prompt: `\u8FD9\u662F${content}\u5417?\u56DE\u7B54\u300E\u662F\u300F\u6216\u8005\u300E\u4E0D\u662F\u300F,\u4E0D\u8981\u8BF4\u4EFB\u4F55\u591A\u4F59\u7684\u5B57\u7B26`,
          images: [base64Image],
          stream: false
        })
      });
      if (!response.ok) {
        throw new Error(`Ollama\u8BF7\u6C42\u5931\u8D25: ${response.status}`);
      }
      const result = await response.json();
      return (_a = result.response) == null ? void 0 : _a.trim();
    }
    // 智谱 API 调用
    async callZhipuAI(base64Image) {
      var _a, _b, _c, _d;
      const content = this.config.get("aiPreference").content;
      const zhipuModel = this.config.get("aiPreference").zhipuModel;
      const apiKey = this.config.get("aiPreference").zhipuApiKey;
      if (!apiKey) {
        throw new Error("\u667A\u8C31 API Key \u672A\u914D\u7F6E");
      }
      const response = await fetch("https://open.bigmodel.cn/api/paas/v4/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: zhipuModel,
          messages: [{
            role: "user",
            content: [
              { type: "text", text: `\u8FD9\u662F${content}\u5417?\u56DE\u7B54\u300E\u662F\u300F\u6216\u8005\u300E\u4E0D\u662F\u300F,\u4E0D\u8981\u8BF4\u4EFB\u4F55\u591A\u4F59\u7684\u5B57\u7B26` },
              { type: "image_url", image_url: { url: base64Image } }
            ]
          }],
          stream: false
        })
      });
      if (!response.ok) {
        const errorText = await response.text();
        let errorData = null;
        try {
          errorData = JSON.parse(errorText);
        } catch (_) {
          errorData = null;
        }
        const apiError = errorData == null ? void 0 : errorData.error;
        const error = new Error(`\u667A\u8C31\u8BF7\u6C42\u5931\u8D25: ${response.status}${(apiError == null ? void 0 : apiError.code) ? ` (${apiError.code})` : ""} - ${(apiError == null ? void 0 : apiError.message) || errorText}`);
        error.provider = "zhipu";
        error.status = response.status;
        error.apiCode = (apiError == null ? void 0 : apiError.code) || "";
        error.apiMessage = (apiError == null ? void 0 : apiError.message) || "";
        error.rawResponse = errorText;
        throw error;
      }
      const result = await response.json();
      let answer = ((_d = (_c = (_b = (_a = result.choices) == null ? void 0 : _a[0]) == null ? void 0 : _b.message) == null ? void 0 : _c.content) == null ? void 0 : _d.trim()) || "";
      answer = answer.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
      return answer;
    }
    extractErrorDetails(provider, error) {
      if (provider === "zhipu") {
        return {
          status: (error == null ? void 0 : error.status) || "",
          code: (error == null ? void 0 : error.apiCode) || "",
          message: (error == null ? void 0 : error.apiMessage) || (error == null ? void 0 : error.message) || "\u672A\u77E5\u9519\u8BEF",
          rawResponse: (error == null ? void 0 : error.rawResponse) || ""
        };
      }
      return {
        message: (error == null ? void 0 : error.message) || "\u672A\u77E5\u9519\u8BEF"
      };
    }
    handleResponse(aiResponse) {
      const content = this.config.get("aiPreference").content;
      this.checkResults.push(aiResponse);
      console.log(`AI\u68C0\u6D4B\u7ED3\u679C[${this.checkResults.length}]\uFF1A${aiResponse}`);
      if (aiResponse === "\u662F") {
        this.consecutiveYes++;
        this.consecutiveNo = 0;
      } else {
        this.consecutiveYes = 0;
        this.consecutiveNo++;
      }
      if (this.consecutiveNo >= 1) {
        this.hasSkipped = true;
        this.stopChecking = true;
        this.videoController.skip(`\u{1F916} AI\u7B5B\u9009: \u975E'${content}'`);
      } else if (this.consecutiveYes >= 2) {
        console.log(`\u3010\u505C\u6B62\u68C0\u6D4B\u3011\u8FDE\u7EED2\u6B21\u5224\u5B9A\u4E3A${content}\uFF0C\u5B89\u5FC3\u89C2\u770B`);
        this.stopChecking = true;
        const autoLikeEnabled = this.config.get("aiPreference").autoLike;
        if (!this.hasLiked && autoLikeEnabled) {
          this.videoController.like();
          this.hasLiked = true;
        } else if (!autoLikeEnabled) {
          console.log("\u3010\u81EA\u52A8\u70B9\u8D5E\u3011\u529F\u80FD\u5DF2\u5173\u95ED\uFF0C\u8DF3\u8FC7\u70B9\u8D5E");
        }
      }
    }
  };

  // src/core/VideoDetectionStrategies.js
  var OFFICIAL_CONTENT_RULES = [
    { key: "blockPersonalOpinion", text: "\u4E2A\u4EBA\u89C2\u70B9\uFF0C\u4EC5\u4F9B\u53C2\u8003", reason: "\u4E2A\u4EBA\u89C2\u70B9\u5185\u5BB9" },
    { key: "blockFictional", text: "\u865A\u6784\u6F14\u7ECE\uFF0C\u4EC5\u4F9B\u5A31\u4E50", reason: "\u865A\u6784\u6F14\u7ECE\u5185\u5BB9" },
    { key: "blockAIGenerated", text: "\u7591\u4F3C\u4F7F\u7528\u4E86AI\u751F\u6210\u6280\u672F\uFF0C\u8BF7\u8C28\u614E\u7504\u522B", reason: "\u7591\u4F3C AI \u751F\u6210\u5185\u5BB9" },
    { key: "blockAIContained", text: "\u4F5C\u54C1\u542BAI\u751F\u6210\u5185\u5BB9", reason: "\u4F5C\u54C1\u542B AI \u751F\u6210\u5185\u5BB9" },
    { key: "blockAIDeclared", text: "\u5185\u5BB9\u7531AI\u751F\u6210", reason: "\u4F5C\u8005\u58F0\u660E\u7684 AI \u751F\u6210\u5185\u5BB9" },
    { key: "blockShopping", selector: SELECTORS.shoppingAnchor, reason: "\u8D2D\u7269\u6807\u7B7E" }
  ];
  var VideoDetectionStrategies = class {
    constructor(config, videoController, notificationManager, statsTracker = null) {
      this.config = config;
      this.videoController = videoController;
      this.notificationManager = notificationManager;
      this.statsTracker = statsTracker;
      this.resolutionSkipped = false;
      this.officialContentHandled = false;
    }
    reset() {
      this.resolutionSkipped = false;
      this.officialContentHandled = false;
    }
    checkOfficialContent(container) {
      if (this.officialContentHandled)
        return true;
      if (!this.config.isEnabled("blockKeywords"))
        return false;
      const blockConfig = this.config.get("blockKeywords");
      if (!OFFICIAL_CONTENT_RULES.some((rule) => blockConfig[rule.key]))
        return false;
      const labels = Array.from(container.querySelectorAll(SELECTORS.officialContentIndicator)).map((element) => element.textContent.replace(/\s+/g, "").replace(/^作者声明：/, ""));
      const matchedRule = OFFICIAL_CONTENT_RULES.find((rule) => blockConfig[rule.key] && (rule.selector ? container.querySelector(rule.selector) : labels.includes(rule.text)));
      if (!matchedRule)
        return false;
      this.officialContentHandled = true;
      if (blockConfig.pressR) {
        this.videoController.pressR(`\u5185\u5BB9\u5C4F\u853D\uFF08${matchedRule.reason}\uFF09`);
      } else {
        this.videoController.skip(`\u{1F6AB} \u5185\u5BB9\u5C4F\u853D\uFF1A${matchedRule.reason}`);
      }
      return true;
    }
    checkAd(container) {
      if (!this.config.isEnabled("skipAd"))
        return false;
      const adIndicator = container.querySelector(SELECTORS.adIndicator);
      if (adIndicator) {
        this.videoController.skip("\u23ED\uFE0F \u81EA\u52A8\u8DF3\u8FC7: \u5E7F\u544A\u89C6\u9891");
        if (this.statsTracker) {
          this.statsTracker.inc("skipAdCount", 1);
        }
        return true;
      }
      return false;
    }
    checkBlockedAccount(container) {
      if (!this.config.isEnabled("blockKeywords"))
        return false;
      const blockConfig = this.config.get("blockKeywords");
      const keywords = blockConfig.keywords;
      const pressREnabled = blockConfig.pressR;
      const blockName = blockConfig.blockName;
      const blockDesc = blockConfig.blockDesc;
      const blockTags = blockConfig.blockTags;
      if (!blockName && !blockDesc && !blockTags)
        return false;
      let matchedKeyword = null;
      let matchType = "";
      if (blockName && !matchedKeyword) {
        const accountEl = container.querySelector(SELECTORS.accountName);
        const accountName = accountEl == null ? void 0 : accountEl.textContent.trim().toLowerCase();
        if (accountName) {
          matchedKeyword = keywords.find((kw) => accountName.includes(kw.toLowerCase()) && this.config.isKeywordScopeEnabled(kw, "name"));
          if (matchedKeyword)
            matchType = "\u540D\u79F0";
        }
      }
      if (blockDesc && !matchedKeyword) {
        const descEl = container.querySelector(SELECTORS.videoDesc);
        if (descEl) {
          const descText = descEl.textContent.replace(/#\S+/g, "").trim().toLowerCase();
          if (descText) {
            matchedKeyword = keywords.find((kw) => descText.includes(kw.toLowerCase()) && this.config.isKeywordScopeEnabled(kw, "desc"));
            if (matchedKeyword)
              matchType = "\u7B80\u4ECB";
          }
        }
      }
      if (blockTags && !matchedKeyword) {
        const descEl = container.querySelector(SELECTORS.videoDesc);
        if (descEl) {
          const tags = descEl.textContent.match(/#\S+/g) || [];
          const tagsText = tags.join(" ").toLowerCase();
          if (tagsText) {
            matchedKeyword = keywords.find((kw) => tagsText.includes(kw.toLowerCase()) && this.config.isKeywordScopeEnabled(kw, "tags"));
            if (matchedKeyword)
              matchType = "\u6807\u7B7E";
          }
        }
      }
      if (matchedKeyword) {
        if (this.statsTracker) {
          this.statsTracker.inc("blockKeywordCount", 1);
        }
        if (pressREnabled) {
          this.videoController.pressR();
        } else {
          this.videoController.skip(`\u{1F6AB} \u5C4F\u853D${matchType}: \u5173\u952E\u5B57"${matchedKeyword}"`);
        }
        return true;
      }
      return false;
    }
    checkResolution(container) {
      if (!this.config.isEnabled("autoHighRes") && !this.config.isEnabled("onlyResolution"))
        return false;
      const priorityOrder = ["4K", "2K", "1080P", "720P", "540P", "\u667A\u80FD"];
      const options = Array.from(container.querySelectorAll(SELECTORS.resolutionOptions)).map((el) => {
        const text = el.textContent.trim().toUpperCase();
        return {
          element: el,
          text,
          priority: priorityOrder.findIndex((p) => text.includes(p))
        };
      }).filter((opt) => opt.priority !== -1).sort((a, b) => a.priority - b.priority);
      if (this.config.isEnabled("onlyResolution")) {
        const targetResolution = this.config.get("onlyResolution").resolution.toUpperCase();
        const hasTarget = options.some((opt) => opt.text.includes(targetResolution));
        if (!hasTarget) {
          if (!this.resolutionSkipped) {
            this.videoController.skip(`\u{1F4FA} \u5206\u8FA8\u7387\u7B5B\u9009\uFF1A\u975E ${targetResolution} \u5206\u8FA8\u7387`);
            this.resolutionSkipped = true;
          }
          return true;
        }
        const targetOption = options.find((opt) => opt.text.includes(targetResolution));
        if (targetOption && !targetOption.element.classList.contains("selected")) {
          targetOption.element.click();
          this.notificationManager.showMessage(`\u{1F4FA} \u5206\u8FA8\u7387: \u5DF2\u5207\u6362\u81F3 ${targetResolution}`);
          return true;
        }
        return false;
      }
      if (this.config.isEnabled("autoHighRes")) {
        if (options.length > 0 && !options[0].element.classList.contains("selected")) {
          const bestOption = options[0];
          bestOption.element.click();
          const resolutionText = bestOption.element.textContent.trim();
          this.notificationManager.showMessage(`\u{1F4FA} \u5206\u8FA8\u7387: \u5DF2\u5207\u6362\u81F3\u6700\u9AD8\u6863 ${resolutionText}`);
          if (bestOption.text.includes("4K")) {
            this.config.setEnabled("autoHighRes", false);
            UIManager.updateToggleButtons("auto-high-resolution-button", false);
            this.notificationManager.showMessage("\u{1F4FA} \u5206\u8FA8\u7387: \u5DF2\u9501\u5B9A4K\uFF0C\u81EA\u52A8\u5207\u6362\u5DF2\u5173\u95ED");
          }
          return true;
        }
      }
      return false;
    }
  };

  // src/app/DouyinEnhancer.js
  var DouyinEnhancer = class {
    constructor() {
      this.notificationManager = new NotificationManager();
      this.config = new ConfigManager();
      this.statsStore = new StatsStore({ directory: scriptData });
      this.statsTracker = new StatsTracker(this.statsStore, {
        flushIntervalMs: scriptData.active ? 1e4 : 2e3
      });
      scriptData.beforeConnect = () => this.statsTracker.flush();
      this.videoController = new VideoController(this.notificationManager, this.statsTracker);
      this.uiManager = new UIManager(this.config, this.videoController, this.notificationManager, this.statsTracker);
      this.aiDetector = new AIDetector(this.videoController, this.config);
      this.strategies = new VideoDetectionStrategies(this.config, this.videoController, this.notificationManager, this.statsTracker);
      this.lastVideoUrl = "";
      this.videoStartTime = 0;
      this.speedModeSkipped = false;
      this.lastSkippedLiveUrl = "";
      this.isCurrentlySkipping = false;
      this.currentLiveContainer = null;
      this.currentSpeedDuration = null;
      this.currentSpeedMode = this.config.get("speedMode").mode;
      this.lastTickTime = Date.now();
      this.seenVideoUrls = /* @__PURE__ */ new Set();
      this.init();
    }
    init() {
      this.injectStyles();
      this.statsTracker.init().catch((err) => {
        console.error("\u7EDF\u8BA1\u6A21\u5757\u521D\u59CB\u5316\u5931\u8D25:", err);
      });
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          this.statsTracker.flush().catch((err) => console.error("\u7EDF\u8BA1\u4FDD\u5B58\u5931\u8D25:", err));
        }
      });
      document.addEventListener("keydown", (e) => {
        if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.isContentEditable) {
          return;
        }
        if (e.key === "=") {
          const isEnabled = !this.config.isEnabled("skipLive");
          this.config.setEnabled("skipLive", isEnabled);
          UIManager.updateToggleButtons("skip-live-button", isEnabled);
          this.notificationManager.showMessage(`\u529F\u80FD\u5F00\u5173: \u8DF3\u8FC7\u76F4\u64AD\u5DF2 ${isEnabled ? "\u2705" : "\u274C"}`);
        }
      });
      document.addEventListener("douyin-speed-mode-updated", () => {
        this.assignSpeedModeDuration(false);
        this.speedModeSkipped = false;
        this.videoStartTime = Date.now();
      });
      setInterval(() => this.mainLoop(), 300);
    }
    shouldSkipCurrentPage() {
      return window.location.hostname === "live.douyin.com" || window.location.hostname === "www.douyin.com" && (window.location.pathname.startsWith("/root/live/") || window.location.pathname.startsWith("/follow/live") || window.location.pathname.startsWith("/video/") || window.location.pathname.startsWith("/lvdetail/"));
    }
    assignSpeedModeDuration(isNewVideo) {
      const speedConfig = this.config.get("speedMode");
      if (!this.config.isEnabled("speedMode")) {
        this.currentSpeedDuration = null;
        this.currentSpeedMode = speedConfig.mode;
        return;
      }
      if (speedConfig.mode === "random") {
        const min = Math.min(speedConfig.minSeconds, speedConfig.maxSeconds);
        const max = Math.max(speedConfig.minSeconds, speedConfig.maxSeconds);
        const randomValue = Math.floor(Math.random() * (max - min + 1)) + min;
        this.currentSpeedDuration = randomValue;
        this.currentSpeedMode = "random";
      } else {
        this.currentSpeedDuration = speedConfig.seconds;
        this.currentSpeedMode = "fixed";
      }
    }
    injectStyles() {
      const style = document.createElement("style");
      style.innerHTML = `
                /* \u53EA\u8BA9\u63D2\u4EF6\u81EA\u5DF1\u7684\u6309\u94AE\u5BB9\u5668\u6362\u884C\uFF0C\u907F\u514D\u6296\u97F3\u539F\u751F\u9690\u85CF\u6309\u94AE\u88AB\u6324\u51FA\u6765 */
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-group {
                    display: flex !important;
                    flex-wrap: wrap !important;
                    justify-content: flex-end !important;
                    align-items: center !important;
                    align-content: flex-end !important;
                    flex: 0 1 auto !important;
                    min-width: 0 !important;
                    max-width: 100% !important;
                    line-height: 0 !important;
                    font-size: 0 !important;
                    overflow: visible !important;
                    row-gap: 0 !important;
                    column-gap: 0 !important;
                }
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-group:empty {
                    display: none !important;
                }

                /* \u81EA\u5B9A\u4E49\u5DE5\u5177\u680F\u6309\u94AE\u4E0D\u518D\u590D\u7528\u539F\u751F\u81EA\u52A8\u8FDE\u64AD\u69FD\u4F4D\u6837\u5F0F\uFF0C\u907F\u514D\u65B0\u7248\u63A7\u5236\u680F\u7684\u56FA\u5B9A\u5BBD\u5EA6\u6324\u538B\u6587\u672C */
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-button {
                    display: inline-flex !important;
                    align-items: center;
                    align-self: center;
                    flex: 0 0 auto;
                    cursor: pointer !important;
                    pointer-events: auto !important;
                    user-select: none !important;
                    touch-action: manipulation !important;
                    font-size: 14px;
                    width: auto !important;
                    height: 22px !important;
                    min-width: max-content !important;
                    max-width: none !important;
                    margin: 0 !important;
                    vertical-align: middle;
                }
                .dy-enhancer-toolbar-button :is(.xgplayer-icon, .xgplayer-setting-label, .xgplayer-setting-title, .dy-enhancer-switch) {
                    pointer-events: auto !important;
                }
                .dy-enhancer-toolbar-button :is(.xgTips, .dyTips) {
                    pointer-events: none !important;
                }
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-info {
                    margin: 0 4px 0 0 !important;
                }
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-toggle {
                    margin: 0 4px 0 0 !important;
                    padding: 0 !important;
                }
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-button .xgplayer-icon {
                    display: inline-flex;
                    align-items: center;
                    height: 22px !important;
                }
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-toggle .xgplayer-icon {
                    padding: 0 !important;
                    margin: 0 !important;
                }
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-button .xgplayer-setting-label {
                    display: inline-flex;
                    align-items: center;
                    height: 22px !important;
                    min-height: 22px !important;
                    line-height: 22px !important;
                    gap: 6px;
                    white-space: nowrap;
                }
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-toggle .xgplayer-setting-label {
                    gap: 0;
                    padding: 0 !important;
                    margin: 0 !important;
                }
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-button .xgplayer-setting-title {
                    display: inline-flex;
                    align-items: center;
                    color: rgba(255, 255, 255, 0.9);
                    font-size: 14px;
                    min-height: 22px !important;
                    line-height: 22px !important;
                    margin-left: 0;
                    white-space: nowrap;
                }
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-toggle .xgplayer-setting-title {
                    padding: 0 !important;
                    margin: 0 !important;
                }
                .xg-right-grid .automatic-continuous,
                .xg-right-grid .immersive-switch,
                .xg-right-grid .xgplayer-playclarity-setting,
                .xg-right-grid .xgplayer-playback-setting {
                    margin: 0 2px 0 0 !important;
                    height: 22px !important;
                    min-height: 22px !important;
                    align-self: center !important;
                }
                .xg-right-grid .automatic-continuous {
                    margin-left: -8px !important;
                }
                .xg-right-grid .immersive-switch {
                    margin-left: -12px !important;
                }
                .xg-right-grid .xgplayer-playclarity-setting {
                    margin-left: -8px !important;
                }
                .xg-right-grid .xgplayer-playback-setting {
                    margin-left: 0 !important;
                }
                .xg-right-grid .automatic-continuous .xgplayer-setting-label,
                .xg-right-grid .immersive-switch .xgplayer-setting-label {
                    gap: 0 !important;
                }
                .xg-right-grid .automatic-continuous .xgplayer-setting-title,
                .xg-right-grid .immersive-switch .xgplayer-setting-title {
                    margin-left: 0 !important;
                }
                .xg-right-grid .automatic-continuous .xgplayer-icon,
                .xg-right-grid .immersive-switch .xgplayer-icon {
                    padding-left: 0 !important;
                    margin-left: 0 !important;
                }
                .xg-right-grid .xgplayer-playclarity-setting .btn,
                .xg-right-grid .xgplayer-playback-setting .xgplayer-setting-playbackRatio {
                    display: inline-flex !important;
                    align-items: center !important;
                    height: 22px !important;
                    min-height: 22px !important;
                    line-height: 22px !important;
                    padding-left: 0 !important;
                    padding-right: 2px !important;
                    margin: 0 !important;
                }
                .xg-right-grid .xgplayer-playclarity-setting .gear,
                .xg-right-grid .xgplayer-playclarity-setting .btnV2,
                .xg-right-grid .xgplayer-playback-setting .xgplayer-slider,
                .xg-right-grid .xgplayer-playback-setting .xgplayer-setting-content {
                    min-height: 22px !important;
                }
                .xg-right-grid .xgplayer-fullscreen,
                .xg-right-grid .xgplayer-page-full-screen,
                .xg-right-grid .xgplayer-volume,
                .xg-right-grid .xgplayer-shot,
                .xg-right-grid .xgplayer-pip,
                .xg-right-grid .xgplayer-watch-later,
                .xg-right-grid .xg-options-icon {
                    align-self: center !important;
                    flex-shrink: 0 !important;
                    margin-right: 4px !important;
                    box-sizing: border-box !important;
                }

                /* \u63D2\u4EF6\u6309\u94AE\u5BB9\u5668\u5185\u90E8\u7EDF\u4E00\u8282\u594F */
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-group > :is(xg-icon, dy-icon) {
                    flex: 0 0 auto !important;
                    flex-shrink: 0 !important;
                    height: 22px !important;
                    min-height: 22px !important;
                    line-height: 22px !important;
                    align-self: center !important;
                    box-sizing: border-box !important;
                }
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-group > :is(xg-icon, dy-icon) > .xgplayer-icon,
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-group > :is(xg-icon, dy-icon) > .xgplayer-setting-playbackRatio,
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-group > :is(xg-icon, dy-icon) > .gear,
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-group > :is(xg-icon, dy-icon) > .btn-text,
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-group > :is(xg-icon, dy-icon) > .xgplayer-watch-later-item {
                    display: inline-flex !important;
                    align-items: center !important;
                    height: 22px !important;
                    min-height: 22px !important;
                    line-height: 22px !important;
                    box-sizing: border-box !important;
                }
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-group > :is(xg-icon, dy-icon) .btn-text,
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-group > :is(xg-icon, dy-icon) .icon-text,
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-group > :is(xg-icon, dy-icon) .xgplayer-setting-title,
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-group > :is(xg-icon, dy-icon) .xgplayer-setting-playbackRatio,
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-group > :is(xg-icon, dy-icon) .btn,
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-group > :is(xg-icon, dy-icon) .btnV2 {
                    height: 22px !important;
                    min-height: 22px !important;
                    line-height: 22px !important;
                    box-sizing: border-box !important;
                }
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-group > :is(xg-icon, dy-icon) .icon-text,
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-group > :is(xg-icon, dy-icon) .btn-text span {
                    display: inline-flex !important;
                    align-items: center !important;
                }

                /* \u7528\u5BB9\u5668\u7EA7\u6362\u884C\u63A7\u5236\u4EE3\u66FF\u6574\u6392\u6539\u9020\uFF0C\u907F\u514D\u539F\u751F\u6309\u94AE\u88AB\u4E00\u8D77\u62AC\u51FA\u6765 */
                :is(.xg-right-grid, .douyin-player-controls-right) .dy-enhancer-toolbar-group > :is(xg-icon, dy-icon) {
                    display: inline-flex !important;
                    margin-top: -8px !important;
                    margin-bottom: -8px !important;
                    vertical-align: middle !important;
                }
                .xg-right-grid .dy-enhancer-toolbar-group + xg-icon.xgplayer-autoplay-setting:not(.dy-enhancer-toolbar-button) {
                    margin-left: 0 !important;
                }
                .douyin-player-controls-right .dy-enhancer-toolbar-group + dy-icon.douyin-player-autoplay-setting:not(.dy-enhancer-toolbar-button) {
                    margin-left: 0 !important;
                }
                :is(.xg-right-grid, .douyin-player-controls-right) .speed-mode-button {
                    margin-right: 2px !important;
                }

                /* \u65B0\u7248\u63A7\u5236\u680F\u7684 flex \u884C\u9AD8\u4E0E xg-right-grid \u4E0D\u540C\uFF0C\u8D1F\u8FB9\u8DDD\u4F1A\u8BA9\u6362\u884C\u884C\u4E92\u76F8\u91CD\u53E0 */
                .douyin-player-controls-right {
                    flex-wrap: wrap !important;
                }
                .douyin-player-controls-right .dy-enhancer-toolbar-group {
                    row-gap: 4px !important;
                }
                .douyin-player-controls-right .dy-enhancer-toolbar-group > :is(xg-icon, dy-icon) {
                    margin-top: 0 !important;
                    margin-bottom: 0 !important;
                }
                .douyin-player-controls-right .dy-enhancer-toolbar-group.dy-enhancer-toolbar-group-wrapped {
                    margin-top: -7px !important;
                }

                /* \u5B8C\u6574\u79FB\u690D\u65E7\u7248 xg-right-grid \u5BF9\u539F\u751F\u63A7\u5236\u6309\u94AE\u7684\u7D27\u51D1\u5E03\u5C40\u4F18\u5316 */
                .douyin-player-controls-right .automatic-continuous,
                .douyin-player-controls-right .immersive-switch,
                .douyin-player-controls-right .douyin-player-playclarity-setting,
                .douyin-player-controls-right .douyin-player-playback-setting {
                    margin: 0 2px 0 0 !important;
                    height: 22px !important;
                    min-height: 22px !important;
                    align-self: center !important;
                }
                .douyin-player-controls-right .automatic-continuous {
                    margin-left: -8px !important;
                }
                .douyin-player-controls-right .immersive-switch {
                    margin-left: -14px !important;
                }
                .douyin-player-controls-right .douyin-player-playclarity-setting {
                    margin-left: -8px !important;
                }
                .douyin-player-controls-right .douyin-player-playback-setting {
                    margin-left: 0 !important;
                }
                :is(.xg-right-grid, .douyin-player-controls-right) .automatic-continuous {
                    padding-left: 0 !important;
                    padding-right: 0 !important;
                }
                :is(.xg-right-grid, .douyin-player-controls-right) .automatic-continuous > :is(.xgplayer-icon, .douyin-player-icon) {
                    display: flex !important;
                    width: max-content !important;
                    margin-right: auto !important;
                    padding-right: 0 !important;
                }
                .douyin-player-controls-right .automatic-continuous .douyin-player-setting-label,
                .douyin-player-controls-right .immersive-switch .douyin-player-setting-label {
                    display: inline-flex !important;
                    align-items: center !important;
                    height: 22px !important;
                    min-height: 22px !important;
                    gap: 0 !important;
                }
                .douyin-player-controls-right .automatic-continuous .douyin-player-setting-title,
                .douyin-player-controls-right .immersive-switch .douyin-player-setting-title {
                    margin-left: 0 !important;
                }
                .douyin-player-controls-right .automatic-continuous .douyin-player-icon,
                .douyin-player-controls-right .immersive-switch .douyin-player-icon {
                    display: inline-flex !important;
                    align-items: center !important;
                    height: 22px !important;
                    min-height: 22px !important;
                    padding-top: 0 !important;
                    padding-bottom: 0 !important;
                    box-sizing: border-box !important;
                    padding-left: 0 !important;
                    margin-left: 0 !important;
                }
                .douyin-player-controls-right .douyin-player-playclarity-setting .btn,
                .douyin-player-controls-right .douyin-player-playback-setting .douyin-player-setting-playbackRatio {
                    display: inline-flex !important;
                    align-items: center !important;
                    height: 22px !important;
                    min-height: 22px !important;
                    line-height: 22px !important;
                    padding-left: 0 !important;
                    padding-right: 2px !important;
                    margin: 0 !important;
                }
                .douyin-player-controls-right .douyin-player-playclarity-setting .gear,
                .douyin-player-controls-right .douyin-player-playclarity-setting .btnV2,
                .douyin-player-controls-right .douyin-player-playback-setting .douyin-player-slider,
                .douyin-player-controls-right .douyin-player-playback-setting .douyin-player-setting-content {
                    min-height: 22px !important;
                }
                .douyin-player-controls-right .douyin-player-fullscreen,
                .douyin-player-controls-right .douyin-player-page-full-screen,
                .douyin-player-controls-right .douyin-player-volume,
                .douyin-player-controls-right .douyin-player-inpicture,
                .douyin-player-controls-right .douyin-player-watch-later {
                    align-self: center !important;
                    flex-shrink: 0 !important;
                    margin-right: 4px !important;
                    box-sizing: border-box !important;
                }
                .douyin-player-controls-right .dy-enhancer-toolbar-group + dy-icon.douyin-player-autoplay-setting:not(.dy-enhancer-toolbar-button) {
                    margin-left: 0 !important;
                }
                .douyin-player-controls-right .automatic-continuous .douyin-player-icon {
                    display: flex !important;
                }

                /* \u9632\u6B62\u63D0\u793A\u5185\u5BB9\u88AB\u64AD\u653E\u5668\u5C42\u88C1\u526A */
                .xgplayer-controls {
                    overflow: visible !important;
                }

                /* \u8BA9\u63A7\u5236\u680F\u5E95\u90E8\u533A\u57DF\u9AD8\u5EA6\u81EA\u9002\u5E94\uFF0C\u5BB9\u7EB3\u6362\u884C\u540E\u7684\u4E24\u6392\u6309\u94AE */
                .xgplayer-controls-bottom {
                    height: auto !important;
                    min-height: 50px !important;
                    overflow: visible !important;
                }

                /* \u7EDF\u8BA1\u80F6\u56CA Hover \u63D0\u793A */
                .stats-summary-button .stats-pill {
                    transition: background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease, transform 0.15s ease;
                }
                .stats-summary-button:hover .stats-pill {
                    background: rgba(255, 255, 255, 0.22);
                    border-color: rgba(255, 255, 255, 0.5);
                    box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.12);
                    transform: translateY(-1px);
                }

                /* \u9ED8\u8BA4\u8BBE\u7F6E\u6309\u94AE Hover \u63D0\u793A */
                .default-states-button .default-state-pill {
                    transition: background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease, transform 0.15s ease;
                }
                .default-states-button:hover .default-state-pill {
                    background: rgba(255, 255, 255, 0.16);
                    border-color: rgba(255, 255, 255, 0.38);
                    box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.08);
                    transform: translateY(-1px);
                }
                .default-state-controls {
                    display: inline-flex;
                    align-items: center;
                    gap: 10px;
                    flex-shrink: 0;
                }
                .default-state-master-switch {
                    position: relative;
                    width: 36px;
                    min-width: 36px;
                    height: 20px;
                    padding: 0;
                    border: none;
                    border-radius: 999px;
                    background: rgba(255, 255, 255, 0.16);
                    cursor: pointer;
                    transition: background 0.18s ease, box-shadow 0.18s ease, opacity 0.18s ease;
                }
                .default-state-master-switch:hover {
                    box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.08);
                }
                .default-state-master-switch.is-checked {
                    background: #fe2c55;
                }
                .default-state-master-switch.is-locked {
                    cursor: not-allowed;
                    opacity: 0.48;
                }
                .default-state-master-switch.is-locked:hover {
                    box-shadow: none;
                }
                .default-state-master-switch.is-locked:hover::after,
                .default-state-master-switch.is-locked:focus-visible::after {
                    content: attr(data-hover-tip);
                    position: absolute;
                    right: 0;
                    bottom: calc(100% + 8px);
                    min-width: 170px;
                    padding: 6px 8px;
                    border-radius: 8px;
                    background: rgba(0, 0, 0, 0.92);
                    border: 1px solid rgba(255, 255, 255, 0.16);
                    color: rgba(255, 255, 255, 0.92);
                    font-size: 12px;
                    line-height: 1.4;
                    text-align: left;
                    white-space: normal;
                    z-index: 2;
                }
                .default-state-master-switch.is-locked:hover::before,
                .default-state-master-switch.is-locked:focus-visible::before {
                    content: '';
                    position: absolute;
                    right: 10px;
                    bottom: calc(100% + 2px);
                    width: 10px;
                    height: 10px;
                    background: rgba(0, 0, 0, 0.92);
                    border-right: 1px solid rgba(255, 255, 255, 0.16);
                    border-bottom: 1px solid rgba(255, 255, 255, 0.16);
                    transform: rotate(45deg);
                    z-index: 1;
                }
                .default-state-master-switch-inner {
                    position: absolute;
                    top: 3px;
                    left: 3px;
                    width: 14px;
                    height: 14px;
                    border-radius: 50%;
                    background: #ffffff;
                    transition: transform 0.18s ease;
                }
                .default-state-master-switch.is-checked .default-state-master-switch-inner {
                    transform: translateX(16px);
                }
                .default-state-eye-button {
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    width: 28px;
                    height: 28px;
                    padding: 0;
                    border: 1px solid rgba(255, 255, 255, 0.16);
                    border-radius: 999px;
                    background: rgba(255, 255, 255, 0.04);
                    color: rgba(255, 255, 255, 0.56);
                    cursor: pointer;
                    transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
                }
                .default-state-eye-button:hover {
                    background: rgba(255, 255, 255, 0.09);
                    border-color: rgba(255, 255, 255, 0.28);
                    color: rgba(255, 255, 255, 0.9);
                    box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.06);
                }
                .default-state-eye-button.is-active {
                    color: rgba(255, 255, 255, 0.92);
                    border-color: rgba(255, 255, 255, 0.34);
                    background: rgba(255, 255, 255, 0.1);
                }
                .default-state-eye-button svg {
                    width: 16px;
                    height: 16px;
                    fill: none;
                    stroke: currentColor;
                    stroke-width: 1.8;
                    stroke-linecap: round;
                    stroke-linejoin: round;
                }

                /* \u9632\u6B62\u6807\u9898\u88AB\u56FE\u6807\u906E\u6321 */
                .dy-enhancer-toolbar-button .xgplayer-setting-label {
                    align-items: center;
                }
                .dy-enhancer-toolbar-button .xgplayer-setting-title {
                    margin-left: 6px;
                    white-space: nowrap;
                }

                /* \u81EA\u5B9A\u4E49\u5F00\u5173\uFF0C\u907F\u514D\u88AB\u64AD\u653E\u5668\u539F\u751F xg-switch \u72B6\u6001\u5E72\u6270 */
                .dy-enhancer-switch {
                    align-self: center;
                    position: relative;
                    width: 24px;
                    min-width: 24px;
                    height: 14px;
                    padding: 0;
                    border: none;
                    border-radius: 999px;
                    cursor: pointer;
                    transition: background 0.18s ease, box-shadow 0.18s ease;
                }
                .dy-enhancer-switch:hover {
                    box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.08);
                }
                .dy-enhancer-switch.is-checked {
                    background: #fe2c55;
                }
                .dy-enhancer-switch-inner {
                    position: absolute;
                    top: 2px;
                    left: 2px;
                    width: 10px;
                    height: 10px;
                    border-radius: 50%;
                    background: #ffffff;
                    transition: transform 0.18s ease;
                }
                .dy-enhancer-switch.is-checked .dy-enhancer-switch-inner {
                    transform: translateX(10px);
                }


            `;
      document.head.appendChild(style);
    }
    mainLoop() {
      if (this.shouldSkipCurrentPage()) {
        return;
      }
      this.statsTracker.maybeRollOver().catch(() => {
      });
      this.uiManager.insertButtons();
      const elementsWithText = Array.from(document.querySelectorAll("div,span")).filter((el) => el.textContent.includes("\u8FDB\u5165\u76F4\u64AD\u95F4"));
      const innermostElements = elementsWithText.filter((el) => {
        return !elementsWithText.some((otherEl) => el !== otherEl && el.contains(otherEl));
      });
      const liveContainers = innermostElements.filter((el) => isElementInViewport(el)).map((el) => el.closest(SELECTORS.liveCard));
      const liveContainer = getBestVisibleElement(liveContainers);
      if (liveContainer) {
        if (liveContainer !== this.currentLiveContainer) {
          this.currentLiveContainer = liveContainer;
          this.isCurrentlySkipping = false;
        }
        this.lastVideoUrl = "\u76F4\u64AD";
        if (this.config.isEnabled("skipLive")) {
          if (!this.isCurrentlySkipping) {
            this.videoController.skip("\u23ED\uFE0F \u81EA\u52A8\u8DF3\u8FC7: \u76F4\u64AD\u95F4");
            this.statsTracker.inc("skipLiveCount", 1);
            this.isCurrentlySkipping = true;
          }
        } else if (!this.isCurrentlySkipping && this.strategies.checkAd(liveContainer)) {
          this.isCurrentlySkipping = true;
        }
        return;
      }
      this.currentLiveContainer = null;
      this.isCurrentlySkipping = false;
      const activeContainers = document.querySelectorAll(SELECTORS.activeVideo);
      const activeContainer = getBestVisibleElement(activeContainers);
      if (!activeContainer) {
        return;
      }
      const videoEl = activeContainer.querySelector(SELECTORS.videoElement);
      const isGalleryPost = hasGalleryImages(activeContainer);
      const hasPlayableVideo = hasPlayableVideoSignal(videoEl);
      if (!videoEl && !isGalleryPost)
        return;
      if (!hasPlayableVideo && !isGalleryPost)
        return;
      const currentVideoUrl = getVideoIdentity(activeContainer, videoEl);
      if (!currentVideoUrl)
        return;
      this.trackWatchTime(videoEl);
      if (this.handleNewVideo(currentVideoUrl)) {
        return;
      }
      if (this.strategies.checkOfficialContent(activeContainer)) {
        if (!this.aiDetector.stopChecking) {
          this.aiDetector.cancel();
        }
        return;
      }
      if (this.handleSpeedMode(videoEl)) {
        return;
      }
      if (this.handleAIDetection(videoEl, { activeContainer, hasPlayableVideo })) {
        return;
      }
      if (this.strategies.checkAd(activeContainer))
        return;
      if (this.strategies.checkBlockedAccount(activeContainer))
        return;
      this.strategies.checkResolution(activeContainer);
    }
    handleNewVideo(currentVideoUrl) {
      if (currentVideoUrl !== this.lastVideoUrl) {
        this.lastVideoUrl = currentVideoUrl;
        this.videoStartTime = Date.now();
        this.speedModeSkipped = false;
        this.aiDetector.reset();
        this.strategies.reset();
        this.assignSpeedModeDuration(true);
        if (currentVideoUrl && !this.seenVideoUrls.has(currentVideoUrl)) {
          this.seenVideoUrls.add(currentVideoUrl);
          this.statsTracker.inc("videoCount", 1);
        }
        this.applyAutoCleanScreenForCurrentVideo();
        console.log("===== \u65B0\u89C6\u9891\u5F00\u59CB =====");
        return true;
      }
      return false;
    }
    handleSpeedMode(videoEl) {
      var _a;
      if (!this.config.isEnabled("speedMode") || this.speedModeSkipped || this.aiDetector.hasSkipped) {
        return false;
      }
      const speedConfig = this.config.get("speedMode");
      if (this.currentSpeedMode !== speedConfig.mode) {
        this.assignSpeedModeDuration(false);
      }
      if (speedConfig.mode === "fixed") {
        if (this.currentSpeedDuration !== speedConfig.seconds) {
          this.currentSpeedDuration = speedConfig.seconds;
        }
      } else if (speedConfig.mode === "random") {
        if (this.currentSpeedDuration === null) {
          this.assignSpeedModeDuration(false);
        }
      }
      const playbackTime = !(videoEl == null ? void 0 : videoEl.videoWidth) || !(videoEl == null ? void 0 : videoEl.videoHeight) ? (Date.now() - this.videoStartTime) / 1e3 : Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0;
      const targetSeconds = (_a = this.currentSpeedDuration) != null ? _a : speedConfig.seconds;
      if (playbackTime >= targetSeconds) {
        this.speedModeSkipped = true;
        this.videoController.skip(`\u26A1\uFE0F \u6781\u901F\u6A21\u5F0F: ${targetSeconds}\u79D2\u5DF2\u5230`);
        this.statsTracker.inc("speedSkipCount", 1);
        return true;
      }
      return false;
    }
    trackWatchTime(videoEl) {
      const now = Date.now();
      const deltaMs = now - this.lastTickTime;
      this.lastTickTime = now;
      if (!Number.isFinite(deltaMs) || deltaMs <= 0 || deltaMs > 5e3) {
        return;
      }
      if (document.visibilityState !== "visible")
        return;
      if (!videoEl || videoEl.paused)
        return;
      this.statsTracker.addWatchTime(deltaMs / 1e3);
    }
    handleAIDetection(videoEl, { activeContainer, hasPlayableVideo } = {}) {
      if (!this.config.isEnabled("aiPreference"))
        return false;
      const videoPlayTime = Date.now() - this.videoStartTime;
      if (this.aiDetector.shouldCheck(videoPlayTime)) {
        const isImagePost = !hasPlayableVideo && hasGalleryImages(activeContainer || (videoEl == null ? void 0 : videoEl.closest("[data-e2e='feed-active-video']")));
        const isReadyToCheck = isImagePost || videoEl && videoEl.readyState >= 2 && !videoEl.paused;
        if (isReadyToCheck) {
          const timeInSeconds = (this.aiDetector.checkSchedule[this.aiDetector.currentCheckIndex] / 1e3).toFixed(1);
          console.log(`\u3010AI\u68C0\u6D4B\u3011\u7B2C${this.aiDetector.currentCheckIndex + 1}\u6B21\u68C0\u6D4B\uFF0C\u65F6\u95F4\u70B9\uFF1A${timeInSeconds}\u79D2`);
          this.aiDetector.processVideo(videoEl, activeContainer);
          return true;
        }
      }
      if (videoPlayTime >= 1e4 && !this.aiDetector.stopChecking) {
        console.log("\u3010\u8D85\u65F6\u505C\u6B62\u3011\u89C6\u9891\u64AD\u653E\u5DF2\u8D85\u8FC710\u79D2\uFF0C\u505C\u6B62AI\u68C0\u6D4B");
        this.aiDetector.stopChecking = true;
      }
      return false;
    }
    applyAutoCleanScreenForCurrentVideo() {
      if (!this.config.isEnabled("autoCleanScreen")) {
        return;
      }
      if (document.visibilityState !== "visible") {
        return;
      }
      console.log("\u81EA\u52A8\u6E05\u5C4F\uFF1A\u65B0\u89C6\u9891\u89E6\u53D1\u4E00\u6B21 J \u952E");
      this.videoController.toggleCleanScreen();
    }
  };

  // src/app/LiveEnhancer.js
  var STYLE_ID = "dy-live-enhancer-style";
  var BUTTON_SLOT_CLASS = "dy-live-auto-high-res-slot";
  var BUTTON_CONTAINER_CLASS = "dy-live-auto-high-res-item";
  var BUTTON_CLASS = "dy-live-auto-high-res-button";
  var LOOP_INTERVAL_MS = 500;
  var MENU_RETRY_INTERVAL_MS = 1500;
  var APPLY_DELAY_MS = 300;
  var LIVE_PLAYER_SELECTORS = [
    '[data-anchor-id="living-basic-player"]',
    '[data-e2e="living-container"] #PlayerLayout .__livingPlayer__',
    '[data-e2e="living-container"]'
  ];
  var TOOLBAR_SELECTORS = [
    ".douyin-player-controls-right",
    "#PlayerControlLayout .douyin-player-controls-right",
    '#PlayerControlLayout [class*="player-controls-right"]',
    "#TipsLayout #control-right",
    "#control-right"
  ];
  var QUALITY_PLUGIN_SELECTOR = ".QualitySwitchNewPlugin";
  var QUALITY_TRIGGER_SELECTOR = '[data-e2e="quality"]';
  var PURIFICATION_OPTIONS = [
    { key: "danmaku", label: "\u5F39\u5E55\u5F00\u5173" },
    { key: "giftDanmaku", label: "\u9001\u793C\u4FE1\u606F", nativeLabel: "\u9001\u793C\u4FE1\u606F" },
    { key: "lotteryDanmaku", label: "\u798F\u888B\u53E3\u4EE4", nativeLabel: "\u798F\u888B\u53E3\u4EE4" },
    { key: "giftEffects", label: "\u5C4F\u853D\u793C\u7269\u7279\u6548", inverted: true }
  ];
  var PURIFICATION_GROUPS = [
    { selector: '[data-e2e="danmaku-setting-icon"]', keys: ["giftDanmaku", "lotteryDanmaku", "danmaku"] },
    { selector: '[data-e2e="gift-setting"]', keys: ["giftEffects"] }
  ];
  var PRIORITY_ORDER = ["\u539F\u753B", "\u84DD\u5149", "\u8D85\u6E05", "\u9AD8\u6E05", "\u6807\u6E05"];
  var LiveEnhancer = class {
    constructor() {
      this.notificationManager = new NotificationManager();
      this.isAutoHighResEnabled = true;
      this.lastTriggerAttemptAt = 0;
      this.autoApplyReadyAt = Date.now() + APPLY_DELAY_MS;
      this.purificationDefaults = {
        danmaku: true,
        giftDanmaku: true,
        lotteryDanmaku: true,
        giftEffects: true,
        ...JSON.parse(settingsStorage.getItem(LIVE_DEFAULTS_KEY) || "{}")
      };
      this.roomKey = "";
      this.appliedDefaults = /* @__PURE__ */ new Set();
      this.purificationMenu = null;
      this.pendingQuality = null;
      this.init();
    }
    init() {
      this.injectStyles();
      setInterval(() => this.mainLoop(), LOOP_INTERVAL_MS);
    }
    mainLoop() {
      if (!this.isSupportedLivePage()) {
        this.closePurificationMenu();
        this.roomKey = "";
        return;
      }
      const roomKey = window.location.hostname + window.location.pathname;
      if (roomKey !== this.roomKey) {
        this.closePurificationMenu();
        this.roomKey = roomKey;
        this.appliedDefaults.clear();
        this.pendingQuality = null;
        this.isAutoHighResEnabled = true;
        this.autoApplyReadyAt = Date.now() + APPLY_DELAY_MS;
      }
      this.injectStyles();
      this.insertButton();
      this.syncButtonState();
      this.applyHighestResolution();
      this.applyPurificationDefaults();
    }
    isSupportedLivePage() {
      return window.location.hostname === "live.douyin.com" || window.location.hostname === "www.douyin.com" && (window.location.pathname.startsWith("/root/live/") || window.location.pathname.startsWith("/follow/live"));
    }
    injectStyles() {
      if (document.getElementById(STYLE_ID) || !document.head) {
        return;
      }
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = `
            [data-dy-live-defaults-loading] > :not([data-e2e]) { visibility: hidden !important; pointer-events: none !important; }
            .dy-live-purification { position: relative; z-index: 20; pointer-events: auto; color: rgba(255,255,255,.9); font-size: 13px; cursor: pointer; padding: 8px; white-space: nowrap; }
            .dy-live-purification-panel { display: none; position: absolute; bottom: 100%; right: 0; width: 260px; box-sizing: border-box; padding: 16px; background: #252632; border-radius: 8px; box-shadow: 0 4px 16px #0006; cursor: default; white-space: normal; text-align: left; line-height: 1.5; }
            .dy-live-purification:hover .dy-live-purification-panel,
            .dy-live-purification:focus-within .dy-live-purification-panel { display: block; }
            .dy-live-purification-panel label { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 10px 0; cursor: pointer; }
            .dy-live-purification-panel input { appearance: none; position: relative; flex: 0 0 28px; width: 28px; height: 16px; margin: 0; padding: 0; border: none; border-radius: 999px; background: rgba(255,255,255,.26); cursor: pointer; transition: background .18s ease; }
            .dy-live-purification-panel input::before { content: ''; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; background: #fff; transition: transform .18s ease; }
            .dy-live-purification-panel input:checked { background: #fe2c55; }
            .dy-live-purification-panel input:checked::before { transform: translateX(12px); }
            .dy-live-purification-panel input:focus-visible { outline: 2px solid #fff; outline-offset: 3px; }
            .dy-live-purification-panel p { margin: 10px 0 0; font-size: 12px; line-height: 1.6; color: #aaa; white-space: normal; overflow-wrap: anywhere; }
            .${BUTTON_SLOT_CLASS} {
                display: flex;
                align-items: center;
            }

            .${BUTTON_CONTAINER_CLASS} {
                display: flex;
                align-items: center;
                margin-right: 8px;
                position: relative;
                z-index: 20;
                pointer-events: auto;
            }



            .${BUTTON_CONTAINER_CLASS} .dy-live-toolbar-core {
                display: inline-flex;
                align-items: center;
                gap: 4px;
                padding: 0;
                cursor: pointer;
                user-select: none;
                pointer-events: auto;
            }

            .${BUTTON_CONTAINER_CLASS} .dy-live-toolbar-label {
                color: rgba(255, 255, 255, 0.92);
                font-size: 13px;
                line-height: 1;
                white-space: nowrap;
            }

            .${BUTTON_CONTAINER_CLASS} .dy-enhancer-switch {
                position: relative;
                width: 24px;
                min-width: 24px;
                height: 14px;
                padding: 0;
                border: none;
                border-radius: 999px;
                cursor: pointer;
                background: rgba(255, 255, 255, 0.26);
                transition: background 0.18s ease, box-shadow 0.18s ease;
            }

            .${BUTTON_CONTAINER_CLASS} .dy-enhancer-switch.is-checked {
                background: #fe2c55;
            }

            .${BUTTON_CONTAINER_CLASS} .dy-enhancer-switch-inner {
                position: absolute;
                top: 2px;
                left: 2px;
                width: 10px;
                height: 10px;
                border-radius: 50%;
                background: #ffffff;
                transition: transform 0.18s ease;
            }

            .${BUTTON_CONTAINER_CLASS} .dy-enhancer-switch.is-checked .dy-enhancer-switch-inner {
                transform: translateX(10px);
            }
        `;
      document.head.appendChild(style);
    }
    insertButton() {
      var _a;
      const playerRoot = this.getLivePlayerRoot();
      const toolbar = this.findToolbarContainer(playerRoot);
      if (!toolbar) {
        return;
      }
      if (!toolbar.querySelector(".dy-live-purification")) {
        toolbar.appendChild(this.createPurificationPanel());
      }
      let slot = toolbar.querySelector(`.${BUTTON_SLOT_CLASS}`);
      if (!slot) {
        slot = this.createButton();
      }
      const qualityAnchor = (_a = this.queryWithinPlayer(playerRoot, QUALITY_PLUGIN_SELECTOR)) == null ? void 0 : _a.closest("slot");
      if (qualityAnchor && qualityAnchor.parentNode === toolbar) {
        if (slot.parentNode !== toolbar || slot.nextSibling !== qualityAnchor) {
          toolbar.insertBefore(slot, qualityAnchor);
        }
        return;
      }
      if (slot.parentNode !== toolbar) {
        toolbar.appendChild(slot);
      }
    }
    getLivePlayerRoot() {
      for (const selector of LIVE_PLAYER_SELECTORS) {
        const node = document.querySelector(selector);
        if (node instanceof HTMLElement) {
          return node;
        }
      }
      return null;
    }
    findToolbarContainer(playerRoot) {
      const qualityPlugin = this.queryWithinPlayer(playerRoot, QUALITY_PLUGIN_SELECTOR);
      const qualityToolbar = qualityPlugin == null ? void 0 : qualityPlugin.closest(".douyin-player-controls-right");
      if (qualityToolbar instanceof HTMLElement) {
        return qualityToolbar;
      }
      const trigger = this.queryWithinPlayer(playerRoot, QUALITY_TRIGGER_SELECTOR);
      const triggerToolbar = trigger == null ? void 0 : trigger.closest(".douyin-player-controls-right");
      if (triggerToolbar instanceof HTMLElement) {
        return triggerToolbar;
      }
      const root = playerRoot || document;
      for (const selector of TOOLBAR_SELECTORS) {
        const node = root.querySelector(selector);
        if (node instanceof HTMLElement) {
          return node;
        }
      }
      return null;
    }
    createButton() {
      const slot = document.createElement("slot");
      slot.className = BUTTON_SLOT_CLASS;
      slot.setAttribute("data-index", "8.5");
      slot.innerHTML = `
            <div class="Z4vrjOCq ${BUTTON_CONTAINER_CLASS}">

                <div class="dy-live-toolbar-core">
                    <button type="button" aria-checked="true" class="dy-enhancer-switch is-checked ${BUTTON_CLASS}">
                        <span class="dy-enhancer-switch-inner"></span>
                    </button>
                    <span class="dy-live-toolbar-label">\u6700\u9AD8\u6E05</span>
                </div>
            </div>
        `;
      const toggle = () => {
        this.pendingQuality = null;
        this.isAutoHighResEnabled = !this.isAutoHighResEnabled;
        this.lastTriggerAttemptAt = 0;
        this.autoApplyReadyAt = this.isAutoHighResEnabled ? Date.now() + APPLY_DELAY_MS : 0;
        this.syncButtonState();
        this.notificationManager.showMessage(`\u76F4\u64AD\u5206\u8FA8\u7387\uFF1A\u6700\u9AD8\u6E05\u5DF2${this.isAutoHighResEnabled ? "\u5F00\u542F" : "\u5173\u95ED"}`);
      };
      const toolbarCore = slot.querySelector(".dy-live-toolbar-core");
      const stopPointerEvent = (event) => {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
      };
      ["pointerdown", "mousedown", "mouseup"].forEach((eventName) => {
        toolbarCore.addEventListener(eventName, stopPointerEvent);
      });
      toolbarCore.addEventListener("click", (event) => {
        stopPointerEvent(event);
        toggle();
      });
      return slot;
    }
    syncButtonState() {
      document.querySelectorAll(`.${BUTTON_CONTAINER_CLASS} .${BUTTON_CLASS}`).forEach((button) => {
        button.classList.toggle("is-checked", this.isAutoHighResEnabled);
        button.setAttribute("aria-checked", String(this.isAutoHighResEnabled));
      });
    }
    applyHighestResolution() {
      if (!this.isAutoHighResEnabled) {
        return;
      }
      if (Date.now() < this.autoApplyReadyAt) {
        return;
      }
      const playerRoot = this.getLivePlayerRoot();
      const currentQuality = this.getCurrentQualityLabel(playerRoot);
      if (this.pendingQuality && currentQuality === this.pendingQuality) {
        this.disableAutoHighRes(`\u{1F4FA} \u76F4\u64AD\u5206\u8FA8\u7387\uFF1A\u5DF2\u5207\u6362\u81F3\u6700\u9AD8\u6863 ${currentQuality}`);
        return;
      }
      const options = this.getQualityOptions(playerRoot);
      if (options.length === 0) {
        this.tryOpenQualityMenu(playerRoot);
        return;
      }
      const bestOption = options[0];
      if (currentQuality && currentQuality === bestOption.label) {
        this.disableAutoHighRes(`\u{1F4FA} \u76F4\u64AD\u5206\u8FA8\u7387\uFF1A\u5DF2\u662F\u6700\u9AD8\u6863 ${bestOption.label}`);
        return;
      }
      bestOption.element.click();
      this.pendingQuality = bestOption.label;
      this.autoApplyReadyAt = Date.now() + MENU_RETRY_INTERVAL_MS;
    }
    disableAutoHighRes(message) {
      this.isAutoHighResEnabled = false;
      this.pendingQuality = null;
      this.autoApplyReadyAt = 0;
      this.syncButtonState();
      this.notificationManager.showMessage(message);
      this.notificationManager.showMessage("\u{1F4FA} \u76F4\u64AD\u5206\u8FA8\u7387\uFF1A\u5DF2\u5B8C\u6210\u8BBE\u7F6E\uFF0C\u81EA\u52A8\u5207\u6362\u5DF2\u5173\u95ED");
    }
    getCurrentQualityLabel(playerRoot) {
      const trigger = this.queryWithinPlayer(playerRoot, QUALITY_TRIGGER_SELECTOR);
      return this.normalizeQualityLabel((trigger == null ? void 0 : trigger.textContent) || "");
    }
    getQualityOptions(playerRoot) {
      const root = playerRoot || document;
      const optionMap = /* @__PURE__ */ new Map();
      root.querySelectorAll('[data-e2e="quality-selector"] > div').forEach((element) => {
        const label = this.normalizeQualityLabel(element.textContent);
        const priority = PRIORITY_ORDER.indexOf(label);
        if (priority === -1) {
          return;
        }
        optionMap.set(label, {
          element: Array.from(element.querySelectorAll("div")).at(-1),
          label,
          priority
        });
      });
      return Array.from(optionMap.values()).sort((a, b) => a.priority - b.priority);
    }
    tryOpenQualityMenu(playerRoot) {
      const now = Date.now();
      if (now - this.lastTriggerAttemptAt < MENU_RETRY_INTERVAL_MS) {
        return;
      }
      const plugin = this.queryWithinPlayer(playerRoot, QUALITY_PLUGIN_SELECTOR);
      const trigger = this.queryWithinPlayer(playerRoot, QUALITY_TRIGGER_SELECTOR);
      if (!plugin || !trigger) {
        return;
      }
      plugin.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
      plugin.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      trigger.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
      trigger.click();
      this.lastTriggerAttemptAt = now;
    }
    normalizeQualityLabel(text) {
      return String(text || "").replace(/\s+/g, "").trim();
    }
    createPurificationPanel() {
      const container = document.createElement("div");
      container.className = "dy-live-purification";
      container.tabIndex = 0;
      container.innerHTML = `<span>\u76F4\u64AD\u51C0\u5316</span><div class="dy-live-purification-panel"><strong>\u76F4\u64AD\u51C0\u5316</strong>${PURIFICATION_OPTIONS.map((option) => `<label>${option.label}<input type="checkbox" role="switch" data-key="${option.key}" aria-label="${option.label}"></label>`).join("")}<p>\u8FD9\u91CC\u53EA\u5F71\u54CD\u6BCF\u6B21\u8FDB\u5165\u76F4\u64AD\u95F4\u65F6\u7684\u9ED8\u8BA4\u503C\uFF0C\u4E0D\u5F71\u54CD\u540E\u7EED\u6B63\u5E38\u5F00\u5173\u76F8\u5173\u9009\u9879\u3002</p></div>`;
      container.querySelector(".dy-live-purification-panel").prepend(scriptData.createControls());
      PURIFICATION_OPTIONS.forEach((option) => {
        const input = container.querySelector(`[data-key="${option.key}"]`);
        input.checked = option.inverted ? !this.purificationDefaults[option.key] : this.purificationDefaults[option.key];
        input.addEventListener("change", () => {
          this.purificationDefaults[option.key] = option.inverted ? !input.checked : input.checked;
          settingsStorage.setItem(LIVE_DEFAULTS_KEY, JSON.stringify(this.purificationDefaults));
        });
      });
      ["pointerdown", "mousedown", "mouseup", "click", "keydown"].forEach((eventName) => {
        container.addEventListener(eventName, (event) => event.stopPropagation());
      });
      return container;
    }
    applyPurificationDefaults() {
      var _a;
      const playerRoot = this.getLivePlayerRoot();
      if (!playerRoot)
        return;
      if (this.purificationMenu && !this.purificationMenu.element.isConnected) {
        this.closePurificationMenu();
      }
      if ((_a = this.purificationMenu) == null ? void 0 : _a.closing) {
        this.closePurificationMenu();
        return;
      }
      const group = PURIFICATION_GROUPS.find((item) => item.keys.some((key) => !this.appliedDefaults.has(key)));
      if (!group)
        return;
      const trigger = playerRoot.querySelector(group.selector);
      if (!trigger)
        return;
      if (!this.purificationMenu) {
        const element = trigger.parentElement;
        element.setAttribute("data-dy-live-defaults-loading", "");
        this.purificationMenu = { element, trigger, openedAt: 0, closing: false };
      }
      const menu = this.purificationMenu;
      if (!trigger.nextElementSibling && Date.now() - menu.openedAt >= MENU_RETRY_INTERVAL_MS) {
        menu.openedAt = Date.now();
        trigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: document.body }));
        menu.element.dispatchEvent(new MouseEvent("mouseenter"));
      }
      for (const key of group.keys) {
        if (this.appliedDefaults.has(key))
          continue;
        const option = PURIFICATION_OPTIONS.find((item) => item.key === key);
        const toggle = this.getPurificationToggle(menu.element, option);
        if (!toggle)
          continue;
        const desired = option.key === "giftEffects" ? !this.purificationDefaults[option.key] : this.purificationDefaults[option.key];
        if (this.isPurificationToggleEnabled(toggle) !== desired) {
          toggle.click();
        }
        const updatedToggle = this.getPurificationToggle(menu.element, option);
        if (updatedToggle && this.isPurificationToggleEnabled(updatedToggle) === desired) {
          this.appliedDefaults.add(option.key);
        }
      }
      if (group.keys.every((key) => this.appliedDefaults.has(key))) {
        this.closePurificationMenu();
      }
    }
    getPurificationToggle(container, option) {
      if (option.key === "danmaku") {
        return container.querySelector('[data-e2e="danmaku-switch"] > div');
      }
      if (option.key === "giftEffects") {
        return container.querySelector('[data-e2e="effect-switch"] > div');
      }
      const label = Array.from(container.querySelectorAll("span")).find((node) => node.textContent === option.nativeLabel);
      return label == null ? void 0 : label.nextElementSibling.firstElementChild;
    }
    isPurificationToggleEnabled(toggle) {
      const knobStyle = getComputedStyle(toggle.firstElementChild);
      return new DOMMatrixReadOnly(knobStyle.transform).m41 > 0;
    }
    closePurificationMenu() {
      if (!this.purificationMenu)
        return;
      const menu = this.purificationMenu;
      const { element, trigger } = menu;
      menu.closing = true;
      const panel = trigger.nextElementSibling;
      if (panel) {
        panel.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
        panel.dispatchEvent(new MouseEvent("mouseleave"));
      }
      trigger.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
      element.dispatchEvent(new MouseEvent("mouseleave"));
      if (!element.isConnected || !trigger.nextElementSibling) {
        element.removeAttribute("data-dy-live-defaults-loading");
        this.purificationMenu = null;
      }
    }
    queryWithinPlayer(playerRoot, selector) {
      return (playerRoot || document).querySelector(selector);
    }
  };

  // src/index.js
  var douyinEnhancer = null;
  var liveEnhancer = null;
  var lastRouteKey = "";
  function isDouyinLivePage(location) {
    return location.hostname === "live.douyin.com" || location.hostname === "www.douyin.com" && (location.pathname.startsWith("/root/live/") || location.pathname.startsWith("/follow/live"));
  }
  function isExcludedPage(location) {
    if (location.hostname !== "www.douyin.com") {
      return false;
    }
    return location.pathname.startsWith("/video/") || location.pathname.startsWith("/lvdetail/");
  }
  function getRouteKey(location) {
    return `${location.hostname}${location.pathname}`;
  }
  function ensureEnhancerForCurrentRoute() {
    const routeKey = getRouteKey(window.location);
    if (routeKey === lastRouteKey) {
      return;
    }
    lastRouteKey = routeKey;
    if (isDouyinLivePage(window.location)) {
      if (!liveEnhancer) {
        liveEnhancer = new LiveEnhancer();
      }
      return;
    }
    if (!isExcludedPage(window.location) && !douyinEnhancer) {
      douyinEnhancer = new DouyinEnhancer();
    }
  }
  function notifyRouteChange() {
    window.dispatchEvent(new CustomEvent("douyin-enhancer-route-change", {
      detail: {
        hostname: window.location.hostname,
        pathname: window.location.pathname
      }
    }));
  }
  function patchHistoryMethod(methodName) {
    const original = window.history[methodName];
    window.history[methodName] = function(...args) {
      const result = original.apply(this, args);
      notifyRouteChange();
      return result;
    };
  }
  patchHistoryMethod("pushState");
  patchHistoryMethod("replaceState");
  window.addEventListener("popstate", notifyRouteChange);
  void scriptData.restore().then(() => {
    const initialize = () => {
      window.addEventListener("douyin-enhancer-route-change", ensureEnhancerForCurrentRoute);
      ensureEnhancerForCurrentRoute();
    };
    if (document.head) {
      initialize();
    } else {
      document.addEventListener("DOMContentLoaded", initialize, { once: true });
    }
  });
})();
