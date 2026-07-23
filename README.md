# Zotero Import Preprocessor 1.2.1

**Zotero 多格式导入预处理器**

A Zotero 9 plugin for analyzing, cleaning, deduplicating, reviewing, and importing bibliographic records from local files and academic web links.

用于分析、清洗、去重、审查并导入本地文献文件和学术网页链接的 Zotero 9 插件。

[中文说明](#中文说明) · [English](#english)

---

## 中文说明

### 主要功能

Zotero Import Preprocessor 可以在正式导入 Zotero 之前，对文献数据进行统一分析和预处理。

支持：

- 导入 CSV、TSV、XLSX、XLSM、BibTeX、BibLaTeX、RIS 和 CSL JSON 文件。
- 粘贴学术文章详情页或搜索结果页链接进行分析。
- 优先使用 Zotero Web Translator 提取网页文献。
- Translator 不可用时，尝试读取 citation meta、JSON-LD 和通用网页元数据。
- 尝试处理分页、“加载更多”和无限滚动页面。
- 对缺少 DOI 的记录进行可选 Crossref 元数据补全。
- 规范化 DOI、PMID、arXiv ID、ISBN、ISSN、题名和作者信息。
- 合并确定重复记录，并标记可能重复的记录供用户检查。
- 显示处理进度和预计剩余时间。
- 支持暂停、继续和停止任务，并保留已获得的部分结果。
- 生成批次分类、审查标签和审计报告。
- 遇到验证码或机构登录时打开交互窗口，由用户手动完成验证。

### 安装方法

1. 从 [GitHub Releases](https://github.com/ThatGuo/zotero-import-preprocessor/releases/latest) 下载：

   `zotero-import-preprocessor-1.2.1-zotero9.xpi`

2. 打开 Zotero。
3. 进入“工具 → 插件”。
4. 将 XPI 文件拖入插件窗口。
5. 确认安装并重启 Zotero。

兼容 Zotero `9.0`–`9.0.*`。

### 使用方法

1. 在 Zotero 中打开：

   **工具 → 多格式导入预处理器…**

2. 添加数据来源：

   - 选择 CSV、XLSX、BIB、RIS 或 CSL JSON 等本地文件；或者
   - 粘贴完整的学术网页链接。

3. 根据需要启用 Crossref 补全。

4. 点击“分析来源”。

   插件将解析数据、规范化字段、补全元数据并执行去重。此阶段不会自动将记录写入 Zotero 文献库。

5. 查看分析结果：

   - 检查题名、作者、年份和 DOI；
   - 查看合并后的重复记录；
   - 检查可能重复或元数据不完整的记录；
   - 必要时取消不希望导入的记录。

6. 确认结果后再执行导入。

7. 根据需要导出处理报告和审计文件。

### 网页验证与登录

部分网站可能要求验证码、机构登录、SSO 或其他人工验证。

插件可以打开交互窗口并复用同一会话，但不会绕过验证码、登录限制、付费墙或网站安全策略。完成验证后，可以返回插件继续分析。

### 本地使用手册

项目中提供了可离线阅读的中文使用手册：

[README_CN.md](README_CN.md)

下载或克隆项目源码后，即使没有网络也可以打开该文件查看更详细的使用流程、重复处理规则、审计报告和已知限制。

### 数据与隐私

- 本地文件解析和 Zotero 数据写入均在本机完成。
- 网页分析会访问用户提供的网址及其分页页面。
- 启用 Crossref 补全后，缺少 DOI 的记录可能会将题名、第一作者和年份发送至 `api.crossref.org`。
- 插件不收集遥测数据，也不保存网站密码。
- 只有用户最终确认导入后，记录才会写入 Zotero 文献库。

### 已知限制

- 当前版本不支持本地 HTML/MHTML 文件输入。
- 当前版本不自动下载 PDF。
- 网页兼容性取决于网站结构、Zotero Translator、访问权限和反自动化策略。
- Google Scholar、JSTOR、Web of Science 等网站可能要求人工验证或机构登录。
- 插件不保证能够解析所有学术网站或任意网页链接。

---

## English

### Main features

Zotero Import Preprocessor analyzes and prepares bibliographic records before they are imported into Zotero.

It supports:

- CSV, TSV, XLSX, XLSM, BibTeX, BibLaTeX, RIS, and CSL JSON files.
- Academic article pages and search-result URLs.
- Zotero Web Translator extraction as the preferred web-analysis method.
- Citation metadata, JSON-LD, and generic web metadata as fallbacks.
- Pagination, “load more,” and infinite-scroll attempts.
- Optional Crossref enrichment for records without an existing DOI.
- DOI, PMID, arXiv ID, ISBN, ISSN, title, and author normalization.
- Exact duplicate merging and probable-duplicate review flags.
- Progress reporting, conditional ETA, pause, resume, and partial-result stopping.
- Batch collections, review tags, processing reports, and audit exports.
- Interactive windows for CAPTCHA or institutional sign-in.

### Installation

1. Download the following file from [GitHub Releases](https://github.com/ThatGuo/zotero-import-preprocessor/releases/latest):

   `zotero-import-preprocessor-1.2.1-zotero9.xpi`

2. Open Zotero.
3. Go to **Tools → Plugins**.
4. Drag the XPI file into the plugins window.
5. Confirm the installation and restart Zotero.

Compatible with Zotero `9.0`–`9.0.*`.

### How to use

1. In Zotero, open:

   **Tools → Multi-format Import Preprocessor…**

2. Add one or more sources:

   - Select a supported local bibliographic file; or
   - Paste complete academic web URLs.

3. Enable optional Crossref enrichment if required.

4. Select **Analyze Sources**.

   The plugin parses, normalizes, enriches, and deduplicates the records. Analysis mode does not automatically write the results to the Zotero library.

5. Review the results:

   - Check titles, authors, years, and identifiers.
   - Review merged duplicate records.
   - Inspect probable duplicates and incomplete metadata.
   - Deselect records that should not be imported.

6. Confirm the reviewed records and start the import.

7. Export a processing or audit report if required.

### Authentication and verification

Some websites require CAPTCHA, institutional authentication, SSO, or other manual verification.

The plugin can open an interactive window and continue using the same browser session after verification. It does not bypass CAPTCHA, authentication requirements, paywalls, or website security policies.

### Local user manual

A detailed Chinese manual is included in the repository and can be read offline:

[README_CN.md](README_CN.md)

It contains additional instructions about the workflow, duplicate handling, audit reports, privacy, and known limitations.

### Data and privacy

- Local file parsing and Zotero database writes are performed locally.
- URL analysis connects to the supplied website and any pagination pages it opens.
- When Crossref enrichment is enabled, the title, first author, and year of records without a DOI may be sent to `api.crossref.org`.
- The plugin does not collect telemetry or store website passwords.
- Records are written to Zotero only after the user confirms the import.

### Known limitations

- Local HTML and MHTML input is not supported in this release.
- Automatic PDF downloading is not included.
- URL compatibility depends on website markup, Zotero Translator coverage, access permissions, and anti-automation policies.
- Google Scholar, JSTOR, Web of Science, and similar services may require manual verification or institutional access.
- The plugin does not guarantee support for every academic website or arbitrary URL.
