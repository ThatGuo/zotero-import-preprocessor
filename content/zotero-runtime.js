(function (global) {
  "use strict";

  const PREF_ROOT = "extensions.zotero-import-preprocessor.";
  const FLAT_COLUMNS = [
    "itemType", "title", "authors", "editors", "year", "date", "containerTitle", "bookTitle",
    "volume", "issue", "pages", "publisher", "place", "doi", "url", "isbn", "issn", "pmid",
    "arxiv", "abstractNote", "keywords", "language", "notes", "source", "issues", "probableDuplicate"
  ];

  function logError(error) {
    Zotero.logError(error instanceof Error ? error : new Error(String(error)));
  }

  function extensionOf(path) {
    const name = String(path || "").replace(/\\/g, "/").split("/").pop() || "";
    const idx = name.lastIndexOf(".");
    return idx >= 0 ? name.slice(idx).toLowerCase() : "";
  }

  function leafName(path) {
    return String(path || "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() || String(path || "");
  }

  function nsFile(path) {
    const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
    file.initWithPath(path);
    return file;
  }

  async function openPicker(window, title, mode, configure) {
    const fp = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
    try {
      fp.init(window.browsingContext, title, mode);
    } catch (_) {
      fp.init(window, title, mode);
    }
    configure?.(fp);
    const result = await new Promise(resolve => fp.open(resolve));
    if (result !== Ci.nsIFilePicker.returnOK && result !== Ci.nsIFilePicker.returnReplace) return null;
    return fp;
  }

  async function pickFiles(window) {
    const fp = await openPicker(window, "选择要导入的文献数据文件", Ci.nsIFilePicker.modeOpenMultiple, picker => {
      picker.appendFilter("支持的文献文件", "*.csv;*.tsv;*.xlsx;*.xlsm;*.bib;*.bibtex;*.ris;*.json");
      picker.appendFilters(Ci.nsIFilePicker.filterAll);
    });
    if (!fp) return [];
    const paths = [];
    try {
      const files = fp.files;
      while (files.hasMoreElements()) paths.push(files.getNext().QueryInterface(Ci.nsIFile).path);
    } catch (_) {
      if (fp.file) paths.push(fp.file.path);
    }
    return paths;
  }

  async function pickFolder(window, title = "选择文件夹") {
    const fp = await openPicker(window, title, Ci.nsIFilePicker.modeGetFolder);
    return fp?.file?.path || "";
  }

  function listSupportedFiles(path, recursive = true) {
    let root;
    try { root = nsFile(path); } catch (_) { return []; }
    if (!root.exists()) return [];
    if (root.isFile()) return ZIPP_Core.SUPPORTED_EXTENSIONS.has(extensionOf(root.path)) ? [root.path] : [];
    const out = [];
    const walk = dir => {
      let entries;
      try { entries = dir.directoryEntries; } catch (_) { return; }
      while (entries.hasMoreElements()) {
        const child = entries.getNext().QueryInterface(Ci.nsIFile);
        if (child.isDirectory()) {
          if (recursive) walk(child);
        } else if (ZIPP_Core.SUPPORTED_EXTENSIONS.has(extensionOf(child.path))) {
          out.push(child.path);
        }
      }
    };
    walk(root);
    return out.sort((a, b) => a.localeCompare(b));
  }

  async function readText(path) {
    if (Zotero.File?.getContentsAsync) return Zotero.File.getContentsAsync(path);
    if (global.IOUtils?.readUTF8) return IOUtils.readUTF8(path);
    const bytes = await IOUtils.read(path);
    return new TextDecoder("utf-8").decode(bytes);
  }

  function readZipStream(stream) {
    const converter = Cc["@mozilla.org/intl/converter-input-stream;1"].createInstance(Ci.nsIConverterInputStream);
    converter.init(stream, "UTF-8", 0, Ci.nsIConverterInputStream.DEFAULT_REPLACEMENT_CHARACTER);
    let output = "", chunk = {};
    try {
      while (converter.readString(0x8000, chunk) !== 0) output += chunk.value;
    } finally {
      converter.close();
    }
    return output;
  }

  function readXLSXEntries(path) {
    const file = nsFile(path);
    const zip = Cc["@mozilla.org/libjar/zip-reader;1"].createInstance(Ci.nsIZipReader);
    const entries = {};
    try {
      zip.open(file);
      const wanted = new Set(["xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/sharedStrings.xml"]);
      for (const name of wanted) {
        if (zip.hasEntry(name)) entries[name] = readZipStream(zip.getInputStream(name));
      }
      const sheets = zip.findEntries("xl/worksheets/*.xml");
      while (sheets.hasMore()) {
        const name = sheets.getNext();
        entries[name] = readZipStream(zip.getInputStream(name));
      }
    } finally {
      try { zip.close(); } catch (_) {}
    }
    return entries;
  }

  async function parsePath(path) {
    const ext = extensionOf(path);
    const source = { file: leafName(path), path };
    let parsed;
    if (ext === ".csv" || ext === ".tsv") {
      parsed = ZIPP_Core.parseCSVContent(await readText(path), source, ext);
    } else if (ext === ".bib" || ext === ".bibtex") {
      parsed = ZIPP_Core.parseBibContent(await readText(path), source);
    } else if (ext === ".ris") {
      parsed = ZIPP_Core.parseRISContent(await readText(path), source);
    } else if (ext === ".json") {
      parsed = ZIPP_Core.parseCSLJSONContent(await readText(path), source);
    } else if (ext === ".xlsx" || ext === ".xlsm") {
      parsed = ZIPP_Core.parseXLSXPackage(readXLSXEntries(path), source);
    } else {
      throw new Error(`不支持的文件格式：${ext || leafName(path)}`);
    }
    return { ...parsed, meta: { file: leafName(path), path, extension: ext, ...parsed.meta } };
  }

  async function analyzeFiles(paths, onProgress = () => {}) {
    const uniquePaths = [...new Set(paths)].filter(path => ZIPP_Core.SUPPORTED_EXTENSIONS.has(extensionOf(path)));
    const records = [], sourceMeta = [], errors = [];
    for (let i = 0; i < uniquePaths.length; i++) {
      const path = uniquePaths[i];
      onProgress({ phase: "read", index: i, total: uniquePaths.length, path, message: `读取：${leafName(path)}` });
      try {
        const parsed = await parsePath(path);
        records.push(...parsed.records);
        sourceMeta.push(parsed.meta);
        onProgress({ phase: "parsed", index: i + 1, total: uniquePaths.length, path, message: `识别 ${parsed.records.length} 条记录：${leafName(path)}` });
      } catch (error) {
        logError(error);
        errors.push({ file: leafName(path), path, message: error.message || String(error) });
        sourceMeta.push({ file: leafName(path), path, extension: extensionOf(path), format: "error", rows: 0, error: error.message || String(error) });
        onProgress({ phase: "error", index: i + 1, total: uniquePaths.length, path, message: `失败：${leafName(path)} — ${error.message || error}` });
      }
    }
    onProgress({ phase: "dedupe", index: uniquePaths.length, total: uniquePaths.length, message: "执行标识符去重与疑似重复检查…" });
    const deduped = ZIPP_Core.deduplicate(records);
    return {
      created: new Date().toISOString(),
      paths: uniquePaths,
      originalCount: records.length,
      records: deduped.records,
      events: deduped.events,
      sourceMeta,
      errors
    };
  }

  async function analyzeSources(paths, urls, webOptions = {}, controller = null, onProgress = () => {}) {
    controller = controller || global.ZIPP_WebCrawler?.createController?.();
    const uniquePaths = [...new Set(paths || [])].filter(path => ZIPP_Core.SUPPORTED_EXTENSIONS.has(extensionOf(path)));
    const uniqueURLs = [...new Set((urls || []).map(String).map(x => x.trim()).filter(Boolean))];
    const totalSources = uniqueURLs.length + uniquePaths.length;
    const records = [], sourceMeta = [], errors = [];
    let stopped = false;
    let metadataEnrichment = null;

    const emitWebProgress = event => {
      let percent = null;
      const sourceIndex = Number(event.sourceIndex);
      if (Number.isFinite(sourceIndex)) {
        if (Number.isFinite(event.sourcePercent)) {
          percent = ((sourceIndex + event.sourcePercent / 100) / Math.max(totalSources, 1)) * 100;
        } else if (["web-source-complete", "web-source-stopped", "web-error"].includes(event.phase)) {
          percent = ((sourceIndex + 1) / Math.max(totalSources, 1)) * 100;
        }
      }
      onProgress({
        ...event,
        sourceTotal: totalSources,
        percent,
        indeterminate: percent === null
      });
    };

    if (uniqueURLs.length) {
      if (!global.ZIPP_WebCrawler) throw new Error("网页采集模块未加载。请重启 Zotero 后重试。");
      const web = await global.ZIPP_WebCrawler.crawlURLs(uniqueURLs, webOptions, controller, emitWebProgress);
      records.push(...web.records);
      sourceMeta.push(...web.sourceMeta);
      errors.push(...web.errors);
      stopped = !!web.stopped;
    }

    if (!stopped) {
      for (let i = 0; i < uniquePaths.length; i++) {
        try {
          await controller?.checkpoint?.();
        } catch (error) {
          if (error?.isOperationAborted || controller?.aborted) {
            stopped = true;
            break;
          }
          throw error;
        }
        const path = uniquePaths[i];
        const sourceIndex = uniqueURLs.length + i;
        onProgress({
          phase: "read",
          index: i,
          total: uniquePaths.length,
          sourceIndex,
          sourceTotal: totalSources,
          percent: totalSources ? (sourceIndex / totalSources) * 100 : null,
          status: `正在读取本地文件 ${i + 1}/${uniquePaths.length}`,
          path,
          message: `读取：${leafName(path)}`
        });
        try {
          const parsed = await parsePath(path);
          records.push(...parsed.records);
          sourceMeta.push(parsed.meta);
          onProgress({
            phase: "parsed",
            index: i + 1,
            total: uniquePaths.length,
            sourceIndex,
            sourceTotal: totalSources,
            percent: totalSources ? ((sourceIndex + 1) / totalSources) * 100 : null,
            status: `已读取本地文件 ${i + 1}/${uniquePaths.length}`,
            path,
            records: records.length,
            message: `识别 ${parsed.records.length} 条记录：${leafName(path)}`
          });
        } catch (error) {
          if (error?.isOperationAborted || controller?.aborted) {
            stopped = true;
            break;
          }
          logError(error);
          errors.push({ file: leafName(path), path, message: error.message || String(error) });
          sourceMeta.push({ file: leafName(path), path, extension: extensionOf(path), format: "error", rows: 0, error: error.message || String(error) });
          onProgress({
            phase: "error",
            index: i + 1,
            total: uniquePaths.length,
            sourceIndex,
            sourceTotal: totalSources,
            percent: totalSources ? ((sourceIndex + 1) / totalSources) * 100 : null,
            path,
            message: `失败：${leafName(path)} — ${error.message || error}`
          });
        }
      }
    }

    if (
      !stopped &&
      webOptions.enrichMetadata &&
      records.length
    ) {
      try {
        if (!global.ZIPP_MetadataEnrichment) {
          throw new Error(
            "元数据补全模块未加载。请重启 Zotero 后重试。"
          );
        }

        const missingDOICount =
          records.filter(record => !record.doi).length;

        onProgress({
          phase: "metadata-enrichment-start",
          percent: null,
          status: "正在使用 Crossref 补全元数据",
          message:
            `开始补全 ${missingDOICount} 条缺少 DOI 的记录…`,
          indeterminate: true
        });

        metadataEnrichment =
          await global.ZIPP_MetadataEnrichment.enrichRecords(
            records,
            {
              rows: 20,
              timeoutMs: 20000,
              delayMs: 1100,
              maxRetries: 4,
              retryBaseMs: 1500,
              fallbackDelayMs: 500,
              skipExistingDOI: true
            },
            controller,
            event => {
              onProgress({
                ...event,
                percent: null,
                status:
                  event.status ||
                  "正在使用 Crossref 补全元数据",
                indeterminate: true
              });
            }
          );

        records.splice(
          0,
          records.length,
          ...metadataEnrichment.records
        );


        onProgress({
          phase: "metadata-enrichment-complete",
          percent: 98,
          status: "Crossref 元数据补全完成",
          message:
            `Crossref 补全完成：匹配 ${metadataEnrichment.matched} 条，` +
            `未匹配 ${metadataEnrichment.unmatched} 条，` +
            `跳过已有 DOI ${metadataEnrichment.skipped} 条，` +
            `错误 ${metadataEnrichment.errors.length} 条。`,
          indeterminate: false
        });
      } catch (error) {
        if (
          error?.isOperationAborted ||
          controller?.aborted
        ) {
          stopped = true;
        } else {
          logError(error);

          errors.push({
            file: "Crossref",
            message:
              error?.message ||
              String(error)
          });

          onProgress({
            phase: "metadata-enrichment-error",
            percent: null,
            status: "Crossref 元数据补全失败",
            message:
              `Crossref 补全失败：${error?.message || error}`,
            indeterminate: true
          });
        }
      }
    }

    onProgress({ phase: "dedupe", percent: stopped ? null : 99, status: "正在执行去重与审核检查", message: "执行标识符去重与疑似重复检查…", indeterminate: stopped });
    const deduped = ZIPP_Core.deduplicate(records);
    const analysis = {
      created: new Date().toISOString(),
      paths: uniquePaths,
      urls: uniqueURLs,
      originalCount: records.length,
      records: deduped.records,
      events: deduped.events,
      sourceMeta,
      errors,
      metadataEnrichment,
      stopped
    };
    onProgress({
      phase: stopped ? "stopped" : "complete",
      percent: 100,
      status: stopped ? "操作已终止，已保留现有结果" : "分析完成",
      records: analysis.records.length,
      message: stopped
        ? `已终止；保留 ${analysis.originalCount} 条已获取记录，去重后 ${analysis.records.length} 条。`
        : `分析完成：${analysis.originalCount} 条原始记录，去重后 ${analysis.records.length} 条。`
    });
    return analysis;
  }

  function getTarget(openerWindow) {
    const pane = openerWindow?.ZoteroPane || Zotero.getActiveZoteroPane?.();
    if (!pane) throw new Error("无法读取当前 Zotero 窗口。");
    const libraryID = pane.getSelectedLibraryID();
    const library = Zotero.Libraries.get(libraryID);
    if (!library) throw new Error("无法读取目标 Zotero 库。");
    if (library.editable === false) throw new Error("当前 Zotero 库为只读，不能导入条目。");
    const collection = pane.getSelectedCollection?.() || null;
    return { pane, libraryID, library, collection };
  }

  function displayNameForLibrary(library) {
    return library?.name || library?.libraryType || "Zotero Library";
  }

  function displayNameForCollection(collection) {
    return collection?.name || "（当前库根目录）";
  }

  function parseCreator(name, creatorType) {
    const value = ZIPP_Core.text(name);
    if (!value) return null;
    if (value.includes(",")) {
      const [lastName, ...rest] = value.split(",");
      return { firstName: rest.join(",").trim(), lastName: lastName.trim(), creatorType };
    }
    const parts = value.split(/\s+/).filter(Boolean);
    if (parts.length === 1) return { lastName: value, fieldMode: 1, creatorType };
    const lastName = parts.pop();
    return { firstName: parts.join(" "), lastName, creatorType };
  }

  function setFieldIfValid(item, field, value) {
    value = ZIPP_Core.text(value);
    if (!value) return false;
    try {
      const fieldID = Zotero.ItemFields.getID(field);
      const typeID = item.itemTypeID || Zotero.ItemTypes.getID(item.itemType);
      if (!fieldID || !typeID) return false;
      const mappedFieldID = Zotero.ItemFields.getFieldIDFromTypeAndBase?.(typeID, field) || 0;
      const targetFieldID = mappedFieldID || fieldID;
      if (!Zotero.ItemFields.isValidForType(targetFieldID, typeID)) return false;
      item.setField(targetFieldID, value);
      return true;
    } catch (_) {
      return false;
    }
  }

  function applyRecordToItem(item, record, options) {
    setFieldIfValid(item, "title", record.title || "[Untitled]");
    setFieldIfValid(item, "date", record.date || record.year);
    setFieldIfValid(item, "volume", record.volume);
    setFieldIfValid(item, "issue", record.issue);
    setFieldIfValid(item, "pages", record.pages);
    setFieldIfValid(item, "publisher", record.publisher);
    setFieldIfValid(item, "place", record.place);
    setFieldIfValid(item, "url", record.url || (record.doi ? `https://doi.org/${record.doi}` : ""));
    setFieldIfValid(item, "abstractNote", record.abstractNote);
    setFieldIfValid(item, "language", record.language);

    const container = record.containerTitle || record.bookTitle;
    if (item.itemType === "conferencePaper") setFieldIfValid(item, "proceedingsTitle", record.bookTitle || container);
    else if (item.itemType === "bookSection") setFieldIfValid(item, "bookTitle", record.bookTitle || container);
    else setFieldIfValid(item, "publicationTitle", container);

    const extra = [];
    if (record.doi && !setFieldIfValid(item, "DOI", record.doi)) extra.push(`DOI: ${record.doi}`);
    if (record.isbn && !setFieldIfValid(item, "ISBN", record.isbn)) extra.push(`ISBN: ${record.isbn}`);
    if (record.issn && !setFieldIfValid(item, "ISSN", record.issn)) extra.push(`ISSN: ${record.issn}`);
    if (record.pmid) extra.push(`PMID: ${record.pmid}`);
    if (record.arxiv) extra.push(`arXiv: ${record.arxiv}`);
    if (record.notes) extra.push(record.notes);
    if (record.source) extra.push(`Imported from: ${ZIPP_Core.sourceLabel(record.source)}`);
    if (record.issues?.length) extra.push(`Preprocessor review: ${record.issues.join(" | ")}`);
    setFieldIfValid(item, "extra", extra.join("\n"));

    const creators = [
      ...(record.authors || []).map(name => parseCreator(name, "author")),
      ...(record.editors || []).map(name => parseCreator(name, "editor"))
    ].filter(Boolean);
    try {
      item.setCreators(creators);
    } catch (error) {
      logError(error);
      item.setCreators((record.authors || []).map(name => parseCreator(name, "author")).filter(Boolean));
    }

    for (const tag of record.keywords || []) {
      try { item.addTag(tag); } catch (_) {}
    }
    if (options.markProbableDuplicates && record.flags?.probableDuplicate) {
      try { item.addTag("_zipp-probable-duplicate"); } catch (_) {}
    }
    if (options.markNeedsReview && record.issues?.length) {
      try { item.addTag("_zipp-needs-review"); } catch (_) {}
    }
  }

  async function importRecords(analysis, options, onProgress = () => {}) {
    if (!analysis?.records?.length) throw new Error("没有可导入的记录。");
    const target = getTarget(options.openerWindow);
    let targetCollection = target.collection;
    const itemIDs = [];

    await Zotero.DB.executeTransaction(async () => {
      if (options.createBatchCollection) {
        const collection = new Zotero.Collection();
        collection.libraryID = target.libraryID;
        collection.name = ZIPP_Core.text(options.batchName) || `Imported ${new Date().toLocaleString()}`;
        if (target.collection) collection.parentID = target.collection.id;
        await collection.save();
        targetCollection = collection;
      }

      for (let i = 0; i < analysis.records.length; i++) {
        const record = analysis.records[i];
        onProgress({ phase: "import", index: i, total: analysis.records.length, message: `导入 ${i + 1}/${analysis.records.length}：${record.title || "[Untitled]"}` });
        let itemType = record.itemType || "journalArticle";
        try {
          if (!Zotero.ItemTypes.getID(itemType)) itemType = "document";
        } catch (_) {
          itemType = "document";
        }
        const item = new Zotero.Item(itemType);
        item.libraryID = target.libraryID;
        if (targetCollection) item.setCollections([targetCollection.id]);
        applyRecordToItem(item, record, options);
        await item.save();
        itemIDs.push(item.id);
      }
    });

    onProgress({ phase: "done", index: analysis.records.length, total: analysis.records.length, message: `已导入 ${itemIDs.length} 条记录。` });
    return {
      importedCount: itemIDs.length,
      itemIDs,
      libraryID: target.libraryID,
      libraryName: displayNameForLibrary(target.library),
      collectionID: targetCollection?.id || null,
      collectionName: displayNameForCollection(targetCollection)
    };
  }

  function timestamp() {
    const d = new Date();
    const pad = n => String(n).padStart(2, "0");
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  }

  async function ensureDirectory(path) {
    if (global.IOUtils?.makeDirectory) {
      await IOUtils.makeDirectory(path, { createAncestors: true, ignoreExisting: true });
      return;
    }
    const file = nsFile(path);
    if (!file.exists()) file.create(Ci.nsIFile.DIRECTORY_TYPE, 0o755);
  }

  async function writeText(path, contents) {
    if (Zotero.File?.putContentsAsync) {
      await Zotero.File.putContentsAsync(path, contents);
      return;
    }
    await IOUtils.writeUTF8(path, contents);
  }

  function joinPath(...parts) {
    if (global.PathUtils?.join) return PathUtils.join(...parts);
    return parts.join(Services.appinfo.OS === "WINNT" ? "\\" : "/");
  }

  async function exportAuditPackage(basePath, analysis, importResult = null) {
    if (!basePath) throw new Error("尚未选择审计包输出目录。");
    const stamp = timestamp();
    const folder = joinPath(basePath, `Zotero_Import_Audit_${stamp}`);
    await ensureDirectory(folder);

    const flat = analysis.records.map(ZIPP_Core.flatRecord);
    const review = flat.filter(row => row.issues || row.probableDuplicate);
    const duplicateColumns = ["classification", "keyType", "keyValue", "keptSource", "duplicateSource", "titleKept", "titleDuplicate", "similarity", "action"];
    const summary = { ...analysis, importResult, created: new Date().toISOString() };
    const manifest = {
      plugin: "Zotero Import Preprocessor",
      version: global.Zotero?.ZoteroImportPreprocessor?.version || "1.2.0",
      created: summary.created,
      inputFiles: analysis.paths,
      inputURLs: analysis.urls || [],
      stopped: !!analysis.stopped,
      originalCount: analysis.originalCount,
      uniqueCount: analysis.records.length,
      exactMerged: analysis.events.filter(x => x.classification === "exact").length,
      probableDuplicates: analysis.events.filter(x => x.classification === "probable").length,
      needsReview: analysis.records.filter(x => x.issues?.length).length,
      errors: analysis.errors,
      importResult
    };

    const files = [
      [`Zotero_Import_${stamp}.ris`, ZIPP_Core.recordsToRIS(analysis.records)],
      [`Identifiers_${stamp}.txt`, ZIPP_Core.identifiersText(analysis.records)],
      [`Normalized_Records_${stamp}.csv`, ZIPP_Core.rowsToCSV(flat, FLAT_COLUMNS)],
      [`Needs_Review_${stamp}.csv`, ZIPP_Core.rowsToCSV(review, FLAT_COLUMNS)],
      [`Duplicates_${stamp}.csv`, ZIPP_Core.rowsToCSV(analysis.events, duplicateColumns)],
      [`Processing_Report_${stamp}.html`, ZIPP_Core.reportHTML(summary)],
      [`Manifest_${stamp}.json`, JSON.stringify(manifest, null, 2) + "\n"]
    ];
    for (const [name, contents] of files) await writeText(joinPath(folder, name), contents);
    return { folder, files: files.map(([name]) => name) };
  }

  function revealPath(path) {
    try {
      if (Zotero.File?.reveal) {
        Zotero.File.reveal(path);
        return;
      }
      const file = nsFile(path);
      if (file.isDirectory()) file.launch();
      else file.reveal();
    } catch (error) {
      logError(error);
    }
  }

  const api = {
    PREF_ROOT,
    extensionOf,
    leafName,
    pickFiles,
    pickFolder,
    listSupportedFiles,
    analyzeFiles,
    analyzeSources,
    getTarget,
    displayNameForLibrary,
    displayNameForCollection,
    importRecords,
    exportAuditPackage,
    revealPath
  };

  global.ZIPP_Runtime = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
