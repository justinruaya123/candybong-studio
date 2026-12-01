@echo off
setlocal
set "musicPython=%~dp0..\..\work\music-runtime\Scripts\python.exe"
if not exist "%musicPython%" set "musicPython=python"
"%musicPython%" -B "%~dp0studio_server.py"
if errorlevel 1 pause
