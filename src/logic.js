// Jelly Quadtris — pure game logic (no rendering, runs in browser and Node).
//
// The playfield is a plus shape: a solid W×W core in the middle with four
// arms (wells) W wide and D deep sticking out of each side. Pieces always
// fall from the top of the screen toward the side of the core that is
// currently facing up. Rotating the board turns the core (and everything
// stacked on it) 90°, so a different arm faces the falling piece.
//
// Grid coordinates are [row, col] in screen space: row 0 is the top edge,
// rows grow downward toward the core. The top arm is rows 0..D-1,
// cols D..D+W-1.

export const W = 8;          // core width = arm width
export const D = 10;         // arm depth
export const N = W + 2 * D;  // full grid size

export const TYPES = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];

const SHAPES = {
  I: { n: 4, cells: [[1, 0], [1, 1], [1, 2], [1, 3]] },
  O: { n: 2, cells: [[0, 0], [0, 1], [1, 0], [1, 1]] },
  T: { n: 3, cells: [[0, 1], [1, 0], [1, 1], [1, 2]] },
  S: { n: 3, cells: [[0, 1], [0, 2], [1, 0], [1, 1]] },
  Z: { n: 3, cells: [[0, 0], [0, 1], [1, 1], [1, 2]] },
  J: { n: 3, cells: [[0, 0], [1, 0], [1, 1], [1, 2]] },
  L: { n: 3, cells: [[0, 2], [1, 0], [1, 1], [1, 2]] },
};

const KICKS = [[0, 0], [0, -1], [0, 1], [0, -2], [0, 2], [-1, 0], [-1, -1], [-1, 1], [1, 0]];
const LINE_SCORE = [0, 100, 300, 500, 800];
export const LOCK_DELAY = 0.5;
export const STALE_TIME = 30;   // seconds a side can go without a new piece before it turns to stone
export const STONE = 8;         // grid value for stale gray blocks (never clear)
const MAX_LOCK_RESETS = 15;

export function shapeCells(type, rot = 0) {
  const { n, cells } = SHAPES[type];
  let out = cells;
  const t = ((rot % 4) + 4) % 4;
  for (let i = 0; i < t; i++) out = out.map(([r, c]) => [c, n - 1 - r]); // clockwise
  return out;
}

export function shapeSize(type) { return SHAPES[type].n; }

export function inCore(r, c) {
  return r >= D && r < D + W && c >= D && c < D + W;
}

export function inPlus(r, c) {
  if (r < 0 || c < 0 || r >= N || c >= N) return false;
  return (r >= D && r < D + W) || (c >= D && c < D + W);
}

// Map a cell given in "top arm" coordinates of arm k to real grid coordinates.
// k=0 top, k=1 left, k=2 bottom, k=3 right.
export function armToGrid(k, r, c) {
  for (let i = 0; i < k; i++) [r, c] = [N - 1 - c, r];
  return [r, c];
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gravityInterval(level) {
  return Math.max(0.06, 0.8 * Math.pow(0.85, level - 1));
}

export class Game {
  constructor({ seed = (Date.now() & 0xffffffff) } = {}) {
    this.rng = mulberry32(seed);
    this.reset();
  }

  reset() {
    this.grid = new Uint8Array(N * N);
    this.bag = [];
    this.queue = [];
    this.score = 0;
    this.lines = 0;
    this.level = 1;
    this.over = false;
    this.piece = null;
    this.fallT = 0;
    this.lockT = 0;
    this.lockResets = 0;
    this.sideAge = [0, 0, 0, 0]; // seconds since each screen side (k as in armToGrid) last got a piece
    this.events = [];
    this.spawn();
  }

  // 0..1 how far each screen side is toward going stale.
  staleness() {
    return this.sideAge.map((a) => Math.min(1, a / STALE_TIME));
  }

  // Turn every coloured block on side k into stone.
  petrify(k) {
    const cells = [];
    for (let r = 0; r < D; r++) {
      for (let c = D; c < D + W; c++) {
        const [gr, gc] = armToGrid(k, r, c);
        const v = this.get(gr, gc);
        if (v && v !== STONE) { this.set(gr, gc, STONE); cells.push([gr, gc]); }
      }
    }
    if (cells.length) this.events.push({ type: 'stale', arm: k, cells });
    return cells.length;
  }

  // ---------- grid helpers ----------
  get(r, c) { return this.grid[r * N + c]; }
  set(r, c, v) { this.grid[r * N + c] = v; }

  blocked(r, c) {
    if (r < 0) return !(c >= D && c < D + W); // above the board, only the top arm's columns are open
    if (!inPlus(r, c) || inCore(r, c)) return true;
    return this.grid[r * N + c] !== 0;
  }

  cellsOf(p = this.piece) {
    return shapeCells(p.type, p.rot).map(([r, c]) => [r + p.r, c + p.c]);
  }

  fits(p) {
    return this.cellsOf(p).every(([r, c]) => !this.blocked(r, c));
  }

  onGround() {
    return !!this.piece && !this.fits({ ...this.piece, r: this.piece.r + 1 });
  }

  ghost() {
    if (!this.piece) return null;
    const g = { ...this.piece };
    while (this.fits({ ...g, r: g.r + 1 })) g.r++;
    return g;
  }

  // ---------- piece flow ----------
  nextType() {
    while (this.queue.length < 4) {
      if (!this.bag.length) {
        this.bag = TYPES.slice();
        for (let i = this.bag.length - 1; i > 0; i--) {
          const j = Math.floor(this.rng() * (i + 1));
          [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]];
        }
      }
      this.queue.push(this.bag.pop());
    }
    return this.queue.shift();
  }

  // The next three pieces (nextType always leaves at least 3 in the queue).
  get upcoming() {
    return this.queue.slice(0, 3);
  }

  spawn(type = null) {
    type = type || this.nextType();
    const n = shapeSize(type);
    const minR = Math.min(...shapeCells(type, 0).map(([r]) => r));
    const p = { type, rot: 0, r: -minR, c: D + Math.floor((W - n) / 2) };
    this.piece = p;
    this.fallT = 0;
    this.lockT = 0;
    this.lockResets = 0;
    if (!this.fits(p)) {
      this.gameOver();
      return false;
    }
    this.events.push({ type: 'spawn', piece: { ...p } });
    return true;
  }

  gameOver() {
    this.over = true;
    this.events.push({ type: 'gameover', score: this.score });
  }

  touchLock() {
    if (this.onGround() && this.lockResets < MAX_LOCK_RESETS) {
      this.lockT = 0;
      this.lockResets++;
    }
  }

  move(dc) {
    if (this.over || !this.piece) return false;
    const p = { ...this.piece, c: this.piece.c + dc };
    if (!this.fits(p)) return false;
    this.piece = p;
    this.touchLock();
    this.events.push({ type: 'move' });
    return true;
  }

  rotate(dir = 1) {
    if (this.over || !this.piece || this.piece.type === 'O') return false;
    const rot = (this.piece.rot + dir + 4) % 4;
    for (const [dr, dc] of KICKS) {
      const p = { ...this.piece, rot, r: this.piece.r + dr, c: this.piece.c + dc };
      if (this.fits(p)) {
        this.piece = p;
        this.touchLock();
        this.events.push({ type: 'rotate' });
        return true;
      }
    }
    return false;
  }

  softDrop() {
    if (this.over || !this.piece) return false;
    const p = { ...this.piece, r: this.piece.r + 1 };
    if (!this.fits(p)) return false;
    this.piece = p;
    this.fallT = 0;
    this.score += 1;
    return true;
  }

  hardDrop() {
    if (this.over || !this.piece) return 0;
    let dist = 0;
    while (this.fits({ ...this.piece, r: this.piece.r + 1 })) { this.piece.r++; dist++; }
    this.score += dist * 2;
    this.events.push({ type: 'harddrop', dist });
    this.lock();
    return dist;
  }

  // Rotate the whole board (core + every stack). dir = 1 clockwise, -1 counter-clockwise.
  // Fails (returns false) if the falling piece would overlap the rotated stacks.
  rotateBoard(dir = 1) {
    if (this.over) return false;
    const old = this.grid;
    const g = new Uint8Array(N * N);
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const v = old[r * N + c];
        if (!v) continue;
        if (dir > 0) g[c * N + (N - 1 - r)] = v;
        else g[(N - 1 - c) * N + r] = v;
      }
    }
    this.grid = g;
    if (this.piece && !this.fits(this.piece)) {
      this.grid = old;
      this.events.push({ type: 'boardblocked', dir });
      return false;
    }
    if (this.onGround()) this.touchLock(); else this.lockT = 0;
    // Side ages travel with the sides. CW moves top(0)->right(3), left(1)->top(0), etc.
    const a = this.sideAge;
    this.sideAge = dir > 0 ? [a[1], a[2], a[3], a[0]] : [a[3], a[0], a[1], a[2]];
    this.events.push({ type: 'board', dir });
    return true;
  }

  lock() {
    const p = this.piece;
    const cells = this.cellsOf(p);
    const color = TYPES.indexOf(p.type) + 1;
    let above = false;
    for (const [r, c] of cells) {
      if (r < 0) { above = true; continue; }
      this.set(r, c, color);
    }
    this.piece = null;
    this.sideAge[0] = 0; // the side facing up just got fed
    this.events.push({ type: 'lock', cells, color });
    if (above) { this.gameOver(); return; }
    const res = this.clearLines();
    if (res.total) {
      const base = (LINE_SCORE[Math.min(res.total, 4)] + Math.max(0, res.total - 4) * 300) * this.level;
      this.score += base * res.arms;
      this.lines += res.total;
      const newLevel = 1 + Math.floor(this.lines / 10);
      if (newLevel !== this.level) {
        this.level = newLevel;
        this.events.push({ type: 'levelup', level: newLevel });
      }
      this.events.push({ type: 'clear', ...res });
    }
    this.spawn();
  }

  clearLines() {
    const cleared = [];
    const armRows = [];
    let total = 0, arms = 0;
    for (let k = 0; k < 4; k++) {
      const full = [];
      for (let r = 0; r < D; r++) {
        let ok = true;
        for (let c = D; c < D + W; c++) {
          const [gr, gc] = armToGrid(k, r, c);
          const v = this.get(gr, gc);
          if (!v || v === STONE) { ok = false; break; }
        }
        if (ok) full.push(r);
      }
      if (!full.length) continue;
      arms++;
      total += full.length;
      armRows.push({ arm: k, rows: full });
      for (const r of full) {
        for (let c = D; c < D + W; c++) {
          const [gr, gc] = armToGrid(k, r, c);
          cleared.push({ r: gr, c: gc, v: this.get(gr, gc), arm: k });
        }
      }
      // Compact: rows nearer the core are at r = D-1; outer rows fall inward.
      for (let c = D; c < D + W; c++) {
        const keep = [];
        for (let r = D - 1; r >= 0; r--) {
          if (!full.includes(r)) { const [gr, gc] = armToGrid(k, r, c); keep.push(this.get(gr, gc)); }
        }
        for (let r = D - 1, i = 0; r >= 0; r--, i++) {
          const [gr, gc] = armToGrid(k, r, c);
          this.set(gr, gc, i < keep.length ? keep[i] : 0);
        }
      }
    }
    return { cleared, armRows, total, arms };
  }

  // Advance time. Returns nothing; inspect this.events for what happened.
  tick(dt) {
    if (this.over || !this.piece) return;
    for (let k = 0; k < 4; k++) {
      this.sideAge[k] += dt;
      if (this.sideAge[k] >= STALE_TIME) this.petrify(k);
    }
    const interval = gravityInterval(this.level);
    this.fallT += dt;
    while (this.fallT >= interval) {
      this.fallT -= interval;
      const p = { ...this.piece, r: this.piece.r + 1 };
      if (this.fits(p)) this.piece = p; else { this.fallT = 0; break; }
    }
    if (this.onGround()) {
      this.lockT += dt;
      if (this.lockT >= LOCK_DELAY) this.lock();
    } else {
      this.lockT = 0;
    }
  }

  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }

  // Fill fraction (0..1) of each arm, for the HUD danger meters. k as in armToGrid.
  armHeights() {
    const out = [];
    for (let k = 0; k < 4; k++) {
      let h = 0;
      for (let r = 0; r < D; r++) {
        let any = false;
        for (let c = D; c < D + W; c++) {
          const [gr, gc] = armToGrid(k, r, c);
          if (this.get(gr, gc)) { any = true; break; }
        }
        if (any) { h = D - r; break; }
      }
      out.push(h / D);
    }
    return out;
  }
}
