@echo off
setlocal

set "NODE=node"
set "BUNDLED_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if exist "%BUNDLED_NODE%" set "NODE=%BUNDLED_NODE%"

"%NODE%" --check server.js || exit /b 1
"%NODE%" --check script.js || exit /b 1
"%NODE%" --check admin.js || exit /b 1
"%NODE%" --check backup.cjs || exit /b 1
"%NODE%" --check db-check.cjs || exit /b 1
"%NODE%" --check site-check.cjs || exit /b 1
"%NODE%" --check test.cjs || exit /b 1
"%NODE%" site-check.cjs || exit /b 1
"%NODE%" test.cjs || exit /b 1
"%NODE%" db-check.cjs || exit /b 1
"%NODE%" backup.cjs || exit /b 1

echo.
echo FitNova release checks passed and a backup was created.
