'use strict';
/* ===== Neon Rush – top-down arcade racer ===== */
(() => {
const $ = id => document.getElementById(id);
const cv = $('game'), ctx = cv.getContext('2d');
const W = 400, H = 700, RL = 50, RR = 350, LN = 75;          // canvas size, road edges, lane width
const laneX = i => RL + LN * i + LN / 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];

/* ---------- Level configuration (each level is harder) ----------
   base/max: road scroll speed range (px/s)   gap: distance between obstacle rows (smaller = denser)
   tr: traffic share of hazards   co: coin chance per row   mode: spawn pattern (a=random, b=narrow gaps, c=extreme) */
const LV = [
  { n:'City Cruise',  base:230, max:330, gap:330, tr:.45, co:.25, lives:5, dist: 9000, mode:'a', blocks:1 },
  { n:'Rush Hour',    base:270, max:390, gap:290, tr:.60, co:.25, lives:4, dist:11000, mode:'a', blocks:2 },
  { n:'Coin Highway', base:320, max:450, gap:270, tr:.60, co:.75, lives:3, dist:13000, mode:'a', blocks:2, oncoming:.3 },
  { n:'Narrow Pass',  base:380, max:520, gap:260, tr:.45, co:.40, lives:3, dist:15000, mode:'b', oncoming:.2 },
  { n:'Inferno Run',  base:440, max:600, gap:225, tr:.55, co:.50, lives:3, dist:18000, mode:'c', oncoming:.3 }
];
const COLORS = ['#ff3860','#ffd23f','#7cff6b','#b36bff','#ff8a2b','#e8ecff','#2bd9a8'];

/* ---------- Persistent data ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : +v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
};
let best = store.get('nr_best', 0), unlocked = store.get('nr_unlocked', 0);

/* ---------- Audio (synthesised, no files needed) ---------- */
let AC, master, muted = false, musicTimer = null, step = 0;
function initAudio() {
  if (!AC) {
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    AC = new C(); master = AC.createGain(); master.gain.value = muted ? 0 : .5; master.connect(AC.destination);
  }
  if (AC.state === 'suspended') AC.resume();
}
function beep(f, d, type = 'square', vol = .12, slide = 0, delay = 0) {
  if (!AC) return;
  const t = AC.currentTime + delay, o = AC.createOscillator(), g = AC.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, f + slide), t + d);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + d);
  o.connect(g); g.connect(master); o.start(t); o.stop(t + d);
}
const sfx = {
  coin:  () => { beep(880, .08, 'square', .1); beep(1320, .12, 'square', .1, 0, .07); },
  crash: () => { beep(140, .35, 'sawtooth', .3, -100); beep(90, .3, 'square', .2, -40); },
  win:   () => [523, 659, 784, 1046].forEach((f, i) => beep(f, .2, 'triangle', .2, 0, i * .12)),
  over:  () => [392, 330, 262, 196].forEach((f, i) => beep(f, .3, 'sawtooth', .15, 0, i * .18)),
  click: () => beep(600, .06, 'square', .08)
};
const BASS = [55, 55, 82, 55, 73, 73, 110, 73], LEAD = [440, 0, 523, 0, 659, 523, 440, 0];
function startMusic() {                                       // simple synthwave step sequencer
  stopMusic(); if (!AC) return;
  musicTimer = setInterval(() => {
    const i = step++ % 8;
    beep(BASS[i], .16, 'sawtooth', .07);
    if (LEAD[i]) beep(LEAD[i] * (1 + S.lv * .0), .12, 'square', .03);
  }, 190 - S.lv * 20);
}
function stopMusic() { clearInterval(musicTimer); musicTimer = null; }
function setMute(m) {
  muted = m; if (master) master.gain.value = m ? 0 : .5;
  $('btnMute').innerHTML = m ? '&#128263;' : '&#128266;';
  $('btnMenuMute').textContent = 'Sound: ' + (m ? 'Off' : 'On');
}

/* ---------- Game state ---------- */
const S = { state:'menu', lv:0, ents:[], parts:[], score:0, base:0, coins:0, lives:3, dist:0, thr:.45, scroll:230,
  px:200, py:570, vx:0, inv:0, sp:0, gl:1, row:0, road:0, count:0, shake:0, t:0 };
const keys = {};

function startLevel(i, keepScore) {
  initAudio();
  const L = LV[i];
  Object.assign(S, { state:'play', lv:i, ents:[], parts:[], coins:0, lives:L.lives, dist:0, thr:.45, scroll:L.base,
    px:laneX(1 + (Math.random() * 2 | 0)), py:570, vx:0, inv:0, sp:0, gl:1 + (Math.random() * 2 | 0), row:0, count:1.6, shake:0 });
  if (!keepScore) S.score = 0;
  S.base = S.score;
  show(null); $('hud').classList.remove('hidden');
  $('hLevel').textContent = i + 1; $('hBest').textContent = best;
  banner('LEVEL ' + (i + 1) + ' · ' + L.n);
  startMusic();
}
function banner(t) {
  const b = $('banner'); b.textContent = t; b.classList.remove('hidden');
  b.style.animation = 'none'; void b.offsetWidth; b.style.animation = '';
  setTimeout(() => b.classList.add('hidden'), 1500);
}

/* ---------- Spawning ---------- */
function addHazard(lane, y, forceBarrier) {
  const L = LV[S.lv], x = laneX(lane);
  if (!forceBarrier && Math.random() < L.tr) {
    const onc = L.oncoming && Math.random() < L.oncoming;
    S.ents.push({ k:'car', x, y, w:34, h:62, v: onc ? -L.base * .35 : L.base * rnd(.2, .5), col:pick(COLORS), onc });
  } else {
    const t = forceBarrier ? 'barrier' : pick(['cone', 'barrel', 'barrier']);
    S.ents.push(t === 'cone' ? { k:t, x, y, w:22, h:22, v:0 } : t === 'barrel' ? { k:t, x, y, w:28, h:28, v:0 }
                             : { k:t, x, y, w:66, h:20, v:0 });
  }
}
function addCoins(lane, y) { for (let i = 0; i < 3; i++) S.ents.push({ k:'coin', x:laneX(lane), y:y - i * 45, w:20, h:20, v:0 }); }
function spawnRow() {
  const L = LV[S.lv], y = -90; S.row++;
  if (L.mode === 'a') {                                       // levels 1-3: random blockers, always a free lane
    const lanes = [0, 1, 2, 3].sort(() => Math.random() - .5);
    const nb = L.blocks > 1 && Math.random() < .5 ? 2 : 1;
    if (Math.random() < .9) for (let i = 0; i < nb; i++) addHazard(lanes[i], y);
    if (Math.random() < L.co) addCoins(lanes[nb], y - 20);
  } else {                                                    // levels 4-5: a winding safe path, rest is blocked
    S.gl = clamp(S.gl + pick([-1, 0, 1]), 0, 3);              // path shifts max 1 lane/row => always passable
    const pinch = L.mode === 'c' || S.row % 2 === 0;
    for (let i = 0; i < 4; i++) if (i !== S.gl && (pinch || Math.random() < .35)) addHazard(i, y, pinch && L.mode === 'b');
    if (Math.random() < L.co) addCoins(S.gl, y - 20);
  }
}

/* ---------- Update ---------- */
const hit = (a, b, s) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 - s && Math.abs(a.y - b.y) < (a.h + b.h) / 2 - s;
function update(dt) {
  const L = LV[S.lv]; S.t += dt;
  const left = keys.ArrowLeft || keys.KeyA || keys.left, right = keys.ArrowRight || keys.KeyD || keys.right;
  const up = keys.ArrowUp || keys.KeyW || keys.up, down = keys.ArrowDown || keys.KeyS || keys.down;
  // smooth steering and throttle
  S.vx += (((right ? 1 : 0) - (left ? 1 : 0)) * 280 - S.vx) * Math.min(1, 9 * dt);
  S.px = clamp(S.px + S.vx * dt, RL + 20, RR - 20);
  S.thr = clamp(S.thr + (up ? .9 * dt : down ? -1.4 * dt : (.45 - S.thr) * .5 * dt), 0, 1);
  S.scroll = L.base + (L.max - L.base) * S.thr;
  S.py += (570 - S.thr * 70 - S.py) * Math.min(1, 6 * dt);
  S.road = (S.road + S.scroll * dt) % 80;
  if (S.inv > 0) S.inv -= dt; if (S.shake > 0) S.shake -= dt;

  if (S.count > 0) { S.count -= dt; return; }                 // start-of-level countdown: no hazards yet
  S.dist += S.scroll * dt; S.score += S.scroll * dt * .02;
  S.sp += S.scroll * dt; while (S.sp >= L.gap) { S.sp -= L.gap; spawnRow(); }

  const me = { x:S.px, y:S.py, w:30, h:54 };
  for (const e of S.ents) {
    e.y += (S.scroll - e.v) * dt;
    if (e.dead) continue;
    if (e.k === 'coin') {
      if (hit(me, e, -6)) { e.dead = true; S.coins++; S.score += 50; sfx.coin(); burst(e.x, e.y, '#ffd23f', 6); }
    } else if (S.inv <= 0 && hit(me, e, 3)) {
      S.lives--; S.inv = 1.6; S.shake = .35; S.thr = .15; S.vx = (S.px < e.x ? -1 : 1) * 180;
      sfx.crash(); burst(S.px, S.py, '#ff8a2b', 22);
      if (S.lives <= 0) return gameOver();
    }
  }
  S.ents = S.ents.filter(e => !e.dead && e.y < H + 100);
  S.parts.forEach(p => { p.x += p.vx * dt; p.y += p.vy * dt; p.l -= dt; });
  S.parts = S.parts.filter(p => p.l > 0);
  if (S.dist >= L.dist) levelDone();
}
function burst(x, y, c, n) { for (let i = 0; i < n; i++) S.parts.push({ x, y, vx:rnd(-160, 160), vy:rnd(-160, 160), l:rnd(.3, .7), c }); }

/* ---------- Game flow ---------- */
function saveBest() { if (S.score > best) { best = Math.floor(S.score); store.set('nr_best', best); } }
function gameOver() {
  S.state = 'over'; stopMusic(); sfx.over(); saveBest(); $('hud').classList.add('hidden');
  $('oScore').textContent = Math.floor(S.score); $('oBest').textContent = best; show('over');
}
function levelDone() {
  const bonus = S.lives * 200; S.score += bonus; saveBest(); stopMusic(); sfx.win();
  $('hud').classList.add('hidden');
  if (S.lv >= LV.length - 1) {
    S.state = 'win'; unlocked = 4; store.set('nr_unlocked', 4);
    $('wScore').textContent = Math.floor(S.score); $('wBest').textContent = best; show('win');
  } else {
    S.state = 'done'; unlocked = Math.max(unlocked, S.lv + 1); store.set('nr_unlocked', unlocked);
    $('dScore').textContent = Math.floor(S.score); $('dCoins').textContent = S.coins; $('dBonus').textContent = '+' + bonus;
    show('done');
  }
}
function pause() { if (S.state !== 'play') return; S.state = 'pause'; stopMusic(); show('pause'); }
function resume() { if (S.state !== 'pause') return; S.state = 'play'; show(null); startMusic(); }

/* ---------- Rendering ---------- */
function rr(x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function drawCar(x, y, w, h, col, o = {}) {
  ctx.save(); ctx.translate(x, y);
  if (o.flip) ctx.rotate(Math.PI); if (o.tilt) ctx.rotate(o.tilt);
  ctx.fillStyle = '#05050a';                                  // wheels
  for (const sy of [-.28, .28]) { rr(-w / 2 - 3, h * sy - 9, 7, 18, 2); ctx.fill(); rr(w / 2 - 4, h * sy - 9, 7, 18, 2); ctx.fill(); }
  if (o.glow) { ctx.shadowColor = o.glow; ctx.shadowBlur = 24; }
  const g = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);    // body
  g.addColorStop(0, col); g.addColorStop(.5, '#ffffff55'); g.addColorStop(1, col);
  ctx.fillStyle = col; rr(-w / 2, -h / 2, w, h, 10); ctx.fill(); ctx.shadowBlur = 0;
  ctx.fillStyle = g; ctx.globalAlpha = .35; rr(-w / 2, -h / 2, w, h, 10); ctx.fill(); ctx.globalAlpha = 1;
  ctx.fillStyle = '#0b1a2a'; rr(-w / 2 + 5, -h * .22, w - 10, h * .2, 4); ctx.fill();            // windshield
  ctx.fillStyle = '#16283d'; rr(-w / 2 + 6, -h * .02, w - 12, h * .22, 3); ctx.fill();           // roof
  ctx.fillStyle = '#0b1a2a'; rr(-w / 2 + 6, h * .22, w - 12, h * .14, 3); ctx.fill();            // rear glass
  ctx.fillStyle = '#00000040'; ctx.fillRect(-2, -h / 2 + 4, 4, h * .22);                          // hood stripe
  ctx.fillStyle = '#fff6a8'; ctx.fillRect(-w / 2 + 3, -h / 2 + 1, 8, 4); ctx.fillRect(w / 2 - 11, -h / 2 + 1, 8, 4);
  ctx.fillStyle = '#ff2040'; ctx.fillRect(-w / 2 + 3, h / 2 - 5, 8, 4); ctx.fillRect(w / 2 - 11, h / 2 - 5, 8, 4);
  ctx.restore();
}
function drawRoad() {
  const sc = S.scroll, off = S.road;
  ctx.fillStyle = '#0b0b16'; ctx.fillRect(0, 0, W, H);                                            // roadside
  ctx.fillStyle = '#12122a';
  for (let y = -80 + off * 1.75 % 160; y < H; y += 160) { ctx.fillRect(4, y, 34, 60); ctx.fillRect(362, y + 70, 34, 60); } // buildings
  ctx.fillStyle = '#17172b'; ctx.fillRect(RL, 0, RR - RL, H);                                     // asphalt
  for (let y = -80 + off % 80; y < H; y += 80) {                                                  // rumble strips
    ctx.fillStyle = (Math.round((y - off) / 80) & 1) ? '#ff2bd6' : '#e8ecff';
    ctx.fillRect(RL - 8, y, 8, 40); ctx.fillRect(RR, y, 8, 40);
  }
  ctx.fillStyle = '#ffffff55';                                                                    // lane dashes
  for (let i = 1; i < 4; i++) for (let y = -80 + off; y < H; y += 80) ctx.fillRect(RL + LN * i - 2, y, 4, 40);
  ctx.shadowColor = '#00f0ff'; ctx.shadowBlur = 12; ctx.fillStyle = '#00f0ff';                    // neon edges
  ctx.fillRect(RL - 10, 0, 2, H); ctx.fillRect(RR + 8, 0, 2, H); ctx.shadowBlur = 0;
  ctx.fillStyle = '#ffd23f';                                                                      // street lights
  for (let y = -150 + off * 1.75 % 150; y < H; y += 150) { ctx.fillRect(40, y, 3, 3); ctx.fillRect(357, y + 75, 3, 3); }
}
function drawEntity(e) {
  ctx.save(); ctx.translate(e.x, e.y);
  if (e.k === 'car') { ctx.restore(); return drawCar(e.x, e.y, e.w, e.h, e.col, { flip: e.onc }); }
  if (e.k === 'coin') {
    ctx.shadowColor = '#ffd23f'; ctx.shadowBlur = 14; ctx.scale(Math.abs(Math.cos(S.t * 5 + e.y * .02)) * .8 + .2, 1);
    ctx.fillStyle = '#ffd23f'; ctx.beginPath(); ctx.arc(0, 0, 10, 0, 7); ctx.fill();
    ctx.fillStyle = '#b8860b'; ctx.fillRect(-2, -5, 4, 10);
  } else if (e.k === 'cone') {
    ctx.fillStyle = '#ff7a1a'; ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(11, 11); ctx.lineTo(-11, 11); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillRect(-6, 0, 12, 4);
  } else if (e.k === 'barrel') {
    ctx.fillStyle = '#d6264a'; ctx.beginPath(); ctx.arc(0, 0, 14, 0, 7); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, 8, 0, 7); ctx.stroke();
  } else {
    ctx.fillStyle = '#111'; rr(-33, -10, 66, 20, 3); ctx.fill();
    ctx.save(); rr(-33, -10, 66, 20, 3); ctx.clip(); ctx.fillStyle = '#ffd23f';
    for (let x = -50; x < 40; x += 20) { ctx.beginPath(); ctx.moveTo(x, 10); ctx.lineTo(x + 10, 10); ctx.lineTo(x + 20, -10); ctx.lineTo(x + 10, -10); ctx.fill(); }
    ctx.restore();
  }
  ctx.restore();
}
function draw() {
  ctx.save();
  if (S.shake > 0) ctx.translate(rnd(-5, 5), rnd(-5, 5));
  drawRoad();
  if (S.state === 'menu' || S.state === 'levels') { ctx.restore(); return; }
  S.ents.forEach(drawEntity);
  if (!(S.inv > 0 && Math.floor(S.inv * 12) % 2)) {                                               // player blinks when invulnerable
    if (S.thr > .6) { ctx.fillStyle = '#ff8a2b'; ctx.beginPath(); ctx.arc(S.px, S.py + 36, 5 + Math.random() * 4, 0, 7); ctx.fill(); }
    drawCar(S.px, S.py, 34, 62, '#00f0ff', { glow: '#00f0ff', tilt: S.vx / 280 * .12 });
  }
  S.parts.forEach(p => { ctx.fillStyle = p.c; ctx.globalAlpha = clamp(p.l * 2, 0, 1); ctx.fillRect(p.x, p.y, 4, 4); });
  ctx.globalAlpha = 1; ctx.restore();
}
function hud() {
  const L = LV[S.lv];
  $('hScore').textContent = Math.floor(S.score); $('hCoins').textContent = S.coins;
  $('hSpeed').textContent = Math.round(S.scroll * .5); $('hLives').textContent = '♥'.repeat(Math.max(0, S.lives));
  $('progBar').style.width = clamp(S.dist / L.dist * 100, 0, 100) + '%';
  if (Math.floor(S.score) > best) $('hBest').textContent = Math.floor(S.score);
}

/* ---------- Main loop ---------- */
let last = 0;
function loop(ts) {
  const dt = Math.min(.05, (ts - last) / 1000 || 0); last = ts;
  if (S.state === 'play') { update(dt); if (S.state === 'play') hud(); }
  else if (S.state === 'menu' || S.state === 'levels') { S.scroll = 200; S.road = (S.road + 200 * dt) % 80; }
  draw(); requestAnimationFrame(loop);
}

/* ---------- Screens & UI ---------- */
function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('hidden', s.id !== id));
  if (id === 'menu') { S.state = 'menu'; $('mBest').textContent = best; }
}
function buildLevels() {
  const g = $('lvlGrid'); g.innerHTML = '';
  LV.forEach((L, i) => {
    const b = document.createElement('button'); b.className = 'lvl'; b.disabled = i > unlocked;
    b.innerHTML = '<i>' + (i > unlocked ? '&#128274;' : i + 1) + '</i><span>' + L.n + '<small>' +
      (i > unlocked ? 'Complete level ' + i + ' to unlock' : L.lives + ' lives') + '</small></span>';
    b.onclick = () => { sfx.click(); startLevel(i, false); };
    g.appendChild(b);
  });
}
function goMenu() { stopMusic(); $('hud').classList.add('hidden'); show('menu'); sfx.click(); }

$('btnPlay').onclick = () => { initAudio(); sfx.click(); buildLevels(); S.state = 'levels'; show('levels'); };
$('btnPause').onclick = pause; $('btnResume').onclick = resume;
$('btnRetry').onclick = () => { S.score = S.base; startLevel(S.lv, true); };
$('btnRestart').onclick = () => { S.score = S.base; startLevel(S.lv, true); };
$('btnNext').onclick = () => startLevel(S.lv + 1, true);
$('btnAgain').onclick = () => startLevel(0, false);
$('btnMute').onclick = $('btnMenuMute').onclick = () => { initAudio(); setMute(!muted); };
document.querySelectorAll('[data-go="menu"]').forEach(b => b.onclick = goMenu);

/* ---------- Input: keyboard + touch ---------- */
addEventListener('keydown', e => {
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  keys[e.code] = true;
  if (e.code === 'KeyP' || e.code === 'Escape') S.state === 'pause' ? resume() : pause();
  if (e.code === 'KeyM') { initAudio(); setMute(!muted); }
});
addEventListener('keyup', e => keys[e.code] = false);
addEventListener('blur', () => { for (const k in keys) keys[k] = false; pause(); });
if ('ontouchstart' in window || navigator.maxTouchPoints > 0) document.body.classList.add('touch');
document.querySelectorAll('#touch button').forEach(b => {
  const k = b.dataset.k, on = e => { e.preventDefault(); keys[k] = true; b.classList.add('on'); },
        off = e => { e.preventDefault(); keys[k] = false; b.classList.remove('on'); };
  b.addEventListener('pointerdown', on);
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(t => b.addEventListener(t, off));
  b.addEventListener('contextmenu', e => e.preventDefault());
});

show('menu'); requestAnimationFrame(loop);
})();
