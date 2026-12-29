/* =========================================================
 * 坦克战术核心（浏览器 window.TankTactics / Node module.exports 通用）
 * 开阔宽房间 + 薄墙矩形障碍：连续碰撞滑墙、精确射线弹射、BFS+拉绳平滑寻路、避弹/排雷
 * 同时兼容旧版 walls 网格入参（外部 Agent 脚本可平滑过渡）
 * ========================================================= */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TankTactics = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TANK_R = 16;
  const NAV_TS = 20;
  const NAV_CLEAR = 19;
  const gridRectCache = typeof WeakMap !== 'undefined' ? new WeakMap() : new Map();
  const navCache = typeof WeakMap !== 'undefined' ? new WeakMap() : new Map();
  const pathCache = typeof WeakMap !== 'undefined' ? new WeakMap() : new Map();
  const shotCache = typeof WeakMap !== 'undefined' ? new WeakMap() : new Map();

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function normAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function wallAt(walls, gw, gh, tx, ty) {
    if (tx < 0 || ty < 0 || tx >= gw || ty >= gh) return true;
    return walls[ty][tx] === 1;
  }

  // 把 0/1 网格合并为矩形障碍（兼容旧外部脚本）
  function gridToRects(walls, ts) {
    const cell = ts || 52;
    if (!Array.isArray(walls) || !walls.length) return [];
    const key = cell;
    let byTs = gridRectCache.get(walls);
    if (byTs && byTs.key === key) return byTs.rects;

    const gh = walls.length;
    const gw = walls[0].length;
    const spans = [];
    for (let ty = 0; ty < gh; ty += 1) {
      let tx = 0;
      while (tx < gw) {
        if (!walls[ty][tx]) { tx += 1; continue; }
        let end = tx + 1;
        while (end < gw && walls[ty][end]) end += 1;
        spans.push({ x: tx * cell, y: ty * cell, w: (end - tx) * cell, h: cell });
        tx = end;
      }
    }
    // 合并上下相邻且左右范围一致的横条
    const rects = [];
    const used = new Uint8Array(spans.length);
    for (let i = 0; i < spans.length; i += 1) {
      if (used[i]) continue;
      const a = { ...spans[i] };
      used[i] = 1;
      let grew = true;
      while (grew) {
        grew = false;
        for (let j = 0; j < spans.length; j += 1) {
          if (used[j]) continue;
          const b = spans[j];
          if (b.x === a.x && b.w === a.w && Math.abs(b.y - (a.y + a.h)) < 0.01) {
            a.h += b.h;
            used[j] = 1;
            grew = true;
            break;
          }
        }
      }
      rects.push(a);
    }
    gridRectCache.set(walls, { key, rects });
    return rects;
  }

  function ensureRects(arg, ts) {
    if (!Array.isArray(arg) || !arg.length) return [];
    if (Array.isArray(arg[0])) return gridToRects(arg, ts || 20);
    return arg;
  }

  function circleRectOverlap(x, y, r, rect) {
    const cx = clamp(x, rect.x, rect.x + rect.w);
    const cy = clamp(y, rect.y, rect.y + rect.h);
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy < r * r;
  }

  // 圆推出单个矩形：角部沿圆角法线推出，贴墙滑行丝滑不卡角
  function circleRectPush(x, y, r, rect) {
    const x0 = rect.x;
    const x1 = rect.x + rect.w;
    const y0 = rect.y;
    const y1 = rect.y + rect.h;
    const cx = clamp(x, x0, x1);
    const cy = clamp(y, y0, y1);
    const dx = x - cx;
    const dy = y - cy;
    const d2 = dx * dx + dy * dy;
    if (d2 >= r * r) return null;

    if (d2 > 1e-8) {
      const d = Math.sqrt(d2);
      const nx = dx / d;
      const ny = dy / d;
      const pen = r - d + 0.01;
      return { x: x + nx * pen, y: y + ny * pen, nx, ny };
    }

    // 圆心落入矩形内部：沿最小穿透轴推出
    const dl = x - x0;
    const dr = x1 - x;
    const dt = y - y0;
    const db = y1 - y;
    const m = Math.min(dl, dr, dt, db);
    if (m === dl) return { x: x0 - r - 0.01, y, nx: -1, ny: 0 };
    if (m === dr) return { x: x1 + r + 0.01, y, nx: 1, ny: 0 };
    if (m === dt) return { x, y: y0 - r - 0.01, nx: 0, ny: -1 };
    return { x, y: y1 + r + 0.01, nx: 0, ny: 1 };
  }

  function resolveCircle(x, y, r, rectsArg, ts) {
    const rects = ensureRects(rectsArg, ts);
    let hit = false;
    let nxSum = 0;
    let nySum = 0;
    for (let iter = 0; iter < 5; iter += 1) {
      let moved = false;
      for (let i = 0; i < rects.length; i += 1) {
        const p = circleRectPush(x, y, r, rects[i]);
        if (p) {
          x = p.x;
          y = p.y;
          hit = true;
          moved = true;
          nxSum += p.nx;
          nySum += p.ny;
        }
      }
      if (!moved) break;
    }
    const nl = Math.hypot(nxSum, nySum) || 1;
    return { x, y, hit, nx: nxSum / nl, ny: nySum / nl };
  }

  // 兼容：blockedCircle(rects, x, y, r) 或旧版 blockedCircle(walls, gw, gh, ts, x, y, r)
  function blockedCircle() {
    if (arguments.length >= 7) {
      const walls = arguments[0];
      const gw = arguments[1];
      const gh = arguments[2];
      const ts = arguments[3];
      const x = arguments[4];
      const y = arguments[5];
      const r = arguments[6];
      const x0 = Math.floor((x - r) / ts);
      const x1 = Math.floor((x + r) / ts);
      const y0 = Math.floor((y - r) / ts);
      const y1 = Math.floor((y + r) / ts);
      for (let ty = y0; ty <= y1; ty += 1) {
        for (let tx = x0; tx <= x1; tx += 1) {
          if (!wallAt(walls, gw, gh, tx, ty)) continue;
          if (circleRectOverlap(x, y, r, { x: tx * ts, y: ty * ts, w: ts, h: ts })) return true;
        }
      }
      return false;
    }
    const rects = ensureRects(arguments[0]);
    const x = arguments[1];
    const y = arguments[2];
    const r = arguments[3];
    for (let i = 0; i < rects.length; i += 1) {
      if (circleRectOverlap(x, y, r, rects[i])) return true;
    }
    return false;
  }

  // 精确射线与单个矩形求交（slab 法），返回进入点距离与外法线
  function rayRect(ox, oy, dx, dy, rect) {
    let tmin = 0;
    let tmax = Infinity;
    let nx = 0;
    let ny = 0;

    if (Math.abs(dx) < 1e-9) {
      if (ox < rect.x || ox > rect.x + rect.w) return null;
    } else {
      let t1 = (rect.x - ox) / dx;
      let t2 = (rect.x + rect.w - ox) / dx;
      let n = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; n = 1; }
      if (t1 > tmin) { tmin = t1; nx = n; ny = 0; }
      if (t2 < tmax) tmax = t2;
    }

    if (Math.abs(dy) < 1e-9) {
      if (oy < rect.y || oy > rect.y + rect.h) return null;
    } else {
      let t1 = (rect.y - oy) / dy;
      let t2 = (rect.y + rect.h - oy) / dy;
      let n = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; n = 1; }
      if (t1 > tmin) { tmin = t1; nx = 0; ny = n; }
      if (t2 < tmax) tmax = t2;
    }

    if (tmax < tmin - 1e-7 || tmin <= 1e-5) return null;
    return { t: tmin, nx, ny, rect };
  }

  function raycast(ox, oy, dx, dy, maxDist, rectsArg) {
    const rects = ensureRects(rectsArg);
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    let bestT = maxDist;
    let hit = false;
    let nx = 0;
    let ny = 0;
    let bestRect = null;

    for (let i = 0; i < rects.length; i += 1) {
      const h = rayRect(ox, oy, dx, dy, rects[i]);
      if (!h || h.t > maxDist) continue;
      if (h.t < bestT - 0.6) {
        bestT = h.t;
        nx = h.nx;
        ny = h.ny;
        hit = true;
        bestRect = h.rect;
      } else if (Math.abs(h.t - bestT) <= 0.6) {
        // 拐角同时撞到两面：合并法线做斜向镜面反射，不卡墙角
        nx += h.nx;
        ny += h.ny;
      }
    }
    if (nx !== 0 || ny !== 0) {
      const nl = Math.hypot(nx, ny) || 1;
      nx /= nl;
      ny /= nl;
    }
    return {
      t: bestT,
      x: ox + dx * bestT,
      y: oy + dy * bestT,
      nx,
      ny,
      hit,
      rect: bestRect
    };
  }

  // 带宽度的通道直线可通过性（中心 + 两侧平行射线）
  function lineClear(rectsArg, x1, y1, x2, y2, clearance) {
    const rects = ensureRects(rectsArg);
    const dx = x2 - x1;
    const dy = y2 - y1;
    const d = Math.hypot(dx, dy);
    if (d < 0.5) return !blockedCircle(rects, x1, y1, clearance);
    const ux = dx / d;
    const uy = dy / d;
    const px = -uy;
    const py = ux;
    const off = clearance * 0.82;
    const offsets = [-off, 0, off];
    for (let i = 0; i < 3; i += 1) {
      const ox = x1 + px * offsets[i];
      const oy = y1 + py * offsets[i];
      const h = raycast(ox, oy, ux, uy, d, rects);
      if (h.hit) return false;
    }
    return true;
  }

  // 兼容：hasLOS(rects, x1, y1, x2, y2) 或旧版 hasLOS(walls, gw, gh, ts, x1, y1, x2, y2)
  function hasLOS() {
    if (arguments.length >= 8) {
      const w = arguments[0];
      const gw = arguments[1];
      const gh = arguments[2];
      const ts = arguments[3];
      return lineClear(gridToRects(w, ts), arguments[4], arguments[5], arguments[6], arguments[7], 2);
    }
    return lineClear(arguments[0], arguments[1], arguments[2], arguments[3], arguments[4], 2);
  }

  function nearestOpenCell(nav, tx, ty) {
    const { walls, gw, gh } = nav;
    if (!wallAt(walls, gw, gh, tx, ty)) return { tx, ty };
    for (let r = 1; r <= 10; r += 1) {
      for (let dy = -r; dy <= r; dy += 1) {
        for (let dx = -r; dx <= r; dx += 1) {
          if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          if (!wallAt(walls, gw, gh, tx + dx, ty + dy)) return { tx: tx + dx, ty: ty + dy };
        }
      }
    }
    return null;
  }

  function getNav(obstaclesArg, width, height) {
    const rects = ensureRects(obstaclesArg, NAV_TS);
    const w = width || 1320;
    const h = height || 880;
    if (!Array.isArray(obstaclesArg) || Array.isArray(obstaclesArg[0])) {
      return buildNavFromRects(rects, w, h);
    }
    const cached = navCache.get(obstaclesArg);
    if (cached && cached.w === w && cached.h === h) return cached;
    const nav = buildNavFromRects(rects, w, h);
    navCache.set(obstaclesArg, nav);
    return nav;
  }

  function buildNavFromRects(rects, w, h) {
    const ts = NAV_TS;
    const gw = Math.ceil(w / ts);
    const gh = Math.ceil(h / ts);
    const walls = [];
    for (let ty = 0; ty < gh; ty += 1) {
      const row = new Array(gw);
      const cy = (ty + 0.5) * ts;
      for (let tx = 0; tx < gw; tx += 1) {
        row[tx] = blockedCircle(rects, (tx + 0.5) * ts, cy, NAV_CLEAR) ? 1 : 0;
      }
      walls.push(row);
    }
    return { walls, gw, gh, ts, w, h };
  }

  // 8 向 BFS（禁斜穿墙角），回溯完整路径点链
  function computePathChain(nav, rects, sx, sy, gx, gy) {
    const { walls, gw, gh, ts } = nav;
    const sc = nearestOpenCell(nav, Math.floor(sx / ts), Math.floor(sy / ts));
    const gc = nearestOpenCell(nav, Math.floor(gx / ts), Math.floor(gy / ts));
    if (!sc || !gc) return [{ x: gx, y: gy }];

    const total = gw * gh;
    const prev = new Int32Array(total).fill(-1);
    const seen = new Uint8Array(total);
    const q = new Int32Array(total);
    let head = 0;
    let tail = 0;
    const startIdx = sc.ty * gw + sc.tx;
    const goalIdx = gc.ty * gw + gc.tx;
    q[tail++] = startIdx;
    seen[startIdx] = 1;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    let found = startIdx === goalIdx;

    while (head < tail && !found) {
      const cur = q[head++];
      const cx = cur % gw;
      const cy = (cur - cx) / gw;
      for (let i = 0; i < 8; i += 1) {
        const dx = dirs[i][0];
        const dy = dirs[i][1];
        const nx = cx + dx;
        const ny = cy + dy;
        if (wallAt(walls, gw, gh, nx, ny)) continue;
        if (dx !== 0 && dy !== 0 && (wallAt(walls, gw, gh, cx + dx, cy) || wallAt(walls, gw, gh, cx, cy + dy))) continue;
        const idx = ny * gw + nx;
        if (seen[idx]) continue;
        seen[idx] = 1;
        prev[idx] = cur;
        q[tail++] = idx;
        if (idx === goalIdx) { found = true; break; }
      }
    }

    const chain = [];
    if (found) {
      let cur = goalIdx;
      while (cur !== -1 && cur !== startIdx) {
        chain.push({ x: ((cur % gw) + 0.5) * ts, y: (Math.floor(cur / gw) + 0.5) * ts });
        cur = prev[cur];
      }
      chain.reverse();
    }
    const last = chain.length ? chain[chain.length - 1] : { x: sx, y: sy };
    if (lineClear(rects, last.x, last.y, gx, gy, TANK_R + 3)) chain.push({ x: gx, y: gy });
    else if (!chain.length) chain.push({ x: gx, y: gy });
    return chain;
  }

  // 从当前位置向路径链做拉绳平滑（string-pulling），再取近处前视点，转向不抖动
  function steerAlongChain(rects, sx, sy, chain, goal) {
    if (lineClear(rects, sx, sy, goal.x, goal.y, NAV_CLEAR) && Math.hypot(goal.x - sx, goal.y - sy) < 640) {
      return { x: goal.x, y: goal.y };
    }
    if (!chain || !chain.length) return { x: goal.x, y: goal.y };
    let chosen = chain[0];
    const limit = Math.min(chain.length, 16);
    for (let i = 0; i < limit; i += 1) {
      const p = chain[i];
      if (lineClear(rects, sx, sy, p.x, p.y, NAV_CLEAR)) chosen = p;
      else break;
    }
    const dx = chosen.x - sx;
    const dy = chosen.y - sy;
    const d = Math.hypot(dx, dy);
    if (d > 78) return { x: sx + (dx / d) * 78, y: sy + (dy / d) * 78 };
    return { x: chosen.x, y: chosen.y };
  }

  function bfsNextStep() {
    // 新版：bfsNextStep(obstacles, width, height, sx, sy, gx, gy)
    if (arguments.length <= 7 && !Array.isArray(arguments[0][0])) {
      const rects = ensureRects(arguments[0]);
      const w = arguments[1] || 1320;
      const h = arguments[2] || 880;
      const sx = arguments[3];
      const sy = arguments[4];
      const gx = arguments[5];
      const gy = arguments[6];
      const nav = getNav(arguments[0], w, h);
      const chain = computePathChain(nav, rects, sx, sy, gx, gy);
      const p = steerAlongChain(rects, sx, sy, chain, { x: gx, y: gy });
      return { x: p.x, y: p.y, dist: chain.length };
    }
    // 旧版：bfsNextStep(walls, gw, gh, ts, sx, sy, gx, gy)
    const walls = arguments[0];
    const gw = arguments[1];
    const gh = arguments[2];
    const ts = arguments[3];
    const sx = arguments[4];
    const sy = arguments[5];
    const gx = arguments[6];
    const gy = arguments[7];
    const nav = { walls, gw, gh, ts };
    const chain = computePathChain(nav, gridToRects(walls, ts), sx, sy, gx, gy);
    const rects = gridToRects(walls, ts);
    const p = steerAlongChain(rects, sx, sy, chain, { x: gx, y: gy });
    return { x: p.x, y: p.y, dist: chain.length };
  }

  // 线段上距离圆心进入参数 t（0..maxT 内命中返回 t，否则 -1）
  function segCircleT(ox, oy, dx, dy, maxT, cx, cy, r) {
    const fx = ox - cx;
    const fy = oy - cy;
    const a = dx * dx + dy * dy;
    if (a < 1e-9) return -1;
    const b = 2 * (fx * dx + fy * dy);
    const c = fx * fx + fy * fy - r * r;
    if (c <= 0) return 0;
    const disc = b * b - 4 * a * c;
    if (disc < 0) return -1;
    const t = (-b - Math.sqrt(disc)) / (2 * a);
    if (t >= 0 && t <= maxT) return t;
    return -1;
  }

  function runTrace(rectsArg, ox, oy, angle, enemies, maxLen, maxBounce, selfX, selfY) {
    const baseRects = ensureRects(rectsArg);
    const pad = 4.2;
    const rects = baseRects.map((r) => ({ x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 }));
    let dx = Math.cos(angle);
    let dy = Math.sin(angle);
    let x = ox;
    let y = oy;
    let total = 0;
    let bounces = 0;
    const list = (enemies || []).filter((e) => e && e.alive !== false);

    while (total < maxLen) {
      const remaining = maxLen - total;
      const h = raycast(x, y, dx, dy, remaining, rects);
      const segLen = h.t;

      // 同一段内比较敌方命中与自伤命中的先后
      let bestE = -1;
      let bestEt = Infinity;
      for (let i = 0; i < list.length; i += 1) {
        const t = segCircleT(x, y, dx, dy, segLen, list[i].x, list[i].y, TANK_R + 3);
        if (t >= 0 && t < bestEt) { bestEt = t; bestE = i; }
      }
      let selfT = -1;
      if (selfX !== undefined && (bounces > 0 || total > 120)) {
        selfT = segCircleT(x, y, dx, dy, segLen, selfX, selfY, TANK_R + 2);
      }

      if (selfT >= 0 && (bestE < 0 || selfT < bestEt)) {
        return { hit: -1, bounces, suicide: true, dist: total + selfT };
      }
      if (bestE >= 0) {
        return { hit: bestE, enemy: list[bestE], dist: total + bestEt, bounces, suicide: false };
      }
      if (!h.hit) break;

      total += h.t;
      bounces += 1;
      if (bounces > maxBounce) break;
      const dot = dx * h.nx + dy * h.ny;
      dx -= 2 * dot * h.nx;
      dy -= 2 * dot * h.ny;
      const dl = Math.hypot(dx, dy) || 1;
      dx /= dl;
      dy /= dl;
      x = h.x + h.nx * 0.8;
      y = h.y + h.ny * 0.8;
    }
    return { hit: -1, bounces, suicide: false };
  }

  function traceBullet() {
    // 新版：traceBullet(obstacles, ox, oy, angle, enemies, maxLen, maxBounce, selfX, selfY) (9 参)
    if (arguments.length <= 10) {
      return runTrace(arguments[0], arguments[1], arguments[2], arguments[3], arguments[4], arguments[5] || 2400, arguments[6] === undefined ? 3 : arguments[6], arguments[7], arguments[8]);
    }
    // 旧版：traceBullet(walls, gw, gh, ts, ox, oy, angle, enemies, maxLen, maxBounce, selfX, selfY) (12 参)
    const rects = gridToRects(arguments[0], arguments[3]);
    return runTrace(rects, arguments[4], arguments[5], arguments[6], arguments[7], arguments[8] || 2000, arguments[9] === undefined ? 2 : arguments[9], arguments[10], arguments[11]);
  }

  function computeBestShot(rects, me, enemies, maxBounce) {
    const alive = (enemies || []).filter((e) => e && e.alive !== false);
    const t0 = Date.now();
    let best = null;

    const consider = (angle, maxB) => {
      const res = runTrace(rects, me.x, me.y, angle, alive, 2400, maxB, me.x, me.y);
      if (res.suicide || res.hit < 0) return;
      const diff = Math.abs(normAngle(angle - me.angle));
      const score = res.dist / 780 + res.bounces * 1.05 + diff * 0.32 + (res.bounces === 0 ? -0.55 : 0);
      if (!best || score < best.score) {
        best = { angle, score, target: res.enemy, bounces: res.bounces, dist: res.dist, direct: res.bounces === 0 };
      }
    };

    // 1) 直接瞄准与小角度修正
    const offsets = [0, 0.035, -0.035, 0.08, -0.08, 0.15, -0.15];
    for (let i = 0; i < alive.length; i += 1) {
      const e = alive[i];
      const base = Math.atan2(e.y - me.y, e.x - me.x);
      for (let j = 0; j < offsets.length; j += 1) consider(base + offsets[j], Math.min(maxBounce, 2));
    }
    const hasDirect = best && best.bounces === 0;
    if (!hasDirect) {
      // 2) 镜面反射解析预瞄：把目标关于附近墙面做镜像，求一次/两次弹射入射角
      const faces = [];
      for (let i = 0; i < rects.length; i += 1) {
        const r = rects[i];
        const cx = clamp(me.x, r.x, r.x + r.w);
        const cy = clamp(me.y, r.y, r.y + r.h);
        if (Math.hypot(me.x - cx, me.y - cy) > 520) continue;
        faces.push({ axis: 'x', v: r.x });
        faces.push({ axis: 'x', v: r.x + r.w });
        faces.push({ axis: 'y', v: r.y });
        faces.push({ axis: 'y', v: r.y + r.h });
      }
      const mb = Math.min(maxBounce, 3);
      for (let eIdx = 0; eIdx < alive.length; eIdx += 1) {
        const e = alive[eIdx];
        for (let fIdx = 0; fIdx < faces.length; fIdx += 1) {
          if (Date.now() - t0 > 9) break;
          const f = faces[fIdx];
          const mx = f.axis === 'x' ? 2 * f.v - e.x : e.x;
          const my = f.axis === 'y' ? 2 * f.v - e.y : e.y;
          const a = Math.atan2(my - me.y, mx - me.x);
          consider(a, mb);
          consider(a + 0.045, mb);
          consider(a - 0.045, mb);
        }
      }
    }
    return best;
  }

  function findBestShot() {
    if (arguments.length >= 8) {
      const rects = gridToRects(arguments[0], arguments[3]);
      return computeBestShot(rects, arguments[4], arguments[5], arguments[6]);
    }
    return computeBestShot(ensureRects(arguments[0]), arguments[1], arguments[2], arguments[3] === undefined ? 3 : arguments[3]);
  }

  function cachedShot(rects, me, enemies, maxBounce) {
    const now = Date.now();
    const c = shotCache.get(me);
    if (c && now - c.at < 135) return c.shot;
    const shot = computeBestShot(rects, me, enemies, maxBounce);
    shotCache.set(me, { at: now, shot });
    return shot;
  }

  /**
   * 主战术决策
   * input: { obstacles, width, height, (兼容 walls/gw/gh/tileSize), self, enemies, bullets, mines, pickups, personality, directive, stuckT }
   * 返回: { move, turn, fire, mine, tag }
   */
  function computeBotAction(input) {
    const me = input.self;
    if (!me || me.alive === false) return { move: 0, turn: 0, fire: false, mine: false, tag: 'out' };

    const hasObs = Array.isArray(input.obstacles);
    const rects = hasObs ? input.obstacles : ensureRects(input.walls || [], input.tileSize || 20);
    const width = input.width || (input.arena && input.arena.w) || (input.gw && input.tileSize ? input.gw * input.tileSize : 1320) || 1320;
    const height = input.height || (input.arena && input.arena.h) || (input.gh && input.tileSize ? input.gh * input.tileSize : 880) || 880;
    const enemies = (input.enemies || []).filter((e) => e && e.alive !== false && e.id !== me.id);

    const p = input.personality || 'balanced';
    const directive = input.directive || null;
    const ammo = me.ammo === undefined ? 5 : me.ammo;

    // 1) 目标选择
    let target = null;
    if (directive && directive.targetId !== undefined && directive.targetId !== null) {
      target = enemies.find((e) => String(e.id) === String(directive.targetId)) || null;
    }
    if (!target && enemies.length) {
      let bestScore = Infinity;
      for (const e of enemies) {
        const d = Math.hypot(e.x - me.x, e.y - me.y);
        const los = hasLOS(rects, me.x, me.y, e.x, e.y);
        const s = d - (los ? 190 : 0);
        if (s < bestScore) { bestScore = s; target = e; }
      }
    }

    // 2) 弹射狙击
    let shot = ammo > 0 ? cachedShot(rects, me, enemies, 3) : null;

    // 3) 移动目标点与战术标签
    let goal = target ? { x: target.x, y: target.y } : { x: me.x, y: me.y };
    let preferRange = p === 'aggressive' ? 195 : p === 'tactical' ? 290 : 245;
    let tacticTag = p === 'aggressive' ? '强攻压制' : p === 'tactical' ? '弹射伏击' : '机动游走';

    if (directive) {
      if (directive.tactic === 'flank' && target) {
        tacticTag = '侧翼包抄';
        const baseA = Math.atan2(me.y - target.y, me.x - target.x) + (Math.sin(me.x * 0.013 + me.y * 0.007) > 0 ? 1.15 : -1.15);
        goal = {
          x: clamp(target.x + Math.cos(baseA) * 250, 50, width - 50),
          y: clamp(target.y + Math.sin(baseA) * 250, 50, height - 50)
        };
        preferRange = 230;
      } else if (directive.tactic === 'collect' || directive.tactic === 'farm') {
        tacticTag = '抢装备';
        if (input.pickups && input.pickups.length) {
          let bestP = input.pickups[0];
          let bd = Infinity;
          for (const pk of input.pickups) {
            const d = Math.hypot(pk.x - me.x, pk.y - me.y);
            if (d < bd) { bd = d; bestP = pk; }
          }
          goal = { x: bestP.x, y: bestP.y };
        }
      } else if (directive.tactic === 'defend') {
        tacticTag = '守点伏击';
        preferRange = 0;
      } else if (directive.tactic === 'retreat') {
        tacticTag = '战术撤退';
        if (target) {
          const a = Math.atan2(me.y - target.y, me.x - target.x);
          goal = {
            x: clamp(me.x + Math.cos(a) * 300, 55, width - 55),
            y: clamp(me.y + Math.sin(a) * 300, 55, height - 55)
          };
        }
      } else if (directive.tactic === 'attack' || directive.tactic === 'hunt') {
        tacticTag = directive.reason || '集火目标';
        preferRange = 165;
      }
    }

    // 附近装备顺手拾取
    if (input.pickups && input.pickups.length && (!directive || (directive.tactic !== 'defend' && directive.tactic !== 'retreat'))) {
      for (const pk of input.pickups) {
        const d = Math.hypot(pk.x - me.x, pk.y - me.y);
        if (d < 290 && (pk.type === 'shield' || d < 170)) {
          goal = { x: pk.x, y: pk.y };
          break;
        }
      }
    }

    // 4) 避弹与避雷势场
    let dangerX = 0;
    let dangerY = 0;
    let mineDanger = false;
    (input.bullets || []).forEach((b) => {
      // 预测子弹 0.22s 后的位置，提前横移躲避
      const px = b.x + (b.vx || 0) * 0.22;
      const py = b.y + (b.vy || 0) * 0.22;
      const dx = me.x - px;
      const dy = me.y - py;
      const d = Math.hypot(dx, dy);
      if (d > 185) return;
      const sp = Math.hypot(b.vx || 0, b.vy || 0) || 1;
      const towardMe = b.vx ? ((b.vx * (me.x - b.x) + b.vy * (me.y - b.y)) / (sp * (Math.hypot(me.x - b.x, me.y - b.y) || 1))) : 0;
      if (towardMe > 0.65 || d < 46) {
        const w = (1 - d / 185) * 2.6;
        // 垂直于弹道方向横移 + 远离弹着点
        dangerX += (-(b.vy || 0) / sp) * w * (dx >= 0 ? 1 : -1) + (dx / (d || 1)) * w * 0.45;
        dangerY += ((b.vx || 0) / sp) * w * (dx >= 0 ? 1 : -1) + (dy / (d || 1)) * w * 0.45;
      }
    });
    (input.mines || []).forEach((m) => {
      const dx = me.x - m.x;
      const dy = me.y - m.y;
      const d = Math.hypot(dx, dy);
      if (d < 118 && d > 0.5) {
        const w = (1 - d / 118) * 3.2;
        dangerX += (dx / d) * w;
        dangerY += (dy / d) * w;
        mineDanger = true;
      }
    });
    const dangerMag = Math.hypot(dangerX, dangerY);
    const danger = dangerMag > 0.85;

    // 5) 期望朝向与速度
    let desiredAngle = me.angle;
    let move = 0;
    let turn = 0;

    const nav = hasObs ? getNav(input.obstacles, width, height) : buildNavFromRects(rects, width, height);
    const now = Date.now();
    let pathRec = pathCache.get(me);
    if (!pathRec || now - pathRec.at > 200 || Math.hypot(pathRec.gx - goal.x, pathRec.gy - goal.y) > 55) {
      pathRec = { at: now, gx: goal.x, gy: goal.y, chain: computePathChain(nav, rects, me.x, me.y, goal.x, goal.y) };
      pathCache.set(me, pathRec);
    }
    const sp = steerAlongChain(rects, me.x, me.y, pathRec.chain, goal);
    const navAngle = Math.atan2(sp.y - me.y, sp.x - me.x);
    const distGoal = Math.hypot(goal.x - me.x, goal.y - me.y);

    if (danger) {
      desiredAngle = Math.atan2(dangerY, dangerX);
      move = 0.95;
      tacticTag = mineDanger ? '撤离雷区' : '闪避弹道';
    } else if (target) {
      const distT = Math.hypot(target.x - me.x, target.y - me.y);
      const directLos = hasLOS(rects, me.x, me.y, target.x, target.y);
      const aimAngle = shot ? shot.angle : Math.atan2(target.y - me.y, target.x - me.x);
      const aimDiff = normAngle(aimAngle - me.angle);

      const useShotAim = shot && ammo > 0 && (shot.bounces === 0 || directLos || distT < 520 || shot.score < 3.2);
      if (useShotAim && Math.abs(aimDiff) < 1.65 && directive?.tactic !== 'retreat') {
        // 有高质量弹道时以炮口方向为主，同时沿畅通方向机动保持节奏
        desiredAngle = aimAngle;
        if (directLos && distT < preferRange * 0.68) {
          // 太近则绕侧拉开，同时不丢炮线太远
          const side = p === 'tactical' ? -1 : 1;
          desiredAngle = normAngle(aimAngle + side * 1.05);
          move = 0.62;
        } else if (directLos && distT > preferRange * 1.35 && !shot.bounces) {
          desiredAngle = Math.atan2(target.y - me.y, target.x - me.x);
          move = 0.92;
        } else {
          const aheadX = me.x + Math.cos(aimAngle) * 44;
          const aheadY = me.y + Math.sin(aimAngle) * 44;
          move = blockedCircle(rects, aheadX, aheadY, TANK_R) ? 0.12 : (shot.bounces > 0 ? 0.42 : 0.58);
        }
      } else if (preferRange === 0) {
        move = 0.05;
        desiredAngle = aimAngle;
      } else {
        desiredAngle = navAngle;
        move = Math.hypot(sp.x - me.x, sp.y - me.y) < 24 && distGoal < preferRange * 0.6 ? 0.3 : 0.95;
      }
    } else {
      desiredAngle = navAngle;
      move = distGoal > 40 ? 0.8 : 0.2;
    }

    // 转向控制（平滑比例控制，大角度原地快转，小角度边走边转）
    const diff = normAngle(desiredAngle - me.angle);
    turn = clamp(diff * 4.0, -1, 1);
    if (Math.abs(diff) > 1.25 && move > 0) move = Math.min(move, 0.32);
    else if (Math.abs(diff) > 0.6 && move > 0) move *= 0.75;

    // 6) 前向防卡与脱困（探测正前与左右斜前方）
    const probeClear = (ang, dist) => !blockedCircle(rects, me.x + Math.cos(ang) * dist, me.y + Math.sin(ang) * dist, TANK_R);
    const stuckT = Math.max(me.stuckT || 0, input.stuckT || 0);
    if (stuckT > 0.55) {
      // 已判定受阻：倒车 + 持续转向脱离接触面
      move = -0.9;
      turn = Math.sin(stuckT * 5) > -0.3 ? 1 : -1;
      tacticTag = '脱困机动';
    } else if (move > 0.25 && !probeClear(me.angle, 34)) {
      const leftOk = probeClear(me.angle - 0.85, 42);
      const rightOk = probeClear(me.angle + 0.85, 42);
      if (leftOk && (!rightOk || normAngle(navAngle - me.angle) < 0)) {
        turn = -1;
        move = 0.55;
      } else if (rightOk) {
        turn = 1;
        move = 0.55;
      } else {
        move = -0.85;
        turn = 1;
      }
    }

    // 开火判定：精确对准即射（弹道已排除自伤线路）
    let fire = false;
    if (shot && ammo > 0) {
      const aimDiff = normAngle(shot.angle - me.angle);
      const tol = shot.bounces === 0 ? 0.085 : 0.065;
      if (Math.abs(aimDiff) < tol) fire = true;
    }

    // 布雷：敌人咬尾或被追近时丢雷
    let dropMine = false;
    if (target && me.mineReady !== false && !danger) {
      const d = Math.hypot(target.x - me.x, target.y - me.y);
      const behindDot = (-Math.cos(me.angle) * (target.x - me.x) - Math.sin(me.angle) * (target.y - me.y)) / (d || 1);
      if (d < 190 && d > 90 && behindDot > 0.55 && (p === 'tactical' || Math.random() < 0.04)) dropMine = true;
    }

    return { move, turn, fire, mine: dropMine, tag: tacticTag };
  }

  return {
    TANK_R,
    normAngle,
    wallAt,
    gridToRects,
    circleRectOverlap,
    resolveCircle,
    blockedCircle,
    raycast,
    lineClear,
    getNav,
    bfsNextStep,
    hasLOS,
    traceBullet,
    findBestShot,
    computeBotAction
  };
});
