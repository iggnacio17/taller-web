@echo off
chcp 65001 >nul
title Taller
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" call Instalar.bat
".venv\Scripts\python.exe" app.py
pause
