@echo off
setlocal

set "BUNDLED_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if exist "%BUNDLED_NODE%" (
  "%BUNDLED_NODE%" server.js
  exit /b %errorlevel%
)

node --version >nul 2>nul
if %errorlevel% equ 0 (
  node server.js
  exit /b %errorlevel%
)

echo.
echo Node.js was not found.
echo Install Node.js 22 or newer from https://nodejs.org/
echo Then reopen this terminal and run: node server.js
echo.
exit /b 1
