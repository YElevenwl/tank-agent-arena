(() => {
  'use strict';

  const T = window.TankTactics;
  const Audio = () => window.TankAudio || { shoot() {}, bounce() {}, explode() {}, click() {}, unlock() {}, mineBeep() {}, mineDrop() {}, shield() {}, pickup() {}, count() {}, win() {}, llm() {} };

  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');

  const MC = 11;
  const MR = 8;
  const GW = MC * 2 + 1; // 23
  const GH = MR * 2 + 1; // 17
  const TS = 52;
  const W = GW * TS;     // 1196
  const H = GH * TS;     // 884
  const TANK_R = 17;
  const ROUND_SECONDS = 60;

  let dpr = 1;
  function resizeCanvas() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(W * dpr);
    canvas.height = Math.floor(H * dpr);
  }
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  const $ = (id) => document.getElementById(id);

  const SLOT_META = {
    human: { name: '你（人类）', label: '你', color: '#5cf2e2' },
    doubao: { name: '豆包 Agent', label: '豆包', color: '#ff6b4a' },
    workbuddy: { name: 'WorkBuddy', label: 'WB', color: '#9b8dff' },
    custom: { name: '外援 Agent', label: '外援', color: '#f4d48c' }
  };

  const LINEUP = {
    duel: ['human', 'doubao'],
    trio: ['human', 'doubao', 'workbuddy'],
    quad: ['human', 'doubao', 'workbuddy', 'custom'],
    watch: ['doubao', 'workbuddy', 'custom']
  };

  const G = {
    mode: 'duel',
    targetWins: 5,
    phase: 'lobby', // lobby, countdown, playing, roundend, matchend
    paused: false,
    round: 0,
    roundTime: ROUND_SECONDS,
    countdownT: 0,
    lastBeep: 4,
    roundEndT: 0,
    roundWinner: null,
    suddenT: 1,
    walls: [],
    tanks: [],
    bullets: [],
    mines: [],
    pickups: [],
    particles: [],
    rings: [],
    texts: [],
    shake: 0,
    time: 0,
    powerSpawnT: 5,
    lastTs: performance.now()
  };

  const driverMode = { doubao: 'auto', workbuddy: 'auto', custom: 'auto' };
  const llm = {
    enabledDoubao: false,
    enabledWb: false,
    url: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
    model: '',
    key: '',
    interval: 2800,
    remember: false
  };

  const bridge = {
    url: 'http://127.0.0.1:8787',
    enabled: false,
    online: false,
    agents: [],
    bySlot: {},
    timer: null,
    everConnected: false
  };

  /* ---------------- 工具 ---------------- */
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function genMaze() {
    const walls = Array.from({ length: GH }, () => new Array(GW).fill(1));
    const visited = Array.from({ length: MR }, () => new Array(MC).fill(false));
    const stack = [[0, 0]];
    visited[0][0] = true;
    walls[1][1] = 0;

    while (stack.length) {
      const [cx, cy] = stack[stack.length - 1];
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => {
        const nx = cx + dx;
        const ny = cy + dy;
        return nx >= 0 && ny >= 0 && nx < MC && ny < MR && !visited[ny][nx];
      });
      if (!dirs.length) { stack.pop(); continue; }
      const [dx, dy] = dirs[Math.floor(Math.random() * dirs.length)];
      const nx = cx + dx;
      const ny = cy + dy;
      visited[ny][nx] = true;
      walls[cy * 2 + 1 + dy][cx * 2 + 1 + dx] = 0;
      walls[ny * 2 + 1][nx * 2 + 1] = 0;
      stack.push([nx, ny]);
    }

    // 打通一部分内墙形成环路，接近坦克动荡的对战空间感
    for (let ty = 1; ty < GH - 1; ty += 1) {
      for (let tx = 1; tx < GW - 1; tx += 1) {
        if (!((tx % 2 === 0 && ty % 2 === 1) || (tx % 2 === 1 && ty % 2 === 0))) continue;
        if (walls[ty][tx] === 1 && Math.random() < 0.26) walls[ty][tx] = 0;
      }
    }
    return walls;
  }

  function floorCells() {
    const list = [];
    for (let ty = 1; ty < GH - 1; ty += 1) {
      for (let tx = 1; tx < GW - 1; tx += 1) {
        if (G.walls[ty][tx] === 0) list.push({ tx, ty, x: (tx + 0.5) * TS, y: (ty + 0.5) * TS });
      }
    }
    return list;
  }

  function farthestSpawns(n) {
    const cells = floorCells();
    const chosen = [];
    const firstIdx = Math.floor(Math.random() * cells.length);
    chosen.push(cells[firstIdx]);
    while (chosen.length < n) {
      let best = cells[0];
      let bestD = -1;
      for (const c of cells) {
        if (chosen.includes(c)) continue;
        let minD = Infinity;
        for (const p of chosen) minD = Math.min(minD, Math.hypot(c.x - p.x, c.y - p.y));
        if (minD > bestD) { bestD = minD; best = c; }
      }
      chosen.push(best);
    }
    return chosen;
  }

  function randomFloorPos() {
    const cells = floorCells().filter((c) => !T.wallAt(G.walls, GW, GH, c.tx, c.ty));
    const c = cells[Math.floor(Math.random() * cells.length)] || { x: W / 2, y: H / 2 };
    return { x: c.x, y: c.y };
  }

  function makeTank(slot) {
    const meta = SLOT_META[slot];
    return {
      id: slot,
      slot,
      name: meta.name,
      label: meta.label,
      color: meta.color,
      personality: slot === 'doubao' ? 'aggressive' : slot === 'workbuddy' ? 'tactical' : 'balanced',
      x: W / 2,
      y: H / 2,
      angle: 0,
      alive: true,
      cooldown: 0,
      mineCd: 0,
      ammo: 5,
      shield: 0,
      shieldTime: 0,
      rapidTime: 0,
      tripleTime: 0,
      speedTime: 0,
      invuln: 0,
      wins: 0,
      kills: 0,
      roundKills: 0,
      deaths: 0,
      selfKills: 0,
      shots: 0,
      hits: 0,
      driverLabel: slot === 'human' ? '玩家' : '内置AI',
      thought: '',
      thoughtAt: 0,
      lastTag: '',
      llmDirective: null,
      llmPending: false,
      llmLast: 0,
      llmWarnAt: 0,
      mineHoldPrev: false
    };
  }

  function preparePreview() {
    G.walls = genMaze();
    const lineup = LINEUP[G.mode] || LINEUP.duel;
    G.tanks = lineup.map(makeTank);
    const spawns = farthestSpawns(G.tanks.length);
    G.tanks.forEach((t, i) => {
      t.x = spawns[i].x;
      t.y = spawns[i].y;
      t.angle = Math.atan2(H / 2 - t.y, W / 2 - t.x);
    });
    G.bullets = [];
    G.mines = [];
    G.pickups = [];
    renderScoreboard();
  }

  function addFeed(text) {
    const feed = $('feed');
    if (!feed) return;
    const li = document.createElement('li');
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false, minute: '2-digit', second: '2-digit' });
    const b = document.createElement('b');
    b.textContent = time;
    li.appendChild(b);
    li.appendChild(document.createTextNode(text));
    feed.prepend(li);
    while (feed.children.length > 7) feed.lastElementChild.remove();
  }

  let toastTimer = null;
  function showToast(msg) {
    const t = $('toastTip');
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }

  /* ---------------- 输入 ---------------- */
  const keys = new Set();
  const touchKeys = new Set();
  let mineQueued = false;

  window.addEventListener('keydown', (e) => {
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes((e.target || {}).tagName)) return;
    const c = e.code;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(c)) e.preventDefault();
    if (c === 'KeyP' && !e.repeat && G.phase !== 'lobby') togglePause();
    if (c === 'KeyR' && !e.repeat && G.phase !== 'lobby') { startRound(); return; }
    if ((c === 'KeyE') && !e.repeat) mineQueued = true;
    keys.add(c);
  });

  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());

  document.querySelectorAll('#touchPad [data-key]').forEach((btn) => {
    const k = btn.dataset.key;
    const down = (e) => {
      e.preventDefault();
      Audio().unlock();
      if (k === 'mine') mineQueued = true;
      else touchKeys.add(k);
    };
    const up = (e) => { e.preventDefault(); touchKeys.delete(k); };
    btn.addEventListener('pointerdown', down);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('pointerleave', up);
  });

  function playerAction() {
    const move = (keys.has('KeyW') || keys.has('ArrowUp') || touchKeys.has('up') ? 1 : 0) -
      (keys.has('KeyS') || keys.has('ArrowDown') || touchKeys.has('down') ? 1 : 0);
    const turn = (keys.has('KeyD') || keys.has('ArrowRight') || touchKeys.has('right') ? 1 : 0) -
      (keys.has('KeyA') || keys.has('ArrowLeft') || touchKeys.has('left') ? 1 : 0);
    const fire = keys.has('Space') || keys.has('KeyJ') || keys.has('Enter') || touchKeys.has('fire');
    const mine = mineQueued;
    mineQueued = false;
    return { move, turn, fire, mine };
  }

  /* ---------------- 战斗逻辑 ---------------- */
  function activeBulletsOf(id) {
    let n = 0;
    for (const b of G.bullets) if (!b.dead && b.owner === id) n += 1;
    return n;
  }

  function fireTank(t) {
    if (!t.alive || t.cooldown > 0) return;
    const cap = t.rapidTime > 0 ? 8 : 5;
    const count = activeBulletsOf(t.id);
    if (count >= cap) return;

    t.cooldown = t.rapidTime > 0 ? 0.17 : 0.42;
    const angles = t.tripleTime > 0 ? [-0.2, 0, 0.2] : [0];
    for (const off of angles) {
      if (activeBulletsOf(t.id) >= cap) break;
      const a = t.angle + off;
      const bx = t.x + Math.cos(a) * 28;
      const by = t.y + Math.sin(a) * 28;
      G.bullets.push({
        x: bx, y: by,
        vx: Math.cos(a) * 480,
        vy: Math.sin(a) * 480,
        owner: t.id,
        age: 0,
        bounces: 0,
        r: 4.4,
        dead: false
      });
      t.shots += 1;
    }
    // 炮口火光
    spawnParticles(t.x + Math.cos(t.angle) * 30, t.y + Math.sin(t.angle) * 30, '#ffd88a', 6, 120, 0.22);
    G.shake = Math.max(G.shake, 2);
    Audio().shoot();
  }

  function dropMine(t) {
    if (!t.alive || t.mineCd > 0) return;
    const own = G.mines.filter((m) => !m.dead && m.owner === t.id).length;
    if (own >= 3) return;
    t.mineCd = 2.2;
    const mx = t.x - Math.cos(t.angle) * 24;
    const my = t.y - Math.sin(t.angle) * 24;
    if (T.blockedCircle(G.walls, GW, GH, TS, mx, my, 8)) return;
    G.mines.push({ x: mx, y: my, owner: t.id, arm: 0, life: 16, fuse: -1, dead: false, beepAt: 0 });
    Audio().mineDrop();
  }

  function spawnParticles(x, y, color, n, spd, life) {
    for (let i = 0; i < n; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const s = (0.2 + Math.random() * 0.8) * spd;
      G.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, t: 0, life: life * (0.6 + Math.random() * 0.6), color, r: 1.5 + Math.random() * 2.8 });
    }
  }

  function addRing(x, y, maxR, color, life) {
    G.rings.push({ x, y, maxR, color, t: 0, life: life || 0.5 });
  }

  function addText(x, y, text, color) {
    G.texts.push({ x, y, text, color, t: 0, life: 1.2 });
  }

  function damageTank(t, attackerId, cause) {
    if (!t.alive || t.invuln > 0) return false;
    if (t.shield > 0) {
      t.shield = 0;
      t.shieldTime = 0;
      t.invuln = 1.0;
      addRing(t.x, t.y, 64, '#5cf2e2', 0.45);
      spawnParticles(t.x, t.y, '#5cf2e2', 20, 220, 0.5);
      addText(t.x, t.y - 28, '护盾抵挡', '#5cf2e2');
      Audio().shield();
      return false;
    }
    t.alive = false;
    t.deaths += 1;
    t.shield = 0;
    t.rapidTime = 0;
    t.tripleTime = 0;
    t.speedTime = 0;
    G.shake = Math.max(G.shake, 12);
    addRing(t.x, t.y, 105, t.color, 0.65);
    spawnParticles(t.x, t.y, t.color, 34, 280, 0.8);
    spawnParticles(t.x, t.y, '#ffcf70', 18, 200, 0.6);
    Audio().explode(true);

    if (attackerId && attackerId !== t.id) {
      const killer = G.tanks.find((k) => k.id === attackerId);
      if (killer) {
        killer.kills += 1;
        killer.roundKills += 1;
        killer.hits += 1;
        addFeed(`${killer.name} ${cause === 'mine' ? '用地雷炸毁' : '击毁'}了 ${t.name}（${killer.roundKills} 杀）`);
        addText(t.x, t.y - 24, `KO by ${killer.label}`, killer.color);
      }
    } else {
      t.selfKills += 1;
      addFeed(`${t.name} ${cause === 'mine' ? '踩到了自己的地雷' : '被自己的弹跳炮弹命中'}！`);
      addText(t.x, t.y - 24, '自伤！', '#ff6b4a');
    }
    return true;
  }

  function explodeAt(x, y, radius, ownerId, cause) {
    addRing(x, y, radius * 1.25, '#ff9b52', 0.55);
    spawnParticles(x, y, '#ff8a3d', 32, 260, 0.65);
    G.shake = Math.max(G.shake, 9);
    Audio().explode(false);
    for (const t of G.tanks) {
      if (!t.alive) continue;
      if (Math.hypot(t.x - x, t.y - y) <= radius) damageTank(t, ownerId, cause || 'mine');
    }
    for (const m of G.mines) {
      if (!m.dead && Math.hypot(m.x - x, m.y - y) < radius) {
        if (m.fuse < 0 || m.fuse > 0.12) m.fuse = 0.12;
      }
    }
  }

  function moveTank(t, act, dt) {
    if (!t.alive) return;
    const turnSpeed = t.speedTime > 0 ? 3.05 : 2.75;
    t.angle = T.normAngle(t.angle + act.turn * turnSpeed * dt);

    let speed = act.move >= 0 ? act.move * 162 : act.move * 112;
    if (t.speedTime > 0) speed *= 1.32;

    const steps = 3;
    for (let i = 0; i < steps; i += 1) {
      const dx = Math.cos(t.angle) * speed * (dt / steps);
      const dy = Math.sin(t.angle) * speed * (dt / steps);
      const nx = t.x + dx;
      if (!T.blockedCircle(G.walls, GW, GH, TS, nx, t.y, TANK_R)) t.x = nx;
      const ny = t.y + dy;
      if (!T.blockedCircle(G.walls, GW, GH, TS, t.x, ny, TANK_R)) t.y = ny;
    }

    // 坦克之间不重叠
    for (const o of G.tanks) {
      if (o === t || !o.alive) continue;
      const dx = t.x - o.x;
      const dy = t.y - o.y;
      const d = Math.hypot(dx, dy);
      const minD = TANK_R * 2 + 2;
      if (d > 0.01 && d < minD) {
        const push = (minD - d) * 0.5;
        t.x += (dx / d) * push;
        t.y += (dy / d) * push;
      }
    }
  }

  function applyActionToTank(t, act, dt) {
    if (!act) return;
    t.cooldown = Math.max(0, t.cooldown - dt);
    t.mineCd = Math.max(0, t.mineCd - dt);
    t.invuln = Math.max(0, t.invuln - dt);
    if (t.shieldTime > 0) {
      t.shieldTime = Math.max(0, t.shieldTime - dt);
      if (t.shieldTime === 0) t.shield = 0;
    }
    t.rapidTime = Math.max(0, t.rapidTime - dt);
    t.tripleTime = Math.max(0, t.tripleTime - dt);
    t.speedTime = Math.max(0, t.speedTime - dt);
    t.ammo = Math.max(0, (t.rapidTime > 0 ? 8 : 5) - activeBulletsOf(t.id));

    moveTank(t, act, dt);
    if (act.fire) fireTank(t);
    if (act.mine) dropMine(t);
  }

  /* ---------------- 内置 / LLM 驱动 ---------------- */
  function botActionFor(t) {
    return T.computeBotAction({
      walls: G.walls,
      gw: GW,
      gh: GH,
      tileSize: TS,
      self: t,
      enemies: G.tanks,
      bullets: G.bullets,
      mines: G.mines,
      pickups: G.pickups,
      personality: t.personality,
      directive: t.llmDirective
    });
  }

  function buildAsciiLocal() {
    const grid = G.walls.map((row) => row.map((w) => (w ? '#' : '.')));
    const put = (x, y, ch) => {
      const tx = Math.floor(x / TS);
      const ty = Math.floor(y / TS);
      if (ty >= 0 && ty < GH && tx >= 0 && tx < GW && grid[ty][tx] !== '#') grid[ty][tx] = ch;
    };
    G.pickups.forEach((p) => put(p.x, p.y, '+'));
    G.mines.forEach((m) => put(m.x, m.y, 'o'));
    G.bullets.forEach((b) => put(b.x, b.y, '*'));
    G.tanks.forEach((t) => {
      if (!t.alive) return;
      put(t.x, t.y, t.slot === 'human' ? 'Y' : t.slot === 'doubao' ? 'D' : t.slot === 'workbuddy' ? 'W' : 'A');
    });
    return grid.map((r) => r.join('')).join('\n');
  }

  async function callViaBridgeProxy(body) {
    const r = await fetch(bridge.url + '/api/llm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: llm.url, apiKey: llm.key, ...body }),
      signal: AbortSignal.timeout(24000)
    });
    const j = await r.json();
    if (!j.ok) throw new Error((j.data && j.data.error && j.data.error.message) ? j.data.error.message : 'API 返回 ' + (j.status || r.status));
    return extractContent(j.data);
  }

  async function callLlm(messages) {
    if (!llm.url || !llm.model) throw new Error('请先填写 API 地址和模型/接入点 ID');
    if (!llm.key) throw new Error('请先填写 API Key');
    const body = { model: llm.model, messages, temperature: 0.25, max_tokens: 220 };

    if (bridge.enabled && bridge.online) return callViaBridgeProxy(body);

    try {
      const r = await fetch(llm.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + llm.key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(16000)
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((j.error && j.error.message) ? j.error.message : 'HTTP ' + r.status);
      return extractContent(j);
    } catch (err) {
      // 浏览器直连遇到 CORS/网络拦截时，自动尝试本机 Agent 桥代理转发
      try {
        return await callViaBridgeProxy(body);
      } catch (proxyErr) {
        if (err instanceof TypeError) throw new Error('跨域拦截，且本机桥代理不可用（请运行 node bridge/server.js）');
        throw err;
      }
    }
  }

  function extractContent(data) {
    if (data && data.choices && data.choices[0] && data.choices[0].message) {
      return String(data.choices[0].message.content || '');
    }
    if (typeof data === 'string') return data;
    throw new Error('响应中没有 choices[0].message.content');
  }

  function llmActiveFor(slot) {
    if (slot === 'doubao') return llm.enabledDoubao;
    if (slot === 'workbuddy') return llm.enabledWb;
    return false;
  }

  function tickLlm(t) {
    if (G.phase !== 'playing' || G.paused || !t.alive) return;
    const now = performance.now();
    if (t.llmPending || now - t.llmLast < llm.interval) return;
    t.llmPending = true;
    t.llmLast = now;

    const others = G.tanks.filter((x) => x.id !== t.id && x.alive).map((e) => ({ id: e.slot, name: e.label, x: Math.round(e.x), y: Math.round(e.y), shield: !!e.shield }));
    const stateMsg = [
      `你是坦克动荡迷宫对战中的坦克【${t.name}】。格子坐标范围 x:0..${W}, y:0..${H}，墙为 #。`,
      `你当前位置(${Math.round(t.x)},${Math.round(t.y)})，朝向角 ${t.angle.toFixed(2)} 弧度，存活敌人：${JSON.stringify(others)}`,
      `拾取物 ${G.pickups.length} 个，地雷 ${G.mines.length} 颗，弹道上飞行子弹 ${G.bullets.length} 颗。`,
      '地图（Y人类 D豆包 W是WB A外援，*子弹 o地雷 +道具）：\n' + buildAsciiLocal(),
      '请只输出一行 JSON，不要多余解释：{"tactic":"attack|flank|collect|defend|retreat" 之一, "target":"敌方id或null", "reason":"8字以内中文战术意图"}'
    ].join('\n');

    callLlm([
      { role: 'system', content: '你是顶级坦克战术指挥官，擅长弹道弹射和走位，只输出严格 JSON。' },
      { role: 'user', content: stateMsg }
    ]).then((text) => {
      const m = text.match(/\{[\s\S]*\}/);
      if (!m) throw new Error('模型未返回 JSON');
      const obj = JSON.parse(m[0]);
      const allowed = ['attack', 'hunt', 'flank', 'collect', 'farm', 'defend', 'retreat'];
      const tactic = allowed.includes(obj.tactic) ? obj.tactic : 'attack';
      const targetId = obj.target && obj.target !== 'null' ? obj.target : null;
      const reason = String(obj.reason || tactic).slice(0, 14);
      const changed = !t.llmDirective || t.llmDirective.tactic !== tactic || t.llmDirective.targetId !== targetId;
      t.llmDirective = { tactic, targetId, reason };
      t.thought = reason;
      if (changed) {
        Audio().llm();
        addFeed(`[LLM·${t.label}] ${reason}（${tactic}）`);
      }
    }).catch((err) => {
      t.llmDirective = null;
      if (performance.now() - t.llmWarnAt > 15000) {
        t.llmWarnAt = performance.now();
        addFeed(`[LLM·${t.label}] 调用失败已降级本地 AI：${err.message.slice(0, 40)}`);
      }
      t.llmLast = performance.now() - llm.interval + 2600;
    }).finally(() => {
      t.llmPending = false;
    });
  }

  /* ---------------- Agent 桥同步 ---------------- */
  function makeSnapshot() {
    return {
      phase: G.phase,
      round: G.round,
      roundTimeLeft: G.roundTime,
      targetWins: G.targetWins,
      walls: G.walls,
      gw: GW,
      gh: GH,
      tileSize: TS,
      tanks: G.tanks.map((t) => ({
        id: t.id, slot: t.slot, name: t.name,
        x: Math.round(t.x * 10) / 10, y: Math.round(t.y * 10) / 10,
        angle: Math.round(t.angle * 1000) / 1000,
        alive: t.alive, ammo: t.ammo, cooldown: Math.round(t.cooldown * 100) / 100,
        mineReady: t.mineCd <= 0, shield: t.shield > 0, wins: t.wins, kills: t.kills
      })),
      bullets: G.bullets.filter((b) => !b.dead).map((b) => ({ x: Math.round(b.x), y: Math.round(b.y), vx: Math.round(b.vx), vy: Math.round(b.vy), owner: b.owner })),
      mines: G.mines.filter((m) => !m.dead).map((m) => ({ x: Math.round(m.x), y: Math.round(m.y), armed: m.arm > 1.1, owner: m.owner })),
      pickups: G.pickups.map((p) => ({ type: p.type, x: Math.round(p.x), y: Math.round(p.y) }))
    };
  }

  async function bridgeSyncOnce() {
    if (!bridge.enabled) return;
    try {
      const r = await fetch(bridge.url + '/api/browser/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot: makeSnapshot() }),
        signal: AbortSignal.timeout(1400)
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const wasOnline = bridge.online;
      bridge.online = true;
      bridge.everConnected = true;
      bridge.agents = j.agents || [];
      bridge.bySlot = {};
      bridge.agents.forEach((a) => { bridge.bySlot[a.slot] = a; });
      if (!wasOnline) {
        addFeed('本地 Agent 桥已连接，等待外部 Agent 指令...');
        updateBridgeUI();
      }
    } catch (e) {
      if (bridge.online) addFeed('本地 Agent 桥连接中断，AI 暂时代管接管位。');
      bridge.online = false;
      bridge.agents = [];
      bridge.bySlot = {};
      updateBridgeUI();
    }
    if (bridge.enabled) updateBridgeUI();
  }

  function setBridgeEnabled(on) {
    bridge.enabled = on;
    if (bridge.timer) { clearInterval(bridge.timer); bridge.timer = null; }
    if (on) {
      bridge.url = ($('bridgeUrlInput').value || bridge.url).replace(/\/$/, '');
      bridge.url = bridge.url || 'http://127.0.0.1:8787';
      try { localStorage.setItem('wy-tank-bridge-url', bridge.url); } catch (e) { /* 忽略 */ }
      bridgeSyncOnce();
      bridge.timer = setInterval(bridgeSyncOnce, 160);
    } else {
      bridge.online = false;
      bridge.agents = [];
      bridge.bySlot = {};
    }
    updateBridgeUI();
  }

  function externalActionFor(t) {
    const a = bridge.bySlot[t.slot];
    if (!a || a.ageMs > 3200) return null;
    const act = a.action || {};
    return {
      move: Number(act.move) || 0,
      turn: Number(act.turn) || 0,
      fire: !!act.fire,
      mine: !!act.mine
    };
  }

  function updateBridgeUI() {
    const dot = $('bridgeDot');
    const txt = $('bridgeBtnText');
    const status = $('bridgeStatusText');
    const toggleBtn = $('toggleBridgeBtn');
    const isLive = bridge.enabled && bridge.online;

    if (dot) dot.classList.toggle('on', isLive);
    if (txt) txt.textContent = isLive ? `Agent 桥 · 已连接 (${bridge.agents.length})` : (bridge.enabled ? 'Agent 桥 · 连接中' : 'Agent 桥 · 未连接');
    if (status) {
      status.textContent = isLive
        ? `状态：已连接 ${bridge.url}，画面同步中。外部 Agent 最近动作在 3 秒内会自动接管对应槽位。`
        : (bridge.enabled ? '状态：正在尝试连接桥（若浏览器弹出「本地网络访问」权限请点击「允许」；或运行 node bridge/server.js）…' : '状态：未连接（不连接桥也可以正常玩内置 AI 或大模型 API 模式）');
    }
    if (toggleBtn) toggleBtn.textContent = bridge.enabled ? '断开本地 Agent 桥' : '连接本地 Agent 桥';

    const hintBox = $('bridgeHintBox');
    if (hintBox) {
      hintBox.hidden = !(bridge.enabled && !bridge.online);
      const playLink = $('openLocalPlayLink');
      if (playLink) playLink.href = bridge.url + '/play?autoconnect=1';
    }

    const box = $('bridgeAgentsBox');
    if (box) {
      if (bridge.agents.length) {
        box.innerHTML = bridge.agents.map((a) => {
          const slotName = (SLOT_META[a.slot] || {}).label || a.slot;
          const ago = a.ageMs > 3000 ? `动作静默 ${(a.ageMs / 1000).toFixed(1)}s（AI 代管）` : '实时控制中';
          return `<div class="agent-row"><span><b style="color:var(--cyan)">${escapeHtml(a.name)}</b> → 槽位 ${slotName}</span><span>${ago}</span></div>`;
        }).join('');
      } else {
        box.innerHTML = `<p class="empty-tip">${isLive ? '桥已连接，还没有外部 Agent 接入。可启动脚本或粘贴提示词给豆包/WorkBuddy。' : '暂未检测到外部 Agent。接入后，对应名字的槽位会被自动接管。'}</p>`;
      }
    }
    refreshDriverStatusText();
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function refreshDriverStatusText() {
    const labelFor = (slot, elId) => {
      const el = $(elId);
      if (!el) return;
      const ag = bridge.bySlot[slot];
      if (driverMode[slot] !== 'llm' && driverMode[slot] !== 'ai' && ag && ag.ageMs < 3200) {
        el.textContent = `外部 Agent 接管中：${ag.name}`;
        return;
      }
      if (driverMode[slot] === 'bridge') el.textContent = '等待外部 Agent 接入（当前内置 AI 保底）';
      else if (llmActiveFor(slot)) el.textContent = `大模型 API 实时决策（模型：${llm.model || '未填'}）`;
      else if (driverMode[slot] === 'ai') el.textContent = '内置战术 AI（固定）';
      else el.textContent = '自动：内置战术 AI（外部 Agent 接入时自动接管）';
    };
    labelFor('doubao', 'doubaoModeText');
    labelFor('workbuddy', 'wbModeText');
  }

  /* ---------------- 回合与比赛 ---------------- */
  function startMatch() {
    G.targetWins = Number($('targetWinsSel').value) || 5;
    const lineup = LINEUP[G.mode] || LINEUP.duel;
    G.tanks = lineup.map(makeTank);
    G.round = 0;
    G.paused = false;
    $('pauseMask').hidden = true;
    $('lobbyModal').hidden = true;
    $('resultModal').hidden = true;
    $('bridgeModal').hidden = true;
    $('llmModal').hidden = true;
    $('matchInfo').textContent = `目标 ${G.targetWins} 胜`;
    addFeed(`—— 新比赛开始：${lineup.map((s) => SLOT_META[s].label).join(' vs ')}，目标 ${G.targetWins} 胜 ——`);
    startRound();
    renderScoreboard();
  }

  function startRound() {
    $('resultModal').hidden = true;
    $('pauseMask').hidden = true;
    G.paused = false;
    G.walls = genMaze();
    G.bullets = [];
    G.mines = [];
    G.pickups = [];
    G.particles = [];
    G.rings = [];
    G.texts = [];
    G.round += 1;
    G.roundTime = ROUND_SECONDS;
    G.phase = 'countdown';
    G.countdownT = 2.6;
    G.lastBeep = 4;
    G.roundWinner = null;
    G.suddenT = 1.2;
    G.powerSpawnT = 4;

    const spawns = farthestSpawns(G.tanks.length);
    G.tanks.forEach((t, i) => {
      t.x = spawns[i].x;
      t.y = spawns[i].y;
      t.angle = Math.atan2(H / 2 - t.y, W / 2 - t.x);
      t.alive = true;
      t.roundKills = 0;
      t.cooldown = 0;
      t.mineCd = 0.6;
      t.shield = 0;
      t.shieldTime = 0;
      t.rapidTime = 0;
      t.tripleTime = 0;
      t.speedTime = 0;
      t.invuln = 1.2;
      t.ammo = 5;
      t.llmDirective = null;
      t.thought = '进入新迷宫';
    });
    setBanner('第 ' + G.round + ' 局', '迷宫已重排 · 准备战斗');
    renderScoreboard();
  }

  function setBanner(big, sub) {
    const b = $('centerBanner');
    const inner = $('bannerInner');
    if (!big) { b.hidden = true; return; }
    b.hidden = false;
    inner.innerHTML = `${escapeHtml(big)}${sub ? `<small>${escapeHtml(sub)}</small>` : ''}`;
  }

  function endRound(winner) {
    if (G.phase !== 'playing') return;
    G.phase = 'roundend';
    G.roundWinner = winner;
    if (winner) {
      winner.wins += 1;
      Audio().win();
      addFeed(`★ 第 ${G.round} 局结束：${winner.name} 获胜（累计 ${winner.wins} 胜）`);
      setBanner(winner.name + ' 得分！', `本局胜场 ${winner.wins} / ${G.targetWins}`);
    } else {
      addFeed(`第 ${G.round} 局结束：无人生还，平局`);
      setBanner('同归于尽', '本局平局 · 下一局重开');
    }
    G.matchDecided = !!(winner && winner.wins >= G.targetWins);
    G.roundEndT = G.matchDecided ? 1.5 : 3.0;
    renderScoreboard();
  }

  function endMatch() {
    G.phase = 'matchend';
    setBanner(null);
    const ranked = [...G.tanks].sort((a, b) => b.wins - a.wins || b.kills - a.kills);
    const champ = ranked[0];
    $('resultTitle').textContent = `${champ.name} 夺冠！`;
    $('resultTitle').style.color = champ.color;
    $('resultSub').textContent = `历时 ${G.round} 局，冠军以 ${champ.wins} 胜（总击杀 ${champ.kills}）赢下本场大乱斗。`;
    const table = $('resultTable');
    table.innerHTML = ranked.map((t, i) =>
      `<div class="rt-row" style="--c:${t.color}"><b>#${i + 1}</b><b>${t.name}</b><span class="num">${t.wins} 胜</span><span class="num">${t.kills} 杀</span><span class="num">${t.selfKills} 自伤</span></div>`
    ).join('');
    $('resultModal').hidden = false;
    renderScoreboard();
  }

  function togglePause(force) {
    if (G.phase === 'lobby' || G.phase === 'matchend') return;
    G.paused = force !== undefined ? force : !G.paused;
    $('pauseMask').hidden = !G.paused;
  }

  /* ---------------- 每帧更新 ---------------- */
  function update(dt) {
    G.time += dt;
    G.shake = Math.max(0, G.shake - dt * 30);
    updateEffects(dt);

    if (G.paused) return;

    if (G.phase === 'lobby' || G.phase === 'matchend') return;

    if (G.phase === 'countdown') {
      G.countdownT -= dt;
      const num = Math.ceil(G.countdownT);
      if (num < G.lastBeep && num >= 1) {
        G.lastBeep = num;
        Audio().count(false);
        setBanner(String(num), '坦克装填完毕 · 注意墙面弹射');
      }
      if (G.countdownT <= 0) {
        G.phase = 'playing';
        Audio().count(true);
        setBanner('开战！', null);
        setTimeout(() => { if (G.phase === 'playing') setBanner(null); }, 700);
      }
      return;
    }

    if (G.phase === 'roundend') {
      G.roundEndT -= dt;
      if (G.roundEndT <= 0) {
        if (G.matchDecided) endMatch();
        else startRound();
      }
      return;
    }

    // playing
    G.roundTime -= dt;
    const minuteLeft = Math.ceil(G.roundTime);
    if (minuteLeft <= 10 && minuteLeft > 0 && Math.floor(G.roundTime + dt) !== minuteLeft) {
      // 最后 10 秒提示音
    }

    // 驱动每个坦克
    G.tanks.forEach((t) => {
      t.cooldown = Math.max(0, t.cooldown - dt);
      t.mineCd = Math.max(0, t.mineCd - dt);
      t.invuln = Math.max(0, t.invuln - dt);
      if (t.shieldTime > 0) {
        t.shieldTime = Math.max(0, t.shieldTime - dt);
        if (t.shieldTime === 0) t.shield = 0;
      }
      t.rapidTime = Math.max(0, t.rapidTime - dt);
      t.tripleTime = Math.max(0, t.tripleTime - dt);
      t.speedTime = Math.max(0, t.speedTime - dt);
      t.ammo = Math.max(0, (t.rapidTime > 0 ? 8 : 5) - activeBulletsOf(t.id));

      if (!t.alive) return;
      if (G.phase !== 'playing') return;

      if (t.slot === 'human') {
        t.driverLabel = '玩家';
        t.thought = '人类操控';
        applyActionToTank(t, playerAction(), dt);
        return;
      }

      // AI 槽位：外部 Agent 优先（auto / bridge 模式），其次 LLM，最后内置 AI
      const ext = driverMode[t.slot] !== 'llm' && driverMode[t.slot] !== 'ai' ? externalActionFor(t) : null;
      if (ext) {
        t.driverLabel = '外部Agent';
        const ag = bridge.bySlot[t.slot];
        t.thought = '由 ' + (ag ? ag.name : '外部Agent') + ' 驾驶';
        applyActionToTank(t, ext, dt);
        return;
      }

      const useLlm = (driverMode[t.slot] === 'llm' || driverMode[t.slot] === 'auto') && llmActiveFor(t.slot);
      if (useLlm) {
        t.driverLabel = 'LLM·决策';
        tickLlm(t);
        const act = botActionFor(t);
        if (!t.llmDirective) t.thought = t.llmPending ? '请求大模型中…' : '本地 AI 补位';
        applyActionToTank(t, act, dt);
        return;
      }

      t.driverLabel = '内置AI';
      const act = botActionFor(t);
      if (G.time - t.thoughtAt > 1.6) {
        t.thoughtAt = G.time;
        t.thought = act.tag;
      }
      applyActionToTank(t, act, dt);
    });

    if (G.phase !== 'playing') return;
    updateBullets(dt);
    updateMines(dt);
    updatePickups(dt);

    // 空投惩罚（最后 15 秒防止对峙拖时间）
    if (G.roundTime < 15) {
      G.suddenT -= dt;
      if (G.suddenT <= 0) {
        G.suddenT = 1.1;
        const pos = randomFloorPos();
        G.mines.push({ x: pos.x, y: pos.y, owner: null, arm: 1.2, life: 8, fuse: 1.4, dead: false, beepAt: 0, airdrop: true });
        addRing(pos.x, pos.y, 64, '#ff6b4a', 0.7);
      }
    }

    const alive = G.tanks.filter((t) => t.alive);
    if (alive.length <= 1) {
      endRound(alive[0] || null);
      return;
    }
    if (G.roundTime <= 0) {
      // 时间到：本局击杀最高且存活者获胜
      let best = alive[0] || null;
      alive.forEach((t) => { if (t.roundKills > (best ? best.roundKills : 0)) best = t; });
      endRound(best);
      return;
    }

    if (Math.floor(G.time * 4) !== Math.floor((G.time - dt) * 4)) renderScoreboard();
  }

  function updateBullets(dt) {
    for (const b of G.bullets) {
      if (b.dead) continue;
      b.age += dt;
      const dist = 480 * dt;
      const steps = Math.max(1, Math.ceil(dist / 5));
      const sdt = dt / steps;
      for (let i = 0; i < steps; i += 1) {
        const nx = b.x + b.vx * sdt;
        if (T.blockedCircle(G.walls, GW, GH, TS, nx, b.y, b.r)) {
          b.vx = -b.vx;
          b.bounces += 1;
          spawnParticles(b.x, b.y, '#baf8f0', 4, 90, 0.2);
          Audio().bounce();
        } else b.x = nx;

        const ny = b.y + b.vy * sdt;
        if (T.blockedCircle(G.walls, GW, GH, TS, b.x, ny, b.r)) {
          b.vy = -b.vy;
          b.bounces += 1;
          spawnParticles(b.x, b.y, '#baf8f0', 4, 90, 0.2);
          Audio().bounce();
        } else b.y = ny;

        if (b.bounces > 4) { b.dead = true; spawnParticles(b.x, b.y, '#baf8f0', 8, 120, 0.25); break; }

        // 命中地雷
        for (const m of G.mines) {
          if (!m.dead && Math.hypot(m.x - b.x, m.y - b.y) < 13) {
            m.dead = true;
            b.dead = true;
            explodeAt(m.x, m.y, 88, m.owner, 'mine');
            break;
          }
        }
        if (b.dead) break;

        // 命中坦克
        for (const t of G.tanks) {
          if (!t.alive) continue;
          if (t.id === b.owner && b.age < 0.38) continue;
          if (Math.hypot(t.x - b.x, t.y - b.y) < TANK_R + b.r) {
            b.dead = true;
            damageTank(t, b.owner, 'bullet');
            break;
          }
        }
        if (b.dead) break;
      }
    }

    // 子弹对撞抵消
    for (let i = 0; i < G.bullets.length; i += 1) {
      const a = G.bullets[i];
      if (a.dead) continue;
      for (let j = i + 1; j < G.bullets.length; j += 1) {
        const b = G.bullets[j];
        if (b.dead || a.owner === b.owner) continue;
        if (Math.hypot(a.x - b.x, a.y - b.y) < 10) {
          a.dead = true;
          b.dead = true;
          spawnParticles(a.x, a.y, '#ffffff', 6, 100, 0.2);
          break;
        }
      }
    }

    G.bullets = G.bullets.filter((b) => !b.dead);
  }

  function updateMines(dt) {
    let beepPlayed = false;
    for (const m of G.mines) {
      if (m.dead) continue;
      m.arm += dt;
      m.life -= dt;

      if (m.fuse >= 0) {
        m.fuse -= dt;
        if (m.fuse <= 0) {
          m.dead = true;
          explodeAt(m.x, m.y, 88, m.owner, 'mine');
          continue;
        }
      } else if (m.arm > 1.1) {
        // 敌人接近触发
        for (const t of G.tanks) {
          if (!t.alive) continue;
          const d = Math.hypot(t.x - m.x, t.y - m.y);
          if (d < 54) { m.fuse = 0.28; break; }
          if (d < 130 && G.time - m.beepAt > (d < 85 ? 0.16 : 0.34)) {
            m.beepAt = G.time;
            if (!beepPlayed) { Audio().mineBeep(d < 85); beepPlayed = true; }
          }
        }
      }

      if (m.life <= 0 && !m.dead) {
        m.dead = true;
        explodeAt(m.x, m.y, 88, m.owner, 'mine');
      }
    }
    G.mines = G.mines.filter((m) => !m.dead);
  }

  const PICKUP_TYPES = [
    { type: 'shield', label: '盾', color: '#5cf2e2' },
    { type: 'rapid', label: '速', color: '#ff6b4a' },
    { type: 'triple', label: '叁', color: '#f4d48c' },
    { type: 'speed', label: '疾', color: '#a8f26d' }
  ];

  function updatePickups(dt) {
    G.powerSpawnT -= dt;
    if (G.powerSpawnT <= 0) {
      G.powerSpawnT = 7;
      if (G.pickups.length < 4) {
        const pos = randomFloorPos();
        const meta = PICKUP_TYPES[Math.floor(Math.random() * PICKUP_TYPES.length)];
        G.pickups.push({ ...meta, x: pos.x, y: pos.y, t: 0 });
      }
    }
    for (let i = G.pickups.length - 1; i >= 0; i -= 1) {
      const p = G.pickups[i];
      p.t += dt;
      for (const t of G.tanks) {
        if (!t.alive) continue;
        if (Math.hypot(t.x - p.x, t.y - p.y) < 28) {
          if (p.type === 'shield') { t.shield = 1; t.shieldTime = 14; }
          if (p.type === 'rapid') t.rapidTime = 12;
          if (p.type === 'triple') t.tripleTime = 12;
          if (p.type === 'speed') t.speedTime = 12;
          addText(t.x, t.y - 30, p.label + ' 强化!', p.color);
          addRing(t.x, t.y, 46, p.color, 0.4);
          Audio().pickup();
          G.pickups.splice(i, 1);
          break;
        }
      }
    }
  }

  function updateEffects(dt) {
    for (const p of G.particles) {
      p.t += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
    }
    G.particles = G.particles.filter((p) => p.t < p.life);
    for (const r of G.rings) r.t += dt;
    G.rings = G.rings.filter((r) => r.t < r.life);
    for (const t of G.texts) { t.t += dt; t.y -= 26 * dt; }
    G.texts = G.texts.filter((t) => t.t < t.life);
  }

  /* ---------------- 渲染 ---------------- */
  function drawRoundedRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }

  function render() {
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#05141e';
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    if (G.shake > 0.3) ctx.translate((Math.random() - 0.5) * G.shake, (Math.random() - 0.5) * G.shake);

    // 地面细网格
    ctx.strokeStyle = 'rgba(92,242,226,0.045)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 26) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = 0; y <= H; y += 26) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }

    drawPickups();
    drawMines();
    drawWalls();
    drawRings();
    G.tanks.forEach(drawTank);
    drawBullets();
    drawParticles();
    drawTexts();
    drawHudStrip();

    ctx.restore();
    ctx.restore();
  }

  function drawWalls() {
    for (let ty = 0; ty < GH; ty += 1) {
      for (let tx = 0; tx < GW; tx += 1) {
        if (G.walls[ty][tx] !== 1) continue;
        const x = tx * TS;
        const y = ty * TS;
        // 投影
        ctx.fillStyle = 'rgba(0,0,0,0.42)';
        ctx.fillRect(x + 4, y + 5, TS, TS);
        // 主体
        const grad = ctx.createLinearGradient(x, y, x + TS, y + TS);
        grad.addColorStop(0, '#175060');
        grad.addColorStop(1, '#0d3442');
        ctx.fillStyle = grad;
        ctx.fillRect(x, y, TS, TS);
        // 内亮边
        ctx.strokeStyle = 'rgba(125,245,236,0.38)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x + 2, y + 2, TS - 4, TS - 4);
        // 高光顶边
        ctx.fillStyle = 'rgba(160,255,246,0.18)';
        ctx.fillRect(x + 3, y + 3, TS - 6, 3);
      }
    }
  }

  function drawTank(t) {
    if (!t.alive) return;
    ctx.save();
    ctx.translate(t.x, t.y);
    if (t.invuln > 0 && Math.sin(G.time * 30) > 0.2) ctx.globalAlpha = 0.55;

    // 底盘光晕
    const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 36);
    glow.addColorStop(0, hexA(t.color, 0.25));
    glow.addColorStop(1, hexA(t.color, 0));
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(0, 0, 36, 0, Math.PI * 2); ctx.fill();

    ctx.rotate(t.angle);

    // 履带
    ctx.fillStyle = '#06171f';
    drawRoundedRect(-19, -18, 38, 8, 2); ctx.fill();
    drawRoundedRect(-19, 10, 38, 8, 2); ctx.fill();
    ctx.strokeStyle = 'rgba(140,220,225,0.35)';
    ctx.lineWidth = 1;
    for (let x = -15; x <= 15; x += 6) {
      ctx.beginPath(); ctx.moveTo(x, -17); ctx.lineTo(x, -11); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x, 11); ctx.lineTo(x, 17); ctx.stroke();
    }

    // 炮管
    ctx.fillStyle = '#dffaf8';
    drawRoundedRect(4, -3.5, 26, 7, 2); ctx.fill();
    ctx.fillStyle = t.color;
    ctx.fillRect(26, -3.5, 4, 7);

    // 车体
    const bodyGrad = ctx.createLinearGradient(-17, -14, 17, 14);
    bodyGrad.addColorStop(0, t.color);
    bodyGrad.addColorStop(1, hexA(t.color, 0.55));
    ctx.fillStyle = bodyGrad;
    drawRoundedRect(-17, -12, 34, 24, 5); ctx.fill();
    ctx.strokeStyle = '#eaffff';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // 炮塔
    ctx.fillStyle = '#0b2a34';
    ctx.beginPath(); ctx.arc(-1, 0, 9.5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = t.color;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // 护盾
    if (t.shield > 0) {
      ctx.rotate(-t.angle);
      ctx.strokeStyle = 'rgba(92,242,226,0.85)';
      ctx.setLineDash([8, 6]);
      ctx.lineDashOffset = -G.time * 30;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, 27, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.rotate(t.angle);
    }

    ctx.restore();

    // 标签
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = '700 12px "PingFang SC", "Microsoft YaHei", sans-serif';
    const tagW = Math.max(54, ctx.measureText(t.label + ' · ' + t.driverLabel).width + 14);
    const tx = Math.max(8, Math.min(W - tagW - 8, t.x - tagW / 2));
    const ty = t.y < 76 ? t.y + 22 : t.y - 46;
    ctx.fillStyle = 'rgba(2,12,18,0.82)';
    ctx.fillRect(tx, ty, tagW, 30);
    ctx.strokeStyle = hexA(t.color, 0.5);
    ctx.lineWidth = 1;
    ctx.strokeRect(tx, ty, tagW, 30);
    const tcx = tx + tagW / 2;
    ctx.fillStyle = t.color;
    ctx.fillText(t.label, tcx, ty + 13);
    ctx.font = '10px "Cascadia Mono", Consolas, monospace';
    ctx.fillStyle = t.driverLabel === '外部Agent' ? '#5cf2e2' : 'rgba(214,240,244,0.85)';
    ctx.fillText(t.driverLabel, tcx, ty + 25);
    ctx.restore();
  }

  function drawBullets() {
    for (const b of G.bullets) {
      const owner = G.tanks.find((t) => t.id === b.owner);
      const col = owner ? owner.color : '#5cf2e2';
      // 尾迹
      ctx.strokeStyle = hexA(col, 0.4);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(b.x - b.vx * 0.03, b.y - b.vy * 0.03);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      const g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, 14);
      g.addColorStop(0, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.35, col);
      g.addColorStop(1, hexA(col, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(b.x, b.y, 14, 0, Math.PI * 2); ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fill();
    }
  }

  function drawMines() {
    for (const m of G.mines) {
      ctx.save();
      ctx.translate(m.x, m.y);
      ctx.fillStyle = '#132c34';
      ctx.strokeStyle = m.arm < 1.1 ? '#5cf2e2' : '#ff6b4a';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

      const blinkFast = m.fuse >= 0;
      const on = blinkFast ? Math.sin(G.time * 50) > 0 : Math.sin(G.time * 8) > 0;
      ctx.fillStyle = on ? '#ff5a45' : 'rgba(255,90,69,0.25)';
      ctx.beginPath(); ctx.arc(0, 0, 3.5, 0, Math.PI * 2); ctx.fill();

      if (m.fuse >= 0 || (m.airdrop && m.life > 6)) {
        ctx.strokeStyle = 'rgba(255,90,69,0.5)';
        ctx.beginPath(); ctx.arc(0, 0, 20 + Math.sin(G.time * 20) * 5, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }
  }

  function drawPickups() {
    for (const p of G.pickups) {
      const bob = Math.sin(p.t * 4) * 3;
      ctx.save();
      ctx.translate(p.x, p.y + bob);
      const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 28);
      g.addColorStop(0, hexA(p.color, 0.32));
      g.addColorStop(1, hexA(p.color, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, 28, 0, Math.PI * 2); ctx.fill();

      ctx.fillStyle = 'rgba(5,22,30,0.92)';
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 2;
      drawRoundedRect(-13, -13, 26, 26, 6); ctx.fill(); ctx.stroke();
      ctx.fillStyle = p.color;
      ctx.font = '700 15px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.label, 0, 1);
      ctx.restore();
    }
    ctx.textBaseline = 'alphabetic';
  }

  function drawRings() {
    for (const r of G.rings) {
      const k = r.t / r.life;
      ctx.strokeStyle = hexA(r.color, (1 - k) * 0.8);
      ctx.lineWidth = 2.5 * (1 - k) + 1;
      ctx.beginPath(); ctx.arc(r.x, r.y, r.maxR * k, 0, Math.PI * 2); ctx.stroke();
    }
  }

  function drawParticles() {
    for (const p of G.particles) {
      const k = 1 - p.t / p.life;
      ctx.globalAlpha = Math.max(0, k);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r * k + 0.5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawTexts() {
    ctx.font = '700 14px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    for (const t of G.texts) {
      ctx.globalAlpha = Math.max(0, 1 - t.t / t.life);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
    }
    ctx.globalAlpha = 1;
  }

  function drawHudStrip() {
    // 顶部轻量状态条（画在画布内边缘）
    ctx.fillStyle = 'rgba(3,14,22,0.72)';
    ctx.fillRect(8, 8, 228, 28);
    ctx.fillStyle = '#8fe6d4';
    ctx.font = '12px "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'left';
    const timeStr = G.phase === 'playing' ? Math.ceil(G.roundTime) + 's' : '--';
    ctx.fillText(`ROUND ${G.round}   TIME ${timeStr}`, 16, 27);
  }

  function renderScoreboard() {
    const box = $('scoreboard');
    if (!box) return;
    box.innerHTML = G.tanks.map((t) => {
      const status = !t.alive ? '阵亡' : (t.shield ? '护盾✓' : (t.rapidTime > 0 ? '速射' : (t.tripleTime > 0 ? '三向' : (t.speedTime > 0 ? '加速' : '就绪'))));
      const cls = 'score-card' + (t.alive ? '' : ' dead');
      return `<div class="${cls}" style="--c:${t.color}">
        <div class="sc-top"><span class="sc-name">${t.name}</span><span class="sc-driver ${t.driverLabel === '外部Agent' ? 'ext' : ''}">${t.driverLabel}</span></div>
        <div class="sc-stats"><span class="sc-wins">${t.wins}<small>胜</small></span><span class="sc-kills">${t.kills} 击杀 · ${t.deaths} 阵亡</span><span class="sc-state">${status}</span></div>
        <div class="sc-thought">${t.slot === 'human' ? 'WASD / 方向键 + Space 开炮' : escapeHtml(t.thought || '')}</div>
      </div>`;
    }).join('');
  }

  function hexA(hex, a) {
    const h = hex.replace('#', '');
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${clamp(a, 0, 1).toFixed(3)})`;
  }

  function loop(now) {
    const dt = Math.min(0.04, Math.max(0.001, (now - G.lastTs) / 1000));
    G.lastTs = now;
    update(dt);
    render();
    requestAnimationFrame(loop);
  }

  /* ---------------- UI 绑定 ---------------- */
  function openModal(id) { const m = $(id); if (m) m.hidden = false; }
  function closeModal(id) { const m = $(id); if (m) m.hidden = true; }

  $('modeGrid').querySelectorAll('.mode-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      G.mode = btn.dataset.mode;
      $('modeGrid').querySelectorAll('.mode-card').forEach((b) => b.classList.toggle('is-active', b === btn));
      preparePreview();
      Audio().click();
    });
  });

  $('startMatchBtn').addEventListener('click', () => {
    Audio().click();
    startMatch();
  });
  $('lobbyCloseBtn').addEventListener('click', () => { Audio().click(); closeModal('lobbyModal'); });
  $('lobbyBtn').addEventListener('click', () => {
    Audio().click();
    openModal('lobbyModal');
  });
  $('resumeBtn').addEventListener('click', () => togglePause(false));
  $('pauseLobbyBtn').addEventListener('click', () => {
    $('pauseMask').hidden = true;
    G.paused = false;
    G.phase = 'lobby';
    setBanner(null);
    openModal('lobbyModal');
  });

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });

  $('bridgeBtn').addEventListener('click', () => { Audio().click(); updateBridgeUI(); openModal('bridgeModal'); });
  $('openBridgeFromLobby').addEventListener('click', () => { Audio().click(); updateBridgeUI(); openModal('bridgeModal'); });
  $('openLlmFromLobby').addEventListener('click', () => { Audio().click(); openModal('llmModal'); });
  $('llmBtn').addEventListener('click', () => { Audio().click(); syncLlmForm(); openModal('llmModal'); });

  $('toggleBridgeBtn').addEventListener('click', () => {
    Audio().click();
    setBridgeEnabled(!bridge.enabled);
  });

  $('grantBridgePermBtn').addEventListener('click', () => {
    Audio().click();
    if (!bridge.enabled) setBridgeEnabled(true);
    else bridgeSyncOnce();
  });

  $('bridgeStartGameBtn').addEventListener('click', () => {
    if (!bridge.enabled) setBridgeEnabled(true);
    G.mode = 'trio';
    $('modeGrid').querySelectorAll('.mode-card').forEach((b) => b.classList.toggle('is-active', b.dataset.mode === 'trio'));
    startMatch();
  });

  $('autoBridgeChk').addEventListener('change', (e) => {
    setBridgeEnabled(e.target.checked);
    try { localStorage.setItem('wy-tank-autobridge', e.target.checked ? '1' : '0'); } catch (err) { /* 忽略 */ }
  });

  $('soundBtn').addEventListener('click', () => {
    const on = window.TankAudio.toggle();
    $('soundBtn').textContent = on ? '音效 开' : '音效 关';
  });
  if (window.TankAudio && !window.TankAudio.enabled) $('soundBtn').textContent = '音效 关';

  // 提示词复制与命令复制
  async function copyText(text, tip) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(tip);
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); showToast(tip); } catch (err) { showToast('复制失败，请手动选择复制'); }
      ta.remove();
    }
  }

  $('copyPromptDoubao').addEventListener('click', () => copyText($('promptDoubao').textContent.trim(), '已复制「豆包工作」接入提示词，直接粘贴到它的对话框即可'));
  $('copyPromptWorkBuddy').addEventListener('click', () => copyText($('promptWorkBuddy').textContent.trim(), '已复制「WorkBuddy」接入提示词，直接粘贴到它的对话框即可'));
  document.querySelectorAll('[data-copy-cmd]').forEach((b) => {
    b.addEventListener('click', () => copyText(b.dataset.copyCmd, '已复制启动命令'));
  });

  // 大模型设置
  const PRESETS = {
    ark: { url: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions', hint: '火山方舟模型名填推理接入点 ID（形如 ep-xxxxxxxx）' },
    deepseek: { url: 'https://api.deepseek.com/chat/completions', hint: 'DeepSeek 模型名可填 deepseek-chat' },
    custom: { url: llm.url, hint: '任何 OpenAI 兼容 /chat/completions 接口均可' }
  };

  function syncLlmForm() {
    $('llmUrl').value = llm.url;
    $('llmModel').value = llm.model;
    $('llmKey').value = llm.key || sessionKeyMem;
    $('llmInterval').value = llm.interval;
    $('llmRemember').checked = llm.remember;
    $('llmForDoubao').checked = llm.enabledDoubao;
    $('llmForWb').checked = llm.enabledWb;
  }

  let sessionKeyMem = '';

  function readLlmForm() {
    llm.url = $('llmUrl').value.trim();
    llm.model = $('llmModel').value.trim();
    llm.key = $('llmKey').value.trim();
    sessionKeyMem = llm.key;
    llm.interval = clamp(Number($('llmInterval').value) || 2800, 1200, 10000);
    llm.remember = $('llmRemember').checked;
    llm.enabledDoubao = $('llmForDoubao').checked;
    llm.enabledWb = $('llmForWb').checked;
    try {
      const save = { url: llm.url, model: llm.model, interval: llm.interval, remember: llm.remember, enabledDoubao: llm.enabledDoubao, enabledWb: llm.enabledWb };
      if (llm.remember) save.key = llm.key;
      localStorage.setItem('wy-tank-llm', JSON.stringify(save));
    } catch (e) { /* 忽略 */ }
  }

  document.querySelectorAll('.preset-btn').forEach((b) => {
    b.addEventListener('click', () => {
      const p = PRESETS[b.dataset.preset];
      $('llmUrl').value = p.url;
      $('llmTestResult').textContent = p.hint;
      if (b.dataset.preset === 'deepseek' && !$('llmModel').value) $('llmModel').value = 'deepseek-chat';
    });
  });

  $('saveLlmBtn').addEventListener('click', () => {
    readLlmForm();
    driverMode.doubao = llm.enabledDoubao ? 'auto' : driverMode.doubao;
    refreshDriverStatusText();
    closeModal('llmModal');
    showToast(llm.enabledDoubao || llm.enabledWb ? '大模型决策已启用（开局后生效）' : '已保存接口配置');
    if (llm.enabledDoubao || llm.enabledWb) addFeed('大模型决策已挂载到指定槽位，开局后按决策间隔下发战术。');
  });

  $('clearLlmBtn').addEventListener('click', () => {
    llm.enabledDoubao = false;
    llm.enabledWb = false;
    try {
      const raw = localStorage.getItem('wy-tank-llm');
      if (raw) {
        const j = JSON.parse(raw);
        j.enabledDoubao = false; j.enabledWb = false;
        localStorage.setItem('wy-tank-llm', JSON.stringify(j));
      }
    } catch (e) { /* 忽略 */ }
    refreshDriverStatusText();
    closeModal('llmModal');
    showToast('已关闭大模型模式，回到内置/外部 Agent 控制');
  });

  $('testLlmBtn').addEventListener('click', async () => {
    readLlmForm();
    const out = $('llmTestResult');
    out.textContent = '正在测试调用大模型...';
    try {
      const text = await callLlm([
        { role: 'system', content: '只回复 OK' },
        { role: 'user', content: '回复 OK' }
      ]);
      out.textContent = '连通成功！模型返回：' + String(text).slice(0, 60);
      out.style.color = '#5cf2e2';
    } catch (e) {
      out.textContent = '调用失败：' + e.message + '（若是跨域拦截，请先运行并连接本地 Agent 桥代为转发）';
      out.style.color = '#ff8b6e';
    }
  });

  function loadSaved() {
    try {
      const u = localStorage.getItem('wy-tank-bridge-url');
      if (u) { bridge.url = u; $('bridgeUrlInput').value = u; }
      const raw = localStorage.getItem('wy-tank-llm');
      if (raw) {
        const j = JSON.parse(raw);
        llm.url = j.url || llm.url;
        llm.model = j.model || '';
        llm.interval = j.interval || 2800;
        llm.remember = !!j.remember;
        if (j.remember && j.key) llm.key = j.key;
        llm.enabledDoubao = !!j.enabledDoubao;
        llm.enabledWb = !!j.enabledWb;
      }
      if (localStorage.getItem('wy-tank-autobridge') === '1') {
        $('autoBridgeChk').checked = true;
        setBridgeEnabled(true);
      }
    } catch (e) { /* 忽略 */ }
  }

  $('rematchBtn').addEventListener('click', () => { Audio().click(); startMatch(); });
  $('resultLobbyBtn').addEventListener('click', () => { closeModal('resultModal'); openModal('lobbyModal'); });

  /* 初始化与 URL 参数 */
  loadSaved();
  preparePreview();
  refreshDriverStatusText();
  renderScoreboard();
  updateBridgeUI();
  requestAnimationFrame(loop);

  const params = new URLSearchParams(location.search);
  if (params.get('mode') && LINEUP[params.get('mode')]) {
    G.mode = params.get('mode');
    $('modeGrid').querySelectorAll('.mode-card').forEach((b) => b.classList.toggle('is-active', b.dataset.mode === G.mode));
    preparePreview();
  }
  if (location.pathname.indexOf('/play') === 0 && location.hostname !== 'yelevenwl.github.io') {
    // 由本地桥同源托管：桥地址即当前源，直接免授权自动连接
    bridge.url = location.origin;
    $('bridgeUrlInput').value = bridge.url;
    setBridgeEnabled(true);
  } else if (params.get('bridge') === '1') {
    setBridgeEnabled(true);
  }
  if (params.get('autostart') === '1') startMatch();

  // 测试钩子
  window.__tankGame = {
    G,
    start: (mode) => {
      if (mode) {
        G.mode = mode;
        $('modeGrid').querySelectorAll('.mode-card').forEach((b) => b.classList.toggle('is-active', b.dataset.mode === mode));
      }
      startMatch();
    },
    getState: () => ({
      phase: G.phase,
      paused: G.paused,
      round: G.round,
      roundTime: Math.round(G.roundTime * 10) / 10,
      mode: G.mode,
      tanks: G.tanks.map((t) => ({ id: t.id, slot: t.slot, name: t.name, x: Math.round(t.x), y: Math.round(t.y), angle: Math.round(t.angle * 100) / 100, alive: t.alive, wins: t.wins, kills: t.kills, driverLabel: t.driverLabel, thought: t.thought, llm: t.llmDirective })),
      bullets: G.bullets.length,
      mines: G.mines.length,
      pickups: G.pickups.length,
      bridgeOnline: bridge.online,
      bridgeAgents: bridge.agents.map((a) => ({ name: a.name, slot: a.slot, ageMs: a.ageMs }))
    }),
    setDriver: (slot, m) => { driverMode[slot] = m; refreshDriverStatusText(); },
    setBridgeUrl: (u) => { $('bridgeUrlInput').value = u; },
    connectBridge: (on) => setBridgeEnabled(on),
    forceWinRound: (winnerId) => {
      const w = G.tanks.find((t) => t.id === winnerId) || G.tanks[0];
      G.tanks.forEach((t) => { if (t !== w) t.alive = false; });
      if (G.phase !== 'playing') { G.phase = 'playing'; }
      endRound(w);
    }
  };
})();
