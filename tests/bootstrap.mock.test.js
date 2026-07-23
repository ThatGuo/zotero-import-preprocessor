"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

let registered = null;
let destructed = false;
let initArgs = null;
let addToAllWindowsCalled = false;
let shutdownCalled = false;
let actorRegistration = null;
let actorUnregistered = false;

const pluginMock = {
  init(args) { initArgs = args; },
  addToAllWindows() { addToAllWindowsCalled = true; },
  addToWindow() {},
  removeFromWindow() {},
  shutdown() { shutdownCalled = true; }
};

const context = {
  console,
  Zotero: {
    initializationPromise: Promise.resolve(),
    debug() {},
    logError(error) { throw error; }
  },
  Cc: {
    "@mozilla.org/addons/addon-manager-startup;1": {
      getService() {
        return {
          registerChrome(manifestURI, entries) {
            registered = { manifestURI, entries };
            return { destruct() { destructed = true; } };
          }
        };
      }
    }
  },
  Ci: { amIAddonManagerStartup: function () {} },
  ChromeUtils: {
    registerWindowActor(name, options) { actorRegistration = { name, options }; },
    unregisterWindowActor(name) {
      assert.strictEqual(name, "ZIPPWebCrawler");
      actorUnregistered = true;
    }
  },
  Services: {
    io: { newURI(value) { return value; } },
    scriptloader: {
      loadSubScript(value) {
        assert.strictEqual(value, "jar:file:///plugin.xpi!/content/main.js");
        context.ZoteroImportPreprocessor = pluginMock;
      }
    }
  }
};
vm.createContext(context);
const code = fs.readFileSync(path.join(__dirname, "..", "bootstrap.js"), "utf8");
vm.runInContext(code, context, { filename: "bootstrap.js" });

(async () => {
  await context.startup({
    id: "zotero-import-preprocessor@chenghanwu.dev",
    version: "1.2.0",
    rootURI: "jar:file:///plugin.xpi!/"
  });
  assert(registered);
  assert.strictEqual(registered.manifestURI, "jar:file:///plugin.xpi!/manifest.json");
  assert.deepStrictEqual(JSON.parse(JSON.stringify(registered.entries)), [
    ["content", "zotero-import-preprocessor", "content/"]
  ]);
  assert.strictEqual(initArgs.dialogURL, "chrome://zotero-import-preprocessor/content/dialog.xhtml");
  assert.strictEqual(addToAllWindowsCalled, true);
  assert.strictEqual(actorRegistration.name, "ZIPPWebCrawler");
  assert.strictEqual(actorRegistration.options.child.esModuleURI, "chrome://zotero-import-preprocessor/content/actors/webCrawlerChild.mjs");
  context.shutdown();
  assert.strictEqual(shutdownCalled, true);
  assert.strictEqual(destructed, true);
  assert.strictEqual(actorUnregistered, true);
  console.log(JSON.stringify({ chromeRegistered: true, actorRegistered: true, directDialogURL: true, chromeCleaned: true }, null, 2));
})().catch(error => {
  console.error(error);
  process.exit(1);
});
