"use strict";
const assert = require("assert");

let opened = null;
let dialogClosed = false;
let commandHandler = null;
const popupChildren = [];

const menuItem = {
  attributes: {},
  removed: false,
  setAttribute(name, value) { this.attributes[name] = value; },
  addEventListener(type, handler) { if (type === "command") commandHandler = handler; },
  remove() { this.removed = true; }
};
const popup = { appendChild(node) { popupChildren.push(node); } };
const document = {
  createXULElement(name) { assert.strictEqual(name, "menuitem"); return menuItem; },
  getElementById(id) { return id === "menu_ToolsPopup" ? popup : null; }
};
const dialogMock = {
  closed: false,
  addEventListener(type, handler) { if (type === "unload") this.unloadHandler = handler; },
  focus() {},
  close() { this.closed = true; dialogClosed = true; this.unloadHandler?.(); }
};
const windowMock = {
  document,
  ZoteroPane: {},
  MozXULElement: { insertFTLIfNeeded(name) { assert.strictEqual(name, "zotero-import-preprocessor.ftl"); } },
  openDialog(...args) { opened = args; return dialogMock; }
};

global.Services = {
  wm: { getMostRecentWindow() { return null; } },
  prompt: { alert() { throw new Error("Unexpected alert"); } }
};
global.Zotero = {
  getMainWindows() { return [windowMock]; },
  debug() {},
  logError(error) { throw error; }
};

require("../content/main.js");
const plugin = global.ZoteroImportPreprocessor;
plugin.init({
  id: "test@example.com",
  version: "1.2.0",
  rootURI: "jar:file:///plugin.xpi!/",
  dialogURL: "chrome://zotero-import-preprocessor/content/dialog.xhtml"
});
assert.strictEqual(global.Zotero.ZoteroImportPreprocessor, plugin);
plugin.addToAllWindows();
assert.strictEqual(popupChildren.length, 1);
assert.strictEqual(menuItem.id, "zotero-import-preprocessor-tools-menu");
assert.strictEqual(menuItem.attributes["data-l10n-id"], "zipp-menu-open");
assert(commandHandler);
commandHandler();
assert(opened);
assert.strictEqual(opened[0], "chrome://zotero-import-preprocessor/content/dialog.xhtml");
assert.strictEqual(opened[1], "zotero-import-preprocessor-dialog");
assert.strictEqual(opened[3].wrappedJSObject.version, "1.2.0");
assert(!opened[0].includes("about:blank"));
plugin.removeFromWindow(windowMock);
assert.strictEqual(menuItem.removed, true);

// Re-add and verify shutdown removes the menu, closes the dialog, and clears the Zotero global.
menuItem.removed = false;
plugin.addToWindow(windowMock);
plugin.shutdown();
assert.strictEqual(menuItem.removed, true);
assert.strictEqual(dialogClosed, true);
assert.strictEqual(global.Zotero.ZoteroImportPreprocessor, undefined);
console.log(JSON.stringify({ menuAdded: true, chromeDialogOpened: true, shutdownClean: true }, null, 2));
