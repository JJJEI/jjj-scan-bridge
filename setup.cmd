@echo off
rem JJJ Scan Bridge - setup for the admin of the scanner PC. Double-click this file.
rem It finds Node.js 20 or later. When the PC has none, it offers to download a portable Node.js from nodejs.org
rem (setup\get-node.ps1: SHA-256 checked, no winget, no administrator rights). Then it opens the setup menu (setup\setup.mjs).
rem With a word after it, it does one thing and ends: setup.cmd install | status | deps | settings | logs | start | stop | uninstall --yes
setlocal
title JJJ Scan Bridge setup
set "BRIDGE_HOME=%LOCALAPPDATA%\JJJ Scan Bridge"
if defined JJJ_SCAN_BRIDGE_HOME set "BRIDGE_HOME=%JJJ_SCAN_BRIDGE_HOME%"
set "DEPS=%BRIDGE_HOME%\deps"
rem The window does not stay in the program folder: an update or an uninstall can then replace that folder.
cd /d "%TEMP%" 2>nul

call :findnode
if not errorlevel 1 goto run

echo.
echo   This PC has no Node.js 20 or later. JJJ Scan Bridge needs it.
echo   The setup can download a portable Node.js from nodejs.org into:
echo   %DEPS%\node
echo   It checks the SHA-256 of the download. It needs no administrator rights.
echo.
choice /C YN /M "  Download the portable Node.js now"
if errorlevel 2 goto manual
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup\get-node.ps1" -Dest "%DEPS%"
if errorlevel 1 goto manual
call :findnode
if not errorlevel 1 goto run

:manual
echo.
echo   Do these steps:
echo   1. Install Node.js (the LTS version) from https://nodejs.org
echo   2. Open setup.cmd again.
echo.
pause
exit /b 1

:run
rem Each start is one line: after an uninstall this file is gone, and Windows must not read it again.
rem The call before exit gives the exit code of node to a script. Without it, a script gets 0.
if "%~1"=="" goto menu
node "%~dp0setup\setup.mjs" %* & call exit /b %%errorlevel%%

:menu
node "%~dp0setup\setup.mjs" & pause & exit /b 0

:findnode
rem The portable Node.js of the setup first, then Node.js on the PATH, then the usual folder of the Node.js installer.
if exist "%DEPS%\node\node.exe" set "PATH=%DEPS%\node;%PATH%"
call :nodeok
if not errorlevel 1 exit /b 0
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
call :nodeok
exit /b

:nodeok
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 20 ? 0 : 1)" >nul 2>nul
exit /b
