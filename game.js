/* =========================================================
   CATRIS v1.0 — Tetris with cats
   Every cell is a cat face. Mascot reacts to your stacking.
   ========================================================= */

(() => {
  "use strict";

  // ---------- config ----------
  const COLS = 10, ROWS = 20, CELL = 30;
  const board = document.getElementById("board");
  const bctx = board.getContext("2d");
  const nextCv = document.getElementById("next");
  const nctx = nextCv.getContext("2d");

  // Cat breeds per piece (fur, darker fur for ears/shade, eye style)
  const BREEDS = {
    I: { fur: "#f0a04b", dark: "#c97c2e", name: "Tabby" },      // orange tabby
    O: { fur: "#f7d794", dark: "#d4b06a", name: "Cream" },      // cream puff
    T: { fur: "#9b8bb4", dark: "#77678f", name: "Lilac" },      // lilac/gray
    S: { fur: "#8fbf9f", dark: "#699b7b", name: "Sage" },       // fantasy sage cat
    Z: { fur: "#e08a8a", dark: "#b96565", name: "Rosy" },       // rosy calico
    J: { fur: "#7fa8d9", dark: "#5b82b3", name: "Russian" },    // russian blue
    L: { fur: "#c9a17e", dark: "#a17b58", name: "Siamese" }     // siamese brown
  };

  const SHAPES = {
    I: [[0,1],[1,1],[2,1],[3,1]],
    O: [[1,0],[2,0],[1,1],[2,1]],
    T: [[1,0],[0,1],[1,1],[2,1]],
    S: [[1,0],[2,0],[0,1],[1,1]],
    Z: [[0,0],[1,0],[1,1],[2,1]],
    J: [[0,0],[0,1],[1,1],[2,1]],
    L: [[2,0],[0,1],[1,1],[2,1]]
  };

  // ---------- state ----------
  let grid, piece, nextType, score, lines, level, dropMs, dropTimer;
  let running = false, paused = false, gameOver = false;
  let particles = [];   // "MEOW!" popups
  let flashRows = [];   // rows mid-clear animation
  let muted = false;
  let blinkTimer = 0;

  // ---------- audio (tiny synth meow) ----------
  let actx = null;
  function meow(pitch = 1, dur = 0.22) {
    if (muted) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const t = actx.currentTime;
      const o = actx.createOscillator();
      const g = actx.createGain();
      o.type = "triangle";
      o.frequency.setValueAtTime(520 * pitch, t);
      o.frequency.exponentialRampToValueAtTime(760 * pitch, t + dur * 0.35);
      o.frequency.exponentialRampToValueAtTime(340 * pitch, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(actx.destination);
      o.start(t); o.stop(t + dur + 0.02);
    } catch (e) { /* audio unavailable */ }
  }
  function thud() {
    if (muted) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const t = actx.currentTime;
      const o = actx.createOscillator();
      const g = actx.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(140, t);
      o.frequency.exponentialRampToValueAtTime(60, t + 0.12);
      g.gain.setValueAtTime(0.15, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      o.connect(g).connect(actx.destination);
      o.start(t); o.stop(t + 0.14);
    } catch (e) {}
  }

  // ---------- mascot ----------
  const mascot = document.getElementById("mascot");
  const say = document.getElementById("mascot-say");
  const eyeSets = {
    idle: document.getElementById("eyes-idle"),
    happy: document.getElementById("eyes-happy"),
    worried: document.getElementById("eyes-worried"),
    ko: document.getElementById("eyes-ko")
  };
  const mouthIdle = document.getElementById("mouth-idle");
  const mouthHappy = document.getElementById("mouth-happy");
  let mood = "idle", moodLock = 0;

  function setMood(m, text, lockMs = 0) {
    mood = m;
    moodLock = lockMs ? performance.now() + lockMs : 0;
    Object.values(eyeSets).forEach(g => g.classList.add("hidden"));
    (eyeSets[m] || eyeSets.idle).classList.remove("hidden");
    mouthIdle.classList.toggle("hidden", m === "happy");
    mouthHappy.classList.toggle("hidden", m !== "happy");
    mascot.classList.toggle("shiver", m === "worried");
    if (m === "happy") {
      mascot.classList.remove("bounce");
      void mascot.offsetWidth; // restart animation
      mascot.classList.add("bounce");
    }
    if (text !== undefined) say.textContent = text;
  }

  function stackHeightRatio() {
    for (let y = 0; y < ROWS; y++)
      if (grid[y].some(c => c)) return (ROWS - y) / ROWS;
    return 0;
  }

  function updateMood() {
    if (gameOver) return;
    if (moodLock && performance.now() < moodLock) return;
    const h = stackHeightRatio();
    if (h > 0.7 && mood !== "worried") setMood("worried", "hsss… too tall!");
    else if (h <= 0.7 && mood !== "idle") setMood("idle", "purrr…");
  }

  // ---------- grid helpers ----------
  function emptyGrid() {
    return Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  }

  function newPiece(type) {
    return { type, cells: SHAPES[type].map(c => [...c]), x: 3, y: -1 };
  }

  function randType() {
    const keys = Object.keys(SHAPES);
    return keys[(Math.random() * keys.length) | 0];
  }

  function collides(p, dx = 0, dy = 0, cells = p.cells) {
    return cells.some(([cx, cy]) => {
      const x = p.x + cx + dx, y = p.y + cy + dy;
      return x < 0 || x >= COLS || y >= ROWS || (y >= 0 && grid[y][x]);
    });
  }

  function rotateCells(cells) {
    // rotate within a 4x4 (I) or 3x3 box
    const size = cells.some(([x, y]) => x === 3 || y === 3) ? 4 : 3;
    return cells.map(([x, y]) => [size - 1 - y, x]);
  }

  // ---------- actions ----------
  function move(dx) {
    if (!playable()) return;
    if (!collides(piece, dx, 0)) { piece.x += dx; draw(); }
  }

  function rotate() {
    if (!playable()) return;
    const r = rotateCells(piece.cells);
    for (const kick of [0, -1, 1, -2, 2]) {
      if (!collides(piece, kick, 0, r)) {
        piece.cells = r; piece.x += kick; draw(); return;
      }
    }
  }

  function softDrop() {
    if (!playable()) return;
    if (!collides(piece, 0, 1)) { piece.y++; score += 1; updateHud(); draw(); }
    else lockPiece();
  }

  function hardDrop() {
    if (!playable()) return;
    let d = 0;
    while (!collides(piece, 0, 1)) { piece.y++; d++; }
    score += d * 2;
    lockPiece();
  }

  function playable() { return running && !paused && !gameOver && flashRows.length === 0; }

  // ---------- lock, clear, spawn ----------
  function lockPiece() {
    piece.cells.forEach(([cx, cy]) => {
      const x = piece.x + cx, y = piece.y + cy;
      if (y >= 0) grid[y][x] = piece.type;
    });
    thud();

    const full = [];
    for (let y = 0; y < ROWS; y++)
      if (grid[y].every(c => c)) full.push(y);

    if (full.length) {
      flashRows = full;
      const names = ["", "Meow!", "Meow meow!", "MEOWZA!", "CAT-ASTROPHIC!"];
      setMood("happy", names[full.length], 1400);
      meow(1 + full.length * 0.15);
      full.forEach(y => particles.push({
        text: full.length >= 4 ? "PURRFECT!" : "MEOW!",
        x: board.width / 2, y: y * CELL + CELL / 2,
        vy: -0.8, life: 1
      }));
      setTimeout(() => {
        flashRows.sort((a, b) => a - b).forEach(y => {
          grid.splice(y, 1);
          grid.unshift(Array(COLS).fill(null));
        });
        const pts = [0, 100, 300, 500, 800][full.length] * level;
        score += pts;
        lines += full.length;
        const newLevel = 1 + Math.floor(lines / 10);
        if (newLevel !== level) {
          level = newLevel;
          dropMs = Math.max(90, 800 - (level - 1) * 65);
        }
        flashRows = [];
        updateHud();
        spawn();
      }, 320);
    } else {
      spawn();
    }
    updateHud();
  }

  function spawn() {
    piece = newPiece(nextType);
    nextType = randType();
    drawNext();
    if (collides(piece, 0, 0)) endGame();
    draw();
  }

  function endGame() {
    gameOver = true;
    running = false;
    clearInterval(dropTimer);
    setMood("ko", "cat nap time…");
    mascot.classList.remove("shiver");
    meow(0.6, 0.5);
    showOverlay("CAT-ASTROPHE!", `Score ${score} · Press Enter to try again`);
  }

  // ---------- drawing ----------
  function drawCatCell(ctx, px, py, size, breed, flash = false) {
    const b = BREEDS[breed];
    const r = size * 0.22;

    // body
    ctx.fillStyle = flash ? "#fdf0dd" : b.fur;
    roundRect(ctx, px + 1, py + 1, size - 2, size - 2, r);
    ctx.fill();

    // ears
    ctx.fillStyle = flash ? "#fdf0dd" : b.dark;
    ctx.beginPath();
    ctx.moveTo(px + size * 0.14, py + size * 0.30);
    ctx.lineTo(px + size * 0.24, py + size * 0.04);
    ctx.lineTo(px + size * 0.42, py + size * 0.20);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(px + size * 0.86, py + size * 0.30);
    ctx.lineTo(px + size * 0.76, py + size * 0.04);
    ctx.lineTo(px + size * 0.58, py + size * 0.20);
    ctx.closePath(); ctx.fill();

    if (flash) return;

    // eyes (occasionally blink)
    const blink = blinkTimer > 0;
    ctx.fillStyle = "#241c30";
    ctx.strokeStyle = "#241c30";
    ctx.lineWidth = Math.max(1.5, size * 0.06);
    if (blink) {
      ctx.beginPath();
      ctx.moveTo(px + size * 0.26, py + size * 0.52);
      ctx.lineTo(px + size * 0.40, py + size * 0.52);
      ctx.moveTo(px + size * 0.60, py + size * 0.52);
      ctx.lineTo(px + size * 0.74, py + size * 0.52);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(px + size * 0.33, py + size * 0.52, size * 0.07, 0, 7);
      ctx.arc(px + size * 0.67, py + size * 0.52, size * 0.07, 0, 7);
      ctx.fill();
    }

    // nose + mouth
    ctx.fillStyle = "#d97b6c";
    ctx.beginPath();
    ctx.moveTo(px + size * 0.46, py + size * 0.66);
    ctx.lineTo(px + size * 0.54, py + size * 0.66);
    ctx.lineTo(px + size * 0.50, py + size * 0.73);
    ctx.closePath(); ctx.fill();

    // whisker dots
    ctx.fillStyle = "rgba(36,28,48,.45)";
    [[0.20,0.66],[0.20,0.74],[0.80,0.66],[0.80,0.74]].forEach(([fx, fy]) => {
      ctx.beginPath();
      ctx.arc(px + size * fx, py + size * fy, size * 0.028, 0, 7);
      ctx.fill();
    });
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function draw() {
    bctx.clearRect(0, 0, board.width, board.height);

    // subtle checker
    for (let y = 0; y < ROWS; y++)
      for (let x = 0; x < COLS; x++) {
        bctx.fillStyle = (x + y) % 2 ? "rgba(255,255,255,.018)" : "transparent";
        bctx.fillRect(x * CELL, y * CELL, CELL, CELL);
      }

    // settled cats
    for (let y = 0; y < ROWS; y++)
      for (let x = 0; x < COLS; x++)
        if (grid[y][x])
          drawCatCell(bctx, x * CELL, y * CELL, CELL, grid[y][x], flashRows.includes(y));

    if (piece && !gameOver) {
      // ghost
      let gy = 0;
      while (!collides(piece, 0, gy + 1)) gy++;
      bctx.globalAlpha = 0.18;
      piece.cells.forEach(([cx, cy]) => {
        const x = piece.x + cx, y = piece.y + cy + gy;
        if (y >= 0) {
          bctx.fillStyle = BREEDS[piece.type].fur;
          roundRect(bctx, x * CELL + 2, y * CELL + 2, CELL - 4, CELL - 4, 6);
          bctx.fill();
        }
      });
      bctx.globalAlpha = 1;

      // live piece
      piece.cells.forEach(([cx, cy]) => {
        const x = piece.x + cx, y = piece.y + cy;
        if (y >= 0) drawCatCell(bctx, x * CELL, y * CELL, CELL, piece.type);
      });
    }

    // particles
    particles.forEach(p => {
      bctx.globalAlpha = p.life;
      bctx.font = "900 22px Nunito, sans-serif";
      bctx.textAlign = "center";
      bctx.fillStyle = "#ffb38a";
      bctx.strokeStyle = "#241c30";
      bctx.lineWidth = 4;
      bctx.strokeText(p.text, p.x, p.y);
      bctx.fillText(p.text, p.x, p.y);
      bctx.globalAlpha = 1;
    });
  }

  function drawNext() {
    nctx.clearRect(0, 0, nextCv.width, nextCv.height);
    const cells = SHAPES[nextType];
    const size = 26;
    const minX = Math.min(...cells.map(c => c[0]));
    const maxX = Math.max(...cells.map(c => c[0]));
    const minY = Math.min(...cells.map(c => c[1]));
    const maxY = Math.max(...cells.map(c => c[1]));
    const ox = (nextCv.width - (maxX - minX + 1) * size) / 2 - minX * size;
    const oy = (nextCv.height - (maxY - minY + 1) * size) / 2 - minY * size;
    cells.forEach(([x, y]) => drawCatCell(nctx, ox + x * size, oy + y * size, size, nextType));
  }

  // ---------- HUD / overlay ----------
  const $score = document.getElementById("score");
  const $lines = document.getElementById("lines");
  const $level = document.getElementById("level");
  function updateHud() {
    $score.textContent = score;
    $lines.textContent = lines;
    $level.textContent = level;
  }

  const overlay = document.getElementById("overlay");
  const $ot = document.getElementById("overlay-title");
  const $os = document.getElementById("overlay-sub");
  function showOverlay(title, sub) {
    $ot.textContent = title;
    $os.textContent = sub;
    overlay.classList.remove("gone");
  }
  function hideOverlay() { overlay.classList.add("gone"); }

  // ---------- game loop ----------
  function tick() {
    if (!playable()) return;
    if (!collides(piece, 0, 1)) piece.y++;
    else lockPiece();
    draw();
    updateMood();
  }

  function startDropTimer() {
    clearInterval(dropTimer);
    dropTimer = setInterval(tick, dropMs);
  }

  function animLoop(t) {
    // particles float up & fade
    particles.forEach(p => { p.y += p.vy; p.life -= 0.015; });
    particles = particles.filter(p => p.life > 0);

    // ambient blinking of all cats
    if (blinkTimer > 0) blinkTimer--;
    else if (Math.random() < 0.004) blinkTimer = 10;

    if (running || particles.length || flashRows.length) draw();
    requestAnimationFrame(animLoop);
  }

  function newGame() {
    grid = emptyGrid();
    score = 0; lines = 0; level = 1;
    dropMs = 800;
    gameOver = false; paused = false; running = true;
    particles = []; flashRows = [];
    nextType = randType();
    spawn();
    updateHud();
    setMood("idle", "purrr…");
    hideOverlay();
    startDropTimer();
  }

  function togglePause() {
    if (!running || gameOver) return;
    paused = !paused;
    if (paused) showOverlay("PAWS-ED", "Press P to resume");
    else hideOverlay();
  }

  // ---------- input ----------
  document.addEventListener("keydown", e => {
    if (e.key === "Enter" && (!running || gameOver)) { newGame(); return; }
    if (e.key === "p" || e.key === "P") { togglePause(); return; }
    if (!playable()) return;
    switch (e.key) {
      case "ArrowLeft": e.preventDefault(); move(-1); break;
      case "ArrowRight": e.preventDefault(); move(1); break;
      case "ArrowUp": e.preventDefault(); rotate(); break;
      case "ArrowDown": e.preventDefault(); softDrop(); break;
      case " ": e.preventDefault(); hardDrop(); break;
    }
  });

  overlay.addEventListener("click", () => {
    if (!running || gameOver) newGame();
    else if (paused) togglePause();
  });

  document.querySelectorAll(".tbtn").forEach(btn => {
    btn.addEventListener("click", () => {
      if (!running || gameOver) { newGame(); return; }
      const act = btn.dataset.act;
      if (act === "left") move(-1);
      else if (act === "right") move(1);
      else if (act === "rotate") rotate();
      else if (act === "down") softDrop();
      else if (act === "drop") hardDrop();
    });
  });

  const muteBtn = document.getElementById("mute");
  muteBtn.addEventListener("click", () => {
    muted = !muted;
    muteBtn.textContent = muted ? "🔇 meows off" : "🔊 meows on";
  });

  // periodic mood check + faster drop while worried? keep simple
  setInterval(updateMood, 500);

  // ---------- boot ----------
  grid = emptyGrid();
  requestAnimationFrame(animLoop);
})();
