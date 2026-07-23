@echo off
setlocal
where py >nul 2>nul
if %errorlevel%==0 (
  py -3 scripts\build_xpi.py
) else (
  python scripts\build_xpi.py
)
if errorlevel 1 pause & exit /b 1
pause
