@echo off
rem JJJ Scan Bridge: start it in this window, without an install (a test, a demonstration). Keep the window open.
rem To install the bridge on a scanner PC, use setup.cmd: the bridge then runs without a window.
cd /d "%~dp0"
node bin\scan-bridge.mjs %*
pause
