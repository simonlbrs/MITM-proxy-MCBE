@echo off
title Bedrock MITM
cd /d "%~dp0"
if not exist "node_modules\@roamhq\wrtc" call npm install
call npm run dev
pause
