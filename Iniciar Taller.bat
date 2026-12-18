@echo off
chcp 65001 >nul
title Taller
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" call Instalar.bat
rem YouTube cambia a menudo: mantenemos yt-dlp al dia sin molestar
".venv\Scripts\python.exe" -m pip install -U -q "yt-dlp[default]" >nul 2>nul
".venv\Scripts\python.exe" app.py
pause
