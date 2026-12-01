@echo off
cd /d "%~dp0"
title Open Archive - Local Site
echo.
echo   Open Archive - local dev server
echo   URL: http://127.0.0.1:5173/
echo.
echo   Keep this window open while you edit.
echo   Close this window to stop the site.
echo.
start "" /min cmd /c "timeout /t 6 >nul & start http://127.0.0.1:5173/"
call npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
echo.
echo   Server stopped.
pause
