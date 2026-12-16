// Leaderboard client for the Google Sheets / Apps Script backend.
import { SCORES_URL } from './config.js?v=8';

// A random ID for this browser, so each player keeps one row (their best score).
function playerId() {
  let id = '';
  try { id = localStorage.getItem('jq-id') || ''; } catch (e) { /* storage unavailable */ }
  if (!/^[a-zA-Z0-9-]{8,40}$/.test(id)) {
    id = (crypto.randomUUID && crypto.randomUUID()) ||
      Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem('jq-id', id); } catch (e) { /* this session only */ }
  }
  return id;
}
const ID = playerId();

async function getJSON(res) {
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export const leaderboard = {
  enabled: !!SCORES_URL,
  id: ID,

  // -> { scores: [{name, score, me}], you: {rank, score, name} | null }
  async top(n = 10) {
    const j = await getJSON(await fetch(`${SCORES_URL}?n=${n}&id=${encodeURIComponent(ID)}`, { cache: 'no-store' }));
    if (!j.ok) throw new Error(j.error || 'Could not load scores');
    return { scores: j.scores, you: j.you || null };
  },

  // text/plain keeps this a "simple" request, so the browser skips the CORS preflight
  // that Apps Script can't answer.
  async submit({ name, score, lines, level }) {
    const res = await fetch(SCORES_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ id: ID, name, score, lines, level }),
    });
    const j = await getJSON(res);
    if (!j.ok) throw new Error(j.error || 'Could not save score');
    return j; // { rank, best, improved, scores }
  },
};
