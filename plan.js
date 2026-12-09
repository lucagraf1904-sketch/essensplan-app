// Essensplan (Wochenplan) mit Gerichten und Dienstplan.
// Regeln aus „Essensplan-Logik v1“ (Doc vom 21./22.11.2026), vereinfacht für v1:
// bald Ablaufendes zuerst, Vorrat nutzen, aktuelle Angebote, Lieblingsgerichte, lange nicht Gegessenes, 2× Fisch, höchstens 2× Rind,
// keine Wiederholung, lange Gerichte eher am Wochenende, Schichten (Nacht: leicht; Spät: Dose; Vortag: vorkochen).
// Noch nicht drin: Nährstoffkonto (BLS-Daten), Kalorien je Zubereitungsart. Der Plan liegt unter 'speisekammer.plan' (Haushalt).
import { isoLocal, isFoodCat } from './categories.js';
import { activeRecipes, loadRecipes, STARTERS, KINDS, TAGS, addStarters, upsertRecipe, updateRecipe, deleteRecipe, markCooked, recipeFromParts, parseRecipeText, needFromLine } from './recipes.js';
import { SHIFTS, SHIFT_ORDER, SOURCES as SHIFT_SOURCES, shiftsOn, shiftOf, setShift, mealAdvice, shiftDay, shiftConf, setShiftConf, setShiftDay } from './shifts.js';
import { getSettings, setSetting } from './settings.js';
import { getMeals } from './meals.js';
import { offersFor, chainName } from './offers.js';
import { loadMeds } from './meds.js';
import { GRUNDSTOCK, GRUNDSTOCK_SOURCE } from './suggestions.js';
import { ringsHtml } from './rings.js';

let goalsOpen = false;
let planSw = { close() {}, eat: () => false }; // Wischgeste im Plan (v79), kommt aus app.js (makeSwipe)
const dayOpen = new Map(); // Datum -> aufgeklappt (Nutzerwahl); Standard: nur heute
const PLAN_KEY = 'speisekammer.plan', SHOP_KEY = 'speisekammer.shopping';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = n => (+n).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
const DAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00'); d.setDate(d.getDate() + n); return isoLocal(d); };
const daysTo = iso => Math.round((new Date(iso + 'T12:00') - new Date(isoLocal() + 'T12:00')) / 86400000);
const has = (items, w) => items.find(i => i.qty > 0 && i.category !== 'Reste' && i.name.toLowerCase().includes(w));
const fmtMin = m => m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ' ' + (m % 60) + ' min' : ''}` : `${m} min`;
const dayLabel = iso => { const d = new Date(iso + 'T12:00'), t = daysTo(iso); return `${t === 0 ? 'Heute' : t === 1 ? 'Morgen' : DAYS[d.getDay()]}, ${d.getDate()}.${d.getMonth() + 1}.`; };

const BREAKFASTS = [
  { title: 'Dinkel-Vollkorn-Toast mit Ei und Paprika', need: [['toast', 'Dinkel-Vollkorn-Toast'], ['eier', 'Eier']] },
  { title: 'Roggen-Vollkornbrot mit Käse und Gurke', need: [['roggen', 'Roggen-Vollkornbrot'], ['gouda', 'Gouda']] },
  { title: 'Naturjoghurt mit Apfel und Haferflocken', need: [['joghurt', 'Naturjoghurt'], ['äpfel', 'Äpfel'], ['hafer', 'Haferflocken']] },
  { title: 'Dinkel-Vollkorn-Toast mit Quark und Tomate', need: [['toast', 'Dinkel-Vollkorn-Toast'], ['quark', 'Magerquark']] },
  { title: 'Laugenbrezel mit Käse und Obst (Wochenend-Ausnahme)', need: [['laugen', 'Laugenbrezel'], ['gouda', 'Gouda']], weekend: true },
];

let ctx = null, view = 'week', items = [], offers = [];
const loadPlan = () => { try { return JSON.parse(localStorage.getItem(PLAN_KEY)); } catch { return null; } };
const stable = d => JSON.stringify(Object.fromEntries(Object.entries(d).filter(([k]) => k !== 't').sort(([a], [b]) => a.localeCompare(b))));
function savePlan(p) {
  // Änderungszeit je Tag (t): Beim Abgleich mit dem anderen Handy gewinnt der zuletzt geänderte Tag
  const oldDays = loadPlan()?.days ?? [];
  for (const d of p.days) { const o = oldDays.find(x => x.date === d.date); d.t = o && stable(o) === stable(d) ? (o.t ?? 0) : Date.now(); }
  localStorage.setItem(PLAN_KEY, JSON.stringify(p));
  try { syncDigest(p); } catch (e) { console.warn('Alexa-Plan', e); }
  // Für pünktliche Push-Erinnerungen (Edge Function „reminders“ liest meal_plan)
  ctx?.store?.savePlanRows?.(p.days.map(d => { const m = mealOf(d); return { date: d.date, title: m.title, method: m.method, minutes: m.min, status: d.status }; })).catch?.(e => console.warn('Plan-Abgleich', e));
}
// Plan für Alexa (Edge Function „alexa“ liest speisekammer.alexaDigest): 8 Tage mit Gericht, Dauer, Schritten, Zutaten.
const DIGEST_KEY = 'speisekammer.alexaDigest';
function syncDigest(p = loadPlan()) {
  if (!p?.days) return;
  const s = getSettings(), t0 = isoLocal(), t1 = addDays(t0, 8);
  const days = p.days.filter(d => d.date >= t0 && d.date <= t1).map(d => {
    const m = mealOf(d), r = d.leftover ? null : recipe(d.dinner);
    return { date: d.date, title: m.title, min: m.min || 0, method: m.method || '', status: d.status, ideas: Object.fromEntries(getMeals(s).filter(x => x.mode === 'idea').map((x, k) => [x.key, ideaText(d, x, k)])),
      steps: (r?.steps ?? []).slice(0, 40).map(x => String(x).slice(0, 400)), need: d.leftover ? [] : needOf(d, r).map(([, n]) => n) };
  });
  // Gerichteliste für „Heute gibt es …“ / „Tausche das Abendessen“ (Alexa ordnet gesprochene Namen zu)
  const seen = new Set(), recipes = [];
  for (const r of [...loadRecipes(), ...STARTERS]) { if (!r?.id || seen.has(r.id) || r.paused) continue; seen.add(r.id); recipes.push({ id: r.id, title: r.title, min: r.min || 0, ...(r.store ? { store: true } : {}) }); }
  const dg = { days, meals: getMeals(s).map(m => ({ key: m.key, name: m.name, from: m.from, to: m.to, warm: m.warm, mode: m.mode, main: m.main })), recipes: recipes.slice(0, 150), dinnerAt: s.dinnerAt, dinnerAuto: s.dinnerAuto !== false };
  const cur = localStorage.getItem(DIGEST_KEY), next = JSON.stringify(dg);
  if (cur !== next) localStorage.setItem(DIGEST_KEY, next);
}
// Von Alexa als gekocht gemeldet (usedPending): einmal nach den verbrauchten Zutaten fragen, wie beim Antippen von „Gekocht“
let pendBusy = false;
async function handlePending() {
  const p = loadPlan(); if (pendBusy || !p?.days?.some(d => d.usedPending || d.eatPending)) return;
  pendBusy = true;
  try {
    const todo = p.days.filter(d => d.usedPending), ate = p.days.filter(d => d.eatPending);
    for (const d of todo) delete d.usedPending;
    for (const d of ate) delete d.eatPending;
    savePlan(p);
    for (const d of todo) { const r = d.leftover ? null : recipe(d.dinner); if (!r) continue; markCooked(r.id, d.date); await askUsed(needOf(d, r)); }
    // Per Alexa „anders gegessen“ gemeldet: Fenster „Was wurde gegessen?“ mit dem Namen vorbelegt, damit der Vorrat stimmt
    if (ate[0]) await openEat(ate[0].date, ate[0].title);
  } finally { pendBusy = false; }
}
// Tiefkühlware, die aufgetaut werden muss (nicht: Fischstäbchen, Pommes … laut Einstellung „noThaw“)
const noThawWord = n => (getSettings().noThaw ?? []).find(w => String(n ?? '').toLowerCase().includes(w));
const needsThaw = it => !!(it?.frozenAt && !noThawWord(it.name));
const foodItems = async () => (await ctx.store.listItems()).filter(i => isFoodCat(i.category)); // Badezimmer/Haushalt nie im Plan
const needOf = (d, r) => d?.need ?? r?.need ?? [];
const needLabel = n => n[2] ? `${n[1]} (${n[2]})` : n[1];
const recipe = id => loadRecipes().find(r => r.id === id) ?? STARTERS.find(r => r.id === id);
function mealOf(d) {
  if (d.leftover) return { title: d.leftover.name, method: 'Aufwärmen', min: 10 };
  const r = recipe(d.dinner); return r ? { title: r.title, method: r.method, min: r.min } : { title: d.title ?? 'Gericht gelöscht', method: '', min: 0 };
}

// ---------- Planung ----------
// Nur selbst gewählte Ausschlüsse (Einstellungen). Erkrankungen und Medikamente ändern den Plan nie automatisch (Luca 23.11.2026).
function excludedBy(r) {
  const ex = getSettings().planExclude ?? []; if (!ex.length) return null;
  const hay = [r.title, ...(r.need ?? []).flat(), ...(r.ingredients ?? [])].join(' ').toLowerCase();
  return ex.find(e => hay.includes(e.w)) ?? null;
}
function score(r, i, date, chosen, forgottenUsed) {
  const s = getSettings(), prefs = s.prefs ?? [], why = [];
  let p = 0;
  const meat = ['rind', 'schwein', 'gefluegel'];
  if (prefs.includes('vegetarisch') && (meat.includes(r.kind) || r.kind === 'fisch')) return null;
  if (excludedBy(r)) return null;
  // Schalter „Nur aus dem Vorrat“: Gerichte, bei denen etwas fehlt, kommen gar nicht infrage
  if (s.planOnlyPantry && (r.need ?? []).some(([w]) => !has(items, w))) return null;
  if (chosen.some(c => c.id === r.id)) p -= 10;
  // Vorrat und Ablauf
  let usedMain = false;
  for (const [w, n] of r.need ?? []) {
    const it = has(items, w); if (!it) continue;
    const d = it.expiry && !it.frozenAt ? daysTo(it.expiry) : 99;
    if (i > Math.max(d, 0)) continue; // bis dahin abgelaufen
    if (!usedMain && chosen.some(c => c.need?.[0]?.[0] === w) && r.need[0][0] === w) continue; // Hauptzutat schon verplant
    usedMain = true;
    if (it.frozenAt) { p += 1; if (i === 0 && !r.fromFrozenOk) p -= 2; else why.push(`${it.name} ist eingefroren da`); }
    else if (d <= 1) { p += 5; why.push(`${it.name} läuft ${d <= 0 ? 'heute' : 'morgen'} ab`); }
    else if (d <= 3) { p += 3.5; why.push(`${it.name} läuft in ${d} Tagen ab`); }
    else if (d <= 7) { p += 1.5; why.push(`${it.name} ist da`); }
    else p += 1;
  }
  // Angebote für fehlende Zutaten
  let offerWhy = null;
  for (const [w, n] of r.need ?? []) {
    if (has(items, w)) continue;
    const o = offersFor(n, offers)[0];
    if (o) { p += 1.5; offerWhy ??= `🏷️ ${n} im Angebot (${chainName(o.chain)} ${eur(o.price)})`; }
  }
  if (offerWhy) why.push(offerWhy);
  // Vorlieben
  if (r.fav) { p += 2; why.push('Lieblingsgericht'); }
  if (r.kind === 'schwein' && prefs.includes('keinSchwein')) p -= 4;
  const meatN = chosen.filter(c => meat.includes(c.kind)).length;
  if (prefs.includes('wenigFleisch') && meat.includes(r.kind) && meatN >= 2) p -= 3;
  // Wochenregeln (Schalter „planHealthRules“)
  if (s.planHealthRules) {
    const fish = chosen.filter(c => c.kind === 'fisch').length, beef = chosen.filter(c => c.kind === 'rind').length, veg = chosen.filter(c => c.kind === 'veggie').length;
    const wf = s.weekFish ?? 2, wb = s.weekBeef ?? 1, wv = s.weekVeg ?? 0, wg = s.weekVegG ?? 0;
    if (r.kind === 'fisch' && fish < wf) { p += 2; if (i >= 3) why.push(`Fischabend (Ziel ${wf}× pro Woche)`); }
    if (r.kind === 'fisch' && fish >= wf) p -= wf ? 3 : 6;
    if (r.kind === 'rind' && beef >= wb) p -= wb ? 4 : 6;
    if (r.kind === 'veggie' && veg < wv) { p += 2; if (i >= 3) why.push(`Vegetarischer Abend (Ziel ${wv}× pro Woche)`); }
    if (wg && r.veg) p += r.veg >= wg ? 1 : -1;
  }
  // Abwechslung
  const prev = chosen.at(-1);
  if (prev && prev.kind === r.kind && r.kind !== 'veggie') p -= 1.5;
  // Lange nicht gegessen (höchstens 2× pro Woche)
  const since = r.last ? daysTo(r.last) * -1 : null;
  if (forgottenUsed < 2 && r.count && since != null && since >= 28) { p += 2; why.push(`Lange nicht gegessen (${Math.round(since / 7)} Wochen)`); }
  // Lange Gerichte eher am Wochenende
  const wd = new Date(date + 'T12:00').getDay();
  if (wd >= 1 && wd <= 5 && r.min > 60) p -= 1.5;
  // Schichten
  const sh = shiftsOn(date);
  if (sh.some(x => x.code === 'N')) {
    if (r.tags?.includes('leicht')) { p += 2.5; why.push('leicht, passt vor die Nachtschicht'); }
    if ((r.kcal ?? 0) > 600) p -= 2;
  }
  if (sh.some(x => x.code === 'S') && r.min > 45) p -= 1.5; // Spätschicht: wer zu Hause ist, kocht eher kurz
  const tomorrow = shiftsOn(addDays(date, 1));
  if (tomorrow.some(x => (x.code === 'S' || x.code === 'N') && shiftDay(x.person, addDays(date, 1))?.snack) && r.tags?.includes('mitnehmen')) { p += 1; why.push('1 Portion mehr für die Dose morgen'); }
  return { p, why };
}

// Ideen für die Mahlzeiten ohne Gericht (Einstellungen → Mahlzeiten): { breakfast (alt: erste Idee), ideas: { m1: '…' } }
function ideaFor(m, k, i, date, used) {
  if (m.ideas?.length) return m.ideas[(i + k) % m.ideas.length];
  return m.warm ? 'Warme Mahlzeit nach Wahl (z. B. Reste oder Suppe)' : breakfastFor(i + k, date, used);
}
function ideaFields(i, date, used) {
  const ideas = {}; getMeals().filter(m => m.mode === 'idea').forEach((m, k) => { ideas[m.key] = ideaFor(m, k, i, date, used); });
  return { breakfast: Object.values(ideas)[0] ?? '', ideas };
}
const ideaText = (d, m, k) => d.ideas?.[m.key] ?? (k === 0 && d.breakfast ? d.breakfast : ideaFor(m, k, Math.max(0, daysTo(d.date)), d.date, new Set()));
// Kopfzeilen der Tageskarte: alle Mahlzeiten des Tages mit Zeit (Ideen aus dem Plan, sonst frisch berechnet)
function mealsHead(d) {
  const ms = getMeals(), ideaMs = ms.filter(m => m.mode === 'idea');
  return ms.filter(m => m.mode !== 'none').map(m => {
    const ico = m.warm ? '🍲' : '☀️', time = `${m.from.replace(/^0/, '')}–${m.to.replace(/^0/, '')} Uhr`;
    if (m.main) return ms.length > 1 ? `<div class="tiny muted">🍴 ${esc(m.name)} · ${time}</div>` : '';
    const txt = ideaText(d, m, ideaMs.findIndex(x => x.key === m.key));
    return `<div class="tiny muted">${ico} ${esc(m.name)} · ${time} · ${esc(txt)}</div>`;
  }).join('');
}
function breakfastFor(i, date, used) {
  const wd = new Date(date + 'T12:00').getDay();
  const bf = BREAKFASTS.filter(b => (!b.weekend || wd === 0 || wd === 6) && !excludedBy(b));
  if (!bf.filter(b => !b.weekend).length) return 'Frühstück nach Wahl';
  const urgent = bf.find(b => b.need.some(([w]) => { const it = has(items, w); return it && !it.frozenAt && it.expiry && i <= daysTo(it.expiry) && daysTo(it.expiry) <= 1 && !used.has(w); }));
  if (urgent) urgent.need.forEach(([w]) => used.add(w));
  const weekend = bf.find(b => b.weekend);
  const normal = bf.filter(b => !b.weekend);
  return (urgent ?? (weekend && wd === 0 ? weekend : normal[i % normal.length])).title;
}

function rank(i, date, chosen, forgottenUsed, exclude = []) {
  return activeRecipes().filter(r => !exclude.includes(r.id)).map(r => ({ r, sc: score(r, i, date, chosen, forgottenUsed) }))
    .filter(x => x.sc).sort((a, b) => b.sc.p - a.sc.p);
}

function build(start = isoLocal(), keep = [], dry = false) {
  const chosen = [], days = [], usedBf = new Set();
  let forgotten = 0;
  for (let i = 0; i < 7; i++) {
    const date = addDays(start, i), kept = keep.find(d => d.date === date && (d.status !== 'geplant' || d.leftover || (d.pinned && recipe(d.dinner)) || (d.need && recipe(d.dinner) && !excludedBy(recipe(d.dinner)))));
    if (kept) { days.push(kept); const r = recipe(kept.dinner); if (r) chosen.push(r); continue; }
    const best = rank(i, date, chosen, forgotten)[0];
    if (!best) { days.push({ date, dinner: null, why: [], ...ideaFields(i, date, usedBf), status: 'geplant' }); continue; }
    if (best.sc.why.some(w => w.startsWith('Lange nicht'))) forgotten++;
    chosen.push(best.r);
    days.push({ date, dinner: best.r.id, title: best.r.title, why: best.sc.why.slice(0, 3), ...ideaFields(i, date, usedBf), status: 'geplant' });
  }
  for (const k of keep) if (!days.some(x => x.date === k.date) && daysTo(k.date) >= 7 && (k.pinned || k.draft)) days.push(k); // von Hand gewählte Tage der Folgewoche bleiben
  days.sort((a, b) => a.date.localeCompare(b.date));
  const p = { start, days, made: new Date().toISOString() }; if (!dry) savePlan(p); return p;
}
function getPlan() {
  const p = loadPlan();
  if (!activeRecipes().length) return p?.days?.length ? p : { days: [] };
  if (!p || !p.days?.length || daysTo(p.days.at(-1).date) < 0) return build();
  // Vergangene Tage abschneiden, Woche nach hinten auffüllen
  if (daysTo(p.days[0].date) < 0) return rebuildFrom(p.days.filter(d => daysTo(d.date) >= 0));
  // Selbst gewählter Ausschluss neu dazugekommen: betroffene offene Tage neu planen
  if (p.days.some(d => d.status === 'geplant' && !d.leftover && recipe(d.dinner) && excludedBy(recipe(d.dinner)))) return build(isoLocal(), p.days);
  return p;
}
// Bestehende Tage behalten, nur fehlende Tage am Ende neu planen
function rebuildFrom(keep) {
  const today = isoLocal(), chosen = keep.filter(d => daysTo(d.date) < 7).map(d => recipe(d.dinner)).filter(Boolean), days = [], usedBf = new Set();
  for (let i = 0; i < 7; i++) {
    const date = addDays(today, i), k = keep.find(d => d.date === date);
    if (k) { days.push(k); continue; }
    const best = rank(i, date, chosen, 0)[0];
    if (best) chosen.push(best.r);
    days.push({ date, dinner: best?.r.id ?? null, title: best?.r.title, why: best?.sc.why.slice(0, 3) ?? [], ...ideaFields(i, date, usedBf), status: 'geplant' });
  }
  for (const k of keep) if (daysTo(k.date) >= 7) days.push(k); // schon geplante Folgewoche bleibt
  days.sort((a, b) => a.date.localeCompare(b.date));
  const p = { start: today, days, made: new Date().toISOString() }; savePlan(p); return p;
}

// Für die Abendessen-Erinnerung (app.js)
export async function getPlannedMeal(date, meal = 'dinner') {
  if (meal !== 'dinner') return null;
  const d = loadPlan()?.days?.find(x => x.date === date); if (!d || (!d.dinner && !d.leftover)) return null;
  const m = mealOf(d), r = recipe(d.dinner);
  const thaw = r && !d.leftover ? needOf(d, r).map(([w]) => has(items, w)).find(needsThaw) : null;
  return { date, meal, title: m.title, totalMinutes: m.min, method: m.method, thawFrom: thaw ? addDays(date, -1) : null, status: d.status };
}

// ---------- Anzeige ----------
const loadShop = () => { try { return JSON.parse(localStorage.getItem(SHOP_KEY)) ?? []; } catch { return []; } };
function toast(msg) {
  let t = document.getElementById('plan-toast');
  if (!t) { t = Object.assign(document.createElement('div'), { id: 'plan-toast' }); document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2500);
}
// v79: Kalender liegt unter „Mehr“ (eigene Seite #tab-cal), im Plan bleiben Woche, nächste Woche und Gerichte
const tabsHtml = s => `<div class="seg plan-views">
  <button type="button" data-view="week" class="${view === 'week' ? 'active' : ''}">Diese Woche</button>
  <button type="button" data-view="next" class="${view === 'next' ? 'active' : ''}">Nächste Woche</button>
  <button type="button" data-view="recipes" class="${view === 'recipes' ? 'active' : ''}">Gerichte</button></div>`;
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const dm = iso => { const d = new Date(iso + 'T12:00'); return `${d.getDate()}. ${MONTHS[d.getMonth()]}`; };
const monday = iso => addDays(iso, -((new Date(iso + 'T12:00').getDay() + 6) % 7));
const calOn = () => $('#tab-cal')?.classList.contains('active');

export async function render() {
  const el = $('#tab-plan'); if (!el || !ctx) return;
  [items, offers] = await Promise.all([foodItems(), ctx.allOffers().catch(() => [])]);
  const s = getSettings();
  try { syncDigest(); } catch { /* Alexa-Plan ist Beiwerk */ }
  handlePending().catch(() => {});
  if (calOn()) renderCalPage();
  el.innerHTML = `<h2>Essensplan</h2>${tabsHtml(s)}<div id="plan-body"></div>`;
  const body = $('#plan-body');
  const m0 = view === 'next' ? weekRange().ns : monday(isoLocal());
  ctx.setHead?.('plan', { pre: `${dm(m0)} – ${dm(addDays(m0, 6))}`, title: view === 'recipes' ? 'Gerichte' : view === 'next' ? 'Nächste Woche' : 'Wochenplan' });
  if (view === 'recipes') renderRecipes(body); else renderWeek(body, s, view === 'next');
  document.dispatchEvent(new CustomEvent('plan:rendered'));
}
// Kalender-Seite (aus „Mehr“): gleicher Kalender, eigener Kopf
function renderCalPage() {
  const host = $('#cal-body'); if (!host) return;
  const s = getSettings(), now = new Date(), first = new Date(now.getFullYear(), now.getMonth() + calMonth, 1);
  const ps = persons(s.myName).filter(Boolean);
  ctx.setHead?.('cal', { pre: 'Dienstplan', title: `${MONTHS[first.getMonth()]} ${first.getFullYear()}`, sub: ps.length ? `Schichten von ${ps.length > 1 ? ps.slice(0, -1).join(', ') + ' und ' + ps.at(-1) : ps[0]}` : '' });
  renderShifts(host);
}
export async function openCalendar() { items = await foodItems(); renderCalPage(); }

function shiftLine(date, s) {
  return shiftsOn(date).map(({ person }) => {
    const sd = shiftDay(person, date); if (!sd) return '';
    const a = mealAdvice(sd, person === s.myName ? { noFridge: s.workNoFridge, noMicrowave: s.workNoMicrowave, dinnerAt: s.dinnerAt } : { dinnerAt: s.dinnerAt });
    const times = `${SHIFTS[sd.code].icon} <b>${esc(person)}</b>: ${esc(a.short)} ${sd.from}–${sd.to} · Essen ${sd.main || s.dinnerAt}${sd.snack ? ` · Pause ${sd.snack}` : ''}`;
    if (!s.shiftTips || !a.tips.length) return `<div class="plan-shift tiny">${times}</div>`;
    return `<details class="plan-shift"><summary>${times}</summary><ul class="tiny">${a.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul></details>`;
  }).join('');
}

function renderWeek(body, s, next = false) {
  const recs = activeRecipes();
  if (!recs.length) {
    body.innerHTML = `<div class="tip hint"><b>Noch keine Gerichte</b><p>Der Plan wählt aus euren Gerichten. Tragt eure Lieblingsgerichte ein oder übernehmt die ${STARTERS.length} Beispielgerichte und ändert sie nach Belieben.</p>
      <div class="tip-alts"><button class="chip" data-rec="starters">Beispielgerichte übernehmen</button><button class="chip" data-rec="new">＋ Eigenes Gericht</button></div></div>`;
    return;
  }
  if (next) ensureNextWeek(false);
  const p = getPlan(), listed = new Set(loadShop().filter(x => !x.done).map(x => x.name.toLowerCase()));
  const { thisEnd, ns, ne } = weekRange(), inView = d => next ? (d.date >= ns && d.date <= ne) : d.date <= thisEnd;
  const rs = p.days.filter(d => inView(d) && d.status !== 'uebersprungen' && !d.leftover).map(d => recipe(d.dinner)).filter(Boolean);
  const fish = rs.filter(r => r.kind === 'fisch').length, meat = rs.filter(r => ['rind', 'schwein'].includes(r.kind)).length;
  const veg = Math.round(rs.reduce((a, r) => a + (r.veg ?? 0), 0) / Math.max(1, rs.length));
  const rests = items.filter(i => i.category === 'Reste' && !i.frozenAt && i.qty > 0 && !p.days.some(d => d.leftover?.id === i.id));
  const restDay = next ? -1 : p.days.findIndex(d => d.status === 'geplant' && !d.leftover && daysTo(d.date) >= 0);
  const ex = s.planExclude ?? [], hasInfo = (s.health ?? []).length || loadMeds().groups.length || ex.length;
  const info = hasInfo ? `<div class="tip hint tiny">ℹ️ Der Plan richtet sich nicht selbst nach Erkrankungen oder Medikamenten. Hinweise und Vorschläge stehen unter Einstellungen; Lebensmittel schließt du dort selbst aus.${ex.length ? ` Ausgeschlossen: ${ex.map(e => esc(e.label)).join(', ')}.` : ''}</div>` : '';
  const goal = (k, icon, label, def, max, suffix = '×', step = 1) => { const v = s[k] ?? def; return `<span class="goal"><span>${icon} ${label}</span><button type="button" class="chip" data-goal="${k}" data-d="${-step}" data-max="${max}" aria-label="weniger">−</button><b>${v ? v + suffix : 'aus'}</b><button type="button" class="chip" data-goal="${k}" data-d="${step}" data-max="${max}" aria-label="mehr">＋</button></span>`; };
  const goalRows = s.planHealthRules ? `<div class="goal-rows">${goal('weekFish', '🐟', 'Fisch pro Woche', 2, 5)}${goal('weekBeef', '🥩', 'Rind höchstens', 1, 5)}${goal('weekVeg', '🥦', 'Vegetarische Abende', 0, 7)}${goal('weekVegG', '🥗', 'Gemüse pro Abend mind.', 0, 500, ' g', 50)}</div>
      <p class="tiny muted">Der Plan richtet sich danach, soweit eure Gerichte es hergeben. Änderungen gelten für den Haushalt und planen die offenen Tage neu (Gekochtes bleibt).</p>` : '';
  const sumLine = `🐟 ${fish}${s.planHealthRules ? '/' + (s.weekFish ?? 2) : ''}× · 🥩 ${meat}${s.planHealthRules ? '/' + (s.weekBeef ?? 1) : ''}×${veg ? ` · 🥦 ca. ${veg} g` : ''}`;
  const only = !!s.planOnlyPantry;
  // Fast möglich: Gerichte, denen im Vorrat nur ein, zwei Zutaten fehlen
  const almost = () => { const c = activeRecipes().map(r => ({ r, m: (r.need ?? []).filter(([w]) => !has(items, w)) })).filter(x => x.m.length && x.m.length <= 2).sort((a, b) => a.m.length - b.m.length).slice(0, 3);
    return c.length ? `Fast möglich: ${c.map(x => `${esc(x.r.title)} (fehlt: ${x.m.map(n => esc(n[1])).join(', ')})`).join('; ')}. ` : ''; };
  const onlyBox = `<div class="pantry-only"><button type="button" class="chip ${only ? 'accepted' : ''}" data-pantry-only>${only ? '🏠 Nur aus dem Vorrat: AN' : '🏠 Nur aus dem Vorrat: aus'}</button>
      <p class="tiny muted">${only ? 'An: Der Plan wählt nur Gerichte, bei denen jede Zutat im Vorrat ist (Tiefkühlware zählt). Geht für einen Tag kein Gericht auf, bleibt er leer, statt dass etwas eingekauft werden muss. Die Wochenziele gelten nur unter den möglichen Gerichten und werden eventuell nicht erreicht. Geprüft wird, ob die Zutat da ist, nicht die Menge. Bereits gewählte oder angepasste Tage bleiben.' : 'Aus: Der Plan darf auch Gerichte mit Zutaten wählen, die ihr erst kaufen müsst (auf Wunsch kommen sie auf die Einkaufsliste). Ablaufendes und Vorhandenes wird trotzdem bevorzugt.'}</p></div>`;
  const fmtD = iso => { const x = new Date(iso + 'T12:00'); return `${x.getDate()}.${x.getMonth() + 1}.`; };
  const missWeek = new Map(); if (next) for (const d of p.days.filter(inView)) { const r = recipe(d.dinner); if (!r || d.status === 'uebersprungen') continue; for (const [w, n] of needOf(d, r)) if (!has(items, w) && !listed.has(n.toLowerCase())) missWeek.set(n, 1); }
  const nextBar = next ? `<div class="plan-mode"><b>Nächste Woche ${fmtD(ns)} bis ${fmtD(ne)}</b>${missWeek.size ? `<button type="button" class="chip" data-next-shop>🛒 Fehlendes auf die Liste (${missWeek.size})</button>` : '<span class="tiny muted">🛒 Alles Fehlende ist im Vorrat oder auf der Liste.</span>'}</div>
    <p class="tiny muted">Gleicher Aufbau wie diese Woche: tauschen, selbst wählen, Zutaten anpassen, überspringen. Gekocht und „Anders gegessen“ gibt es erst, wenn die Woche da ist.</p>` : '';
  // Fortschrittsringe (F3): Wochenziele und Gekochtes, nur Anzeige
  const daysV = p.days.filter(d => inView(d) && d.status !== 'uebersprungen'), cooked = daysV.filter(d => d.status === 'gekocht').length;
  const vegEve = rs.filter(r => r.kind === 'veggie').length, gF = s.weekFish ?? 2, gB = s.weekBeef ?? 1, gV = s.weekVeg ?? 0;
  const beef = rs.filter(r => r.kind === 'rind').length, pork = rs.filter(r => r.kind === 'schwein').length;
  const fishCooked = p.days.filter(d => inView(d) && d.status === 'gekocht' && recipe(d.dinner)?.kind === 'fisch').length;
  const ringBox = ringsHtml([
    { value: fish, max: gF || 1, color: 'var(--blue)', label: gF ? `Fisch ${gF}×` : 'Fisch', sub: fishCooked ? `${fishCooked} gekocht, ${fish - fishCooked} geplant` : `${fish} geplant`, text: `${fish}×` },
    { value: beef, max: Math.max(gB, 1), color: 'var(--orange)', label: `Rind max. ${gB}×`, sub: beef > gB ? 'über dem Limit' : beef === gB ? 'Limit erreicht' : `${beef} geplant`, text: `${beef}×`, over: beef > gB },
    gV ? { value: vegEve, max: gV, color: 'var(--green)', label: `Vegetarisch ${gV}×`, sub: `${vegEve} geplant`, text: `${vegEve}×` }
       : { value: pork ? 1 : 0, max: 1, color: 'var(--green)', label: 'Schwein', sub: pork ? `${pork}× geplant` : (s.prefs ?? []).includes('keinSchwein') ? 'selten, nicht geplant' : 'nicht geplant', text: `${pork}×` },
    ...(next ? [] : [{ value: cooked, max: daysV.length || 1, color: 'var(--tint)', label: 'Gekocht', sub: `von ${daysV.length} Tagen`, text: `${cooked}` }]),
  ], 'plan-rings');
  // Tagesleiste Mo–So (Entwurf 06): Punkt grün = gekocht, grau = geplant
  const m0 = next ? ns : monday(isoLocal()), wd = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  const strip = `<div class="week-strip" role="list">${wd.map((w, k) => { const date = addDays(m0, k), d = p.days.find(x => x.date === date), t = daysTo(date) === 0;
    return `<button type="button" role="listitem" class="ws-d${t ? ' today' : ''}${daysTo(date) < 0 ? ' past' : ''}" ${d ? `data-goto="${date}"` : 'disabled'} aria-label="${esc(dayLabel(date))}${d ? ': ' + esc(mealOf(d).title) : ''}">
      <span class="ws-w">${w}</span><span class="ws-n">${new Date(date + 'T12:00').getDate()}</span><i class="ws-dot ${d?.status === 'gekocht' ? 'done' : d ? '' : 'none'}"></i></button>`; }).join('')}</div>`;
  const goals = `<details class="plan-goals plan-head" ${goalsOpen ? 'open' : ''}><summary>Ziele und Regeln ändern</summary>${onlyBox}${goalRows}${info}
      <p class="tiny muted">Kalorien sind grobe Schätzungen pro Portion. Regeln: bald Ablaufendes und Vorrat zuerst, Angebote, Lieblingsgerichte, lange nicht Gegessenes, ${s.planHealthRules ? '2× Fisch, höchstens 2× Rind, ' : ''}lange Gerichte eher am Wochenende${s.shiftsOn ? ', Schichten (Hinweise nach ' + SHIFT_SOURCES + ')' : ''}. „Neu prüfen“ zeigt zuerst eine Vorschau; Gekochtes, Übersprungenes, angepasste Tage und eingeplante Reste bleiben.</p></details>`;
  const modes = `<div class="plan-mode">${next ? '<button type="button" class="chip" data-next-reroll>🎲 Neu vorschlagen</button>' : '<button type="button" class="chip" data-view="next">Nächste Woche planen ›</button>'}<button type="button" class="chip ${only ? 'accepted' : ''}" data-pantry-only>${only ? 'Nur Vorrat: an' : 'Nur Vorrat: aus'}</button>${[5, 6].includes(new Date().getDay()) && !next ? ' <span class="tiny muted">🛒 Einkaufstag: Plan für nächste Woche vorbereiten.</span>' : ''}</div>`;
  const mainName = getMeals(s).find(m => m.main)?.name ?? 'Abendessen';
  // Kompakte Zeilen (Entwurf 06/07): Antippen öffnet das Gericht, nach links wischen: Tauschen / Entfernen
  const swAct = (act, cls, icon, label) => `<button type="button" class="sw-act ${cls}" data-act="${act}">${icon}<span>${label}</span></button>`;
  const IC = ctx.swIcon ?? {};
  const rowsHtml = p.days.map((d, i) => ({ d, i })).filter(({ d }) => inView(d)).map(({ d, i }) => {
    const today = daysTo(d.date) === 0, r = d.leftover ? null : recipe(d.dinner), m = mealOf(d);
    const wdName = DAYS[new Date(d.date + 'T12:00').getDay()];
    const restBox = i === restDay && rests.length ? `<div class="plan-rest">🍲 Im Kühlschrank: ${rests.map(x => `<b>${esc(x.name)}</b> (${esc(x.qty)} ${x.qty === 1 ? 'Portion' : 'Portionen'})`).join(', ')}
        <div class="tip-alts">${rests.map(x => `<button class="chip" data-act="useleft" data-rest="${x.id}">🍽️ ${today ? 'Heute' : 'Dann'} Rest essen${rests.length > 1 ? ': ' + esc(x.name.replace(/^Rest: /, '')) : ''}</button>`).join('')}</div>
        <div class="tiny muted">Das geplante Gericht rückt dann einen Tag nach hinten. Reste höchstens 2 Tage im Kühlschrank (Verbraucherzentrale).</div></div>` : '';
    const missing = r ? needOf(d, r).filter(([w]) => !has(items, w)).map(([, n]) => n) : [];
    const toBuy = missing.filter(n => !listed.has(n.toLowerCase()));
    const thaw = r ? needOf(d, r).map(([w]) => has(items, w)).find(needsThaw) : null;
    const meta = d.leftover ? 'Reste · Aufwärmen · ca. 10 Min' : d.free ? 'Selbst eingetragen' : r ? [`${r.min} Min`, r.kcal && `${r.kcal} kcal`, ['fisch', 'rind', 'schwein', 'gefluegel', 'veggie'].includes(r.kind) && KINDS[r.kind]].filter(Boolean).join(' · ') : (s.planOnlyPantry ? 'Mit dem Vorrat geht kein Gericht ganz auf' : 'Antippen für einen Vorschlag');
    const chip = d.status === 'gekocht' ? `<span class="badge fresh">${d.leftover || d.free ? 'Gegessen' : 'Gekocht'}</span>` : d.status === 'uebersprungen' ? '<span class="badge">Entfernt</span>' : toBuy.length && !next ? `<span class="badge soon" title="Fehlt">🛒 ${toBuy.length}</span>` : '';
    const notes = [
      shiftsOn(d.date).map(({ person, code }) => `<div class="tiny muted">${SHIFTS[code].icon} ${esc(person)}: ${SHIFTS[code].label}schicht${shiftDay(person, d.date)?.from ? ` ${shiftDay(person, d.date).from}–${shiftDay(person, d.date).to}` : ''}</div>`).join(''),
      thaw ? `<div class="tiny plan-thaw">❄️ ${esc(thaw.name)} am Vorabend in den Kühlschrank legen</div>` : '',
      d.need ? '<div class="tiny plan-changed">✏️ Zutaten angepasst</div>' : '',
    ].join('');
    const acts = d.status !== 'geplant' ? swAct('undo', 'sw-edit', IC.swap ?? '↺', 'Rückgängig')
      : d.leftover ? swAct('unleft', 'sw-edit', IC.swap ?? '⇄', 'Frisch kochen')
      : swAct('swap', 'sw-swap', IC.swap ?? '⇄', r ? 'Tauschen' : 'Vorschlag') + (r ? swAct('skip', 'sw-wasted', IC.trash ?? '🗑', 'Entfernen') : swAct('pick', 'sw-edit', IC.edit ?? '✎', 'Wählen'));
    const inline = !r ? `<div class="pr-more">${mealsHead(d)}${d.leftover ? (d.status === 'gekocht' ? '' : `<div class="tip-alts"><button class="chip main-act" data-act="done">✓ Gegessen</button><button class="chip" data-act="unleft">Doch frisch kochen</button></div>`)
        : d.free ? `<div class="tip-alts"><button class="chip" data-act="eat">✏️ Ändern</button><button class="chip" data-act="savefree">📚 Als Gericht speichern</button><button class="chip" data-act="unfree">Rückgängig</button></div>`
        : `<div class="tip-alts"><button class="chip" data-act="swap">🔄 Vorschlag</button><button class="chip" data-act="pick">✏️ Selbst wählen</button></div>`}</div>` : '';
    return `<li class="plan-day swipe ${d.status}${today && !next ? ' is-today' : ''}" data-i="${i}" data-date="${d.date}">
      <div class="sw-actions sw-end">${acts}</div>
      <div class="sw-body plan-row" ${r ? 'data-act-row="view"' : 'data-act-row="toggle"'}>
        <div class="pr-top"><span class="pr-day">${wdName}</span>
          <span class="pr-ico" style="--hue:${KIND_HUE[r?.kind] ?? (d.leftover ? '#c98a3a' : '#9a9aa0')}" aria-hidden="true">${d.leftover ? '🍲' : d.free ? '🍴' : r ? KIND_ICON[r.kind] ?? '🍽️' : '❔'}</span>
          <div class="main"><div class="name">${r?.fav ? '★ ' : ''}${esc(r || d.leftover || d.free ? m.title : 'Kein passendes Gericht')}</div><div class="meta">${esc(meta)}</div>${notes}</div>
          ${chip}<span class="chev" aria-hidden="true">›</span></div>
        ${restBox}${inline}
      </div></li>`;
  }).join('');
  body.innerHTML = `${strip}
    <p class="sec-h">Wochenziele</p>${ringBox}${goals}
    <button id="plan-new" class="wide-btn" title="Plan anhand Vorrat neu prüfen">Plan anhand Vorrat neu prüfen</button>
    ${modes}${nextBar}
    <p class="sec-h"><span>${esc(mainName)}</span><span class="sec-r">Wischen zum Ändern</span></p>
    <ul class="list plan-list">${rowsHtml}</ul>`;
  planSw.close();
}

let recTab = 'plan';
function renderRecipes(body) {
  if (recTab === 'ideas') return renderIdeas(body);
  const all = loadRecipes(), missingStarters = STARTERS.filter(x => !all.some(r => r.id === x.id)).length;
  const inPlan = all.filter(r => !r.store), stored = all.filter(r => r.store);
  const l = (recTab === 'store' ? stored : inPlan).sort((a, b) => (b.fav ? 1 : 0) - (a.fav ? 1 : 0) || a.title.localeCompare(b.title, 'de'));
  const today = loadPlan()?.days?.find(d => daysTo(d.date) === 0);
  body.innerHTML = `<div class="seg wrap rec-tabs">
      <button type="button" data-rectab="plan" class="${recTab === 'plan' ? 'active' : ''}">🍽️ Im Plan (${inPlan.length})</button>
      <button type="button" data-rectab="store" class="${recTab === 'store' ? 'active' : ''}">📚 Rezeptspeicher (${stored.length})</button>
      <button type="button" data-rectab="ideas" class="${recTab === 'ideas' ? 'active' : ''}">💡 Vorschläge</button></div>
    <p class="tiny muted">${recTab === 'store' ? 'Hier liegen Rezepte zum Nachschlagen. Der Plan nimmt sie nicht von selbst; ihr könnt sie jederzeit kochen oder in den Plan aufnehmen.' : 'Aus diesen Gerichten stellt die App den Wochenplan zusammen.'}</p>
    <div class="tip-alts">
      <button class="chip" data-rec="new">＋ Neues Rezept</button>
      <button class="chip" data-rec="link">🔗 Per Link</button>
      <button class="chip" data-rec="paste">📋 Rezepttext einfügen</button>
      <button class="chip ai-only" data-rec="photo">📷 Per Foto (KI)</button>
      ${missingStarters ? `<button class="chip" data-rec="starters">Beispielgerichte (${missingStarters})</button>` : ''}</div>
    <input id="rec-q" type="search" placeholder="Rezept suchen …" autocomplete="off" value="${esc(recQ)}">
    <ul class="list rec-list">${l.map(r => `<li data-rec-id="${r.id}" data-q="${esc(recText(r))}" class="${r.paused ? 'paused' : ''}"${recQ && !matchAll(recQ, recText(r)) ? ' hidden' : ''}>
      <details><summary><div class="name">${r.fav ? '★ ' : ''}${esc(r.title)}${r.paused ? ' <span class="muted tiny">(pausiert)</span>' : ''}</div>
        <div class="meta">${esc(KINDS[r.kind] ?? '')} · ${fmtMin(r.min)}${r.kcal ? ` · ca. ${r.kcal} kcal` : ''}${(r.tags ?? []).map(t => ' · ' + esc(TAGS[t] ?? t)).join('')}${r.last ? ` · zuletzt ${new Date(r.last + 'T12:00').toLocaleDateString('de-DE')}` : ''}</div></summary>
        ${r.method ? `<p class="tiny">🍳 ${esc(r.method)}${r.servings ? ` · ${esc(r.servings)}` : ''}</p>` : ''}
        ${(r.ingredients?.length ? r.ingredients : (r.need ?? []).map(n => n[1])).length ? `<p class="tiny"><b>Zutaten</b></p><ul class="tiny">${(r.ingredients?.length ? r.ingredients : (r.need ?? []).map(n => n[1])).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        ${r.steps?.length ? `<p class="tiny"><b>Zubereitung</b></p><ol class="tiny">${r.steps.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
        ${r.url ? `<p class="tiny"><a href="${esc(r.url)}" target="_blank" rel="noopener">Originalrezept öffnen ↗</a></p>` : ''}
        <div class="tip-alts">
          <button class="chip" data-rec-edit="${r.id}">✎ Bearbeiten</button>
          ${today && today.status === 'geplant' ? `<button class="chip" data-rec-today="${r.id}">🍳 Heute kochen</button>` : ''}
          <button class="chip" data-rec-move="${r.id}">${r.store ? '🍽️ In den Plan aufnehmen' : '📚 In den Rezeptspeicher'}</button>
          <button class="chip" data-rec-fav="${r.id}">${r.fav ? '☆ Kein Liebling' : '★ Lieblingsgericht'}</button>
          ${r.store ? '' : `<button class="chip" data-rec-pause="${r.id}">${r.paused ? '▶️ Wieder einplanen' : '⏸️ Gerade nicht'}</button>`}
          <button class="chip" data-rec-del="${r.id}">🗑️ Löschen</button></div>
      </details></li>`).join('') || `<li class="muted">${recTab === 'store' ? 'Der Rezeptspeicher ist leer. Neue Rezepte oder importierte könnt ihr hier ablegen.' : 'Noch keine Gerichte.'}</li>`}</ul>
    <p class="muted tiny">★ = Lieblingsgericht (kommt öfter). Gilt für den ganzen Haushalt. Importierte Rezepte nur für den privaten Gebrauch; der Link zum Original bleibt gespeichert.</p>`;
}
let recQ = '';
// ---------- Vorschläge (Vorauswahl) ----------
const HIDE_KEY = 'speisekammer.recHidden'; // nur auf diesem Gerät
const hidden = () => { try { return JSON.parse(localStorage.getItem(HIDE_KEY)) ?? []; } catch { return []; } };
function ideas() {
  const own = loadRecipes(), hid = hidden();
  const pool = [...own.filter(r => r.store), ...GRUNDSTOCK.filter(g => !own.some(r => r.id === g.id))].filter(r => !hid.includes(r.id));
  return pool.map(r => ({ r, sc: score(r, 1, isoLocal(), [], 0) })).filter(x => x.sc).sort((a, b) => b.sc.p - a.sc.p).slice(0, 10);
}
function renderIdeas(body) {
  const list = ideas(), hid = hidden().length;
  const own = loadRecipes();
  body.innerHTML = `<div class="seg wrap rec-tabs">
      <button type="button" data-rectab="plan">🍽️ Im Plan</button><button type="button" data-rectab="store">📚 Rezeptspeicher</button><button type="button" data-rectab="ideas" class="active">💡 Vorschläge</button></div>
    <p class="tiny muted">Passend zu Vorrat, Ablaufdaten, euren Vorlieben und Ausschlüssen. Vorschläge kommen aus eurem Rezeptspeicher und einem Grundstock einfacher Gerichte. Nichts wird von selbst übernommen.</p>
    <div class="tip-alts"><button class="chip" data-rec="search">🔎 Rezept dazu suchen (Chefkoch)</button></div>
    <ul class="list rec-list">${list.map(({ r, sc }) => `<li data-idea="${esc(r.id)}"><details><summary><div class="name">${esc(r.title)}</div>
        <div class="meta">${esc(KINDS[r.kind] ?? '')} · ${fmtMin(r.min)}${r.kcal ? ` · ca. ${r.kcal} kcal` : ''}${r.store ? ' · aus dem Rezeptspeicher' : ' · Grundstock'}</div>
        ${sc.why.length ? `<div class="tiny plan-why">${sc.why.slice(0, 3).map(w => `<span>✓ ${esc(w)}</span>`).join('')}</div>` : ''}</summary>
        ${(r.ingredients?.length ? r.ingredients : r.need.map(n => n[1])).length ? `<p class="tiny"><b>Zutaten</b></p><ul class="tiny">${(r.ingredients?.length ? r.ingredients : r.need.map(n => n[1])).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        ${r.steps?.length ? `<p class="tiny"><b>Zubereitung</b></p><ol class="tiny">${r.steps.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
        <div class="tip-alts"><button class="chip" data-idea-add="${esc(r.id)}">＋ In meine Gerichte</button><button class="chip" data-idea-store="${esc(r.id)}">📚 In den Rezeptspeicher</button><button class="chip" data-idea-hide="${esc(r.id)}">Nicht zeigen</button></div></details></li>`).join('') || '<li class="muted tiny">Keine Vorschläge mehr.</li>'}</ul>
    ${hid ? '<button class="chip" data-idea-reset>Ausgeblendete wieder zeigen</button>' : ''}
    <p class="muted tiny">Quelle Grundstock: ${esc(GRUNDSTOCK_SOURCE)} Eigene Rezepte im Speicher: ${own.filter(r => r.store).length}.</p>`;
}
function searchChefkoch() {
  const dlg = Object.assign(document.createElement('dialog'), { className: 'sheet' });
  const pantry = items.filter(i => i.qty > 0 && !['Reste', 'Getränke'].includes(i.category) && !i.frozenAt).sort((a, b) => (a.expiry || '9') .localeCompare(b.expiry || '9')).slice(0, 24);
  const pick = new Set(pantry.filter(i => i.expiry && daysTo(i.expiry) <= 3).slice(0, 3).map(i => i.id));
  const fill = () => {
    dlg.innerHTML = `<div class="sheet-head"><button type="button" class="link" data-x="close">Schließen</button><b>Rezept dazu suchen</b><span></span></div>
      <p class="tiny muted">Wähle bis zu 3 Zutaten. Chefkoch öffnet sich in einem neuen Tab. Gefällt dir ein Rezept, kopiere den Link und nimm ihn über „🔗 Per Link“ in den Rezeptspeicher auf.</p>
      <div class="tip-alts">${pantry.map(i => `<button type="button" class="chip ${pick.has(i.id) ? 'accepted' : ''}" data-x="${i.id}">${esc(i.name)}</button>`).join('') || '<span class="tiny muted">Der Vorrat ist leer.</span>'}</div>
      <button type="button" class="primary" data-x="go" ${pick.size ? '' : 'disabled'}>Auf Chefkoch suchen</button>`;
  };
  dlg.addEventListener('click', e => {
    const b = e.target.closest('button'); if (e.target === dlg) return dlg.close(); if (!b) return;
    const x = b.dataset.x; if (x === 'close') return dlg.close();
    if (x === 'go') {
      const q = pantry.filter(i => pick.has(i.id)).map(i => encodeURIComponent(i.name.split(/[ ,(]/)[0].toLowerCase())).join('+');
      window.open(`https://www.chefkoch.de/rs/s0/${q}/Rezepte.html`, '_blank', 'noopener'); return;
    }
    if (pick.has(x)) pick.delete(x); else if (pick.size < 3) pick.add(x); else toast('Höchstens 3 Zutaten, sonst findet Chefkoch kaum etwas.');
    fill();
  });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.appendChild(dlg); fill(); dlg.showModal();
}
const recText = r => [r.title, ...(r.ingredients ?? []), ...(r.need ?? []).map(n => n[1]), ...(r.tags ?? []).map(t => TAGS[t] ?? t)].join(' ').toLowerCase();

// ---------- Kalender (Luca 23.11.: „wie die Kalender-App auf dem iPhone“) ----------
let calMonth = 0, calSel = isoLocal(), sheetPerson = '';
const MONTHS_BACK = -12, MONTHS_AHEAD = 24;
const persons = me => [me, ...Object.keys(JSON.parse(localStorage.getItem('speisekammer.shifts') ?? '{}')).filter(p => p && p !== me)];
const initial = p => esc((p || '?').trim().slice(0, 1).toUpperCase());
const longDate = d => new Date(d + 'T12:00').toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
// v79 (Entwurf 14/15): Monat mit Punkten je Schicht und Legende, darunter der gewählte Tag mit Schichten und Abendessen
function calendar(me, s) {
  const now = new Date(), first = new Date(now.getFullYear(), now.getMonth() + calMonth, 1);
  const lead = (first.getDay() + 6) % 7, n = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate(), today = isoLocal();
  const ps = persons(me), cells = [];
  for (let k = lead; k > 0; k--) cells.push(`<span class="cal-d other"><span class="cal-n">${new Date(first.getFullYear(), first.getMonth(), 1 - k).getDate()}</span></span>`);
  const used = new Set();
  for (let i = 1; i <= n; i++) {
    const d = isoLocal(new Date(first.getFullYear(), first.getMonth(), i)), wd = (lead + i - 1) % 7;
    const ev = ps.map(p => ({ p, code: shiftOf(p, d) })).filter(x => x.code);
    ev.forEach(x => used.add(x.code));
    cells.push(`<button type="button" data-cal-day="${d}" class="cal-d${d === today ? ' today' : ''}${d === calSel ? ' sel' : ''}${wd >= 5 ? ' we' : ''}" aria-label="${esc(longDate(d))}${ev.length ? ': ' + ev.map(x => `${x.p} ${SHIFTS[x.code].label}`).join(', ') : ''}">
      <span class="cal-n">${i}</span><span class="cal-dots">${ev.slice(0, 4).map(x => `<i class="ev-${x.code}"></i>`).join('')}</span></button>`);
  }
  for (let k = 1; cells.length % 7; k++) cells.push(`<span class="cal-d other"><span class="cal-n">${k}</span></span>`);
  return `<div class="ical card">
    <div class="ical-nav"><button type="button" data-cal-move="-1" ${calMonth <= MONTHS_BACK ? 'disabled' : ''} aria-label="Voriger Monat">‹</button>
      <button type="button" data-cal-today ${calMonth === 0 && calSel === today ? 'disabled' : ''}>Heute</button>
      <button type="button" data-cal-move="1" ${calMonth >= MONTHS_AHEAD ? 'disabled' : ''} aria-label="Nächster Monat">›</button></div>
    <div class="ical-wd">${['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map(w => `<span>${w}</span>`).join('')}</div>
    <div class="ical-grid" id="ical-grid">${cells.join('')}</div>
    <div class="ical-legend">${['F', 'S', 'N', 'X'].filter(c => used.has(c) || c !== 'X').map(c => `<span><i class="ev-${c}"></i>${SHIFTS[c].label}</span>`).join('')}</div></div>`;
}
// Liste unter dem Monat: Schichten des gewählten Tages und das geplante Abendessen
function dayList(me, d, s) {
  const rows = persons(me).map(p => ({ p, code: shiftOf(p, d), sd: shiftDay(p, d) })).filter(x => x.code);
  const mine = shiftDay(me, d), adv = mine && s.shiftTips ? mealAdvice(mine, { noFridge: s.workNoFridge, noMicrowave: s.workNoMicrowave, dinnerAt: s.dinnerAt }) : null;
  const p = loadPlan(), di = p?.days?.findIndex(x => x.date === d) ?? -1, day = di >= 0 ? p.days[di] : null, r = day && !day.leftover ? recipe(day.dinner) : null;
  const dinner = day && (r || day.leftover || day.free) ? `<li><button type="button" class="ical-row dish-row" ${r ? `data-cal-dish="${di}"` : 'disabled'}>
      <span class="it-ico" aria-hidden="true">${day.leftover ? '🍲' : r ? KIND_ICON[r.kind] ?? '🍽️' : '🍴'}</span>
      <span class="ical-row-main"><span class="ical-t">${esc(mealOf(day).title)}</span><span class="ical-s">${esc(getMeals(s).find(m => m.main)?.name ?? 'Abendessen')} ${esc(s.dinnerAt)}</span></span>
      ${r ? '<span class="ical-chev" aria-hidden="true">›</span>' : ''}</button></li>` : '';
  return `<div class="ical-day"><p class="sec-h ical-day-head"><span>${esc(new Date(d + 'T12:00').toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' }))}</span>
      <button type="button" class="head-link" data-sheet="${d}">＋ Schicht</button></p>
    <ul class="list ical-list">${rows.map(x => `<li><button type="button" class="ical-row" data-sheet="${d}" data-sheet-person="${esc(x.p)}"><span class="ical-bar ev-${x.code}"></span>
      <span class="ical-row-main"><span class="ical-t">${esc(x.p === me ? (x.p || 'Ich') : x.p)}: ${SHIFTS[x.code].label}${x.code === 'X' ? '' : 'dienst'}</span>
      ${x.sd ? `<span class="ical-s">${x.sd.from} bis ${x.sd.to} Uhr · Essen ${x.sd.main || s.dinnerAt}${x.sd.snack ? ` · Pause ${x.sd.snack}` : ''}${x.sd.own ? ' · nur an diesem Tag geändert' : ''}</span>` : `<span class="ical-s">Essen wie gewohnt um ${esc(s.dinnerAt)} Uhr</span>`}</span></button></li>`).join('')
      || `<li><button type="button" class="ical-row" data-sheet="${d}"><span class="ical-bar"></span><span class="ical-row-main"><span class="ical-t">Keine Schicht</span><span class="ical-s">Antippen zum Eintragen</span></span></button></li>`}
    ${dinner}</ul>
    ${adv?.tips.length ? `<ul class="tiny shift-tips">${adv.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}</div>`;
}
function renderShifts(body) {
  const s = getSettings(), me = s.myName;
  if (!s.shiftsOn) { body.innerHTML = `<div class="tip hint"><p>Im Kalender tragt ihr Früh-, Spät- und Nachtschichten ein. Der Essensplan richtet Gerichte und Essenszeiten danach.</p><button class="primary" data-shifts-on>Dienstplan einschalten</button></div>`; return; }
  if (!me) { body.innerHTML = `<div class="tip hint"><p>Damit der Plan weiß, wessen Schicht es ist, trag bitte deinen Namen ein.</p><button class="chip" data-shift-name>Namen eintragen</button></div>`; return; }
  const t = (code, f, v, allowEmpty) => `<label class="shift-t">${{ from: 'Beginn', to: 'Ende', main: 'Hauptmahlzeit', snack: 'Pause/Dose' }[f]}
    <input type="time" data-conf="${code}" data-f="${f}" value="${esc(v)}">${allowEmpty && v ? `<button type="button" class="ghost tiny" data-conf-clear="${code}" data-f="${f}" aria-label="Leeren">✕</button>` : ''}</label>`;
  body.innerHTML = `${calendar(me, s)}
    ${dayList(me, calSel, s)}
    <details class="shift-conf" ${localStorage.getItem('shiftConfOpen') ? 'open' : ''}><summary><b>⏰ Meine Standardzeiten</b> <span class="tiny muted">Dienst und Essen je Schicht</span></summary>
      ${['F', 'S', 'N'].map(code => { const c = shiftConf(me, code); return `<div class="shift-conf-row"><div class="shift-day">${SHIFTS[code].icon} ${SHIFTS[code].label}</div>
        <div class="shift-times">${t(code, 'from', c.from)}${t(code, 'to', c.to)}${t(code, 'main', c.main, true)}${t(code, 'snack', c.snack, true)}</div>
        ${!c.main ? `<div class="tiny muted">Hauptmahlzeit leer = gemeinsames Abendessen um ${esc(s.dinnerAt)} Uhr.</div>` : ''}</div>`; }).join('')}
      <p class="tiny muted">Gilt für dich und ist für den Haushalt sichtbar. Einzelne Tage änderst du im Kalender.</p></details>
    <p class="muted tiny">Wischen wechselt den Monat. Der Plan berücksichtigt die Schichten: vor der Nachtschicht leichte Gerichte, am Vortag einer Spät- oder Nachtschicht eine Portion mehr für die Dose, die Erinnerung richtet sich nach deiner Essenszeit. ${s.shiftTips ? `Tipps nach ${SHIFT_SOURCES}; abschaltbar unter Einstellungen → Persönlich.` : 'Tipps sind ausgeschaltet (Einstellungen → Persönlich).'} Die vorgegebenen Zeiten sind übliche Pflegezeiten (Annahme). Keine medizinische Beratung.</p>`;
  const g = $('#ical-grid'); let x0 = null, y0 = 0;
  g.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  g.addEventListener('touchend', e => {
    if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { calMonth = Math.max(MONTHS_BACK, Math.min(MONTHS_AHEAD, calMonth + (dx < 0 ? 1 : -1))); render(); }
  });
}

// Eintragen-Fenster (Blatt von unten, wie „Neues Ereignis“)
function sheetEl() {
  let d = document.getElementById('shift-sheet'); if (d) return d;
  d = Object.assign(document.createElement('dialog'), { id: 'shift-sheet', className: 'sheet' });
  document.body.appendChild(d);
  d.addEventListener('click', async e => {
    if (e.target === d) return d.close();
    const b = e.target.closest('button'); if (!b) return;
    const date = d.dataset.date;
    if (b.dataset.close != null) return d.close();
    if (b.dataset.shPerson != null) { sheetPerson = b.dataset.shPerson; return fillSheet(); }
    if (b.dataset.shAdd != null) { const n = (await ctx.askInput('Person hinzufügen', 'Name, z. B. Mama', ''))?.trim(); if (n) { sheetPerson = n; fillSheet(); } return; }
    if (b.dataset.shCode) { const cur = shiftOf(sheetPerson, date); setShift(sheetPerson, date, cur === b.dataset.shCode ? '' : b.dataset.shCode); rebuildOpen(); fillSheet(); return render(); }
    if (b.dataset.shReset != null) { setShiftDay(sheetPerson, date, { from: null, to: null, main: null, snack: null }); rebuildOpen(); fillSheet(); return render(); }
    if (b.dataset.shDel != null) { setShift(sheetPerson, date, ''); rebuildOpen(); render(); return d.close(); }
    if (b.dataset.shNext) { d.dataset.date = addDays(date, +b.dataset.shNext); calSel = d.dataset.date; fillSheet(); return render(); }
  });
  d.addEventListener('change', e => {
    const i = e.target.closest('[data-sh-f]'); if (!i) return;
    setShiftDay(sheetPerson, d.dataset.date, { [i.dataset.shF]: i.value }); rebuildOpen(); fillSheet(); render();
  });
  return d;
}
function fillSheet() {
  const d = sheetEl(), date = d.dataset.date, s = getSettings(), me = s.myName, ps = persons(me);
  if (!ps.includes(sheetPerson)) ps.push(sheetPerson);
  const code = shiftOf(sheetPerson, date), sd = shiftDay(sheetPerson, date);
  const f = (k, l, hint) => `<label class="sheet-f"><span>${l}</span><input type="time" data-sh-f="${k}" value="${esc(sd?.[k] ?? '')}">${hint ? `<small class="muted">${hint}</small>` : ''}</label>`;
  d.innerHTML = `<div class="sheet-head"><button type="button" class="link" data-close>Fertig</button><b>${esc(new Date(date + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' }))}</b>
      <span><button type="button" class="link" data-sh-next="-1" aria-label="Vortag">‹</button><button type="button" class="link" data-sh-next="1" aria-label="Nächster Tag">›</button></span></div>
    <p class="sheet-label">Wer?</p>
    <div class="tip-alts">${ps.map(p => `<button type="button" class="chip ${p === sheetPerson ? 'accepted' : ''}" data-sh-person="${esc(p)}">${p === me ? 'Ich' : esc(p)}</button>`).join('')}<button type="button" class="chip" data-sh-add>＋ Person</button></div>
    <p class="sheet-label">Schicht</p>
    <div class="sheet-codes">${SHIFT_ORDER.filter(Boolean).map(c => `<button type="button" class="ev-${c} ${code === c ? 'on' : ''}" data-sh-code="${c}"><span>${SHIFTS[c].icon}</span>${SHIFTS[c].label}</button>`).join('')}</div>
    ${sd ? `<p class="sheet-label">Zeiten an diesem Tag</p><div class="sheet-group">
        ${f('from', 'Dienstbeginn')}${f('to', 'Dienstende')}${f('main', 'Hauptmahlzeit', sd.main ? '' : `leer = Abendessen ${esc(s.dinnerAt)}`)}${f('snack', 'Pause / Dose', sd.snack ? '' : 'leer = keine')}</div>
      ${sd.own ? '<button type="button" class="link" data-sh-reset>Zeiten auf Standard zurücksetzen</button>' : '<p class="tiny muted">Standardzeiten der Schicht. Änderungen gelten nur für diesen Tag.</p>'}` : ''}
    ${code ? '<button type="button" class="link danger" data-sh-del>Eintrag löschen</button>' : ''}`;
}
function openSheet(date, person) {
  const d = sheetEl(); d.dataset.date = date; sheetPerson = person || getSettings().myName; fillSheet();
  if (!d.open) d.showModal();
}

// Plan neu prüfen: Vorschau, dann übernehmen (nichts wird ohne Bestätigung geändert)
async function recheckPlan() {
  const old = loadPlan(); if (!old?.days?.length) { build(); return render(); }
  [items, offers] = await Promise.all([foodItems(), ctx.allOffers().catch(() => offers)]);
  const keep = old.days.filter(d => daysTo(d.date) >= 0), fresh = build(isoLocal(), keep, true);
  const title = d => d.leftover ? `Reste: ${d.leftover.name}` : (d.dinner ? (recipe(d.dinner)?.title ?? d.title) : 'kein Gericht');
  const rows = fresh.days.map(d => { const o = keep.find(x => x.date === d.date); const kept = o && (o.status !== 'geplant' || o.leftover || o.need);
    if (kept) return { d, kind: 'kept', old: o }; return { d, kind: !o || o.dinner === d.dinner ? 'same' : 'changed', old: o }; });
  const changed = rows.filter(r => r.kind === 'changed');
  const line = r => `<li><b>${esc(dayLabel(r.d.date))}</b> ${r.kind === 'changed' ? `${esc(title(r.old))} → <b>${esc(title(r.d))}</b>${r.d.why?.[0] ? `<br><small class="muted">${esc(r.d.why[0])}</small>` : ''}` : `${esc(title(r.d))} <small class="muted">${r.kind === 'kept' ? (r.old.status === 'gekocht' ? '(gekocht, bleibt)' : r.old.status === 'uebersprungen' ? '(übersprungen, bleibt)' : r.old.leftover ? '(Rest, bleibt)' : '(angepasst, bleibt)') : '(bleibt)'}</small>`}</li>`;
  const v = await ctx.ask(changed.length ? `${changed.length} ${changed.length === 1 ? 'Tag ändert' : 'Tage ändern'} sich` : 'Der Plan passt schon', `<ul class="plan-diff">${rows.map(line).join('')}</ul><p class="tiny muted">Berücksichtigt Vorrat, Ablaufdaten, Angebote und eure Wochenziele.</p>`,
    changed.length ? [{ value: 'yes', label: 'Neuen Plan übernehmen', cls: 'primary' }, { value: '', label: 'Abbrechen' }] : [{ value: '', label: 'OK', cls: 'primary' }]);
  if (v === 'yes') { savePlan(fresh); toast('Plan erneuert'); }
  render();
}

// ---------- Nächste Woche (Mo bis So): gleiche Tageskarten wie diese Woche, nur ohne „gegessen“ ----------
function weekRange() { const t = isoLocal(), wd = new Date(t + 'T12:00').getDay(), thisEnd = addDays(t, (7 - wd) % 7), ns = addDays(thisEnd, 1); return { thisEnd, ns, ne: addDays(ns, 6) }; }
const isAutoDay = d => d && d.status === 'geplant' && !d.leftover && !d.free && !d.pinned && !d.need;
// Fehlende Tage der nächsten Woche mit Vorschlägen füllen (reroll: auch nicht gesperrte Tage neu würfeln)
function ensureNextWeek(reroll = false) {
  const { ns } = weekRange(), p = getPlan(); if (!p.days?.length || !activeRecipes().length) return false;
  const days = p.days, chosen = [], usedBf = new Set(); let forgotten = 0, changed = false;
  const at = k => days.findIndex(x => x.date === addDays(ns, k));
  for (let k = 0; k < 7; k++) { const d = days[at(k)]; if (d && !(reroll && isAutoDay(d))) { const r = recipe(d.dinner); if (r) chosen.push(r); } }
  for (let k = 0; k < 7; k++) {
    const date = addDays(ns, k), i = at(k), ex = days[i];
    if (ex && !(reroll && isAutoDay(ex))) continue;
    const off = daysTo(date), best = rank(off, date, chosen, forgotten, reroll && ex?.dinner ? [ex.dinner] : [])[0];
    if (best?.sc.why.some(w => w.startsWith('Lange nicht'))) forgotten++;
    if (best) chosen.push(best.r);
    const entry = { date, dinner: best?.r.id ?? null, title: best?.r.title, why: best?.sc.why.slice(0, 3) ?? [], ...ideaFields(off, date, usedBf), status: 'geplant', draft: true };
    if (i >= 0) days[i] = entry; else days.push(entry);
    changed = true;
  }
  if (changed) { days.sort((a, b) => a.date.localeCompare(b.date)); savePlan({ ...p, days }); }
  return changed;
}
// Gericht selbst wählen oder aus Zutaten zusammenstellen (für jeden Tag, diese und nächste Woche)
let pk = { date: null, sel: new Set(), name: '', extra: '', q: '', save: true };
const pkNorm = t => String(t ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');
const pkMatch = (q, hay) => pkNorm(q).split(/\s+/).filter(Boolean).every(w => pkNorm(hay).includes(w));
function pickEl() {
  let d = document.getElementById('pick-sheet'); if (d) return d;
  d = Object.assign(document.createElement('dialog'), { id: 'pick-sheet', className: 'sheet' });
  document.body.appendChild(d);
  d.addEventListener('input', e => {
    if (e.target.id === 'pk-name') pk.name = e.target.value;
    else if (e.target.id === 'pk-extra') pk.extra = e.target.value;
    else if (e.target.id === 'pk-q') { pk.q = e.target.value; applyPickFilter(); }
  });
  d.addEventListener('click', e => {
    if (e.target === d) return d.close();
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.close != null) return d.close();
    if (b.dataset.pkItem) { pk.sel.has(b.dataset.pkItem) ? pk.sel.delete(b.dataset.pkItem) : pk.sel.add(b.dataset.pkItem); return fillPick(); }
    if (b.dataset.pkSave != null) { pk.save = !pk.save; return fillPick(); }
    const p = loadPlan(), day = p?.days?.find(x => x.date === pk.date); if (!day) return d.close();
    const assign = r => {
      if (r.store) updateRecipe(r.id, x => { x.store = false; });
      if (day.dinner && !day.free) day.plannedDinner = day.plannedDinner ?? day.dinner;
      Object.assign(day, { pinned: true, dinner: r.id, title: r.title, why: ['Von dir gewählt'], status: 'geplant' }); delete day.need; delete day.free; delete day.draft;
      savePlan(p); d.close(); toast(`„${r.title}“ eingeplant`); render();
    };
    if (b.dataset.pkRecipe) { const r = recipe(b.dataset.pkRecipe); if (r) assign(r); return; }
    if (b.dataset.pkMake != null) {
      const chosen = items.filter(i => pk.sel.has(i.id)).map(i => i.name), extra = pk.extra.split(/[\n,;]+/).map(x => x.trim()).filter(Boolean);
      const lines = [...chosen, ...extra]; if (!lines.length && !pk.name.trim()) return toast('Bitte einen Namen eintippen oder Zutaten antippen.');
      const title = pk.name.trim() || lines.slice(0, 3).join(', ');
      const base = recipeFromParts({ title, ingredients: lines });
      const saved = upsertRecipe({ ...base, src: 'own', store: !pk.save }); // gespeichert: im Gerichte-Plan, sonst nur im Rezeptspeicher
      const all = loadRecipes(), r = all.find(x => x.title === title && x.need && JSON.stringify(x.need) === JSON.stringify(base.need)) ?? all.at(-1);
      return assign(r);
    }
  });
  return d;
}
function applyPickFilter() { const d = pickEl(); d.querySelectorAll('[data-pk-recipe]').forEach(el => { el.hidden = !pkMatch(pk.q, el.dataset.q); }); }
function fillPick() {
  const d = pickEl(), day = loadPlan()?.days?.find(x => x.date === pk.date); if (!day) return;
  const recs = loadRecipes().sort((a, b) => a.title.localeCompare(b.title, 'de')), pantry = items.filter(i => i.qty > 0 && i.category !== 'Reste').sort((a, b) => a.name.localeCompare(b.name, 'de'));
  d.innerHTML = `<div class="sheet-head"><button type="button" class="link" data-close>Fertig</button><b>${esc(dayLabel(day.date))}: Gericht wählen</b><span></span></div>
    <p class="sheet-label">Aus euren Gerichten</p>
    <input id="pk-q" type="search" placeholder="Gericht suchen …" autocomplete="off" value="${esc(pk.q)}">
    <div class="tip-alts es-rec">${recs.map(r => `<button type="button" class="chip" data-pk-recipe="${r.id}" data-q="${esc(recText(r))}">${esc(r.title)}${r.store ? ' 📚' : ''}</button>`).join('') || '<span class="tiny muted">Noch keine Gerichte.</span>'}</div>
    <p class="sheet-label">Oder selbst zusammenstellen</p>
    <label class="sheet-f"><span>Name der Mahlzeit</span><input id="pk-name" placeholder="z. B. Reispfanne mit Ei" value="${esc(pk.name)}"></label>
    <p class="tiny muted">Zutaten aus dem Vorrat antippen:</p>
    <div class="tip-alts es-items">${pantry.map(i => `<button type="button" class="chip ${pk.sel.has(i.id) ? 'accepted' : ''}" data-pk-item="${i.id}">${pk.sel.has(i.id) ? '✓ ' : ''}${esc(i.name)}</button>`).join('') || '<span class="tiny muted">Der Vorrat ist leer, ihr könnt Zutaten eintippen.</span>'}</div>
    <label class="sheet-f"><span>Weitere Zutaten (mit Komma trennen)</span><input id="pk-extra" placeholder="z. B. Reis, 2 Eier, Lauch" value="${esc(pk.extra)}"></label>
    <button type="button" class="chip ${pk.save ? 'accepted' : ''}" data-pk-save>${pk.save ? '✓ ' : ''}Als Gericht für später speichern</button>
    <button type="button" class="primary" data-pk-make>✅ Zusammenstellen und einplanen</button>
    <p class="tiny muted">Fehlende Zutaten erscheinen wie bei jedem Gericht unter „Fehlt“ und können auf die Einkaufsliste.</p>`;
  applyPickFilter();
}
async function openPick(date) { pk = { date, sel: new Set(), name: '', extra: '', q: '', save: true }; items = (await foodItems()).filter(i => i.category !== 'Süßes & Snacks'); fillPick(); const d = pickEl(); if (!d.open) d.showModal(); }

// Zutaten eines Tages anpassen (ersetzen, weglassen, ergänzen). Gilt nur für diesen Tag; „Im Rezept übernehmen“ ändert das Gerichte-Rezept.
function needsEl() {
  let d = document.getElementById('need-sheet'); if (d) return d;
  d = Object.assign(document.createElement('dialog'), { id: 'need-sheet', className: 'sheet' });
  document.body.appendChild(d);
  d.addEventListener('click', async e => {
    if (e.target === d) return d.close();
    const b = e.target.closest('button'); if (!b) return;
    const p = loadPlan(), day = p?.days?.find(x => x.date === d.dataset.date), r = day && recipe(day.dinner); if (!r) return d.close();
    const cur = () => (day.need ?? r.need ?? []).map(n => [...n]);
    const save = need => { day.need = need; savePlan(p); fillNeeds(); render(); };
    if (b.dataset.close != null) return d.close();
    if (b.dataset.nDel != null) { const n = cur(); n.splice(+b.dataset.nDel, 1); return save(n); }
    if (b.dataset.nEdit != null) {
      const n = cur(), o = n[+b.dataset.nEdit];
      const v = (await ctx.askInput('Zutat ändern', 'Neue Zutat oder Menge, z. B. „Hähnchen“ oder „400 g Pute“', o[2] ?? o[1]))?.trim(); if (!v) return;
      const nn = needFromLine(v); if (!nn) return toast('Das habe ich nicht verstanden.');
      n[+b.dataset.nEdit] = /\d/.test(v) ? [nn[0], nn[1], v] : nn; return save(n);
    }
    if (b.dataset.nAdd != null) {
      const v = (await ctx.askInput('Zutat ergänzen', 'Zutat, z. B. „Zucchini“ oder „200 g Feta“', ''))?.trim(); if (!v) return;
      const nn = needFromLine(v); if (!nn) return toast('Das habe ich nicht verstanden.');
      return save([...cur(), /\d/.test(v) ? [nn[0], nn[1], v] : nn]);
    }
    if (b.dataset.nReset != null) { delete day.need; savePlan(p); fillNeeds(); return render(); }
    if (b.dataset.nKeep != null) {
      const need = cur();
      updateRecipe(r.id, x => { x.need = need.map(n => [n[0], n[1]]); if (x.ingredients?.length) x.ingredients = need.map(n => n[2] ?? n[1]); });
      delete day.need; savePlan(p); d.close(); toast('Im Rezept übernommen'); return render();
    }
  });
  return d;
}
function fillNeeds() {
  const d = needsEl(), day = loadPlan()?.days?.find(x => x.date === d.dataset.date), r = day && recipe(day.dinner); if (!r) return;
  const need = needOf(day, r);
  d.innerHTML = `<div class="sheet-head"><button type="button" class="link" data-close>Fertig</button><b>Zutaten anpassen</b><span></span></div>
    <p class="tiny muted">${esc(r.title)} · ${esc(dayLabel(day.date))} – gilt nur für diesen Tag; das gespeicherte Rezept bleibt unverändert. Vorrat-Abgleich und Einkaufsliste folgen deiner Änderung.</p>
    <ul class="need-list">${need.map((n, i) => `<li><span>${esc(needLabel(n))}${has(items, n[0]) ? ' <small class="good-tag">im Vorrat</small>' : ''}</span><button type="button" class="chip" data-n-edit="${i}">Ändern</button><button type="button" class="chip" data-n-del="${i}" aria-label="Weglassen">✕</button></li>`).join('') || '<li class="muted tiny">Keine Zutaten erfasst.</li>'}</ul>
    <div class="tip-alts"><button type="button" class="chip" data-n-add>＋ Zutat ergänzen</button>
      ${day.need ? '<button type="button" class="chip" data-n-keep>💾 Im Rezept übernehmen</button><button type="button" class="chip" data-n-reset>Zurücksetzen</button>' : ''}</div>`;
}
function openNeeds(date) { const d = needsEl(); d.dataset.date = date; fillNeeds(); if (!d.open) d.showModal(); }

// ---------- Anders gegessen / selbst eintragen ----------
// Pro Tag: wie geplant abhaken, Zutaten anpassen, ein anderes Gericht aus der Liste wählen oder frei eintippen und aus dem Vorrat abbuchen.
let eatSel = new Set(), eatName = '';
function eatEl() {
  let d = document.getElementById('eat-sheet'); if (d) return d;
  d = Object.assign(document.createElement('dialog'), { id: 'eat-sheet', className: 'sheet' });
  document.body.appendChild(d);
  d.addEventListener('input', e => {
    if (e.target.id === 'es-name') eatName = e.target.value;
    if (e.target.id === 'es-q') { eatQ = e.target.value; applyEatFilter(); }
    if (e.target.id === 'es-r') { eatR = e.target.value; applyEatFilter(); }
  });
  d.addEventListener('click', async e => {
    if (e.target === d) return d.close();
    const b = e.target.closest('button'); if (!b) return;
    const date = d.dataset.date, p = loadPlan(), day = p?.days?.find(x => x.date === date); if (!day) return d.close();
    if (b.dataset.close != null) return d.close();
    if (b.dataset.eItem) { eatSel.has(b.dataset.eItem) ? eatSel.delete(b.dataset.eItem) : eatSel.add(b.dataset.eItem); return fillEat(); }
    const r = recipe(day.dinner);
    if (b.dataset.e === 'asplanned' && r) {
      d.close(); day.status = 'gekocht'; savePlan(p); markCooked(r.id, date); render();
      await askUsed(needOf(day, r));
      document.dispatchEvent(new CustomEvent('plan:cooked', { detail: { title: r.title, date } })); return;
    }
    if (b.dataset.e === 'needs') { d.close(); return openNeeds(date); }
    if (b.dataset.ePick) {
      const pr = recipe(b.dataset.ePick); if (!pr) return;
      if (pr.store) updateRecipe(pr.id, x => { x.store = false; });
      if (day.dinner && !day.free) day.plannedDinner = day.plannedDinner ?? day.dinner;
      Object.assign(day, { pinned: true, dinner: pr.id, title: pr.title, why: ['Von dir gewählt'], status: 'geplant' }); delete day.need; delete day.free;
      savePlan(p); d.close(); toast(`„${pr.title}“ eingeplant`); return render();
    }
    if (b.dataset.e === 'free') {
      const chosen = items.filter(i => eatSel.has(i.id)), name = (eatName || '').trim() || chosen.map(i => i.name).join(', ');
      if (!name) return toast('Bitte eintippen oder Zutaten antippen, was gegessen wurde.');
      d.close();
      // Abbuchen: Packungen mit Teilen per Zähler, sonst „alles / nichts“
      const withParts = chosen.filter(i => ctx.partsOf?.(i)), rest = chosen.filter(i => !ctx.partsOf?.(i));
      if (withParts.length) await ctx.openEaten('cook', withParts, 'Wie viel davon wurde gegessen?');
      for (const it of rest) {
        const v = await ctx.ask(`${it.name}: wie viel?`, 'Gegessene Menge vom Vorrat abbuchen.', [
          { value: 'all', label: `Alles aufgebraucht (${+(+it.qty).toFixed(2)} ${it.unit})`, cls: 'primary' }, { value: 'parts', label: 'Nur einen Teil (Scheiben/Stück/Gramm)' }, { value: 'none', label: 'Nichts abbuchen' }]);
        if (v === 'all') await ctx.store.consume(it.id, it.qty, 'eaten');
        else if (v === 'parts' && await ctx.configureParts(it)) await ctx.openEaten('cook', [it], `${it.name}: wie viel gegessen?`);
      }
      await ctx.renderPantry();
      const p2 = loadPlan(), day2 = p2.days.find(x => x.date === date);
      if (day2.dinner && !day2.free) day2.plannedDinner = day2.plannedDinner ?? day2.dinner;
      Object.assign(day2, { dinner: null, title: name, why: [], status: 'gekocht', free: { items: chosen.map(i => i.name) } }); delete day2.need;
      savePlan(p2); eatSel = new Set(); eatName = '';
      document.dispatchEvent(new CustomEvent('plan:cooked', { detail: { title: name, date } })); toast('Eingetragen'); return render();
    }
  });
  return d;
}
let eatQ = '', eatR = '';
const nrm = t => String(t ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss');
const matchAll = (q, hay) => nrm(q).split(/\s+/).filter(Boolean).every(w => nrm(hay).includes(w));
function applyEatFilter() {
  const d = eatEl();
  d.querySelectorAll('[data-e-item]').forEach(el => { el.hidden = !matchAll(eatQ, el.dataset.q); });
  d.querySelectorAll('[data-e-pick]').forEach(el => { el.hidden = !matchAll(eatR, el.dataset.q); });
}
function fillEat() {
  const d = eatEl(), day = loadPlan()?.days?.find(x => x.date === d.dataset.date); if (!day) return;
  const r = recipe(day.dinner), pantry = items.filter(i => i.qty > 0 && i.category !== 'Reste').sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const recs = loadRecipes().filter(x => x.id !== day.dinner).sort((a, b) => a.title.localeCompare(b.title, 'de'));
  d.innerHTML = `<div class="sheet-head"><button type="button" class="link" data-close>Fertig</button><b>${esc(dayLabel(day.date))}: Was wurde gegessen?</b><span></span></div>
    ${r && !day.free ? `<p class="sheet-label">Geplant: ${esc(r.title)}</p><div class="tip-alts"><button type="button" class="chip" data-e="asplanned">✓ Wie geplant gegessen</button><button type="button" class="chip" data-e="needs">✏️ Zutaten anpassen</button></div>` : ''}
    <p class="sheet-label">Etwas anderes gegessen?</p>
    <label class="sheet-f"><span>Was? (freier Text)</span><input id="es-name" placeholder="z. B. Spiegelei mit Brot" value="${esc(eatName)}"></label>
    <p class="tiny muted">Aus dem Vorrat abbuchen: Zutaten antippen (mehrere möglich).</p>
    <input id="es-q" type="search" placeholder="Vorrat suchen …" autocomplete="off" value="${esc(eatQ)}">
    <div class="tip-alts es-items">${pantry.map(i => `<button type="button" class="chip ${eatSel.has(i.id) ? 'accepted' : ''}" data-e-item="${i.id}" data-q="${esc(i.name.toLowerCase())}">${eatSel.has(i.id) ? '✓ ' : ''}${esc(i.name)}</button>`).join('') || '<span class="tiny muted">Der Vorrat ist leer, ihr könnt trotzdem etwas eintippen.</span>'}</div>
    <button type="button" class="primary" data-e="free">✅ Eintragen${eatSel.size ? ` und ${eatSel.size} aus dem Vorrat abbuchen` : ''}</button>
    <p class="sheet-label">Oder ein anderes Gericht aus eurer Liste</p>
    <input id="es-r" type="search" placeholder="Gericht suchen …" autocomplete="off" value="${esc(eatR)}">
    <div class="tip-alts es-rec">${recs.slice(0, 60).map(x => `<button type="button" class="chip" data-e-pick="${x.id}" data-q="${esc(recText(x))}">${esc(x.title)}</button>`).join('') || '<span class="tiny muted">Noch keine weiteren Gerichte.</span>'}</div>`;
  applyEatFilter();
}
async function openEat(date, name = '') { const d = eatEl(); d.dataset.date = date; eatSel = new Set(); eatName = name; eatQ = ''; eatR = ''; items = await foodItems(); fillEat(); if (!d.open) d.showModal(); }

// ---------- Aktionen ----------
async function onClick(e) {
  // v79: Zeile antippen → Gericht im Vollbild (bzw. Tag ohne Gericht aufklappen); Tagesleiste springt zur Zeile
  const row = e.target.closest('[data-act-row]');
  if (row && !e.target.closest('button, a, summary, input, .pr-more, .plan-rest')) {
    if (planSw.eat()) return;
    const li = row.closest('li[data-i]');
    if (row.dataset.actRow === 'view') return openDish(+li.dataset.i, view === 'next');
    li.classList.toggle('open'); return;
  }
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.goto) { const li = document.querySelector(`#tab-plan li[data-date="${b.dataset.goto}"]`); li?.scrollIntoView({ behavior: 'smooth', block: 'center' }); li?.classList.add('flash'); setTimeout(() => li?.classList.remove('flash'), 900); return; }
  if (b.closest('.sw-act')) planSw.close();
  if (b.dataset.view) { view = b.dataset.view; goalsOpen = false; return render(); }
  if (b.id === 'plan-new') return recheckPlan();
  if ('nextReroll' in b.dataset) { ensureNextWeek(true); toast('🎲 Neu vorgeschlagen (feste Tage bleiben)'); return render(); }
  if ('nextShop' in b.dataset) {
    const { ns, ne } = weekRange(), p = getPlan(); let n = 0;
    for (const d of p.days.filter(x => x.date >= ns && x.date <= ne && x.status !== 'uebersprungen')) { const r = recipe(d.dinner); if (!r) continue; for (const [w, lab] of needOf(d, r)) if (!has(items, w) && ctx.addShop(lab)) n++; }
    toast(n ? `🛒 ${n} Zutaten auf der Einkaufsliste` : 'Steht schon alles auf der Liste.'); return render();
  }
  if ('pantryOnly' in b.dataset) {
    const on = !getSettings().planOnlyPantry; ctx.setSetting('planOnlyPantry', on);
    rebuildOpen(); await render();
    return toast(on ? '🏠 Nur Vorrat: offene Tage neu geplant' : 'Nur Vorrat aus: offene Tage neu geplant');
  }
  if (b.dataset.goal) {
    const k = b.dataset.goal, def = { weekFish: 2, weekBeef: 1, weekVeg: 0, weekVegG: 0 }[k], cur = getSettings()[k] ?? def;
    ctx.setSetting(k, Math.max(0, Math.min(+b.dataset.max, cur + +b.dataset.d)));
    rebuildOpen(); goalsOpen = true; return render();
  }
  if (b.dataset.rec) return recipeAction(b.dataset.rec);
  if (b.dataset.ideaAdd || b.dataset.ideaStore) {
    const id = b.dataset.ideaAdd || b.dataset.ideaStore, g = GRUNDSTOCK.find(x => x.id === id), ex = loadRecipes().find(x => x.id === id);
    if (g) upsertRecipe({ ...g, src: 'grundstock', store: !!b.dataset.ideaStore }); else if (ex) updateRecipe(id, x => { x.store = !!b.dataset.ideaStore; });
    rebuildOpen(); toast(b.dataset.ideaAdd ? 'In deinen Gerichten, der Plan kann es nutzen' : 'Im Rezeptspeicher'); return render();
  }
  if (b.dataset.ideaHide) { localStorage.setItem(HIDE_KEY, JSON.stringify([...hidden(), b.dataset.ideaHide])); return render(); }
  if (b.dataset.ideaReset != null) { localStorage.removeItem(HIDE_KEY); return render(); }
  if (b.dataset.recEdit) return editRecipe(b.dataset.recEdit);
  if (b.dataset.rectab) { recTab = b.dataset.rectab; return render(); }
  if (b.dataset.recFav) { updateRecipe(b.dataset.recFav, x => x.fav = !x.fav); return render(); }
  if (b.dataset.recPause) { updateRecipe(b.dataset.recPause, x => x.paused = !x.paused); rebuildOpen(); return render(); }
  if (b.dataset.recMove) { updateRecipe(b.dataset.recMove, x => x.store = !x.store); rebuildOpen(); toast('Verschoben'); return render(); }
  if (b.dataset.recDel) {
    const r = loadRecipes().find(x => x.id === b.dataset.recDel);
    if (await ctx.ask(`„${r?.title}“ löschen?`, 'Für alle im Haushalt.', [{ value: 'yes', label: 'Löschen', cls: 'danger' }, { value: '', label: 'Abbrechen' }])) { deleteRecipe(b.dataset.recDel); rebuildOpen(); }
    return render();
  }
  if (b.dataset.recToday) {
    const p = getPlan(), d = p.days.find(x => daysTo(x.date) === 0), r = recipe(b.dataset.recToday); if (!d || !r) return;
    Object.assign(d, { pinned: true, dinner: r.id, title: r.title, why: ['selbst ausgewählt'] }); savePlan(p); view = 'week'; toast(`🍳 Heute: ${r.title}`); return render();
  }
  if (b.dataset.calDay) { calSel = b.dataset.calDay; return render(); }
  if (b.dataset.calDish) return openDish(+b.dataset.calDish, false);
  if (b.dataset.sheet) { return openSheet(b.dataset.sheet, b.dataset.sheetPerson); }
  if (b.dataset.calMove) { calMonth = Math.max(MONTHS_BACK, Math.min(MONTHS_AHEAD, calMonth + +b.dataset.calMove)); return render(); }
  if ('calToday' in b.dataset) { calMonth = 0; calSel = isoLocal(); return render(); }
  if ('shiftsOn' in b.dataset) { ctx.setSetting('shiftsOn', true); return render(); }
  if ('shiftName' in b.dataset) { const n = await ctx.askInput('Dein Name', 'Name', ''); if (n) { ctx.setSetting('myName', n); } return render(); }
  if (b.dataset.confClear) { setShiftConf(getSettings().myName, b.dataset.confClear, b.dataset.f, ''); localStorage.setItem('shiftConfOpen', '1'); rebuildOpen(); return render(); }
  if (b.dataset.shiftDay) {
    const me = getSettings().myName, d = b.dataset.shiftDay, sd = shiftDay(me, d); if (!sd) return;
    const patch = {};
    for (const [f, l] of [['from', 'Dienstbeginn'], ['to', 'Dienstende'], ['main', 'Hauptmahlzeit (leer = gemeinsames Abendessen)'], ['snack', 'Pause/Dose (leer = keine)']]) {
      const v = await ctx.askInput(`${dayLabel(d)}: ${SHIFTS[sd.code].label}`, l, sd[f] ?? '', 'time'); if (v == null) return;
      patch[f] = v;
    }
    setShiftDay(me, d, patch); rebuildOpen(); return render();
  }
  if (b.dataset.shiftDayReset) { setShiftDay(getSettings().myName, b.dataset.shiftDayReset, { from: null, to: null, main: null, snack: null }); rebuildOpen(); return render(); }
  if (b.dataset.shift) {
    const me = getSettings().myName, cur = shiftOf(me, b.dataset.shift);
    setShift(me, b.dataset.shift, cur === b.dataset.code ? '' : b.dataset.code);
    rebuildOpen(); return render();
  }
  const li = b.closest('li[data-i]'); if (!li) return;
  const p = getPlan(), i = +li.dataset.i, d = p.days[i], r = recipe(d.dinner), act = b.dataset.act;
  if (act === 'swap') {
    const chosen = p.days.filter(x => x !== d).map(x => recipe(x.dinner)).filter(Boolean);
    const seen = d.swapped ?? []; if (d.dinner) seen.push(d.dinner);
    const ranked = rank(Math.max(0, daysTo(d.date)), d.date, chosen, 0);
    const next = ranked.find(c => !seen.includes(c.r.id)) ?? ranked[0];
    if (!next) return toast('Keine weiteren Gerichte.');
    delete d.need;
    Object.assign(d, { pinned: true, dinner: next.r.id, title: next.r.title, why: next.sc.why.slice(0, 3), swapped: seen.length >= activeRecipes().length - 1 ? [] : seen });
  } else if (act === 'view') {
    return openDish(i, view === 'next');
  } else if (act === 'pick') {
    return openPick(d.date);
  } else if (act === 'needs') {
    return openNeeds(d.date);
  } else if (act === 'eat') {
    return openEat(d.date);
  } else if (act === 'unfree') {
    d.dinner = d.plannedDinner ?? null; d.title = recipe(d.dinner)?.title; delete d.free; delete d.plannedDinner; d.status = 'geplant'; d.why = [];
    savePlan(p); render(); toast('Zurückgesetzt. Abgebuchte Vorräte bleiben abgebucht.'); return;
  } else if (act === 'savefree') {
    const items = d.free?.items ?? [], need = items.map(needFromLine).filter(Boolean);
    upsertRecipe({ title: d.title, kind: 'sonst', method: '', min: 30, need, ingredients: items, steps: [], tags: [], store: true });
    toast('Im Rezeptspeicher abgelegt'); return;
  } else if (act === 'useleft') {
    const it = items.find(x => x.id === b.dataset.rest); if (!it) return;
    const last = p.days.at(-1), dropped = { dinner: last.dinner, title: last.title, why: last.why, need: last.need };
    for (let j = p.days.length - 1; j > i; j--) Object.assign(p.days[j], { dinner: p.days[j - 1].dinner, title: p.days[j - 1].title, why: p.days[j - 1].why, need: p.days[j - 1].need });
    d.leftover = { id: it.id, name: it.name, dropped };
    savePlan(p); render(); toast(`🍲 ${it.name} eingeplant`); return;
  } else if (act === 'unleft') {
    const dropped = d.leftover.dropped; delete d.leftover;
    for (let j = i; j < p.days.length - 1; j++) Object.assign(p.days[j], { dinner: p.days[j + 1].dinner, title: p.days[j + 1].title, why: p.days[j + 1].why, need: p.days[j + 1].need });
    Object.assign(p.days.at(-1), dropped);
  } else if (act === 'done' && d.leftover) {
    d.status = 'gekocht'; savePlan(p); render();
    document.dispatchEvent(new CustomEvent('plan:leftoverEaten', { detail: { id: d.leftover.id } }));
    return;
  } else if (act === 'done') {
    d.status = 'gekocht'; savePlan(p); markCooked(r.id, d.date); render();
    await askUsed(needOf(d, r));
    document.dispatchEvent(new CustomEvent('plan:cooked', { detail: { title: r.title, date: d.date } }));
    return;
  } else if (act === 'skip') {
    d.status = 'uebersprungen';
  } else if (act === 'undo') d.status = 'geplant';
  else if (act === 'nothaw') {
    const w = b.dataset.w; if (w && !(getSettings().noThaw ?? []).includes(w)) setSetting('noThaw', [...(getSettings().noThaw ?? []), w]);
    toast(`Merkt sich: „${w}“ wird ohne Auftauen zubereitet. Änderbar unter Einstellungen → Essensplan.`); render(); return;
  } else if (act === 'shop') {
    const add = needOf(d, r).filter(([w]) => !has(items, w)).map(([, n]) => n);
    const added = add.filter(n => ctx.addShop(n));
    savePlan(p); render();
    toast(added.length ? `🛒 Auf die Einkaufsliste: ${added.join(', ')}` : 'Steht schon alles auf der Liste.');
    return;
  }
  savePlan(p); render();
}
// ---------- Gericht im Vollbild (F2, v77; v79 an Entwurf 08/09 angeglichen) ----------
// Nur Anzeige plus dieselben Aktionen wie im Plan. Die Aktionen laufen über den normalen Plan-Klick (onClick) des Tages,
// damit nichts doppelt programmiert ist.
const KIND_ICON = { rind: '🥩', gefluegel: '🍗', fisch: '🐟', veggie: '🥦', schwein: '🥓', sonst: '🍽️' };
const KIND_HUE = { rind: '#d9534a', gefluegel: '#f0a04b', fisch: '#f07a6a', veggie: '#5bbf72', schwein: '#d9707e', sonst: '#8a7bd1' };
// Deko-Emojis im Bild, passend zu den Zutaten (nur Anzeige)
const DECO = [['brokkoli', '🥦'], ['zitrone', '🍋'], ['paprika', '🫑'], ['tomate', '🍅'], ['kartoffel', '🥔'], ['reis', '🍚'], ['nudel', '🍝'], ['spaghetti', '🍝'], ['ei', '🥚'],
  ['spinat', '🥬'], ['zwiebel', '🧅'], ['knoblauch', '🧄'], ['karotte', '🥕'], ['linsen', '🫘'], ['bohne', '🫘'], ['käse', '🧀'], ['pilz', '🍄'], ['apfel', '🍎'], ['mais', '🌽'], ['chili', '🌶️']];
const decoOf = r => { const hay = [r.title, ...(r.need ?? []).map(n => n[1])].join(' ').toLowerCase(); return DECO.filter(([w]) => hay.includes(w)).map(([, i]) => i).filter((x, i, a) => a.indexOf(x) === i).slice(0, 2); };
export const dishLook = r => ({ icon: KIND_ICON[r?.kind] ?? '🍽️', hue: KIND_HUE[r?.kind] ?? KIND_HUE.sonst, deco: r ? decoOf(r) : [] });
function dishEl() {
  let d = document.getElementById('dish-view'); if (d) return d;
  d = Object.assign(document.createElement('dialog'), { id: 'dish-view', className: 'dish' });
  d.setAttribute('aria-label', 'Gericht');
  document.body.appendChild(d);
  d.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if ('dishClose' in b.dataset) return d.close();
    const act = b.dataset.dishAct; if (!act) return;
    d.close();
    // Aktion wie im Plan auslösen: unsichtbarer Knopf in einem Tages-Eintrag (auch wenn der Plan gerade nicht angezeigt wird)
    const li = Object.assign(document.createElement('li'), { hidden: true }); li.dataset.i = d.dataset.i;
    const fake = Object.assign(document.createElement('button'), { type: 'button' }); fake.dataset.act = act; if (b.dataset.w) fake.dataset.w = b.dataset.w;
    li.appendChild(fake); onClick({ target: fake }).finally(() => li.remove());
  });
  // Wisch nach rechts vom linken Rand oder nach unten am Bild schließt wie „Zurück“
  let sx = null, sy = null;
  d.addEventListener('touchstart', e => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; }, { passive: true });
  d.addEventListener('touchend', e => { if (sx == null) return; const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if ((sx < 40 && dx > 90 && Math.abs(dy) < 60) || (d.scrollTop <= 0 && dy > 120 && Math.abs(dx) < 50 && sy < 300)) d.close(); sx = null; }, { passive: true });
  return d;
}
function openDish(i, next = false) {
  const p = getPlan(), day = p.days[i], r = recipe(day?.dinner); if (!day || !r || day.leftover) return;
  const s = getSettings();
  const listed = new Set(loadShop().filter(x => !x.done).map(x => x.name.toLowerCase()));
  const need = needOf(day, r);
  const stat = w => { const it = has(items, w); return it ? (needsThaw(it) ? ['thaw', '❄️ Auftauen'] : ['ok', '✓ Im Vorrat']) : null; };
  const lineStat = (w, n) => stat(w) ?? (listed.has(String(n).toLowerCase()) ? ['list', 'Fehlt · auf Liste'] : ['miss', 'Fehlt']);
  // Zutaten: angepasste Liste des Tages, sonst Rezeptzeilen (mit Status, wenn eine Zutat darin vorkommt), sonst die Kurzliste
  let rows;
  if (day.need || !r.ingredients?.length) rows = need.map(n => ({ text: n[1], amt: n[2] ?? '', st: lineStat(n[0], n[1]) }));
  else rows = r.ingredients.map(line => { const n = need.find(([w]) => line.toLowerCase().includes(w)); const m = line.match(/^\s*([\d.,/½¼¾]+\s*(?:g|kg|ml|l|EL|TL|Stück|Stk|Dose|Dosen|Bund|Prise|Pck|Becher|Kopf|Zehe[n]?)?\.?)\s+(.*)$/i);
    return { text: m ? m[2] : line, amt: m ? m[1] : '', st: n ? lineStat(n[0], n[1]) : null }; });
  const have = rows.filter(x => x.st && (x.st[0] === 'ok' || x.st[0] === 'thaw')).length, withSt = rows.filter(x => x.st).length;
  const toBuy = need.filter(([w, n]) => !has(items, w) && !listed.has(n.toLowerCase()));
  const own = (ctx.utensils?.() ?? []);
  const methodWords = (r.method ?? '').toLowerCase();
  const tools = [...new Set([...(r.method ? r.method.split(/\s*(?:,|\/|\+| und )\s*/) : []), ...(r.tags ?? []).map(t => TAGS[t] ?? t)].map(x => x.trim()).filter(Boolean))];
  const stem = u => u.toLowerCase().split(/\s/)[0].replace(/(en|n|e)$/, '');
  const utChips = own.length ? own.map(u => ({ u: u.replace(/\s*\(.*\)\s*/, ''), on: !!methodWords && methodWords.includes(stem(u)) })) : tools.map(u => ({ u, on: true }));
  const UT_ICON = u => /ninja|heißluft|airfryer/i.test(u) ? '🌀' : /backofen|ofen/i.test(u) ? '♨️' : /pfanne/i.test(u) ? '🍳' : /herd|topf/i.test(u) ? '🔥' : /mikro/i.test(u) ? '📡' : /mixer|pürier/i.test(u) ? '🥤' : /grill/i.test(u) ? '🍖' : '🍲';
  const look = dishLook(r);
  const done = day.status === 'gekocht', skipped = day.status === 'uebersprungen', planned = day.status === 'geplant' && !next;
  // Hinweis oben (Entwurf: „Das Lachsfilet läuft heute ab. Dieses Gericht verbraucht es.“)
  const exp = need.map(([w]) => has(items, w)).filter(it => it && !it.frozenAt && it.expiry && daysTo(it.expiry) <= 2).sort((a, b) => a.expiry.localeCompare(b.expiry))[0];
  const thaw = need.map(([w]) => has(items, w)).find(needsThaw);
  const tomorrowAway = shiftsOn(addDays(day.date, 1)).filter(x => (x.code === 'S' || x.code === 'N') && shiftDay(x.person, addDays(day.date, 1))?.snack);
  const hints = [
    exp && `${esc(exp.name)} läuft ${daysTo(exp.expiry) <= 0 ? 'heute' : daysTo(exp.expiry) === 1 ? 'morgen' : 'übermorgen'} ab. Dieses Gericht verbraucht es.`,
    thaw && `❄️ ${esc(thaw.name)} am Vorabend in den Kühlschrank legen. <button type="button" class="link" data-dish-act="nothaw" data-w="${esc(thaw.name.toLowerCase())}">Ohne Auftauen</button>`,
    tomorrowAway.length && `🍱 Vorkochen: ${tomorrowAway.map(x => `${esc(x.person)} hat morgen ${SHIFTS[x.code].label}schicht`).join(', ')}. ${r.tags?.includes('mitnehmen') ? '1 Portion mehr kochen und in die Dose.' : 'Für die Dose eignet sich das Gericht weniger.'}`,
  ].filter(Boolean);
  const kindChip = ['fisch', 'rind', 'schwein', 'gefluegel', 'veggie'].includes(r.kind) ? `<span class="dchip kind">${esc(KINDS[r.kind])}</span>` : '';
  const methodName = r.method || utChips.find(x => x.on)?.u || '';
  const d = dishEl(); d.dataset.i = i;
  d.innerHTML = `<div class="dish-hero" style="--hue:${look.hue}">
      <button type="button" class="dish-back" data-dish-close aria-label="Zurück"><svg viewBox="0 0 12 20" aria-hidden="true"><path d="M10 2L2 10l8 8" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Zurück</span></button>
      ${look.deco[0] ? `<span class="dish-deco a" aria-hidden="true">${look.deco[0]}</span>` : ''}${look.deco[1] ? `<span class="dish-deco b" aria-hidden="true">${look.deco[1]}</span>` : ''}
      <span class="dish-big" aria-hidden="true">${look.icon}</span>
    </div>
    <div class="dish-body">
      <p class="dish-day">${esc(dayLabel(day.date))} · ${esc(getMeals(s).find(m => m.main)?.name ?? 'Abendessen')}${done ? ' · ✓ gekocht' : skipped ? ' · entfernt' : ''}</p>
      <h2 class="dish-title" tabindex="-1" autofocus>${r.fav ? '★ ' : ''}${esc(r.title)}</h2>
      <div class="dish-chips"><span class="dchip">🕒 ${esc(r.min)} Min</span>${r.servings ? `<span class="dchip">${esc(r.servings)} Portionen</span>` : ''}${kindChip}</div>
      ${hints.map(h => `<div class="dish-hint">${h}</div>`).join('')}
      ${day.why?.length ? `<div class="tiny plan-why">${day.why.map(w => `<span>✓ ${esc(w)}</span>`).join('')}</div>` : ''}
      ${r.kcal ? `<p class="sec-h">Kalorien pro Portion</p><div class="kcal-tiles"><div class="kcal-t on"><b>${esc(r.kcal)}</b><span>${esc(methodName || 'geschätzt')}</span></div></div>` : ''}
      ${utChips.length ? `<p class="sec-h">Utensilien</p><div class="ut-chips">${utChips.map(x => `<span class="ut-chip${x.on ? ' on' : ''}">${UT_ICON(x.u)} ${esc(x.u)}</span>`).join('')}</div>` : ''}
      ${rows.length ? `<p class="sec-h"><span>Zutaten</span>${withSt ? `<span class="sec-r">${have} von ${withSt} im Vorrat</span>` : ''}</p>
        <ul class="list dish-ing">${rows.map(x => `<li><div class="main"><div class="name">${esc(x.text)}</div>${x.amt ? `<div class="meta">${esc(x.amt)}</div>` : ''}</div>${x.st ? `<span class="dish-st ${x.st[0]}">${esc(x.st[1])}</span>` : ''}</li>`).join('')}</ul>
        ${day.need ? '<p class="tiny muted">Zutaten für diesen Tag angepasst.</p>' : ''}` : ''}
      ${r.steps?.length ? `<p class="sec-h">Zubereitung${methodName ? ' mit ' + esc(methodName) : ''}</p><ol class="dish-steps">${r.steps.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : '<p class="tiny muted">Für dieses Gericht sind keine Schritte hinterlegt. Unter Plan → Gerichte lassen sie sich ergänzen.</p>'}
      ${r.url ? `<p><a href="${esc(r.url)}" target="_blank" rel="noopener">Originalrezept öffnen ↗</a></p>` : ''}
      <p class="sec-h">Ändern</p>
      <ul class="list kv acts">
        ${day.status === 'geplant' ? `<li><button type="button" class="row-btn" data-dish-act="swap">Anderes Gericht vorschlagen<span class="chev">›</span></button></li>
        <li><button type="button" class="row-btn" data-dish-act="pick">Selbst wählen<span class="chev">›</span></button></li>
        <li><button type="button" class="row-btn" data-dish-act="needs">Zutaten anpassen<span class="chev">›</span></button></li>` : ''}
        ${toBuy.length && !done ? `<li><button type="button" class="row-btn" data-dish-act="shop">Fehlendes auf die Liste (${toBuy.length})</button></li>` : ''}
        ${day.status === 'geplant' ? '<li><button type="button" class="row-btn danger" data-dish-act="skip">Aus dem Plan entfernen</button></li>' : '<li><button type="button" class="row-btn" data-dish-act="undo">Rückgängig</button></li>'}
      </ul>
    </div>
    ${planned ? `<div class="dish-bar"><button type="button" data-dish-act="eat">Anders gegessen</button><button type="button" class="primary" data-dish-act="done">Gekocht</button></div>` : ''}`;
  if (!d.open) d.showModal();
  d.scrollTop = 0;
  d.querySelector('.dish-title')?.focus({ preventScroll: true });
}

// ---------- Für „Heute“ und die Vorrat-Detailansicht (v79) ----------
export function todayInfo() {
  const p = loadPlan(), t = isoLocal(), i = p?.days?.findIndex(d => d.date === t) ?? -1, d = i >= 0 ? p.days[i] : null, s = getSettings();
  const r = d && !d.leftover ? recipe(d.dinner) : null, ms = getMeals(s), ideaMs = ms.filter(m => m.mode === 'idea');
  const main = ms.find(m => m.main);
  const others = d ? ms.filter(m => m.mode === 'idea').map(m => ({ name: m.name, from: m.from, warm: m.warm, text: ideaText(d, m, ideaMs.findIndex(x => x.key === m.key)) })) : [];
  return { i, day: d, recipe: r, title: d ? mealOf(d).title : null, status: d?.status, leftover: d?.leftover, mainName: main?.name ?? 'Abendessen', mainAt: s.dinnerAt, look: dishLook(r), why: d?.why ?? [], others };
}
export function weekStats() {
  const p = loadPlan(), s = getSettings(), { thisEnd } = weekRange(), m0 = monday(isoLocal());
  const days = (p?.days ?? []).filter(d => d.date >= m0 && d.date <= thisEnd && d.status !== 'uebersprungen' && !d.leftover);
  const rs = days.map(d => recipe(d.dinner)).filter(Boolean);
  return { fish: rs.filter(r => r.kind === 'fisch').length, goalFish: s.weekFish ?? 2, cooked: days.filter(d => d.status === 'gekocht').length, days: days.length };
}
export async function openDayDish(i) { items = await foodItems(); openDish(i, false); }
export function plannedUses(name) {
  const n = String(name ?? '').toLowerCase(), p = loadPlan(); if (!p?.days) return [];
  return p.days.filter(d => daysTo(d.date) >= 0 && d.status === 'geplant' && !d.leftover).map(d => ({ d, r: recipe(d.dinner) })).filter(({ d, r }) => r && needOf(d, r).some(([w]) => n.includes(w)))
    .map(({ d, r }) => ({ day: dayLabel(d.date), title: r.title }));
}

// Nach einer Schicht-Änderung: offene Tage neu bewerten, Gekochtes bleibt
function rebuildOpen() { const p = loadPlan(); if (p?.days?.length) build(isoLocal(), p.days.filter(d => daysTo(d.date) >= 0)); }

// „Gekocht“: verbrauchte Zutaten antippen (bucht sie im Vorrat ab)
async function askUsed(need) {
  let left = need.map(([w]) => has(items, w)).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i);
  while (left.length) {
    const v = await ctx.ask('Was wurde verbraucht?', 'Antippen, was aufgebraucht ist. Der Rest bleibt im Vorrat.',
      [...left.map(x => ({ value: x.id, label: `${x.name} (${x.qty} ${x.unit})` })), { value: '', label: 'Fertig', cls: 'primary' }]);
    if (!v) break;
    const it = left.find(x => x.id === v);
    if (ctx.partsOf?.(it)) { await ctx.openEaten('cook', [it], `${it.name}: wie viel verbraucht?`); left = left.filter(x => x.id !== v); continue; }
    await ctx.store.consume(it.id, it.qty, 'eaten');
    left = left.filter(x => x.id !== v);
  }
  await ctx.renderPantry();
}

// ---------- Gerichte bearbeiten ----------
async function recipeAction(kind) {
  if (kind === 'starters') { addStarters(); build(); toast('Beispielgerichte übernommen'); return render(); }
  if (kind === 'new') return openEditor(null);
  if (kind === 'search') return searchChefkoch();
  if (kind === 'link' && ctx.showTab) return ctx.showTab('import');
  if (kind === 'link') {
    if (!ctx.store.importRecipe) {
      await ctx.ask('Import per Link', 'Der Import per Link braucht die gemeinsame Datenbank (Supabase), weil das Handy fremde Webseiten nicht direkt lesen darf. Bis dahin: auf der Rezeptseite Titel, Zutaten und Zubereitung markieren, kopieren und unter „Rezepttext einfügen“ einfügen.', [{ value: 'ok', label: 'OK', cls: 'primary' }]);
      return;
    }
    const url = await ctx.askInput('Rezept per Link', 'Link zur Rezeptseite', '', 'url'); if (!url) return;
    try { toast('Rezept wird geladen …'); const data = await ctx.store.importRecipe(url); return confirmImport(recipeFromParts({ ...data, url })); }
    catch (e) { await ctx.ask('Import hat nicht geklappt', esc(e.message) + '<br>Tipp: Rezepttext kopieren und unter „Rezepttext einfügen“ einfügen.', [{ value: 'ok', label: 'OK' }]); return; }
  }
  if (kind === 'photo') {
    const parts = await ctx.aiRecipePhoto?.(); if (!parts) return;
    return confirmImport(recipeFromParts(parts));
  }
  if (kind === 'paste') {
    const t = await ctx.askInput('Rezepttext einfügen', 'Titel, Zutaten und Zubereitung (von der Webseite kopiert)', '', 'textarea'); if (!t) return;
    const parsed = parseRecipeText(t); if (!parsed) return;
    return confirmImport(recipeFromParts(parsed));
  }
}
async function confirmImport(r) {
  const v = await ctx.ask(`„${r.title}“ übernehmen?`, `${esc(KINDS[r.kind])} · ${fmtMin(r.min)} · ${r.need.length} Zutaten erkannt: ${r.need.map(n => esc(n[1])).join(', ') || 'keine'}${r.steps?.length ? ` · ${r.steps.length} Schritte` : ''}`,
    [{ value: 'plan', label: '🍽️ In den Plan', cls: 'primary' }, { value: 'store', label: '📚 In den Rezeptspeicher' }, { value: 'edit', label: '✎ Vorher bearbeiten' }, { value: '', label: 'Abbrechen' }]);
  if (v === 'edit') return openEditor({ ...r, store: recTab === 'store' });
  if (!v) return;
  upsertRecipe({ ...r, store: v === 'store', src: r.url ? 'link' : 'own' }); toast(v === 'store' ? 'Im Rezeptspeicher abgelegt' : 'Gericht gespeichert');
  view = 'recipes'; recTab = v; render();
}

// Rezept-Editor (alle Felder). r = null → neues Rezept
let editing = null;
function openEditor(r) {
  editing = r?.id ? loadRecipes().find(x => x.id === r.id) ?? r : (r ?? { title: '', kind: 'veggie', min: 30, tags: [], store: recTab === 'store' });
  const f = $('#rec-form'), e = editing;
  f.reset();
  $('#rec-head').textContent = e.id ? 'Rezept bearbeiten' : 'Neues Rezept';
  f.title.value = e.title ?? ''; f.min.value = e.min ?? ''; f.kcal.value = e.kcal ?? ''; f.method.value = e.method ?? ''; f.servings.value = e.servings ?? '';
  f.ingredients.value = (e.ingredients?.length ? e.ingredients : (e.need ?? []).map(n => n[1])).join('\n');
  f.steps.value = (e.steps ?? []).join('\n'); f.url.value = e.url ?? '';
  const st = { kind: e.kind ?? 'veggie', tags: [...(e.tags ?? [])], fav: !!e.fav, store: !!e.store };
  const draw = () => {
    $('#rec-kind').innerHTML = Object.entries(KINDS).map(([k, l]) => `<button type="button" data-k="${k}" class="${st.kind === k ? 'active' : ''}">${esc(l)}</button>`).join('');
    $('#rec-min').innerHTML = [15, 20, 30, 45, 60, 90].map(m => `<button type="button" data-m="${m}" class="${+f.min.value === m ? 'active' : ''}">${fmtMin(m)}</button>`).join('');
    $('#rec-tags').innerHTML = [...Object.entries(TAGS), ['fav', '★ Lieblingsgericht']].map(([k, l]) => { const on = k === 'fav' ? st.fav : st.tags.includes(k); return `<button type="button" class="chip ${on ? 'accepted' : ''}" data-t="${k}">${on ? '✓ ' : ''}${esc(l)}</button>`; }).join('');
    $('#rec-place').innerHTML = `<button type="button" data-p="plan" class="${!st.store ? 'active' : ''}">🍽️ Im Plan</button><button type="button" data-p="store" class="${st.store ? 'active' : ''}">📚 Rezeptspeicher</button>`;
  };
  draw();
  f.onclick = ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.k) st.kind = b.dataset.k;
    else if (b.dataset.m) f.min.value = b.dataset.m;
    else if (b.dataset.t === 'fav') st.fav = !st.fav;
    else if (b.dataset.t) st.tags = st.tags.includes(b.dataset.t) ? st.tags.filter(x => x !== b.dataset.t) : [...st.tags, b.dataset.t];
    else if (b.dataset.p) st.store = b.dataset.p === 'store';
    else return;
    draw();
  };
  f.min.oninput = draw;
  // KI: Gericht anpassen (Vorschlag füllt das Formular, gespeichert wird erst nach deiner Prüfung)
  $('#rec-ai').onclick = async () => {
    const ls = t => t.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    const r = await ctx.aiAdapt?.({ title: f.title.value.trim(), ingredients: ls(f.ingredients.value), steps: ls(f.steps.value), min: parseInt(f.min.value) || null, servings: f.servings.value.trim() || null });
    if (!r) return;
    if (r.title) f.title.value = r.title;
    if (r.ingredients?.length) f.ingredients.value = r.ingredients.join('\n');
    if (r.steps?.length) f.steps.value = r.steps.join('\n');
    if (r.min) f.min.value = r.min;
    if (r.servings) f.servings.value = r.servings;
    draw();
    await ctx.ask('Vorschlag der KI übernommen', `${esc(r.note || 'Das Gericht wurde angepasst.')}<br><span class="muted tiny">Bitte prüfen (Mengen, Zeiten) und dann speichern. Kalorien sind nicht neu berechnet.</span>`, [{ value: 'ok', label: 'OK', cls: 'primary' }]);
  };
  const d = $('#rec-dialog');
  d.onclose = () => {
    if (d.returnValue !== 'save' || !f.title.value.trim()) return;
    const lines = t => t.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    const ingredients = lines(f.ingredients.value);
    const oldNames = (e.need ?? []).map(n => n[1]).join('\n');
    const need = ingredients.join('\n') === oldNames && e.need?.length ? e.need : ingredients.map(needFromLine).filter(Boolean).filter(([w]) => !/^(salz|pfeffer|wasser|öl|zucker)$/.test(w));
    upsertRecipe({ ...(e.id ? { id: e.id } : {}), title: f.title.value.trim(), kind: st.kind, min: parseInt(f.min.value) || 30, kcal: parseInt(f.kcal.value) || null,
      method: f.method.value.trim(), servings: f.servings.value.trim() || null, ingredients, steps: lines(f.steps.value), url: f.url.value.trim() || null,
      need, tags: st.tags, fav: st.fav, store: st.store, src: e.src ?? (e.url ? 'link' : 'own') });
    toast('Rezept gespeichert'); view = 'recipes'; recTab = st.store ? 'store' : 'plan'; rebuildOpen(); render();
  };
  d.returnValue = ''; d.showModal();
}
async function editRecipe(id) { openEditor({ id }); }
// Rezept-Import-Seite unter „Mehr“ (v79): übernehmen oder vorher bearbeiten, wie „confirmImport“
export function saveImported(r, place) {
  upsertRecipe({ ...r, store: place === 'store', src: r.url ? 'link' : 'own' }); rebuildOpen();
  toast(place === 'store' ? 'Im Rezeptspeicher abgelegt' : 'Gericht gespeichert, der Plan kann es nutzen'); view = 'recipes'; recTab = place; render();
}
export function editImported(r) { recTab = 'plan'; openEditor({ ...r, store: false }); }
export const pantryHas = w => !!has(items, w);

export function initPlan(c) {
  ctx = c;
  document.addEventListener('change', e => {
    const i = e.target.closest?.('[data-conf]'); if (!i) return;
    setShiftConf(getSettings().myName, i.dataset.conf, i.dataset.f, i.value); localStorage.setItem('shiftConfOpen', '1'); rebuildOpen(); render();
  });
  document.addEventListener('input', e => {
    if (e.target.id !== 'rec-q') return;
    recQ = e.target.value;
    document.querySelectorAll('.rec-list li[data-q]').forEach(li => li.hidden = !matchAll(recQ, li.dataset.q));
  });
  document.addEventListener('toggle', e => { if (e.target.classList?.contains('day')) dayOpen.set(e.target.dataset.date, e.target.open); }, true);
  document.addEventListener('toggle', e => { if (e.target.classList?.contains('plan-head')) goalsOpen = e.target.open; }, true);
  document.addEventListener('toggle', e => { if (e.target.classList?.contains('shift-cal')) e.target.open ? localStorage.removeItem('shiftCalClosed') : localStorage.setItem('shiftCalClosed', '1'); }, true);
  document.addEventListener('toggle', e => { if (e.target.classList?.contains('shift-conf')) e.target.open ? localStorage.setItem('shiftConfOpen', '1') : localStorage.removeItem('shiftConfOpen'); }, true);
  // Demo: Beispielgerichte einmal übernehmen, mit Beispiel-Lieblingsgericht und lange nicht Gegessenem
  if (localStorage.getItem('speisekammer.seedStarters')) {
    addStarters(); localStorage.removeItem('speisekammer.seedStarters');
    updateRecipe('chili', r => r.fav = true);
    updateRecipe('pfannkuchen', r => { r.last = addDays(isoLocal(), -60); r.count = 4; });
  }
  const tab = $('#tab-plan'); if (!tab) return;
  tab.addEventListener('click', onClick);
  if (ctx.makeSwipe) planSw = ctx.makeSwipe(tab);
  $('#tab-cal')?.addEventListener('click', onClick);
  document.addEventListener('tab:shown', e => { if (e.detail?.tab === 'cal') openCalendar(); });
  document.querySelector('nav button[data-tab=plan]')?.addEventListener('click', render);
  document.addEventListener('pantry:changed', render);
  document.addEventListener('shared:changed', e => { if (['speisekammer.plan', 'speisekammer.recipes', 'speisekammer.shifts'].includes(e.detail?.key) && (tab.classList.contains('active') || calOn())) render(); });
  render();
}
