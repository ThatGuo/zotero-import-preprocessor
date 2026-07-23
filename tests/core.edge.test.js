"use strict";

const assert = require("assert");
const core = require("../content/core.js");

assert.strictEqual(core.normalizeURL("www.example.org/paper"), "https://www.example.org/paper");
assert.strictEqual(core.normalizeYear("Published online: 2026-04-03"), "2026");
assert.strictEqual(core.normalizeYear("Spring 1492"), "");
assert.strictEqual(core.normalizeTitle("Café: A Study—Revisited"), "cafe a study revisited");

assert.deepStrictEqual(core.splitPeople("Smith, Alice; Jones, Bob; Smith, Alice"), [
  "Smith, Alice",
  "Jones, Bob"
]);
assert.deepStrictEqual(core.splitKeywords("GIS; landscape|GIS"), ["GIS", "landscape"]);
assert.deepStrictEqual(core.guessField("Digital Object Identifier")[0], "doi");
assert.deepStrictEqual(core.guessField("download status")[0], "");
assert.deepStrictEqual(core.mapHeaders(["Article Title", "Author Names", "Publication Year", "DOI"]), {
  "Article Title": "title",
  "Author Names": "authors",
  "Publication Year": "year",
  DOI: "doi"
});

assert.strictEqual(core.detectDelimiter("Title;Author;Year\nA;Smith;2025", ".csv"), ";");
assert.strictEqual(core.detectDelimiter("Title\tAuthor\nA\tSmith", ".tsv"), "\t");
assert.deepStrictEqual(core.parseDelimited('Title,Abstract\n"A, title","Line ""quoted"""', ","), [
  ["Title", "Abstract"],
  ["A, title", 'Line "quoted"']
]);

const malformed = core.newRecord({ url: "not-a-web-url" }, { file: "bad.csv", row: "2" });
assert(malformed.issues.includes("Missing title"));
assert(malformed.issues.includes("Missing authors"));
assert(malformed.issues.includes("Missing year"));
assert(malformed.issues.includes("URL is not an HTTP(S) address"));

const sparse = core.newRecord({ title: "Sparse" }, { file: "a.csv" });
const complete = core.newRecord({
  title: "Complete",
  authors: "Smith, Alice",
  year: "2025",
  doi: "10.5555/complete",
  abstractNote: "Abstract"
}, { file: "b.csv" });
assert(core.completenessScore(complete) > core.completenessScore(sparse));

const primary = core.newRecord({
  title: "Merged record",
  authors: "Smith, Alice",
  doi: "10.5555/merge",
  keywords: "one"
}, { file: "primary.csv" });
const secondary = core.newRecord({
  title: "Merged record",
  authors: "Jones, Bob",
  year: "2024",
  doi: "10.5555/merge",
  keywords: "two"
}, { file: "secondary.ris" });
const merged = core.mergeRecord(primary, secondary);
assert.strictEqual(merged.year, "2024");
assert.deepStrictEqual(merged.authors, ["Smith, Alice", "Jones, Bob"]);
assert.deepStrictEqual(merged.keywords, ["one", "two"]);
assert(merged.notes.includes("Merged source: secondary.ris"));

assert.deepStrictEqual(core.xlsxSharedStrings(
  "<sst><si><t>Plain</t></si><si><r><t>Rich</t></r><r><t> Text</t></r></si></sst>"
), ["Plain", "Rich Text"]);
assert.strictEqual(core.columnIndex("A1"), 0);
assert.strictEqual(core.columnIndex("AA10"), 26);

console.log(JSON.stringify({
  normalizationEdges: true,
  headerMapping: true,
  delimiterAndQuotes: true,
  validationAndCompleteness: true,
  mergeBehavior: true,
  xlsxHelpers: true
}, null, 2));
