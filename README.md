# Zotero Import Preprocessor 1.2.0

A Zotero 9 desktop plugin for importing bibliographic data from both local structured files and academic search-result URLs.

## Main features

- Local input: CSV/TSV, XLSX/XLSM, BibTeX/BibLaTeX, RIS, and CSL JSON.
- URL input: paste complete academic search-result page URLs.
- Automatic pagination, “load more” handling, and infinite-scroll attempts.
- Zotero web-translator extraction with a generic search-result fallback.
- Optional Crossref enrichment for records that do not already have a DOI, with candidate scoring and bounded retry handling.
- Interactive Zotero window for CAPTCHA or institutional sign-in, reusing the same cookie session.
- Progress, conditional ETA, pause/resume, and stop-with-partial-results controls.
- Identifier normalization, exact duplicate merging, probable-duplicate flags, review tags, batch collections, and audit exports.

Local HTML/MHTML input and automatic PDF downloading are not included in this release.

URL compatibility depends on each site's markup, pagination, access policy, and Zotero translator coverage. This release does not claim that most arbitrary links can be parsed.

## Compatibility

- Zotero `9.0`–`9.0.*`
- Windows, macOS, and Linux desktop builds; real-site and authentication flows require platform testing.

## Install

Download `zotero-import-preprocessor-1.2.0-zotero9.xpi`, open **Tools → Plugins** in Zotero, and drag the XPI into the plugins window.

Detailed Chinese documentation: [README_CN.md](README_CN.md).

## Build and validate

```text
RUN_TESTS.bat
python scripts/build_xpi.py
python scripts/validate_package.py dist/zotero-import-preprocessor-1.2.0-zotero9.xpi
```

`RUN_TESTS.bat` runs the offline unit, fixture, mock-runtime, syntax, and package checks. Real-site smoke tests remain manual and analysis-only.

## Data and privacy

- Local file parsing and Zotero writes are performed locally.
- Web URL analysis connects to the supplied site and any pagination pages it opens.
- If optional Crossref enrichment is enabled for a record without a DOI, its title, first author, and publication year may be sent to `api.crossref.org` for candidate lookup and scoring.
- The plugin does not collect telemetry or save passwords.

## License

MIT
