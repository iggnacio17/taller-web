@echo off
chcp 65001 >nul
title Instalar Taller
cd /d "%~dp0"
where python >nul 2>nul || (
  echo No encuentro Python. Instalalo desde https://www.python.org/downloads/ marcando "Add python.exe to PATH" y vuelve a abrir este archivo.
  pause
  exit /b 1
)
if not exist ".venv\Scripts\python.exe" (
  echo Creando entorno de Python...
  python -m venv .venv || (pause & exit /b 1)
)
echo Instalando herramientas (la primera vez tarda unos minutos)...
".venv\Scripts\python.exe" -m pip install --upgrade pip -q
".venv\Scripts\python.exe" -m pip install -U -r requirements.txt || (echo. & echo La instalacion ha fallado. & pause & exit /b 1)
echo.
call "Crear acceso directo.bat"
echo Listo. Abre el icono "Taller" del Escritorio.
pause
