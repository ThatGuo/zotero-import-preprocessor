# Zotero 9 桌面端验收步骤

请在单独的 Zotero 测试配置文件和测试库中执行。

## 安装与本地文件回归

1. 安装最终候选 XPI，确认插件版本为 1.2.0，且没有兼容性警告；不得用工作区中较早安装的同版本插件代替最终 XPI。
2. 重启 Zotero，确认“工具 → 多格式导入预处理器…”存在并可打开。
3. 分别测试 CSV、TSV、XLSX、XLSM、BIB、RIS 和 CSL JSON。
4. 只点击“分析来源”，确认 Zotero 库中没有新增条目。

当前发布门禁到此为止，不执行真实导入、集合写入或审计包导出。

## 自动化网页回归

普通开发验证先运行项目根目录的 `RUN_TESTS.bat`。默认测试使用固定 HTML fixture，不访问真实网站，也不向 Zotero 数据库写入记录。当前 fixture 覆盖：

1. Semantic Scholar 10 条结果卡片、明确下一页和页面切换后的空结果宽限。
2. Connected Papers 41 条原始记录、3 组 DOI 合并、最终 38 条。
3. Nature citation meta、JSON-LD、Translator 合并和单条详情页停止。
4. PubMed Translator-only 结果和无通用列表时停止。
5. 正确的 `rel=next`、错误的普通 “Load more”、无限滚动和已到页面底部。
6. 登录、密码和 CAPTCHA 页面结构识别。
7. Google Scholar unusual traffic、JSTOR Access Check 与 Web of Science 登录页的认证分类和零伪记录。
8. ACM 详情页无法取得结构化元数据时安全停止，不把可见页面标题直接当作论文。
9. CNKI `Potential Security Risk Ahead` 错误页安全停止，不产生候选记录。

## 隔离启动与数据库守卫

不要直接双击 Zotero 可执行文件进行发布验收。项目根目录的
`START_ZOTERO_DEV.bat` 会调用 `scripts\start_isolated_zotero.ps1`：

1. 拒绝在任何现有 Zotero 进程仍运行时启动。
2. 要求测试 profile、data 和审计目录都位于选定的开发根目录；默认开发根目录为仓库的父目录。
3. 验证测试 profile 的 `extensions.zotero.dataDir` 确实指向隔离测试库，并已关闭自动同步。
4. 为子进程使用隔离的 `APPDATA` 与 `LOCALAPPDATA`，通过 `-no-remote -profile` 启动独立 profile。
5. 启动前后记录正常 `zotero.sqlite` 及其 WAL/SHM 文件的 SHA-256、大小、存在性和 UTC 修改时间。
6. 启动前后只读检查隔离库的 `items`、`collections` 和 `deletedItems` 均为 0。
7. 任一正常库指纹变化、隔离库写入或残留 Zotero 进程都会使脚本返回非零退出码。
8. 拒绝把受保护的正常数据库指到选定的开发根目录内、指到隔离库，或指到文件名不是 `zotero.sqlite` 的文件。
9. 将 Zotero 子进程的 `TEMP`/`TMP` 与 `APPDATA`/`LOCALAPPDATA` 一并隔离到测试 sandbox。

脚本会依次从 `-ZoteroExe`、环境变量 `ZIPP_ZOTERO_EXE` 和 Windows 标准安装目录寻找 Zotero。非标准安装位置可先设置：

```bat
set "ZIPP_ZOTERO_EXE=X:\path\to\Zotero\zotero.exe"
```

先执行不启动 Zotero 的只读预检：

```bat
START_ZOTERO_DEV.bat -AuditOnly
```

检查输出中的 `normalDatabase.main.path`，确认它确实是日常 Zotero 使用的数据库。
默认路径为 `%USERPROFILE%\Zotero\zotero.sqlite`；若日常数据目录不同，必须通过
`-NormalDb` 显式传入并再次核对。确认后执行：

```bat
START_ZOTERO_DEV.bat -ConfirmNormalDb
```

脚本会一直等待测试 Zotero 退出，再将前后 JSON 证据写入：

```text
<开发根目录>\zotero-import-preprocessor-test-sandboxes\runtime-audits\isolation-guard
```

这个守卫不能替代操作纪律：测试期间仍不得点击“导入 Zotero”，不得登录、
处理 CAPTCHA、SSO 或 MFA，也不得启动日常 Zotero 实例。

## 真实网站冒烟测试（可选、手工触发）

仅在网页抓取核心逻辑发生可能影响行为的变化时运行，并始终停留在分析阶段：

1. Semantic Scholar：确认两页各 10 条、合计 20 条。
2. Connected Papers：确认 41 条原始记录、3 组 DOI 合并、最终 38 条。
3. Nature 单篇详情页：确认 Translator 与标准元数据合并为 1 条，且快速停止。
4. PubMed：确认 Translator 结果保留；无通用列表时不发生无效滚动等待。

冒烟测试不得成为 `RUN_TESTS.bat` 的默认组成部分，不得自动点击最终导入，不得批量写入 Zotero 数据库。CAPTCHA、登录、SSO 和 MFA 只能由用户手动完成。

当前工作区版本已在 Zotero 9 分析模式完成上述四站冒烟测试，分别得到 Semantic Scholar 20 条、Connected Papers 41→38 条、Nature 1 条和 PubMed 4 条，且没有点击“导入 Zotero”。这只能证明被测工作区版本的回归结果；发布门禁仍要求安装最终生成的 1.2.0 XPI，在隔离配置和测试库中重复验收。

另行手工检查多个 URL 与本地文件混合、已知/未知总量进度、暂停继续、中途终止、验证窗口关闭、页面间隔和最大记录数设置。

## 另行授权的写入验收

真实导入、集合写入和审计包导出不属于当前零写入发布门禁。只有用户另行明确授权后，才可在另一套一次性 profile 和测试库中执行：

1. 测试导入到库根目录、现有集合和新建批次子集合。
2. 测试用户库、可编辑群组库和只读群组库。
3. 测试审计包导出。

该流程预期会写入测试库，不能使用“隔离库三项计数必须保持 0”的本守卫验收标准；仍不得使用日常 Zotero profile 或日常数据库。

## 稳定性

1. 在工具 → 开发者 → 错误控制台检查异常。
2. 禁用、启用和卸载插件，确认菜单、窗口 actor 和浏览器会话被清理。
3. 用大批次观察内存占用和进度更新。
4. 验证网站拒绝访问时插件不会尝试绕过限制。

当前自动化环境覆盖解析器、Crossref 评分与重试、固定网页 fixture、任务控制、模拟导入、分析阶段数据库不写入保护、清单、XPI 结构和静态 JavaScript 检查；真实网页、SSO 和真实 Zotero 数据库写入仍需上述实机验收。

## 最终 XPI 发布门禁

1. 运行 `RUN_TESTS.bat` 并保存退出码和报告。
2. 从冻结源码执行两次独立构建，确认两个 XPI 的 SHA-256 完全一致。
3. 运行 `python scripts/validate_package.py dist/zotero-import-preprocessor-1.2.0-zotero9.xpi`。
4. 把上述最终 XPI 安装到专用测试配置文件，不得使用日常 Zotero 配置文件。
5. 先用 `START_ZOTERO_DEV.bat -AuditOnly` 核对正常数据库路径，再通过 `START_ZOTERO_DEV.bat -ConfirmNormalDb` 启动，只执行分析模式的本地格式与四站冒烟测试。
6. 要求隔离库三项计数为 0，且正常库主文件、WAL、SHM 的前后指纹完全一致；保留守卫 JSON。
7. 完成验收后再提交、创建 `v1.2.0` 标签和 GitHub Release。
