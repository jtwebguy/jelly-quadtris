// Leaderboard client for the Google Sheets / Apps Script backend.
import { SCORES_URL } from './config.js?v=5';

async function getJSON(res) {
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export const leaderboard = {
  enabled: !!SCORES_URL,

  async top(n = 10) {
    const j = await getJSON(await fetch(`${SCORES_URL}?n=${n}`, { cache: 'no-store' }));
    if (!j.ok) throw new Error(j.error || 'Could not load scores');
    return j.scores;
  },

  // text/plain keeps this a "simple" request, so the browser skips the CORS preflight
  // that Apps Script can't answer.
  async submit({ name, score, lines, level }) {
    const res = await fetch(SCORES_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ name, score, lines, level }),
    });
    const j = await getJSON(res);
    if (!j.ok) throw new Error(j.error || 'Could not save score');
    return j; // { rank, scores }
  },
};
