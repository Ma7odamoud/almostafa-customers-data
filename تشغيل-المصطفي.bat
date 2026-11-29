@echo off
cd /d "%~dp0"

where pythonw >nul 2>nul
if %errorlevel% equ 0 (
    start "" pythonw "%~dp0app.py"
    exit /b 0
)

where pyw >nul 2>nul
if %errorlevel% equ 0 (
    start "" pyw "%~dp0app.py"
    exit /b 0
)

where python >nul 2>nul
if %errorlevel% equ 0 (
    start "" python "%~dp0app.py"
    exit /b 0
)

echo ========================================================
echo   Python is not installed on this PC.
echo   Please install Python from: https://www.python.org/downloads/
echo   Make sure to check "Add Python to PATH" during setup.
echo ========================================================
pause
