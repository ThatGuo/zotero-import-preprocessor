# GitHub 发布步骤

以下步骤针对 `v1.2.0`。发布前不得使用日常 Zotero 配置文件或真实文献库进行批量导入。

1. 冻结候选源码与版本号，检查 `git status --short`，确认所有待发布源码、测试和 fixture 都受版本控制，同时排除 `.before-*` 快照、临时文件和本机启动器。
2. 在项目外的 `E:\zotero-dev` 备份目录创建带时间戳的可恢复备份，并记录文件数、大小和 SHA-256；不要用备份覆盖当前工作区。
3. 运行项目根目录 `RUN_TESTS.bat`，记录完整命令、每项结果和退出码 0。
4. 从同一冻结源码在两个全新的输出目录分别构建 XPI；比较两个 `zotero-import-preprocessor-1.2.0-zotero9.xpi` 的 SHA-256，只有字节完全一致才继续。
5. 对选定的最终 XPI 运行：

   ```text
   python scripts/validate_package.py dist/zotero-import-preprocessor-1.2.0-zotero9.xpi
   ```

   核对包内版本、插件 ID、更新 URL、必需模块及快照/测试文件排除规则，并更新 `RELEASE_XPI_SHA256.txt` 和 `updates.json` 中的哈希。
6. 将这个最终 XPI 安装到 Zotero 9 的独立测试配置文件和测试库。按 `docs/RUNTIME_TESTING.md` 完成本地格式、四站分析模式、暂停/终止、认证窗口和数据库零写入验收；未明确授权时不要测试最终导入。
7. 再次检查 Git 差异、版本号、CHANGELOG、README、更新清单和最终 XPI 哈希。确认可以从待提交源码重建同一发布包后，才提交并推送源码。
8. 创建并推送标签 `v1.2.0`，再创建 GitHub Release，上传唯一的最终文件 `dist/zotero-import-preprocessor-1.2.0-zotero9.xpi` 及校验信息。
9. 确认 Release 资产 URL 与 `updates.json` 完全一致，并从未登录环境验证仓库、Release、XPI 和 `updates.json` 均返回 HTTP 200。
10. 重新下载 Release XPI，计算 SHA-256，并确认它与本地最终 XPI、`RELEASE_XPI_SHA256.txt` 和 `updates.json` 四者完全一致。
