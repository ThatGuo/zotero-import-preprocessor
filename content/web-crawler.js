(function (global) {
  "use strict";

  const ACTOR_NAME = "ZIPPWebCrawler";

  class OperationAbortedError extends Error {
    constructor(message = "操作已由用户终止。") {
      super(message);
      this.name = "OperationAbortedError";
      this.isOperationAborted = true;
    }
  }

  class OperationController {
    constructor() {
      this.paused = false;
      this.aborted = false;
      this._resumeWaiters = [];
      this._cleanups = new Set();
      this.pauseStartedAt = 0;
      this.totalPausedMs = 0;
      this._abortPromise = new Promise(resolve => { this._resolveAbort = resolve; });
    }

    pause() {
      if (this.aborted || this.paused) return;
      this.paused = true;
      this.pauseStartedAt = Date.now();
    }

    resume() {
      if (!this.paused) return;
      this.paused = false;
      if (this.pauseStartedAt) this.totalPausedMs += Date.now() - this.pauseStartedAt;
      this.pauseStartedAt = 0;
      const waiters = this._resumeWaiters.splice(0);
      for (const resolve of waiters) resolve();
    }

    abort() {
      if (this.aborted) return;
      this.aborted = true;
      this._resolveAbort?.();
      this.resume();
      for (const cleanup of [...this._cleanups]) {
        try { cleanup(); } catch (_) {}
      }
      this._cleanups.clear();
    }

    addCleanup(fn) {
      if (typeof fn !== "function") return () => {};
      if (this.aborted) {
        try { fn(); } catch (_) {}
        return () => {};
      }
      this._cleanups.add(fn);
      return () => this._cleanups.delete(fn);
    }

    throwIfAborted() {
      if (this.aborted) throw new OperationAbortedError();
    }

    async race(promise) {
      return Promise.race([
        promise,
        this._abortPromise.then(() => { throw new OperationAbortedError(); })
      ]);
    }

    async checkpoint() {
      this.throwIfAborted();
      while (this.paused && !this.aborted) {
        await new Promise(resolve => this._resumeWaiters.push(resolve));
      }
      this.throwIfAborted();
    }

    async delay(ms) {
      const end = Date.now() + Math.max(0, Number(ms) || 0);
      while (Date.now() < end) {
        await this.checkpoint();
        await Zotero.Promise.delay(Math.min(250, end - Date.now()));
      }
    }
  }

  function hostLabel(url) {
    try { return new URL(url).hostname.replace(/^www\./, ""); } catch (_) { return String(url || ""); }
  }

  function formatCreator(creator) {
    if (!creator) return "";
    if (creator.name) return creator.name;
    return [creator.lastName, creator.firstName].filter(Boolean).join(", ");
  }

  function itemToRecord(item, source) {
    if (ZIPP_Core.translatorItemToRecord) return ZIPP_Core.translatorItemToRecord(item, source);
    const creators = Array.isArray(item.creators) ? item.creators : [];
    const extra = String(item.extra || "");
    const pmid = extra.match(/\bPMID\s*:\s*(\d{5,12})/i)?.[1] || "";
    const arxiv = extra.match(/\barXiv\s*:\s*([^\s;]+)/i)?.[1] || "";
    return ZIPP_Core.newRecord({
      itemType: item.itemType,
      title: item.title,
      authors: creators.filter(x => !x.creatorType || x.creatorType === "author").map(formatCreator),
      editors: creators.filter(x => x.creatorType === "editor").map(formatCreator),
      date: item.date,
      year: item.date,
      containerTitle: item.publicationTitle || item.proceedingsTitle,
      bookTitle: item.bookTitle,
      volume: item.volume,
      issue: item.issue,
      pages: item.pages,
      publisher: item.publisher,
      place: item.place,
      doi: item.DOI || item.doi || extra,
      url: item.url,
      isbn: item.ISBN,
      issn: item.ISSN,
      pmid,
      arxiv,
      abstractNote: item.abstractNote,
      keywords: (item.tags || []).map(x => typeof x === "string" ? x : (x.tag || x.name || "")),
      language: item.language,
      notes: extra
    }, source);
  }

  function genericCandidateToRecord(item, source) {
    let authors = Array.isArray(item.authors)
      ? item.authors
      : String(item.authors || "");

    // Search-result metadata often includes journal/year after a dash.
    // Apply this cleanup only to plain search-result text, not structured arrays.
    if (
      typeof authors === "string"
      && /\s[-–—]\s/.test(authors)
    ) {
      authors = authors.split(/\s[-–—]\s/, 1)[0];
    }

    const notes = [
      item.metadataSource
        ? `Standard metadata source: ${item.metadataSource}; confidence=${item.confidence || "unknown"}`
        : "",
      item.rawText
        ? `Search-result text: ${item.rawText}`
        : ""
    ].filter(Boolean).join(" | ");

    return ZIPP_Core.newRecord({
      itemType: item.itemType || "journalArticle",
      title: item.title,
      authors,
      year: item.year,
      date: item.date,
      containerTitle: item.containerTitle,
      bookTitle: item.bookTitle,
      publisher: item.publisher,
      doi: item.doi,
      url: item.url,
      abstractNote: item.abstractNote,
      keywords: item.keywords,
      language: item.language,
      notes
    }, source);
  }

  function parseConnectedPapersHTML(html, pageURL) {
    let hostname = "";

    try {
      hostname = new URL(pageURL).hostname;
    } catch (_) {}

    if (!/(^|\.)connectedpapers\.com$/i.test(hostname)) {
      return [];
    }

    const parsedDocument = new DOMParser().parseFromString(
      String(html || ""),
      "text/html"
    );

    const rows = [
      ...parsedDocument.querySelectorAll(
        "table.sortable-table-table tbody tr"
      )
    ];

    const cleanText = value =>
      String(value || "")
        .replace(/\s+/g, " ")
        .trim();

    return rows
      .slice(0, 2000)
      .map(row => {
        const cells = [
          ...row.querySelectorAll(":scope > td")
        ];

        if (cells.length < 3) return null;

        const title = cleanText(cells[0]?.textContent);
        const authors = cleanText(cells[1]?.textContent);
        const yearText = cleanText(cells[2]?.textContent);
        const citations = cleanText(cells[3]?.textContent);
        const references = cleanText(cells[4]?.textContent);
        const similarity = cleanText(cells[5]?.textContent);

        if (!title) return null;

        const year =
          yearText.match(/\b(?:18|19|20|21)\d{2}\b/)?.[0] || "";

        const details = [
          `Title: ${title}`,
          authors ? `Authors: ${authors}` : "",
          year ? `Year: ${year}` : "",
          citations ? `Citations: ${citations}` : "",
          references ? `References: ${references}` : "",
          similarity
            ? `Similarity to origin: ${similarity}`
            : ""
        ].filter(Boolean);

        return {
          title,
          authors,
          year,
          doi: "",
          url: "",
          abstractNote: "",
          rawText: details.join(" | ")
        };
      })
      .filter(Boolean);
  }
  function actorFor(browser) {
    try {
      return browser?.browsingContext?.currentWindowGlobal?.getActor(ACTOR_NAME) || null;
    } catch (_) {
      return null;
    }
  }

  async function getState(browser) {
    const actor = actorFor(browser);
    if (!actor) throw new Error("网页采集 actor 不可用；请重启 Zotero 后重试。 ");
    return actor.sendQuery("getState", {});
  }

  async function advance(browser) {
    const actor = actorFor(browser);
    if (!actor) throw new Error("网页采集 actor 不可用。 ");
    return actor.sendQuery("advance", {});
  }

  function plainUserAgent() {
    try { return Zotero.VersionHeader.getPlainFirefoxUA(); } catch (_) { return undefined; }
  }

  /**
   * HiddenBrowser in some Zotero 9 builds can expose a temporarily null
   * browsingContext while its constructor is still attaching the <browser>.
   * Passing customUserAgent into the constructor makes Zotero dereference that
   * null context and abort before the first page loads. Create the browser
   * without that option, await initialization, and apply the override only when
   * the context is actually available. Falling back to Zotero's default UA is
   * safe and preferable to failing the whole source.
   */
  function applyPlainUserAgent(browser) {
    const userAgent = plainUserAgent();
    if (!userAgent) return false;
    try {
      const context = browser?.browsingContext;
      if (!context) return false;
      context.customUserAgent = userAgent;
      return true;
    } catch (error) {
      try { Zotero.debug(`Zotero Import Preprocessor: custom User-Agent skipped: ${error.message || error}`); } catch (_) {}
      return false;
    }
  }

  function hiddenBrowserOptions(userContextId) {
    return {
      allowJavaScript: true,
      docShell: { allowMetaRedirects: true },
      userContextId
    };
  }

  async function waitForStable(browser, controller, options = {}) {
    const timeoutMs = options.timeoutMs || 30000;
    const stableMs = options.stableMs || 1300;
    const start = Date.now();
    let lastSignature = "";
    let stableSince = 0;
    let latest = null;
    while (Date.now() - start < timeoutMs) {
      await controller.checkpoint();
      try {
        latest = await controller.race(getState(browser));
      } catch (error) {
        if (error?.isOperationAborted || controller.aborted) throw error;
        await controller.delay(300);
        continue;
      }
      const signature = `${latest.url}|${latest.signature}|${latest.scrollHeight}|${latest.readyState}`;
      if (signature !== lastSignature) {
        lastSignature = signature;
        stableSince = Date.now();
      } else if (latest.readyState === "complete" && Date.now() - stableSince >= stableMs) {
        return latest;
      }
      await controller.delay(250);
    }
    if (latest) return latest;
    throw new Error("网页加载超时。 ");
  }

  async function loadBrowser(browser, url, controller) {
    const maxAttempts = 3;
    let lastError = null;

    for (
      let attempt = 1;
      attempt <= maxAttempts;
      attempt++
    ) {
      await controller.checkpoint();

      try {
        const loaded = await controller.race(
          browser.load(url)
        );

        controller.throwIfAborted();

        if (!loaded) {
          throw new Error(
            "browser.load() returned false"
          );
        }

        try {
          await controller.race(
            browser.waitForDocument({
              allowInteractiveAfter: 3000
            })
          );
        } catch (error) {
          if (
            error?.isOperationAborted ||
            controller.aborted
          ) {
            throw error;
          }
        }

        return await waitForStable(
          browser,
          controller
        );
      } catch (error) {
        if (
          error?.isOperationAborted ||
          controller.aborted
        ) {
          throw error;
        }

        lastError = error;

        if (attempt >= maxAttempts) {
          break;
        }

        const retryDelayMs =
          attempt === 1
            ? 1000
            : 2000;

        try {
          Zotero.debug(
            `ZIPP webpage load attempt ${attempt}/${maxAttempts} failed: ` +
            `${error?.message || error}; retrying in ${retryDelayMs} ms`
          );
        } catch (_) {}

        await controller.delay(
          retryDelayMs
        );
      }
    }

    const detail =
      lastError?.message
        ? `（${lastError.message}）`
        : "";

    throw new Error(
      `无法加载网页：${url}${detail}`
    );
  }

  async function runRemoteTranslation(browser, controller) {
    const { RemoteTranslate } = ChromeUtils.importESModule("chrome://zotero/content/RemoteTranslate.mjs");
    const translate = new RemoteTranslate({ disableErrorReporting: true });
    const unregister = controller.addCleanup(() => {
      try { translate.dispose(); } catch (_) {}
    });
    try {
      await controller.race(translate.setBrowser(browser));
      translate.setHandler("select", (_obj, items, callback) => callback(items));
      const detected = await controller.race(Promise.race([
        translate.detect(),
        Zotero.Promise.delay(45000).then(() => { throw new Error("网页翻译器检测超时。 "); })
      ]));
      await controller.checkpoint();
      if (!detected?.length) return { items: [], translator: "" };
      const items = await controller.race(Promise.race([
        translate.translate({ libraryID: false }),
        Zotero.Promise.delay(90000).then(() => { throw new Error("网页翻译器读取超时。 "); })
      ]));
      return { items: Array.isArray(items) ? items : [], translator: detected[0]?.label || detected[0]?.translatorID || "Zotero web translator" };
    } finally {
      unregister();
      try { translate.dispose(); } catch (_) {}
    }
  }

  async function openInteractiveVerification(url, userContextId, controller, onProgress, kind) {
    onProgress({
      phase: "auth-required",
      status: kind === "human-verification" ? "等待用户完成人机验证" : "等待用户完成机构登录",
      message: kind === "human-verification"
        ? "检测到人机验证。已打开验证窗口；完成验证后插件会自动继续。"
        : "检测到登录或机构认证。已打开登录窗口；完成登录后插件会自动继续。",
      indeterminate: true
    });

    let win = null;
    let browser = null;
    const close = () => {
      try { if (win && !win.closed) win.close(); } catch (_) {}
    };
    const unregister = controller.addCleanup(close);
    try {
      await controller.race(new Promise((resolve, reject) => {
        try {
          // Do not pass customUserAgent here. Some Zotero 9 builds attempt to
          // set it before the viewer browser has a browsingContext. The shared
          // userContextId is sufficient to preserve the authenticated session.
          win = Zotero.openInViewer(url, { userContextId });
          if (!win) throw new Error("Zotero 未能打开验证窗口。 ");
          if (win.document?.readyState === "complete") resolve();
          else win.addEventListener("load", resolve, { once: true });
        } catch (error) { reject(error); }
      }));
      browser = win.document.querySelector("browser");
      if (!browser) throw new Error("无法读取验证窗口中的浏览器。 ");
      try { Zotero.Utilities.Internal.activate(win); } catch (_) {}

      let clearSince = 0;
      while (true) {
        controller.throwIfAborted();
        if (win.closed) throw new Error("验证窗口在认证完成前被关闭。 ");
        let state = null;
        try { state = await controller.race(getState(browser)); } catch (error) {
          if (error?.isOperationAborted || controller.aborted) throw error;
        }
        if (state && !state.authRequired && state.url && !/^about:blank/.test(state.url)) {
          if (!clearSince) clearSince = Date.now();
          if (Date.now() - clearSince >= 2500) {
            onProgress({ phase: "auth-complete", status: "验证完成，继续采集", message: "验证或登录已完成，正在恢复网页采集。", indeterminate: true });
            return;
          }
        } else {
          clearSince = 0;
        }
        // Verification remains interactive even when the background crawl is paused.
        await Zotero.Promise.delay(500);
      }
    } finally {
      unregister();
      close();
    }
  }

  function mergePageRecords(translatedRecords, genericRecords) {
    if (!translatedRecords.length) return genericRecords;
    const known = new Set(translatedRecords.map(r => ZIPP_Core.normalizeTitle(r.title)).filter(Boolean));
    const output = [...translatedRecords];
    for (const record of genericRecords) {
      const key = ZIPP_Core.normalizeTitle(record.title);
      if (key && !known.has(key)) {
        known.add(key);
        output.push(record);
      }
    }
    return output;
  }

  function recordIdentity(record) {
    return record.doi || record.pmid || record.arxiv || record.isbn || record.url
      || `${ZIPP_Core.normalizeTitle(record.title)}|${record.year || ""}`;
  }

  function isPageShellRecord(record, state) {
    if (!record) return true;

    const hasIdentifier = !!(
      record.doi
      || record.pmid
      || record.arxiv
      || record.isbn
    );

    const recordTitle =
      ZIPP_Core.normalizeTitle(record.title);

    const pageTitle =
      ZIPP_Core.normalizeTitle(state?.title);

    // A translated item whose title is exactly the current page title is
    // normally a representation of the webpage itself, not a publication.
    // Reject it before considering weak metadata such as access date,
    // website author, description or other page-level fields.
    if (
      !hasIdentifier
      && recordTitle
      && pageTitle
      && recordTitle === pageTitle
    ) {
      return true;
    }

    const hasScholarlyMetadata = !!(
      record.authors?.length
      || record.year
      || record.date
      || record.containerTitle
      || record.bookTitle
      || record.publisher
      || record.abstractNote
    );

    if (hasIdentifier || hasScholarlyMetadata) {
      return false;
    }

    const itemType =
      String(record.itemType || "").toLowerCase();

    const weakItemType = (
      !itemType
      || itemType === "webpage"
      || itemType === "document"
    );

    if (!weakItemType) {
      return false;
    }

    let sameURL = false;

    try {
      const recordURL =
        new URL(record.url || "", state?.url).href;

      const pageURL =
        new URL(state?.url || "").href;

      sameURL = recordURL === pageURL;
    }
    catch (_) {}

    return !!recordTitle && sameURL;
  }

  function shouldWaitForSemanticScholarCandidates(
    previous,
    latest,
    changeDetectedAt,
    now = Date.now(),
    graceMs = 5000
  ) {
    let semanticScholar = false;

    try {
      const currentURL =
        latest?.url
        || previous?.url
        || "";

      semanticScholar =
        /(^|\.)semanticscholar\.org$/i.test(
          new URL(currentURL).hostname
        );
    } catch (_) {}

    const candidateCount =
      Array.isArray(latest?.candidates)
        ? latest.candidates.length
        : Number(latest?.resultCount || 0);

    return Boolean(
      semanticScholar
      && candidateCount === 0
      && changeDetectedAt
      && now - changeDetectedAt < graceMs
    );
  }

  async function waitForAdvance(browser, previous, controller, timeoutMs = 20000) {
    const start = Date.now();
    const semanticScholarEmptyGraceMs = 5000;

    let latest = previous;
    let changeDetectedAt = 0;

    while (Date.now() - start < timeoutMs) {
      await controller.checkpoint();

      try {
        latest = await controller.race(
          getState(browser)
        );
      } catch (error) {
        if (error?.isOperationAborted || controller.aborted) {
          throw error;
        }

        await controller.delay(300);
        continue;
      }

      const changed = (
        latest.url !== previous.url
        || latest.signature !== previous.signature
        || latest.resultCount !== previous.resultCount
        || latest.scrollHeight !== previous.scrollHeight
      );

      if (changed) {
        if (!changeDetectedAt) {
          changeDetectedAt = Date.now();
        }

        // Semantic Scholar updates the URL and reports readyState=complete
        // before its result cards are rendered. Keep polling briefly while
        // the new page is still empty instead of accepting a false empty page.
        if (
          shouldWaitForSemanticScholarCandidates(
            previous,
            latest,
            changeDetectedAt,
            Date.now(),
            semanticScholarEmptyGraceMs
          )
        ) {
          await controller.delay(350);
          continue;
        }

        return waitForStable(
          browser,
          controller,
          {
            timeoutMs: Math.max(
              5000,
              timeoutMs - (Date.now() - start)
            ),
            stableMs: 900
          }
        );
      }

      await controller.delay(350);
    }

    return latest;
  }

  function progressEstimate({ sourceIndex, sourceTotal, totalHint, rawRecords, pageDurations, pageCounts }) {
    const avgPageMs = pageDurations.length ? pageDurations.reduce((a, b) => a + b, 0) / pageDurations.length : 0;
    const avgPageCount = pageCounts.length ? pageCounts.reduce((a, b) => a + b, 0) / pageCounts.length : 0;
    let sourcePercent = null;
    let etaMs = null;
    if (totalHint > 0 && rawRecords > 0) {
      sourcePercent = Math.min(99, Math.max(1, rawRecords / totalHint * 100));
      if (avgPageMs > 0 && avgPageCount > 0) {
        etaMs = Math.max(0, Math.ceil((totalHint - rawRecords) / avgPageCount) * avgPageMs);
      }
    }
    const overallPercent = sourcePercent === null
      ? null
      : ((sourceIndex + sourcePercent / 100) / Math.max(sourceTotal, 1)) * 100;
    return { sourcePercent, overallPercent, etaMs };
  }

  function isSingleRecordDetailPage({
    page,
    detectedRecordCount,
    translatedRecordCount,
    genericCandidateCount,
    siteCandidateCount,
    totalHint
  }) {
    return Boolean(
      page === 1
      && detectedRecordCount === 1
      && translatedRecordCount <= 1
      && genericCandidateCount === 0
      && siteCandidateCount === 0
      && !(Number(totalHint) > 1)
    );
  }

  async function crawlURL(url, options, controller, onProgress, sourceIndex, sourceTotal) {
    const { HiddenBrowser } = ChromeUtils.importESModule("chrome://zotero/content/HiddenBrowser.mjs");
    const cookieContext = Zotero.HTTP.newCookieContext();
    const userContextId = typeof cookieContext === "number"
      ? cookieContext
      : cookieContext.id;

    if (!Number.isInteger(userContextId)) {
      throw new Error(
        `Invalid Zotero cookie context ID: ${String(userContextId)}`
      );
    }
    const browser = new HiddenBrowser(hiddenBrowserOptions(userContextId));
    const cleanupBrowser = controller.addCleanup(() => {
      try { browser.destroy(); } catch (_) {}
    });
    await controller.race(browser._createdPromise);
    applyPlainUserAgent(browser);

    const records = [];
    const pageMeta = [];
    const visited = new Set();
    const signatures = new Set();
    const pageDurations = [];
    const pageCounts = [];
    const seenRecords = new Set();
    let page = 0;
    let currentURL = url;
    let totalHint = 0;
    let noChangeAdvances = 0;
    let consecutiveEmptyPages = 0;
    let translatorLabels = new Set();
    let stopped = false;
    let stopReason = "";

    try {
      let cycleStartedAt = Date.now();
      let cyclePausedMs = controller.totalPausedMs;
      let state = await loadBrowser(browser, currentURL, controller);
      while (true) {
        await controller.checkpoint();
        if (state.authRequired) {
          await openInteractiveVerification(state.url || currentURL, userContextId, controller, onProgress, state.authKind);
          state = await loadBrowser(browser, currentURL, controller);
          cycleStartedAt = Date.now();
          cyclePausedMs = controller.totalPausedMs;
          if (state.authRequired) throw new Error("验证或登录完成后页面仍要求认证。 ");
        }

        const visitKey = `${state.url}|${state.signature}`;
        if (signatures.has(visitKey)) break;
        signatures.add(visitKey);
        visited.add(state.url);
        page++;

        onProgress({
          phase: "web-page-start",
          status: `正在分析 ${hostLabel(url)}：第 ${page} 页`,
          message: `网页第 ${page} 页：${state.title || state.url}`,
          sourceIndex,
          sourceTotal,
          page,
          records: records.length,
          indeterminate: !totalHint
        });

        let translated = { items: [], translator: "" };
        let translationError = "";
        try {
          translated = await runRemoteTranslation(browser, controller);
          if (translated.translator) translatorLabels.add(translated.translator);
        } catch (error) {
          if (error?.isOperationAborted || controller.aborted) throw error;
          translationError = error.message || String(error);
          Zotero.logError(error);
        }

        const source = {
          file: hostLabel(url),
          url: state.url,
          page: String(page),
          key: translated.translator || "web"
        };
        let htmlCandidates = [];

        try {
          const pageData = await controller.race(
            browser.getPageData([
              "documentHTML"
            ])
          );

          htmlCandidates = parseConnectedPapersHTML(
            pageData?.documentHTML || "",
            state.url
          );
        } catch (error) {
          if (
            error?.isOperationAborted ||
            controller.aborted
          ) {
            throw error;
          }

          Zotero.logError(error);
        }

        const rawTranslatedRecords = translated.items.map(
          item => itemToRecord(item, source)
        );

        let translatedRecords = rawTranslatedRecords.filter(
          record => !isPageShellRecord(record, state)
        );

        const filteredPageShells =
          rawTranslatedRecords.length - translatedRecords.length;

        let isConnectedPapers = false;

        try {
          isConnectedPapers =
            /(^|\.)connectedpapers\.com$/i.test(
              new URL(state.url).hostname
            );
        } catch (_) {}

        // Connected Papers may be detected by Zotero as a generic webpage
        // while the application is still loading. Keep translated items only
        // when their normalized titles correspond to actual table papers.
        if (
          isConnectedPapers &&
          htmlCandidates.length
        ) {
          const connectedPaperTitles = new Set(
            htmlCandidates
              .map(item =>
                ZIPP_Core.normalizeTitle(item.title)
              )
              .filter(Boolean)
          );

          translatedRecords = translatedRecords.filter(
            record => {
              const titleKey =
                ZIPP_Core.normalizeTitle(record.title);

              return (
                titleKey &&
                connectedPaperTitles.has(titleKey)
              );
            }
          );
        }

        const genericRecords = [
          ...(state.standardMetadata ? [state.standardMetadata] : []),
          ...(state.candidates || []),
          ...htmlCandidates
        ].map(
          item => genericCandidateToRecord(item, source)
        );

        const detectedPageRecords = mergePageRecords(
          translatedRecords,
          genericRecords
        );
        const pageRecords = [];
        for (const record of detectedPageRecords) {
          const key = recordIdentity(record);
          if (!key || seenRecords.has(key)) continue;
          seenRecords.add(key);
          pageRecords.push(record);
        }
        records.push(...pageRecords);

        if (pageRecords.length) {
          consecutiveEmptyPages = 0;
        } else {
          consecutiveEmptyPages++;
        }

        totalHint = Math.max(totalHint, Number(state.totalHint) || 0);
        pageCounts.push(pageRecords.length || state.resultCount || 0);
        pageDurations.push(Math.max(1, Date.now() - cycleStartedAt - (controller.totalPausedMs - cyclePausedMs)));
        if (pageDurations.length > 12) pageDurations.shift();
        if (pageCounts.length > 12) pageCounts.shift();
        const estimate = progressEstimate({ sourceIndex, sourceTotal, totalHint, rawRecords: records.length, pageDurations, pageCounts });

        pageMeta.push({
          page,
          url: state.url,
          title: state.title,
          translatedRaw: rawTranslatedRecords.length,
          translated: translatedRecords.length,
          filteredPageShells,
          standardMetadata: state.standardMetadata ? 1 : 0,
          generic: genericRecords.length,
          detected: detectedPageRecords.length,
          accepted: pageRecords.length,
          translator: translated.translator,
          translationError
        });
        onProgress({
          phase: "web-page-complete",
          status: `已处理 ${hostLabel(url)} 第 ${page} 页`,
          message: `第 ${page} 页识别 ${detectedPageRecords.length} 条（Translator ${translatedRecords.length}，过滤页面壳 ${filteredPageShells}，标准元数据 ${state.standardMetadata ? 1 : 0}，列表 ${state.candidates?.length || 0}，站点适配 ${htmlCandidates.length}），新增 ${pageRecords.length} 条；累计 ${records.length} 条。`,
          sourceIndex,
          sourceTotal,
          page,
          records: records.length,
          totalHint,
          sourcePercent: estimate.sourcePercent,
          percent: estimate.overallPercent,
          etaMs: estimate.etaMs,
          etaScope: "current-source",
          indeterminate: estimate.overallPercent === null
        });

        const singleRecordDetailPage =
          isSingleRecordDetailPage({
            page,
            detectedRecordCount:
              detectedPageRecords.length,
            translatedRecordCount:
              translatedRecords.length,
            genericCandidateCount:
              state.candidates?.length || 0,
            siteCandidateCount:
              htmlCandidates.length,
            totalHint:
              state.totalHint
          });

        // A scholarly detail page can contain carousel or disclosure controls
        // that resemble pagination. Once exactly one article has been identified
        // and there is no result list, stop before calling advance().
        if (singleRecordDetailPage) {
          stopReason = "single-record-detail-page";
          break;
        }

        if (options.maxRecords > 0 && records.length >= options.maxRecords) {
          records.length = options.maxRecords;
          stopReason = "maximum-records";
          break;
        }

        if (consecutiveEmptyPages >= 2) {
          stopReason = "consecutive-empty-pages";
          break;
        }
        if (page >= 10000) throw new Error("已达到 10000 页安全上限，采集已停止。 ");

        cycleStartedAt = Date.now();
        cyclePausedMs = controller.totalPausedMs;
        await controller.delay(Math.max(0, Number(options.pageDelayMs) || 0));
        const action = await controller.race(advance(browser));
        if (!action || action.type === "done") break;

        const before = state;
        if (action.type === "url") {
          const nextURL = action.url;
          if (!nextURL || visited.has(nextURL)) break;
          currentURL = nextURL;
          state = await loadBrowser(browser, nextURL, controller);
          noChangeAdvances = 0;
        } else {
          state = await waitForAdvance(browser, before, controller);
          if (state.url === before.url && state.signature === before.signature && state.resultCount === before.resultCount && state.scrollHeight === before.scrollHeight) {
            noChangeAdvances++;
            if (noChangeAdvances >= 2) break;
          } else {
            noChangeAdvances = 0;
          }
        }
      }
    } catch (error) {
      if (error?.isOperationAborted || controller.aborted) {
        stopped = true;
        stopReason = "user-stopped";
      } else {
        throw error;
      }
    } finally {
      cleanupBrowser();
      try { browser.destroy(); } catch (_) {}

      try {
        if (
          cookieContext &&
          typeof cookieContext.dispose === "function"
        ) {
          cookieContext.dispose();
        }
      } catch (_) {}
    }

    return {
      records,
      meta: {
        file: hostLabel(url),
        url,
        format: "web-search-results",
        rows: records.length,
        pages: page,
        totalHint,
        translators: [...translatorLabels],
        pageMeta,
        stopped,
        stopReason
      },
      stopped
    };
  }

  async function crawlURLs(urls, options = {}, controller = new OperationController(), onProgress = () => {}) {
    const unique = [...new Set((urls || []).map(String).map(x => x.trim()).filter(Boolean))];
    const records = [];
    const sourceMeta = [];
    const errors = [];
    let stopped = false;
    for (let i = 0; i < unique.length; i++) {
      const url = unique[i];
      try {
        await controller.checkpoint();
        onProgress({ phase: "web-source-start", status: `正在打开 ${hostLabel(url)}`, message: `开始获取搜索结果：${url}`, sourceIndex: i, sourceTotal: unique.length, indeterminate: true });
        const result = await crawlURL(url, options, controller, onProgress, i, unique.length);
        records.push(...result.records);
        sourceMeta.push(result.meta);
        onProgress({
          phase: result.stopped ? "web-source-stopped" : "web-source-complete",
          status: result.stopped ? `已终止 ${hostLabel(url)}` : `已完成 ${hostLabel(url)}`,
          message: result.stopped
            ? `已终止当前链接；保留 ${result.records.length} 条记录。`
            : `链接处理完成：${result.meta.pages} 页，${result.records.length} 条记录。`,
          sourceIndex: i,
          sourceTotal: unique.length,
          sourcePercent: 100,
          records: records.length,
          stopped: result.stopped
        });
        if (result.stopped) {
          stopped = true;
          break;
        }
      } catch (error) {
        if (error?.isOperationAborted || controller.aborted) {
          stopped = true;
          break;
        }
        Zotero.logError(error);
        errors.push({ url, file: hostLabel(url), message: error.message || String(error) });
        sourceMeta.push({ file: hostLabel(url), url, format: "error", rows: 0, error: error.message || String(error) });
        onProgress({ phase: "web-error", status: `网页读取失败：${hostLabel(url)}`, message: `失败：${url} — ${error.message || error}`, sourceIndex: i, sourceTotal: unique.length, indeterminate: true });
      }
    }
    return { records, sourceMeta, errors, stopped };
  }

  global.ZIPP_WebCrawler = {
    OperationAbortedError,
    OperationController,
    createController: () => new OperationController(),
    crawlURLs,
    itemToRecord,
    genericCandidateToRecord,
    parseConnectedPapersHTML,
    mergePageRecords,
    recordIdentity,
    isPageShellRecord,
    shouldWaitForSemanticScholarCandidates,
    progressEstimate,
    isSingleRecordDetailPage,
    hiddenBrowserOptions,
    applyPlainUserAgent
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
