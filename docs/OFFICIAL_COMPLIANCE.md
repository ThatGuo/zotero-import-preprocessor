# Zotero 9 插件结构核对

- Manifest V2 bootstrapped 插件，清单位于 XPI 根目录。
- 固定插件 ID：`zotero-import-preprocessor@chenghanwu.dev`。
- 兼容范围：Zotero `9.0`–`9.0.*`。
- 启动时注册 `chrome://zotero-import-preprocessor/` 内容资源并注册网页采集 Window Actor；停用时清理。
- 独立窗口显式加载 Zotero `include.js`、核心解析器、网页采集器、运行时和界面脚本。
- 网页翻译通过 Zotero 的页面浏览器与 RemoteTranslate 机制执行，`libraryID: false` 时只返回数据，不直接写入库。
- 用户最终确认后，才通过 `Zotero.Item`、`Zotero.Collection` 和事务 API 写入。
- 不直接读写 `zotero.sqlite`，不加载远程代码，不包含遥测。
- 网页采集只访问用户明确提供的 URL 和后续分页；验证码由用户自行完成，不提供绕过机制。

“符合官方结构”不等于 Zotero 官方审核、认证或担保。网页接口、内部 API 和网站 DOM 都可能变化，发布前必须进行 Zotero 9 实机验收。
