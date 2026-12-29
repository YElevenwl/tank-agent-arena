@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 坦克 Agent 大乱斗 本地服务与 Agent 桥...
start "Tank Game Server :5180" cmd /k "node serve.js"
start "Tank Agent Bridge :8787" cmd /k "node bridge/server.js"
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:5180/"
echo.
echo 本地网页已打开：http://127.0.0.1:5180/
echo 如需豆包工作 / WorkBuddy 驾驶坦克，再运行以下任一命令（或把提示词发给它们）：
echo   node agents/run-doubao.js
echo   node agents/run-workbuddy.js
echo.
pause
