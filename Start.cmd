@echo off
setlocal
pushd "%~dp0" || exit /b 1
if not exist "dist\index.html" (
    echo [提示] 首次运行或源码已更新，正在构建前端 dist ...
    call pnpm.cmd install --prefer-offline
    if errorlevel 1 (
        echo [错误] pnpm install 失败，请确认已安装 Node.js 与 pnpm。
        pause
        popd
        exit /b 1
    )
    call pnpm.cmd build
    if errorlevel 1 (
        echo [错误] pnpm build 失败。
        pause
        popd
        exit /b 1
    )
)
set "PYW=pythonw.exe"
if exist "%~dp0.venv\Scripts\pythonw.exe" set "PYW=%~dp0.venv\Scripts\pythonw.exe"
if exist "%~dp0venv\Scripts\pythonw.exe" set "PYW=%~dp0venv\Scripts\pythonw.exe"
if "%PYW%" == "pythonw.exe" where pythonw.exe >nul 2>nul || set "PYW=python.exe"
start "" "%PYW%" "studio_start.py" %*
popd
exit /b 0