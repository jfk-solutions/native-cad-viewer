@echo off
setlocal
pushd "%~dp0" || exit /b 1

where.exe node.exe >nul 2>nul
if errorlevel 1 (
    echo Node.js wurde nicht gefunden. Bitte Node.js LTS installieren.
    goto failed
)

if not exist "node_modules\vite\bin\vite.js" (
    where.exe npm.cmd >nul 2>nul
    if errorlevel 1 (
        echo npm wurde nicht gefunden. Bitte Node.js LTS mit npm installieren.
        goto failed
    )
    call npm.cmd ci
    if errorlevel 1 goto failed
)

set "VIEWER_OPEN=--open"
if /i "%~1"=="--no-open" set "VIEWER_OPEN="
node "node_modules\vite\bin\vite.js" --host 127.0.0.1 %VIEWER_OPEN%
if errorlevel 1 goto failed
popd
exit /b 0

:failed
popd
pause
exit /b 1
