var ZoteroImportPreprocessor;
var ZoteroImportPreprocessorChromeHandle;
var ZoteroImportPreprocessorActorRegistered = false;

function log(message) {
  Zotero.debug(`Zotero Import Preprocessor: ${message}`);
}

function reportError(error, context = "") {
  const normalized = error instanceof Error ? error : new Error(String(error));
  if (context) normalized.message = `${context}: ${normalized.message}`;
  Zotero.logError(normalized);
}

function install({ version } = {}) {
  log(`Installed ${version || ""}`.trim());
}

async function startup({ id, version, rootURI }) {
  log(`Starting ${version}`);
  await Zotero.initializationPromise;

  try {
    const addonManagerStartup = Cc["@mozilla.org/addons/addon-manager-startup;1"]
      .getService(Ci.amIAddonManagerStartup);
    const manifestURI = Services.io.newURI(rootURI + "manifest.json");
    ZoteroImportPreprocessorChromeHandle = addonManagerStartup.registerChrome(manifestURI, [
      ["content", "zotero-import-preprocessor", "content/"]
    ]);

    if (typeof ChromeUtils !== "undefined" && ChromeUtils.registerWindowActor) {
      try {
        ChromeUtils.registerWindowActor("ZIPPWebCrawler", {
        parent: {
          esModuleURI: "chrome://zotero-import-preprocessor/content/actors/webCrawlerParent.mjs"
        },
        child: {
          esModuleURI: "chrome://zotero-import-preprocessor/content/actors/webCrawlerChild.mjs"
        }
        });
        ZoteroImportPreprocessorActorRegistered = true;
      } catch (error) {
        // A stale registration can remain during development reloads. Log it, but
        // allow the rest of the plugin to start so local-file import still works.
        reportError(error, "Web crawler actor registration failed");
      }
    }

    Services.scriptloader.loadSubScript(rootURI + "content/main.js");
    ZoteroImportPreprocessor.init({
      id,
      version,
      rootURI,
      dialogURL: "chrome://zotero-import-preprocessor/content/dialog.xhtml"
    });
    ZoteroImportPreprocessor.addToAllWindows();
    log(`Started ${version}`);
  } catch (error) {
    reportError(error, "Startup failed");
    try {
      ZoteroImportPreprocessorChromeHandle?.destruct();
    } catch (cleanupError) {
      reportError(cleanupError, "Chrome cleanup after startup failure failed");
    }
    ZoteroImportPreprocessorChromeHandle = null;
    throw error;
  }
}

function onMainWindowLoad({ window }) {
  try {
    ZoteroImportPreprocessor?.addToWindow(window);
  } catch (error) {
    reportError(error, "Adding the Tools menu item failed");
  }
}

function onMainWindowUnload({ window }) {
  try {
    ZoteroImportPreprocessor?.removeFromWindow(window);
  } catch (error) {
    reportError(error, "Removing the Tools menu item failed");
  }
}

function shutdown() {
  log("Shutting down");
  try {
    ZoteroImportPreprocessor?.shutdown();
  } catch (error) {
    reportError(error, "Plugin shutdown failed");
  }
  ZoteroImportPreprocessor = undefined;

  if (ZoteroImportPreprocessorActorRegistered) {
    try {
      if (typeof ChromeUtils !== "undefined" && ChromeUtils.unregisterWindowActor) {
        ChromeUtils.unregisterWindowActor("ZIPPWebCrawler");
      }
    } catch (error) {
      reportError(error, "Web crawler actor cleanup failed");
    }
    ZoteroImportPreprocessorActorRegistered = false;
  }

  try {
    ZoteroImportPreprocessorChromeHandle?.destruct();
  } catch (error) {
    reportError(error, "Chrome registration cleanup failed");
  }
  ZoteroImportPreprocessorChromeHandle = null;
}

function uninstall() {
  log("Uninstalled");
}
