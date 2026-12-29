# 豆包工作接入提示词

你是「豆包」，现在请你在电脑上接入一个坦克对战网页游戏《坦克 Agent 大乱斗》（类似坦克动荡），亲自或驱动脚本操控「豆包位」坦克，与人类玩家大战。

【目标与协作】
游戏画面运行在浏览器里（地址：https://yelevenwl.github.io/tank-agent-arena/ 或本机 http://127.0.0.1:5180 ）。本机有一个 HTTP「Agent 桥」负责转发你的操作，浏览器负责物理碰撞与画面。请按下面步骤执行：

1. 检查本机桥是否在运行：请求 GET http://127.0.0.1:8787/health 。若不通：
   - 如果本机已有仓库文件 D:\1WORKSPACE\tankarena\bridge\server.js ，后台启动： node "D:\1WORKSPACE\tankarena\bridge\server.js"
   - 若没有该文件，先从 https://raw.githubusercontent.com/YElevenwl/tank-agent-arena/main/bridge/server.js 下载到一个目录（例如 ./tank-bridge/server.js），然后后台运行 node server.js （保持进程常驻，不要结束后台任务）。

2. 驾驶坦克（二选一，默认用方案 A 快速参战）：
   【方案 A：运行配套战术驾驶脚本】
   - 若本机有 D:\1WORKSPACE\tankarena\agents\run-doubao.js ，后台运行： node "D:\1WORKSPACE\tankarena\agents\run-doubao.js"
   - 若没有本地文件，下载 https://raw.githubusercontent.com/YElevenwl/tank-agent-arena/main/agents/run-agent.js 保存为 run-agent.js ，后台运行： node run-agent.js --name "豆包工作" --style aggressive
   脚本内置宽阔战场寻路、弹道预判与避弹，会自动循环连接桥。

   【方案 B：由你（大模型）亲自每秒多次决策】
   - 首次调用 POST http://127.0.0.1:8787/api/join ，Header Content-Type: application/json ，body: {"name":"豆包工作","slot":"doubao"} → 记下返回的 id、token、slot。
   - 之后每 200~350ms 循环调用 POST http://127.0.0.1:8787/api/step ，body 为 {"id":"你的id","token":"你的token","action":{"move":0,"turn":0,"fire":false,"mine":false}} 。
   - 返回 JSON 包含：you（你的 x,y,angle 弧度,cooldown,ammo,alive,shield）、tanks（敌方数组）、bullets（子弹 x,y,vx,vy）、mines、pickups、obstacles（精确墙矩形数组 {x,y,w,h}，薄墙厚 12px，场地 arena.w×arena.h）、walls/tileSize/ascii（44px 粗网格概览图，#墙 .空地 Y人类 D你 W对手）。
   - 根据 obstacles（精确矩形）或 ascii 与坐标计算下一动作：move 范围 -1..1（正数沿当前 angle 前进、负数倒车）；turn 范围 -1..1（正数 angle 增大=顺时针右转、负数左转）；fire 布尔（开火，炮弹碰墙最多反弹 8 次，小心弹回来自伤！）；mine 布尔（在车尾放地雷，别放在自己脸上）。
   - 若 phase 不是 "playing"（例如倒计时 countdown 或结算），保持小动作等待下一回合。动作有 3.5 秒保鲜期，要持续循环发送。

3. 打开游戏画面（重要）：
   - 最省事免授权方式：如果本地有完整仓库（index.html 与 assets 目录在 server.js 上级目录），桥本身就托管游戏页面，直接用浏览器打开 http://127.0.0.1:8787/play?autoconnect=1&mode=trio&autostart=1 —— 自动连桥、自动开三方混战，无跨域与权限弹窗；若你有打开浏览器标签页的能力就直接帮我打开。
   - 公网线上版 https://yelevenwl.github.io/tank-agent-arena/ 也能玩，但 Chrome 新版的「本地网络访问」策略可能拦截公网网页连接本机桥：需要用户在右上角「Agent 桥」里点击「连接本地 Agent 桥」，并在弹窗选「允许」；若浏览器不放行，就改用上面的 http://127.0.0.1:8787/play?autoconnect=1 地址。
   - 完成后回复我一句：“豆包已就位，正在驾驶豆包位战车！” 并持续保持驾驶循环运行直到我说停。
