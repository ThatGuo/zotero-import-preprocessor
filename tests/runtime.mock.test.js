"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");

global.ZIPP_Core = require("../content/core.js");
global.Services = { appinfo: { OS: process.platform === "win32" ? "WINNT" : "Linux" } };
global.PathUtils = { join: path.join };
global.IOUtils = {
  makeDirectory: async target => fs.promises.mkdir(target, { recursive: true }),
  writeUTF8: async (target, contents) => fs.promises.writeFile(target, contents, "utf8")
};
global.Cc = {};
global.Ci = {};

let nextID = 100;
const savedItems = [];
const savedCollections = [];
let constructedItems = 0;
let transactionCalls = 0;
const fieldIDs = new Map();
const typeIDs = new Map();
const idFor = (map, key) => {
  if (!map.has(key)) map.set(key, map.size + 1);
  return map.get(key);
};

class MockItem {
  constructor(itemType) {
    constructedItems++;
    this.itemType = itemType;
    this.itemTypeID = idFor(typeIDs, itemType);
    this.fields = {};
    this.creators = [];
    this.tags = [];
    this.collections = [];
  }
  setField(fieldID, value) { this.fields[fieldID] = value; }
  setCreators(creators) { this.creators = creators; }
  addTag(tag) { this.tags.push(tag); }
  setCollections(ids) { this.collections = ids; }
  async save() { this.id = nextID++; savedItems.push(this); return this.id; }
}

class MockCollection {
  async save() { this.id = nextID++; savedCollections.push(this); return this.id; }
}

const targetCollection = { id: 42, name: "Existing Collection" };
const pane = {
  getSelectedLibraryID: () => 1,
  getSelectedCollection: () => targetCollection
};

global.Zotero = {
  debug() {},
  logError(error) { throw error; },
  Libraries: { get: id => ({ libraryID: id, name: "Test Library", editable: true }) },
  getActiveZoteroPane: () => pane,
  DB: {
    executeTransaction: async fn => {
      transactionCalls++;
      return fn();
    }
  },
  Item: MockItem,
  Collection: MockCollection,
  ItemTypes: { getID: type => idFor(typeIDs, type) },
  ItemFields: {
    getID: field => idFor(fieldIDs, field),
    getFieldIDFromTypeAndBase: () => 0,
    isValidForType: () => true
  },
  File: {
    putContentsAsync: async (target, contents) => fs.promises.writeFile(target, contents, "utf8")
  }
};

require("../content/zotero-runtime.js");
const runtime = global.ZIPP_Runtime;

(async () => {
  const recordA = ZIPP_Core.newRecord({
    itemType: "journalArticle",
    title: "A test article",
    authors: "Smith, Alice; Jones, Bob",
    year: "2025",
    containerTitle: "Journal of Tests",
    doi: "10.5555/test",
    pmid: "12345678",
    keywords: "archaeology; GIS"
  }, { file: "sample.csv", row: "2" });
  recordA.flags.probableDuplicate = true;
  const recordB = ZIPP_Core.newRecord({
    itemType: "book",
    title: "A test book",
    authors: "Research Institute",
    year: "2024",
    isbn: "9781402894626"
  }, { file: "sample.bib", key: "book" });

  const analysis = {
    created: new Date().toISOString(),
    paths: ["sample.csv", "sample.bib"],
    originalCount: 2,
    records: [recordA, recordB],
    events: [{ classification: "probable", keyType: "metadata", keyValue: "test", keptSource: "a", duplicateSource: "b", titleKept: "a", titleDuplicate: "b", similarity: 95, action: "kept both" }],
    sourceMeta: [{ file: "sample.csv", format: "csv", rows: 1 }, { file: "sample.bib", format: "bibtex", rows: 1 }],
    errors: []
  };

  const result = await runtime.importRecords(analysis, {
    openerWindow: { ZoteroPane: pane },
    createBatchCollection: true,
    batchName: "Batch Test",
    markProbableDuplicates: true,
    markNeedsReview: true
  });
  assert.strictEqual(result.importedCount, 2);
  assert.strictEqual(savedCollections.length, 1);
  assert.strictEqual(savedCollections[0].name, "Batch Test");
  assert.strictEqual(savedCollections[0].parentID, 42);
  assert.strictEqual(savedItems.length, 2);
  assert(savedItems[0].tags.includes("_zipp-probable-duplicate"));
  assert(savedItems[0].tags.includes("archaeology"));
  assert.strictEqual(savedItems[0].collections[0], savedCollections[0].id);
  assert.strictEqual(savedItems[0].creators.length, 2);
  assert.strictEqual(transactionCalls, 1);

  const webRecord = ZIPP_Core.newRecord({
    title: "A harvested result", authors: "Doe, Jane", year: "2026", doi: "10.9999/harvest"
  }, { file: "example.org", url: "https://example.org/search", page: "1" });
  let crawlerRecord = webRecord;
  const successfulCrawlURLs = async (urls, options, controller, onProgress) => {
    onProgress({ phase: "web-page-complete", sourceIndex: 0, sourceTotal: 1, sourcePercent: 100, page: 1, records: 1 });
    return {
      records: [crawlerRecord],
      sourceMeta: [{ file: "example.org", url: urls[0], format: "web-search-results", rows: 1, pages: 1 }],
      errors: [],
      stopped: false
    };
  };
  global.ZIPP_WebCrawler = {
    createController: () => ({ aborted: false, checkpoint: async () => {} }),
    crawlURLs: successfulCrawlURLs
  };
  const webAnalysis = await runtime.analyzeSources([], ["https://example.org/search"], {}, global.ZIPP_WebCrawler.createController(), () => {});
  assert.strictEqual(webAnalysis.originalCount, 1);
  assert.strictEqual(webAnalysis.records[0].doi, "10.9999/harvest");
  assert.strictEqual(webAnalysis.sourceMeta[0].pages, 1);
  assert.strictEqual(savedItems.length, 2);
  assert.strictEqual(constructedItems, 2);
  assert.strictEqual(transactionCalls, 1);

  global.ZIPP_WebCrawler.crawlURLs = async urls => ({
    records: [crawlerRecord],
    sourceMeta: [{
      file: "example.org",
      url: urls[0],
      format: "web-search-results",
      rows: 1,
      pages: 1,
      stopReason: "user-abort"
    }],
    errors: [],
    stopped: true
  });
  const stoppedAnalysis = await runtime.analyzeSources(
    [],
    ["https://example.org/search"],
    {},
    global.ZIPP_WebCrawler.createController(),
    () => {}
  );
  assert.strictEqual(stoppedAnalysis.stopped, true);
  assert.strictEqual(stoppedAnalysis.records.length, 1);
  assert.strictEqual(savedItems.length, 2);
  assert.strictEqual(transactionCalls, 1);

  global.ZIPP_WebCrawler.crawlURLs = async urls => ({
    records: [],
    sourceMeta: [{
      file: "example.org",
      url: urls[0],
      format: "error",
      rows: 0,
      error: "网页加载超时"
    }],
    errors: [{
      file: "example.org",
      url: urls[0],
      message: "网页加载超时"
    }],
    stopped: false
  });
  const timeoutAnalysis = await runtime.analyzeSources(
    [],
    ["https://example.org/slow"],
    {},
    global.ZIPP_WebCrawler.createController(),
    () => {}
  );
  assert.strictEqual(timeoutAnalysis.errors.length, 1);
  assert.strictEqual(timeoutAnalysis.errors[0].message, "网页加载超时");
  assert.strictEqual(timeoutAnalysis.records.length, 0);
  assert.strictEqual(savedItems.length, 2);
  assert.strictEqual(transactionCalls, 1);

  global.ZIPP_WebCrawler.crawlURLs = successfulCrawlURLs;
  crawlerRecord = ZIPP_Core.newRecord({
    title: "Missing DOI record",
    authors: "Doe, Jane",
    year: "2026"
  }, { file: "example.org", url: "https://example.org/search", page: "1" });
  let enrichmentCalls = 0;
  global.ZIPP_MetadataEnrichment = {
    async enrichRecords(records, options, controller, onProgress) {
      enrichmentCalls++;
      assert.strictEqual(options.skipExistingDOI, true);
      assert.strictEqual(controller.aborted, false);
      onProgress({ phase: "metadata-enrichment", status: "mock" });
      return {
        records: records.map(record => ZIPP_Core.newRecord({
          ...record,
          doi: "10.9999/enriched"
        }, record.source)),
        events: [{ status: "matched" }],
        errors: [],
        matched: 1,
        unmatched: 0,
        skipped: 0,
        total: 1
      };
    }
  };
  const enrichmentProgress = [];
  const enrichedAnalysis = await runtime.analyzeSources(
    [],
    ["https://example.org/search"],
    { enrichMetadata: true },
    global.ZIPP_WebCrawler.createController(),
    event => enrichmentProgress.push(event.phase)
  );
  assert.strictEqual(enrichmentCalls, 1);
  assert.strictEqual(enrichedAnalysis.records[0].doi, "10.9999/enriched");
  assert.strictEqual(enrichedAnalysis.metadataEnrichment.matched, 1);
  assert(enrichmentProgress.includes("metadata-enrichment-start"));
  assert(enrichmentProgress.includes("metadata-enrichment-complete"));
  assert.strictEqual(savedItems.length, 2);
  assert.strictEqual(constructedItems, 2);
  assert.strictEqual(transactionCalls, 1);

  const testOutputRoot = path.join(__dirname, "..", "dist", "test-runtime");
  fs.mkdirSync(testOutputRoot, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(testOutputRoot, "zipp-audit-"));
  const audit = await runtime.exportAuditPackage(tmp, analysis, result);
  const names = fs.readdirSync(audit.folder).sort();
  assert.strictEqual(names.length, 7);
  assert(names.some(name => name.endsWith(".ris")));
  assert(names.some(name => name.startsWith("Manifest_") && name.endsWith(".json")));
  assert(names.some(name => name.startsWith("Processing_Report_") && name.endsWith(".html")));

  console.log(JSON.stringify({
    imported: result.importedCount,
    collection: result.collectionName,
    auditFiles: names.length,
    analysisDatabaseWrites: 0,
    metadataEnrichmentMocked: true,
    stoppedAnalysisPreserved: true,
    timeoutErrorPreserved: true
  }, null, 2));
})().catch(error => {
  console.error(error);
  process.exit(1);
});
