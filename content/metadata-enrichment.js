(function (global) {
  "use strict";

  function core() {
    if (!global.ZIPP_Core) {
      throw new Error("ZIPP_Core 未加载。");
    }

    return global.ZIPP_Core;
  }

  function clean(value) {
    return String(value ?? "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function stripMarkup(value) {
    const source = String(value || "");

    if (!source) return "";

    try {
      if (typeof DOMParser !== "undefined") {
        const document = new DOMParser().parseFromString(
          source,
          "text/html"
        );

        return clean(
          document.body?.textContent ||
          document.documentElement?.textContent ||
          source
        );
      }
    } catch (_) {}

    return clean(
      source.replace(/<[^>]+>/g, " ")
    );
  }

  function firstArrayValue(value) {
    if (!Array.isArray(value)) return "";
    return clean(value[0]);
  }

  function crossrefYear(item) {
    const dateObjects = [
      item?.["published-print"],
      item?.["published-online"],
      item?.published,
      item?.issued,
      item?.created
    ];

    for (const dateObject of dateObjects) {
      const year =
        dateObject?.["date-parts"]?.[0]?.[0];

      if (
        Number.isInteger(year) &&
        year >= 1000 &&
        year <= 2200
      ) {
        return String(year);
      }
    }

    return "";
  }

  function crossrefDate(item) {
    const dateObjects = [
      item?.["published-print"],
      item?.["published-online"],
      item?.published,
      item?.issued
    ];

    for (const dateObject of dateObjects) {
      const parts =
        dateObject?.["date-parts"]?.[0];

      if (!Array.isArray(parts) || !parts.length) {
        continue;
      }

      return parts
        .filter(value => Number.isInteger(value))
        .join("-");
    }

    return "";
  }

  function crossrefAuthors(item) {
    if (!Array.isArray(item?.author)) return [];

    return item.author
      .map(author => {
        const family = clean(author?.family);
        const given = clean(author?.given);
        const name = clean(author?.name);

        if (family && given) {
          return `${family}, ${given}`;
        }

        return family || given || name;
      })
      .filter(Boolean);
  }

  function crossrefType(value) {
    const type = clean(value).toLowerCase();

    const map = {
      "journal-article": "journalArticle",
      "proceedings-article": "conferencePaper",
      "book-chapter": "bookSection",
      "book-section": "bookSection",
      "book": "book",
      "monograph": "book",
      "edited-book": "book",
      "reference-book": "book",
      "dissertation": "thesis",
      "report": "report",
      "standard": "report",
      "posted-content": "preprint"
    };

    return map[type] || "journalArticle";
  }

  function crossrefData(item) {
    const api = core();
    const doi = api.normalizeDOI(item?.DOI);

    const issn = Array.isArray(item?.ISSN)
      ? item.ISSN.join("; ")
      : clean(item?.ISSN);

    return {
      itemType: crossrefType(item?.type),
      title:
        firstArrayValue(item?.title) ||
        firstArrayValue(item?.["short-title"]),
      authors: crossrefAuthors(item),
      year: crossrefYear(item),
      date: crossrefDate(item),
      containerTitle:
        firstArrayValue(item?.["container-title"]) ||
        firstArrayValue(item?.["short-container-title"]),
      volume: clean(item?.volume),
      issue: clean(item?.issue),
      pages:
        clean(item?.page) ||
        clean(item?.["article-number"]),
      publisher: clean(item?.publisher),
      doi,
      url:
        clean(item?.URL) ||
        (doi ? `https://doi.org/${doi}` : ""),
      issn,
      abstractNote: stripMarkup(item?.abstract),
      language: clean(item?.language)
    };
  }

  function normalizedNamePart(value) {
    return clean(value)
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  }

  function firstAuthorSurname(authors) {
    let value = Array.isArray(authors)
      ? clean(authors[0])
      : clean(authors);

    if (!value) return "";

    value = value
      .split(/\s*;\s*|\r?\n/, 1)[0]
      .trim();

    const commaParts = value
      .split(",")
      .map(clean)
      .filter(Boolean);

    if (commaParts.length >= 2) {
      const left = commaParts[0];

      // Connected Papers may store a complete comma-separated
      // author list in one field, beginning with "S. Surname".
      if (
        /[.]/.test(left) ||
        left.split(/\s+/).length > 1
      ) {
        value = left;
      } else {
        // Crossref normally stores creators as "Surname, Given".
        return normalizedNamePart(left);
      }
    }

    const parts = value
      .split(/\s+/)
      .filter(Boolean);

    return normalizedNamePart(
      parts[parts.length - 1] || value
    );
  }

  function queryTitleForRecord(record) {
    let title = clean(record?.title);

    title = title
      .replace(
        /^MIT\s+Open\s+Access\s+Articles\s+/i,
        ""
      )
      .replace(/^\[\s*/, "")
      .replace(/\s*\]\.?\s*$/, "")
      .trim();

    const surname =
      firstAuthorSurname(record?.authors || []);

    if (surname) {
      const firstWord =
        title.split(/\s+/, 1)[0] || "";

      if (
        normalizedNamePart(firstWord) === surname
      ) {
        title = title
          .slice(firstWord.length)
          .trim();
      }
    }

    return title;
  }

  function canonicalTitle(value) {
    return core()
      .normalizeTitle(value)
      .replace(
        /^mit open access articles\s+/,
        ""
      )
      .replace(
        /\bthree dimensional\b/g,
        "3d"
      )
      .replace(
        /\bnon coding\b/g,
        "noncoding"
      )
      .replace(
        /\blong non coding\b/g,
        "long noncoding"
      )
      .replace(/\s+/g, " ")
      .trim();
  }

  function canonicalRecordTitle(record) {
    let title =
      canonicalTitle(record?.title);

    const surname =
      firstAuthorSurname(record?.authors || []);

    if (
      surname &&
      title.startsWith(`${surname} `)
    ) {
      title = title
        .slice(surname.length + 1)
        .trim();
    }

    return title;
  }
  function titleTokenSet(value) {
    const stopWords = new Set([
      "a",
      "an",
      "the",
      "of",
      "and",
      "or",
      "to",
      "in",
      "on",
      "for",
      "with",
      "by",
      "from"
    ]);

    return new Set(
      canonicalTitle(value)
        .split(/\s+/)
        .filter(token =>
          token.length > 1 &&
          !stopWords.has(token)
        )
    );
  }

  function tokenDiceSimilarity(left, right) {
    const leftTokens =
      titleTokenSet(left);

    const rightTokens =
      titleTokenSet(right);

    if (
      !leftTokens.size ||
      !rightTokens.size
    ) {
      return 0;
    }

    let intersection = 0;

    for (const token of leftTokens) {
      if (rightTokens.has(token)) {
        intersection++;
      }
    }

    return (
      (
        2 * intersection /
        (
          leftTokens.size +
          rightTokens.size
        )
      ) * 100
    );
  }
  function scoreCandidate(record, candidate) {
    const api = core();
    const data = crossrefData(candidate);

    const recordTitle =
      api.normalizeTitle(record?.title);

    const candidateTitle =
      api.normalizeTitle(data.title);

    const rawTitleSimilarity =
      recordTitle && candidateTitle
        ? api.similarity(
            recordTitle,
            candidateTitle
          )
        : 0;

    const canonicalRecord =
      canonicalRecordTitle(record);

    const canonicalCandidate =
      canonicalTitle(data.title);

    const canonicalSimilarity =
      canonicalRecord && canonicalCandidate
        ? api.similarity(
            canonicalRecord,
            canonicalCandidate
          )
        : 0;

    const titleSimilarity =
      Math.max(
        rawTitleSimilarity,
        canonicalSimilarity
      );

    const tokenSimilarity =
      tokenDiceSimilarity(
        canonicalRecord,
        canonicalCandidate
      );

    const exactTitle =
      Boolean(canonicalRecord) &&
      canonicalRecord === canonicalCandidate;

    const shorterLength =
      Math.min(
        canonicalRecord.length,
        canonicalCandidate.length
      );

    const longerLength =
      Math.max(
        canonicalRecord.length,
        canonicalCandidate.length
      );

    const containmentRatio =
      longerLength
        ? shorterLength / longerLength
        : 0;

    const titleContained =
      Boolean(canonicalRecord) &&
      Boolean(canonicalCandidate) &&
      (
        canonicalRecord.includes(
          canonicalCandidate
        ) ||
        canonicalCandidate.includes(
          canonicalRecord
        )
      );

    const strongContainment =
      titleContained &&
      containmentRatio >= 0.82;

    const recordSurname =
      firstAuthorSurname(
        record?.authors || []
      );

    const candidateSurname =
      firstAuthorSurname(
        data.authors || []
      );

    const authorMatch =
      Boolean(recordSurname) &&
      Boolean(candidateSurname) &&
      recordSurname === candidateSurname;

    const recordYear =
      api.normalizeYear(record?.year);

    const candidateYear =
      api.normalizeYear(data.year);

    const yearDelta =
      recordYear && candidateYear
        ? Math.abs(
            Number(recordYear) -
            Number(candidateYear)
          )
        : null;

    const yearCompatible =
      yearDelta === null ||
      yearDelta <= 1;

    const accepted =
      (
        exactTitle &&
        yearCompatible
      ) ||
      (
        titleSimilarity >= 98 &&
        yearCompatible
      ) ||
      (
        titleSimilarity >= 92 &&
        authorMatch &&
        yearCompatible
      ) ||
      (
        tokenSimilarity >= 72 &&
        authorMatch &&
        yearCompatible
      ) ||
      (
        strongContainment &&
        titleSimilarity >= 84 &&
        authorMatch &&
        yearCompatible
      );

    let score = Math.max(titleSimilarity, tokenSimilarity);

    if (exactTitle) score += 8;
    if (strongContainment) score += 3;
    if (authorMatch) score += 5;

    if (yearDelta === 0) {
      score += 4;
    } else if (yearDelta === 1) {
      score += 2;
    }

    return {
      accepted,
      score,
      titleSimilarity,
      tokenSimilarity,
      rawTitleSimilarity,
      canonicalSimilarity,
      exactTitle,
      strongContainment,
      authorMatch,
      recordSurname,
      candidateSurname,
      yearDelta,
      data,
      crossrefScore:
        Number(candidate?.score) || 0
    };
  }

  async function requestJSON(
    url,
    timeoutMs,
    options = {}
  ) {
    const requestedRetries =
      Number(options.maxRetries);

    const maxRetries =
      Number.isFinite(requestedRetries)
        ? Math.max(
            0,
            Math.min(6, requestedRetries)
          )
        : 4;

    const requestedBaseDelay =
      Number(options.retryBaseMs);

    const retryBaseMs =
      Number.isFinite(requestedBaseDelay)
        ? Math.max(
            500,
            requestedBaseDelay
          )
        : 1500;

    for (
      let attempt = 0;
      attempt <= maxRetries;
      attempt++
    ) {
      try {
        const response =
          await Zotero.HTTP.request(
            "GET",
            url,
            {
              responseType: "json",
              timeout: timeoutMs,
              headers: {
                Accept: "application/json"
              }
            }
          );

        let payload =
          response?.response ??
          response?.body ??
          response;

        if (typeof payload === "string") {
          payload = JSON.parse(payload);
        }

        return payload;
      } catch (error) {
        const message =
          error?.message ||
          String(error);

        const statusFromMessage =
          message.match(
            /status code\s+(\d{3})/i
          )?.[1];

        const status =
          Number(
            error?.status ||
            error?.xmlhttp?.status ||
            statusFromMessage ||
            0
          );

        const retryable =
          [
            429,
            500,
            502,
            503,
            504
          ].includes(status);

        if (
          !retryable ||
          attempt >= maxRetries
        ) {
          throw error;
        }

        let retryAfterSeconds = 0;

        try {
          retryAfterSeconds =
            Number(
              error?.xmlhttp
                ?.getResponseHeader?.(
                  "Retry-After"
                )
            ) || 0;
        } catch (_) {}

        const exponentialDelay =
          retryBaseMs *
          Math.pow(2, attempt);

        const retryDelay =
          Math.max(
            retryAfterSeconds * 1000,
            exponentialDelay
          ) +
          Math.floor(Math.random() * 300);

        await Zotero.Promise.delay(
          Math.min(
            retryDelay,
            30000
          )
        );
      }
    }

    throw new Error(
      "Crossref request retry loop ended unexpectedly."
    );
  }

  async function lookupCrossref(
    record,
    options = {}
  ) {
    const queryTitle =
      queryTitleForRecord(record);

    if (!queryTitle) {
      return {
        accepted: false,
        reason: "missing-title",
        best: null,
        candidates: [],
        fallbackUsed: false,
        requestCount: 0
      };
    }

    const recordYear =
      core().normalizeYear(record?.year);

    const authorSurname =
      firstAuthorSurname(
        record?.authors || []
      );

    const rows = Math.max(
      1,
      Math.min(
        20,
        Number(options.rows) || 20
      )
    );

    function buildURL(includeAuthor) {
      const requestURL = new URL(
        "https://api.crossref.org/works"
      );

      requestURL.searchParams.set(
        "query.title",
        queryTitle
      );

      if (
        includeAuthor &&
        authorSurname
      ) {
        requestURL.searchParams.set(
          "query.author",
          authorSurname
        );
      }

      if (recordYear) {
        const numericYear =
          Number(recordYear);

        requestURL.searchParams.set(
          "filter",
          [
            `from-pub-date:${numericYear - 1}-01-01`,
            `until-pub-date:${numericYear + 1}-12-31`
          ].join(",")
        );
      }

      requestURL.searchParams.set(
        "rows",
        String(rows)
      );

      if (clean(options.mailto)) {
        requestURL.searchParams.set(
          "mailto",
          clean(options.mailto)
        );
      }

      return requestURL.toString();
    }

    async function query(includeAuthor) {
      const payload = await requestJSON(
        buildURL(includeAuthor),
        Number(options.timeoutMs) || 20000,
        {
          maxRetries:
            options.maxRetries,
          retryBaseMs:
            options.retryBaseMs
        }
      );

      return Array.isArray(
        payload?.message?.items
      )
        ? payload.message.items
        : [];
    }

    const primaryItems =
      await query(true);

    let allItems =
      [...primaryItems];

    let primaryCandidates =
      primaryItems
        .map(item => ({
          item,
          ...scoreCandidate(record, item)
        }))
        .sort((left, right) =>
          right.score - left.score ||
          right.crossrefScore -
            left.crossrefScore
        );

    const primaryAccepted =
      primaryCandidates.some(
        candidate =>
          candidate.accepted
      );

    let fallbackUsed = false;
    let requestCount = 1;

    if (!primaryAccepted) {
      fallbackUsed = true;

      await Zotero.Promise.delay(
        Math.max(
          400,
          Number(options.fallbackDelayMs) ||
            500
        )
      );

      const fallbackItems =
        await query(false);

      allItems.push(...fallbackItems);
      requestCount++;
    }

    const uniqueItems = new Map();

    for (const item of allItems) {
      const data =
        crossrefData(item);

      const key =
        data.doi ||
        (
          `${core().normalizeTitle(data.title)}` +
          `|${data.year || ""}`
        );

      if (!key) continue;

      const existing =
        uniqueItems.get(key);

      if (
        !existing ||
        Number(item?.score || 0) >
          Number(existing?.score || 0)
      ) {
        uniqueItems.set(
          key,
          item
        );
      }
    }

    let candidates =
      [...uniqueItems.values()]
        .map(item => ({
          item,
          ...scoreCandidate(record, item)
        }))
        .sort((left, right) =>
          right.score - left.score ||
          right.crossrefScore -
            left.crossrefScore
        );

    // Final rescue for unstable Crossref ranking:
    // query by title only, without author or year restrictions,
    // and inspect up to 100 candidates. This runs only when the
    // normal and fallback searches found no acceptable result.
    let rescueUsed = false;

    if (
      !candidates.some(
        candidate => candidate.accepted
      )
    ) {
      rescueUsed = true;

      await Zotero.Promise.delay(
        Math.max(
          700,
          Number(options.fallbackDelayMs) ||
            700
        )
      );

      const rescueURL = new URL(
        "https://api.crossref.org/works"
      );

      rescueURL.searchParams.set(
        "query.title",
        queryTitle
      );

      rescueURL.searchParams.set(
        "rows",
        "100"
      );

      if (clean(options.mailto)) {
        rescueURL.searchParams.set(
          "mailto",
          clean(options.mailto)
        );
      }

      const rescuePayload =
        await requestJSON(
          rescueURL.toString(),
          Number(options.timeoutMs) || 20000,
          {
            maxRetries:
              options.maxRetries,
            retryBaseMs:
              options.retryBaseMs
          }
        );

      const rescueItems =
        Array.isArray(
          rescuePayload?.message?.items
        )
          ? rescuePayload.message.items
          : [];

      for (const item of rescueItems) {
        const data =
          crossrefData(item);

        const key =
          data.doi ||
          (
            `${core().normalizeTitle(data.title)}` +
            `|${data.year || ""}`
          );

        if (!key) continue;

        const existing =
          uniqueItems.get(key);

        if (
          !existing ||
          Number(item?.score || 0) >
            Number(existing?.score || 0)
        ) {
          uniqueItems.set(
            key,
            item
          );
        }
      }

      candidates =
        [...uniqueItems.values()]
          .map(item => ({
            item,
            ...scoreCandidate(record, item)
          }))
          .sort((left, right) =>
            right.score - left.score ||
            right.crossrefScore -
              left.crossrefScore
          );
    }

    let best =
      candidates.find(
        candidate => candidate.accepted
      ) ||
      candidates[0] ||
      null;

    let doiRefreshUsed = false;
    let doiRefreshError = "";

    // Crossref search results can occasionally contain incomplete or
    // inconsistent publication dates. If an exact-title DOI candidate
    // is rejected only because of a large year difference, refresh the
    // authoritative metadata from the single-work DOI endpoint.
    if (
      best &&
      !best.accepted &&
      (
        best.exactTitle === true ||
        Number(
          best.titleSimilarity || 0
        ) >= 99.5
      ) &&
      best.data?.doi &&
      best.yearDelta !== null &&
      best.yearDelta > 1
    ) {
      try {
        await Zotero.Promise.delay(
          Math.max(
            500,
            Number(options.fallbackDelayMs) ||
              500
          )
        );

        const doiURL =
          "https://api.crossref.org/works/" +
          encodeURIComponent(
            best.data.doi
          );

        const doiPayload =
          await requestJSON(
            doiURL,
            Number(options.timeoutMs) || 20000,
            {
              maxRetries:
                options.maxRetries,
              retryBaseMs:
                options.retryBaseMs
            }
          );

        const refreshedItem =
          doiPayload?.message;

        if (
          refreshedItem &&
          typeof refreshedItem === "object"
        ) {
          const refreshedCandidate = {
            item: refreshedItem,
            ...scoreCandidate(
              record,
              refreshedItem
            )
          };

          // The single-work DOI endpoint is authoritative.
          // When its normalized title exactly matches the source,
          // accept it even if the source supplied an incorrect year.
          const exactRefreshedTitle =
            refreshedCandidate.exactTitle === true ||
            Number(
              refreshedCandidate.titleSimilarity || 0
            ) >= 99.5;

          if (
            !refreshedCandidate.accepted &&
            exactRefreshedTitle &&
            refreshedCandidate.data?.doi
          ) {
            refreshedCandidate.accepted = true;
            refreshedCandidate.acceptedByDOIRefresh = true;
          }

          const refreshedDOI =
            core().normalizeDOI(
              refreshedCandidate.data?.doi
            );

          candidates =
            candidates.filter(candidate =>
              core().normalizeDOI(
                candidate.data?.doi
              ) !== refreshedDOI
            );

          candidates.push(
            refreshedCandidate
          );

          candidates.sort(
            (left, right) =>
              right.score - left.score ||
              right.crossrefScore -
                left.crossrefScore
          );

          best =
            candidates.find(
              candidate =>
                candidate.accepted
            ) ||
            candidates[0] ||
            null;

          doiRefreshUsed = true;
          requestCount++;
        }
      } catch (error) {
        doiRefreshError =
          error?.message ||
          String(error);

        try {
          Zotero.logError(error);
        } catch (_) {}
      }
    }

    return {
      accepted:
        Boolean(best?.accepted),

      reason:
        best
          ? (
              best.accepted
                ? "accepted"
                : "below-threshold"
            )
          : "no-results",

      best,
      candidates,
      fallbackUsed,
      rescueUsed,
      doiRefreshUsed,
      doiRefreshError,
      requestCount:
        requestCount +
        (rescueUsed ? 1 : 0)};
  }

  function mergeAcceptedRecord(record, data) {
    const api = core();

    return api.newRecord(
      {
        itemType:
          data.itemType ||
          record.itemType,

        title:
          data.title ||
          record.title,

        authors:
          Array.isArray(data.authors) &&
          data.authors.length
            ? data.authors
            : record.authors,

        editors:
          record.editors,

        year:
          data.year ||
          record.year,

        date:
          data.date ||
          record.date,

        containerTitle:
          data.containerTitle ||
          record.containerTitle,

        bookTitle:
          record.bookTitle,

        volume:
          data.volume ||
          record.volume,

        issue:
          data.issue ||
          record.issue,

        pages:
          data.pages ||
          record.pages,

        publisher:
          data.publisher ||
          record.publisher,

        place:
          record.place,

        doi:
          data.doi ||
          record.doi,

        url:
          data.url ||
          record.url,

        isbn:
          record.isbn,

        issn:
          data.issn ||
          record.issn,

        pmid:
          record.pmid,

        arxiv:
          record.arxiv,

        abstractNote:
          data.abstractNote ||
          record.abstractNote,

        keywords:
          record.keywords,

        language:
          data.language ||
          record.language,

        notes:
          record.notes,

        raw:
          record.raw
      },
      record.source || {}
    );
  }

  async function enrichRecords(
    records,
    options = {},
    controller = null,
    onProgress = () => {}
  ) {
    const input = Array.isArray(records)
      ? records
      : [];

    const output = [];
    const events = [];
    const errors = [];

    let matched = 0;
    let unmatched = 0;
    let skipped = 0;

    const delayMs = Math.max(
      0,
      Number(options.delayMs) || 1100
    );

    for (let index = 0; index < input.length; index++) {
      await controller?.checkpoint?.();

      const record = input[index];

      if (
        options.skipExistingDOI !== false &&
        clean(record?.doi)
      ) {
        output.push(record);
        skipped++;

        events.push({
          index,
          title: record?.title || "",
          status: "skipped-existing-doi",
          doi: record?.doi || ""
        });

        continue;
      }

      onProgress({
        phase: "metadata-enrichment",
        index: index + 1,
        total: input.length,
        title: record?.title || "",
        message:
          `正在补全元数据 ${index + 1}/${input.length}：` +
          `${record?.title || "无题名记录"}`
      });

      try {
        const result = await lookupCrossref(
          record,
          options
        );

        if (
          result.accepted &&
          result.best?.data
        ) {
          const enriched = mergeAcceptedRecord(
            record,
            result.best.data
          );

          output.push(enriched);
          matched++;

          events.push({
            index,
            title: record?.title || "",
            status: "matched",
            doi: enriched.doi || "",
            matchedTitle:
              result.best.data.title || "",
            titleSimilarity:
              result.best.titleSimilarity,
            authorMatch:
              result.best.authorMatch,
            yearDelta:
              result.best.yearDelta
          });
        } else {
          output.push(record);
          unmatched++;

          events.push({
            index,
            title: record?.title || "",
            status: "unmatched",
            reason: result.reason,
            bestTitle:
              result.best?.data?.title || "",
            bestDOI:
              result.best?.data?.doi || "",
            titleSimilarity:
              result.best?.titleSimilarity ?? null,
            authorMatch:
              result.best?.authorMatch ?? null,
            yearDelta:
              result.best?.yearDelta ?? null
          });
        }
      } catch (error) {
        output.push(record);

        const message =
          error?.message ||
          String(error);

        errors.push({
          index,
          title: record?.title || "",
          message
        });

        events.push({
          index,
          title: record?.title || "",
          status: "error",
          message
        });
      }

      if (
        index < input.length - 1 &&
        delayMs > 0
      ) {
        if (
          controller &&
          typeof controller.delay === "function"
        ) {
          await controller.delay(delayMs);
        } else {
          await Zotero.Promise.delay(delayMs);
        }
      }
    }

    return {
      records: output,
      events,
      errors,
      matched,
      unmatched,
      skipped,
      total: input.length
    };
  }

  const api = {
    lookupCrossref,
    crossrefData,
    scoreCandidate,
    mergeAcceptedRecord,
    enrichRecords
  };

  global.ZIPP_MetadataEnrichment = api;

  if (
    typeof module !== "undefined" &&
    module.exports
  ) {
    module.exports = api;
  }
})(
  typeof globalThis !== "undefined"
    ? globalThis
    : this
);