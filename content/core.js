(function (global) {
  "use strict";

  const SUPPORTED_EXTENSIONS = new Set([".csv", ".tsv", ".xlsx", ".xlsm", ".bib", ".bibtex", ".ris", ".json"]);
  const DOI_RE = /10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i;
  const PMID_RE = /(?:PMID\s*[:#]?\s*)?(\d{5,12})/i;
  const ARXIV_RE = /(?:arXiv\s*:\s*)?((?:\d{4}\.\d{4,5})(?:v\d+)?|[a-z-]+\/\d{7})(?:\s|$)/i;

  const ALIASES = {
    itemType: ["type", "item type", "document type", "publication type", "reference type", "ty", "文献类型", "类型"],
    title: ["title", "article title", "document title", "item title", "paper title", "ti", "t1", "文献题名", "题名", "标题", "文章标题"],
    authors: ["author", "authors", "author full names", "author names", "creator", "creators", "au", "a1", "作者", "作者姓名"],
    editors: ["editor", "editors", "ed", "编辑", "编者"],
    year: ["year", "publication year", "published year", "py", "年份", "出版年", "发表年份"],
    date: ["date", "publication date", "published", "issued", "da", "y1", "日期", "出版日期"],
    containerTitle: ["journal", "journal title", "source title", "publication title", "container title", "periodical", "jo", "jf", "t2", "期刊", "期刊名", "来源出版物"],
    bookTitle: ["book title", "booktitle", "proceedings title", "conference title", "bt", "书名", "论文集名称"],
    volume: ["volume", "vol", "vl", "卷", "卷号"],
    issue: ["issue", "number", "no", "is", "期", "期号"],
    pages: ["pages", "page", "page range", "pagination", "页码", "页"],
    startPage: ["start page", "startpage", "first page", "begin page", "sp", "起始页", "首页"],
    endPage: ["end page", "endpage", "last page", "ep", "结束页", "末页"],
    publisher: ["publisher", "publishing house", "pb", "出版社", "出版者"],
    place: ["place", "address", "publication place", "cy", "出版地", "地点"],
    doi: ["doi", "doi link", "digital object identifier", "article doi", "do", "数字对象标识符"],
    url: ["url", "link", "web link", "full text url", "fulltexturl", "landing page", "ur", "链接", "网址", "全文链接"],
    isbn: ["isbn", "sn isbn", "国际标准书号"],
    issn: ["issn", "eissn", "print issn", "sn issn", "国际标准刊号"],
    pmid: ["pmid", "pubmed id", "pubmedid"],
    arxiv: ["arxiv", "arxiv id", "eprint"],
    abstractNote: ["abstract", "summary", "ab", "摘要"],
    keywords: ["keyword", "keywords", "author keywords", "kw", "关键词"],
    language: ["language", "lang", "la", "语言"],
    notes: ["note", "notes", "n1", "备注", "注释"]
  };

  const DENYLIST_HEADERS = new Set(["age", "id", "row id", "index", "status", "download status", "selected", "rank", "score"]);
  const NORMALIZED_ALIASES = Object.fromEntries(Object.entries(ALIASES).map(([field, values]) => [field, new Set(values.map(normHeader))]));

  const ITEM_TYPE_MAP = {
    article: "journalArticle", journalarticle: "journalArticle", jour: "journalArticle", journ: "journalArticle", journal: "journalArticle",
    book: "book", inbook: "bookSection", incollection: "bookSection", chapter: "bookSection", chap: "bookSection", booksection: "bookSection",
    inproceedings: "conferencePaper", conferencepaper: "conferencePaper", cpaper: "conferencePaper", conf: "conferencePaper",
    phdthesis: "thesis", mastersthesis: "thesis", thesis: "thesis", report: "report", rprt: "report",
    webpage: "webpage", web: "webpage", electronic: "webpage", elec: "webpage", dataset: "dataset", data: "dataset",
    patent: "patent", newspaperarticle: "newspaperArticle", news: "newspaperArticle", manuscript: "manuscript",
    presentation: "presentation", video: "videoRecording", audio: "audioRecording", generic: "document", gen: "document"
  };

  const RIS_TYPE_MAP = {
    journalArticle: "JOUR", book: "BOOK", bookSection: "CHAP", conferencePaper: "CPAPER", thesis: "THES",
    report: "RPRT", webpage: "ELEC", dataset: "DATA", patent: "PAT", newspaperArticle: "NEWS",
    manuscript: "MANSCPT", presentation: "PRES", videoRecording: "VIDEO", audioRecording: "SOUND", document: "GEN"
  };

  function text(value) {
    if (value === null || value === undefined) return "";
    return decodeEntities(String(value)).replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  }

  function decodeEntities(value) {
    return value
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)));
  }

  function normalizeDOI(value) {
    let v = text(value).replace(/^\s*doi\s*:\s*/i, "").replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
    const match = v.match(DOI_RE);
    return match ? match[0].replace(/[.,;:)]}>'"]+$/g, "").toLowerCase() : "";
  }

  function normalizeURL(value) {
    let v = text(value);
    if (/^www\./i.test(v)) v = `https://${v}`;
    return v;
  }

  function normalizeYear(value) {
    const match = text(value).match(/\b(1[5-9]\d{2}|20\d{2}|21\d{2})\b/);
    return match ? match[1] : "";
  }

  function normalizeTitle(value) {
    return text(value).normalize("NFKC").toLocaleLowerCase().normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}_\s]/gu, " ").replace(/\s+/g, " ").trim();
  }

  function normalizeISBN(value) {
    const candidate = text(value).toUpperCase().replace(/[^0-9X]/g, "");
    return candidate.length === 10 || candidate.length === 13 ? candidate : "";
  }

  function normalizeISSN(value) {
    const match = text(value).toUpperCase().match(/\b(\d{4})[\s-]?(\d{3}[\dX])\b/);
    return match ? `${match[1]}-${match[2]}` : "";
  }

  function normalizePMID(value) {
    const match = text(value).match(PMID_RE);
    return match ? match[1] : "";
  }

  function normalizeArXiv(value) {
    let v = text(value).replace(/^https?:\/\/arxiv\.org\/(?:abs|pdf)\//i, "").replace(/\.pdf$/i, "");
    const match = `${v} `.match(ARXIV_RE);
    return match ? match[1] : "";
  }

  function splitPeople(value) {
    const v = text(value);
    if (!v) return [];
    let parts;
    if (/[;|]/.test(v)) parts = v.split(/\s*[;|]\s*/);
    else if (/\s+and\s+/i.test(v)) parts = v.split(/\s+and\s+/i);
    else if (v.includes(" & ")) parts = v.split(" & ");
    else parts = [v];
    return unique(parts.map(x => text(x).replace(/^[{]|[}]$/g, "")).filter(Boolean));
  }

  function splitKeywords(value) {
    return unique(text(value).split(/\s*[;|\n]\s*/).map(text).filter(Boolean));
  }

  function unique(values) {
    const out = [], seen = new Set();
    for (const value of values) {
      const v = text(value), key = v.toLocaleLowerCase();
      if (v && !seen.has(key)) { seen.add(key); out.push(v); }
    }
    return out;
  }

  function normHeader(value) {
    return text(value).normalize("NFKC").toLocaleLowerCase().replace(/[_\-/.]+/g, " ")
      .replace(/[^\p{L}\p{N}_\s]/gu, " ").replace(/\s+/g, " ").trim();
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  function similarity(a, b) {
    a = String(a || ""); b = String(b || "");
    if (!a && !b) return 100;
    return 100 * (1 - levenshtein(a, b) / Math.max(a.length, b.length, 1));
  }

  function guessField(header) {
    const h = normHeader(header);
    if (!h || DENYLIST_HEADERS.has(h)) return ["", 0];
    for (const [field, aliases] of Object.entries(NORMALIZED_ALIASES)) {
      if (aliases.has(h)) return [field, 1];
    }
    if (h.length < 4) return ["", 0];
    let bestField = "", bestScore = 0;
    for (const [field, aliases] of Object.entries(NORMALIZED_ALIASES)) {
      for (const alias of aliases) {
        let score = similarity(h, alias) / 100;
        if (alias.includes(h) || h.includes(alias)) score = Math.max(score, Math.min(alias.length, h.length) / Math.max(alias.length, h.length));
        if (score > bestScore) { bestScore = score; bestField = field; }
      }
    }
    return bestScore >= 0.72 ? [bestField, bestScore] : ["", bestScore];
  }

  function mapHeaders(headers) {
    const scored = [];
    for (const header of headers) {
      const [field, score] = guessField(header);
      if (field) scored.push({ score, header: String(header), field });
    }
    scored.sort((a, b) => b.score - a.score || b.header.localeCompare(a.header));
    const mapping = {}, used = new Set();
    for (const row of scored) {
      if (!used.has(row.field)) { mapping[row.header] = row.field; used.add(row.field); }
    }
    return mapping;
  }

  function headerQuality(headers) {
    const scores = headers.map(h => guessField(h)[1]);
    return [scores.filter(x => x >= 0.85).length, scores.reduce((a, b) => a + b, 0)];
  }

  function normalizeItemType(value) {
    const key = text(value).replace(/[^a-z]/gi, "").toLowerCase();
    return ITEM_TYPE_MAP[key] || "journalArticle";
  }

  function newRecord(data = {}, source = {}) {
    const pages = text(data.pages) || [text(data.startPage), text(data.endPage)].filter(Boolean).join("-");
    const record = {
      itemType: normalizeItemType(data.itemType), title: text(data.title), authors: Array.isArray(data.authors) ? unique(data.authors) : splitPeople(data.authors),
      editors: Array.isArray(data.editors) ? unique(data.editors) : splitPeople(data.editors), year: normalizeYear(data.year || data.date), date: text(data.date),
      containerTitle: text(data.containerTitle), bookTitle: text(data.bookTitle), volume: text(data.volume), issue: text(data.issue), pages,
      publisher: text(data.publisher), place: text(data.place), doi: normalizeDOI(data.doi), url: normalizeURL(data.url), isbn: normalizeISBN(data.isbn),
      issn: normalizeISSN(data.issn), pmid: normalizePMID(data.pmid), arxiv: normalizeArXiv(data.arxiv), abstractNote: text(data.abstractNote),
      keywords: Array.isArray(data.keywords) ? unique(data.keywords) : splitKeywords(data.keywords), language: text(data.language), notes: text(data.notes),
      source: {
        file: text(source.file), sheet: text(source.sheet), row: text(source.row), key: text(source.key),
        url: normalizeURL(source.url), page: text(source.page)
      }, issues: [], flags: {}, raw: data.raw || null
    };
    validateRecord(record);
    return record;
  }

  function creatorName(creator) {
    if (!creator) return "";
    if (creator.name) return text(creator.name);
    const family = text(creator.lastName || creator.family);
    const given = text(creator.firstName || creator.given);
    return family && given ? `${family}, ${given}` : (family || given);
  }

  function translatorItemToRecord(item = {}, source = {}) {
    const creators = Array.isArray(item.creators) ? item.creators : [];
    const extra = text(item.extra);
    const tags = Array.isArray(item.tags)
      ? item.tags.map(tag => typeof tag === "string" ? tag : (tag?.tag || tag?.name || ""))
      : [];
    const pmid = extra.match(/\bPMID\s*[:#]?\s*(\d{5,12})/i)?.[1] || "";
    const arxiv = extra.match(/\barXiv\s*:\s*([^\s;]+)/i)?.[1] || "";
    return newRecord({
      itemType: item.itemType,
      title: item.title,
      authors: creators.filter(c => !c.creatorType || c.creatorType === "author").map(creatorName),
      editors: creators.filter(c => c.creatorType === "editor").map(creatorName),
      date: item.date,
      year: item.date,
      containerTitle: item.publicationTitle || item.proceedingsTitle || item.journalAbbreviation,
      bookTitle: item.bookTitle,
      volume: item.volume,
      issue: item.issue,
      pages: item.pages,
      publisher: item.publisher,
      place: item.place,
      doi: item.DOI || item.doi || extra,
      url: item.url,
      isbn: item.ISBN || item.isbn,
      issn: item.ISSN || item.issn,
      pmid,
      arxiv,
      abstractNote: item.abstractNote,
      keywords: tags,
      language: item.language,
      notes: extra,
      raw: item
    }, source);
  }

  function sourceLabel(source) {
    return [
      source.file,
      source.sheet,
      source.row ? `row ${source.row}` : "",
      source.page ? `page ${source.page}` : "",
      source.key,
      source.url
    ].filter(Boolean).join(" / ");
  }

  function validateRecord(record) {
    if (!record.title && !(record.doi || record.pmid || record.arxiv || record.isbn || record.url)) record.issues.push("Missing title and usable identifier");
    if (!record.title) record.issues.push("Missing title");
    if (!record.authors.length) record.issues.push("Missing authors");
    if (!record.year) record.issues.push("Missing year");
    if (record.url && !/^https?:\/\//i.test(record.url)) record.issues.push("URL is not an HTTP(S) address");
  }

  function completenessScore(record) {
    const scalar = [record.title, record.year, record.containerTitle || record.bookTitle, record.volume, record.issue, record.pages, record.publisher,
      record.doi, record.url, record.isbn, record.issn, record.pmid, record.arxiv, record.abstractNote, record.language];
    return scalar.filter(Boolean).length + Math.min(record.authors.length, 4) + Math.min(record.keywords.length, 3);
  }

  function parseDelimited(textValue, delimiter) {
    const rows = [], row = [], src = String(textValue || "").replace(/^\uFEFF/, "");
    let field = "", quoted = false;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (quoted) {
        if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
        else if (ch === '"') quoted = false;
        else field += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === delimiter) { row.push(field); field = ""; }
      else if (ch === "\n") { row.push(field.replace(/\r$/, "")); rows.push(row.splice(0)); field = ""; }
      else field += ch;
    }
    if (field.length || row.length) { row.push(field.replace(/\r$/, "")); rows.push(row); }
    return rows.filter(r => r.some(v => text(v)));
  }

  function detectDelimiter(content, extension = "") {
    if (extension.toLowerCase() === ".tsv") return "\t";
    const sample = String(content || "").split(/\r?\n/).filter(Boolean).slice(0, 8).join("\n");
    const candidates = [",", "\t", ";"];
    let best = ",", bestScore = -1;
    for (const d of candidates) {
      const rows = parseDelimited(sample, d).slice(0, 5);
      const counts = rows.map(r => r.length);
      const score = (counts[0] || 1) * 10 - (Math.max(...counts, 1) - Math.min(...counts, 1)) * 5;
      if (score > bestScore) { bestScore = score; best = d; }
    }
    return best;
  }

  function parseTabularRows(rows, source) {
    if (!rows.length) return { records: [], meta: { rows: 0, fieldMapping: {} } };
    let bestIndex = 0, best = [-1, -1];
    for (let i = 0; i < Math.min(rows.length, 25); i++) {
      const quality = headerQuality(rows[i]);
      if (quality[0] > best[0] || (quality[0] === best[0] && quality[1] > best[1])) { best = quality; bestIndex = i; }
    }
    const headers = rows[bestIndex].map(text);
    const mapping = mapHeaders(headers);
    const records = [];
    for (let i = bestIndex + 1; i < rows.length; i++) {
      const row = rows[i];
      const data = {};
      headers.forEach((header, idx) => { if (mapping[header]) data[mapping[header]] = row[idx] ?? ""; });
      if (Object.values(data).some(v => text(v))) records.push(newRecord(data, { ...source, row: String(i + 1) }));
    }
    return { records, meta: { rows: records.length, headerRow: bestIndex + 1, fieldMapping: mapping } };
  }

  function parseCSVContent(content, source, extension = ".csv") {
    const delimiter = detectDelimiter(content, extension);
    const result = parseTabularRows(parseDelimited(content, delimiter), source);
    result.meta.delimiter = delimiter === "\t" ? "TAB" : delimiter;
    result.meta.format = extension.replace(/^\./, "");
    return result;
  }

  function cleanLatex(value) {
    return text(value).replace(/[{}]/g, "").replace(/\\&/g, "&").replace(/\\_/g, "_")
      .replace(/\\textit\s*/g, "").replace(/\\emph\s*/g, "").replace(/~+/g, " ");
  }

  function parseBibEntries(content) {
    const src = String(content || "").replace(/^\uFEFF/, "");
    const entries = [];
    let i = 0;
    while (i < src.length) {
      const at = src.indexOf("@", i);
      if (at < 0) break;
      const typeMatch = src.slice(at + 1).match(/^\s*([A-Za-z]+)\s*([({])/);
      if (!typeMatch) { i = at + 1; continue; }
      const type = typeMatch[1].toLowerCase(), open = typeMatch[2], close = open === "{" ? "}" : ")";
      let pos = at + 1 + typeMatch[0].length, depth = 1, quoted = false, escaped = false;
      for (; pos < src.length; pos++) {
        const ch = src[pos];
        if (escaped) { escaped = false; continue; }
        if (ch === "\\") { escaped = true; continue; }
        if (ch === '"') quoted = !quoted;
        if (!quoted) {
          if (ch === open) depth++;
          else if (ch === close && --depth === 0) break;
        }
      }
      const body = src.slice(at + 1 + typeMatch[0].length, pos);
      if (!/^(comment|preamble|string)$/.test(type)) entries.push({ type, body });
      i = pos + 1;
    }
    return entries;
  }

  function splitTopLevel(input, separator = ",") {
    const out = []; let cur = "", braces = 0, quoted = false, escaped = false;
    for (const ch of input) {
      if (escaped) { cur += ch; escaped = false; continue; }
      if (ch === "\\") { cur += ch; escaped = true; continue; }
      if (ch === '"') { quoted = !quoted; cur += ch; continue; }
      if (!quoted) { if (ch === "{") braces++; else if (ch === "}") braces--; }
      if (ch === separator && !quoted && braces === 0) { out.push(cur); cur = ""; } else cur += ch;
    }
    if (cur.trim()) out.push(cur);
    return out;
  }

  function bibValue(value) {
    return cleanLatex(splitTopLevel(value, "#").map(part => part.trim().replace(/^\{([\s\S]*)\}$/m, "$1").replace(/^"([\s\S]*)"$/m, "$1")).join(""));
  }

  function parseBibContent(content, source) {
    const records = [];
    for (const entry of parseBibEntries(content)) {
      const firstComma = entry.body.indexOf(",");
      if (firstComma < 0) continue;
      const key = text(entry.body.slice(0, firstComma));
      const fields = {};
      for (const chunk of splitTopLevel(entry.body.slice(firstComma + 1))) {
        const eq = chunk.indexOf("=");
        if (eq > 0) fields[chunk.slice(0, eq).trim().toLowerCase()] = bibValue(chunk.slice(eq + 1));
      }
      records.push(newRecord({
        itemType: entry.type, title: fields.title, authors: splitPeople(fields.author), editors: splitPeople(fields.editor), year: fields.year,
        date: fields.date, containerTitle: fields.journal, bookTitle: fields.booktitle, volume: fields.volume, issue: fields.number,
        pages: fields.pages, publisher: fields.publisher, place: fields.address, doi: fields.doi, url: fields.url,
        isbn: fields.isbn, issn: fields.issn, pmid: fields.pmid, arxiv: !fields.archiveprefix || /arxiv/i.test(fields.archiveprefix) ? fields.eprint : "",
        abstractNote: fields.abstract, keywords: fields.keywords, language: fields.language, notes: fields.note, raw: fields
      }, { ...source, key }));
    }
    return { records, meta: { rows: records.length, format: "bibtex", parser: "internal" } };
  }

  function parseRISContent(content, source) {
    const blocks = []; let current = [];
    for (const line of String(content || "").replace(/^\uFEFF/, "").split(/\r?\n/)) {
      const match = line.match(/^([A-Z0-9]{2})\s{0,2}-\s?(.*)$/);
      if (!match) { if (current.length && line.trim()) current[current.length - 1][1] += ` ${line.trim()}`; continue; }
      const pair = [match[1], match[2].trim()];
      if (pair[0] === "TY" && current.length) { blocks.push(current); current = []; }
      current.push(pair);
      if (pair[0] === "ER") { blocks.push(current); current = []; }
    }
    if (current.length) blocks.push(current);
    const records = blocks.map((block, idx) => {
      const multi = {};
      for (const [tag, value] of block) (multi[tag] ||= []).push(value);
      const first = (...tags) => tags.find(t => multi[t]?.length) ? multi[tags.find(t => multi[t]?.length)][0] : "";
      const sp = first("SP"), ep = first("EP");
      const sn = multi.SN || [];
      return newRecord({
        itemType: first("TY"), title: first("TI", "T1"), authors: [...(multi.AU || []), ...(multi.A1 || [])], editors: [...(multi.ED || []), ...(multi.A2 || [])],
        year: first("PY", "Y1", "DA"), date: first("Y1", "DA"), containerTitle: first("JO", "JF", "J2", "T2"), bookTitle: first("BT"),
        volume: first("VL"), issue: first("IS"), pages: ep ? `${sp}-${ep}` : sp, publisher: first("PB"), place: first("CY"), doi: first("DO"),
        url: first("UR", "L1"), isbn: sn.find(v => [10, 13].includes(v.replace(/[^0-9X]/gi, "").length)), issn: sn.find(v => /\d{4}-?\d{3}[\dX]/i.test(v)),
        pmid: /pubmed/i.test(first("DB")) ? first("AN") : first("PM"), arxiv: /arxiv/i.test(first("M3")) ? first("M3") : "",
        abstractNote: first("AB", "N2"), keywords: multi.KW || [], language: first("LA"), notes: (multi.N1 || []).join("; "), raw: multi
      }, { ...source, row: String(idx + 1) });
    });
    return { records, meta: { rows: records.length, format: "ris", parser: "internal" } };
  }

  function creatorNames(creators) {
    if (!Array.isArray(creators)) return [];
    return creators.map(c => typeof c === "string" ? c : [text(c.family || c.literal), text(c.given)].filter(Boolean).join(", ")).filter(Boolean);
  }

  function cslIssuedYear(issued) {
    try { return String(issued["date-parts"][0][0]); } catch (_) { return ""; }
  }

  function parseCSLJSONContent(content, source) {
    let payload = JSON.parse(String(content || "").replace(/^\uFEFF/, ""));
    if (!Array.isArray(payload)) payload = [payload];
    const records = payload.filter(x => x && typeof x === "object").map((obj, idx) => newRecord({
      itemType: obj.type, title: obj.title, authors: creatorNames(obj.author), editors: creatorNames(obj.editor), year: cslIssuedYear(obj.issued),
      date: cslIssuedYear(obj.issued), containerTitle: Array.isArray(obj["container-title"]) ? obj["container-title"][0] : obj["container-title"],
      bookTitle: obj["collection-title"], volume: obj.volume, issue: obj.issue, pages: obj.page, publisher: obj.publisher, place: obj["publisher-place"],
      doi: obj.DOI, url: obj.URL, isbn: Array.isArray(obj.ISBN) ? obj.ISBN[0] : obj.ISBN, issn: Array.isArray(obj.ISSN) ? obj.ISSN[0] : obj.ISSN,
      pmid: obj.PMID, arxiv: obj.arxiv || obj["arxiv-id"], abstractNote: obj.abstract, keywords: obj.keyword, language: obj.language, notes: obj.note, raw: obj
    }, { ...source, row: String(idx + 1), key: text(obj.id) }));
    return { records, meta: { rows: records.length, format: "csl-json", parser: "internal" } };
  }

  function xmlUnescape(v) { return decodeEntities(v); }
  function xmlTagText(xml, tag) {
    const match = String(xml || "").match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i"));
    return match ? xmlUnescape(match[1].replace(/<[^>]+>/g, "")) : "";
  }

  function xlsxSharedStrings(xml) {
    const out = [];
    const re = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/gi; let m;
    while ((m = re.exec(xml || ""))) {
      const texts = []; const tr = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi; let t;
      while ((t = tr.exec(m[1]))) texts.push(xmlUnescape(t[1]));
      out.push(texts.join(""));
    }
    return out;
  }

  function columnIndex(cellRef) {
    const letters = (String(cellRef).match(/^[A-Z]+/i) || [""])[0].toUpperCase();
    let n = 0; for (const c of letters) n = n * 26 + c.charCodeAt(0) - 64;
    return Math.max(0, n - 1);
  }

  function parseWorksheetXML(xml, sharedStrings) {
    const rows = []; const rowRe = /<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/gi; let rm;
    while ((rm = rowRe.exec(xml || ""))) {
      const row = []; const cellRe = /<c\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gi; let cm;
      while ((cm = cellRe.exec(rm[1]))) {
        const attrs = cm[1], body = cm[2] || "";
        const ref = (attrs.match(/\br="([^"]+)"/) || [,"A1"])[1];
        const type = (attrs.match(/\bt="([^"]+)"/) || [,""])[1];
        let value = "";
        if (type === "inlineStr") value = xmlTagText(body, "t");
        else {
          const raw = xmlTagText(body, "v");
          value = type === "s" ? (sharedStrings[Number(raw)] ?? "") : raw;
        }
        row[columnIndex(ref)] = value;
      }
      rows.push(row.map(v => v ?? ""));
    }
    return rows;
  }

  function parseWorkbookSheets(workbookXML, relsXML) {
    const rels = {};
    const rr = /<Relationship\s+([^>]*?)\/?\s*>/gi; let rm;
    while ((rm = rr.exec(relsXML || ""))) {
      const id = (rm[1].match(/\bId="([^"]+)"/) || [])[1], target = (rm[1].match(/\bTarget="([^"]+)"/) || [])[1];
      if (id && target) rels[id] = target.replace(/^\//, "");
    }
    const sheets = []; const sr = /<sheet\s+([^>]*?)\/?\s*>/gi; let sm;
    while ((sm = sr.exec(workbookXML || ""))) {
      const name = xmlUnescape((sm[1].match(/\bname="([^"]*)"/) || [,""])[1]);
      const rid = (sm[1].match(/\br:id="([^"]+)"/) || [])[1];
      let target = rels[rid] || "";
      if (target && !target.startsWith("xl/")) target = `xl/${target.replace(/^\.\//, "")}`;
      sheets.push({ name, target });
    }
    return sheets;
  }

  function recordFingerprint(record) {
    if (record.doi) return `doi:${record.doi}`;
    if (record.pmid) return `pmid:${record.pmid}`;
    if (record.arxiv) return `arxiv:${record.arxiv.toLowerCase()}`;
    const titleKey = normalizeTitle(record.title);
    if (titleKey) return `meta:${titleKey}|${record.year}|${firstAuthorKey(record.authors)}`;
    if (record.url) return `url:${record.url.toLowerCase()}`;
    return "";
  }

  function parseXLSXPackage(entries, source) {
    const workbook = entries["xl/workbook.xml"] || "";
    const rels = entries["xl/_rels/workbook.xml.rels"] || "";
    const shared = xlsxSharedStrings(entries["xl/sharedStrings.xml"] || "");
    const candidates = [], sheetsMeta = {};
    for (const sheet of parseWorkbookSheets(workbook, rels)) {
      const rows = parseWorksheetXML(entries[sheet.target] || "", shared);
      const parsed = parseTabularRows(rows, { ...source, sheet: sheet.name });
      const useful = Object.values(parsed.meta.fieldMapping || {}).some(v => ["title", "doi", "pmid", "arxiv", "isbn"].includes(v));
      const meta = { ...parsed.meta, status: parsed.records.length && useful ? "candidate" : "skipped_low_confidence" };
      sheetsMeta[sheet.name] = meta;
      if (parsed.records.length && useful) candidates.push({ sheet: sheet.name, records: parsed.records, meta });
    }
    candidates.sort((a, b) => b.records.length - a.records.length);
    const selected = [], selectedFingerprints = new Set(), allRecords = [];
    const derivedTerms = ["summary", "log", "duplicate", "duplicates", "downloaded", "pending", "processed", "汇总", "日志", "重复", "已下载", "待下载", "失败"];
    for (const candidate of candidates) {
      const fps = new Set(candidate.records.map(recordFingerprint).filter(Boolean));
      const overlap = [...fps].filter(x => selectedFingerprints.has(x)).length / Math.max(1, fps.size);
      const derived = derivedTerms.some(t => candidate.sheet.toLowerCase().includes(t));
      if (selected.length && derived) { candidate.meta.status = "skipped_derived_by_name"; continue; }
      if (selected.length && fps.size && overlap >= 0.6) { candidate.meta.status = "skipped_derived_subset"; candidate.meta.overlap = overlap; continue; }
      candidate.meta.status = "selected"; selected.push(candidate.sheet); allRecords.push(...candidate.records); fps.forEach(x => selectedFingerprints.add(x));
    }
    return { records: allRecords, meta: { rows: allRecords.length, format: "xlsx", sheets: sheetsMeta, selectedSheets: selected } };
  }

  function exactKeys(record) {
    return [["DOI", record.doi], ["PMID", record.pmid], ["arXiv", record.arxiv], ["ISBN", record.isbn]].filter(x => x[1]).map(([t, v]) => [t, v.toLowerCase()]);
  }

  function mergeRecord(primary, secondary) {
    for (const field of ["title", "year", "date", "containerTitle", "bookTitle", "volume", "issue", "pages", "publisher", "place", "doi", "url", "isbn", "issn", "pmid", "arxiv", "abstractNote", "language", "notes"]) {
      if (!primary[field] && secondary[field]) primary[field] = secondary[field];
    }
    primary.authors = unique([...primary.authors, ...secondary.authors]);
    primary.editors = unique([...primary.editors, ...secondary.editors]);
    primary.keywords = unique([...primary.keywords, ...secondary.keywords]);
    primary.issues = unique([...primary.issues, ...secondary.issues]);
    primary.notes = unique([primary.notes, secondary.notes, `Merged source: ${sourceLabel(secondary.source)}`]).join(" | ");
    return primary;
  }

  function firstAuthorKey(authors) {
    if (!authors?.length) return "";
    const person = text(authors[0]).normalize("NFKC").toLocaleLowerCase();
    let family = "", given = "";
    if (person.includes(",")) [family, given] = person.split(",", 2).map(text);
    else { const parts = person.split(/\s+/); family = parts.pop() || ""; given = parts.join(" "); }
    family = family.replace(/[^\p{L}\p{N}_]/gu, "");
    const initial = given.replace(/[^\p{L}\p{N}_]/gu, "").slice(0, 1);
    return `${family}|${initial}`;
  }

  function deduplicate(records, fuzzyThreshold = 94) {
    const uniqueRecords = [], events = [], keyToIndex = new Map();
    for (const record of records) {
      let duplicateIndex = null, duplicateKey = null;
      for (const key of exactKeys(record)) {
        const skey = `${key[0]}:${key[1]}`;
        if (keyToIndex.has(skey)) { duplicateIndex = keyToIndex.get(skey); duplicateKey = key; break; }
      }
      if (duplicateIndex === null) {
        const idx = uniqueRecords.length; uniqueRecords.push(record);
        for (const [type, value] of exactKeys(record)) keyToIndex.set(`${type}:${value}`, idx);
        continue;
      }
      const existing = uniqueRecords[duplicateIndex];
      const primary = completenessScore(record) > completenessScore(existing) ? record : existing;
      const secondary = primary === record ? existing : record;
      const merged = mergeRecord(primary, secondary); uniqueRecords[duplicateIndex] = merged;
      for (const [type, value] of exactKeys(merged)) keyToIndex.set(`${type}:${value}`, duplicateIndex);
      events.push({ classification: "exact", keyType: duplicateKey?.[0] || "identifier", keyValue: duplicateKey?.[1] || "",
        keptSource: sourceLabel(primary.source), duplicateSource: sourceLabel(secondary.source), titleKept: primary.title, titleDuplicate: secondary.title,
        similarity: 100, action: "merged automatically" });
    }
    const buckets = new Map();
    uniqueRecords.forEach((record, idx) => {
      const titleKey = normalizeTitle(record.title); if (!titleKey) return;
      const authorKey = firstAuthorKey(record.authors), bucket = authorKey ? `author:${authorKey}` : `title:${titleKey.slice(0, 18)}`;
      if (!buckets.has(bucket)) buckets.set(bucket, []); buckets.get(bucket).push(idx);
    });
    for (const indices of buckets.values()) {
      for (let a = 0; a < indices.length; a++) for (let b = a + 1; b < indices.length; b++) {
        const left = uniqueRecords[indices[a]], right = uniqueRecords[indices[b]];
        const leftKeys = new Set(exactKeys(left).map(x => x.join(":")));
        if (exactKeys(right).some(x => leftKeys.has(x.join(":")))) continue;
        const lt = normalizeTitle(left.title), rt = normalizeTitle(right.title), sim = similarity(lt, rt);
        const sameAuthor = !!firstAuthorKey(left.authors) && firstAuthorKey(left.authors) === firstAuthorKey(right.authors);
        const yearClose = !left.year || !right.year || Math.abs(Number(left.year) - Number(right.year)) <= 1;
        if (((lt === rt) || sim >= fuzzyThreshold) && sameAuthor && yearClose) {
          left.flags.probableDuplicate = true; right.flags.probableDuplicate = true;
          events.push({ classification: "probable", keyType: "metadata", keyValue: `title=${sim.toFixed(1)}; author=${sameAuthor}; year_close=${yearClose}`,
            keptSource: sourceLabel(left.source), duplicateSource: sourceLabel(right.source), titleKept: left.title, titleDuplicate: right.title,
            similarity: sim, action: "kept both; manual review required" });
        }
      }
    }
    return { records: uniqueRecords, events };
  }

  function cleanRIS(value) { return text(value).replace(/[\r\n]+/g, " "); }
  function recordsToRIS(records) {
    return records.map(record => {
      const lines = [`TY  - ${RIS_TYPE_MAP[record.itemType] || "GEN"}`];
      const add = (tag, value) => { const v = cleanRIS(value); if (v) lines.push(`${tag}  - ${v}`); };
      add("TI", record.title); record.authors.forEach(v => add("AU", v)); record.editors.forEach(v => add("ED", v)); add("PY", record.year);
      if (record.date && record.date !== record.year) add("Y1", record.date);
      if (record.itemType === "bookSection") add("T2", record.bookTitle || record.containerTitle); else { add("JO", record.containerTitle); add("BT", record.bookTitle); }
      add("VL", record.volume); add("IS", record.issue);
      const pm = record.pages.match(/^\s*([^\-–—]+?)\s*(?:--+|[\-–—])\s*([^\-–—].*?)\s*$/);
      if (pm) { add("SP", pm[1]); add("EP", pm[2]); } else add("SP", record.pages);
      add("PB", record.publisher); add("CY", record.place); add("DO", record.doi); add("UR", record.url || (record.doi ? `https://doi.org/${record.doi}` : ""));
      add("SN", record.isbn); add("SN", record.issn); add("AN", record.pmid); if (record.arxiv) add("M3", `arXiv:${record.arxiv}`);
      add("AB", record.abstractNote); record.keywords.forEach(v => add("KW", v)); add("LA", record.language); add("N1", record.notes); lines.push("ER  -");
      return lines.join("\n");
    }).join("\n\n") + "\n";
  }

  function csvEscape(value) { const v = String(value ?? ""); return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }
  function rowsToCSV(rows, columns) {
    return [columns.join(","), ...rows.map(row => columns.map(c => csvEscape(row[c])).join(","))].join("\r\n") + "\r\n";
  }

  function flatRecord(record) {
    return { itemType: record.itemType, title: record.title, authors: record.authors.join("; "), editors: record.editors.join("; "), year: record.year,
      date: record.date, containerTitle: record.containerTitle, bookTitle: record.bookTitle, volume: record.volume, issue: record.issue, pages: record.pages,
      publisher: record.publisher, place: record.place, doi: record.doi, url: record.url, isbn: record.isbn, issn: record.issn, pmid: record.pmid,
      arxiv: record.arxiv, abstractNote: record.abstractNote, keywords: record.keywords.join("; "), language: record.language, notes: record.notes,
      source: sourceLabel(record.source), issues: record.issues.join(" | "), probableDuplicate: !!record.flags.probableDuplicate };
  }

  function identifiersText(records) {
    const ids = [];
    for (const r of records) ids.push(r.doi, r.pmid ? `PMID:${r.pmid}` : "", r.arxiv ? `arXiv:${r.arxiv}` : "", r.isbn);
    return unique(ids.filter(Boolean)).join("\n") + (ids.some(Boolean) ? "\n" : "");
  }

  function htmlEscape(value) { return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function reportHTML(summary) {
    const rows = summary.sourceMeta.map(m => `<tr><td>${htmlEscape(m.file)}</td><td>${htmlEscape(m.format)}</td><td>${m.rows || 0}</td><td><pre>${htmlEscape(JSON.stringify(m, null, 2))}</pre></td></tr>`).join("");
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Zotero 导入预处理报告</title><style>body{font-family:Segoe UI,Arial,sans-serif;max-width:1100px;margin:32px auto;padding:0 20px;color:#202124}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px}.card{border:1px solid #ddd;border-radius:7px;padding:12px}.num{font-size:27px;font-weight:650}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ddd;padding:7px;vertical-align:top}pre{white-space:pre-wrap;font-size:11px}</style></head><body><h1>Zotero 多格式导入预处理报告</h1><p>生成时间：${htmlEscape(summary.created)}</p><div class="cards"><div class="card"><div class="num">${summary.sourceMeta.length}</div>输入文件</div><div class="card"><div class="num">${summary.originalCount}</div>原始记录</div><div class="card"><div class="num">${summary.records.length}</div>去重后记录</div><div class="card"><div class="num">${summary.events.filter(x=>x.classification==='exact').length}</div>自动合并</div><div class="card"><div class="num">${summary.events.filter(x=>x.classification==='probable').length}</div>疑似重复</div><div class="card"><div class="num">${summary.records.filter(x=>x.issues.length).length}</div>需审核</div></div><h2>规则</h2><p>仅对 DOI、PMID、arXiv ID 或 ISBN 完全相同的输入记录自动合并。标题、第一作者和年份高度接近但没有共同权威标识符的记录会保留，并标记为疑似重复。</p><h2>输入识别</h2><table><thead><tr><th>文件</th><th>格式</th><th>记录</th><th>详情</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
  }

  const api = { SUPPORTED_EXTENSIONS, text, normalizeDOI, normalizeURL, normalizeYear, normalizeTitle, normalizeISBN, normalizeISSN, normalizePMID, normalizeArXiv,
    splitPeople, splitKeywords, guessField, mapHeaders, validateRecord, completenessScore, detectDelimiter, parseDelimited, parseCSVContent,
    parseBibContent, parseRISContent, parseCSLJSONContent, xlsxSharedStrings, columnIndex, parseWorksheetXML, parseWorkbookSheets, parseXLSXPackage,
    newRecord, translatorItemToRecord, sourceLabel, mergeRecord, firstAuthorKey, deduplicate, recordsToRIS, rowsToCSV, flatRecord, identifiersText,
    reportHTML, similarity };

  global.ZIPP_Core = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
