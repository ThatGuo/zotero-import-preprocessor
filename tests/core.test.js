"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const core = require("../content/core.js");

const examples = path.join(__dirname, "..", "examples");

assert.strictEqual(core.normalizeDOI("https://doi.org/10.1000/ABC.123"), "10.1000/abc.123");
assert.strictEqual(core.normalizeISBN("978-1-4028-9462-6"), "9781402894626");
assert.strictEqual(core.normalizeISSN("1234 567X"), "1234-567X");
assert.strictEqual(core.normalizePMID("PMID: 12345678"), "12345678");
assert.strictEqual(core.normalizeArXiv("https://arxiv.org/abs/2401.01234v2"), "2401.01234v2");

const csv = core.parseCSVContent(fs.readFileSync(path.join(examples, "sample.csv"), "utf8"), { file: "sample.csv" }, ".csv");
const bib = core.parseBibContent(fs.readFileSync(path.join(examples, "sample.bib"), "utf8"), { file: "sample.bib" });
const ris = core.parseRISContent(fs.readFileSync(path.join(examples, "sample.ris"), "utf8"), { file: "sample.ris" });
const csl = core.parseCSLJSONContent(fs.readFileSync(path.join(examples, "sample_csl.json"), "utf8"), { file: "sample_csl.json" });

for (const parsed of [csv, bib, ris, csl]) {
  assert(parsed.records.length > 0);
  assert(parsed.records.every(record => Array.isArray(record.authors)));
  assert(parsed.records.every(record => Array.isArray(record.issues)));
}

const workbook = `<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Records" sheetId="1" r:id="rId1"/></sheets></workbook>`;
const rels = `<?xml version="1.0"?><Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`;
const shared = `<?xml version="1.0"?><sst><si><t>Title</t></si><si><t>DOI</t></si><si><t>Author</t></si><si><t>Test Article</t></si><si><t>10.5555/TEST</t></si><si><t>Smith, Alice</t></si></sst>`;
const sheet = `<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2" t="s"><v>5</v></c></row></sheetData></worksheet>`;
const xlsx = core.parseXLSXPackage({
  "xl/workbook.xml": workbook,
  "xl/_rels/workbook.xml.rels": rels,
  "xl/sharedStrings.xml": shared,
  "xl/worksheets/sheet1.xml": sheet
}, { file: "test.xlsx" });
assert.strictEqual(xlsx.records.length, 1);
assert.strictEqual(xlsx.records[0].doi, "10.5555/test");
assert.strictEqual(xlsx.records[0].authors[0], "Smith, Alice");

const exactA = core.newRecord({ title: "Title A", authors: "Smith, Alice", year: "2024", doi: "10.1000/a" }, { file: "a.csv" });
const exactB = core.newRecord({ title: "Title A extended", authors: "Smith, Alice", year: "2024", doi: "https://doi.org/10.1000/A", abstractNote: "More complete" }, { file: "b.ris" });
const probableA = core.newRecord({ title: "Landscape Archaeology: Visibility", authors: "Jones, B", year: "2020" }, { file: "c.csv" });
const probableB = core.newRecord({ title: "Landscape Archaeology Visibility", authors: "Jones, Ben", year: "2021" }, { file: "d.csv" });
const deduped = core.deduplicate([exactA, exactB, probableA, probableB], 90);
assert.strictEqual(deduped.records.length, 3);
assert.strictEqual(deduped.events.filter(x => x.classification === "exact").length, 1);
assert.strictEqual(deduped.events.filter(x => x.classification === "probable").length, 1);
assert(deduped.records.filter(x => x.flags.probableDuplicate).length === 2);

const risOut = core.recordsToRIS(deduped.records);
assert(risOut.includes("TY  -"));
assert(risOut.includes("ER  -"));
const risRoundTrip = core.parseRISContent(risOut, { file: "roundtrip.ris" });
assert.strictEqual(risRoundTrip.records.length, deduped.records.length);

const csvOut = core.rowsToCSV(deduped.records.map(core.flatRecord), ["title", "doi", "authors"]);
assert(csvOut.startsWith("title,doi,authors"));
assert(core.identifiersText(deduped.records).includes("10.1000/a"));
assert(core.reportHTML({ created: new Date().toISOString(), sourceMeta: [], originalCount: 4, records: deduped.records, events: deduped.events }).includes("<!doctype html>"));

console.log(JSON.stringify({
  csv: csv.records.length,
  bib: bib.records.length,
  ris: ris.records.length,
  csl: csl.records.length,
  xlsx: xlsx.records.length,
  deduped: deduped.records.length,
  events: deduped.events.length
}, null, 2));

const translated = core.translatorItemToRecord({
  itemType: "journalArticle",
  title: "Translated web result",
  creators: [{ creatorType: "author", firstName: "Ada", lastName: "Lovelace" }],
  date: "1843",
  publicationTitle: "Scientific Memoirs",
  DOI: "10.1234/WEB.TEST",
  url: "https://example.org/article",
  tags: [{ tag: "history of computing" }]
}, { file: "example.org", url: "https://example.org/search", page: "2" });
assert.strictEqual(translated.doi, "10.1234/web.test");
assert.strictEqual(translated.authors[0], "Lovelace, Ada");
assert.strictEqual(translated.source.page, "2");
assert(core.sourceLabel(translated.source).includes("https://example.org/search"));
