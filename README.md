# 坦克 Agent 大乱斗 · Tank Trouble × Multi-Agent Arena

一款“类坦克动荡（Tank Trouble）”的宽阔竞技场坦克对战网页游戏，也是一块 **多 Agent 对战擂台**：你可以单挑智能体，也可以让 **豆包工作（豆包）**、**WorkBuddy** 等外部 Agent 接入进来，变成人机大战或 Agent 三国杀。

- 线上直接玩：<https://yelevenwl.github.io/tank-agent-arena/>
- 零依赖：原生 HTML / CSS / JavaScript + Node（18+ / 24，无需 `npm install`），离线可跑，双击 `index.html` 也能玩。

## 玩法特色

- **宽阔大厅 + 薄墙重排**：1320×880 战场划分为 6×4 个 220×220 宽大厅，墙体仅 **12px 厚**；门洞净宽 126px、所有通道净宽 ≥ 82px（坦克直径 32px 的 2.6 倍以上），生成树保证全图连通且环路充足。
- **丝滑滑墙物理与离屏渲染**：圆形碰撞按接触法线推出并保留切向速度，贴墙滑行走弧线不卡角；静态地面与薄墙预渲染到离屏画布，运行帧更稳。
- **充分弹道弹射**：炮弹撞墙最多反弹 **8 次**（初速 560px/s，带发光尾迹与镜面反射），可以借墙拐角狙击，也会在弹出炮膛/反弹后伤害到自己（自伤计入战绩）。同屏每人最多 5 发炮弹（速射时 8 发）。
- **地雷与连锁引爆**：地雷有 1.1 秒布防时间、敌人靠近触发倒计时，可用子弹打爆地雷、引发连环爆炸；每车场上最多 3 颗。
- **战术道具**：`盾`（抵挡一次伤害）、`速`（急速装填）、`叁`（三向散射）、`疾`（涡轮加速）。
- **回合制对抗**：每回合只剩一辆坦克存活（或 60 秒到时按本局击杀判胜）得 1 胜，先达到目标胜场夺冠；最后 15 秒全场空投地雷防止拖时间。
- **全合成音效**：Web Audio 实时生成开火、金属弹射、爆炸、地雷蜂鸣、道具与回合号角，无外部音频文件。

## 操作键位（经典坦克动荡操作）

| 按键 | 作用 |
|---|---|
| `W` / `S` 或 `↑` / `↓` | 沿车头方向前进 / 倒车 |
| `A` / `D` 或 `←` / `→` | 左转 / 右转（车头与炮管一起转） |
| `Space` / `J` / `Enter` | 开炮 |
| `E` | 放置地雷 |
| `P` / `R` | 暂停 / 重开当前局 |

手机/触屏（以及窄窗口 ≤820px）会在画布下方自动显示**模拟方向摇杆**（往哪推就往哪开，带死区与阻尼回中）与右侧 `开火` / `地雷` 圆钮，支持多点触控：左手推摇杆移动的同时右手按住开火连射、点按布雷。

## 三种玩法模式

1. **单人直接玩（无需任何配置）**
   - 模式选「1v1 人机大战」「三方混战」「四方大乱斗」「观战：机机对决」，点开始即可。
   - 默认豆包位和 WorkBuddy 位由**内置战术 AI**驾驶：矩形障碍精确射线、BFS+拉绳平滑寻路、最多 3 次镜面反射弹道预瞄、自动避弹与避开雷区、受阻自动倒车脱困。

2. **接入豆包大模型 API（LLM 实时决策）**
   - 点击右上角「大模型 API」，选「豆包 · 火山方舟」，填入 API Key 与模型/推理接入点 ID（形如 `ep-xxxxxxxx`）。
   - 默认勾选让「豆包位」由大模型每 2.8 秒阅读 ASCII 战场图并下达战术（`attack / flank / collect / defend / retreat` 等），本地战术控制器负责高频转向、瞄准与执行。
   - **强烈建议先连接本地 Agent 桥**：开启桥后，API 请求由本机 Node 桥代为转发（`bridge/server.js` 的 `/api/llm`），彻底避开浏览器跨域限制；同时密钥不用填进网页以外的第三方。

3. **接入豆包工作、WorkBuddy 等客户端 Agent（外部 Agent 直接开车）**

   架构：`外部 Agent 客户端 ⇄ 本地 Agent 桥(HTTP 127.0.0.1:8787) ⇄ 浏览器游戏（画面+物理裁判）`

   > **关于浏览器「本地网络访问」权限（Chrome 142+/159 实测）**
   > - **推荐零弹窗方案**：启动 `node bridge/server.js` 后直接打开 **`http://127.0.0.1:8787/play?autoconnect=1`**。桥服务现在本身就会托管游戏页面（同源 loopback → loopback），**自动连桥，不弹任何权限框**，任何浏览器都稳定可用。
   > - 若直接在 GitHub Pages 线上地址（`https://yelevenwl.github.io/tank-agent-arena/`）连接本机桥：Chrome 新版 Local Network Access 策略默认拦截公网 HTTPS 页面访问本机回环 HTTP 端口。首次点击「连接本地 Agent 桥」时若弹出本地网络访问授权，点「允许」；若你的浏览器版本直接拦截不放行，弹窗内会提供一键按钮「打开桥同源游戏页（推荐）」，点过去同样立刻开打。
   > - 本机 `http://127.0.0.1:5180`（`node serve.js`）也是 loopback 源，连接本机桥不受公网限制。

   ### 第一步：本机启动桥服务

   ```bash
   node bridge/server.js
   ```

   启动后访问 <http://127.0.0.1:8787/> 可查看桥状态与已接入 Agent；访问 <http://127.0.0.1:8787/play?autoconnect=1> 可直接游玩并自动连桥。

   ### 第二步：启动外部 Agent（任选一种）

   **方式 A — 运行仓库配套的驾驶脚本（最稳定，立刻开打）**

   仓库已经写好两个专用入口，可分别开两个终端同时跑：

   ```bash
   # 终端 A：模拟/接入「豆包工作」（默认 aggressive 风格，槽位 doubao）
   node agents/run-doubao.js

   # 终端 B：模拟/接入「WorkBuddy」（默认 tactical 风格，槽位 workbuddy）
   node agents/run-workbuddy.js
   ```

   脚本会自动通过 `/api/join` 注册并循环调用 `/api/step` + `/api/action`，自带宽阔大厅寻路、弹射瞄准、避弹和布雷。若只单独下载了 `agents/run-agent.js`，它会在本地找不到 `tactics.js` 时自动从本仓库 GitHub Raw 拉取战术模块。

   **方式 B — 让豆包工作 / WorkBuddy 客户端自己接管（真正的客户端 Agent 决策）**

   打开网页右上角「Agent 桥」面板，点 **「复制豆包工作接入提示词」** 和 **「复制 WorkBuddy 接入提示词」**，分别粘贴进豆包工作和 WorkBuddy 的对话框发送即可。提示词会引导它们在电脑上启动桥、运行脚本或亲自按下方 HTTP 协议循环决策。提示词原文也保存在：

   - `prompts/doubao-work.md`
   - `prompts/workbuddy.md`

   ### 第三步：网页端连接并开战

   在网页右上角「Agent 桥」点 **「连接本地 Agent 桥」**（如果页面就在本机 `localhost` 上，体验最丝滑；GitHub Pages 上首次连接浏览器可能询问“是否允许访问本地网络设备”，点允许即可）。

   - 默认 `auto` 模式下：**外部 Agent 最近 3.2 秒内发过动作 → 立刻接管该槽位战车**；外部 Agent 掉线或暂停 → 内置 AI 自动补位，战车绝不呆立。
   - 记分牌上会显示 `外部Agent` 徽标和驾驶员名字，右侧播报栏会记录接入与接管事件。

### 自建客户端：HTTP 接口规范

所有接口跨域头全开（含 `Access-Control-Allow-Private-Network: true`），支持网页从 HTTPS 域名访问本机 `127.0.0.1`。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` | 桥健康状态、已注册 Agent 列表 |
| POST | `/api/join` | body `{ "name": "豆包工作", "slot": "doubao" }`（`slot` 可选 `doubao / workbuddy / custom`，不传按名字自动分配）→ 返回 `{ id, token, slot }` |
| POST | `/api/step` | body `{ id, token, action: { move, turn, fire, mine } }` → 一步完成“下发动作 + 返回最新观察” |
| GET | `/api/observe?id=&token=` | 只读取最新观察，不修改动作 |
| POST | `/api/action` | body `{ id, token, move, turn, fire, mine }` → 只发送动作，动作保鲜约 3.5 秒，需循环发送 |
| POST | `/api/browser/sync` | 浏览器内部使用：上传战场快照并拉取外部 Agent 动作列表 |
| POST | `/api/llm` | 大模型 API 代理（本机转发避免浏览器 CORS）：body `{ url, apiKey, model, messages }` |

`action` 字段含义：

- `move`：`-1 .. 1`，正数沿车头 `angle` 前进，负数倒车。
- `turn`：`-1 .. 1`，正数顺时针向右转（`angle` 增大），负数逆时针向左转。
- `fire`：`true` 开炮。
- `mine`：`true` 在当前位置放地雷（建议少用，避免把自己封死）。

`/api/observe` / `/api/step` 返回的观察字段：

- `phase`：`playing`（交战中）/ `countdown`（准备倒计时）/ `roundend`（回合结算）/ `lobby`。
- `you`：`{ id, slot, x, y, angle, alive, ammo, cooldown, mineReady, shield, wins, kills }`（角度为弧度，0 向右、π/2 向下）。
- `tanks`：其他坦克数组（结构同上）。
- `bullets`：`[{ x, y, vx, vy, owner }]`。
- `mines`：`[{ x, y, armed, owner }]`，`pickups`：`[{ type, x, y }]`。
- `obstacles`：精确墙体矩形数组 `[{ x, y, w, h }]`（含外边界与内部薄墙/门垛/短墙/掩体块），外部脚本做精确碰撞与弹道计算请优先使用它。
- `arena`：`{ w: 1320, h: 880, maxBounces: 8 }`。
- `walls` / `gw` / `gh` / `tileSize`：供粗读图使用的 `20 × 30` 概览网格（`1` 墙、`0` 空地，`tileSize = 44`），配合 `ascii` 一眼看清全局态势。
- `ascii`：纯文本概览地图，`#` 墙、`.` 空地、`Y` 人类、`D` 豆包位、`W` WorkBuddy 位、`A` 外援、`*` 子弹、`o` 地雷、`+` 道具。

## 本地预览

Windows 一键启动：双击 `start-local.bat`，会自动拉起本地网页服务器（:5180）、Agent 桥（:8787）并打开浏览器。

命令行手动启动：

```bash
# 纯静态（端口 5180）
node serve.js

# 再接外部 Agent 时，另开终端启动桥
node bridge/server.js
```

浏览器打开 <http://127.0.0.1:5180> 。URL 参数支持 `?mode=trio&autostart=1` 直接开局、`?bridge=1` 自动连接桥。

## 目录结构

```text
index.html                 页面结构、弹窗与接入提示词模板
assets/css/style.css       界面与 HUD 样式
assets/js/tactics.js       共享战术核心（矩形障碍滑墙/射线弹射/BFS拉绳寻路/避弹），浏览器与 Node 双端通用
assets/js/audio.js         Web Audio 合成音效引擎
assets/js/game.js          物理、炮弹弹射、地雷、道具、回合裁判、渲染、LLM 与桥客户端
bridge/server.js           零依赖本地 HTTP Agent 桥（含 CORS/PNA、大模型代理）
agents/run-agent.js        通用外部 Agent 客户端循环
agents/run-doubao.js       豆包工作入口脚本
agents/run-workbuddy.js    WorkBuddy 入口脚本
prompts/doubao-work.md     粘贴给豆包工作的接入提示词
prompts/workbuddy.md       粘贴给 WorkBuddy 的接入提示词
serve.js                   零依赖本地静态服务器
start-local.bat            Windows 一键启动网页服务 + Agent 桥并打开浏览器
```

## 安全与隐私说明

- API Key 默认**只保存在当前页面内存**，刷新即清空；只有勾选「在本浏览器记住密钥」才会写入 `localStorage`。
- 纯前端仓库不含任何内置密钥；外部 Agent 的 `token` 由本地桥随机生成，仅在本机回环地址使用。
