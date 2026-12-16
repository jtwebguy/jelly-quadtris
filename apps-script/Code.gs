/**
 * Jelly Quadtris leaderboard: a tiny JSON API on top of a Google Sheet.
 *
 * Setup (once):
 *  1. Open the sheet, then Extensions > Apps Script.
 *  2. Replace the contents of Code.gs with this file and save.
 *  3. Deploy > New deployment > type "Web app".
 *       Execute as: Me
 *       Who has access: Anyone
 *  4. Copy the web app URL (ends in /exec) into src/config.js in the game.
 *
 * Updating later: paste the new code, save, then Deploy > Manage deployments >
 * (pencil) Edit > Version: New version > Deploy. The URL stays the same.
 *
 * Scores go on the first tab of the sheet, with the columns
 * Date | Name | Score | Lines | Level | Player ID (the header row is added automatically).
 * Each browser has its own random Player ID and keeps ONE row: its best score.
 */

const MAX_NAME = 12;
const MAX_SCORE = 50000000;
const COLS = 6;
const HEADERS = ['Date', 'Name', 'Score', 'Lines', 'Level', 'Player ID'];

function sheet_() {
  const sh = SpreadsheetApp.getActive().getSheets()[0];
  if (sh.getLastRow() === 0) {
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
  } else if (sh.getRange(1, 6).getValue() === '') {
    sh.getRange(1, 6).setValue('Player ID'); // upgrade a sheet made by the first version
  }
  return sh;
}

function rows_() {
  const sh = sheet_();
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, COLS).getValues().map((r, i) => ({
    row: i + 2,
    date: r[0] instanceof Date ? r[0].toISOString() : String(r[0]),
    name: String(r[1]),
    score: Number(r[2]) || 0,
    lines: Number(r[3]) || 0,
    level: Number(r[4]) || 1,
    id: String(r[5] || ''),
  })).filter((s) => s.name !== '' && s.score > 0);
}

// Best entry per player (older rows without an ID count as their own player).
function board_(myId) {
  const best = {};
  for (const s of rows_()) {
    const key = s.id || 'row' + s.row;
    if (!best[key] || s.score > best[key].score) best[key] = s;
  }
  return Object.values(best)
    .sort((a, b) => b.score - a.score)
    .map((s) => ({ name: s.name, score: s.score, lines: s.lines, level: s.level, date: s.date, me: !!myId && s.id === myId }));
}

function cleanId_(v) {
  const id = String(v || '').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 40);
  return id.length >= 8 ? id : '';
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// GET ?n=10&id=<player id> -> { ok, scores: [...], you: {rank, score} | null }
function doGet(e) {
  const p = (e && e.parameter) || {};
  const n = Math.max(1, Math.min(50, Number(p.n || 10)));
  const id = cleanId_(p.id);
  const all = board_(id);
  const i = all.findIndex((s) => s.me);
  return json_({ ok: true, scores: all.slice(0, n), you: i >= 0 ? { rank: i + 1, score: all[i].score, name: all[i].name } : null });
}

// POST body (text/plain JSON): { id, name, score, lines, level }
//   -> { ok, rank, best, improved, scores }
function doPost(e) {
  let d;
  try {
    d = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'Bad request' });
  }

  // Letters, numbers, spaces and _ . - only. Also blocks spreadsheet formulas (= + @).
  const name = String(d.name || '')
    .replace(/[^\p{L}\p{N} _.\-]/gu, '')
    .replace(/^[\s\-.]+/, '')
    .trim()
    .slice(0, MAX_NAME);
  const id = cleanId_(d.id);
  const score = Math.floor(Number(d.score));
  const lines = Math.floor(Number(d.lines));
  const level = Math.floor(Number(d.level));

  if (!name) return json_({ ok: false, error: 'Please enter a name' });
  if (!id) return json_({ ok: false, error: 'Missing player ID' });
  if (!(score > 0 && score <= MAX_SCORE)) return json_({ ok: false, error: 'Invalid score' });
  if (!(lines >= 0 && lines < 100000) || !(level >= 1 && level < 1000)) return json_({ ok: false, error: 'Invalid stats' });
  // Rough sanity check: you can't score wildly more than your lines allow.
  if (score > (lines + 5) * 2400 * level + 20000) return json_({ ok: false, error: 'Score rejected' });

  // Light flood protection: one save per player every 10 seconds.
  const cache = CacheService.getScriptCache();
  const key = 'p:' + id;
  if (cache.get(key)) return json_({ ok: false, error: 'Slow down a little' });
  cache.put(key, '1', 10);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  let improved = false;
  try {
    const sh = sheet_();
    const mine = rows_().filter((s) => s.id === id);
    const keep = mine.sort((a, b) => b.score - a.score)[0];
    if (!keep) {
      sh.appendRow([new Date(), name, score, lines, level, id]);
      improved = true;
    } else {
      if (score > keep.score) {
        sh.getRange(keep.row, 1, 1, COLS).setValues([[new Date(), name, score, lines, level, id]]);
        improved = true;
      } else if (keep.name !== name) {
        sh.getRange(keep.row, 2).setValue(name); // renamed, same player
      }
      // tidy up any older duplicates for this player (bottom-up so row numbers stay valid)
      mine.filter((s) => s.row !== keep.row).map((s) => s.row).sort((a, b) => b - a)
        .forEach((r) => sh.deleteRow(r));
    }
  } finally {
    lock.releaseLock();
  }

  const all = board_(id);
  const i = all.findIndex((s) => s.me);
  return json_({ ok: true, improved, rank: i + 1, best: i >= 0 ? all[i].score : score, scores: all.slice(0, 10) });
}
