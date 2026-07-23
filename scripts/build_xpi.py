#!/usr/bin/env python3
from __future__ import annotations

import hashlib
import json
import re
import tempfile
import sys
import zipfile
from xml.etree import ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
MANIFEST = ROOT / "manifest.json"
UPDATE_URL = "https://raw.githubusercontent.com/ThatGuo/zotero-import-preprocessor/main/updates.json"
RELEASE_BASE = "https://github.com/ThatGuo/zotero-import-preprocessor/releases/download"

RUNTIME_FILES = [
    Path("manifest.json"),
    Path("bootstrap.js"),
    Path("prefs.js"),
    Path("LICENSE"),
]
RUNTIME_DIRS = [Path("content"), Path("locale")]

FIXED_ZIP_DATE_TIME = (1980, 1, 1, 0, 0, 0)
FIXED_ZIP_EXTERNAL_ATTR = 0o100644 << 16
TEXT_FILE_NAMES = {"LICENSE"}
TEXT_SUFFIXES = {
    ".css",
    ".csv",
    ".ftl",
    ".html",
    ".js",
    ".json",
    ".md",
    ".mjs",
    ".properties",
    ".rdf",
    ".ris",
    ".svg",
    ".txt",
    ".xhtml",
    ".xml",
    ".yaml",
    ".yml",
}


def fail(message: str) -> None:
    raise SystemExit(f"ERROR: {message}")


def validate_source() -> dict:
    if not MANIFEST.exists():
        fail("manifest.json is missing")
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    if manifest.get("manifest_version") != 2:
        fail("manifest_version must be 2")
    zotero = manifest.get("applications", {}).get("zotero", {})
    if zotero.get("id") != "zotero-import-preprocessor@chenghanwu.dev":
        fail("unexpected applications.zotero.id")
    if zotero.get("update_url") != UPDATE_URL:
        fail(f"applications.zotero.update_url must be {UPDATE_URL}")
    if zotero.get("strict_min_version") != "9.0":
        fail("strict_min_version must be 9.0")
    if zotero.get("strict_max_version") != "9.0.*":
        fail("strict_max_version must be 9.0.*")
    for rel in RUNTIME_FILES:
        if not (ROOT / rel).is_file():
            fail(f"required file missing: {rel}")
    for rel in RUNTIME_DIRS:
        if not (ROOT / rel).is_dir():
            fail(f"required directory missing: {rel}")
    for rel in (
        Path("content/metadata-enrichment.js"),
        Path("content/web-crawler.js"),
        Path("content/actors/webCrawlerChild.mjs"),
        Path("content/actors/webCrawlerParent.mjs"),
    ):
        if not (ROOT / rel).is_file():
            fail(f"required web crawler file missing: {rel}")

    xhtml = (ROOT / "content/dialog.xhtml").read_text(encoding="utf-8")
    dialog_js = (ROOT / "content/dialog.js").read_text(encoding="utf-8")
    bootstrap_js = (ROOT / "bootstrap.js").read_text(encoding="utf-8")
    main_js = (ROOT / "content/main.js").read_text(encoding="utf-8")
    if "registerChrome" not in bootstrap_js:
        fail("bootstrap.js must register the content chrome package")
    if "chrome://zotero-import-preprocessor/content/dialog.xhtml" not in bootstrap_js:
        fail("bootstrap.js must provide the registered dialog URL")
    if "about:blank" in main_js:
        fail("main.js must not create an about:blank dialog")
    for required_script in (
        "chrome://zotero/content/include.js",
        "chrome://zotero-import-preprocessor/content/core.js",
        "chrome://zotero-import-preprocessor/content/metadata-enrichment.js",
        "chrome://zotero-import-preprocessor/content/web-crawler.js",
        "chrome://zotero-import-preprocessor/content/zotero-runtime.js",
        "chrome://zotero-import-preprocessor/content/dialog.js",
    ):
        if required_script not in xhtml:
            fail(f"dialog.xhtml missing required script: {required_script}")
    referenced = set(re.findall(r'data-l10n-id="([^"]+)"', xhtml))
    referenced.update(re.findall(r'l10n\("([^"]+)"', dialog_js))
    referenced.add("zipp-menu-open")
    ET.parse(ROOT / "content/dialog.xhtml")
    for locale in ("en-US", "zh-CN"):
        ftl_path = ROOT / "locale" / locale / "zotero-import-preprocessor.ftl"
        text = ftl_path.read_text(encoding="utf-8")
        available = set(re.findall(r'^([a-zA-Z0-9-]+)\s*=', text, re.MULTILINE))
        missing_ids = referenced - available
        if missing_ids:
            fail(f"missing Fluent IDs in {locale}: {sorted(missing_ids)}")
    return manifest


def iter_runtime_files() -> list[tuple[Path, Path]]:
    files: list[tuple[Path, Path]] = []
    for rel in RUNTIME_FILES:
        files.append((ROOT / rel, rel))
    for rel_dir in RUNTIME_DIRS:
        for path in (ROOT / rel_dir).rglob("*"):
            if (
                path.is_file()
                and "__pycache__" not in path.parts
                and ".before-" not in path.name
            ):
                files.append((path, path.relative_to(ROOT)))

    return sorted(files, key=lambda item: item[1].as_posix())


def normalized_source_bytes(source: Path, rel: Path) -> bytes:
    data = source.read_bytes()
    if rel.name in TEXT_FILE_NAMES or rel.suffix.lower() in TEXT_SUFFIXES:
        try:
            data.decode("utf-8")
        except UnicodeDecodeError:
            fail(f"text runtime file is not valid UTF-8: {rel.as_posix()}")
        return data.replace(b"\r\n", b"\n").replace(b"\r", b"\n")
    return data


def write_archive(
    output: Path,
    runtime_files: list[tuple[Path, Path]],
) -> None:
    with zipfile.ZipFile(output, "w") as archive:
        archive.comment = b""
        for source, rel in runtime_files:
            info = zipfile.ZipInfo(rel.as_posix(), FIXED_ZIP_DATE_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.create_system = 3
            info.external_attr = FIXED_ZIP_EXTERNAL_ATTR
            info.internal_attr = 0
            info.extra = b""
            info.comment = b""
            archive.writestr(
                info,
                normalized_source_bytes(source, rel),
                compress_type=zipfile.ZIP_DEFLATED,
                compresslevel=9,
            )


def build_reproducible_archive(
    output: Path,
    runtime_files: list[tuple[Path, Path]],
) -> str:
    with tempfile.TemporaryDirectory(
        prefix="zipp-reproducibility-",
        dir=DIST,
    ) as temporary_directory:
        temporary_root = Path(temporary_directory)
        first = temporary_root / "build-1.xpi"
        second = temporary_root / "build-2.xpi"
        write_archive(first, runtime_files)
        write_archive(second, runtime_files)
        first_digest = sha256(first)
        second_digest = sha256(second)
        if first_digest != second_digest:
            fail(
                "consecutive XPI builds are not reproducible: "
                f"{first_digest} != {second_digest}"
            )
        first.replace(output)
        return first_digest


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def write_utf8_lf(path: Path, text: str) -> None:
    data = text.encode("utf-8")
    if path.is_file() and path.read_bytes() == data:
        return
    path.write_bytes(data)


def main() -> int:
    manifest = validate_source()
    version = manifest["version"]
    filename = f"zotero-import-preprocessor-{version}-zotero9.xpi"
    output = DIST / filename
    DIST.mkdir(parents=True, exist_ok=True)
    runtime_files = iter_runtime_files()
    digest = build_reproducible_archive(output, runtime_files)
    for old_xpi in DIST.glob("zotero-import-preprocessor-*-zotero9.xpi"):
        if old_xpi != output:
            old_xpi.unlink()

    write_utf8_lf(
        ROOT / "RELEASE_XPI_SHA256.txt",
        f"{digest}  dist/{filename}\n",
    )
    updates = {
        "addons": {
            manifest["applications"]["zotero"]["id"]: {
                "updates": [
                    {
                        "version": version,
                        "update_link": f"{RELEASE_BASE}/v{version}/{filename}",
                        "update_hash": f"sha256:{digest}",
                        "applications": {
                            "zotero": {
                                "strict_min_version": manifest["applications"]["zotero"]["strict_min_version"],
                                "strict_max_version": manifest["applications"]["zotero"]["strict_max_version"],
                            }
                        },
                    }
                ]
            }
        }
    }
    write_utf8_lf(
        ROOT / "updates.json",
        json.dumps(updates, ensure_ascii=False, indent=2) + "\n",
    )
    print(output)
    print(f"SHA-256: {digest}")
    print("Reproducibility: two consecutive builds have identical SHA-256")
    print(ROOT / "updates.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
