@echo off
chcp 65001 >nul
rem 把「环境检测入口.py」构建成入口程序 Zeray-CardDock.exe（安装向导的「主程序」）
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (
    set "PY=py -3"
) else (
    set "PY=python"
)
%PY% -m PyInstaller --version >nul 2>nul
if errorlevel 1 (
    echo [错误] 没有找到 PyInstaller，请先运行：%PY% -m pip install pyinstaller
    pause
    exit /b 1
)
if not exist "Zeray女仆装.ico" (
    echo [警告] 未找到 Zeray女仆装.ico，将使用默认图标构建
    %PY% -m PyInstaller --noconfirm --clean --onefile --windowed --name "Zeray-CardDock" --distpath . --workpath build\entry --specpath build\entry "环境检测入口.py"
) else (
    %PY% -m PyInstaller --noconfirm --clean --onefile --windowed --name "Zeray-CardDock" --icon "%~dp0Zeray女仆装.ico" --distpath . --workpath build\entry --specpath build\entry "环境检测入口.py"
)
if errorlevel 1 (
    echo [错误] 构建失败，请查看上方输出。
    pause
    exit /b 1
)
echo.
echo [完成] 已生成入口程序：Zeray-CardDock.exe
echo        打包安装包时，在打包器的「主程序」里选择它即可。
pause
