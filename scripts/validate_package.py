#!/usr/bin/env python3
from __future__ import annotations

import hashlib
import json
import re
import sys
import zipfile
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree as ET


EXPECTED_ADDON_ID = "zotero-import-preprocessor@chenghanwu.dev"
EXPECTED_MIN_VERSION = "9.0"
EXPECTED_MAX_VERSION = "9.0.*"
EXPECTED_UPDATE_URL = (
    "https://raw.githubusercontent.com/"
    "ThatGuo/zotero-import-preprocessor/main/updates.json"
)

XPI_NAME_PATTERN = re.compile(
    r"^zotero-import-preprocessor-"
    r"(?P<version>\d+\.\d+\.\d+)"
    r"-zotero9\.xpi$"
)

RUNTIME_FILES = (
    Path("manifest.json"),
    Path("bootstrap.js"),
    Path("prefs.js"),
    Path("LICENSE"),
)
RUNTIME_DIRS = (Path("content"), Path("locale"))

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

REQUIRED_FILES = {
    "manifest.json",
    "bootstrap.js",
    "prefs.js",
    "LICENSE",
    "content/main.js",
    "content/core.js",
    "content/metadata-enrichment.js",
    "content/web-crawler.js",
    "content/actors/webCrawlerChild.mjs",
    "content/actors/webCrawlerParent.mjs",
    "content/zotero-runtime.js",
    "content/dialog.js",
    "content/dialog.xhtml",
    "locale/en-US/zotero-import-preprocessor.ftl",
    "locale/zh-CN/zotero-import-preprocessor.ftl",
}

REQUIRED_DIALOG_SCRIPTS = (
    "chrome://zotero/content/include.js",
    "chrome://zotero-import-preprocessor/content/core.js",
    "chrome://zotero-import-preprocessor/content/metadata-enrichment.js",
    "chrome://zotero-import-preprocessor/content/web-crawler.js",
    "chrome://zotero-import-preprocessor/content/zotero-runtime.js",
    "chrome://zotero-import-preprocessor/content/dialog.js",
)


class ValidationError(RuntimeError):
    pass


def fail(message: str) -> None:
    raise ValidationError(message)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()

    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(chunk)

    return digest.hexdigest()


def expected_runtime_files(
    project_root: Path,
) -> dict[str, Path]:
    files: dict[str, Path] = {}

    for rel in RUNTIME_FILES:
        source = project_root / rel
        if not source.is_file():
            fail(f"源文件缺失：{rel.as_posix()}")
        files[rel.as_posix()] = source

    for rel_dir in RUNTIME_DIRS:
        source_dir = project_root / rel_dir
        if not source_dir.is_dir():
            fail(f"源目录缺失：{rel_dir.as_posix()}")
        for source in source_dir.rglob("*"):
            if (
                source.is_file()
                and "__pycache__" not in source.parts
                and ".before-" not in source.name
            ):
                rel = source.relative_to(project_root).as_posix()
                if rel in files:
                    fail(f"运行时源文件路径重复：{rel}")
                files[rel] = source

    return dict(sorted(files.items()))


def normalized_source_bytes(source: Path, name: str) -> bytes:
    data = source.read_bytes()
    rel = Path(name)
    if rel.name in TEXT_FILE_NAMES or rel.suffix.lower() in TEXT_SUFFIXES:
        try:
            data.decode("utf-8")
        except UnicodeDecodeError:
            fail(f"文本源文件不是有效的 UTF-8：{name}")
        return data.replace(b"\r\n", b"\n").replace(b"\r", b"\n")
    return data


def read_zip_text(
    archive: zipfile.ZipFile,
    name: str,
) -> str:
    try:
        data = archive.read(name)
    except KeyError as error:
        fail(f"XPI 中缺少文件：{name}")
        raise error

    try:
        return data.decode("utf-8")
    except UnicodeDecodeError as error:
        fail(f"文件不是有效的 UTF-8：{name}")
        raise error


def extract_expected_version(xpi_path: Path) -> str:
    match = XPI_NAME_PATTERN.fullmatch(xpi_path.name)

    if not match:
        fail(
            "XPI 文件名不符合预期格式：\n"
            "zotero-import-preprocessor-X.Y.Z-zotero9.xpi"
        )

    return match.group("version")


def parse_ftl_messages(text: str) -> set[str]:
    return set(
        re.findall(
            r"^([a-zA-Z0-9-]+)\s*=",
            text,
            flags=re.MULTILINE,
        )
    )


def validate_fluent_menu_label(
    locale_name: str,
    text: str,
) -> None:
    pattern = re.compile(
        r"^zipp-menu-open\s*=\s*$"
        r"(?:\r?\n[ \t]+[^\r\n]*)*"
        r"\r?\n[ \t]+\.label\s*=\s*(.+)$",
        flags=re.MULTILINE,
    )

    match = pattern.search(text)

    if not match:
        fail(
            f"{locale_name} 的 zipp-menu-open "
            "必须包含 .label 属性"
        )

    label = match.group(1).strip()

    if not label:
        fail(
            f"{locale_name} 的 zipp-menu-open.label 不能为空"
        )


def validate_manifest(
    manifest: dict,
    expected_version: str,
) -> None:
    if manifest.get("manifest_version") != 2:
        fail("manifest_version 必须为 2")

    actual_version = manifest.get("version")

    if actual_version != expected_version:
        fail(
            "manifest.json 版本与 XPI 文件名不一致："
            f"{actual_version!r} != {expected_version!r}"
        )

    zotero = manifest.get("applications", {}).get("zotero", {})

    if zotero.get("id") != EXPECTED_ADDON_ID:
        fail(
            "applications.zotero.id 不正确："
            f"{zotero.get('id')!r}"
        )

    if zotero.get("strict_min_version") != EXPECTED_MIN_VERSION:
        fail(
            "strict_min_version 不正确："
            f"{zotero.get('strict_min_version')!r}"
        )

    if zotero.get("strict_max_version") != EXPECTED_MAX_VERSION:
        fail(
            "strict_max_version 不正确："
            f"{zotero.get('strict_max_version')!r}"
        )

    if zotero.get("update_url") != EXPECTED_UPDATE_URL:
        fail(
            "applications.zotero.update_url 不正确："
            f"{zotero.get('update_url')!r}"
        )


def validate_archive_structure(
    archive: zipfile.ZipFile,
    expected_files: dict[str, Path],
) -> None:
    infos = archive.infolist()
    names = [info.filename for info in infos]
    duplicate_names = sorted(
        name for name, count in Counter(names).items() if count > 1
    )

    if duplicate_names:
        fail(
            "XPI 包含重复路径：\n- "
            + "\n- ".join(duplicate_names)
        )

    expected_names = sorted(expected_files)
    actual_names = set(names)
    expected_name_set = set(expected_names)

    missing = sorted(expected_name_set - actual_names)
    unexpected = sorted(actual_names - expected_name_set)

    if missing or unexpected:
        details = []
        if missing:
            details.append("缺少：\n- " + "\n- ".join(missing))
        if unexpected:
            details.append("多余：\n- " + "\n- ".join(unexpected))
        fail("XPI 文件集合与运行时源文件不一致：\n" + "\n".join(details))

    if names != expected_names:
        fail("XPI 条目未按规范路径全局排序")

    missing_required = sorted(REQUIRED_FILES - actual_names)

    if missing_required:
        fail(
            "XPI 中缺少必要文件：\n- "
            + "\n- ".join(missing_required)
        )

    if archive.comment != b"":
        fail("XPI ZIP 全局注释必须为空")

    for info in infos:
        name = info.filename
        if info.is_dir():
            fail(f"XPI 不应包含目录条目：{name}")
        if info.date_time != FIXED_ZIP_DATE_TIME:
            fail(f"ZIP 时间戳不固定：{name}: {info.date_time!r}")
        if info.create_system != 3:
            fail(f"ZIP create_system 必须为 Unix (3)：{name}")
        if info.external_attr != FIXED_ZIP_EXTERNAL_ATTR:
            fail(
                f"ZIP Unix 权限必须为普通文件 0644：{name}: "
                f"0x{info.external_attr:08x}"
            )
        if info.internal_attr != 0:
            fail(f"ZIP internal_attr 必须为 0：{name}")
        if info.extra != b"":
            fail(f"ZIP extra 字段必须为空：{name}")
        if info.comment != b"":
            fail(f"ZIP 条目注释必须为空：{name}")
        if info.compress_type != zipfile.ZIP_DEFLATED:
            fail(f"ZIP 条目必须使用 DEFLATE：{name}")

        packaged = archive.read(info)
        expected = normalized_source_bytes(expected_files[name], name)
        if packaged != expected:
            fail(f"XPI 内容与规范化源文件不一致：{name}")


def validate_javascript_and_dialog(
    bootstrap_js: str,
    main_js: str,
    dialog_js: str,
    dialog_xhtml: str,
) -> None:
    if "registerChrome" not in bootstrap_js:
        fail("bootstrap.js 未注册 chrome 资源")

    expected_dialog_url = (
        "chrome://zotero-import-preprocessor/"
        "content/dialog.xhtml"
    )

    if expected_dialog_url not in bootstrap_js:
        fail(
            "bootstrap.js 未配置正确的 dialog.xhtml 地址"
        )

    if "about:blank" in main_js:
        fail(
            "content/main.js 不应创建 about:blank 窗口"
        )

    if 'data-l10n-id", "zipp-menu-open"' not in main_js:
        if 'data-l10n-id",\n      "zipp-menu-open"' not in main_js:
            fail(
                "content/main.js 未给菜单项设置 "
                "zipp-menu-open 本地化 ID"
            )

    for script_url in REQUIRED_DIALOG_SCRIPTS:
        if script_url not in dialog_xhtml:
            fail(
                "dialog.xhtml 缺少脚本："
                f"{script_url}"
            )

    try:
        ET.fromstring(dialog_xhtml)
    except ET.ParseError as error:
        fail(f"dialog.xhtml XML 解析失败：{error}")

    if "unhandledrejection" not in dialog_js.lower():
        print(
            "警告：dialog.js 中未检测到 "
            "unhandledrejection 处理。"
        )


def validate_localization(
    dialog_xhtml: str,
    dialog_js: str,
    en_text: str,
    zh_text: str,
) -> None:
    referenced_ids = set(
        re.findall(
            r'data-l10n-id="([^"]+)"',
            dialog_xhtml,
        )
    )

    referenced_ids.update(
        re.findall(
            r'l10n\(\s*["\']([^"\']+)["\']',
            dialog_js,
        )
    )

    referenced_ids.add("zipp-menu-open")

    for locale_name, text in (
        ("en-US", en_text),
        ("zh-CN", zh_text),
    ):
        available_ids = parse_ftl_messages(text)
        missing_ids = sorted(referenced_ids - available_ids)

        if missing_ids:
            fail(
                f"{locale_name} 缺少 Fluent ID：\n- "
                + "\n- ".join(missing_ids)
            )

        validate_fluent_menu_label(locale_name, text)


def validate_updates_json(
    project_root: Path,
    expected_version: str,
    digest: str,
) -> None:
    updates_path = project_root / "updates.json"

    if not updates_path.exists():
        print("警告：根目录不存在 updates.json，跳过更新清单检查。")
        return

    try:
        updates = json.loads(
            updates_path.read_text(encoding="utf-8")
        )
    except (OSError, json.JSONDecodeError) as error:
        fail(f"updates.json 无法读取：{error}")

    try:
        update = (
            updates["addons"]
            [EXPECTED_ADDON_ID]
            ["updates"][0]
        )
    except (
        KeyError,
        IndexError,
        TypeError,
    ) as error:
        fail(f"updates.json 结构不正确：{error}")

    if update.get("version") != expected_version:
        fail(
            "updates.json 版本不正确："
            f"{update.get('version')!r} "
            f"!= {expected_version!r}"
        )

    expected_filename = (
        f"zotero-import-preprocessor-"
        f"{expected_version}-zotero9.xpi"
    )

    expected_link = (
        "https://github.com/"
        "ThatGuo/zotero-import-preprocessor/"
        f"releases/download/v{expected_version}/"
        f"{expected_filename}"
    )

    if update.get("update_link") != expected_link:
        fail(
            "updates.json 的 update_link 不正确：\n"
            f"{update.get('update_link')!r}"
        )

    expected_hash = f"sha256:{digest}"

    if update.get("update_hash") != expected_hash:
        fail(
            "updates.json 的 update_hash 与 XPI 不一致：\n"
            f"{update.get('update_hash')!r}\n"
            f"预期：{expected_hash!r}"
        )

    applications = update.get("applications", {}).get(
        "zotero",
        {},
    )

    if (
        applications.get("strict_min_version")
        != EXPECTED_MIN_VERSION
    ):
        fail(
            "updates.json 中的 strict_min_version 不正确"
        )

    if (
        applications.get("strict_max_version")
        != EXPECTED_MAX_VERSION
    ):
        fail(
            "updates.json 中的 strict_max_version 不正确"
        )


def main() -> int:
    if len(sys.argv) != 2:
        print(
            "用法：\n"
            "python scripts/validate_package.py "
            "dist/zotero-import-preprocessor-X.Y.Z-zotero9.xpi",
            file=sys.stderr,
        )
        return 2

    xpi_path = Path(sys.argv[1]).resolve()

    try:
        if not xpi_path.is_file():
            fail(f"找不到 XPI 文件：{xpi_path}")

        expected_version = extract_expected_version(xpi_path)
        project_root = Path(__file__).resolve().parents[1]
        expected_files = expected_runtime_files(project_root)

        with zipfile.ZipFile(xpi_path, "r") as archive:
            corrupted_file = archive.testzip()

            if corrupted_file:
                fail(
                    "XPI ZIP 数据损坏："
                    f"{corrupted_file}"
                )

            validate_archive_structure(archive, expected_files)

            manifest_text = read_zip_text(
                archive,
                "manifest.json",
            )

            try:
                manifest = json.loads(manifest_text)
            except json.JSONDecodeError as error:
                fail(f"manifest.json JSON 解析失败：{error}")

            validate_manifest(
                manifest,
                expected_version,
            )

            bootstrap_js = read_zip_text(
                archive,
                "bootstrap.js",
            )

            main_js = read_zip_text(
                archive,
                "content/main.js",
            )

            dialog_js = read_zip_text(
                archive,
                "content/dialog.js",
            )

            dialog_xhtml = read_zip_text(
                archive,
                "content/dialog.xhtml",
            )

            en_text = read_zip_text(
                archive,
                "locale/en-US/"
                "zotero-import-preprocessor.ftl",
            )

            zh_text = read_zip_text(
                archive,
                "locale/zh-CN/"
                "zotero-import-preprocessor.ftl",
            )

            validate_javascript_and_dialog(
                bootstrap_js,
                main_js,
                dialog_js,
                dialog_xhtml,
            )

            validate_localization(
                dialog_xhtml,
                dialog_js,
                en_text,
                zh_text,
            )

        digest = sha256_file(xpi_path)

        validate_updates_json(
            project_root,
            expected_version,
            digest,
        )

        print("XPI 验证通过。")
        print(f"文件：{xpi_path}")
        print(f"版本：{expected_version}")
        print(f"SHA-256：{digest}")
        return 0

    except ValidationError as error:
        print(f"验证失败：{error}", file=sys.stderr)
        return 1

    except zipfile.BadZipFile as error:
        print(
            f"验证失败：不是有效的 XPI/ZIP 文件：{error}",
            file=sys.stderr,
        )
        return 1

    except Exception as error:
        print(
            f"验证过程中发生未预期错误："
            f"{type(error).__name__}: {error}",
            file=sys.stderr,
        )
        return 1


if __name__ == "__main__":
    sys.exit(main())
