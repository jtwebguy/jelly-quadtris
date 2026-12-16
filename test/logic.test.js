import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, W, D, N, inPlus, inCore, armToGrid, TYPES, STALE_TIME, STONE } from '../src/logic.js';

function freshGame(type = 'O') {
  const g = new Game({ seed: 42 });
  g.grid.fill(0);
  g.over = false;
  g.events = [];
  g.spawn(type);
  return g;
}

test('plus shape geometry', () => {
  let plus = 0, core = 0;
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    if (inPlus(r, c)) plus++;
    if (inCore(r, c)) core++;
  }
  assert.equal(plus, N * N - 4 * D * D);
  assert.equal(core, W * W);
});

test('armToGrid maps each arm onto a distinct region outside the core', () => {
  const seen = new Set();
  for (let k = 0; k < 4; k++) for (let r = 0; r < D; r++) for (let c = D; c < D + W; c++) {
    const [gr, gc] = armToGrid(k, r, c);
    assert.ok(inPlus(gr, gc) && !inCore(gr, gc));
    seen.add(gr * N + gc);
  }
  assert.equal(seen.size, 4 * W * D);
});

test('spawned piece starts in the top arm and fits', () => {
  const g = new Game({ seed: 1 });
  assert.ok(g.piece);
  assert.ok(TYPES.includes(g.piece.type));
  assert.ok(g.fits(g.piece));
  assert.equal(g.upcoming.length, 3);
});

test('piece cannot leave the top arm sideways', () => {
  const g = freshGame('O');
  for (let i = 0; i < 20; i++) g.move(-1);
  assert.equal(g.piece.c, D);
  for (let i = 0; i < 20; i++) g.move(1);
  assert.equal(g.piece.c, D + W - 2);
});

test('hard drop lands on the core', () => {
  const g = freshGame('O');
  g.hardDrop();
  assert.ok(g.get(D - 1, D + 3));
  assert.ok(g.get(D - 2, D + 3));
  assert.equal(g.get(D - 3, D + 3), 0);
});

test('completing rows next to the core clears them and scores', () => {
  const g = freshGame('O');
  for (let c = D; c < D + W - 2; c++) { g.set(D - 1, c, 3); g.set(D - 2, c, 3); }
  g.set(D - 3, D, 5); // a block above the cleared rows should fall inward
  for (let i = 0; i < 10; i++) g.move(1);
  g.score = 0;
  g.hardDrop();
  assert.equal(g.lines, 2);
  assert.equal(g.get(D - 1, D), 5, 'outer block fell toward the core');
  let left = 0;
  for (let r = 0; r < D; r++) for (let c = D; c < D + W; c++) if (g.get(r, c)) left++;
  assert.equal(left, 1);
  assert.ok(g.score >= 300);
});

test('rotating the board clockwise sends the top arm to the right arm', () => {
  const g = freshGame('I');
  g.set(D - 1, D, 4);
  assert.ok(g.rotateBoard(1));
  assert.equal(g.get(D, D + W), 4);
  assert.ok(g.rotateBoard(-1));
  assert.equal(g.get(D - 1, D), 4);
});

test('four rotations return the same grid', () => {
  const g = freshGame('I');
  g.set(D - 1, D + 2, 1); g.set(D + 3, 2, 2); g.set(N - 1, D + 5, 3); g.set(D + 7, N - 4, 6);
  g.piece = null; // keep the falling piece out of the way of the blocks
  const before = Array.from(g.grid);
  for (let i = 0; i < 4; i++) assert.ok(g.rotateBoard(1));
  assert.deepEqual(Array.from(g.grid), before);
});

test('full rows in a side arm are cleared too', () => {
  const g = freshGame('O');
  for (let r = D; r < D + W; r++) g.set(r, D + W, 2); // right arm, row touching the core
  const res = g.clearLines();
  assert.equal(res.total, 1);
  assert.equal(res.arms, 1);
  for (let r = D; r < D + W; r++) assert.equal(g.get(r, D + W), 0);
});

test('board rotation is refused when it would crush the falling piece', () => {
  const g = freshGame('O');
  const cells = g.cellsOf();
  // Put blocks in the left arm exactly where the piece would land after a CW rotation.
  // Inverse of CW: new(r,c) came from old(N-1-c, r).
  for (const [r, c] of cells) g.set(N - 1 - c, r, 7);
  const before = Array.from(g.grid);
  assert.equal(g.rotateBoard(1), false);
  assert.deepEqual(Array.from(g.grid), before);
});

test('gravity and lock delay eventually lock the piece', () => {
  const g = freshGame('T');
  for (let i = 0; i < 400 && g.get(D - 1, D + 3) === 0; i++) g.tick(0.05);
  assert.ok(g.get(D - 1, D + 3) || g.get(D - 1, D + 4) || g.get(D - 1, D + 2));
});

test('stacking the top arm to the brim ends the game', () => {
  const g = new Game({ seed: 7 });
  for (let i = 0; i < 200 && !g.over; i++) g.hardDrop();
  assert.ok(g.over);
});

test('stacks on other sides keep the game alive after rotating', () => {
  const g = new Game({ seed: 9 });
  let drops = 0;
  for (let i = 0; i < 400 && !g.over; i++) {
    g.hardDrop(); drops++;
    if (!g.over) g.rotateBoard(1);
  }
  // Spreading over four sides should survive many more pieces than one arm alone.
  const single = new Game({ seed: 9 });
  let singleDrops = 0;
  for (let i = 0; i < 400 && !single.over; i++) { single.hardDrop(); singleDrops++; }
  assert.ok(drops > singleDrops, `${drops} vs ${singleDrops}`);
});

test('a side left alone for STALE_TIME turns its blocks to stone', () => {
  const g = freshGame('I');
  g.set(D, D + W, 3);                  // a block on the right side
  g.sideAge = [0, 0, 0, STALE_TIME - 0.1];
  g.piece.r = -1;                      // keep the falling piece airborne
  g.fallT = -1e9;
  g.tick(0.05);
  assert.equal(g.get(D, D + W), 3, 'not yet');
  g.tick(0.1);
  assert.equal(g.get(D, D + W), STONE);
  assert.ok(g.events.some((e) => e.type === 'stale' && e.arm === 3));
});

test('landing a piece resets the side facing up', () => {
  const g = freshGame('O');
  g.sideAge = [20, 20, 20, 20];
  g.hardDrop();
  assert.equal(g.sideAge[0], 0);
  assert.equal(g.sideAge[1], 20);
});

test('side ages rotate with the board', () => {
  const g = freshGame('I');
  g.sideAge = [0, 1, 2, 3];
  assert.ok(g.rotateBoard(1));
  assert.deepEqual(g.sideAge, [1, 2, 3, 0]); // old top is now on the right
  assert.ok(g.rotateBoard(-1));
  assert.deepEqual(g.sideAge, [0, 1, 2, 3]);
});

test('rows containing stone never clear', () => {
  const g = freshGame('O');
  for (let c = D; c < D + W; c++) g.set(D - 1, c, 2);
  g.set(D - 1, D, STONE);
  const res = g.clearLines();
  assert.equal(res.total, 0);
});
