@echo off
chcp 65001 >nul
rem iPhone から使うための非公開HTTPS（Tailscale Serve）を設定します
rem 自分の Tailscale の端末からだけつながります。一般公開（funnel）はしません。

where tailscale >nul 2>nul
if errorlevel 1 (
  echo Tailscale が見つかりません。Tailscale を入れてログインしてから実行してください。
  pause
  exit /b 1
)

tailscale serve --bg --https=443 http://127.0.0.1:8787
if errorlevel 1 (
  echo.
  echo 設定に失敗しました。Tailscale の管理画面で MagicDNS と HTTPS 証明書が有効か確認してください。
  pause
  exit /b 1
)

echo.
echo 次のアドレスを iPhone の Safari で開いてください（iPhone も Tailscale にログインしておく）:
tailscale serve status
echo.
echo 先に start-council.bat で会議室を起動しておいてください。
pause
