"use strict";

const assert = require("assert");

global.ZIPP_Core = require("../content/core.js");

let requestHandler = async () => {
  throw new Error("Unexpected Crossref request");
};
const delays = [];

global.Zotero = {
  HTTP: {
    request(method, url, options) {
      assert.strictEqual(method, "GET");
      assert.strictEqual(options.responseType, "json");
      return requestHandler(url, options);
    }
  },
  Promise: {
    delay(ms) {
      delays.push(ms);
      return Promise.resolve();
    }
  },
  logError() {}
};

const enrichment = require("../content/metadata-enrichment.js");

function crossrefItem(overrides = {}) {
  return {
    DOI: "10.5555/landscape",
    type: "journal-article",
    title: ["Landscape of transcription in human cells"],
    author: [{ family: "Djebali", given: "Sarah" }],
    issued: { "date-parts": [[2012, 9, 6]] },
    "container-title": ["Nature"],
    volume: "489",
    issue: "7414",
    page: "101-108",
    publisher: "Example Publisher",
    URL: "https://doi.org/10.5555/landscape",
    ISSN: ["1234-567X"],
    abstract: "<jats:p>Mapped transcription.</jats:p>",
    language: "en",
    score: 100,
    ...overrides
  };
}

const record = ZIPP_Core.newRecord({
  title: "Landscape of transcription in human cells",
  authors: "Djebali, Sarah",
  year: "2012"
}, { file: "fixture" });

const normalized = enrichment.crossrefData(crossrefItem());
assert.strictEqual(normalized.doi, "10.5555/landscape");
assert.strictEqual(normalized.year, "2012");
assert.strictEqual(normalized.date, "2012-9-6");
assert.deepStrictEqual(normalized.authors, ["Djebali, Sarah"]);
assert.strictEqual(normalized.abstractNote, "Mapped transcription.");

const accepted = enrichment.scoreCandidate(record, crossrefItem());
assert.strictEqual(accepted.accepted, true);
assert.strictEqual(accepted.exactTitle, true);
assert.strictEqual(accepted.authorMatch, true);
assert.strictEqual(accepted.yearDelta, 0);

const rejected = enrichment.scoreCandidate(record, crossrefItem({
  DOI: "10.5555/unrelated",
  title: ["Unrelated methods for marine geology"],
  author: [{ family: "Other", given: "Author" }],
  issued: { "date-parts": [[1999]] }
}));
assert.strictEqual(rejected.accepted, false);

const merged = enrichment.mergeAcceptedRecord(record, normalized);
assert.strictEqual(merged.doi, "10.5555/landscape");
assert.strictEqual(merged.containerTitle, "Nature");
assert.strictEqual(merged.source.file, "fixture");

(async () => {
  let requests = 0;
  requestHandler = async () => {
    requests++;
    return { response: { message: { items: [crossrefItem()] } } };
  };

  const lookup = await enrichment.lookupCrossref(record, {
    rows: 5,
    timeoutMs: 1000,
    maxRetries: 0
  });
  assert.strictEqual(lookup.accepted, true);
  assert.strictEqual(lookup.requestCount, 1);
  assert.strictEqual(requests, 1);

  const existingDOI = ZIPP_Core.newRecord({
    title: "Already identified",
    doi: "10.5555/existing"
  }, { file: "existing" });
  requests = 0;
  const skipped = await enrichment.enrichRecords(
    [existingDOI],
    { skipExistingDOI: true, delayMs: 0 }
  );
  assert.strictEqual(skipped.skipped, 1);
  assert.strictEqual(skipped.matched, 0);
  assert.strictEqual(requests, 0);

  let retryAttempts = 0;
  requestHandler = async () => {
    retryAttempts++;
    if (retryAttempts === 1) {
      const error = new Error("status code 429");
      error.status = 429;
      throw error;
    }
    return { response: { message: { items: [crossrefItem()] } } };
  };
  delays.length = 0;
  const retried = await enrichment.lookupCrossref(record, {
    rows: 5,
    timeoutMs: 1000,
    maxRetries: 1,
    retryBaseMs: 500
  });
  assert.strictEqual(retried.accepted, true);
  assert.strictEqual(retryAttempts, 2);
  assert(delays.some(ms => ms >= 500));

  requestHandler = async () => ({
    response: {
      message: {
        items: [crossrefItem({
          DOI: "10.5555/unrelated",
          title: ["Unrelated methods for marine geology"],
          author: [{ family: "Other", given: "Author" }],
          issued: { "date-parts": [[1999]] }
        })]
      }
    }
  });
  const unmatched = await enrichment.enrichRecords(
    [record],
    { delayMs: 0, fallbackDelayMs: 0, maxRetries: 0 }
  );
  assert.strictEqual(unmatched.unmatched, 1);
  assert.strictEqual(unmatched.records[0], record);
  assert.strictEqual(unmatched.events[0].status, "unmatched");

  console.log(JSON.stringify({
    normalization: true,
    acceptedAndRejectedScoring: true,
    merge: true,
    existingDOISkip: true,
    retry429: true,
    unmatchedPreserved: true
  }, null, 2));
})().catch(error => {
  console.error(error);
  process.exit(1);
});
