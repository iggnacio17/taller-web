@echo off
rem Crea el icono "Taller" en el Escritorio (abre el taller sin ventana negra)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$d=[Environment]::GetFolderPath('Desktop'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $d 'Taller.lnk')); $s.TargetPath='%~dp0.venv\Scripts\pythonw.exe'; $s.Arguments='app.py'; $s.WorkingDirectory='%~dp0'; $s.IconLocation='%~dp0static\taller.ico'; $s.Description='Abrir el Taller'; $s.Save()"
echo Listo: tienes el icono "Taller" en el Escritorio.
