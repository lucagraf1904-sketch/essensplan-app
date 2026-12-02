// Fortschrittsringe (Richtung F3, v77): reine Anzeige, ändert keine Daten.
// ringsHtml([{ value, max, color, label, sub, text }]) → Karte mit bis zu vier Ringen.
// color: CSS-Farbe oder Variable (z. B. 'var(--blue)'). Über dem Ziel (over) wird der Ring rot.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const R = 30, C = +(2 * Math.PI * R).toFixed(2);

export function ring({ value = 0, max = 1, color = 'var(--tint)', label = '', sub = '', text, over = false }) {
  const f = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const col = over ? 'var(--red)' : color;
  return `<div class="rg" role="img" aria-label="${esc(label)}: ${esc(text ?? value)}${sub ? ', ' + esc(sub) : ''}">
    <div class="rg-w" style="color:${col}"><svg viewBox="0 0 74 74" aria-hidden="true">
      <circle class="rg-tr" cx="37" cy="37" r="${R}"/>
      <circle class="rg-pr" cx="37" cy="37" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="${(C * (1 - f)).toFixed(2)}" style="--c:${C}"/></svg>
      <span class="rg-v">${esc(text ?? value)}</span></div>
    <div class="rg-l"><b>${esc(label)}</b>${sub ? esc(sub) : ''}</div></div>`;
}
export const ringsHtml = (list, cls = '') => list.length ? `<div class="rings ${cls}">${list.map(ring).join('')}</div>` : '';
