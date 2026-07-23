(function () {
  "use strict";

  const state = {
    plugin: null,
    openerWindow: null,
    files: [],
    urls: [],
    analysis: null,
    busy: false,
    operation: "",
    controller: null,
    progressPages: 0,
    lastProgressEvent: null,
    progressStartedAt: 0
  };

  const $ = id => document.getElementById(id);

  async function l10n(id, args, fallback) {
    try { return await document.l10n.formatValue(id, args); } catch (_) { return fallback || id; }
  }

  function appendLog(message) {
    if (!message) return;
    const box = $("log");
    const time = new Date().toLocaleTimeString();
    box.value += `[${time}] ${message}\n`;
    box.scrollTop = box.scrollHeight;
  }

  function setSourceControlsDisabled(disabled) {
    for (const id of [
      "add-files", "add-folder", "remove-selected", "clear-files", "add-urls", "remove-url", "clear-urls",
      "url-input", "page-delay", "max-records", "enrich-crossref", "analyze"
    ]) {
      const el = $(id);
      if (el) el.disabled = disabled;
    }
  }

  function updateExportControls() {
    const enabled = $("export-audit").checked && !state.busy;
    $("export-path").disabled = !enabled;
    $("choose-export-path").disabled = !enabled;
    $("open-export-folder").disabled = !enabled;
  }

  function setBusy(value, operation = "") {
    state.busy = value;
    state.operation = value ? operation : "";
    setSourceControlsDisabled(value);
    $("import").disabled = value || !state.analysis?.records?.length;
    $("pause").disabled = !(value && operation === "analysis" && state.controller);
    $("stop").disabled = !(value && operation === "analysis" && state.controller);
    $("close").disabled = value && operation === "import";
    $("export-audit").disabled = value;
    updateExportControls();
  }

  function formatDuration(ms) {
    if (!Number.isFinite(ms) || ms < 0) return "—";
    let seconds = Math.max(0, Math.round(ms / 1000));
    const hours = Math.floor(seconds / 3600);
    seconds %= 3600;
    const minutes = Math.floor(seconds / 60);
    seconds %= 60;
    if (hours) return `${hours}小时${minutes}分`;
    if (minutes) return `${minutes}分${seconds}秒`;
    return `${seconds}秒`;
  }

  function setProgressPercent(value, indeterminate = false) {
    const progress = $("progress");
    if (indeterminate || !Number.isFinite(value)) {
      progress.removeAttribute("value");
      return;
    }
    progress.max = 100;
    progress.value = Math.min(100, Math.max(0, value));
  }

  function updateProgress(event = {}) {
    state.lastProgressEvent = event;
    if (event.message) appendLog(event.message);
    if (event.phase === "web-page-complete") {
      state.progressPages++;
      $("stat-pages").textContent = String(state.progressPages);
    }

    if (event.status) $("progress-status").textContent = event.status;

    const parts = [];
    if (Number.isFinite(event.page)) parts.push(`第 ${event.page} 页`);
    if (Number.isFinite(event.records)) {
      parts.push(event.totalHint > 0 ? `${event.records}/${event.totalHint} 条` : `${event.records} 条`);
    } else if (event.total > 0 && Number.isFinite(event.index)) {
      parts.push(`${event.index}/${event.total}`);
    }
    if (event.sourceTotal > 1 && Number.isFinite(event.sourceIndex)) parts.push(`来源 ${event.sourceIndex + 1}/${event.sourceTotal}`);
    if (parts.length) $("progress-detail").textContent = parts.join(" · ");

    let percent = Number.isFinite(event.percent) ? event.percent : null;
    if (percent === null && event.total > 0 && Number.isFinite(event.index)) percent = event.index / event.total * 100;
    setProgressPercent(percent, !!event.indeterminate && percent === null);

    if (Number.isFinite(event.etaMs)) {
      $("progress-eta").textContent = `${event.etaScope === "current-source" ? "当前链接" : ""}预计剩余：${formatDuration(event.etaMs)}`;
    } else if (["complete", "done"].includes(event.phase)) {
      $("progress-eta").textContent = "剩余时间：0秒";
    } else if (event.phase === "stopped" || event.phase === "web-source-stopped") {
      $("progress-eta").textContent = "已终止";
    } else {
      const pausedMs = state.controller?.totalPausedMs || 0;
      const elapsed = state.progressStartedAt ? Date.now() - state.progressStartedAt - pausedMs : 0;
      if (Number.isFinite(percent) && percent >= 5 && percent < 100 && elapsed >= 5000) {
        const genericEta = elapsed * (100 - percent) / percent;
        $("progress-eta").textContent = `预计剩余：${formatDuration(genericEta)}`;
      } else if (state.busy && state.operation === "analysis") {
        $("progress-eta").textContent = event.totalHint > 0 ? "剩余时间：正在估算" : "剩余时间：总量未知";
      } else if (state.busy) {
        $("progress-eta").textContent = "剩余时间：正在估算";
      }
    }
  }

  function invalidateAnalysis() {
    state.analysis = null;
    $("import").disabled = true;
    updateStats();
  }

  function addPaths(paths) {
    const existing = new Set(state.files);
    let added = 0;
    for (const rawPath of paths || []) {
      const expanded = ZIPP_Runtime.listSupportedFiles(rawPath, true);
      for (const path of expanded) {
        if (!existing.has(path)) {
          existing.add(path);
          state.files.push(path);
          added++;
        }
      }
    }
    state.files.sort((a, b) => a.localeCompare(b));
    renderFiles();
    if (added) {
      invalidateAnalysis();
      appendLog(`已添加 ${added} 个支持的文件。`);
    }
  }

  function renderFiles() {
    const list = $("file-list");
    list.textContent = "";
    for (const path of state.files) {
      const option = document.createElement("option");
      option.value = path;
      option.textContent = `${ZIPP_Runtime.leafName(path)} — ${path}`;
      list.append(option);
    }
    $("file-summary").textContent = state.files.length ? `共 ${state.files.length} 个文件。` : "尚未添加文件。";
    $("stat-files").textContent = String(state.files.length);
  }

  function parseURLLines(value) {
    const valid = [];
    const invalid = [];
    for (const raw of String(value || "").split(/[\r\n]+/)) {
      const text = raw.trim();
      if (!text) continue;
      try {
        const parsed = new URL(text);
        if (!/^https?:$/.test(parsed.protocol)) throw new Error("Unsupported protocol");
        valid.push(parsed.href);
      } catch (_) {
        invalid.push(text);
      }
    }
    return { valid, invalid };
  }

  function addURLs() {
    const { valid, invalid } = parseURLLines($("url-input").value);
    const existing = new Set(state.urls);
    let added = 0;
    for (const url of valid) {
      if (!existing.has(url)) {
        existing.add(url);
        state.urls.push(url);
        added++;
      }
    }
    state.urls.sort((a, b) => a.localeCompare(b));
    $("url-input").value = invalid.join("\n");
    renderURLs();
    if (added) {
      invalidateAnalysis();
      appendLog(`已添加 ${added} 个搜索结果链接。`);
    }
    if (invalid.length) appendLog(`有 ${invalid.length} 行不是有效的 HTTP/HTTPS 完整链接，已保留在输入框中。`);
  }

  function renderURLs() {
    const list = $("url-list");
    list.textContent = "";
    for (const url of state.urls) {
      const option = document.createElement("option");
      option.value = url;
      option.textContent = url;
      list.append(option);
    }
    $("url-summary").textContent = state.urls.length ? `共 ${state.urls.length} 个搜索结果链接。` : "尚未添加搜索结果链接。";
    $("stat-urls").textContent = String(state.urls.length);
  }

  function updateStats() {
    const analysis = state.analysis;
    const completedPages = analysis?.sourceMeta?.reduce((sum, source) => sum + (Number(source.pages) || 0), 0) || state.progressPages || 0;
    $("stat-files").textContent = String(state.files.length);
    $("stat-urls").textContent = String(state.urls.length);
    $("stat-pages").textContent = String(completedPages);
    $("stat-original").textContent = String(analysis?.originalCount || 0);
    $("stat-unique").textContent = String(analysis?.records?.length || 0);
    $("stat-exact").textContent = String(analysis?.events?.filter(x => x.classification === "exact").length || 0);
    $("stat-probable").textContent = String(analysis?.events?.filter(x => x.classification === "probable").length || 0);
    $("stat-review").textContent = String(analysis?.records?.filter(x => x.issues?.length).length || 0);
    $("import").disabled = state.busy || !(analysis?.records?.length);
  }

  function pref(name, fallback) {
    try {
      const value = Zotero.Prefs.get(ZIPP_Runtime.PREF_ROOT + name, true);
      return value === undefined ? fallback : value;
    } catch (_) {
      return fallback;
    }
  }

  function setPref(name, value) {
    try { Zotero.Prefs.set(ZIPP_Runtime.PREF_ROOT + name, value, true); } catch (_) {}
  }

  function defaultBatchName() {
    const d = new Date();
    const pad = n => String(n).padStart(2, "0");
    return `Import ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}`;
  }

  function readOptions() {
    return {
      openerWindow: state.openerWindow,
      createBatchCollection: $("create-batch-collection").checked,
      batchName: $("batch-name").value.trim(),
      markProbableDuplicates: $("mark-probable").checked,
      markNeedsReview: $("mark-review").checked
    };
  }

  function readWebOptions() {
    const delaySeconds = Math.max(0.5, Math.min(60, Number($("page-delay").value) || 1.5));
    const maxRecords = Math.max(0, Math.floor(Number($("max-records").value) || 0));
    $("page-delay").value = String(delaySeconds);
    $("max-records").value = String(maxRecords);
    return {
      pageDelayMs: Math.round(delaySeconds * 1000),
      maxRecords,
      enrichMetadata: $("enrich-crossref").checked
    };
  }

  async function chooseFiles() {
    try { addPaths(await ZIPP_Runtime.pickFiles(window)); } catch (error) { showError(error); }
  }

  async function chooseFolder() {
    try {
      const path = await ZIPP_Runtime.pickFolder(window, "选择包含文献数据的文件夹");
      if (path) addPaths([path]);
    } catch (error) { showError(error); }
  }

  function removeSelected() {
    const selected = new Set([...$("file-list").selectedOptions].map(x => x.value));
    if (!selected.size) return;
    state.files = state.files.filter(path => !selected.has(path));
    renderFiles();
    invalidateAnalysis();
    appendLog(`已移除 ${selected.size} 个文件。`);
  }

  function clearFiles() {
    state.files = [];
    renderFiles();
    invalidateAnalysis();
    appendLog("已清空输入文件列表。");
  }

  function removeSelectedURLs() {
    const selected = new Set([...$("url-list").selectedOptions].map(x => x.value));
    if (!selected.size) return;
    state.urls = state.urls.filter(url => !selected.has(url));
    renderURLs();
    invalidateAnalysis();
    appendLog(`已移除 ${selected.size} 个搜索结果链接。`);
  }

  function clearURLs() {
    state.urls = [];
    $("url-input").value = "";
    renderURLs();
    invalidateAnalysis();
    appendLog("已清空搜索结果链接列表。");
  }

  function resetProgress() {
    state.progressPages = 0;
    state.lastProgressEvent = null;
    state.progressStartedAt = Date.now();
    $("progress-status").textContent = "正在准备分析";
    $("progress-detail").textContent = "正在建立网页会话和输入队列…";
    $("progress-eta").textContent = "剩余时间：正在估算";
    setProgressPercent(null, true);
    updateStats();
  }

  async function analyze() {
    if ($("url-input").value.trim()) addURLs();
    if (!state.files.length && !state.urls.length) {
      Services.prompt.alert(window, await l10n("zipp-alert-title", null, "Zotero Import Preprocessor"), await l10n("zipp-alert-no-sources", null, "请先添加文件或搜索结果链接。"));
      return;
    }

    state.controller = ZIPP_WebCrawler.createController();
    setBusy(true, "analysis");
    $("pause").textContent = await l10n("zipp-pause", null, "暂停");
    $("log").value = "";
    resetProgress();
    appendLog("开始分析输入来源。此阶段不会写入 Zotero 数据库。");

    try {
      const webOptions = readWebOptions();
      setPref("webPageDelayMs", webOptions.pageDelayMs);
      setPref("webMaxRecords", webOptions.maxRecords);
      setPref("crossrefEnrichment", !!webOptions.enrichMetadata);
      state.analysis = await ZIPP_Runtime.analyzeSources(state.files, state.urls, webOptions, state.controller, updateProgress);
      updateStats();

      if (state.analysis.metadataEnrichment) {
        const enrichment =
          state.analysis.metadataEnrichment;

        appendLog(
          `Crossref 补全结果：匹配 ${enrichment.matched} 条，` +
          `未匹配 ${enrichment.unmatched} 条，` +
          `跳过已有 DOI ${enrichment.skipped} 条，` +
          `错误 ${enrichment.errors.length} 条。`
        );

        for (
          let index = 0;
          index < enrichment.errors.length;
          index++
        ) {
          const error =
            enrichment.errors[index];

          appendLog(
            `Crossref 错误 ${index + 1}/${enrichment.errors.length}：` +
            `[${error.title || "无题名"}] — ` +
            `${error.message || "未知错误"}`
          );
        }

        const unmatchedEvents =
          (enrichment.events || []).filter(
            event => event.status === "unmatched"
          );

        for (
          let index = 0;
          index < unmatchedEvents.length;
          index++
        ) {
          const event =
            unmatchedEvents[index];

          appendLog(
            `Crossref 未匹配 ${index + 1}/${unmatchedEvents.length}：` +
            `[${event.title || "无题名"}]；` +
            `最佳候选=[${event.bestTitle || "无"}]；` +
            `DOI=${event.bestDOI || "无"}；` +
            `题名相似度=${event.titleSimilarity ?? "无"}；` +
            `作者匹配=${event.authorMatch ?? "无"}；` +
            `年份差=${event.yearDelta ?? "无"}；` +
            `原因=${event.reason || "无"}`
          );
        }
      }

      const exactMergeEvents =
        (state.analysis.events || []).filter(
          event =>
            event.classification === "exact"
        );

      for (
        let index = 0;
        index < exactMergeEvents.length;
        index++
      ) {
        const event =
          exactMergeEvents[index];

        appendLog(
          `DOI／标识符自动合并 ${index + 1}/${exactMergeEvents.length}：` +
          `[${event.titleKept || "无题名"}] <> ` +
          `[${event.titleDuplicate || "无题名"}]；` +
          `${event.keyType || "identifier"}=` +
          `${event.keyValue || "无"}`
        );
      }

      if (state.analysis.stopped) {
        appendLog(`操作已终止：保留 ${state.analysis.originalCount} 条已获取记录，去重后 ${state.analysis.records.length} 条。`);
      } else {
        appendLog(`分析完成：${state.analysis.originalCount} 条原始记录，去重后 ${state.analysis.records.length} 条。`);
      }
      if (state.analysis.errors.length) appendLog(`有 ${state.analysis.errors.length} 个来源读取失败，其他成功结果已保留。`);
    } catch (error) {
      state.analysis = null;
      showError(error);
    } finally {
      state.controller = null;
      setBusy(false);
      updateStats();
    }
  }

  async function togglePause() {
    const controller = state.controller;
    if (!controller || !state.busy || state.operation !== "analysis") return;
    if (controller.paused) {
      controller.resume();
      $("pause").textContent = await l10n("zipp-pause", null, "暂停");
      $("progress-status").textContent = "正在继续";
      $("progress-eta").textContent = "剩余时间：重新估算中";
      appendLog("已继续处理。登录会话和已获取结果保持不变。");
    } else {
      controller.pause();
      $("pause").textContent = await l10n("zipp-resume", null, "继续");
      $("progress-status").textContent = "已暂停";
      $("progress-eta").textContent = "暂停期间不计算剩余时间";
      $("progress-detail").textContent = "当前网络请求结束后暂停；再次点击可继续。";
      appendLog("已请求暂停。当前页面完成后将停止处理后续页面。");
    }
  }

  async function stopAnalysis() {
    if (!state.controller || !state.busy || state.operation !== "analysis") return;
    const prompt = await l10n("zipp-confirm-stop", null, "终止后会保留已完成页面的结果并执行去重。是否终止？");
    if (!Services.prompt.confirm(window, await l10n("zipp-alert-title", null, "Zotero Import Preprocessor"), prompt)) return;
    state.controller.abort();
    $("pause").disabled = true;
    $("stop").disabled = true;
    $("progress-status").textContent = "正在终止并整理现有结果";
    $("progress-detail").textContent = "已关闭网页会话；正在保留已完成页面的数据。";
    $("progress-eta").textContent = "正在终止";
    setProgressPercent(null, true);
    appendLog("用户终止操作；将保留已完成页面的结果。");
  }

  async function chooseExportPath() {
    try {
      const path = await ZIPP_Runtime.pickFolder(window, "选择审计包输出目录");
      if (path) $("export-path").value = path;
    } catch (error) { showError(error); }
  }

  async function importIntoZotero() {
    if (!state.analysis?.records?.length) return;
    const exportEnabled = $("export-audit").checked;
    if (exportEnabled && !$("export-path").value) {
      await chooseExportPath();
      if (!$("export-path").value) return;
    }

    const count = state.analysis.records.length;
    const confirmText = await l10n("zipp-confirm-import", { count }, `将向当前 Zotero 库写入 ${count} 条记录。是否继续？`);
    if (!Services.prompt.confirm(window, await l10n("zipp-alert-title", null, "Zotero Import Preprocessor"), confirmText)) return;

    setBusy(true, "import");
    state.progressStartedAt = Date.now();
    $("progress-status").textContent = "正在导入 Zotero";
    $("progress-eta").textContent = "剩余时间：正在估算";
    try {
      const options = readOptions();
      persistOptions(options);
      const result = await ZIPP_Runtime.importRecords(state.analysis, options, updateProgress);
      let audit = null;
      if (exportEnabled) {
        appendLog("正在生成本地审计包…");
        audit = await ZIPP_Runtime.exportAuditPackage($("export-path").value, state.analysis, result);
        appendLog(`审计包已生成：${audit.folder}`);
        if ($("open-export-folder").checked) ZIPP_Runtime.revealPath(audit.folder);
      }
      const message = await l10n("zipp-import-success", { count: result.importedCount, collection: result.collectionName }, `已导入 ${result.importedCount} 条记录到“${result.collectionName}”。`);
      Services.prompt.alert(window, await l10n("zipp-alert-title", null, "Zotero Import Preprocessor"), message + (audit ? `\n\n${audit.folder}` : ""));
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
      updateStats();
    }
  }

  function persistOptions(options) {
    setPref("createBatchCollection", !!options.createBatchCollection);
    setPref("markProbableDuplicates", !!options.markProbableDuplicates);
    setPref("markNeedsReview", !!options.markNeedsReview);
    setPref("openExportFolder", $("open-export-folder").checked);
  }

  function normalizeError(error, fallback = "Unknown error") {
    if (error instanceof Error) return error;
    if (error && typeof error === "object") {
      try { return new Error(JSON.stringify(error)); } catch (_) {}
    }
    return new Error(error === undefined ? fallback : String(error));
  }

  function errorDetails(error) {
    const normalized = normalizeError(error);
    return normalized.stack || normalized.message || String(normalized);
  }

  function showFatalError(error) {
    const normalized = normalizeError(error, "Plugin initialization failed without an error value");
    try { Zotero.logError(normalized); } catch (_) {}
    const banner = $("fatal-error");
    const details = $("fatal-error-details");
    if (banner) banner.hidden = false;
    if (details) details.textContent = errorDetails(normalized);
    try { appendLog(`致命错误：${normalized.message}`); } catch (_) {}
  }

  function showError(error, showAlert = true) {
    const normalized = normalizeError(error);
    try { Zotero.logError(normalized); } catch (_) {}
    try { appendLog(`错误：${normalized.message}`); } catch (_) {}
    if (showAlert) {
      try { Services.prompt.alert(window, "Zotero Import Preprocessor", normalized.message); } catch (_) {}
    }
  }

  function setupDropZone() {
    const zone = $("drop-zone");
    const stop = event => { event.preventDefault(); event.stopPropagation(); };
    for (const type of ["dragenter", "dragover"]) zone.addEventListener(type, event => { stop(event); zone.classList.add("dragging"); });
    for (const type of ["dragleave", "drop"]) zone.addEventListener(type, event => { stop(event); zone.classList.remove("dragging"); });
    zone.addEventListener("drop", event => {
      const paths = [];
      for (const file of event.dataTransfer.files || []) {
        const path = file.mozFullPath || file.path || "";
        if (path) paths.push(path);
      }
      if (paths.length) addPaths(paths);
      else appendLog("未能读取拖入项目的本地路径，请改用“添加文件”或“添加文件夹”。");
    });
  }

  async function requestClose() {
    if (state.busy && state.controller) {
      const prompt = await l10n("zipp-confirm-close", null, "当前分析仍在进行。关闭窗口将终止任务并丢弃未整理的结果。是否关闭？");
      if (!Services.prompt.confirm(window, await l10n("zipp-alert-title", null, "Zotero Import Preprocessor"), prompt)) return;
      state.controller.abort();
    }
    window.close();
  }

  function bindEvents() {
    $("add-files").addEventListener("click", chooseFiles);
    $("add-folder").addEventListener("click", chooseFolder);
    $("remove-selected").addEventListener("click", removeSelected);
    $("clear-files").addEventListener("click", clearFiles);
    $("add-urls").addEventListener("click", addURLs);
    $("remove-url").addEventListener("click", removeSelectedURLs);
    $("clear-urls").addEventListener("click", clearURLs);
    $("url-input").addEventListener("keydown", event => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") addURLs();
    });
    $("analyze").addEventListener("click", analyze);
    $("pause").addEventListener("click", togglePause);
    $("stop").addEventListener("click", stopAnalysis);
    $("import").addEventListener("click", importIntoZotero);
    $("choose-export-path").addEventListener("click", chooseExportPath);
    $("close").addEventListener("click", requestClose);
    $("export-audit").addEventListener("change", updateExportControls);
    setupDropZone();
  }

  async function initialize() {
    if (typeof Zotero === "undefined") throw new Error("Zotero include.js did not provide the Zotero object");
    if (typeof ZIPP_Core === "undefined") throw new Error("core.js was not loaded");
    if (typeof ZIPP_WebCrawler === "undefined") throw new Error("web-crawler.js was not loaded");
    if (typeof ZIPP_MetadataEnrichment === "undefined") throw new Error("metadata-enrichment.js was not loaded");
    if (typeof ZIPP_Runtime === "undefined") throw new Error("zotero-runtime.js was not loaded");

    const rawArgs = window.arguments?.[0] || {};
    const args = rawArgs.wrappedJSObject || rawArgs;
    state.plugin = Zotero.ZoteroImportPreprocessor || null;
    state.openerWindow = window.opener || Zotero.getMainWindow?.() || null;

    $("version").textContent = args.version || state.plugin?.version || "1.2.0";
    $("batch-name").value = defaultBatchName();
    $("create-batch-collection").checked = pref("createBatchCollection", true);
    $("mark-probable").checked = pref("markProbableDuplicates", true);
    $("mark-review").checked = pref("markNeedsReview", true);
    $("open-export-folder").checked = pref("openExportFolder", true);
    $("page-delay").value = String(Math.max(500, Number(pref("webPageDelayMs", 1500)) || 1500) / 1000);
    $("max-records").value = String(Math.max(0, Number(pref("webMaxRecords", 0)) || 0));
    $("enrich-crossref").checked = !!pref("crossrefEnrichment", false);

    bindEvents();
    renderFiles();
    renderURLs();
    updateStats();
    updateExportControls();

    try {
      const target = ZIPP_Runtime.getTarget(state.openerWindow);
      $("target-library").textContent = await l10n("zipp-target-library", { name: ZIPP_Runtime.displayNameForLibrary(target.library) }, `当前 Zotero 库：${ZIPP_Runtime.displayNameForLibrary(target.library)}`);
      $("target-collection").textContent = await l10n("zipp-target-collection", { name: ZIPP_Runtime.displayNameForCollection(target.collection) }, `当前集合：${ZIPP_Runtime.displayNameForCollection(target.collection)}`);
    } catch (error) {
      showError(error);
      $("import").disabled = true;
    }

    appendLog("就绪。可添加本地文献文件或粘贴学术网站搜索结果页的完整链接。分析阶段不会写入 Zotero。");
  }

  async function start() {
    try { await initialize(); } catch (error) { showFatalError(error); }
  }

  window.addEventListener("beforeunload", () => {
    try { state.controller?.abort(); } catch (_) {}
  });
  window.addEventListener("error", event => showFatalError(event.error || new Error(event.message || "Window script error")));
  window.addEventListener("unhandledrejection", event => showFatalError(normalizeError(event.reason, "Unhandled promise rejection without a reason")));

  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", () => { void start(); }, { once: true });
  } else {
    void start();
  }
})();
