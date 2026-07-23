function visible(element) {
  if (!element || !element.isConnected) return false;
  const style = element.ownerDocument?.defaultView?.getComputedStyle?.(element);
  if (style && (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0)) return false;
  const rect = element.getBoundingClientRect?.();
  return !rect || (rect.width > 0 && rect.height > 0);
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function absoluteURL(value, base) {
  try { return new URL(value, base).href; } catch (_) { return ""; }
}

function yearFrom(value) {
  const match = clean(value).match(/\b(1[5-9]\d{2}|20\d{2}|21\d{2})\b/);
  return match ? match[1] : "";
}

function doiFrom(value) {
  const match = clean(value).match(/10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i);
  return match ? match[0].replace(/[.,;:)}\]>'"]+$/g, "") : "";
}

function firstText(root, selectors) {
  for (const selector of selectors) {
    const node = root.querySelector(selector);
    const value = clean(node?.textContent);
    if (value) return value;
  }
  return "";
}

function firstLink(root, selectors, base) {
  for (const selector of selectors) {
    const node = root.querySelector(selector);
    if (!node) continue;
    const href = node.href || node.getAttribute?.("href") || "";
    if (href) return absoluteURL(href, base);
  }
  return "";
}

function uniqueClean(values) {
  const seen = new Set();
  const output = [];
  for (const value of values || []) {
    const normalized = clean(value);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    output.push(normalized);
  }
  return output;
}

function metaValues(document, names) {
  const wanted = new Set((names || []).map(name => String(name).toLowerCase()));
  const values = [];
  for (const meta of document.querySelectorAll("meta")) {
    const key = clean(
      meta.getAttribute("name")
      || meta.getAttribute("property")
      || meta.getAttribute("itemprop")
    ).toLowerCase();
    if (!wanted.has(key)) continue;
    const value = clean(meta.getAttribute("content"));
    if (value) values.push(value);
  }
  return uniqueClean(values);
}

function firstMeta(document, names) {
  return metaValues(document, names)[0] || "";
}

function objectName(value) {
  if (!value) return "";
  if (typeof value === "string") return clean(value);
  if (Array.isArray(value)) {
    return value.map(objectName).filter(Boolean)[0] || "";
  }
  if (typeof value === "object") {
    return clean(
      value.name
      || value.headline
      || value.value
      || value["@value"]
    );
  }
  return "";
}

function authorNames(value) {
  const values = Array.isArray(value) ? value : [value];
  return uniqueClean(values.map(author => {
    if (typeof author === "string") return author;
    if (!author || typeof author !== "object") return "";
    return clean(
      author.name
      || [
        author.familyName || author.lastName,
        author.givenName || author.firstName
      ].filter(Boolean).join(", ")
    );
  }));
}

function jsonLDNodes(document) {
  const nodes = [];

  function add(value) {
    if (!value) return;
    if (Array.isArray(value)) {
      value.forEach(add);
      return;
    }
    if (typeof value !== "object") return;
    nodes.push(value);
    if (Array.isArray(value["@graph"])) value["@graph"].forEach(add);
  }

  for (const script of document.querySelectorAll(
    "script[type='application/ld+json']"
  )) {
    try {
      add(JSON.parse(script.textContent || ""));
    } catch (_) {}
  }

  return nodes;
}

function jsonLDTypes(node) {
  const value = node?.["@type"];
  return uniqueClean(Array.isArray(value) ? value : [value])
    .map(type => type.toLowerCase());
}

function jsonLDIdentifierText(node) {
  const values = [];

  function add(value) {
    if (!value) return;
    if (Array.isArray(value)) {
      value.forEach(add);
      return;
    }
    if (typeof value === "string") {
      values.push(value);
      return;
    }
    if (typeof value === "object") {
      add(value.value);
      add(value["@value"]);
      add(value.url);
      add(value.sameAs);
      add(value.identifier);
    }
  }

  add(node?.identifier);
  add(node?.sameAs);
  add(node?.url);
  return uniqueClean(values).join(" ");
}

function extractStandardMetadata(document) {
  const scholarlyTypes = new Set([
    "scholarlyarticle",
    "medicalscholarlyarticle",
    "techarticle",
    "chapter",
    "book",
    "thesis",
    "report"
  ]);

  const citationTitle = firstMeta(document, [
    "citation_title"
  ]);

  const citationAuthors = metaValues(document, [
    "citation_author"
  ]);

  const citationDate = firstMeta(document, [
    "citation_publication_date",
    "citation_date",
    "citation_online_date"
  ]);

  const citationJournal = firstMeta(document, [
    "citation_journal_title",
    "citation_conference_title",
    "prism.publicationname"
  ]);

  const citationDOI = firstMeta(document, [
    "citation_doi",
    "dc.identifier.doi",
    "prism.doi"
  ]);

  const citationPDF = firstMeta(document, [
    "citation_pdf_url"
  ]);

  const dcTitle = firstMeta(document, [
    "dc.title",
    "dcterms.title"
  ]);

  const dcAuthors = metaValues(document, [
    "dc.creator",
    "dcterms.creator"
  ]);

  const dcDate = firstMeta(document, [
    "dc.date",
    "dc.date.issued",
    "dcterms.date",
    "dcterms.issued"
  ]);

  const dcSource = firstMeta(document, [
    "dc.source",
    "dcterms.ispartof"
  ]);

  const dcType = firstMeta(document, [
    "dc.type",
    "dcterms.type"
  ]);

  const jsonNodes = jsonLDNodes(document);

  const scholarlyJSONNodes = jsonNodes
    .filter(node =>
      jsonLDTypes(node).some(type => scholarlyTypes.has(type))
    )
    .sort((left, right) => {
      const score = node => {
        let value = 0;
        if (node.headline || node.name) value += 4;
        if (authorNames(node.author).length) value += 3;
        if (node.datePublished || node.dateCreated) value += 2;
        if (doiFrom(jsonLDIdentifierText(node))) value += 5;
        return value;
      };
      return score(right) - score(left);
    });

  const jsonNode = scholarlyJSONNodes[0] || null;
  const jsonTypes = jsonLDTypes(jsonNode);
  const jsonTitle = clean(jsonNode?.headline || jsonNode?.name);
  const jsonAuthors = authorNames(jsonNode?.author);
  const jsonDate = clean(
    jsonNode?.datePublished
    || jsonNode?.dateCreated
    || jsonNode?.dateModified
  );
  const jsonContainer = objectName(
    jsonNode?.isPartOf
    || jsonNode?.publication
  );
  const jsonDOI = doiFrom(jsonLDIdentifierText(jsonNode));

  let doi = doiFrom(
    [
      citationDOI,
      firstMeta(document, [
        "dc.identifier",
        "dcterms.identifier"
      ]),
      jsonDOI
    ].filter(Boolean).join(" ")
  );

  let title = clean(
    citationTitle
    || dcTitle
    || jsonTitle
  );

  if (!title && doi) {
    title = firstMeta(document, [
      "og:title",
      "twitter:title"
    ]);
  }

  const authors = citationAuthors.length
    ? citationAuthors
    : (dcAuthors.length ? dcAuthors : jsonAuthors);

  const date = clean(
    citationDate
    || dcDate
    || jsonDate
  );

  const containerTitle = clean(
    citationJournal
    || dcSource
    || jsonContainer
  );

  const citationEvidence = !!citationTitle && (
    citationAuthors.length > 0
    || !!citationDate
    || !!citationJournal
    || !!citationPDF
    || !!doi
  );

  const dcEvidence = !!dcTitle
    && dcAuthors.length > 0
    && (
      !!doi
      || !!dcSource
      || /(article|journal|paper|thesis|book|chapter|report)/i.test(dcType)
    );

  const jsonEvidence = !!jsonNode
    && jsonTypes.some(type => scholarlyTypes.has(type))
    && (
      jsonAuthors.length > 0
      || !!jsonDate
      || !!jsonDOI
    );

  if (!title || !(doi || citationEvidence || dcEvidence || jsonEvidence)) {
    return null;
  }

  let itemType = "journalArticle";
  if (jsonTypes.includes("book")) itemType = "book";
  else if (jsonTypes.includes("chapter")) itemType = "bookSection";
  else if (jsonTypes.includes("thesis")) itemType = "thesis";
  else if (jsonTypes.includes("report")) itemType = "report";

  const metadataSources = [];
  if (citationEvidence || citationDOI) metadataSources.push("citation-meta");
  if (dcEvidence) metadataSources.push("dublin-core");
  if (jsonEvidence) metadataSources.push("json-ld");

  const keywords = uniqueClean([
    ...metaValues(document, [
      "citation_keywords",
      "keywords",
      "dc.subject",
      "dcterms.subject"
    ]),
    ...(Array.isArray(jsonNode?.keywords)
      ? jsonNode.keywords
      : String(jsonNode?.keywords || "").split(/[;,]/))
  ]);

  return {
    itemType,
    title,
    authors,
    year: yearFrom(date),
    date,
    containerTitle,
    publisher: clean(
      firstMeta(document, [
        "citation_publisher",
        "dc.publisher",
        "dcterms.publisher"
      ])
      || objectName(jsonNode?.publisher)
    ),
    doi,
    url: firstMeta(document, [
      "citation_public_url",
      "og:url"
    ]) || clean(jsonNode?.url) || document.location?.href || "",
    abstractNote: clean(
      firstMeta(document, [
        "citation_abstract",
        "dc.description",
        "dcterms.description"
      ])
      || jsonNode?.abstract
      || jsonNode?.description
    ),
    keywords,
    language: clean(
      firstMeta(document, [
        "citation_language",
        "dc.language",
        "dcterms.language"
      ])
      || jsonNode?.inLanguage
    ),
    metadataSource: metadataSources.join("+") || "standard-metadata",
    confidence: doi ? "high" : "medium"
  };
}

function extractCandidates(document) {
  const base = document.location?.href || "";
  let hostname = "";

  try {
    hostname = new URL(base).hostname.toLowerCase();
  } catch (_) {}

  let nodes = [];

  const selectors = [
    ".cl-paper-row",
    ".gs_r.gs_or.gs_scl",
    "prm-brief-result-container",
    "prm-brief-result",
    "[data-testid*='result' i]",
    "[data-qa*='result' i]",
    "article.search-result",
    "article.result",
    ".search-result-item",
    ".result-item",
    ".results-list > li",
    ".result-list > li",
    "li.search-result",
    "li.result"
  ];

  for (const selector of selectors) {
    const found = [
      ...document.querySelectorAll(selector)
    ].filter(visible);

    if (found.length > nodes.length) {
      nodes = found;
    }
  }

  // Avoid treating a normal article page as a search page.
  if (nodes.length < 2) return [];

  function semanticScholarCandidate(node) {
    if (!/(^|\.)semanticscholar\.org$/i.test(hostname)) {
      return null;
    }

    const titleLink = node.querySelector(
      "a[data-test-id='title-link'][href*='/paper/']"
    );

    const title = clean(titleLink?.textContent);

    const url = absoluteURL(
      titleLink?.getAttribute?.("href") || "",
      base
    );

    if (!title || !url) {
      return null;
    }

    const authors = uniqueClean(
      [
        ...node.querySelectorAll(
          "[data-test-id='author-list']"
        )
      ]
        .map(element => clean(element.textContent))
        .map(value =>
          value.replace(
            /^\+\d+\s+authors?\s*/i,
            ""
          )
        )
        .filter(value =>
          value
          && !/^\+\d+\s+authors?$/i.test(value)
        )
    );

    const containerTitle = firstText(node, [
      "[data-test-id='normalized-venue-link']",
      "[data-test-id='venue-metadata']",
      ".cl-paper-venue"
    ]);

    const rawText = clean(node.textContent);

    let abstractNote = "";

    const tldrMatch = rawText.match(
      /\bTLDR\s*(.+?)(?:\bExpand\b|\bSave\b|\bCite\b|$)/i
    );

    if (tldrMatch) {
      abstractNote = clean(tldrMatch[1]);
    }

    return {
      title,
      url,
      authors,
      year: yearFrom(rawText),
      doi: doiFrom(rawText),
      containerTitle,
      abstractNote,
      rawText: rawText.slice(0, 4000),
      metadataSource: "semantic-scholar-result-card",
      confidence: "medium"
    };
  }

  const out = [];

  for (const node of nodes.slice(0, 2000)) {
    const semanticCandidate =
      semanticScholarCandidate(node);

    if (semanticCandidate) {
      out.push(semanticCandidate);
      continue;
    }

    const title = firstText(node, [
      ".gs_rt",
      "h3",
      "h2",
      ".item-title",
      ".result-title",
      "[class*='title' i] a",
      "a[class*='title' i]"
    ]).replace(/^\s*\[[^\]]+\]\s*/, "");

    const url = firstLink(node, [
      ".gs_rt a",
      "h3 a",
      "h2 a",
      ".item-title a",
      ".result-title a",
      "a[class*='title' i]"
    ], base);

    if (!title || !url) continue;

    const metadata = firstText(node, [
      ".gs_a",
      ".item-detail",
      ".result-meta",
      ".metadata",
      "[class*='author' i]",
      "[class*='creator' i]"
    ]);

    const abstractNote = firstText(node, [
      ".gs_rs",
      ".item-description",
      ".result-snippet",
      ".abstract",
      "[class*='snippet' i]"
    ]);

    out.push({
      title,
      url,
      authors: metadata,
      year: yearFrom(metadata || node.textContent),
      doi: doiFrom(node.textContent),
      abstractNote,
      rawText: clean(node.textContent).slice(0, 4000)
    });
  }

  return out;
}
function totalHintFromText(text) {
  const normalized = clean(text).replace(/[\u00a0\u202f]/g, " ");
  const patterns = [
    /(?:about|approximately|approx\.?|total(?:\s+of)?|showing\s+\d+[–-]\d+\s+of)\s+([\d,.\s]+)\s+(?:results?|records?|items?)/i,
    /([\d,.\s]+)\s+(?:results?|records?|items?)\b/i,
    /(?:约|共|总计)\s*([\d,.，\s]+)\s*(?:条|项)?(?:结果|记录|文献)/,
    /找到\s*([\d,.，\s]+)\s*(?:条|项)?/
  ];
  for (const pattern of patterns) {
    const match = normalized.match(pattern);
    if (!match) continue;
    const value = Number(match[1].replace(/[^\d]/g, ""));
    if (Number.isFinite(value) && value > 0 && value < 100000000) return value;
  }
  return 0;
}

function authenticationState(document) {
  const url = document.location?.href || "";
  const title = clean(document.title);
  const body = clean(document.body?.innerText).slice(0, 20000);
  const visiblePassword = [...document.querySelectorAll("input[type='password']")].some(visible);
  const visibleOTP = [...document.querySelectorAll("input[autocomplete='one-time-code'], input[name*='otp' i], input[id*='otp' i]")].some(visible);
  const captcha = [
    "iframe[src*='recaptcha']", "iframe[src*='hcaptcha']", "iframe[src*='challenges.cloudflare.com']",
    ".g-recaptcha", ".h-captcha", "#captcha", "[class*='captcha' i]", "[id*='captcha' i]"
  ].some(selector => [...document.querySelectorAll(selector)].some(visible));
  const urlLogin = /(?:\/|[?&])(login|signin|sign-in|authenticate|authentication|saml|shibboleth|openathens|oauth|authorize|captcha|challenge)(?:\/|[?&#=]|$)/i.test(url);
  const titleLogin = /(sign\s*in|log\s*in|authentication|verify|verification|single sign-on|institutional login|human verification|access denied)/i.test(title);
  const bodyChallenge = /(verify you are human|unusual traffic|automated queries|complete the security check|checking your browser|captcha|人机验证|验证您是真人|异常流量)/i.test(body);
  const bodyLogin = /(institutional login|sign in through your institution|single sign-on|shibboleth|openathens|use your university account|学校账号|机构登录|统一身份认证)/i.test(body);
  const required = visiblePassword || visibleOTP || captcha || bodyChallenge || (urlLogin && (titleLogin || bodyLogin || visiblePassword));
  return {
    required,
    kind: captcha || bodyChallenge ? "human-verification" : (visiblePassword || visibleOTP || urlLogin || bodyLogin ? "institution-login" : ""),
    visiblePassword,
    visibleOTP,
    captcha
  };
}

function pageSignature(document, candidates, standardMetadata = null) {
  const parts = [
    document.location?.href || "",
    clean(document.title),
    String(candidates.length),
    standardMetadata?.title || "",
    standardMetadata?.doi || ""
  ];
  for (const item of candidates.slice(0, 20)) parts.push(item.title, item.url);
  let hash = 2166136261;
  const text = parts.join("\n");
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function paginationScore(element) {
  if (
    !visible(element)
    || element.disabled
    || element.getAttribute?.("aria-disabled") === "true"
  ) {
    return -Infinity;
  }

  const rel =
    clean(element.getAttribute?.("rel")).toLowerCase();

  const aria =
    clean(element.getAttribute?.("aria-label"));

  const title =
    clean(element.getAttribute?.("title"));

  const text =
    clean(element.textContent);

  const cls =
    clean(element.className);

  const parentClass =
    clean(element.parentElement?.className);

  const labels = [
    aria,
    title,
    text
  ].filter(Boolean);

  const hasNextLabel = labels.some(value =>
    /^(?:(?:go to|view)\s+)?(?:the\s+)?next(?:\s+page)?$/i.test(
      value
    )
    || /^older(?:\s+(?:results|posts|articles))?$/i.test(
      value
    )
    || /^more\s+results$/i.test(
      value
    )
  );

  const hasChineseNextLabel = labels.some(value =>
    /^(?:前往)?(?:下一页|下页|更多结果)$/.test(
      value
    )
  );

  const hasPreviousLabel = labels.some(value =>
    /^(?:(?:go to|view)\s+)?(?:the\s+)?(?:previous|prev)(?:\s+page)?$/i.test(
      value
    )
    || /^(?:上一页|上页)$/.test(
      value
    )
  );

  const paginationContext =
    /pagination|pager|paginator|page-next|nav-next/i.test(
      `${cls} ${parentClass}`
    );

  let score = 0;

  if (rel.split(/\s+/).includes("next")) {
    score += 100;
  }

  if (hasNextLabel) {
    score += 55;
  }

  if (hasChineseNextLabel) {
    score += 55;
  }

  if (paginationContext) {
    score += 25;
  }

  if (element.tagName === "A" && element.href) {
    score += 10;
  }

  if (hasPreviousLabel) {
    score -= 100;
  }

  return score;
}

function findAdvanceElement(document) {
  const selectors = [
    "a[rel~='next']", "button[rel~='next']",
    "a[aria-label*='next' i]", "button[aria-label*='next' i]",
    "a[title*='next' i]", "button[title*='next' i]",
    ".pagination a", ".pagination button", ".pager a", ".pager button",
    "[class*='pagination' i] a", "[class*='pagination' i] button",
    "[class*='paginator' i] a", "[class*='paginator' i] button",
    "a", "button"
  ];
  const seen = new Set();
  const scored = [];
  for (const selector of selectors) {
    for (const element of document.querySelectorAll(selector)) {
      if (seen.has(element)) continue;
      seen.add(element);
      const score = paginationScore(element);
      if (score >= 50) scored.push({ element, score });
    }
    if (scored.some(x => x.score >= 100)) break;
  }
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.element || null;
}

function advance(document) {
  const element = findAdvanceElement(document);
  if (element) {
    const href = element.href || element.getAttribute?.("href") || "";
    if (href && !/^javascript:/i.test(href)) {
      return { type: "url", url: absoluteURL(href, document.location.href), label: clean(element.textContent || element.getAttribute?.("aria-label")) };
    }
    try {
      element.scrollIntoView({ block: "center", behavior: "auto" });
      element.click();
      return { type: "click", label: clean(element.textContent || element.getAttribute?.("aria-label")) };
    } catch (_) {}
  }

  const listCandidates = extractCandidates(document);

  const canUseScrollFallback =
    listCandidates.length >= 2;

  // Generic bottom scrolling is useful for dynamic or infinite result lists,
  // but it causes a full waitForAdvance timeout on ordinary article pages
  // and Translator-only search pages such as PubMed.
  if (!canUseScrollFallback) {
    return {
      type: "done",
      reason: "no-generic-result-list"
    };
  }

  const win = document.defaultView;
  const scrolling =
    document.scrollingElement
    || document.documentElement;

  const before = scrolling.scrollTop;

  const max = Math.max(
    0,
    scrolling.scrollHeight - win.innerHeight
  );

  if (
    max
    > before + Math.max(
      300,
      win.innerHeight * 0.25
    )
  ) {
    win.scrollTo({
      top: max,
      behavior: "auto"
    });

    return {
      type: "scroll",
      before,
      after: max
    };
  }

  return {
    type: "done",
    reason: "already-at-page-bottom"
  };
}

export const ZIPPWebCrawlerTestAPI = Object.freeze({
  extractStandardMetadata,
  extractCandidates,
  totalHintFromText,
  authenticationState,
  pageSignature,
  paginationScore,
  findAdvanceElement,
  advance
});

export class ZIPPWebCrawlerChild extends JSWindowActorChild {
  async receiveMessage(message) {
    const document = this.document;
    if (!document) return null;
    if (message.name === "getState") {
      const candidates = extractCandidates(document);
      const standardMetadata = extractStandardMetadata(document);
      const auth = authenticationState(document);
      const scrolling = document.scrollingElement || document.documentElement;
      return {
        url: document.location?.href || "",
        title: clean(document.title),
        readyState: document.readyState,
        candidates,
        standardMetadata,
        resultCount: candidates.length + (standardMetadata ? 1 : 0),
        totalHint: totalHintFromText(document.body?.innerText || ""),
        signature: pageSignature(document, candidates, standardMetadata),
        authRequired: auth.required,
        authKind: auth.kind,
        scrollTop: scrolling?.scrollTop || 0,
        scrollHeight: scrolling?.scrollHeight || 0,
        viewportHeight: document.defaultView?.innerHeight || 0
      };
    }
    if (message.name === "advance") return advance(document);
    return null;
  }
}
