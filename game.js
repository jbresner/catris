/* =========================================================
   CATRIS v1.1 — Tetris with cats
   Each tetromino is one whole cat contorted into the shape:
   head on one end, curled tail on the other, paws below.
   Speed now genuinely increases each level (timer restart fix).
   ========================================================= */

(() => {
  "use strict";

  // ---------- config ----------
  const COLS = 10, ROWS = 20, CELL = 30;
  const board = document.getElementById("board");
  const bctx = board.getContext("2d");
  const nextCv = document.getElementById("next");
  const nctx = nextCv.getContext("2d");

  // Cat breeds per piece
  const BREEDS = {
    I: { fur: "#f0a04b", dark: "#c97c2e", belly: "#f7c88a", name: "Tabby" },
    O: { fur: "#f2d7a0", dark: "#cfae6e", belly: "#faead0", name: "Cream" },
    T: { fur: "#a094b8", dark: "#7c6f96", belly: "#c4bad6", name: "Lilac" },
    S: { fur: "#8fae9b", dark: "#6b8d78", belly: "#b7cfc0", name: "Sage" },
    Z: { fur: "#d99090", dark: "#b16a6a", belly: "#ecc0b8", name: "Rosy" },
    J: { fur: "#87a7cf", dark: "#5f81ab", belly: "#b3c9e2", name: "Russian" },
    L: { fur: "#c29873", dark: "#997252", belly: "#e0c3a4", name: "Siamese" }
  };

  // Cells ordered as a connected chain: [0] = head, [last] = tail
  const SHAPES = {
    I: [[0,1],[1,1],[2,1],[3,1]],
    O: [[1,0],[2,0],[2,1],[1,1]],
    T: [[0,1],[1,1],[2,1],[1,0]],   // tail pokes up from the middle
    S: [[0,1],[1,1],[1,0],[2,0]],
    Z: [[0,0],[1,0],[1,1],[2,1]],
    J: [[0,0],[0,1],[1,1],[2,1]],
    L: [[2,0],[2,1],[1,1],[0,1]]
  };

  // ---------- state ----------
  let grid, piece, nextType, score, lines, level, dropMs, dropTimer;
  let running = false, paused = false, gameOver = false;
  let particles = [];
  let flashRows = [];
  let muted = false;
  let blinkTimer = 0;
  let pieceId = 0;

  // ---------- audio ----------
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
    } catch (e) {}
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
      void mascot.offsetWidth;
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
    return { type, id: ++pieceId, cells: SHAPES[type].map(c => [...c]), x: 3, y: -1 };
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
    const last = piece.cells.length - 1;
    piece.cells.forEach(([cx, cy], i) => {
      const x = piece.x + cx, y = piece.y + cy;
      if (y >= 0) grid[y][x] = {
        t: piece.type,
        id: piece.id,
        part: i === 0 ? "head" : (i === last ? "tail" : "body")
      };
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
          setSpeedForLevel();   // v1.1: actually restarts the timer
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

  // v1.1: steeper curve AND the timer restarts, so it really speeds up
  function setSpeedForLevel() {
    dropMs = Math.max(70, Math.round(800 * Math.pow(0.8, level - 1)));
    if (running) startDropTimer();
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

  /* =========================================================
     CAT RENDERING — one cat per piece
     Cells of the same cat merge into a single furry blob:
     outer corners rounded, shared edges seamless, stripes,
     belly sheen, paws on bottom edges, face on the head cell,
     curled tail on the tail cell.
     ========================================================= */

  // Per-corner rounded rect path
  function blobPath(ctx, x, y, w, h, r) {
    // r = [tl, tr, br, bl]
    ctx.beginPath();
    ctx.moveTo(x + r[0], y);
    ctx.lineTo(x + w - r[1], y);
    ctx.arcTo(x + w, y, x + w, y + r[1], r[1]);
    ctx.lineTo(x + w, y + h - r[2]);
    ctx.arcTo(x + w, y + h, x + w - r[2], y + h, r[2]);
    ctx.lineTo(x + r[3], y + h);
    ctx.arcTo(x, y + h, x, y + h - r[3], r[3]);
    ctx.lineTo(x, y + r[0]);
    ctx.arcTo(x, y, x + r[0], y, r[0]);
    ctx.closePath();
  }

  // n = {up,down,left,right} same-cat neighbor booleans
  function furCell(ctx, px, py, size, breed, n, seedX, seedY, flash) {
    const b = BREEDS[breed];
    const R = size * 0.38;
    const inset = 1.5;

    const x0 = px + (n.left ? 0 : inset);
    const y0 = py + (n.up ? 0 : inset);
    const x1 = px + size - (n.right ? 0 : inset);
    const y1 = py + size - (n.down ? 0 : inset);

    const r = [
      (!n.up && !n.left) ? R : 0,
      (!n.up && !n.right) ? R : 0,
      (!n.down && !n.right) ? R : 0,
      (!n.down && !n.left) ? R : 0
    ];

    blobPath(ctx, x0, y0, x1 - x0, y1 - y0, r);
    ctx.fillStyle = flash ? "#fdf0dd" : b.fur;
    ctx.fill();
    if (flash) return;

    // fur details, clipped inside the blob
    ctx.save();
    ctx.clip();

    // soft belly sheen along the bottom of the cell
    const grad = ctx.createLinearGradient(0, py, 0, py + size);
    grad.addColorStop(0, "rgba(255,255,255,0)");
    grad.addColorStop(1, "rgba(255,255,255,.10)");
    ctx.fillStyle = grad;
    ctx.fillRect(px, py, size, size);

    // tabby stripes — deterministic per cell so they don't flicker
    const seed = ((seedX * 7 + seedY * 13) % 4);
    ctx.strokeStyle = b.dark;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = size * 0.10;
    ctx.lineCap = "round";
    for (let i = 0; i < 2; i++) {
      const off = size * (0.28 + 0.34 * i) + seed * 1.5;
      ctx.beginPath();
      ctx.arc(px + size * (seed % 2 ? 1.15 : -0.15), py + off, size * 0.42, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // paws on exposed bottom edges (the "sitting" look)
    if (!n.down) {
      ctx.fillStyle = b.dark;
      ctx.globalAlpha = 0.55;
      [[0.30, 0.97], [0.70, 0.97]].forEach(([fx, fy]) => {
        ctx.beginPath();
        ctx.ellipse(px + size * fx, py + size * fy, size * 0.13, size * 0.09, 0, 0, 7);
        ctx.fill();
      });
      ctx.globalAlpha = 1;
      // toe lines
      ctx.strokeStyle = b.fur;
      ctx.lineWidth = 1.2;
      [[0.30], [0.70]].forEach(([fx]) => {
        ctx.beginPath();
        ctx.moveTo(px + size * fx, py + size * 0.90);
        ctx.lineTo(px + size * fx, py + size * 0.99);
        ctx.stroke();
      });
    }

    ctx.restore();
  }

  // Face on the head cell. earSide = side away from the body: 'up'|'down'|'left'|'right'
  function drawFace(ctx, px, py, size, breed, earSide, blinking) {
    const b = BREEDS[breed];
    const cx = px + size / 2, cy = py + size / 2;

    // ears: two triangles hugging the free side
    const earLen = size * 0.30, earHalf = size * 0.16;
    function ear(bx, by, dx, dy, pxv, pyv) {
      // base center (bx,by), pointing (dx,dy), perpendicular (pxv,pyv)
      ctx.beginPath();
      ctx.moveTo(bx - pxv * earHalf, by - pyv * earHalf);
      ctx.lineTo(bx + dx * earLen, by + dy * earLen);
      ctx.lineTo(bx + pxv * earHalf, by + pyv * earHalf);
      ctx.closePath();
      ctx.fillStyle = b.dark;
      ctx.fill();
      // inner ear
      ctx.beginPath();
      ctx.moveTo(bx - pxv * earHalf * 0.5, by - pyv * earHalf * 0.5);
      ctx.lineTo(bx + dx * earLen * 0.62, by + dy * earLen * 0.62);
      ctx.lineTo(bx + pxv * earHalf * 0.5, by + pyv * earHalf * 0.5);
      ctx.closePath();
      ctx.fillStyle = "#d97b6c";
      ctx.fill();
    }
    const e = size * 0.26; // ear offset from center along the free edge
    if (earSide === "up") {
      ear(cx - e, py + size * 0.16, 0, -1, 1, 0);
      ear(cx + e, py + size * 0.16, 0, -1, 1, 0);
    } else if (earSide === "down") {
      ear(cx - e, py + size * 0.84, 0, 1, 1, 0);
      ear(cx + e, py + size * 0.84, 0, 1, 1, 0);
    } else if (earSide === "left") {
      ear(px + size * 0.16, cy - e, -1, 0, 0, 1);
      ear(px + size * 0.16, cy + e, -1, 0, 0, 1);
    } else {
      ear(px + size * 0.84, cy - e, 1, 0, 0, 1);
      ear(px + size * 0.84, cy + e, 1, 0, 0, 1);
    }

    // almond eyes with slit pupils (kept upright for readability)
    const ey = cy - size * 0.04;
    const ew = size * 0.13, eh = size * 0.10;
    ["l", "r"].forEach(side => {
      const ex = cx + (side === "l" ? -1 : 1) * size * 0.19;
      if (blinking) {
        ctx.strokeStyle = "#241c30";
        ctx.lineWidth = size * 0.05;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(ex - ew, ey); ctx.lineTo(ex + ew, ey);
        ctx.stroke();
      } else {
        // iris
        ctx.fillStyle = "#e8f0c8";
        ctx.beginPath();
        ctx.ellipse(ex, ey, ew, eh, 0, 0, 7);
        ctx.fill();
        // slit pupil
        ctx.fillStyle = "#241c30";
        ctx.beginPath();
        ctx.ellipse(ex, ey, size * 0.035, eh * 0.92, 0, 0, 7);
        ctx.fill();
        // outline
        ctx.strokeStyle = "rgba(36,28,48,.6)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(ex, ey, ew, eh, 0, 0, 7);
        ctx.stroke();
      }
    });

    // nose + mouth
    ctx.fillStyle = "#e0857a";
    ctx.beginPath();
    ctx.moveTo(cx - size * 0.05, cy + size * 0.14);
    ctx.lineTo(cx + size * 0.05, cy + size * 0.14);
    ctx.lineTo(cx, cy + size * 0.21);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(36,28,48,.55)";
    ctx.lineWidth = 1.2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx, cy + size * 0.21);
    ctx.quadraticCurveTo(cx - size * 0.02, cy + size * 0.28, cx - size * 0.10, cy + size * 0.29);
    ctx.moveTo(cx, cy + size * 0.21);
    ctx.quadraticCurveTo(cx + size * 0.02, cy + size * 0.28, cx + size * 0.10, cy + size * 0.29);
    ctx.stroke();

    // whiskers
    ctx.strokeStyle = "rgba(253,240,221,.75)";
    ctx.lineWidth = 1;
    [[-1, -0.02], [-1, 0.06], [1, -0.02], [1, 0.06]].forEach(([s, dy]) => {
      ctx.beginPath();
      ctx.moveTo(cx + s * size * 0.14, cy + size * (0.16 + dy));
      ctx.lineTo(cx + s * size * 0.46, cy + size * (0.12 + dy * 2.4));
      ctx.stroke();
    });
  }

  // Curled tail off the tail cell, drawn toward a free side
  function drawTail(ctx, px, py, size, breed, dir) {
    const b = BREEDS[breed];
    ctx.strokeStyle = b.dark;
    ctx.lineCap = "round";

    let sx, sy, c1x, c1y, c2x, c2y, ex, ey;
    if (dir === "right") {
      sx = px + size * 0.62; sy = py + size * 0.55;
      c1x = px + size * 0.95; c1y = py + size * 0.30;
      c2x = px + size * 0.95; c2y = py + size * 0.80;
      ex = px + size * 0.68;  ey = py + size * 0.78;
    } else if (dir === "left") {
      sx = px + size * 0.38; sy = py + size * 0.55;
      c1x = px + size * 0.05; c1y = py + size * 0.30;
      c2x = px + size * 0.05; c2y = py + size * 0.80;
      ex = px + size * 0.32;  ey = py + size * 0.78;
    } else if (dir === "up") {
      sx = px + size * 0.55; sy = py + size * 0.40;
      c1x = px + size * 0.30; c1y = py + size * 0.05;
      c2x = px + size * 0.80; c2y = py + size * 0.05;
      ex = px + size * 0.78;  ey = py + size * 0.34;
    } else { // down
      sx = px + size * 0.55; sy = py + size * 0.60;
      c1x = px + size * 0.30; c1y = py + size * 0.96;
      c2x = px + size * 0.80; c2y = py + size * 0.96;
      ex = px + size * 0.78;  ey = py + size * 0.66;
    }

    ctx.lineWidth = size * 0.14;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.bezierCurveTo(c1x, c1y, c2x, c2y, ex, ey);
    ctx.stroke();
    // lighter tail tip
    ctx.strokeStyle = b.belly;
    ctx.lineWidth = size * 0.09;
    ctx.beginPath();
    ctx.arc(ex, ey, size * 0.005, 0, 7);
    ctx.stroke();
  }

  // Draw a whole cat given its cell list (absolute px coords precomputed)
  // cells: [{x, y, part}] in grid coords; has(x,y) => same-cat membership
  function drawCat(ctx, cells, breed, cellSize, offX, offY, has, blinking, flashSet) {
    // pass 1: fur blob
    cells.forEach(c => {
      const n = {
        up: has(c.x, c.y - 1), down: has(c.x, c.y + 1),
        left: has(c.x - 1, c.y), right: has(c.x + 1, c.y)
      };
      furCell(ctx, offX + c.x * cellSize, offY + c.y * cellSize, cellSize,
        breed, n, c.x, c.y, flashSet && flashSet.has(c.y));
    });
    // pass 2: features
    cells.forEach(c => {
      if (flashSet && flashSet.has(c.y)) return;
      const px = offX + c.x * cellSize, py = offY + c.y * cellSize;
      const n = {
        up: has(c.x, c.y - 1), down: has(c.x, c.y + 1),
        left: has(c.x - 1, c.y), right: has(c.x + 1, c.y)
      };
      if (c.part === "head") {
        // ears go on a side with no body attached (prefer up)
        const earSide = !n.up ? "up" : (!n.left ? "left" : (!n.right ? "right" : "down"));
        drawFace(ctx, px, py, cellSize, breed, earSide, blinking);
      } else if (c.part === "tail") {
        const dir = !n.right ? "right" : (!n.left ? "left" : (!n.up ? "up" : "down"));
        drawTail(ctx, px, py, cellSize, breed, dir);
      }
    });
  }

  // ---------- board drawing ----------
  function draw() {
    bctx.clearRect(0, 0, board.width, board.height);

    // subtle checker
    for (let y = 0; y < ROWS; y++)
      for (let x = 0; x < COLS; x++) {
        bctx.fillStyle = (x + y) % 2 ? "rgba(255,255,255,.018)" : "transparent";
        bctx.fillRect(x * CELL, y * CELL, CELL, CELL);
      }

    const flashSet = new Set(flashRows);
    const blinking = blinkTimer > 0;

    // settled cats, grouped by cat id so each draws as one animal
    const cats = new Map();
    for (let y = 0; y < ROWS; y++)
      for (let x = 0; x < COLS; x++) {
        const c = grid[y][x];
        if (!c) continue;
        if (!cats.has(c.id)) cats.set(c.id, { t: c.t, cells: [] });
        cats.get(c.id).cells.push({ x, y, part: c.part });
      }
    cats.forEach((cat, id) => {
      const has = (x, y) =>
        x >= 0 && x < COLS && y >= 0 && y < ROWS &&
        grid[y][x] && grid[y][x].id === id;
      drawCat(bctx, cat.cells, cat.t, CELL, 0, 0, has, blinking, flashSet);
    });

    if (piece && !gameOver) {
      // ghost silhouette
      let gy = 0;
      while (!collides(piece, 0, gy + 1)) gy++;
      const ghostCells = piece.cells.map(([cx, cy]) => ({
        x: piece.x + cx, y: piece.y + cy + gy
      })).filter(c => c.y >= 0);
      const gset = new Set(ghostCells.map(c => c.x + "," + c.y));
      bctx.globalAlpha = 0.16;
      ghostCells.forEach(c => {
        furCell(bctx, c.x * CELL, c.y * CELL, CELL, piece.type, {
          up: gset.has(c.x + "," + (c.y - 1)),
          down: gset.has(c.x + "," + (c.y + 1)),
          left: gset.has((c.x - 1) + "," + c.y),
          right: gset.has((c.x + 1) + "," + c.y)
        }, c.x, c.y, true);
      });
      bctx.globalAlpha = 1;

      // live cat
      const last = piece.cells.length - 1;
      const liveCells = piece.cells.map(([cx, cy], i) => ({
        x: piece.x + cx, y: piece.y + cy,
        part: i === 0 ? "head" : (i === last ? "tail" : "body")
      })).filter(c => c.y >= 0);
      const lset = new Set(
        piece.cells.map(([cx, cy]) => (piece.x + cx) + "," + (piece.y + cy))
      );
      drawCat(bctx, liveCells, piece.type, CELL, 0, 0,
        (x, y) => lset.has(x + "," + y), blinking, null);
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
    const raw = SHAPES[nextType];
    const size = 26;
    const minX = Math.min(...raw.map(c => c[0]));
    const maxX = Math.max(...raw.map(c => c[0]));
    const minY = Math.min(...raw.map(c => c[1]));
    const maxY = Math.max(...raw.map(c => c[1]));
    const ox = (nextCv.width - (maxX - minX + 1) * size) / 2 - minX * size;
    const oy = (nextCv.height - (maxY - minY + 1) * size) / 2 - minY * size;
    const last = raw.length - 1;
    const cells = raw.map(([x, y], i) => ({
      x, y, part: i === 0 ? "head" : (i === last ? "tail" : "body")
    }));
    const set = new Set(raw.map(([x, y]) => x + "," + y));
    drawCat(nctx, cells, nextType, size, ox, oy,
      (x, y) => set.has(x + "," + y), false, null);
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

  function animLoop() {
    particles.forEach(p => { p.y += p.vy; p.life -= 0.015; });
    particles = particles.filter(p => p.life > 0);

    if (blinkTimer > 0) blinkTimer--;
    else if (Math.random() < 0.004) blinkTimer = 10;

    if (running || particles.length || flashRows.length) draw();
    requestAnimationFrame(animLoop);
  }

  function newGame() {
    grid = emptyGrid();
    score = 0; lines = 0; level = 1;
    gameOver = false; paused = false; running = true;
    particles = []; flashRows = [];
    setSpeedForLevel();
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

  setInterval(updateMood, 500);

  // ---------- boot ----------
  grid = emptyGrid();
  requestAnimationFrame(animLoop);
})();
