@echo off
rem JJJ Scan Bridge - setup for the admin of the scanner PC. Double-click this file.
rem It finds Node.js (and offers to install it with winget), then opens the setup menu (setup\setup.mjs).
rem With a word after it, it does one thing and ends: setup.cmd install | status | deps | logs | start | stop | uninstall --yes
setlocal
title JJJ Scan Bridge setup
rem The window does not stay in the program folder: an update or an uninstall can then replace that folder.
cd /d "%TEMP%" 2>nul

where node >nul 2>nul
if not errorlevel 1 goto run
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node >nul 2>nul
if not errorlevel 1 goto run

echo.
echo   Node.js is not on this PC. JJJ Scan Bridge needs Node.js 20 or later.
where winget >nul 2>nul
if errorlevel 1 goto manual
echo.
choice /C YN /M "  Install Node.js (LTS) now with winget"
if errorlevel 2 goto manual
winget install --id OpenJS.NodeJS.LTS --exact --source winget --accept-source-agreements --accept-package-agreements
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node >nul 2>nul
if not errorlevel 1 goto run
echo.
echo   Node.js is installed, but this window does not see it yet.
echo   Close this window. Then open setup.cmd again.
goto wait

:manual
echo.
echo   Do these steps:
echo   1. Install Node.js (the LTS version) from https://nodejs.org
echo   2. Open setup.cmd again.

:wait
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
