@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Brillanz-Finder

rem Python suchen: zuerst der Starter "py", sonst "python" (z. B. aus dem Microsoft Store)
set "PYTHON="
where py >nul 2>nul && set "PYTHON=py -3"
if not defined PYTHON (
  where python >nul 2>nul && python -c "import sys" >nul 2>nul && set "PYTHON=python"
)
if not defined PYTHON (
  echo Python fehlt. Bitte von https://www.python.org/downloads/ installieren und "Add python.exe to PATH" ankreuzen.
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo Erster Start: richte alles ein, das dauert einen Moment ...
  %PYTHON% -m venv .venv || goto fehler
)
fc /b "requirements.txt" ".venv\installed-requirements.txt" >nul 2>nul
if errorlevel 1 (
  ".venv\Scripts\python.exe" -m pip install --quiet --disable-pip-version-check -r requirements.txt || goto fehler
  copy /y "requirements.txt" ".venv\installed-requirements.txt" >nul
)

".venv\Scripts\python.exe" start.py
pause
exit /b 0

:fehler
echo Beim Einrichten ist etwas schiefgelaufen. Bitte die Meldung oben pruefen.
pause
exit /b 1
