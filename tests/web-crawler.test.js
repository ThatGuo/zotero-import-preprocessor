"use strict";
const assert = require("assert");

global.ZIPP_Core = require("../content/core.js");
global.Zotero = {
  Promise: { delay: ms => new Promise(resolve => setTimeout(resolve, ms)) }
};
require("../content/web-crawler.js");

(async () => {
  const record = global.ZIPP_WebCrawler.itemToRecord({
    itemType: "journalArticle",
    title: "A web result",
    creators: [{ creatorType: "author", firstName: "Alice", lastName: "Smith" }],
    date: "2026",
    DOI: "10.5555/WEB",
    url: "https://example.org/item"
  }, { file: "example.org", url: "https://example.org/search", page: "1" });
  assert.strictEqual(record.doi, "10.5555/web");
  assert.strictEqual(record.authors[0], "Smith, Alice");

  const generic = global.ZIPP_WebCrawler.genericCandidateToRecord({
    title: "Generic result",
    authors: "Jones, B - Journal, 2025",
    year: "2025",
    url: "https://example.org/generic"
  }, { file: "example.org", page: "1" });
  assert.strictEqual(generic.authors[0], "Jones, B");


  const browserOptions = global.ZIPP_WebCrawler.hiddenBrowserOptions(42);
  assert.strictEqual(browserOptions.userContextId, 42);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(browserOptions, "customUserAgent"), false);

  const nullContextBrowser = { browsingContext: null };
  assert.strictEqual(global.ZIPP_WebCrawler.applyPlainUserAgent(nullContextBrowser), false);

  const paused = global.ZIPP_WebCrawler.createController();
  paused.pause();
  let continued = false;
  const checkpoint = paused.checkpoint().then(() => { continued = true; });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.strictEqual(continued, false);
  paused.resume();
  await checkpoint;
  assert.strictEqual(continued, true);

  const stopped = global.ZIPP_WebCrawler.createController();
  const raced = stopped.race(new Promise(resolve => setTimeout(() => resolve("late"), 100)));
  stopped.abort();
  await assert.rejects(raced, error => error && error.isOperationAborted === true);

  console.log(JSON.stringify({ conversion: true, hiddenBrowserInitialization: true, pauseResume: true, abort: true }, null, 2));
})().catch(error => {
  console.error(error);
  process.exit(1);
});
