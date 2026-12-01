@echo off
setlocal
cd /d "%~dp0..\.."
uv run studio.py
if errorlevel 1 pause
