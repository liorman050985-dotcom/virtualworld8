@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Installing dependencies...
call npm install
if %errorlevel% neq 0 (
    echo Failed to install dependencies
    pause
    exit /b 1
)
echo.
echo Starting server...
echo Server will be available at http://localhost:8000
echo Press Ctrl+C to stop the server
echo.
call npm start

