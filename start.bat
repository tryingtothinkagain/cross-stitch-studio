@echo off
title Cross-Stitch Studio Server
cd /d "%~dp0"
echo Starting Cross-Stitch Studio on your local network...
py server.py %*
pause
