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
 * Scores go on the first tab of the sheet, with the columns
 * Date | Name | Score | Lines | Level (the header row is added automatically).
 */

const MAX_NAME = 12;
const MAX_SCORE = 50000000;

function sheet_() {
  const sh = SpreadsheetApp.getActive().getSheets()[0];
  if (sh.getLastRow() === 0) {
    sh.appendRow(['Date', 'Name', 'Score', 'Lines', 'Level']);
    sh.setFrozenRows(1);
  }
  return sh;
}

function allScores_() {
  const sh = sheet_();
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 5).getValues()
    .filter((r) => r[1] !== '' && r[2] !== '')
    .map((r) => ({
      date: r[0] instanceof Date ? r[0].toISOString() : String(r[0]),
      name: String(r[1]),
      score: Number(r[2]) || 0,
      lines: Number(r[3]) || 0,
      level: Number(r[4]) || 1,
    }))
    .sort((a, b) => b.score - a.score);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// GET ?n=10 -> { ok, scores: [...] }
function doGet(e) {
  const n = Math.max(1, Math.min(50, Number((e && e.parameter && e.parameter.n) || 10)));
  return json_({ ok: true, scores: allScores_().slice(0, n) });
}

// POST body (text/plain JSON): { name, score, lines, level } -> { ok, rank, scores }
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
  const score = Math.floor(Number(d.score));
  const lines = Math.floor(Number(d.lines));
  const level = Math.floor(Number(d.level));

  if (!name) return json_({ ok: false, error: 'Please enter a name' });
  if (!(score > 0 && score <= MAX_SCORE)) return json_({ ok: false, error: 'Invalid score' });
  if (!(lines >= 0 && lines < 100000) || !(level >= 1 && level < 1000)) return json_({ ok: false, error: 'Invalid stats' });
  // Rough sanity check: you can't score wildly more than your lines allow.
  if (score > (lines + 5) * 2400 * level + 20000) return json_({ ok: false, error: 'Score rejected' });

  // Light flood protection: one submission per name every 10 seconds.
  const cache = CacheService.getScriptCache();
  const key = 'n:' + name.toLowerCase();
  if (cache.get(key)) return json_({ ok: false, error: 'Slow down a little' });
  cache.put(key, '1', 10);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    sheet_().appendRow([new Date(), name, score, lines, level]);
  } finally {
    lock.releaseLock();
  }

  const scores = allScores_();
  const rank = scores.filter((s) => s.score > score).length + 1;
  return json_({ ok: true, rank, scores: scores.slice(0, 10) });
}
