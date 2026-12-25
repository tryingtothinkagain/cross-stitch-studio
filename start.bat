@echo off
setlocal
title Cross-Stitch Studio Server
cd /d "%~dp0"

echo ============================================================
echo   Cross-Stitch Studio — Starting Up...
echo ============================================================
echo.

REM 1. Prefer existing local virtual environment if created previously
if exist ".venv\Scripts\python.exe" (
    set "PY_CMD=.venv\Scripts\python.exe"
    goto :check_deps
)

REM 2. Find system Python (Windows py launcher or python on PATH)
where py >nul 2>&1
if %ERRORLEVEL%==0 (
    set "SYS_PY=py"
    goto :check_sys_deps
)
where python >nul 2>&1
if %ERRORLEVEL%==0 (
    python --version >nul 2>&1
    if %ERRORLEVEL%==0 (
        set "SYS_PY=python"
        goto :check_sys_deps
    )
)

echo [!] Python 3 was not found on this computer.
echo.
echo Please install Python from: https://www.python.org/downloads/
echo IMPORTANT: Check the box "Add python.exe to PATH" during setup,
echo then double-click start.bat again.
echo.
pause
exit /b 1

:check_sys_deps
"%SYS_PY%" -c "import PIL, numpy" >nul 2>&1
if %ERRORLEVEL%==0 (
    set "PY_CMD=%SYS_PY%"
    goto :run_server
)

echo First-time setup: creating local environment and installing
echo Pillow and NumPy (requires internet once, takes ~20 seconds)...
echo.
"%SYS_PY%" -m venv .venv
if not %ERRORLEVEL%==0 (
    echo [!] Could not create virtual environment; trying user pip install...
    "%SYS_PY%" -m pip install --user -r requirements.txt
    if not %ERRORLEVEL%==0 (
        echo [!] Failed to install required packages. Please check your internet connection.
        pause
        exit /b 1
    )
    set "PY_CMD=%SYS_PY%"
    goto :run_server
)
set "PY_CMD=.venv\Scripts\python.exe"

:check_deps
"%PY_CMD%" -c "import PIL, numpy" >nul 2>&1
if not %ERRORLEVEL%==0 (
    echo Installing required image libraries (Pillow and NumPy)...
    "%PY_CMD%" -m pip install -r requirements.txt
    if not %ERRORLEVEL%==0 (
        echo [!] Failed to install dependencies. Please check your internet connection.
        pause
        exit /b 1
    )
)

:run_server
set "STITCH_WRAPPER=1"
"%PY_CMD%" server.py %*
if %ERRORLEVEL%==42 (
    echo.
    echo ============================================================
    echo   Update installed! Restarting Cross-Stitch Studio...
    echo ============================================================
    echo.
    goto :check_deps
)
echo.
echo Server stopped.
pause
