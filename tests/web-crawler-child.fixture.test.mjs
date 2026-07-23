import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const { parseHTML, SimpleDOMParser } = require("./helpers/simple-dom.js");
const core = require("../content/core.js");

globalThis.JSWindowActorChild = class {};
globalThis.ZIPP_Core = core;
globalThis.Zotero = {
  Promise: { delay: () => Promise.resolve() }
};
globalThis.DOMParser = SimpleDOMParser;

const actorPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "content",
  "actors",
  "webCrawlerChild.mjs"
);
const actorModule = await import(pathToFileURL(actorPath).href);
const actor = actorModule.ZIPPWebCrawlerTestAPI;
require("../content/web-crawler.js");
const crawler = globalThis.ZIPP_WebCrawler;

const fixtures = path.join(path.dirname(actorPath), "..", "..", "tests", "fixtures");
const fixture = name => fs.readFileSync(path.join(fixtures, name), "utf8");

async function zeroExtractionState(document) {
  assert.strictEqual(actor.extractStandardMetadata(document), null);
  assert.deepStrictEqual(actor.extractCandidates(document), []);

  const child = new actorModule.ZIPPWebCrawlerChild();
  child.document = document;
  const state = await child.receiveMessage({ name: "getState" });

  assert.strictEqual(state.resultCount, 0);
  assert.deepStrictEqual(state.candidates, []);
  assert.strictEqual(state.standardMetadata, null);
  return state;
}

const semanticDocument = parseHTML(
  fixture("semantic-scholar-page1.html"),
  "https://www.semanticscholar.org/search?q=transcription&page=1"
);
const semanticCandidates = actor.extractCandidates(semanticDocument);
assert.strictEqual(semanticCandidates.length, 10);
assert.strictEqual(semanticCandidates[0].title, "Paper 01");
assert.strictEqual(semanticCandidates[0].metadataSource, "semantic-scholar-result-card");
assert.deepStrictEqual(semanticCandidates[0].authors, ["Author 01"]);
assert.strictEqual(semanticCandidates[0].containerTitle, "Journal A");
assert.strictEqual(semanticCandidates[0].year, "2020");
assert.strictEqual(semanticCandidates[0].abstractNote, "Summary 01");
const semanticAdvance = actor.advance(semanticDocument);
assert.strictEqual(semanticAdvance.type, "url");
assert.strictEqual(semanticAdvance.url, "https://www.semanticscholar.org/search?page=2");

assert.strictEqual(crawler.shouldWaitForSemanticScholarCandidates(
  { url: "https://www.semanticscholar.org/search?page=1" },
  { url: "https://www.semanticscholar.org/search?page=2", candidates: [] },
  1000,
  3000,
  5000
), true);
assert.strictEqual(crawler.shouldWaitForSemanticScholarCandidates(
  { url: "https://www.semanticscholar.org/search?page=1" },
  { url: "https://www.semanticscholar.org/search?page=2", candidates: [] },
  1000,
  7000,
  5000
), false);

const natureDocument = parseHTML(
  fixture("nature-detail.html"),
  "https://www.nature.com/articles/nature11233"
);
const natureMetadata = actor.extractStandardMetadata(natureDocument);
assert(natureMetadata);
assert.strictEqual(natureMetadata.title, "Landscape of transcription in human cells");
assert.strictEqual(natureMetadata.doi, "10.1038/nature11233");
assert.strictEqual(natureMetadata.containerTitle, "Nature");
assert.strictEqual(actor.extractCandidates(natureDocument).length, 0);
const natureTranslated = crawler.itemToRecord({
  itemType: "journalArticle",
  title: "Landscape of transcription in human cells",
  creators: [{ creatorType: "author", firstName: "Sarah", lastName: "Djebali" }],
  date: "2012",
  DOI: "10.1038/nature11233",
  url: "https://www.nature.com/articles/nature11233"
}, { file: "nature.com", page: "1" });
const natureStandard = crawler.genericCandidateToRecord(
  natureMetadata,
  { file: "nature.com", page: "1" }
);
const natureMerged = crawler.mergePageRecords([natureTranslated], [natureStandard]);
assert.strictEqual(natureMerged.length, 1);
assert.strictEqual(natureMerged[0].doi, "10.1038/nature11233");
assert.strictEqual(crawler.isSingleRecordDetailPage({
  page: 1,
  detectedRecordCount: 1,
  translatedRecordCount: 1,
  genericCandidateCount: 0,
  siteCandidateCount: 0,
  totalHint: 0
}), true);
assert.strictEqual(crawler.isSingleRecordDetailPage({
  page: 1,
  detectedRecordCount: 1,
  translatedRecordCount: 1,
  genericCandidateCount: 0,
  siteCandidateCount: 0,
  totalHint: 20
}), false);

const pubmedDocument = parseHTML(
  fixture("pubmed-translator-only.html"),
  "https://pubmed.ncbi.nlm.nih.gov/?term=transcription"
);
assert.strictEqual(actor.extractCandidates(pubmedDocument).length, 0);
const pubmedTranslated = [1, 2, 3, 4].map(index => crawler.itemToRecord({
  itemType: "journalArticle",
  title: `PubMed translated record ${index}`,
  creators: [{ creatorType: "author", lastName: `Author${index}` }],
  date: "2025",
  DOI: `10.5555/pubmed-${index}`
}, { file: "pubmed.ncbi.nlm.nih.gov", page: "1" }));
assert.strictEqual(crawler.mergePageRecords(pubmedTranslated, []).length, 4);
assert.deepStrictEqual(actor.advance(pubmedDocument), {
  type: "done",
  reason: "no-generic-result-list"
});

const scrollingDocument = parseHTML(
  fixture("pagination-and-scroll.html"),
  "https://example.org/search"
);
assert.strictEqual(actor.extractCandidates(scrollingDocument).length, 2);
const loadMore = scrollingDocument.querySelector("#ordinary-load-more");
assert(actor.paginationScore(loadMore) < 50);
const scrollAction = actor.advance(scrollingDocument);
assert.strictEqual(scrollAction.type, "scroll");
assert.strictEqual(scrollAction.after, 1600);
const bottomAction = actor.advance(scrollingDocument);
assert.deepStrictEqual(bottomAction, {
  type: "done",
  reason: "already-at-page-bottom"
});

const authDocument = parseHTML(
  fixture("authentication-page.html"),
  "https://example.org/login"
);
const auth = actor.authenticationState(authDocument);
assert.strictEqual(auth.required, true);
assert.strictEqual(auth.captcha, true);

const acmDocument = parseHTML(
  fixture("acm-detail-unparsed.html"),
  "https://dl.acm.org/doi/10.1145/3290605.3300233"
);
const acmState = await zeroExtractionState(acmDocument);
assert.strictEqual(acmState.authRequired, false);
assert.strictEqual(acmState.authKind, "");
assert.deepStrictEqual(actor.advance(acmDocument), {
  type: "done",
  reason: "no-generic-result-list"
});

const googleScholarDocument = parseHTML(
  fixture("google-scholar-unusual-traffic.html"),
  "https://scholar.google.com/sorry/index?continue=https://scholar.google.com/"
);
const googleScholarState = await zeroExtractionState(googleScholarDocument);
const googleScholarAuth = actor.authenticationState(googleScholarDocument);
assert.strictEqual(googleScholarAuth.required, true);
assert.strictEqual(googleScholarAuth.kind, "human-verification");
assert.strictEqual(googleScholarAuth.captcha, true);
assert.strictEqual(googleScholarState.authRequired, true);
assert.strictEqual(googleScholarState.authKind, "human-verification");

const jstorDocument = parseHTML(
  fixture("jstor-access-check.html"),
  "https://www.jstor.org/stable/26332069"
);
const jstorState = await zeroExtractionState(jstorDocument);
const jstorAuth = actor.authenticationState(jstorDocument);
assert.strictEqual(jstorAuth.required, true);
assert.strictEqual(jstorAuth.kind, "human-verification");
assert.strictEqual(jstorAuth.captcha, true);
assert.strictEqual(jstorState.authRequired, true);
assert.strictEqual(jstorState.authKind, "human-verification");

const webOfScienceDocument = parseHTML(
  fixture("web-of-science-login.html"),
  "https://access.clarivate.com/login?app=wos"
);
const webOfScienceState = await zeroExtractionState(webOfScienceDocument);
const webOfScienceAuth = actor.authenticationState(webOfScienceDocument);
assert.strictEqual(webOfScienceAuth.required, true);
assert.strictEqual(webOfScienceAuth.kind, "institution-login");
assert.strictEqual(webOfScienceAuth.visiblePassword, false);
assert.strictEqual(webOfScienceAuth.captcha, false);
assert.strictEqual(webOfScienceState.authRequired, true);
assert.strictEqual(webOfScienceState.authKind, "institution-login");

const cnkiDocument = parseHTML(
  fixture("cnki-security-error.html"),
  "about:certerror?e=nssFailure2&u=https%3A%2F%2Fwww.cnki.net%2F"
);
const cnkiState = await zeroExtractionState(cnkiDocument);
assert.strictEqual(cnkiState.authRequired, false);
assert.strictEqual(cnkiState.authKind, "");
assert.deepStrictEqual(actor.advance(cnkiDocument), {
  type: "done",
  reason: "no-generic-result-list"
});

const shellRecord = core.newRecord({
  itemType: "webpage",
  title: "Search results",
  url: "https://example.org/search"
});
assert.strictEqual(crawler.isPageShellRecord(shellRecord, {
  title: "Search results",
  url: "https://example.org/search"
}), true);
const identifiedRecord = core.newRecord({
  title: "Search results",
  doi: "10.5555/real"
});
assert.strictEqual(crawler.isPageShellRecord(identifiedRecord, {
  title: "Search results",
  url: "https://example.org/search"
}), false);

const connectedHTML = fixture("connected-papers-list.html");
const connected = crawler.parseConnectedPapersHTML(
  connectedHTML,
  "https://www.connectedpapers.com/main/example/list"
);
assert.strictEqual(connected.length, 41);
const duplicateDOIs = [
  "10.1101/gr.135350.111",
  "10.1016/j.cell.2010.09.001",
  "10.1101/gr.146506.112"
];
const connectedRecords = connected.map((item, index) => {
  let doi;
  if (index < 6) doi = duplicateDOIs[Math.floor(index / 2)];
  else doi = `10.5555/connected-${index}`;
  return core.newRecord({ ...item, doi }, { file: "connectedpapers.com" });
});
const connectedDeduped = core.deduplicate(connectedRecords);
assert.strictEqual(connectedDeduped.records.length, 38);
assert.strictEqual(
  connectedDeduped.events.filter(event => event.classification === "exact").length,
  3
);
assert.deepStrictEqual(
  connectedDeduped.events
    .filter(event => event.classification === "exact")
    .map(event => event.keyValue),
  duplicateDOIs
);

const estimate = crawler.progressEstimate({
  sourceIndex: 0,
  sourceTotal: 2,
  totalHint: 20,
  rawRecords: 10,
  pageDurations: [1000, 1000],
  pageCounts: [5, 5]
});
assert.strictEqual(estimate.sourcePercent, 50);
assert.strictEqual(estimate.overallPercent, 25);
assert.strictEqual(estimate.etaMs, 2000);

console.log(JSON.stringify({
  semanticScholarCards: semanticCandidates.length,
  semanticScholarNext: true,
  semanticScholarEmptyGrace: true,
  natureMetadataAndStop: true,
  natureTranslatorMetadataMerge: true,
  pubmedNoGenericStop: true,
  pubmedTranslatorRecordsPreserved: 4,
  scrollFallbackGuard: true,
  authenticationDetection: true,
  acmSafeZeroResult: true,
  googleScholarHumanVerification: true,
  jstorHumanVerification: true,
  webOfScienceInstitutionLogin: true,
  cnkiSecurityErrorSafeZeroResult: true,
  pageShellFilter: true,
  connectedPapersRaw: connected.length,
  connectedPapersDeduped: connectedDeduped.records.length,
  connectedPapersExactMerges: 3,
  progressEstimate: true
}, null, 2));
