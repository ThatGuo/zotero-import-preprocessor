@echo off
setlocal EnableExtensions
cd /d "%~dp0"

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start_isolated_zotero.ps1" %*
exit /b %ERRORLEVEL%
