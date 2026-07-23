@echo off
setlocal EnableExtensions
cd /d "%~dp0"

echo [INFO] Zotero Import Preprocessor test suite
echo [INFO] Working directory: %CD%

for %%F in (
  bootstrap.js
  prefs.js
  content\core.js
  content\metadata-enrichment.js
  content\web-crawler.js
  content\zotero-runtime.js
  content\dialog.js
  content\main.js
  content\actors\webCrawlerParent.mjs
  content\actors\webCrawlerChild.mjs
  tests\core.test.js
  tests\core.edge.test.js
  tests\metadata-enrichment.test.js
  tests\web-crawler.test.js
  tests\helpers\simple-dom.js
  tests\web-crawler-child.fixture.test.mjs
  tests\runtime.mock.test.js
  tests\main.mock.test.js
  tests\bootstrap.mock.test.js
) do (
  echo [CHECK] node --check %%F
  node --check "%%F"
  if errorlevel 1 exit /b 1
)

for %%F in (
  tests\core.test.js
  tests\core.edge.test.js
  tests\metadata-enrichment.test.js
  tests\web-crawler.test.js
  tests\web-crawler-child.fixture.test.mjs
  tests\runtime.mock.test.js
  tests\main.mock.test.js
  tests\bootstrap.mock.test.js
) do (
  echo [TEST] node %%F
  node "%%F"
  if errorlevel 1 exit /b 1
  echo [PASS] %%F
)

set "MANIFEST_VERSION="
for /f "delims=" %%V in ('node -p "require('./manifest.json').version"') do set "MANIFEST_VERSION=%%V"
if not defined MANIFEST_VERSION (
  echo [ERROR] Unable to read version from manifest.json.
  exit /b 1
)
set "XPI_PATH=dist\zotero-import-preprocessor-%MANIFEST_VERSION%-zotero9.xpi"

where py >nul 2>nul
if %errorlevel%==0 (
  py -3 scripts\build_xpi.py
  if errorlevel 1 exit /b 1
  py -3 scripts\validate_package.py "%XPI_PATH%"
) else (
  python scripts\build_xpi.py
  if errorlevel 1 exit /b 1
  python scripts\validate_package.py "%XPI_PATH%"
)
if errorlevel 1 exit /b 1

echo [PASS] All automated checks completed successfully.
exit /b 0
