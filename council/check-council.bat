@echo off
chcp 65001 >nul
rem 公式6AIの実返信を確認します（キーのあるAIに1回ずつ短い質問を送ります）
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js が見つかりません。https://nodejs.org から LTS 版を入れてください。
  pause
  exit /b 1
)
if not exist .env (
  echo .env がありません。先に start-council.bat を実行して .env を作ってください。
  pause
  exit /b 1
)

node src\check.js %*
echo.
pause
