ZoteroImportPreprocessor = {
  id: null,
  version: null,
  rootURI: null,
  dialogURL: null,
  dialogWindow: null,
  windows: new Map(),

  init({ id, version, rootURI, dialogURL }) {
    this.id = id;
    this.version = version;
    this.rootURI = rootURI;
    this.dialogURL = dialogURL;
    Zotero.ZoteroImportPreprocessor = this;
  },

  log(message) {
    Zotero.debug(`Zotero Import Preprocessor: ${message}`);
  },

  reportError(error, context = "") {
    const normalized = error instanceof Error ? error : new Error(String(error));
    if (context) normalized.message = `${context}: ${normalized.message}`;
    Zotero.logError(normalized);
    return normalized;
  },

  addToAllWindows() {
    for (const window of Zotero.getMainWindows()) {
      if (window.ZoteroPane) this.addToWindow(window);
    }
  },

  addToWindow(window) {
    if (this.windows.has(window)) return;
    const doc = window.document;
    window.MozXULElement?.insertFTLIfNeeded("zotero-import-preprocessor.ftl");

    const item = doc.createXULElement("menuitem");
    item.id = "zotero-import-preprocessor-tools-menu";
    item.setAttribute("data-l10n-id", "zipp-menu-open");
    item.setAttribute("label", "多格式导入预处理器…");
    item.addEventListener("command", () => this.openDialog(window));

    const popup = doc.getElementById("menu_ToolsPopup");
    if (!popup) {
      this.reportError(new Error("Tools menu not found"));
      return;
    }
    popup.appendChild(item);
    this.windows.set(window, { item });
  },

  removeFromWindow(window) {
    const stored = this.windows.get(window);
    stored?.item?.remove();
    this.windows.delete(window);
  },

  openDialog(window) {
    try {
      if (this.dialogWindow && !this.dialogWindow.closed) {
        this.dialogWindow.focus();
        return this.dialogWindow;
      }

      const existing = Services.wm.getMostRecentWindow("zotero-import-preprocessor-dialog");
      if (existing && !existing.closed) {
        this.dialogWindow = existing;
        existing.focus();
        return existing;
      }

      if (!this.dialogURL?.startsWith("chrome://")) {
        throw new Error(`Invalid dialog URL: ${this.dialogURL || "(empty)"}`);
      }

      this.log(`Opening dialog: ${this.dialogURL}`);
      const args = {
        wrappedJSObject: {
          version: this.version
        }
      };
      const dialog = window.openDialog(
        this.dialogURL,
        "zotero-import-preprocessor-dialog",
        "chrome,dialog=no,centerscreen,resizable=yes,width=980,height=760",
        args
      );

      if (!dialog) throw new Error("Zotero returned no dialog window");
      this.dialogWindow = dialog;
      dialog.addEventListener("unload", () => {
        if (this.dialogWindow === dialog) this.dialogWindow = null;
      }, { once: true });
      return dialog;
    } catch (error) {
      const normalized = this.reportError(error, "Unable to open the import dialog");
      try {
        Services.prompt.alert(
          window,
          "Zotero Import Preprocessor",
          `无法打开插件窗口。\n\n${normalized.message}\n\n请在“工具 → 开发者 → 错误控制台”中查看详细信息。`
        );
      } catch (_) {}
      return null;
    }
  },

  shutdown() {
    for (const window of [...this.windows.keys()]) this.removeFromWindow(window);
    try {
      if (this.dialogWindow && !this.dialogWindow.closed) this.dialogWindow.close();
    } catch (error) {
      this.reportError(error, "Closing the dialog failed");
    }
    this.dialogWindow = null;
    if (Zotero.ZoteroImportPreprocessor === this) {
      delete Zotero.ZoteroImportPreprocessor;
    }
  }
};
