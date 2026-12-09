import { localStore } from './store.js';
import { SUPABASE_URL, VAPID_PUBLIC_KEY } from './config.js';
import { CATEGORIES, isFoodCat, OTHER_CATS, guessCategory, defaultExpiry, freezeExpiry, isoLocal, PACKS, PACK_SOURCE, packExpiry, OPENED_DAYS, iconFor } from './categories.js';
import { parseReceipt, ocrImage } from './receipt.js';
import { getSettings, setSetting, tipsOn, showPreset, applyShowPreset, hasOwnShow, showToHousehold, showReset } from './settings.js';
import { initShared, HOUSEHOLD_KEYS, MEMBER_KEYS, MERGE_KEYS, mergePlan, canon, BASEK, DIRTY } from './shared.js';
import { renderWeight, setWeight, weekStart } from './weight.js';
import { initPlan, todayInfo, weekStats, openDayDish, plannedUses, saveImported, editImported, pantryHas } from './plan.js';
import { recipeFromParts, parseRecipeText } from './recipes.js';
import { ringsHtml } from './rings.js';
import { CARDS, GROUPS, SOURCES as MED_SOURCES, PURPOSE, NOTICE, EMERGENCY, EXCLUDE_NOTE, loadMeds, saveMeds } from './meds.js';
import { shiftOf, shiftDay, SHIFTS } from './shifts.js';
import { scanBarcode, lookupBarcode, nutritionLine } from './barcode.js';
import { CHAINS, chainName, listOffers, addOffer, deleteOffer, defaultUntil, offersFor, allOffers, shoppingCheck } from './offers.js';
import { tipFor, listHints, SOURCE, ARZT } from './tips.js';
import { getMeals, mainMeal, firstMeal, eatenTime, DEFAULT_MEALS, mealCountOf, ORD } from './meals.js';
import { initEaten, openEaten, partsOf, partsLabel, partsLeft, configureParts, eatenPending } from './eaten.js';
import { initOnboarding } from './onboarding.js';
import { initAi, aiOn, parsePhoto, adaptRecipe } from './ai.js';
const moreHtml = t => t?.more?.length ? `<details class="tip-more"><summary>Mehr dazu</summary>${t.more.map(m => `<p class="tiny">${esc(m)}</p>`).join('')}${t.doc ? `<p class="tiny muted">${esc(ARZT)}</p>` : ''}</details>` : '';
import { conditionLabel, searchConditions, conditionTags } from './conditions.js';
import { initHealth } from './health.js';
import { monthReport, productKey, pretty, ymOf, toCSV, parseSize } from './balance.js';

const $ = s => document.querySelector(s);
const store = SUPABASE_URL ? (await import('./store-supabase.js')).supabaseStore : localStore;
let WARN_DAYS = +(localStorage.getItem('warnDays') ?? 3);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = n => (n ?? 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });

function daysLeft(expiry) {
  if (!expiry) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((new Date(expiry + 'T00:00:00') - today) / 86400000);
}
const fmtDate = iso => iso ? new Date(iso + 'T00:00:00').toLocaleDateString('de-DE') : '';
// v79: Chips wie im Entwurf: Heute, Morgen, 2 Tage, 2 Wochen, Lange haltbar
function expiryBadge(d, frozen = false) {
  if (d == null) return '<span class="badge">ohne Datum</span>';
  if (d < 0) return `<span class="badge expired">seit ${-d} ${d === -1 ? 'Tag' : 'Tagen'}</span>`;
  if (d === 0) return '<span class="badge expired">Heute</span>';
  const cls = frozen && d > WARN_DAYS ? 'frozen' : d <= WARN_DAYS ? 'soon' : d >= 60 ? '' : 'fresh';
  const txt = d === 1 ? 'Morgen' : d < 14 ? `${d} Tage` : d < 60 ? `${Math.round(d / 7)} Wochen` : frozen ? 'Gefroren' : 'Lange haltbar';
  return `<span class="badge ${cls}">${txt}</span>`;
}
function expiryBadgeOld(d, frozen = false) {
  if (frozen && d != null && d > WARN_DAYS) return `<span class="badge frozen">❄️ noch ${d > 60 ? Math.round(d / 30) + ' Mon' : d + ' T'}</span>`;
  if (d == null) return '<span class="badge">ohne Datum</span>';
  if (d < 0) return `<span class="badge expired">seit ${-d} T abgelaufen</span>`;
  if (d === 0) return '<span class="badge expired">heute</span>';
  if (d <= WARN_DAYS) return `<span class="badge soon">noch ${d} T</span>`;
  return `<span class="badge fresh">noch ${d} T</span>`;
}

// ---------- Dialoge ohne Tastatur beim Öffnen ----------
// showModal() fokussiert sonst das erste Eingabefeld, und das iPhone öffnet sofort die Tastatur.
// Die Überschrift (bzw. der Dialog selbst) bekommt den Fokus; die Tastatur kommt erst beim Antippen eines Feldes.
document.querySelectorAll('dialog').forEach(d => {
  const h = d.querySelector('h2') ?? d;
  if (!d.querySelector('[autofocus]')) { h.setAttribute('tabindex', '-1'); h.setAttribute('autofocus', ''); }
});
const _showModal = HTMLDialogElement.prototype.showModal;
HTMLDialogElement.prototype.showModal = function () {
  _showModal.call(this);
  const a = document.activeElement;
  if (a && this.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) { a.blur(); (this.querySelector('h2') ?? this).focus?.({ preventScroll: true }); }
};

// ---------- Tabs (v79: Heute, Vorrat, Plan, Einkauf, Mehr; Bon, Bilanz, Einstellungen, Kalender, Import als Unterseiten von „Mehr“) ----------
const TAB_TITLES = { today: 'Heute', pantry: 'Vorrat', scan: 'Kassenbon', plan: 'Wochenplan', shop: 'Einkauf', more: 'Mehr', log: 'Monatsbilanz', kitchen: 'Einstellungen', cal: 'Kalender', import: 'Rezept importieren' };
const SUB_OF = { scan: 'more', log: 'more', kitchen: 'more', cal: 'more', import: 'more' };
let curTab = 'today';
// Kopf: kleine Zeile über dem großen Titel (pre), großer Titel, graue Zeile darunter (sub)
function setHead(tab, { pre = '', title, sub = '' } = {}) {
  if (tab !== curTab) return;
  $('#large-pre').textContent = pre; $('#large-sub').textContent = sub;
  $('#large-title').textContent = $('#bar-title').textContent = title ?? TAB_TITLES[tab] ?? '';
}
function showTab(name, { again = false } = {}) {
  const navName = SUB_OF[name] ?? name;
  curTab = name;
  document.querySelectorAll('nav button').forEach(x => { x.classList.toggle('active', x.dataset.tab === navName); x.setAttribute('aria-selected', x.dataset.tab === navName); });
  setHead(name, {});
  const back = $('#nav-back'); back.classList.toggle('hidden', !SUB_OF[name]);
  swClose?.(); shopSwClose?.();
  // Wie bei iOS: neuer Tab beginnt oben; nochmal auf den aktiven Tab tippen scrollt sanft nach oben
  window.scrollTo({ top: 0, behavior: again ? 'smooth' : 'auto' });
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + name));
  $('#fab').classList.toggle('hidden', name !== 'pantry');
  if (name === 'today') renderToday();
  if (name === 'pantry') renderPantry(true);
  if (name === 'more') renderMore();
  if (name === 'log') renderLog();
  if (name === 'shop') renderShop();
  if (name === 'import') renderImport();
  if (name === 'scan') setHead('scan', { pre: 'Mehr' });
  if (name === 'kitchen') setHead('kitchen', { pre: 'Mehr' });
  document.dispatchEvent(new CustomEvent('tab:shown', { detail: { tab: name } }));
}
window.__showTab = showTab;
document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => {
  const again = b.classList.contains('active') && !SUB_OF[curTab];
  showTab(b.dataset.tab, { again });
}));
$('#nav-back').addEventListener('click', () => showTab(SUB_OF[curTab] ?? 'more'));
// Wisch vom linken Rand nach rechts auf einer Unterseite = zurück (wie iOS)
{
  let sx = null, sy = 0;
  addEventListener('touchstart', e => { const t = e.touches[0]; sx = SUB_OF[curTab] && t.clientX < 24 && !document.querySelector('dialog[open]') ? t.clientX : null; sy = t.clientY; }, { passive: true });
  addEventListener('touchend', e => { if (sx == null) return; const t = e.changedTouches[0]; if (t.clientX - sx > 80 && Math.abs(t.clientY - sy) < 60) $('#nav-back').click(); sx = null; }, { passive: true });
}

// ---------- Navigationsleiste: kleiner Titel + Unschärfe, sobald der große Titel weggescrollt ist ----------
{
  let ticking = false;
  const upd = () => { ticking = false; const h = $('#large-title'), bar = $('.topbar'); if (h && bar) document.body.classList.toggle('scrolled', h.getBoundingClientRect().bottom <= bar.getBoundingClientRect().bottom + 4); };
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(upd); } }, { passive: true });
  upd();
}

// ---------- Darstellung: Automatisch / Hell / Dunkel (nur dieses Gerät) ----------
const THEME_KEY = 'speisekammer.theme';
function applyTheme() {
  const t = localStorage.getItem(THEME_KEY) || 'auto';
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  document.querySelectorAll('[data-theme-set]').forEach(b => { b.classList.toggle('active', b.dataset.themeSet === t); b.setAttribute('aria-pressed', b.dataset.themeSet === t); });
  // Statusleisten-Farbe passend zur gewählten Darstellung
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  metas.forEach(m => { if (!m.dataset.orig) m.dataset.orig = m.content; m.content = t === 'auto' ? m.dataset.orig : (t === 'dark' ? '#000000' : '#f2f2f7'); });
}
$('#theme-pick')?.addEventListener('click', e => {
  const b = e.target.closest('[data-theme-set]'); if (!b) return;
  if (b.dataset.themeSet === 'auto') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, b.dataset.themeSet);
  applyTheme();
});
applyTheme();

// ---------- Vorrat ----------
let pantryCache = null;
const norm = t => String(t ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss');
let pantrySeg = 'all', pantryStats = null;
const LOCS = ['Kühlschrank', 'Gefrierschrank', 'Vorratsschrank'];
async function renderPantry(useCache) {
  const items = useCache === true && pantryCache ? pantryCache : (pantryCache = await store.listItems());
  const words = norm($('#search').value).split(/\s+/).filter(Boolean);
  const loc = $('#filter-loc').value;
  // Gefrierschrank-Inventar: älteste Einfrierung zuerst, mit Datum und Dauer
  const fz = loc === 'Gefrierschrank', frozeOn = i => i.frozenAt || (i.location === 'Gefrierschrank' ? (i.addedAt ?? '').slice(0, 10) : null);
  const soonOnly = pantrySeg === 'soon' && !fz;
  const shown = items
    .filter(i => { const hay = norm([i.name, i.category, i.location, i.size].join(' ')); return words.every(w => hay.includes(w)); })
    .filter(i => !loc || i.location === loc)
    .filter(i => !soonOnly || (isFoodCat(i.category) && daysLeft(i.expiry) != null && daysLeft(i.expiry) <= WARN_DAYS))
    .sort(fz ? (a, b) => (frozeOn(a) || '9').localeCompare(frozeOn(b) || '9')
             : (a, b) => (daysLeft(a.expiry) ?? 1e9) - (daysLeft(b.expiry) ?? 1e9));
  const inFreezer = items.filter(i => i.location === 'Gefrierschrank');
  const weeksAgo = d => { const w = Math.floor((Date.now() - new Date(d + 'T12:00')) / 6048e5); return w < 1 ? 'diese Woche' : w === 1 ? 'vor 1 Woche' : w < 9 ? `vor ${w} Wochen` : `vor ${Math.round(w / 4.3)} Monaten`; };
  $('#pantry-seg').classList.toggle('hidden', fz);
  $('#pantry-seg').querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.pseg === pantrySeg));
  $('#freezer-head').innerHTML = fz
    ? `<div class="freezer-sum"><button type="button" class="chip" id="freezer-close">‹ Alle Orte</button> ❄️ <b>${inFreezer.length} Artikel</b> im Gefrierschrank${inFreezer.length ? ' · älteste zuerst' : ''}</div>` : '';

  const sh = getSettings();
  // Gruppiert nach Ort (wie im Entwurf), solange nicht gesucht oder gefiltert wird
  const grouped = !fz && !soonOnly && !words.length;
  const metaFor = i => [
    sh.showQty && (partsLabel(i) ? esc(partsLabel(i)) : `${esc(+(+i.qty).toFixed(2))} ${esc(i.unit === 'Portion' && i.qty != 1 ? 'Portionen' : i.unit)}${i.size ? ' · ' + esc(i.size) : ''}`),
    sh.showCategory && esc(i.category), sh.showLocation && !grouped && esc(i.location),
    i.frozenAt && !sh.showFrozenDetail && 'gefroren',
    sh.showPack && drinksOn() && i.pack && PACKS[i.pack] && esc(PACKS[i.pack].label),
    sh.showPrice && i.price != null && eur(i.price),
    sh.showExpiryDate && i.expiry && !i.frozenAt && `bis ${fmtDate(i.expiry)}`,
  ].filter(Boolean).join(' · ');
  const swipe = sh.swipePantry !== false;
  const row = i => `
    <li data-id="${i.id}" ${swipe ? 'class="swipe"' : ''}>
      ${swipe ? `<div class="sw-actions sw-start"><button type="button" class="sw-act sw-shop" data-sw="shop">${SW_ICON.shop}<span>Einkaufsliste</span></button><button type="button" class="sw-act sw-edit" data-sw="edit">${SW_ICON.edit}<span>Bearbeiten</span></button></div>
      <div class="sw-actions sw-end"><button type="button" class="sw-act sw-eaten" data-sw="eaten">${SW_ICON.check}<span>Aufgebraucht</span></button><button type="button" class="sw-act sw-wasted" data-sw="wasted">${SW_ICON.trash}<span>Entsorgt</span></button></div>` : ''}
      <div class="${swipe ? 'sw-body' : 'li-body'}"><span class="it-ico" aria-hidden="true">${iconFor(i.name, i.category)}</span><div class="main">
        <div class="name">${esc(i.name)}</div>
        ${metaFor(i) ? `<div class="meta">${metaFor(i)}</div>` : ''}
        ${sh.showOpened && drinksOn() && i.openedAt ? `<div class="meta">🥤 Geöffnet am ${fmtDate(i.openedAt)} · gekühlt ca. ${OPENED_DAYS} Tage (Richtwert)</div>` : ''}
        ${fz && frozeOn(i) ? `<div class="meta frozen-meta">❄️ eingefroren ${fmtDate(frozeOn(i))} (${weeksAgo(frozeOn(i))})${i.expiry ? ` · bis ${fmtDate(i.expiry)}` : ''}</div>` : ''}
        ${!fz && i.frozenAt && sh.showFrozenDetail ? `<div class="meta frozen-meta">❄️ Tiefkühl bis ${fmtDate(i.expiry)} · eingefroren ${fmtDate(i.frozenAt)}</div>` : ''}
      </div>
      ${sh.showExpiryBadge ? expiryBadge(daysLeft(i.expiry), !!i.frozenAt) : ''}
      </div>
    </li>`;
  if (grouped) {
    const groups = LOCS.map(l => [l, shown.filter(i => i.location === l)]).concat([['Sonstige', shown.filter(i => !LOCS.includes(i.location))]]).filter(([, l]) => l.length);
    $('#pantry-list').innerHTML = groups.map(([l, list]) => `<li class="aisle-head"><span>${esc(l)}</span>${l === 'Gefrierschrank'
      ? `<button type="button" class="head-link" id="freezer-open">Inventar ›</button>` : ''}<span class="head-n">${list.length}</span></li>${list.map(row).join('')}`).join('');
  } else $('#pantry-list').innerHTML = shown.map(row).join('');
  $('#pantry-empty').classList.toggle('hidden', items.length > 0);
  if (!shown.length && items.length) $('#pantry-list').innerHTML = `<li class="muted">${soonOnly && !words.length ? 'Nichts läuft in den nächsten Tagen ab.' : `Nichts gefunden für „${esc($('#search').value)}“${loc ? ' in ' + esc(loc) : ''}.`}</li>`;

  const soon = items.filter(i => isFoodCat(i.category)).filter(i => { const d = daysLeft(i.expiry); return d != null && d <= WARN_DAYS; });
  const soonW = soon.filter(i => !leftovers([i]).length);
  $('#warn-box').innerHTML = soonW.length && sh.showWarnBox && pantrySeg !== 'soon'
    ? `<div class="warn" id="warn-soon">⚠️ ${soonW.length} Artikel ${soonW.length === 1 ? 'läuft' : 'laufen'} bald ab: ${soonW.slice(0, 5).map(i => esc(i.name)).join(', ')}${soonW.length > 5 ? ' …' : ''}</div>`
    : '';
  // Kennzahlen für die Ringe auf „Heute“ (v79; vorher im Vorrat): Gefrorenes zählt als frisch
  const dated = items.filter(i => isFoodCat(i.category) && daysLeft(i.expiry) != null);
  const st = { fresh: 0, soon: 0, gone: 0, dated: dated.length, soonItems: soon };
  for (const i of dated) { const d = daysLeft(i.expiry); if (d < 0) st.gone++; else if (d <= WARN_DAYS) st.soon++; else st.fresh++; }
  pantryStats = st;
  $('#pantry-rings').innerHTML = '';
  checkMinStock(items);
  renderLeftovers(items);
  budgetWarn();
  renderDrinkCounter();
  if (curTab === 'today') renderToday();
  return soon;
}
const SW_ICON = {
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 6.5h15M9.5 6.5V4.5h5v2M6.5 6.5l1 13h9l1-13M10 10.5v6M14 10.5v6"/></svg>',
  shop: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4h2.8l2.2 11h10l2-7.5H6.2"/><circle cx="9" cy="19.5" r="1.4"/><circle cx="17" cy="19.5" r="1.4"/></svg>',
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l1-4.5L15.5 5a2 2 0 0 1 3 3L8 18.5z"/></svg>',
  swap: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h15l-3.5-3.5M20 16H5l3.5 3.5"/></svg>',
  tag: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3.5 12.5V4h8.5l8.5 8.5-8.5 8.5z"/><circle cx="8" cy="8.5" r="1.3"/></svg>',
  aisle: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 5h14M5 12h14M5 19h14"/></svg>',
};
window.__swIcon = SW_ICON;
$('#pantry-seg').addEventListener('click', e => { const b = e.target.closest('[data-pseg]'); if (!b) return; pantrySeg = b.dataset.pseg; $('#filter-loc').value = ''; renderPantry(true); });
document.addEventListener('click', e => { if (e.target.closest('#warn-soon')) { pantrySeg = 'soon'; renderPantry(true); } });
$('#search').addEventListener('input', () => renderPantry(true));
document.addEventListener('click', e => { if (e.target.id === 'freezer-open') { $('#filter-loc').value = 'Gefrierschrank'; renderPantry(); } if (e.target.id === 'freezer-close') { $('#filter-loc').value = ''; renderPantry(); } });
$('#filter-loc').addEventListener('change', renderPantry);

// ---------- Wischen in Listen (Vorrat v72, Einkauf und Plan v79) ----------
// Pointer Events + CSS touch-action: pan-y: senkrecht scrollt der Browser, waagerecht gehört der Geste. Erst ab 12 px und
// klar waagerecht (1,5-fach) startet sie; Knöpfe rasten ein (ab 80 % eines Knopfs), nichts löst beim bloßen Wischen aus.
const SWW = 84; // Breite eines Knopfs
function makeSwipe(list, enabled = () => true) {
  const S = { open: null, last: 0, g: null };
  const width = (li, side) => li.querySelectorAll(`.sw-${side} .sw-act`).length * SWW;
  S.close = except => {
    if (!S.open || S.open === except) return;
    const b = S.open.querySelector('.sw-body'); if (b) { b.style.transition = ''; b.style.transform = ''; }
    S.open.classList.remove('sw-l', 'sw-r'); S.open = null;
  };
  list.addEventListener('pointerdown', e => {
    if (!enabled()) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const li = e.target.closest('li.swipe'); if (!li || e.target.closest('.sw-act')) return;
    S.close(li);
    const L = width(li, 'end'), R = width(li, 'start');
    S.g = { li, id: e.pointerId, x: e.clientX, y: e.clientY, mode: null, w: 0, L, R,
      base: li.classList.contains('sw-l') ? -L : li.classList.contains('sw-r') ? R : 0 };
  });
  list.addEventListener('pointermove', e => {
    const g = S.g; if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.mode) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { S.g = null; return; }
      if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      g.mode = 'x'; g.li.classList.add('sw-drag'); g.body = g.li.querySelector('.sw-body'); g.body.style.transition = 'none';
      try { g.body.setPointerCapture(e.pointerId); } catch { /* egal */ }
    }
    g.w = Math.max(-g.L, Math.min(g.R, g.base + dx));
    g.body.style.transform = `translateX(${g.w}px)`;
  });
  const end = e => {
    const g = S.g; if (!g || e.pointerId !== g.id) return; S.g = null;
    if (g.mode !== 'x') return;
    S.last = Date.now(); setTimeout(() => g.li.classList.remove('sw-drag'), 350);
    g.body.style.transition = '';
    g.li.classList.remove('sw-l', 'sw-r'); S.open = null;
    if (e.type !== 'pointercancel' && g.L && g.w < -SWW * 0.8) { g.li.classList.add('sw-l'); S.open = g.li; g.body.style.transform = `translateX(${-g.L}px)`; }
    else if (e.type !== 'pointercancel' && g.R && g.w > SWW * 0.8) { g.li.classList.add('sw-r'); S.open = g.li; g.body.style.transform = `translateX(${g.R}px)`; }
    else g.body.style.transform = '';
  };
  list.addEventListener('pointerup', end); list.addEventListener('pointercancel', end);
  // true = Klick gehört zur Geste (Ende eines Wischs oder Schließen offener Knöpfe)
  S.eat = () => { if (Date.now() - S.last < 400) return true; if (S.open) { S.close(); return true; } return false; };
  return S;
}
const pantrySw = makeSwipe($('#pantry-list'), () => getSettings().swipePantry !== false);
const swClose = except => pantrySw.close(except);
// Kurze Meldung mit „Rückgängig“
function undoToast(msg, fn) {
  let t = document.getElementById('undo-toast');
  if (!t) { t = document.createElement('div'); t.id = 'undo-toast'; document.body.appendChild(t); }
  t.innerHTML = `<span></span><button type="button">Rückgängig</button>`; t.firstChild.textContent = msg;
  t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 7000);
  t.querySelector('button').onclick = async () => { t.classList.remove('show'); clearTimeout(t._h); try { await fn(); } catch (err) { toast('Rückgängig ging nicht: ' + (err?.message ?? err)); } };
}
async function swAct(li, kind) {
  const it = (await store.listItems()).find(i => i.id === li.dataset.id); swClose(); if (!it) return;
  return quickAct(it, kind);
}
async function quickAct(it, kind) {
  if (kind === 'edit') return openItem(it);
  if (kind === 'shop') { const ok = addShop(it.name); toast(ok ? `${it.name} steht auf der Einkaufsliste` : `${it.name} steht schon auf der Liste`); return; }
  const snap = JSON.parse(JSON.stringify(it)), since = new Date().toISOString();
  await store.consume(it.id, it.qty, kind);
  if (kind === 'eaten' && drinkLevel() >= 2) await logDrinkKcal(it, it.qty);
  await renderPantry();
  document.dispatchEvent(new Event('pantry:changed'));
  undoToast(kind === 'eaten' ? `${it.name} aufgebraucht` : `${it.name} entsorgt (zählt als Verlust)`, async () => {
    await store.undoConsume(snap, since); await renderPantry(); document.dispatchEvent(new Event('pantry:changed'));
  });
}
// Tippen auf Artikel → Detailansicht (v79, Entwurf 05); Teilmengen, Einfrieren usw. unter „Weitere Aktionen“
let current = null;
$('#pantry-list').addEventListener('click', async e => {
  const li = e.target.closest('li[data-id]'); if (!li) return;
  if (e.target.closest('.sw-act')) return swAct(li, e.target.closest('.sw-act').dataset.sw);
  if (pantrySw.eat()) return;
  const it = (await store.listItems()).find(i => i.id === li.dataset.id); if (it) openItemView(it);
});
function openUse(it) {
  current = it;
  $('#use-title').textContent = current.name;
  $('#use-qty').value = current.qty;
  const frozen = !!current.frozenAt, d = daysLeft(current.expiry);
  const fz = freezeExpiry(current);
  const canFreeze = !frozen && current.location !== 'Gefrierschrank' && !(d != null && d < 0);
  $('#use-freeze').classList.toggle('hidden', !canFreeze);
  $('#use-thaw').classList.toggle('hidden', !frozen);
  $('#use-opened').classList.toggle('hidden', !(drinksOn() && current.category === 'Getränke' && !current.openedAt && !frozen));
  $('#use-freeze-info').innerHTML = frozen
    ? `❄️ Eingefroren am ${fmtDate(current.frozenAt)}, empfohlen bis ${fmtDate(current.expiry)}.`
    : canFreeze
      ? `Einfrieren: haltbar bis ca. ${fmtDate(fz.date)} (${fz.months} Monate, ${fz.source ? 'laut ' + esc(fz.source) : 'Annahme ohne Quelle'}).${fz.hint ? ' ' + esc(fz.hint) : ''}`
      : (d != null && d < 0 && !frozen ? 'Abgelaufenes nicht mehr einfrieren.' : '');
  $('#use-dialog').showModal();
}

// ---------- Vorrat-Detail (v79, Entwurf 05): Vollbild wie „Gericht“ ----------
const longDay = iso => iso ? new Date(iso + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'long' }) : '–';
function itemViewEl() {
  let d = document.getElementById('item-view'); if (d) return d;
  d = Object.assign(document.createElement('dialog'), { id: 'item-view', className: 'dish iv' });
  d.setAttribute('aria-label', 'Artikel');
  document.body.appendChild(d);
  d.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if ('ivClose' in b.dataset) return d.close();
    const it = (await store.listItems()).find(i => i.id === d.dataset.id);
    if (!it) return d.close();
    const act = b.dataset.iv;
    if (act === 'shop') return quickAct(it, 'shop');
    d.close();
    if (act === 'eaten' || act === 'wasted' || act === 'edit') return quickAct(it, act);
    if (act === 'more') return openUse(it);
  });
  let sx = null, sy = null;
  d.addEventListener('touchstart', e => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; }, { passive: true });
  d.addEventListener('touchend', e => { if (sx == null) return; const t = e.changedTouches[0]; if (sx < 40 && t.clientX - sx > 90 && Math.abs(t.clientY - sy) < 60) d.close(); sx = null; }, { passive: true });
  return d;
}
function openItemView(it) {
  const d = itemViewEl(); d.dataset.id = it.id;
  const left = daysLeft(it.expiry), frozen = !!it.frozenAt;
  // Frischebalken: Anteil der verbrauchten Haltbarkeit seit dem Einkauf
  const from = it.frozenAt || (it.addedAt ?? '').slice(0, 10), total = from && it.expiry ? Math.max(1, Math.round((new Date(it.expiry + 'T12:00') - new Date(from + 'T12:00')) / 864e5)) : null;
  const used = total && left != null ? Math.max(0.04, Math.min(1, 1 - left / total)) : null;
  const col = left == null ? 'var(--gray)' : left <= 0 ? 'var(--red)' : left <= WARN_DAYS ? 'var(--orange)' : frozen ? 'var(--blue)' : 'var(--green)';
  const qty = partsLabel(it) || `${+(+it.qty).toFixed(2)} ${it.unit === 'Portion' && it.qty != 1 ? 'Portionen' : it.unit}`;
  const rows = [
    ['Menge', qty + (it.size ? ' · ' + it.size : '')],
    ['Ort', it.location],
    [frozen ? 'Tiefkühl bis' : 'Haltbar bis', it.expiry ? longDay(it.expiry) : 'ohne Datum'],
    frozen && ['Eingefroren', longDay(it.frozenAt)],
    frozen && it.origExpiry && ['MHD (Kühlschrank)', longDay(it.origExpiry)],
    it.openedAt && ['Geöffnet', longDay(it.openedAt)],
    it.addedAt && ['Eingetragen', new Date(it.addedAt).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })],
    it.price != null && ['Preis', eur(it.price) + (it.qty > 1 && it.unit === 'Stk' ? ' gesamt' : '')],
    ['Kategorie', it.category],
    minStockFor(it.name) && ['Mindestbestand', String(minStockFor(it.name))],
    it.nutrition && nutritionLine(it.nutrition) && ['Nährwerte', nutritionLine(it.nutrition)],
  ].filter(Boolean);
  const uses = isFoodCat(it.category) ? plannedUses(it.name) : [];
  const fz = !frozen && it.location !== 'Gefrierschrank' && !(left != null && left < 0);
  d.innerHTML = `<div class="iv-top"><button type="button" class="nav-back" data-iv-close>${'<svg viewBox="0 0 12 20" aria-hidden="true"><path d="M10 2L2 10l8 8" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'}<span>Vorrat</span></button></div>
    <div class="iv-head">
      <span class="iv-ico" aria-hidden="true">${iconFor(it.name, it.category)}</span>
      <h2 class="iv-title" tabindex="-1" autofocus>${esc(it.name)}</h2>
      ${expiryBadge(left, frozen)}
      ${used != null ? `<div class="iv-bar" role="img" aria-label="Haltbarkeit zu ${Math.round(used * 100)} Prozent verstrichen"><i style="width:${Math.round(used * 100)}%;background:${col}"></i></div>` : ''}
    </div>
    <div class="iv-acts">
      <button type="button" class="iv-act green" data-iv="eaten">${SW_ICON.check}<span>Aufgebraucht</span></button>
      <button type="button" class="iv-act blue" data-iv="shop">${SW_ICON.shop}<span>Einkaufsliste</span></button>
      <button type="button" class="iv-act orange" data-iv="edit">${SW_ICON.edit}<span>Bearbeiten</span></button>
    </div>
    <p class="sec-h">Details</p>
    <ul class="list kv">${rows.map(([k, v]) => `<li><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></li>`).join('')}</ul>
    <p class="sec-h">Weitere Aktionen</p>
    <ul class="list kv acts">
      <li><button type="button" class="row-btn" data-iv="more">Teilmenge verbrauchen${fz ? ', einfrieren' : frozen ? ', auftauen' : ''} …<span class="chev">›</span></button></li>
      <li><button type="button" class="row-btn danger" data-iv="wasted">Entsorgt (zählt als Verlust)</button></li>
    </ul>
    <p class="sec-h">Im Wochenplan</p>
    <p class="iv-uses">${uses.length ? uses.map(u => `${esc(u.day)}: ${esc(u.title)}`).join('<br>') : 'Noch in keinem Gericht geplant.'}</p>`;
  if (!d.open) d.showModal();
  d.scrollTop = 0;
}

$('#use-dialog').addEventListener('close', async () => {
  const v = $('#use-dialog').returnValue;
  if (!current) return;
  if (v === 'eaten' || v === 'wasted') {
    await store.consume(current.id, parseFloat($('#use-qty').value) || current.qty, v);
    renderPantry();
  } else if (v === 'parts') {
    const it = current; if (partsOf(it) || await configureParts(it)) await openEaten('manual', [it], `${it.name}: Teile entnehmen`);
    renderPantry();
  } else if (v === 'freeze') {
    await freezeItem(current, parseFloat($('#use-qty').value) || current.qty);
    renderPantry();
  } else if (v === 'thaw') {
    // Aufgetautes wie frische Ware behandeln und bald verarbeiten (LMTVet Bremen, Infoblatt 21).
    // Annahme: Fleisch & Fisch 1 Tag, alles andere 2 Tage im Kühlschrank.
    await store.upsertItem({ ...current, location: 'Kühlschrank', frozenAt: null, origExpiry: null, expiry: thawExpiry(current) });
    renderPantry();
  } else if (v === 'opened') {
    // Geöffnet: in den Kühlschrank, Richtwert OPENED_DAYS Tage (VZ: „wenige Tage gekühlt“), nie später als das MHD
    const t = new Date(); t.setDate(t.getDate() + OPENED_DAYS);
    const exp = current.expiry && current.expiry < isoLocal(t) ? current.expiry : isoLocal(t);
    await store.upsertItem({ ...current, location: 'Kühlschrank', openedAt: isoLocal(), expiry: exp });
    renderPantry();
  } else if (v === 'edit') openItem(current);
  if (v === 'eaten' && drinkLevel() >= 2) await logDrinkKcal(current, parseFloat($('#use-qty').value) || current.qty);
});

function thawExpiry(item) {
  const t = new Date(); t.setDate(t.getDate() + (item.category === 'Fleisch & Fisch' ? 1 : 2));
  return isoLocal(t);
}

// Frage mit Antwort-Knöpfen. options: [{ value, label, cls }]. Liefert den gewählten value.
function ask(title, text, options) {
  return new Promise(resolve => {
    const d = $('#ask-dialog');
    $('#ask-title').textContent = title;
    $('#ask-text').innerHTML = text;
    $('#ask-options').innerHTML = options.map(o => `<button value="${esc(o.value)}" class="${o.cls ?? ''}">${esc(o.label)}</button>`).join('');
    d.addEventListener('close', () => resolve(d.returnValue), { once: true });
    d.returnValue = '';
    d.showModal();
  });
}

// Eingabe im Frage-Dialog (Tastatur erst beim Antippen des Feldes)
async function askInput(title, label, value = '', type = 'text', extra = '') {
  const field = type === 'textarea' ? `<textarea id="ask-input" rows="8">${esc(value)}</textarea>`
    : `<input id="ask-input" type="${type === 'number' ? 'text' : type}" ${type === 'number' ? 'inputmode="decimal"' : ''} value="${esc(value)}">`;
  const v = await ask(title, `${extra}<label class="ask-field">${esc(label)}${field}</label>`,
    [{ value: 'ok', label: 'Übernehmen', cls: 'primary' }, { value: '', label: 'Abbrechen' }]);
  return v === 'ok' ? $('#ask-input').value.trim() : null;
}
const askNumber = async (title, label, value) => { const v = await askInput(title, label, value, 'number'); const n = parseFloat(String(v ?? '').replace(',', '.')); return n > 0 ? n : null; };

// Bei Fleisch und Fisch fragen, ob eingefroren wird
const askFreezeCats = ['Fleisch & Fisch'];
async function askFreeze(item) {
  if (!getSettings().askFreeze) return;
  if (!askFreezeCats.includes(item.category) || item.location === 'Gefrierschrank' || item.frozenAt) return;
  const fz = freezeExpiry(item);
  const countable = item.qty > 1 && ['Stk', 'Pck'].includes(item.unit);
  const v = await ask(`${item.name} einfrieren?`,
    `Eingefroren haltbar bis ca. <b>${fmtDate(fz.date)}</b> (${fz.months} Monate${fz.source ? ', laut ' + esc(fz.source) : ''}).` +
    (item.expiry ? ` Im Kühlschrank bis ${fmtDate(item.expiry)}.` : ''),
    [
      { value: 'all', label: countable ? `❄️ Ja, alle ${item.qty} einfrieren` : '❄️ Ja, einfrieren', cls: 'primary' },
      ...(countable ? [{ value: 'one', label: '❄️ Nur 1 einfrieren, Rest in den Kühlschrank' }] : []),
      { value: 'no', label: '🧊 Nein, kommt in den Kühlschrank' },
    ]);
  if (v === 'all') await freezeItem(item, item.qty);
  if (v === 'one') await freezeItem(item, 1);
}

// Ganz oder teilweise einfrieren. Bei Teilmengen wird der Artikel aufgeteilt (Preis anteilig).
async function freezeItem(it, qty) {
  const today = isoLocal();
  const frozen = { location: 'Gefrierschrank', frozenAt: today, origExpiry: it.expiry || null, expiry: freezeExpiry(it).date };
  if (qty >= it.qty) return store.upsertItem({ ...it, ...frozen });
  const share = qty / it.qty;
  const price = it.price ? +(it.price * share).toFixed(2) : null;
  await store.upsertItem({ ...it, qty: +(it.qty - qty).toFixed(3), price: it.price ? +(it.price - price).toFixed(2) : null });
  await store.upsertItem({ ...it, id: undefined, addedAt: undefined, qty, price, ...frozen, noLog: true });
}

// ---------- Artikel anlegen / bearbeiten ----------
const form = $('#item-form');
form.category.innerHTML = Object.keys(CATEGORIES).map(c => `<option>${c}</option>`).join('');
let editing = null;
function openItem(item) {
  editing = item ?? null;
  $('#item-title').textContent = item ? 'Bearbeiten' : 'Neuer Artikel';
  $('#item-delete').classList.toggle('hidden', !item);
  const v = item ?? { name: '', size: '', qty: 1, unit: 'Stk', category: 'Sonstiges', location: 'Vorratsschrank', expiry: '', price: '' };
  for (const k of ['name', 'size', 'qty', 'unit', 'category', 'location', 'expiry', 'price']) form[k].value = v[k] ?? '';
  formFreeze = { frozenAt: v.frozenAt ?? null, origExpiry: v.origExpiry ?? null };
  formExtra = { barcode: v.barcode ?? null, nutrition: v.nutrition ?? null, pack: v.pack ?? null, openedAt: v.openedAt ?? null };
  form.minStock.value = v.name ? String(minStockFor(v.name)?.min ?? '') : '';
  renderPack();
  $('#item-nutrition').textContent = nutritionLine(formExtra.nutrition);
  renderFreezeNote();
  $('#item-dialog').showModal();
}

// ---------- Barcode → Open Food Facts ----------
let formExtra = { barcode: null, nutrition: null, pack: null, openedAt: null };

// ---------- Getränke (Umfang per Einstellung: 0 aus, 1 A Vorrat+Bilanz, 2 B +kcal, 3 C +Trinkzähler) ----------
const DRINK_LEVELS = { off: 0, a: 1, b: 2, c: 3 };
const drinkLevel = () => DRINK_LEVELS[getSettings().drinks] ?? 1;
const drinksOn = () => drinkLevel() >= 1;
function renderPack() {
  const show = drinksOn() && form.category.value === 'Getränke';
  $('#pack-row').classList.toggle('hidden', !show);
  if (!show) return;
  // Knöpfe nur einmal bauen (sonst verschluckt ein Neuaufbau beim Verlassen des Namensfelds den Tipp)
  if (!$('#pack-pick').children.length) $('#pack-pick').innerHTML = Object.entries(PACKS).map(([k, p]) => `<button type="button" data-pack="${k}">${esc(p.label)}</button>`).join('');
  $('#pack-pick').querySelectorAll('[data-pack]').forEach(b => b.classList.toggle('active', b.dataset.pack === formExtra.pack));
  const p = PACKS[formExtra.pack];
  $('#pack-note').textContent = p ? `Ungeöffnet ${p.range} laut ${PACK_SOURCE}. Die App nimmt den unteren Wert. Das MHD auf der Packung geht vor.` : 'Antippen, dann wird die Haltbarkeit passend gesetzt.';
}
$('#pack-pick').addEventListener('click', e => {
  const b = e.target.closest('[data-pack]'); if (!b) return;
  formExtra.pack = b.dataset.pack;
  form.expiry.value = packExpiry(formExtra.pack);
  if (PACKS[formExtra.pack].location) form.location.value = PACKS[formExtra.pack].location;
  renderPack(); renderFreezeNote();
});
form.category.addEventListener('change', renderPack);

// Mindestbestand je Produkt (Haushalt, über shared.js): { productKey: { min, name } }
const MIN_KEY = 'speisekammer.minStock', MIN_PENDING = 'speisekammer.minPending';
const loadMin = () => { try { return JSON.parse(localStorage.getItem(MIN_KEY)) ?? {}; } catch { return {}; } };
const minStockFor = name => loadMin()[productKey(name)] ?? null;
function setMinStock(name, min) {
  const m = loadMin(), k = productKey(name); if (!k) return;
  if (min) m[k] = { min, name: pretty(k) }; else delete m[k];
  localStorage.setItem(MIN_KEY, JSON.stringify(m));
}
function checkMinStock(items) {
  const m = loadMin(); if (!Object.keys(m).length && !minNotice.length) return;
  let pending; try { pending = new Set(JSON.parse(localStorage.getItem(MIN_PENDING)) ?? []); } catch { pending = new Set(); }
  const added = [];
  for (const [k, { min, name }] of Object.entries(m)) {
    const have = items.filter(i => { const ik = productKey(i.name); return ik === k || ik.includes(k) || k.includes(ik); })
      .reduce((s, i) => s + (i.unit === 'Stk' || i.unit === 'Pck' ? (+i.qty || 0) : 1), 0);
    if (have >= min) { pending.delete(k); continue; }
    if (pending.has(k)) continue;
    const list = loadShop();
    if (!list.some(x => !x.done && productKey(x.name) === k)) { list.push({ id: shopId(), name, done: false, auto: 'min' }); saveShop(list); added.push(name); }
    pending.add(k);
  }
  localStorage.setItem(MIN_PENDING, JSON.stringify([...pending]));
  if (added.length) minNotice = [...new Set([...minNotice, ...added])];
  if (minNotice.length) $('#warn-box').insertAdjacentHTML('beforeend', `<div class="warn info" id="min-notice">🛒 Mindestbestand unterschritten, auf die Einkaufsliste gesetzt: ${minNotice.map(esc).join(', ')} <small>(antippen zum Ausblenden)</small></div>`);
}
let minNotice = [];
document.addEventListener('click', e => { if (e.target.closest('#min-notice')) { minNotice = []; e.target.closest('#min-notice').remove(); } });

// Stufe B: kcal beim Abhaken eines Getränks (aus Open-Food-Facts-Nährwerten je 100 ml/g)
async function logDrinkKcal(item, qty) {
  if (item.category !== 'Getränke' || item.nutrition?.kcal == null) return;
  const size = parseSize(item.size || item.name);
  const ml = size ? (size.unit === 'ml' || size.unit === 'g' ? size.amount : null) : null;
  if (!ml) return;
  const units = item.unit === 'Stk' || item.unit === 'Pck' ? qty : 1;
  const kcal = Math.round(item.nutrition.kcal * ml / 100 * units);
  await store.addLog({ type: 'drink', itemName: item.name, category: 'Getränke', qty: units, unit: item.unit, value: null, kcal });
}

// Stufe C: Trinkzähler (pro Gerät = pro Person), Glasgröße und Tagesziel einstellbar
const DRINK_KEY = 'speisekammer.drinkCount';
const drinkToday = () => { try { const d = JSON.parse(localStorage.getItem(DRINK_KEY)) ?? {}; return d[isoLocal()] ?? 0; } catch { return 0; } };
function addGlass(n) {
  let d; try { d = JSON.parse(localStorage.getItem(DRINK_KEY)) ?? {}; } catch { d = {}; }
  d[isoLocal()] = Math.max(0, (d[isoLocal()] ?? 0) + n);
  for (const k of Object.keys(d)) if (k < isoLocal(new Date(Date.now() - 60 * 86400000))) delete d[k]; // 60 Tage behalten
  localStorage.setItem(DRINK_KEY, JSON.stringify(d)); renderDrinkCounter();
}
async function renderDrinkCounter() {
  const el = $('#drink-counter'); if (!el) return;
  if (drinkLevel() < 3) { el.innerHTML = ''; return; }
  const s = getSettings(), n = drinkToday(), ml = n * s.glassMl, goal = s.drinkGoalMl;
  const pct = Math.min(100, Math.round(ml / goal * 100));
  el.innerHTML = `<div class="drink-card"><div class="drink-top"><b>💧 Heute getrunken: ${(ml / 1000).toLocaleString('de-DE')} l</b><span class="muted tiny">Ziel ${(goal / 1000).toLocaleString('de-DE')} l</span></div>
    <div class="drink-bar"><span style="width:${pct}%"></span></div>
    <div class="tip-alts"><button class="chip" data-glass="1">＋1 Glas (${s.glassMl} ml)</button>${n ? '<button class="chip" data-glass="-1">−1</button>' : ''}</div></div>`;
}
document.addEventListener('click', e => { const b = e.target.closest('[data-glass]'); if (b) addGlass(+b.dataset.glass); });
$('#btn-barcode').addEventListener('click', async () => {
  const code = await scanBarcode();
  if (!code) return;
  const msg = t => $('#item-nutrition').textContent = t;
  msg(`Barcode ${code} – suche Produkt …`);
  formExtra.barcode = code;
  try {
    const info = await lookupBarcode(code);
    if (!info) return msg(`Barcode ${code} ist bei Open Food Facts nicht bekannt. Bitte Namen eintragen.`);
    form.name.value = info.name || form.name.value;
    if (info.size) form.size.value = info.size;
    form.category.value = info.category;
    if (!editing) { form.location.value = CATEGORIES[info.category]?.location ?? form.location.value; if (!form.expiry.value) form.expiry.value = defaultExpiry(info.category); }
    formExtra.nutrition = info.nutrition;
    msg([nutritionLine(info.nutrition), `Quelle: ${info.source}`].filter(Boolean).join(' · '));
  } catch (e) { msg(`Barcode ${code}: ${e.message}. Bitte Namen eintragen.`); }
});

// Ort „Gefrierschrank“ im Formular = einfrieren: Haltbarkeit wird angepasst, das MHD bleibt sichtbar.
let formFreeze = { frozenAt: null, origExpiry: null };
function renderFreezeNote() {
  const frozen = !!formFreeze.frozenAt;
  $('#expiry-label').textContent = frozen ? '❄️ Tiefkühl bis' : 'Haltbar bis';
  const fz = frozen ? freezeExpiry({ name: form.name.value, category: form.category.value }) : null;
  $('#freeze-note').classList.toggle('hidden', !frozen);
  $('#freeze-note').innerHTML = frozen
    ? `MHD (Kühlschrank): <b>${formFreeze.origExpiry ? fmtDate(formFreeze.origExpiry) : 'unbekannt'}</b><br>` +
      `❄️ Tiefkühl bis: <b>${fmtDate(form.expiry.value)}</b> · eingefroren am ${fmtDate(formFreeze.frozenAt)}<br>` +
      `<small>Empfehlung: ${fz.months} Monate${fz.source ? ', laut ' + esc(fz.source) : ' (Annahme ohne Quelle)'}</small>`
    : '';
}
form.location.addEventListener('change', () => {
  const toFreezer = form.location.value === 'Gefrierschrank';
  if (toFreezer && !formFreeze.frozenAt && form.category.value !== 'Tiefkühl') {
    formFreeze = { frozenAt: isoLocal(), origExpiry: form.expiry.value || null };
    form.expiry.value = freezeExpiry({ name: form.name.value, category: form.category.value }).date;
  } else if (!toFreezer && formFreeze.frozenAt) {
    // Heute eingefroren → rückgängig (altes MHD). Länger eingefroren → wie Auftauen.
    form.expiry.value = formFreeze.frozenAt === isoLocal() ? (formFreeze.origExpiry ?? '') : thawExpiry({ category: form.category.value });
    formFreeze = { frozenAt: null, origExpiry: null };
  }
  renderFreezeNote();
});
form.expiry.addEventListener('change', renderFreezeNote);
// Kategorie beim Tippen raten (nur bei neuen Artikeln)
form.name.addEventListener('change', () => {
  if (editing) return;
  const c = guessCategory(form.name.value);
  form.category.value = c;
  form.location.value = CATEGORIES[c].location;
  if (!form.expiry.value) form.expiry.value = defaultExpiry(c);
  if (!form.size.value) form.size.value = parseSize(form.name.value)?.label ?? '';
  renderPack();
});
$('#fab').addEventListener('click', () => openItem(null));
$('#item-dialog').addEventListener('close', async () => {
  const v = $('#item-dialog').returnValue;
  if (v === 'delete' && editing) await store.deleteItem(editing.id);
  if (v === 'save') {
    const f = Object.fromEntries(new FormData(form));
    const minStock = f.minStock ? +f.minStock : null; delete f.minStock;
    setMinStock(f.name, minStock);
    const saved = await store.upsertItem({ ...(editing ?? {}), ...f, ...formFreeze, ...formExtra, qty: parseFloat(f.qty) || 0, price: f.price ? parseFloat(f.price) : null });
    if (!editing) { await renderPantry(); await askFreeze(saved); }
  }
  renderPantry();
});

// ---------- Bon-Scan ----------
let scanned = [];
function renderScan() {
  $('#scan-result').innerHTML = scanned.map((s, i) => `
    <li class="scan-row" data-i="${i}">
      <input type="checkbox" class="s-sel" ${s.selected ? 'checked' : ''} ${s.deposit ? 'disabled' : ''}>
      <input class="s-name" value="${esc(s.name)}">
      <span class="meta">${eur(s.price)}</span>
      ${s.deposit ? '<span class="meta">♻️ nur Bilanz</span>' : `<input class="s-size" placeholder="Größe" value="${esc(s.size)}">
      <input class="s-days" type="date" value="${esc(s.expiry)}">`}
    </li>`).join('');
  $('#scan-actions').classList.toggle('hidden', !scanned.length);
}
function handleText(text) {
  scanned = parseReceipt(text);
  $('#scan-status').textContent = scanned.length
    ? `${scanned.length} Positionen erkannt. Bitte kurz prüfen, Haltbarkeit ist geschätzt.`
    : 'Keine Positionen erkannt. Versuche ein schärferes, gerades Foto oder füge den Text ein.';
  renderScan();
}
$('#scan-file').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  $('#scan-status').textContent = 'Texterkennung läuft …';
  try {
    const text = await ocrImage(file, p => $('#scan-status').textContent = `Texterkennung läuft … ${p} %`);
    $('#scan-text').value = text;
    handleText(text);
  } catch (err) { $('#scan-status').textContent = 'Fehler: ' + shortErr(err.message); }
  e.target.value = '';
});
$('#scan-parse').addEventListener('click', () => handleText($('#scan-text').value));
$('#scan-result').addEventListener('input', e => {
  const li = e.target.closest('li'); const s = scanned[li.dataset.i];
  if (e.target.classList.contains('s-sel')) s.selected = e.target.checked;
  if (e.target.classList.contains('s-name')) s.name = e.target.value;
  if (e.target.classList.contains('s-days')) s.expiry = e.target.value;
  if (e.target.classList.contains('s-size')) s.size = e.target.value;
});
$('#scan-import').addEventListener('click', async () => {
  const sel = scanned.filter(s => s.selected);
  const added = [];
  for (const s of sel) {
    added.push(await store.upsertItem({ name: s.name, qty: s.qty, unit: s.unit, category: s.category,
      location: CATEGORIES[s.category].location, expiry: s.expiry, price: s.price, size: s.size }));
  }
  // Nicht übernommene Positionen (z. B. Haushalt) trotzdem als Ausgabe buchen
  for (const s of scanned.filter(s => !s.selected)) {
    await store.addLog({ type: 'bought', itemName: s.name, category: s.category, qty: s.qty, unit: s.unit, price: s.price, size: s.size });
  }
  $('#scan-status').textContent = `${sel.length} Artikel übernommen.`;
  scanned = []; renderScan(); renderPantry();
  for (const it of added) await askFreeze(it);
  renderPantry();
});

// ---------- Verlauf & Monatsbilanz ----------
const monthInput = $('#month-pick');
monthInput.value = ymOf(new Date());
monthInput.addEventListener('change', renderLog);
let lastBalance = null;

const drinkKcal = (log, ym) => log.filter(l => l.type === 'drink' && ymOf(l.at) === ym).reduce((s, l) => s + (l.kcal || 0), 0);
// Budget (Haushalt): Balken in der Bilanz, Warnung im Vorrat
function budgetState(spent, ym = ymOf(new Date())) {
  const s = getSettings(); if (!(s.budget > 0)) return null;
  const now = new Date(), cur = ym === ymOf(now);
  const days = new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0).getDate(), day = cur ? now.getDate() : days;
  const pct = spent / s.budget, forecast = cur && day >= 5 ? spent / day * days : null;
  return { budget: s.budget, spent, pct, rest: s.budget - spent, forecast, warn: pct * 100 >= s.budgetWarnPct, over: pct >= 1, cur };
}
const bathOf = bal => Math.round(bal.byCategory.filter(c => OTHER_CATS.includes(c.category)).reduce((s, c) => s + c.total, 0) * 100) / 100; // Badezimmer, Geschenke, Technik … zählen nicht zum Lebensmittel-Budget
function budgetBar(spent, ym) {
  const b = budgetState(spent, ym); if (!b) return '';
  return `<div class="budget ${b.over ? 'over' : b.warn ? 'warn' : ''}">
    <div class="budget-top"><span>💶 Budget</span><b>${eur(b.spent)} von ${eur(b.budget)}</b></div>
    <div class="budget-bar"><i style="width:${Math.min(100, Math.round(b.pct * 100))}%"></i></div>
    <div class="tiny">${b.over ? `⚠️ Budget um ${eur(-b.rest)} überschritten.` : `Noch ${eur(b.rest)} frei (${Math.round(b.pct * 100)} % verbraucht).`}
      ${b.forecast ? ` Bei diesem Tempo ca. ${eur(Math.round(b.forecast))} bis Monatsende${b.forecast > b.budget && !b.over ? ', also drüber' : ''}.` : ''}</div>
  </div>`;
}
async function budgetWarn() {
  const s = getSettings(); if (!(s.budget > 0)) return;
  const ym = ymOf(new Date()), bal = monthReport(await store.listLog(), ym, await store.getAliases());
  const b = budgetState(bal.spent - (bal.deposit?.net ?? 0) - bathOf(bal), ym); if (!b?.warn) return;
  const tag = `${ym}:${b.over ? 'over' : 'warn'}`;
  if (localStorage.getItem('budgetHidden') === tag) return;
  $('#warn-box').insertAdjacentHTML('beforeend', `<div class="warn ${b.over ? '' : 'info'}" id="budget-warn" data-tag="${tag}">💶 ${b.over ? `Monatsbudget überschritten: ${eur(b.spent)} von ${eur(b.budget)}.` : `${Math.round(b.pct * 100)} % vom Monatsbudget verbraucht, noch ${eur(b.rest)} frei.`} <small>(antippen zum Ausblenden)</small></div>`);
}
document.addEventListener('click', e => { const w = e.target.closest('#budget-warn'); if (w) { localStorage.setItem('budgetHidden', w.dataset.tag); w.remove(); } });

async function renderLog() {
  const [rawLog, aliases] = await Promise.all([store.listLog(), store.getAliases()]);
  const log = rawLog.slice().sort((a, b) => b.at.localeCompare(a.at));
  const ym = monthInput.value || ymOf(new Date());
  const bal = lastBalance = monthReport(log, ym, aliases);
  const pct = q => Math.round(q * 100) + ' %';
  const sh = getSettings();
  const arrow = d => !bal.hasPrev || !sh.showBalCompare ? '' : Math.abs(d) < 0.01 ? '<span class="diff">±0</span>'
    : `<span class="diff ${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲ +' : '▼ '}${eur(d)}</span>`;
  const hintText = h => h.kind === 'waste'
    ? `🗑️ <b>${esc(pretty(h.key))} ${esc(h.label)}</b>: ${pct(h.quota)} weggeworfen (${eur(h.wasted)}). Kleinere Packung oder seltener kaufen.`
    : `💡 <b>${esc(pretty(h.key))}</b>: Nur in ${esc(h.best)} gekauft (${eur(h.unitPrice.value)}/${h.unitPrice.per}) wären es ${eur(h.saving)} weniger gewesen.`;
  // v79 (Entwurf 16/17): Ring nach Kategorie und Balken nach Packungsgröße
  const [yy, mm] = ym.split('-').map(Number), mLong = new Date(yy, mm - 1, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  const closed = ym < ymOf(new Date()), lastDay = new Date(yy, mm, 0);
  setHead('log', { pre: closed ? `Abgeschlossen am ${lastDay.getDate()}. ${lastDay.toLocaleDateString('de-DE', { month: 'long' })}` : 'Laufender Monat', title: 'Monatsbilanz', sub: [mLong, hhName()].filter(Boolean).join(' · ') });
  const PAL = ['var(--blue)', 'var(--orange)', 'var(--green)', '#af52de', '#32ade6', 'var(--yellow)', '#ff2d55', 'var(--indigo)', 'var(--gray)'];
  const cats = bal.byCategory.filter(c => c.total > 0 && c.category !== 'Pfand'), catSum = cats.reduce((n, c) => n + c.total, 0) || 1;
  const top = cats.slice(0, 8), rest = cats.slice(8).reduce((n, c) => n + c.total, 0);
  const slices = [...top.map((c, k) => ({ label: c.category, total: c.total, col: PAL[k] })), ...(rest ? [{ label: 'Weitere', total: Math.round(rest * 100) / 100, col: PAL[8] }] : [])];
  const R = 70, C = 2 * Math.PI * R; let acc = 0;
  const donut = `<svg viewBox="0 0 180 180" class="donut" aria-hidden="true"><g transform="rotate(-90 90 90)">${slices.map(x => { const f = x.total / catSum, len = Math.max(0, f * C - 2.5), seg = `<circle cx="90" cy="90" r="${R}" fill="none" stroke="${x.col}" stroke-width="26" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-acc * C).toFixed(2)}"/>`; acc += f; return seg; }).join('')}</g></svg>`;
  const prodOf = cat => bal.byProduct.filter(p => p.category === cat).slice(0, 3).map(p => pretty(p.key)).join(', ');
  const pctS = n => (n * 100).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' %';
  // Packungsgröße aus Bon-Größe oder Name (g/ml); Stückware ohne Gewicht extra
  const SZ = [['Klein', 'bis 250 g', 0, 250], ['Mittel', '250 bis 500 g', 250, 500], ['Groß', '500 g bis 1 kg', 500, 1000], ['Vorteilspack', 'über 1 kg', 1000, Infinity]];
  const bySz = SZ.map(([label, sub]) => ({ label, sub, total: 0 })), noSize = { label: 'Ohne Größe', sub: 'Stückware, lose oder unbekannt', total: 0 };
  for (const l of log) {
    if (l.type !== 'bought' || ymOf(l.at) !== ym || l.category === 'Pfand' || !(l.price > 0)) continue;
    const z = parseSize(l.size) ?? parseSize(l.itemName);
    const k = z && (z.unit === 'g' || z.unit === 'ml') ? SZ.findIndex(([, , a, b]) => z.amount > a && z.amount <= b) : -1;
    (k >= 0 ? bySz[k] : noSize).total += l.price;
  }
  const szAll = [...bySz, ...(noSize.total ? [noSize] : [])].map(x => ({ ...x, total: Math.round(x.total * 100) / 100 }));
  const szSum = szAll.reduce((n, x) => n + x.total, 0) || 1, szMax = Math.max(...szAll.map(x => x.total), 0.01);
  const balView = localStorage.getItem('balView') || 'cat';
  const segB = (v, t) => `<button type="button" data-view="${v}" class="${balView === v ? 'active' : ''}">${t}</button>`;
  const dotRow = (col, name, sub, total, share) => `<li><span class="dot" style="background:${col}"></span><div class="main"><div class="name">${esc(name)}</div>${sub ? `<div class="meta">${esc(sub)}</div>` : ''}</div>
    <div class="amt"><b>${eur(total)}</b><small>${pctS(share)}</small></div></li>`;
  $('#month-stats').innerHTML = `<div class="seg bal-seg">${segB('cat', 'Kategorie')}${segB('size', 'Packungsgröße')}${segB('product', 'Lebensmittel')}</div>
    <div id="bal-catv" class="${balView === 'cat' ? '' : 'hidden'}">
      <div class="card donut-card">${cats.length ? `<div class="donut-w">${donut}<div class="donut-c"><b>${eur(bal.spent)}</b><span>ausgegeben</span></div></div>` : '<p class="muted">Keine Einkäufe in diesem Monat.</p>'}</div>
      ${cats.length ? `<p class="sec-h">Nach Kategorie</p><ul class="list bal-list">${slices.map(x => dotRow(x.col, x.label, x.label === 'Weitere' ? '' : prodOf(x.label), x.total, x.total / catSum)).join('')}</ul>` : ''}
    </div>
    <div id="bal-sizev" class="${balView === 'size' ? '' : 'hidden'}">
      <div class="card sz-card">${szAll.map((x, k) => `<div class="sz-row"><div class="sz-top"><span><b>${esc(x.label)}</b> ${esc(x.sub)}</span><span class="muted">${eur(x.total)}</span></div>
        <div class="sz-bar"><i style="width:${Math.round(x.total / szMax * 100)}%;background:${PAL[k]}"></i></div></div>`).join('')}</div>
      <p class="sec-h">Nach Packungsgröße</p><ul class="list bal-list">${szAll.map((x, k) => dotRow(PAL[k], x.label, x.sub, x.total, x.total / szSum)).join('')}</ul>
      <p class="tiny muted">Grundlage: Packungsgröße vom Kassenbon oder aus dem Namen. Pfand zählt nicht mit.</p>
    </div>
    ${budgetBar(bal.spent - (bal.deposit?.net ?? 0) - bathOf(bal), ym)}
    <div class="stats">
      <div class="stat"><span class="muted">Ausgegeben</span><b>${eur(bal.spent)}</b>${arrow(bal.spentDiff)}</div>
      <div class="stat"><span class="muted">Weggeworfen</span><b>${eur(bal.wasted)}</b>${bal.hasPrev ? arrow(Math.round((bal.wasted - bal.prevWasted) * 100) / 100) : ''}</div>
    </div>
    ${drinksOn() ? (d => d ? `<p class="muted">🥤 Getränke: <b>${eur(d.total)}</b> (ohne Pfand)${drinkLevel() >= 2 && drinkKcal(rawLog, ym) ? ` · ca. ${drinkKcal(rawLog, ym)} kcal aus abgehakten Getränken` : ''}</p>` : '')(bal.byCategory.find(c => c.category === 'Getränke')) : ''}
    ${bathOf(bal) ? `<p class="muted">🧴 Kein Essen: <b>${eur(bathOf(bal))}</b> (${bal.byCategory.filter(c => OTHER_CATS.includes(c.category)).map(c => `${esc(c.category)} ${eur(c.total)}`).join(', ')}). Ist in „Ausgegeben“ enthalten, zählt aber nicht zum Lebensmittel-Budget.</p>` : ''}
    ${bal.deposit.paid || bal.deposit.back ? `<p class="muted">♻️ Pfand: ${eur(bal.deposit.paid)} bezahlt, ${eur(bal.deposit.back)} zurück (netto ${eur(bal.deposit.net)}). Ist in „Ausgegeben“ enthalten, nicht bei den Lebensmitteln.</p>` : ''}
    ${bal.hasPrev || !sh.showBalCompare ? '' : '<p class="muted">Vergleich mit dem Vormonat erscheint, sobald es Daten aus dem Vormonat gibt.</p>'}
    ${bal.hints.length && sh.showBalHints ? `<h2>Spartipps</h2><ul class="list small hints">${bal.hints.slice(0, 6).map(h => `<li><div class="main">${hintText(h)}</div></li>`).join('')}</ul>` : ''}
    <ul id="bal-product" class="list small ${balView === 'product' ? '' : 'hidden'}">${bal.byProduct.map(p => `
      <li data-key="${esc(p.key)}"><div class="main">${esc(pretty(p.key))}
        <div class="meta">${p.count}× gekauft ${arrow(p.diff)}</div>
        <table class="sizes">${p.sizes.map(v => `<tr><td>${esc(v.label)}</td><td>${v.count}×</td><td>${eur(v.total)}</td>
          <td class="muted">${v.unitPrice && sh.showUnitPrice ? eur(v.unitPrice.value) + '/' + v.unitPrice.per : ''}</td>
          <td>${v.waste?.wasted && sh.showWaste ? `<span class="waste ${v.waste.quota >= 0.25 ? 'bad' : ''}">🗑️ ${pct(v.waste.quota)}</span>` : ''}</td></tr>`).join('')}</table>
        </div><b>${eur(p.total)}</b></li>`).join('')
      || '<li class="muted">Keine Einkäufe in diesem Monat.</li>'}</ul>
    <p class="muted ${balView === 'product' ? '' : 'hidden'}" id="bal-alias-note">Tippe auf ein Lebensmittel, um es mit einem anderen zusammenzufassen (z. B. „Rinderhackfleisch“ → „Rinderhack“).</p>
    <button id="btn-csv">Als Tabelle (CSV) exportieren</button>`;
  const label = { bought: '🛒', eaten: '✅', wasted: '🗑️', drink: '🥤' };
  $('#log-list').innerHTML = log.filter(l => ymOf(l.at) === ym && (l.type !== 'drink' || drinkLevel() >= 2)).slice(0, 200).map(l => `
    <li><span>${label[l.type]}</span><div class="main">${esc(l.itemName)} <span class="meta">${esc(l.qty)} ${esc(l.unit)}${l.size ? ' à ' + esc(l.size) : ''}</span></div>
    <span class="meta">${l.kcal ? l.kcal + ' kcal · ' : ''}${l.price ? eur(l.price) + ' · ' : ''}${new Date(l.at).toLocaleDateString('de-DE')}</span></li>`).join('');
}
$('#weight-box').addEventListener('click', async e => {
  if (e.target.id !== 'weight-add') return;
  const cur = JSON.parse(localStorage.getItem('speisekammer.weight') ?? '{}')[weekStart()];
  const n = await askNumber('Gewicht diese Woche', 'kg, z. B. 78,4', cur ?? ''); if (!n) return;
  setWeight(n); renderWeight($('#weight-box'), true);
});
$('#month-stats').addEventListener('click', async e => {
  const seg = e.target.closest('.seg button');
  if (seg) {
    localStorage.setItem('balView', seg.dataset.view);
    return renderLog();
  }
  if (e.target.id === 'btn-csv' && lastBalance) {
    const blob = new Blob(['﻿' + toCSV(lastBalance, monthInput.value)], { type: 'text/csv' });
    Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `bilanz-${monthInput.value}.csv` }).click();
    return;
  }
  const li = e.target.closest('#bal-product li[data-key]');
  if (li) {
    const target = prompt(`„${pretty(li.dataset.key)}“ zusammenfassen als:`, pretty(li.dataset.key));
    if (target != null && target.trim()) {
      await store.setAlias(li.dataset.key, productKey(target));
      renderLog();
    }
  }
});

$('#btn-export').addEventListener('click', async () => {
  const blob = new Blob([JSON.stringify(await store.exportAll(), null, 2)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `speisekammer-${isoLocal()}.json` });
  a.click();
});
$('#import-file').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  await store.importAll(JSON.parse(await f.text()));
  renderPantry(); renderLog();
});

// ---------- Erinnerungen (Ablauf + Abendessen) ----------
// iOS erlaubt Benachrichtigungen nur für die Web-App auf dem Home-Bildschirm (ab iOS 16.4).
// Ohne Server: Erinnerung, sobald die App nach der eingestellten Uhrzeit offen ist.
// Mit Supabase + VAPID-Schlüssel: echte Push-Nachricht zur Uhrzeit (Edge Function „reminders“).
const canNotify = () => 'Notification' in window && Notification.permission === 'granted';
const nowHM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
async function showNote(title, body, tag) {
  const reg = await navigator.serviceWorker?.getRegistration();
  reg ? reg.showNotification(title, { body, icon: 'icon.svg', tag }) : new Notification(title, { body, tag });
}
function soonText(soon) {
  return soon.slice(0, 5).map(i => { const d = daysLeft(i.expiry); return `${i.name} (${d < 0 ? 'abgelaufen' : d === 0 ? 'heute' : d === 1 ? 'morgen' : 'in ' + d + ' T'})`; }).join(', ');
}
async function soonItems() {
  return (await store.listItems()).filter(i => isFoodCat(i.category) && (d => d != null && d <= WARN_DAYS)(daysLeft(i.expiry)))
    .sort((a, b) => daysLeft(a.expiry) - daysLeft(b.expiry));
}
// Geplantes Abendessen (plan.js kommt mit dem Essensplan; bis dahin null)
let planMod;
async function plannedDinner(date) {
  if (planMod === undefined) planMod = await import('./plan.js').catch(() => null);
  try { return planMod?.getPlannedMeal ? await planMod.getPlannedMeal(date, 'dinner') : null; } catch { return null; }
}
const hmToMin = hm => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const minToHM = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const fmtDur = m => m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ' ' + (m % 60) + ' min' : ''}` : `${m} min`;
// Wann soll heute ans Abendessen erinnert werden? { time, meal } oder null (übersprungen)
export async function dinnerReminder(date = isoLocal(), s = getSettings()) {
  // Eigener Dienstplan: Spätschicht = warm vor Dienstbeginn (Annahme 12 Uhr), sonst normal
  const sd = s.shiftsOn && s.myName ? shiftDay(s.myName, date) : null, shift = sd?.code ?? '';
  // Spätschicht mit eigener Mahlzeit vor Dienstbeginn: 30 min vorher erinnern
  if (shift === 'S' && sd.main && sd.main < sd.from) return { time: minToHM(Math.max(0, hmToMin(sd.main) - 30)), meal: null, shift, sd };
  if (sd?.main) s = { ...s, dinnerAt: sd.main }; // eigene Essenszeit an diesem Tag
  const meal = await plannedDinner(date);
  if (meal?.status === 'uebersprungen') return null;
  if (s.dinnerAuto && meal?.totalMinutes > 0) return { time: minToHM(Math.max(0, hmToMin(s.dinnerAt) - meal.totalMinutes)), meal };
  return { time: s.dinnerTime, meal };
}

async function checkReminders(force = false) {
  if (!canNotify()) return;
  const s = getSettings(), today = isoLocal(), now = nowHM();
  const soon = await soonItems();
  if (s.remindExpiry && soon.length && (force || (now >= s.expiryTime && localStorage.getItem('lastNotify') !== today))) {
    localStorage.setItem('lastNotify', today);
    await showNote(`${soon.length} Artikel bald ablaufend`, soonText(soon), 'ablauf');
  }
  const dr = s.remindDinner && !force ? await dinnerReminder(today, s) : null;
  if (dr && now >= dr.time && localStorage.getItem('lastDinnerNotify') !== today) {
    localStorage.setItem('lastDinnerNotify', today);
    const m = dr.meal;
    if (dr.shift === 'S') await showNote('Vor der Spätschicht', `Um ${dr.sd.main} warm essen (z. B. die Portion von gestern)${dr.sd.snack ? ' und eine Dose für die Pause einpacken' : ''}.`, 'abendessen');
    else if (s.shiftsOn && s.myName && shiftOf(s.myName, today) === 'N' && m?.title) await showNote(`Vor der Nachtschicht: ${m.title}`, `Leicht essen und eine kleine Dose für die Nacht vorbereiten. Dauert ${fmtDur(m.totalMinutes)}.`, 'abendessen');
    else if (m?.title && m.totalMinutes) await showNote(`Jetzt anfangen: ${m.title}`, `Dauert ${fmtDur(m.totalMinutes)}, dann ist es um ${s.dinnerAt} Uhr fertig.`, 'abendessen');
    else if (leftovers(await store.listItems()).length) await showNote(`${mainMeal(s).name}: Zeit zum Kochen`, `Reste im Kühlschrank: ${leftovers(await store.listItems()).map(i => i.name.replace(/^Rest: /, '')).join(', ')}. Gut durcherhitzen.`, 'abendessen');
    else await showNote(`${mainMeal(s).name}: Zeit zum Kochen`, soon.length ? `Zuerst verbrauchen: ${soonText(soon.slice(0, 3))}` : 'Schau in den Vorrat, was heute weg muss.', 'abendessen');
  }
}
setInterval(checkReminders, 60000);

// ---------- Reste vom Abendessen ----------
// Nach dem Kochen (Plan: „Gekocht“) bzw. abends ab Essenszeit + 90 min einmal am Tag fragen.
// Kühlschrank: höchstens 2 Tage (Verbraucherzentrale, „Speisereste“, Stand 02.12.2025), schnell abgedeckt kühlen, gut durcherhitzen.
async function askLeftover(title = 'Abendessen', date = isoLocal(), fromPlan = false) {
  localStorage.setItem('leftoverAsked', date);
  const first = await ask('Alles aufgegessen?', `🍽️ ${esc(title)}`, [
    { value: 'all', label: '✅ Ja, alles aufgegessen', cls: 'primary' },
    { value: 'rest', label: '🍲 Nein, es ist etwas übrig' },
    ...(fromPlan ? [] : [{ value: 'none', label: 'Heute nicht gekocht' }]),
  ]);
  if (first !== 'rest') return;
  const n = await ask('Wie viel ist übrig?', esc(title), [
    { value: '1', label: '1 Portion' }, { value: '2', label: '2 Portionen' }, { value: '3', label: '3 oder mehr' }]);
  if (!n) return;
  const what = await ask('Was passiert mit dem Rest?', `${esc(title)} · ${n === '3' ? '3+' : n} ${n === '1' ? 'Portion' : 'Portionen'}`, [
    { value: 'tomorrow', label: '🥡 Morgen essen (Kühlschrank)', cls: 'primary' },
    { value: 'freeze', label: '❄️ Einfrieren' },
    { value: 'waste', label: '🗑️ Wegwerfen', cls: 'danger' }]);
  // Ohne Essensplan ist das Gericht unbekannt: Datum als Name (antippen im Vorrat zum Umbenennen)
  const name = title === 'Abendessen' ? `Rest vom ${['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][new Date(date + 'T12:00').getDay()]}. ${fmtDate(date)}` : `Rest: ${title}`, qty = +n;
  if (what === 'tomorrow' || what === 'freeze') {
    const item = { name, category: 'Reste', location: 'Kühlschrank', qty, unit: 'Portion', size: '', price: null,
      expiry: defaultExpiry('Reste', new Date(date + 'T12:00')), cookedAt: date, noLog: true };
    const saved = await store.upsertItem(item);
    if (what === 'freeze') await freezeItem(saved, qty);
    await renderPantry(); document.dispatchEvent(new Event('pantry:changed'));
    await ask(what === 'freeze' ? 'Rest eingefroren' : 'Rest steht morgen bereit',
      what === 'freeze' ? `${esc(name)} liegt im Gefrierschrank, empfohlen bis ${fmtDate(freezeExpiry({ name, category: 'Reste' }).date)} (Annahme ohne Quelle).`
        : `${esc(name)} liegt im Kühlschrank. Innerhalb von 2 Tagen essen, vorher gut durcherhitzen. Schnell und abgedeckt in den Kühlschrank stellen.<br><small class="muted">Quelle: Verbraucherzentrale (Speisereste, Stand 02.12.2025)</small>`,
      [{ value: 'ok', label: 'OK', cls: 'primary' }]);
  } else if (what === 'waste') {
    await store.addLog({ type: 'wasted', itemName: name, category: 'Reste', qty, unit: 'Portion', value: null });
  }
}
// Reste im Kühlschrank: oben im Vorrat als Vorschlag fürs nächste Abendessen
const leftovers = items => items.filter(i => i.category === 'Reste' && !i.frozenAt && i.qty > 0);
function renderLeftovers(items) {
  const rs = leftovers(items); if (!rs.length) return;
  $('#warn-box').insertAdjacentHTML('afterbegin', rs.map(i => {
    const d = daysLeft(i.expiry), when = d == null ? '' : d < 0 ? 'abgelaufen' : d === 0 ? 'heute essen' : d === 1 ? 'bis morgen' : `noch ${d} Tage`;
    return `<div class="warn info leftover" data-left="${i.id}">🍲 <b>${esc(i.name)}</b> · ${esc(i.qty)} ${i.qty === 1 ? 'Portion' : 'Portionen'}${when ? ' · ' + when : ''}
      <div class="tip-alts"><button class="chip" data-left-act="eat">🍽️ Gegessen</button><button class="chip" data-left-act="freeze">❄️ Einfrieren</button><button class="chip" data-left-act="waste">🗑️ Weggeworfen</button></div></div>`;
  }).join(''));
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-left-act]'); if (!b) return;
  const id = b.closest('[data-left]').dataset.left;
  const it = (await store.listItems()).find(x => x.id === id); if (!it) return;
  if (b.dataset.leftAct === 'freeze') await freezeItem(it, it.qty);
  else await store.consume(id, it.qty, b.dataset.leftAct === 'eat' ? 'eaten' : 'wasted');
  await renderPantry(); document.dispatchEvent(new Event('pantry:changed'));
});
// Aus dem (Demo-)Essensplan: „Gekocht“ getippt
document.addEventListener('plan:cooked', e => { if (getSettings().askLeftovers) askLeftover(e.detail.title, e.detail.date, true); });
document.addEventListener('plan:leftoverEaten', async e => {
  const it = (await store.listItems()).find(x => x.id === e.detail.id);
  if (it) { await store.consume(it.id, it.qty, 'eaten'); await renderPantry(); document.dispatchEvent(new Event('pantry:changed')); }
});
// Abends einmal fragen, falls nicht schon über den Plan geschehen
async function checkLeftoverPrompt() {
  const s = getSettings(), today = isoLocal();
  if (!s.askLeftovers || localStorage.getItem('leftoverAsked') === today || $('dialog[open]') || eatenPending()) return;
  if (nowHM() < minToHM(hmToMin(s.dinnerAt) + 90)) return;
  let meal = null;
  try { const m = await import('./plan.js'); meal = await m.getPlannedMeal?.(today, 'dinner'); } catch {}
  if (meal?.status === 'uebersprungen' || meal?.status === 'gekocht') return;
  askLeftover(meal?.title ?? 'Abendessen', today);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkLeftoverPrompt(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkReminders(); });

async function enableNotifications() {
  if (!('Notification' in window)) return pushStatus();
  const p = await Notification.requestPermission();
  if (p === 'granted') { await syncPush(); checkReminders(true); }
  pushStatus();
}
$('#btn-notify').addEventListener('click', enableNotifications);
$('#btn-push').addEventListener('click', enableNotifications);

// Push-Abo bei Supabase speichern (nur wenn eingerichtet). Uhrzeiten wandern mit.
const b64ToBytes = b => { const p = '='.repeat((4 - b.length % 4) % 4); const r = atob((b + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, c => c.charCodeAt(0)); };
let pushTimer;
async function syncPush() {
  if (store.mode !== 'supabase' || !VAPID_PUBLIC_KEY || !canNotify() || !('PushManager' in window)) return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription()
      ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC_KEY) });
    const s = getSettings();
    await store.savePush(sub.toJSON(), { remindExpiry: s.remindExpiry, expiryTime: s.expiryTime, remindDinner: s.remindDinner,
      dinnerTime: s.dinnerTime, dinnerAuto: s.dinnerAuto, dinnerAt: s.dinnerAt, warnDays: WARN_DAYS,
      askEatenBf: s.askEatenBf, eatenBfTime: eatenTime(s, 'bf'), askEatenDin: s.askEatenDin, eatenDinTime: eatenTime(s, 'din'), tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
    return true;
  } catch (e) { console.warn('Push-Abo fehlgeschlagen', e); return false; }
}
function pushStatus() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const has = 'Notification' in window;
  const granted = has && Notification.permission === 'granted';
  const realPush = store.mode === 'supabase' && VAPID_PUBLIC_KEY;
  $('#btn-push').classList.toggle('hidden', !has || granted || Notification.permission === 'denied');
  $('#push-status').textContent =
    !has ? (standalone ? 'Dieses Gerät unterstützt keine Benachrichtigungen.' : 'Auf dem iPhone gehen Benachrichtigungen nur, wenn die App über „Teilen → Zum Home-Bildschirm“ installiert ist (ab iOS 16.4).')
    : Notification.permission === 'denied' ? 'Benachrichtigungen sind blockiert. Freigeben unter iPhone-Einstellungen → Mitteilungen → Speisekammer.'
    : !granted ? 'Einmal erlauben, dann erinnert die App zu den Uhrzeiten unten.'
    : realPush ? '✓ Erinnerungen kommen als Push-Nachricht, auch wenn die App geschlossen ist.'
    : '✓ Erlaubt. Noch ohne Server: Die Erinnerung kommt, sobald die App nach der Uhrzeit offen ist. Mit Supabase kommt sie pünktlich als Push.';
}

// ---------- Anmeldung & Haushalt (nur mit Supabase) ----------
function showGate(step) {
  $('#gate').classList.remove('hidden');
  document.querySelectorAll('#gate .step').forEach(el => el.classList.toggle('hidden', el.dataset.step !== step));
}
const gateMsg = t => $('#gate-msg').textContent = t;
async function guard(fn) { try { gateMsg(''); await fn(); } catch (e) { gateMsg(e.message); } }
const gateCreds = () => [$('#gate-email').value.trim(), $('#gate-pass').value];
$('#gate-login').addEventListener('click', () => guard(async () => { await store.signIn(...gateCreds()); await start(); }));
$('#gate-signup').addEventListener('click', () => guard(async () => {
  const [e, p] = gateCreds(); if (p.length < 6) throw new Error('Passwort bitte mit mindestens 6 Zeichen.');
  await store.signUp(e, p); await start();
}));
$('#gate-send').addEventListener('click', () => guard(async () => {
  await store.sendCode($('#gate-email').value.trim()); showGate('code'); gateMsg('Code wurde per E-Mail geschickt.');
}));
$('#gate-verify').addEventListener('click', () => guard(async () => {
  await store.verifyCode($('#gate-email').value.trim(), $('#gate-code').value.trim()); await start();
}));
$('#gate-create').addEventListener('click', () => guard(async () => { await store.createHousehold($('#gate-hh-name').value); await start(); }));
// Fehler beim Start (z. B. Haushalt nicht lesbar) sichtbar machen statt wieder nach dem Haushalt zu fragen
$('#gate-join').addEventListener('click', () => guard(async () => { await store.joinHousehold($('#gate-join-code').value); await start(); }));
$('#btn-logout')?.addEventListener('click', async () => { await store.signOut(); location.reload(); });

let planStarted = false;
async function start() {
  const st = await store.init();
  if (st.needsLogin) return showGate('email');
  if (st.needsHousehold) return showGate('household');
  $('#gate').classList.add('hidden');
  if (store.mode === 'supabase') {
    const hh = store.household();
    $('#hh-info').innerHTML = `Haushalt <b>${esc(hh.name)}</b> · Einladungscode <b>${esc(hh.join_code)}</b>`;
    $('#account').classList.remove('hidden');
    store.onChange(() => { renderPantry(); if ($('#tab-log').classList.contains('active')) renderLog(); });
    // Mindestbestand, Einstellungen, Einkaufsliste usw. für den ganzen Haushalt
    await initShared(store, key => {
      if (key === 'warnDays') { WARN_DAYS = +(localStorage.getItem('warnDays') ?? 3); $('#warn-days').value = String(WARN_DAYS); }
      renderSettings(); renderPantry(); renderUtensils();
      if ($('#tab-shop').classList.contains('active')) renderShop();
      document.dispatchEvent(new CustomEvent('shared:changed', { detail: { key } }));
    }).catch(e => console.warn('Gemeinsame Daten', e));
    WARN_DAYS = +(localStorage.getItem('warnDays') ?? 3); $('#warn-days').value = String(WARN_DAYS); renderSettings(); renderUtensils();
  }
  await renderPantry();
  updateBadge();
  if (!planStarted) {
    initOnboarding({ store, getSettings, setSetting, ut: { load: loadUt, save: saveUt }, scanBarcode, lookupBarcode, askInput, openItem: () => openItem(null),
      applyExcludes: (want, known) => {
        const label = w => known.find(k => k[0] === w)?.[1] ?? w;
        for (const w of want) if (!isExcluded(w)) toggleExclude(w, label(w), 'Einrichtung');
        for (const e of [...excludes()]) if (!want.has(e.w) && (e.from === 'Einrichtung' || known.some(k => k[0] === e.w))) toggleExclude(e.w, e.label, e.from);
      },
      refresh: () => { renderPantry(); renderSettings(); renderUtensils(); document.dispatchEvent(new CustomEvent('pantry:changed')); } });
  }
  initEaten({ store, ask, askInput, renderPantry, getSettings, nowHM, canNotify, showNote, afterDinnerAsk: () => checkLeftoverPrompt() });
  if (!planStarted) { planStarted = true; initPlan({ setHead, makeSwipe, swIcon: SW_ICON, utensils, showTab, store, ask, askInput, partsOf, partsLeft, openEaten, configureParts, aiRecipePhoto, aiAdapt: adaptRecipe, allOffers: () => allOffers(store), addShop, renderPantry, setSetting }); }
  initHealth(store, $);
  checkReminders();
  pushStatus();
  monthStartHint();
  setTimeout(checkLeftoverPrompt, 1500);
}

// In den ersten 3 Tagen eines Monats auf die Bilanz des Vormonats hinweisen
function monthStartHint() {
  const now = new Date();
  if (now.getDate() > 3) return;
  const prev = ymOf(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  if (localStorage.getItem('bilanzSeen') === prev) return;
  const name = new Date(now.getFullYear(), now.getMonth() - 1, 1).toLocaleDateString('de-DE', { month: 'long' });
  $('#warn-box').insertAdjacentHTML('afterbegin', `<div class="warn info" id="bilanz-hint">📊 Die Bilanz für ${name} ist fertig. Antippen zum Ansehen.</div>`);
  $('#bilanz-hint').addEventListener('click', () => {
    localStorage.setItem('bilanzSeen', prev);
    monthInput.value = prev;
    showTab('log');
  });
}

// ---------- Küche: Utensilien & Einstellungen ----------
// Mit Supabase für den ganzen Haushalt geteilt (shared.js).
const UT_KEY = 'speisekammer.utensils';
const UT_DEFAULT = [
  { name: 'Pfannen', has: true },
  { name: 'Backofen', has: true },
  { name: 'Ninja Foodi MAX (Heißluft, Druckgaren, Dampf)', has: true },
  { name: 'Herd mit Töpfen', has: true },
  { name: 'Mikrowelle', has: false },
  { name: 'Mixer / Pürierstab', has: false },
];
const loadUt = () => { try { return JSON.parse(localStorage.getItem(UT_KEY)) ?? UT_DEFAULT; } catch { return UT_DEFAULT; } };
const saveUt = u => localStorage.setItem(UT_KEY, JSON.stringify(u));
export const utensils = () => loadUt().filter(u => u.has).map(u => u.name);

function renderUtensils() {
  setTimeout(() => renderSummaries(getSettings()), 0);
  $('#utensil-list').innerHTML = loadUt().map((u, i) => `
    <li data-i="${i}" class="ut-row">
      <label class="main"><input type="checkbox" class="ut-has" ${u.has ? 'checked' : ''}>
        <span><span class="name">${esc(u.name)}</span>${u.note ? `<br><small class="muted">${esc(u.note)}</small>` : ''}</span></label>
      <button class="ghost ut-del" aria-label="Entfernen">✕</button>
    </li>`).join('');
}
$('#utensil-list').addEventListener('click', e => {
  const li = e.target.closest('li'); if (!li) return;
  const u = loadUt(), i = +li.dataset.i;
  if (e.target.classList.contains('ut-has')) { u[i].has = e.target.checked; delete u[i].note; }
  else if (e.target.classList.contains('ut-del')) u.splice(i, 1);
  else return;
  saveUt(u); renderUtensils();
});
$('#utensil-add').addEventListener('click', () => {
  const n = $('#utensil-new').value.trim(); if (!n) return;
  saveUt([...loadUt(), { name: n, has: true }]); $('#utensil-new').value = ''; renderUtensils();
});
$('#warn-days').value = String(WARN_DAYS);
$('#warn-days').addEventListener('change', e => { WARN_DAYS = +e.target.value; localStorage.setItem('warnDays', WARN_DAYS); renderPantry(); renderSummaries(getSettings()); });
renderUtensils();

// ---------- Einkaufsliste ----------
// Mit Supabase für den ganzen Haushalt geteilt und live abgeglichen (shared.js, eintragsweise zusammengeführt).
const SHOP_KEY = 'speisekammer.shopping';
const loadShop = () => { try { return JSON.parse(localStorage.getItem(SHOP_KEY)) ?? []; } catch { return []; } };
const saveShop = l => { localStorage.setItem(SHOP_KEY, JSON.stringify(l)); updateBadge(); };
// Zahl offener Einträge am Tab „Einkauf“ (v79)
function updateBadge() {
  const n = loadShop().filter(i => !i.done).length, b = $('#shop-badge'); if (!b) return;
  b.textContent = n > 99 ? '99+' : String(n); b.classList.toggle('hidden', !n);
  b.closest('button')?.setAttribute('aria-label', n ? `Einkauf, ${n} offen` : 'Einkauf');
}
const shopId = () => crypto.randomUUID?.() ?? String(Date.now() + Math.random());
function addShop(name) {
  name = name.trim(); if (!name) return false;
  const l = loadShop();
  if (l.some(x => !x.done && x.name.toLowerCase() === name.toLowerCase())) return false;
  l.push({ id: shopId(), name, done: false });
  saveShop(l); renderShop(); return true;
}
// Listen-Hinweise lassen sich für die laufende Woche ausblenden
const weekKey = () => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return isoLocal(d); };
const hiddenHints = () => { try { const h = JSON.parse(localStorage.getItem('speisekammer.hintsHidden')); return h?.week === weekKey() ? h.keys : []; } catch { return []; } };
function hideHint(k) { localStorage.setItem('speisekammer.hintsHidden', JSON.stringify({ week: weekKey(), keys: [...hiddenHints(), k] })); }
const altButtons = (alts, attr) => alts?.length ? `<div class="tip-alts">${alts.map(a => `<button class="chip" ${attr}="${esc(a)}">${esc(a)}</button>`).join('')}</div>` : '';

// Angenommene Angebote (IDs), für den Haushalt (shared.js)
const ACC_KEY = 'speisekammer.acceptedOffers';
const loadAccepted = () => { try { return new Set(JSON.parse(localStorage.getItem(ACC_KEY)) ?? []); } catch { return new Set(); } };
const saveAccepted = set => localStorage.setItem(ACC_KEY, JSON.stringify([...set]));
let curOffers = [];
const offerTag = (o, acc) => `<div class="offer-tag">🏷️ ${esc(chainName(o.chain))}: <b>${eur(o.price)}</b>${o.regular ? ` statt ${eur(o.regular)}` : ''}${o.unitPrice ? ` <span class="muted">(${eur(o.unitPrice.value)}/${esc(o.unitPrice.per)})</span>` : ''}${o.until ? ` · bis ${fmtDate(o.until)}` : ''}${o.loyalty ? ' · mit App' : ''} <span class="muted">(${esc(o.name)})</span>
  ${acc.has(o.id) ? `<button class="chip accepted" data-accept="${o.id}">✓ angenommen</button>` : `<button class="chip" data-accept="${o.id}">Annehmen</button>`}</div>`;

// Automatische Angebote einmal am Tag holen (nur mit Supabase)
let refreshing = false, offerErr = '', offerInfo = '';
async function refreshOffers(force = false) {
  // Gedrosselt (24.11., Marktguru-AGB): kein automatischer Abruf aus der App. Automatisch läuft nur der Server freitags 14 Uhr.
  // Von Hand höchstens einmal pro Tag.
  if (store.mode !== 'supabase' || refreshing || !force) return;
  const today = isoLocal(new Date());
  if (localStorage.getItem('lastOfferManual') === today) { offerInfo = 'Heute schon gesucht. Von Hand geht es einmal pro Tag, automatisch läuft es freitags um 14 Uhr.'; renderOfferAuto(); return; }
  refreshing = true; offerErr = ''; renderOfferAuto('Angebote werden gesucht …');
  try {
    const res = await store.refreshOffers(loadShop().filter(i => !i.done).map(i => i.name));
    localStorage.setItem('lastOfferManual', today); localStorage.setItem('lastOfferRefresh', today);
    offerInfo = res?.cached ? `Heute schon gesucht: ${res.found} Angebote vorhanden. Von Hand geht es einmal pro Tag.` : `Letzte Suche: ${res?.found ?? 0} Angebote gefunden${res?.errors ? `, ${res.errors} Abfragen fehlgeschlagen` : ''}.`;
    renderOfferAuto();
  } catch (err) { offerErr = `Suche fehlgeschlagen: ${err.message}`; renderOfferAuto(); }
  finally { refreshing = false; renderShop(); }
}
function renderOfferAuto(msg) {
  const st = getSettings(), last = localStorage.getItem('lastOfferRefresh');
  $('#offer-auto').innerHTML = store.mode === 'supabase'
    ? `<p class="muted tiny">${offerErr ? `<b class="offer-err">${esc(offerErr)}</b>` : offerInfo ? `<b>${esc(offerInfo)}</b>` : ''} ${msg ? esc(msg) : st.autoOffers ? `Automatisch über Marktguru (inoffiziell), einmal pro Woche: freitags um 14 Uhr. Von Hand einmal pro Tag.${last ? ` Zuletzt von Hand: ${fmtDate(last)}.` : ''}` : 'Automatische Suche ist in den Einstellungen aus.'}</p>
       <button id="offer-refresh" ${refreshing ? 'disabled' : ''}>🔄 Angebote suchen (1× pro Tag)</button>`
    : '<p class="muted tiny">Automatische Angebote (Marktguru) laufen erst, wenn Supabase eingerichtet ist. Bis dahin: Angebote selbst eintragen.</p>';
}

// Einkaufs-Check: Stammladen allein oder mit zweitem Laden?
function renderCheck(open, offers, log, st, acc) {
  const el = $('#shop-check');
  if (!open.length || !offers.length) { el.innerHTML = ''; return; }
  const r = shoppingCheck(open, offers, log, st, acc);
  const home = chainName(r.home), sec = r.second && r.second.moved.length ? r.second : null;
  if (!sec && !r.homeSavings && !r.unknown.length) { el.innerHTML = ''; return; }
  const other = sec ? chainName(sec.chain) : '';
  let verdict;
  if (st.maxStores < 2) verdict = `Alles bei ${home} (Einstellung: nur ein Laden).`;
  else if (!sec) verdict = `Kein anderer Laden ist für eure Liste günstiger. Alles bei ${home}.`;
  else if (r.worth) verdict = `<b>Lohnt sich:</b> ${other} zusätzlich spart unterm Strich <b>${eur(sec.saving)}</b>.`;
  else verdict = `<b>Lohnt sich nicht:</b> ${other} spart nur ${eur(Math.max(0, sec.saving))} (eure Grenze: ${eur(st.minSaving)}). Empfehlung: alles bei ${home}.`;
  const line = m => `<li>${esc(m.name)}: <b>${eur(m.pick.cost)}</b>${m.homePrice != null ? ` statt ${eur(m.homePrice)}` : ''}${m.worse ? ` <span class="warn-text">(${eur(m.worse)} teurer)</span>` : ''}</li>`;
  const homeNames = r.homeItems.map(i => i.name);
  el.innerHTML = `<div class="check-card ${sec && r.worth ? 'worth' : ''}">
    <b>💶 Einkaufs-Check</b>
    <p>${verdict}</p>
    ${sec && (r.worth || sec.moved.some(m => acc.has(m.pick.o.id))) ? `<p class="tiny"><b>Bei ${esc(other)}:</b></p><ul class="tiny">${sec.moved.map(line).join('')}</ul>
      <p class="tiny"><b>Bei ${esc(home)}:</b> ${homeNames.length ? homeNames.map(esc).join(', ') : 'nichts'}</p>` : ''}
    ${r.homeSavings ? `<p class="tiny">Angebote bei ${esc(home)} sparen zusätzlich ${eur(r.homeSavings)}.</p>` : ''}
    ${r.unknown.length ? `<p class="tiny muted">Ohne Vergleichspreis (noch nicht per Bon gekauft): ${r.unknown.map(esc).join(', ')}</p>` : ''}
    <p class="tiny muted">Schätzung: verglichen mit euren letzten Kassenbon-Preisen, Eigenmarken${st.ownBrandOk ? '' : ' nicht'} als gleichwertig gezählt, ohne Fahrtkosten.</p>
  </div>`;
}

// Ladenweg: Reihenfolge der Abteilungen je Laden (Haushalt, über shared.js). Standard = typischer Discounter-Weg (Annahme).
const LAYOUT_KEY = 'speisekammer.layout';
const AISLES = ['Obst', 'Gemüse', 'Brot & Backwaren', 'Milchprodukte', 'Eier', 'Fleisch & Fisch', 'Trockenware', 'Konserven',
  'Gewürze & Öle', 'Süßes & Snacks', 'Getränke', 'Tiefkühl', 'Badezimmer', 'Geschenke & Deko', 'Elektro & Technik', 'Tierbedarf', 'Büro & Schule', 'Haushalt', 'Sonstiges'];
const loadLayouts = () => { try { return JSON.parse(localStorage.getItem(LAYOUT_KEY)) ?? {}; } catch { return {}; } };
const layoutStore = () => getSettings().shopLayoutStore || getSettings().homeStore;
function layoutFor(storeId = layoutStore()) {
  const own = loadLayouts()[storeId] ?? [];
  return [...own.filter(a => AISLES.includes(a)), ...AISLES.filter(a => !own.includes(a))];
}
const aisleOf = i => i.aisle || (c => AISLES.includes(c) ? c : 'Sonstiges')(guessCategory(i.name));
let layoutEdit = false;
// v79 (Entwurf 10/12): „Liste“ = nach Abteilung gruppiert, „Ladenlayout“ = nummerierte Abteilungen in der Reihenfolge des Ladens
function renderShopSort(list) {
  const st = getSettings(), order = layoutFor(), lay = st.shopSort === 'aisle';
  $('#shop-sort').innerHTML = !list.length ? '' : `<div class="seg shop-sort-seg">
      <button type="button" data-shopsort="added" class="${!lay ? 'active' : ''}">Liste</button>
      <button type="button" data-shopsort="aisle" class="${lay ? 'active' : ''}">Ladenlayout</button></div>
    ${layoutEdit ? `<ol class="list small layout-edit">${order.map((a, i) => `<li><span class="main">${i + 1}. ${esc(a)}</span>
      <button type="button" class="ghost" data-aisle-move="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Nach oben">↑</button>
      <button type="button" class="ghost" data-aisle-move="${i}" data-dir="1" ${i === order.length - 1 ? 'disabled' : ''} aria-label="Nach unten">↓</button></li>`).join('')}</ol>
      <p class="tiny muted">So, wie ihr durch den Laden geht. Gilt für den ganzen Haushalt.</p><button type="button" class="chip" data-layout-edit>Fertig</button>` : ''}`;
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-shopsort],[data-layout-edit],[data-layout-store],[data-aisle-move],[data-set-aisle]'); if (!b) return;
  if (b.dataset.shopsort) { setSetting('shopSort', b.dataset.shopsort); layoutEdit = false; }
  else if ('layoutEdit' in b.dataset) layoutEdit = !layoutEdit;
  else if ('layoutStore' in b.dataset) {
    const v = await ask('Ladenweg für welchen Laden?', 'Jeder Laden hat seine eigene Reihenfolge.', CHAINS.map(c => ({ value: c.id, label: c.name, cls: c.id === layoutStore() ? 'primary' : '' })));
    if (v) setSetting('shopLayoutStore', v);
  } else if (b.dataset.aisleMove) {
    const order = layoutFor(), i = +b.dataset.aisleMove, j = i + +b.dataset.dir;
    [order[i], order[j]] = [order[j], order[i]];
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ ...loadLayouts(), [layoutStore()]: order }));
  } else if (b.dataset.setAisle) {
    const l = loadShop(), it = l.find(x => x.id === b.dataset.setAisle); if (!it) return;
    const v = await ask(`${it.name}: welche Abteilung?`, 'Die App merkt sich das für diesen Eintrag.', layoutFor().map(a => ({ value: a, label: a, cls: a === aisleOf(it) ? 'primary' : '' })));
    if (!v) return; it.aisle = v; saveShop(l);
  }
  renderShop();
});

async function renderShop() {
  const list = loadShop();
  const offers = curOffers = await allOffers(store);
  const acc = loadAccepted();
  const valid = new Set(offers.map(o => o.id));
  if ([...acc].some(id => !valid.has(id))) { for (const id of [...acc]) if (!valid.has(id)) acc.delete(id); saveAccepted(acc); }
  renderOffers(offers, list);
  renderOfferAuto();
  const st = getSettings();
  renderShopSort(list);
  setHead('shop', { pre: `${list.filter(i => !i.done).length} offen` });
  const lay = st.shopSort === 'aisle';
  const order = lay ? layoutFor() : AISLES, rank = i => order.indexOf(aisleOf(i));
  const openL = list.filter(i => !i.done).sort((a, b) => rank(a) - rank(b)), doneL = list.filter(i => i.done);
  // Angebots-Banner (Entwurf 10): passende Angebote für die offene Liste und grob gesparter Betrag
  const hits = openL.map(i => ({ i, o: offersFor(i.name, offers)[0] })).filter(x => x.o);
  const save = hits.reduce((n, x) => n + (x.o.regular ? Math.max(0, x.o.regular - x.o.price) : 0), 0);
  $('#shop-banner').innerHTML = hits.length && st.showOfferTags ? `<div class="offer-banner"><span class="ob-ico" aria-hidden="true">🏷️</span><div><b>${hits.length} ${hits.length === 1 ? 'Angebot' : 'Angebote'} auf deiner Liste</b>
    <p>${hits.slice(0, 4).map(x => esc(x.i.name)).join(', ')}${hits.length > 4 ? ' …' : ''}.${save >= 0.01 ? ` Du sparst etwa ${eur(save)}.` : ''}</p></div></div>` : '';
  const wk = iso => iso ? ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][new Date(iso + 'T12:00').getDay()] : '';
  const offerLine = o => `<div class="offer-line">Angebot: ${eur(o.price)}${o.regular ? ` statt ${eur(o.regular)}` : ''} bei ${esc(chainName(o.chain))}${o.until ? `, bis ${wk(o.until)}` : ''}${o.loyalty ? ' (mit App)' : ''}</div>`;
  const offerChip = (o, acc) => `<button type="button" class="offer-chip${acc.has(o.id) ? ' on' : ''}" data-accept="${o.id}" aria-label="${acc.has(o.id) ? 'Angebot angenommen, antippen zum Zurücknehmen' : 'Angebot annehmen'}">${o.regular ? `−${Math.round((1 - o.price / o.regular) * 100)} %` : eur(o.price)}</button>`;
  const row = i => {
    const t = !i.done && !i.tipDismissed ? tipFor(i.name, tipsOn) : null;
    const os = !i.done && st.showOfferTags ? offersFor(i.name, offers).slice(0, 2) : [];
    return `<li data-id="${i.id}" class="shop-item swipe ${i.done ? 'done' : ''}">
      <div class="sw-actions sw-start">${!i.done ? `<button type="button" class="sw-act sw-shop" data-sw="offer">${SW_ICON.tag}<span>Angebot</span></button><button type="button" class="sw-act sw-edit" data-set-aisle="${i.id}">${SW_ICON.aisle}<span>Abteilung</span></button>` : ''}</div>
      <div class="sw-actions sw-end"><button type="button" class="sw-act sw-wasted" data-sw="del">${SW_ICON.trash}<span>Löschen</span></button></div>
      <div class="sw-body shop-body"><div class="shop-row">
        <button type="button" class="shop-check" role="checkbox" aria-checked="${i.done}" aria-label="${esc(i.name)} abhaken"><i></i></button>
        <div class="main"><div class="name">${esc(i.name)}${t?.good && st.showGoodNote ? ' <span class="good-tag">✓ gute Wahl</span>' : ''}</div>
          ${t?.good && t.text && st.showGoodNote ? `<div class="good-note">${esc(t.text)}${moreHtml(t)}</div>` : ''}
          ${os.map(offerLine).join('')}</div>
        ${os[0] ? offerChip(os[0], acc) : ''}
      </div>
      ${t && !t.good ? `<div class="tip">
        <b>💡 ${esc(t.title)}</b><p>${esc(t.text)}</p>
        ${t.alts ? `<p class="tiny muted">${t.add ? 'Dazu auf die Liste:' : 'Stattdessen:'}</p>${altButtons(t.alts, t.add ? 'data-add' : 'data-alt')}` : ''}
        ${t.details ? `<details><summary>Worauf beim Brot achten</summary><ul>${t.details.map(d => `<li>${esc(d)}</li>`).join('')}</ul></details>` : ''}
        ${t.excl ? `<p class="tiny muted">${esc(EXCLUDE_NOTE)}</p><div class="tip-alts">${t.excl.map(([w, l]) => exclBtn(w, l, 'Tipp')).join('')}</div>` : ''}
        ${moreHtml(t)}
        <button class="tip-keep">Behalten, Tipp ausblenden</button>
      </div>` : ''}</div>
    </li>`;
  };
  const groups = []; for (const i of openL) { const a = aisleOf(i); (groups.at(-1)?.a === a ? groups.at(-1).l : (groups.push({ a, l: [] }), groups.at(-1).l)).push(i); }
  $('#shop-list').classList.toggle('lay', lay);
  $('#shop-list').innerHTML = (lay && openL.length ? `<li class="lay-store"><span aria-hidden="true">🚪</span><span>Weg für <b>${esc(chainName(layoutStore()))}</b>. Reihenfolge nach Abteilungen.</span>
      <span class="lay-btns"><button type="button" class="head-link" data-layout-store>Laden</button><button type="button" class="head-link" data-layout-edit>${layoutEdit ? 'Fertig' : 'Reihenfolge'}</button></span></li>` : '')
    + groups.map((g, k) => (lay ? `<li class="lay-step"><span class="lay-n">${k + 1}</span><span class="lay-t"><b>${esc(g.a)}</b><small>Abteilung ${order.indexOf(g.a) + 1} von ${order.length}</small></span></li>`
      : `<li class="aisle-head">${esc(g.a)}</li>`) + g.l.map(row).join('')).join('')
    + (doneL.length ? `<li class="aisle-head">Erledigt</li>${doneL.map(row).join('')}` : '');
  shopSw.close();
  $('#shop-empty').classList.toggle('hidden', list.length > 0);
  $('#shop-clear').classList.toggle('hidden', !list.some(i => i.done));

  const open = list.filter(i => !i.done).map(i => i.name);
  const hidden = hiddenHints();
  const hints = listHints(open, tipsOn).filter(h => !hidden.includes(h.key));
  $('#shop-hints').innerHTML = hints.map(h => `<div class="tip hint"><b>💡 ${esc(h.title)}</b><p>${esc(h.text)}</p>${altButtons(h.alts, 'data-add')}${moreHtml(h)}
    <button class="tip-keep" data-hide-hint="${esc(h.key)}">Diese Woche ausblenden</button></div>`).join('');
  $('#shop-source').textContent = st.tips && (open.some(n => tipFor(n, tipsOn)) || hints.length) ? 'Tipps: ' + SOURCE : '';

  // „Wieder kaufen?“: mind. 2× in 90 Tagen gekauft, nicht im Vorrat, nicht auf der Liste
  const since = Date.now() - 90 * 86400000;
  const [log, items] = await Promise.all([store.listLog(), store.listItems()]);
  const count = {};
  for (const e of log) if (e.type === 'bought' && new Date(e.at) >= since) count[e.itemName] = (count[e.itemName] ?? 0) + 1;
  const frequent = Object.entries(count).filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).map(([n]) => n);
  const onList = n => open.some(o => o.toLowerCase() === n.toLowerCase() || offersFor(o, [{ name: n, price: 0 }]).length);
  let sugg = [];
  if (st.shopSuggestions) {
    const have = new Set([...items.map(i => i.name.toLowerCase()), ...open.map(n => n.toLowerCase())]);
    sugg = frequent.filter(n => !have.has(n.toLowerCase()) && !onList(n) && !offersFor(n, offers).length).slice(0, 8);
  }
  $('#shop-suggest').innerHTML = sugg.length ? `<p class="tiny muted">Wieder kaufen? Antippen zum Hinzufügen</p>${altButtons(sugg, 'data-add')}` : '';

  // Angebots-Hinweise: oft gekaufte Produkte, die gerade im Angebot sind und nicht auf der Liste stehen
  const deals = [];
  for (const n of frequent) {
    if (onList(n)) continue;
    const o = offersFor(n, offers)[0];
    if (o && !deals.some(d => d.o.id === o.id)) deals.push({ n, o });
    if (deals.length >= 4) break;
  }
  if (!st.showDeals) deals.length = 0;
  $('#shop-deals').innerHTML = deals.map(({ n, o }) => `<div class="tip hint deal"><b>🏷️ ${esc(n)} bei ${esc(chainName(o.chain))} im Angebot</b>
    <p>${esc(o.name)}: <b>${eur(o.price)}</b>${o.regular ? ` statt ${eur(o.regular)}` : ''}${o.until ? ` · bis ${fmtDate(o.until)}` : ''}</p>
    <div class="tip-alts"><button class="chip" data-add="${esc(n)}" data-accept-add="${o.id}">＋ Liste und annehmen</button></div></div>`).join('');

  if (st.showCheck) renderCheck(open, offers, log, st, acc); else $('#shop-check').innerHTML = '';
}
$('#shop-add').addEventListener('click', () => { addShop($('#shop-new').value); $('#shop-new').value = ''; });
$('#shop-new').addEventListener('keydown', e => { if (e.key === 'Enter') $('#shop-add').click(); });
$('#shop-clear').addEventListener('click', () => { saveShop(loadShop().filter(i => !i.done)); renderShop(); });
const shopSw = makeSwipe($('#shop-list'));
const shopSwClose = () => shopSw.close();
$('#tab-shop').addEventListener('click', e => {
  if (e.target.closest('.shop-body') && !e.target.closest('button, a, summary') && shopSw.eat()) return;
  const b = e.target.closest('button'); if (!b) return;
  if (b.closest('.sw-act')) shopSw.close();
  if (b.id === 'offer-refresh') return refreshOffers(true);
  if (b.dataset.accept) { const a = loadAccepted(); a.has(b.dataset.accept) ? a.delete(b.dataset.accept) : a.add(b.dataset.accept); saveAccepted(a); return renderShop(); }
  if (b.dataset.acceptAdd) { const a = loadAccepted(); a.add(b.dataset.acceptAdd); saveAccepted(a); }
  if (b.dataset.add) return addShop(b.dataset.add);
  if (b.dataset.hideHint) { hideHint(b.dataset.hideHint); return renderShop(); }
  const li = b.closest('li[data-id]'); if (!li) return;
  const l = loadShop(), it = l.find(x => x.id === li.dataset.id);
  if (b.dataset.sw === 'offer') return openOffer(it.name);
  if (b.classList.contains('shop-check')) it.done = !it.done;
  else if (b.dataset.sw === 'del') { const k = l.indexOf(it); l.splice(k, 1); saveShop(l); renderShop();
    undoToast(`${it.name} gelöscht`, async () => { const m = loadShop(); m.splice(Math.min(k, m.length), 0, it); saveShop(m); renderShop(); }); return; }
  else if (b.dataset.alt) { it.name = b.dataset.alt; }
  else if (b.classList.contains('tip-keep')) it.tipDismissed = true;
  else return;
  saveShop(l); renderShop();
});

// ---------- Angebote ----------
$('#offer-chains').innerHTML = CHAINS.map(c => `<a class="chip" href="${c.url}" target="_blank" rel="noopener">${esc(c.name)} ↗</a>`).join('');
let offerChain = localStorage.getItem('lastOfferChain') || 'lidl';
function renderOffers(offers, list) {
  $('#offer-list').innerHTML = offers.length ? offers.map(o => `<li data-offer="${o.id}">
      <div class="main"><b>${esc(o.name)}</b> · ${esc(chainName(o.chain))}<br><span class="muted">${eur(o.price)}${o.regular ? ` statt ${eur(o.regular)} (−${Math.round((1 - o.price / o.regular) * 100)} %)` : ''}${o.until ? ` · bis ${fmtDate(o.until)}` : ''}</span></div>
      ${list.some(i => !i.done && offersFor(i.name, [o]).length) ? '<span class="good-tag">auf der Liste</span>' : `<button class="chip offer-add">＋ Liste</button>`}
      ${o.source === 'manual' ? '<button class="ghost offer-del" aria-label="Löschen">✕</button>' : ''}</li>`).join('')
    : '<li class="muted">Noch keine Angebote.</li>';
}
function openOffer(name = '') {
  const f = $('#offer-form');
  f.reset(); f.name.value = name; f.until.value = defaultUntil(offerChain);
  const pick = () => $('#offer-chain-pick').innerHTML = CHAINS.map(c => `<button type="button" data-chain="${c.id}" class="${c.id === offerChain ? 'active' : ''}">${esc(c.name)}</button>`).join('');
  pick();
  $('#offer-chain-pick').onclick = e => { const b = e.target.closest('[data-chain]'); if (!b) return; const auto = f.until.value === defaultUntil(offerChain); offerChain = b.dataset.chain; if (auto) f.until.value = defaultUntil(offerChain); pick(); };
  const open = loadShop().filter(i => !i.done).map(i => i.name);
  $('#offer-name-sugg').innerHTML = !name && open.length ? open.slice(0, 8).map(n => `<button type="button" class="chip" data-n="${esc(n)}">${esc(n)}</button>`).join('') : '';
  $('#offer-name-sugg').onclick = e => { const b = e.target.closest('[data-n]'); if (b) f.name.value = b.dataset.n; };
  $('#offer-dialog').showModal();
}
$('#offer-new').addEventListener('click', () => openOffer());
$('#offer-dialog').addEventListener('close', () => {
  if ($('#offer-dialog').returnValue !== 'save') return;
  const f = Object.fromEntries(new FormData($('#offer-form')));
  if (!f.name.trim() || !f.price) return;
  localStorage.setItem('lastOfferChain', offerChain);
  addOffer({ chain: offerChain, name: f.name.trim(), price: +f.price, regular: f.regular ? +f.regular : null, until: f.until || null });
  renderShop();
});
$('#offer-list').addEventListener('click', e => {
  const li = e.target.closest('li[data-offer]'); if (!li) return;
  const o = curOffers.find(x => x.id === li.dataset.offer); if (!o) return;
  if (e.target.closest('.offer-del')) { deleteOffer(o.id); renderShop(); }
  else if (e.target.closest('.offer-add')) addShop(o.name);
});

// ---------- Einstellungen (Schalter) ----------
const SWITCHES = {
  '#settings-remind': [
    ['remindExpiry', 'Ablaufwarnung als Nachricht', null, null, 'expiryTime'],
    ['remindDinner', 'Erinnerung ans Abendessen', null, null, 'dinner'],
  ],
  '#settings-tips': [
    ['tips', 'Tipps und Hinweise anzeigen', 'Hauptschalter für alle Empfehlungen'],
    ['tipsBread', 'Brot, Mehl und Frühstück', null, 'tips'],
    ['tipsProduce', 'Obst und Gemüse', null, 'tips'],
    ['tipsProcessed', 'Fertigprodukte und Wurst', null, 'tips'],
    ['tipsMeat', 'Fleisch und Fisch', null, 'tips'],
  ],
  '#settings-offers': [
    ['autoOffers', 'Angebote automatisch suchen', 'Über Marktguru (inoffiziell), einmal pro Woche freitags 14 Uhr, braucht Supabase'],
    ['ownBrandOk', 'Eigenmarke zählt als gleich', 'Bei gleicher Menge, z. B. Rewe-Hack statt Lidl-Hack'],
  ],
  '#settings-show': [
    ['_h', 'Vorrat'],
    ['showQty', 'Menge und Packungsgröße'], ['showCategory', 'Kategorie'], ['showLocation', 'Lagerort'],
    ['showExpiryBadge', 'Restlaufzeit („noch 3 T“)'], ['showExpiryDate', 'Ablaufdatum als Datum'], ['showPrice', 'Preis'],
    ['showFrozenDetail', 'Einfrier-Details (altes MHD, Datum)'], ['showPack', 'Verpackung bei Getränken'], ['showOpened', '„Geöffnet am …“ bei Getränken'],
    ['showWarnBox', 'Hinweis oben: läuft bald ab'],
    ['_h', 'Einkaufsliste'],
    ['tips', 'Tipps zu Lebensmitteln'], ['showGoodNote', '„Gute Wahl“-Bestätigung'], ['shopSuggestions', '„Wieder kaufen?“-Vorschläge'],
    ['showOfferTags', 'Angebote am Artikel'], ['showDeals', 'Angebots-Hinweise für oft Gekauftes'], ['showCheck', 'Einkaufs-Check (lohnt ein zweiter Laden?)'],
    ['_h', 'Verlauf & Bilanz'],
    ['showBalCompare', 'Vergleich mit dem Vormonat'], ['showBalHints', 'Spartipps'], ['showUnitPrice', 'Grundpreis (€/kg, €/l)'], ['showWaste', 'Wegwerf-Quote'],
  ],
  '#settings-me': [
    ['weightOn', 'Gewicht eintragen (einmal pro Woche)', 'Kurve unter Mehr → Monatsbilanz, ohne Bewertung. Nur für dich sichtbar.'],
    ['shiftsOn', 'Dienstplan nutzen', 'Früh, Spät, Nacht, Frei: Essenszeiten und Erinnerungen passen sich an'],
    ['shiftTips', 'Tipps zur Schicht anzeigen', 'Kurze Hinweise passend zu Schicht und euren Zeiten', 'shiftsOn'],
    ['workNoFridge', 'Kein Kühlschrank auf der Arbeit', 'Mitnehm-Essen, das ungekühlt hält', 'shiftsOn'],
    ['workNoMicrowave', 'Keine Mikrowelle auf der Arbeit', 'Mitnehm-Essen, das kalt schmeckt', 'shiftsOn'],
  ],
  '#settings-plan': [
    ['planHealthRules', 'Wochenregeln im Plan', 'Die Zahlen stellst du im Wochenplan unter „Wochenziele“ ein (Standard: 2× Fisch, höchstens 1× Rind)'],
  ],
  '#settings-alexa': [
    ['alexaOn', 'Alexa nutzen', 'Hauptschalter. Echo-Geräte, Skill „Meine Speisekammer“ (Anleitung: anleitung/alexa-einrichten.md). Braucht Konto und Internet.'],
    ['_h', 'Welche Funktionen sollen mit Alexa gehen?'],
    ['alexaToday', 'Heute-Frage', '„Was gibt es heute zu essen?“ (auch morgen)', 'alexaOn'],
    ['alexaPlanSet', 'Gericht setzen und tauschen', '„Heute gibt es Spaghetti“, „Tausche das Abendessen“: ändert den Plan in der App', 'alexaOn'],
    ['alexaSteps', 'Rezept vorlesen', 'Schritt für Schritt: weiter, zurück, wiederholen; Zutaten vorlesen', 'alexaOn'],
    ['alexaPantryAsk', 'Vorrat abfragen', '„Haben wir Milch?“', 'alexaOn'],
    ['alexaPantryChange', 'Vorrat ändern', 'Hinzufügen (auch mit Menge), entfernen, aufgebraucht, weggeworfen', 'alexaOn'],
    ['alexaExpiry', 'Ablauf-Ansage', '„Was läuft bald ab?“ (auf Zuruf, nicht von allein)', 'alexaOn'],
    ['alexaShopping', 'Einkaufsliste per Sprache', 'Hinzufügen, streichen, vorlesen; fehlende Zutaten für heute übernehmen', 'alexaOn'],
    ['alexaCooked', 'Mahlzeit melden', '„Fertig gekocht“, „Wir haben Pizza gegessen“, „Heute wird nicht gekocht“; die App fragt beim nächsten Öffnen nach dem Abbuchen', 'alexaOn'],
    ['alexaTimer', 'Timer', 'Auch aus dem Rezept („Soll ich einen Timer stellen?“). Braucht Timer-Berechtigung.', 'alexaOn'],
    ['alexaReminder', 'Abendessen-Erinnerung per Alexa', 'Auf Zuruf: „Erinnere mich ans Abendessen“. Braucht Erinnerungs-Berechtigung.', 'alexaOn'],
  ],
  '#settings-ai': [
    ['aiOn', 'KI-Assistent nutzen', 'Chat (🤖 oben), Gericht anpassen, Fotos einlesen. Braucht Konto und Internet.'],
  ],
  '#settings-pantry': [
    ['swipePantry', 'Vorrat per Wischen bearbeiten', 'Nach links: Aufgebraucht / Entsorgt, nach rechts: Einkaufsliste / Bearbeiten. Mit „Rückgängig“.'],
    ['askFreeze', 'Bei Fleisch und Fisch fragen, ob eingefroren wird'],
    ['askLeftovers', 'Nach dem Abendessen nach Resten fragen'],
    ['askEatenBf', 'Nachfragen: Was hast du gefrühstückt?', null, null, 'eatenBfTime'],
    ['askEatenDin', 'Nachfragen: Was wurde zum Abendessen gegessen?', null, null, 'eatenDinTime'],
  ],
};
// Gesundheit (nur auf diesem Gerät) & Vorlieben (Haushalt). Erkrankungen über ein Suchfeld mit Vorschlägen,
// Vorlieben als Knöpfe. Steuert Zusatzhinweise in den Tipps (tips.js extra) und später den Essensplan.
const PREFS = [['wenigWeizen', 'Wenig Weizen'], ['keinSchwein', 'Kein Schweinefleisch'], ['wenigFleisch', 'Wenig Fleisch'], ['vegetarisch', 'Vegetarisch']];
// ---------- Ausschlüsse im Essensplan (nur per eigenem Tipp) ----------
// Grundregel (Luca 23.11.): Erkrankungen und Medikamente ändern den Plan nie automatisch. Die App zeigt Infos und Vorschläge,
// die Person schließt Lebensmittel selbst per Knopf aus.
const excludes = () => getSettings().planExclude ?? [];
const isExcluded = w => excludes().some(e => e.w === w);
function toggleExclude(w, label, from) {
  setSetting('planExclude', isExcluded(w) ? excludes().filter(e => e.w !== w) : [...excludes(), { w, label, from }]);
  document.dispatchEvent(new CustomEvent('shared:changed', { detail: { key: 'speisekammer.plan' } }));
}
const exclBtn = (w, label, from) => `<button type="button" class="chip ${isExcluded(w) ? 'accepted' : ''}" data-excl="${esc(w)}" data-excl-label="${esc(label)}" data-excl-from="${esc(from)}">${isExcluded(w) ? `✓ ${esc(label)} ausgeschlossen · wieder erlauben` : `${esc(label)} im Essensplan ausschließen`}</button>`;
// Vorschläge zu Erkrankungen: nur Knöpfe, nichts passiert automatisch
const HEALTH_SUGGEST = {
  gluten: { title: 'Zöliakie', text: 'Glutenhaltig sind z. B. Weizen, Dinkel, Roggen und Gerste. Wenn du möchtest, nimm sie hier selbst aus dem Plan; die Gerichte prüfst du bitte trotzdem selbst.',
    ex: [['weizen', 'Weizen'], ['dinkel', 'Dinkel'], ['roggen', 'Roggen'], ['gerste', 'Gerste']] },
  laktose: { title: 'Laktoseintoleranz', text: 'Wie viel Laktose vertragen wird, ist sehr verschieden. Wenn du möchtest, nimm einzelne Milchprodukte hier selbst aus dem Plan (das trifft auch laktosefreie Varianten mit gleichem Namen).',
    ex: [['milch', 'Milch'], ['sahne', 'Sahne'], ['quark', 'Quark'], ['joghurt', 'Joghurt']] },
};
function renderExcludes() {
  const ex = excludes();
  return `<li class="set-sub">Ausschlüsse im Essensplan</li>
    <li class="tiny muted">${esc(EXCLUDE_NOTE)}</li>
    <li><div class="tip-alts">${ex.map(e => `<button type="button" class="chip accepted" data-excl="${esc(e.w)}">${esc(e.label)} ✕</button>`).join('') || '<span class="tiny muted">Nichts ausgeschlossen.</span>'}
      <button type="button" class="chip" id="excl-add">＋ Lebensmittel ausschließen</button></div></li>`;
}
function renderNoThaw() {
  const l = getSettings().noThaw ?? [];
  return `<li class="set-sub">Ohne Auftauen zubereitet</li>
    <li class="tiny muted">Für diese Tiefkühlware kommt kein Hinweis „am Vorabend in den Kühlschrank legen“ (Teilwort im Namen genügt).</li>
    <li><div class="tip-alts">${l.map(w => `<button type="button" class="chip accepted" data-nothaw="${esc(w)}">${esc(w)} ✕</button>`).join('') || '<span class="tiny muted">Nichts eingetragen.</span>'}
      <button type="button" class="chip" id="nothaw-add">＋ Hinzufügen</button></div></li>`;
}
// ---------- Mahlzeiten (meals.js) ----------
// Alles per Antippen: Anzahl, je Mahlzeit Name, Zeit, kalt/warm, Planung (Hauptmahlzeit/Idee/nichts) und eigene Ideen.
function renderMealsSettings() {
  const el = $('#settings-meals'); if (!el) return;
  const s = getSettings(), ms = getMeals(s), n = ms.length;
  const chip = (attr, on, txt) => `<button type="button" class="chip ${on ? 'accepted' : ''}" ${attr}>${on ? '✓ ' : ''}${txt}</button>`;
  el.innerHTML = `<li class="tiny muted">Wie viele Mahlzeiten isst du am Tag? Gilt für den Haushalt (der Plan ist gemeinsam). Eine Mahlzeit ist die Hauptmahlzeit: nur sie bekommt ein geplantes Gericht, die Erinnerung und „Gekocht“. Die anderen zeigen Ideen im Plan.</li>
    <li><div class="tip-alts">${[1, 2, 3, 4].map(k => chip(`data-meal-count="${k}"`, k === n, `${k} ${k === 1 ? 'Mahlzeit' : 'Mahlzeiten'}`)).join('')}</div></li>
    ${ms.map(m => `<li class="meal-card" data-mi="${m.idx}">
      <div class="meal-top"><b>${esc(m.name)}</b>${m.main ? ' <span class="badge">🍴 Hauptmahlzeit</span>' : ''}</div>
      <label class="time-row">Name <input class="meal-name" data-mi="${m.idx}" placeholder="${esc(n === 1 ? 'Mahlzeit' : ORD[m.idx] + ' Mahlzeit')}" value="${esc(m.name === (n === 1 ? 'Mahlzeit' : ORD[m.idx] + ' Mahlzeit') ? '' : m.name)}"></label>
      <label class="time-row">Von <input type="time" class="meal-from" data-mi="${m.idx}" value="${esc(m.from)}"> bis <input type="time" class="meal-to" data-mi="${m.idx}" value="${esc(m.to)}"></label>
      <div class="tip-alts">${chip(`data-meal-warm="${m.idx}" data-v="0"`, !m.warm, '🥪 Kalt')}${chip(`data-meal-warm="${m.idx}" data-v="1"`, m.warm, '🍲 Warm')}</div>
      ${m.main ? '<div class="tiny muted">Hier plant die App ein Gericht.</div>' : `<div class="tip-alts">${chip(`data-meal-mode="${m.idx}" data-v="idea"`, m.mode === 'idea', '💡 Idee anzeigen')}${chip(`data-meal-mode="${m.idx}" data-v="none"`, m.mode === 'none', '– nichts planen')}${chip(`data-meal-main="${m.idx}"`, false, '🍴 Zur Hauptmahlzeit machen')}</div>`}
      ${!m.main && m.mode === 'idea' ? `<div class="tiny muted">Eigene Ideen (leer = Vorschläge der App${m.warm ? ': „nach Wahl“' : ', z. B. Toast, Joghurt'}):</div>
        <div class="tip-alts">${(m.ideas ?? []).map((t, k) => `<button type="button" class="chip accepted" data-meal-idea-del="${m.idx}" data-k="${k}">${esc(t)} ✕</button>`).join('')}<button type="button" class="chip" data-meal-idea-add="${m.idx}">＋ Idee</button></div>` : ''}
    </li>`).join('')}
    <li><button type="button" class="chip" id="meal-reset">Voreinstellung für ${n} ${n === 1 ? 'Mahlzeit' : 'Mahlzeiten'}</button></li>`;
}
function saveMeals(fn) {
  const s = getSettings(), ms = getMeals(s).map(m => ({ name: m.name === (mealCountOf(s) === 1 ? 'Mahlzeit' : ORD[m.idx] + ' Mahlzeit') ? '' : m.name, from: m.from, to: m.to, warm: m.warm, mode: m.mode, ideas: m.ideas ?? [] }));
  fn(ms);
  const main = ms.findIndex(m => m.mode === 'dish');
  setSetting('meals', ms);
  if (main >= 0) setSetting('dinnerAt', ms[main].from); // Zeit der Hauptmahlzeit = Essenszeit für Erinnerung und Alexa
  afterMealsChange();
}
const ms0 = s => mealCountOf(s);
function afterMealsChange() {
  renderSettings(); syncPush();
  document.dispatchEvent(new CustomEvent('shared:changed', { detail: { key: 'speisekammer.plan' } }));
}
$('#tab-kitchen').addEventListener('click', async e => {
  const c = e.target.closest('[data-meal-count]');
  if (c) { const n = +c.dataset.mealCount; setSetting('mealCount', n); setSetting('meals', null); setSetting('eatenBfTime', ''); setSetting('eatenDinTime', '');
    setSetting('dinnerAt', DEFAULT_MEALS[n].find(m => m.mode === 'dish').from); return afterMealsChange(); }
  if (e.target.closest('#meal-reset')) { const n = mealCountOf(getSettings()); setSetting('meals', null); setSetting('eatenBfTime', ''); setSetting('eatenDinTime', ''); setSetting('dinnerAt', DEFAULT_MEALS[n].find(m => m.mode === 'dish').from); return afterMealsChange(); }
  const w = e.target.closest('[data-meal-warm]'); if (w) return saveMeals(ms => { ms[+w.dataset.mealWarm].warm = w.dataset.v === '1'; });
  const md = e.target.closest('[data-meal-mode]'); if (md) return saveMeals(ms => { ms[+md.dataset.mealMode].mode = md.dataset.v; });
  const mn = e.target.closest('[data-meal-main]'); if (mn) return saveMeals(ms => { ms.forEach((m, i) => { m.mode = i === +mn.dataset.mealMain ? 'dish' : (m.mode === 'dish' ? 'idea' : m.mode); }); });
  const ia = e.target.closest('[data-meal-idea-add]');
  if (ia) { const t = await askInput('Eigene Idee', 'z. B. Haferbrei mit Beeren', ''); if (t?.trim()) saveMeals(ms => { const m = ms[+ia.dataset.mealIdeaAdd]; m.ideas = [...(m.ideas ?? []), t.trim()]; }); return; }
  const id = e.target.closest('[data-meal-idea-del]'); if (id) return saveMeals(ms => { const m = ms[+id.dataset.mealIdeaDel]; m.ideas = (m.ideas ?? []).filter((_, k) => k !== +id.dataset.k); });
});
$('#tab-kitchen').addEventListener('change', e => {
  const t = e.target; if (!t.dataset?.mi) return; const i = +t.dataset.mi;
  if (t.classList.contains('meal-name')) saveMeals(ms => { ms[i].name = t.value.trim(); });
  else if (t.classList.contains('meal-from') && t.value) saveMeals(ms => { ms[i].from = t.value; });
  else if (t.classList.contains('meal-to') && t.value) saveMeals(ms => { ms[i].to = t.value; setSetting('eatenBfTime', ''); setSetting('eatenDinTime', ''); });
});

// Alexa: Koppel-Code erzeugen (Supabase), verbundene Konten zählen, trennen
let alexaCode = null;
async function renderAlexa(s = getSettings()) {
  const box = $('#alexa-box'); if (!box) return;
  if (!s.alexaOn) { box.innerHTML = '<p class="tiny muted">Schalte Alexa oben ein, um die Funktionen auszuwählen und das Echo zu verbinden.</p>'; return; }
  if (store.mode !== 'supabase') { box.innerHTML = '<p class="tiny muted">Alexa braucht das Konto mit Supabase (nicht in der Demo). Hier kannst du schon auswählen, was du nutzen möchtest.</p>'; return; }
  let n = '…'; try { n = await store.alexaLinks(); } catch { n = '?'; }
  box.innerHTML = `<p class="tiny muted">Verbundene Alexa-Konten: <b>${esc(String(n))}</b>. Alle Echos eines Amazon-Kontos gehören dazu.</p>
    ${alexaCode ? `<div class="tip"><b>Code: ${esc(alexaCode)}</b><p class="tiny">10 Minuten gültig. Sage zum Echo: „Alexa, öffne meine Speisekammer“, dann: „verbinde mit Code ${esc(alexaCode.split('').join(' '))}“.</p></div>` : ''}
    <div class="tip-alts"><button type="button" class="chip" id="alexa-code">🔗 Code erzeugen</button>${+n > 0 ? '<button type="button" class="chip" id="alexa-unlink">Alle Verbindungen trennen</button>' : ''}</div>`;
}
document.addEventListener('click', async e => {
  if (e.target.closest('#alexa-code')) { try { alexaCode = await store.alexaCode(); } catch (err) { toast('Code nicht erzeugt: ' + (err?.message ?? err)); } renderAlexa(); }
  else if (e.target.closest('#alexa-unlink')) { try { await store.alexaUnlink(); alexaCode = null; toast('Alexa-Verbindungen getrennt.'); } catch (err) { toast('Nicht getrennt: ' + (err?.message ?? err)); } renderAlexa(); }
});
function renderMeds() {
  const m = loadMeds(), el = $('#settings-meds'); if (!el) return;
  if (!m.ack) {
    el.innerHTML = `<div class="tip hint"><b>ℹ️ Nur zur Information</b><p>${esc(NOTICE)}</p><button type="button" class="primary" id="meds-ack">Verstanden</button></div>
      <p class="tiny muted">${esc(PURPOSE)}</p>`;
    return;
  }
  const mine = m.filter ? CARDS.filter(c => c.groups.some(g => m.groups.includes(g))) : [];
  const rest = CARDS.filter(c => !mine.includes(c));
  const card = c => `<div class="tip med-card"><b>${esc(c.title)}</b>${c.groups.length ? `<p class="tiny muted">Betrifft: ${c.groups.map(g => esc(GROUPS[g])).join('; ')}</p>` : ''}
    <p>${esc(c.text)}</p>${c.exclude ? `<div class="tip-alts">${c.exclude.map(([w, l]) => exclBtn(w, l, 'Info-Karte')).join('')}</div>` : ''}
    <p class="tiny muted">Allgemeine Information, keine persönliche Beratung. Quelle: ${(q => `<a href="${q.url}" target="_blank" rel="noopener">${esc(q.label)}</a> (Stand ${esc(q.stand)}, geprüft ${q.checked})`)(MED_SOURCES[c.src] ?? MED_SOURCES.vz)}</p></div>`;
  el.innerHTML = `<p class="tiny muted">Allgemeine Hinweise, welche Lebensmittel bestimmte Arzneimittelgruppen beeinflussen können. Die App ändert deinen Essensplan dadurch nicht. ${esc(EXCLUDE_NOTE)}</p>
    <ul class="list settings"><li class="switch-row"><label class="main"><span>Meine Wirkstoffgruppen zuerst zeigen<br><small class="muted">Freiwillig, nur auf diesem Handy gespeichert. Filtert nur die Karten.</small></span>
      <input type="checkbox" role="switch" class="switch" id="meds-filter" ${m.filter ? 'checked' : ''}></label></li></ul>
    ${m.filter ? `<div class="tip-alts">${Object.entries(GROUPS).map(([g, l]) => `<button type="button" class="chip ${m.groups.includes(g) ? 'accepted' : ''}" data-med-group="${g}">${m.groups.includes(g) ? '✓ ' : ''}${esc(l)}</button>`).join('')}</div>` : ''}
    ${mine.length ? `<p class="set-sub">Zu deinen Gruppen</p>${mine.map(card).join('')}<p class="set-sub">Weitere Hinweise</p>` : ''}
    ${rest.map(card).join('')}
    <p class="tiny"><b>${esc(EMERGENCY)}</b></p>
    <p class="tiny muted">Nimmst du mehrere Medikamente, frag in der Apotheke nach einer Medikationsanalyse. ${esc(PURPOSE)}</p>`;
}
function renderProfile(s) {
  const health = s.health ?? [], prefs = s.prefs ?? [];
  $('#settings-profile').innerHTML = `<p class="tiny muted">Erkrankungen und Unverträglichkeiten</p>
    <div class="tip-alts">${health.map(id => `<button type="button" class="chip accepted" data-health-del="${esc(id)}">${esc(conditionLabel(id))} ✕</button>`).join('') || '<span class="tiny muted">Keine Angabe</span>'}</div>
    <div class="cond-search"><input id="cond-q" type="search" placeholder="Suchen, z. B. „M“ für Morbus Crohn, Migräne …" autocomplete="off" enterkeyhint="search">
    <ul id="cond-sugg" class="cond-sugg"></ul></div>
    ${(() => { const tags = [...new Set(conditionTags(health))].filter(t => HEALTH_SUGGEST[t]); return tags.length ? `<p class="tiny muted">Vorschläge zu deinen Angaben (die App ändert den Plan nicht selbst):</p>${tags.map(t => `<div class="tip"><b>${esc(HEALTH_SUGGEST[t].title)}</b><p>${esc(HEALTH_SUGGEST[t].text)}</p><div class="tip-alts">${HEALTH_SUGGEST[t].ex.map(([w, l]) => exclBtn(w, l, 'Vorschlag')).join('')}</div></div>`).join('')}` : ''; })()}
    <p class="tiny muted">Vorlieben (antippen, mehrere möglich)</p>
    <div class="tip-alts">${PREFS.map(([v, t]) => `<button type="button" class="chip ${prefs.includes(v) ? 'accepted' : ''}" data-profile="prefs" data-v="${v}">${prefs.includes(v) ? '✓ ' : ''}${esc(t)}</button>`).join('')}</div>
    <p class="tiny muted">Freiwillig, alles kann leer bleiben. Erkrankungen werden nur auf diesem Gerät gespeichert und nie hochgeladen; Vorlieben gelten für den ganzen Haushalt. Ohne Angabe sind alle Tipps allgemein; mit Angabe kommen passende Zusatzhinweise. Den Essensplan ändern Erkrankungen nicht: Du passt ihn selbst an, z. B. mit den Knöpfen oben oder unter Essensplan → Ausschlüsse. Ersetzt keine ärztliche Beratung; bei Erkrankungen die Ernährung mit Arzt oder Ernährungsfachkraft absprechen.</p>`;
}
function renderCondSugg() {
  const q = $('#cond-q')?.value ?? '', health = getSettings().health ?? [];
  const hits = searchConditions(q, health).slice(0, 8);
  const own = q.trim().length >= 3 && !hits.some(c => c.label.toLowerCase() === q.trim().toLowerCase()) && !health.includes(q.trim());
  $('#cond-sugg').innerHTML = hits.map(c => `<li><button type="button" data-health-add="${c.id}">${esc(c.label)}</button></li>`).join('')
    + (own ? `<li><button type="button" class="muted" data-health-add="${esc(q.trim())}">„${esc(q.trim())}“ als eigene Angabe hinzufügen</button></li>` : '');
}
document.addEventListener('input', e => { if (e.target.id === 'cond-q') renderCondSugg(); });
function setHealth(fn) { setSetting('health', fn(getSettings().health ?? [])); renderSettings(); }

// Kurzfassung je Bereich (zugeklappt sichtbar)
function renderSummaries(s) {
  const on = (b, t) => b ? t : null, join = a => a.filter(Boolean).join(' · ');
  const n = (s.health ?? []).length + (s.prefs ?? []).length;
  const sum = {
    profile: n ? join([...(s.health ?? []).map(conditionLabel), ...(s.prefs ?? []).map(p => PREFS.find(x => x[0] === p)?.[1] ?? p)]) : 'Keine Angaben',
    remind: join([on(s.remindExpiry, `Ablauf ${s.expiryTime}`), on(s.remindDinner, s.dinnerAuto ? `Abendessen automatisch (Essen ${s.dinnerAt})` : `Abendessen ${s.dinnerTime}`)]) || 'Aus',
    pantry: join([`Warnung ${WARN_DAYS} ${WARN_DAYS === 1 ? 'Tag' : 'Tage'} vorher`, on(s.askFreeze, 'Einfrier-Frage'), on(s.shopSuggestions, 'Wieder kaufen')]),
    tips: s.tips ? 'An' : 'Aus',
    ai: s.aiOn !== false ? 'An' : 'Aus',
    meals: getMeals(s).map(m => `${m.from}${m.main ? ' 🍴' : ''}`).join(' · '),
    alexa: s.alexaOn ? `An, ${['alexaToday', 'alexaPlanSet', 'alexaSteps', 'alexaPantryAsk', 'alexaPantryChange', 'alexaExpiry', 'alexaShopping', 'alexaCooked', 'alexaTimer', 'alexaReminder'].filter(k => s[k] !== false).length} von 10 Funktionen` : 'Aus',
    show: { minimal: 'Minimal: nur das Nötigste', normal: 'Normal', alles: 'Alles anzeigen', eigene: 'Eigene Auswahl' }[showPreset(s)],
    drinks: { off: 'Aus', a: 'A: Vorrat + Bilanz', b: 'B: + kcal', c: 'C: + Trinkzähler' }[s.drinks] ?? 'A: Vorrat + Bilanz',
    plan: join([s.planHealthRules ? 'Wochenregeln an' : 'Wochenregeln aus', (s.planExclude ?? []).length ? `${s.planExclude.length} ausgeschlossen` : null]),
    meds: loadMeds().ack ? (loadMeds().filter && loadMeds().groups.length ? `${loadMeds().groups.length} Gruppen gewählt (nur dieses Handy)` : 'Info-Karten') : 'Nur zur Information',
    me: join([s.myName || null, on(s.weightOn, 'Gewicht'), on(s.shiftsOn, 'Dienstplan')]) || 'Nichts aktiv',
    budget: s.budget > 0 ? `${eur(s.budget)} im Monat, Warnung ab ${s.budgetWarnPct} %` : 'Aus',
    offers: join([`Stammladen ${chainName(s.homeStore)}`, s.maxStores >= 2 ? `2. Laden ab ${eur(s.minSaving)}` : 'nur ein Laden', on(s.autoOffers, 'automatisch')]),
    kitchen: (() => { const u = loadUt().filter(x => x.has); return `${u.length} Geräte`; })(),
  };
  for (const [k, t] of Object.entries(sum)) { const el = $('#sum-' + k); if (el) el.textContent = t; }
}
// Immer nur ein Bereich offen
document.querySelectorAll('.set-group').forEach(d => d.addEventListener('toggle', () => {
  if (d.open) document.querySelectorAll('.set-group').forEach(o => { if (o !== d) o.open = false; });
}));

// Auswahl-Zeilen (Knöpfe statt Tippen)
const CHOICES = [
  ['drinks', 'Umfang', [['off', 'Aus'], ['a', 'A: Vorrat + Bilanz'], ['b', 'B: + kcal'], ['c', 'C: + Trinkzähler']], '#settings-drinks'],
  ['glassMl', 'Glasgröße', [[200, '200 ml'], [250, '250 ml'], [300, '300 ml'], [500, '0,5 l']], '#settings-drinks', s => s.drinks === 'c'],
  ['drinkGoalMl', 'Tagesziel (DGE-Richtwert 1,5 l)', [[1500, '1,5 l'], [2000, '2 l'], [2500, '2,5 l']], '#settings-drinks', s => s.drinks === 'c'],
  ['homeStore', 'Stammladen', CHAINS.map(c => [c.id, c.name])],
  ['maxStores', 'Läden pro Einkauf', [[1, 'Nur einer'], [2, 'Höchstens zwei']]],
  ['minSaving', 'Zweiter Laden lohnt ab', [[1, '1 €'], [2, '2 €'], [3, '3 €'], [5, '5 €']]],
  ['budget', 'Monatsbudget', [[0, 'Aus'], [200, '200 €'], [300, '300 €'], [400, '400 €'], [500, '500 €'], [600, '600 €'], [800, '800 €'], ['own', 'Eigener Betrag']], '#settings-budget'],
  ['budgetWarnPct', 'Warnen ab', [[70, '70 %'], [80, '80 %'], [90, '90 %'], [100, 'erst bei 100 %']], '#settings-budget', s => s.budget > 0],
];
function renderChoices(s) {
  $('#settings-drinks').innerHTML = ''; $('#settings-budget').innerHTML = '';
  for (const [k, label, opts, target = '#settings-offers', when] of CHOICES) {
    if (when && !when(s)) continue;
    $(target).insertAdjacentHTML('beforeend', `<li class="switch-row choice-row">
    <span>${esc(label)}</span>
    <div class="seg wrap">${opts.map(([v, t]) => `<button type="button" data-choice="${k}" data-v="${v}" class="${String(s[k]) === String(v) || (v === 'own' && !opts.some(o => String(o[0]) === String(s[k]))) ? 'active' : ''}">${esc(t)}${v === 'own' && !opts.some(o => String(o[0]) === String(s[k])) ? `: ${esc(s[k])} €` : ''}</button>`).join('')}</div>
  </li>`);
  }
  const info = { off: 'Getränke werden wie alles andere behandelt.', a: 'Haltbarkeit je Verpackung, Knopf „Geöffnet“, eigene Zeile in der Bilanz.',
    b: 'Wie A, dazu kcal beim Abhaken (nur mit Nährwerten aus dem Barcode-Scan).', c: 'Wie B, dazu ein Trinkzähler im Vorrat (pro Handy, also pro Person).' };
  $('#settings-budget').insertAdjacentHTML('beforeend', '<li class="switch-row"><button type="button" class="primary" data-save-all>💾 Jetzt speichern und mit dem Server abgleichen</button></li>');
  $('#settings-drinks').insertAdjacentHTML('beforeend', `<li class="tiny muted">${esc(info[s.drinks] ?? info.a)} Beim Zurückschalten geht nichts verloren, es wird nur ausgeblendet.</li>`);
}
function renderSettings() {
  const s = getSettings();
  for (const [sel, rows] of Object.entries(SWITCHES)) {
    $(sel).innerHTML = rows.map(([k, label, sub, parent, timeKey]) => {
      if (k === '_h') return `<li class="set-sub">${esc(label)}</li>`;
      const off = parent && !s[parent];
      const fm = firstMeal(s), mm = mainMeal(s);
      if (k === 'askEatenBf' && !fm) return '';
      if (k === 'askEatenBf') label = `Nachfragen: Was wurde bei „${fm.name}“ gegessen?`;
      if (k === 'askEatenDin') label = `Nachfragen: Was wurde bei „${mm.name}“ gegessen?`;
      if (k === 'remindDinner') label = `Erinnerung an die Hauptmahlzeit („${mm.name}“)`;
      if (timeKey === 'dinner') return `<li class="switch-row">
        <label class="main"><span>${esc(label)}</span>
        <input type="checkbox" role="switch" class="switch" data-k="${k}" ${s[k] ? 'checked' : ''}></label>
        ${s[k] ? `<label class="time-row">${esc(mm.name)} um <input type="time" class="time-set" data-k="dinnerAt" value="${esc(s.dinnerAt)}"> Uhr</label>
        <label class="main sub-switch"><span>Automatisch nach Zubereitungszeit<br><small class="muted">z. B. Suppe mit 1 h 15 min → Erinnerung ${minToHM(Math.max(0, hmToMin(s.dinnerAt) - 75))}</small></span>
          <input type="checkbox" role="switch" class="switch" data-k="dinnerAuto" ${s.dinnerAuto ? 'checked' : ''}></label>
        <label class="time-row">${s.dinnerAuto ? 'Ohne geplantes Gericht um' : 'Erinnern um'} <input type="time" class="time-set" data-k="dinnerTime" value="${esc(s.dinnerTime)}"> Uhr</label>` : ''}
      </li>`;
      if (timeKey) return `<li class="switch-row">
        <label class="main"><span>${esc(label)}</span>
        <input type="checkbox" role="switch" class="switch" data-k="${k}" ${s[k] ? 'checked' : ''}></label>
        ${s[k] ? `<label class="time-row">um <input type="time" class="time-set" data-k="${timeKey}" value="${esc(s[timeKey] || (k === 'askEatenBf' ? eatenTime(s, 'bf') : eatenTime(s, 'din')))}"> Uhr</label>` : ''}
      </li>`;
      return `<li class="switch-row ${parent ? 'sub' : ''} ${off ? 'disabled' : ''}">
        <label class="main"><span>${esc(label)}${sub ? `<br><small class="muted">${esc(sub)}</small>` : ''}</span>
        <input type="checkbox" role="switch" class="switch" data-k="${k}" ${s[k] ? 'checked' : ''} ${off ? 'disabled' : ''}></label>
      </li>`;
    }).join('');
  }
  document.body.classList.toggle('no-ai', !aiOn());
  renderChoices(s);
  renderProfile(s);
  $('#settings-me').insertAdjacentHTML('afterbegin', `<li class="switch-row"><span class="main">Dein Name<br><small class="muted">Für den Dienstplan, z. B. „Luca“</small></span>
    <button type="button" class="chip" id="me-name">${s.myName ? esc(s.myName) + ' ✎' : 'Eintragen'}</button></li>`);
  renderWeight($('#weight-box'), s.weightOn);
  renderAlexa(s);
  renderMealsSettings();
  $('#settings-plan').insertAdjacentHTML('beforeend', renderExcludes() + renderNoThaw());
  renderMeds();
  const pre = showPreset(s);
  $('#show-preset').innerHTML = [['minimal', 'Minimal'], ['normal', 'Normal'], ['alles', 'Alles']].map(([v, t]) =>
    `<button type="button" data-preset="${v}" class="${pre === v ? 'active' : ''}">${t}</button>`).join('') + (pre === 'eigene' ? '<button type="button" class="active" disabled>Eigene</button>' : '');
  $('#show-scope').innerHTML = hasOwnShow()
    ? `<p class="muted">Das ist deine eigene Anzeige. Die anderen im Haushalt sehen den Haushalts-Standard.</p>
       <div class="tip-alts"><button type="button" class="chip" data-show-scope="hh">Als Standard für alle übernehmen</button><button type="button" class="chip" data-show-scope="reset">Haushalts-Standard verwenden</button></div>`
    : '<p class="muted">Du siehst den Haushalts-Standard. Änderst du etwas, gilt es nur für dich.</p>';
  renderSummaries(s);
}
$('#tab-kitchen').addEventListener('click', async e => {
  const ex = e.target.closest('[data-excl]');
  if (ex) { const cur = excludes().find(x => x.w === ex.dataset.excl); toggleExclude(ex.dataset.excl, ex.dataset.exclLabel || cur?.label || ex.dataset.excl, ex.dataset.exclFrom || cur?.from || ''); renderSettings(); return; }
  const nt = e.target.closest('[data-nothaw]');
  if (nt) { setSetting('noThaw', (getSettings().noThaw ?? []).filter(w => w !== nt.dataset.nothaw)); renderSettings(); document.dispatchEvent(new CustomEvent('shared:changed', { detail: { key: 'speisekammer.plan' } })); return; }
  if (e.target.closest('#nothaw-add')) {
    const t = await askInput('Ohne Auftauen zubereitet', 'z. B. „Gyoza“ oder „Rösti“', ''); const w = t?.toLowerCase().trim(); if (!w) return;
    const l = getSettings().noThaw ?? []; if (!l.includes(w)) setSetting('noThaw', [...l, w]); renderSettings(); document.dispatchEvent(new CustomEvent('shared:changed', { detail: { key: 'speisekammer.plan' } })); return;
  }
  if (e.target.closest('#excl-add')) {
    const t = await askInput('Lebensmittel ausschließen', 'z. B. „Pilze“ oder „Grapefruit“', ''); if (!t) return;
    const w = t.toLowerCase().trim(); if (!isExcluded(w)) toggleExclude(w, t.trim(), 'selbst eingetragen'); renderSettings(); return;
  }
  if (e.target.closest('#meds-ack')) { saveMeds({ ...loadMeds(), ack: true }); renderSettings(); return; }
  const mg = e.target.closest('[data-med-group]');
  if (mg) { const m = loadMeds(), g = mg.dataset.medGroup; m.groups = m.groups.includes(g) ? m.groups.filter(x => x !== g) : [...m.groups, g]; saveMeds(m); renderSettings(); return; }
  if (e.target.closest('#me-name')) { const n = await askInput('Dein Name', 'Name', getSettings().myName); if (n != null) { setSetting('myName', n); renderSettings(); } return; }
  const sc = e.target.closest('[data-show-scope]');
  if (sc) { sc.dataset.showScope === 'hh' ? showToHousehold() : showReset(); renderSettings(); renderPantry(); return; }
  const pr = e.target.closest('[data-preset]');
  if (pr) { applyShowPreset(pr.dataset.preset); renderSettings(); renderPantry(); return; }
  const ha = e.target.closest('[data-health-add]');
  if (ha) return setHealth(h => [...new Set([...h, ha.dataset.healthAdd])]);
  const hd = e.target.closest('[data-health-del]');
  if (hd) return setHealth(h => h.filter(x => x !== hd.dataset.healthDel));
  const pb = e.target.closest('[data-profile]');
  if (pb) {
    const k = pb.dataset.profile, cur = new Set(getSettings()[k] ?? []);
    cur.has(pb.dataset.v) ? cur.delete(pb.dataset.v) : cur.add(pb.dataset.v);
    setSetting(k, [...cur]); return renderSettings();
  }
  const b = e.target.closest('[data-choice]'); if (!b) return;
  let v = b.dataset.v;
  if (v === 'own') {
    const n = await askNumber('Eigenes Monatsbudget', 'Betrag in Euro', getSettings().budget || ''); if (!n) return;
    v = String(Math.round(n));
  }
  setSetting(b.dataset.choice, /^\d+$/.test(v) ? +v : v);
  renderSettings(); renderPantry();
});
// Speichern-Knopf: der Serverstand wird vollständig mit dem jetzigen App-Stand überschrieben (Luca 24.11.).
// Ist der Server seit meinem letzten Abgleich vom anderen Handy verändert worden, wird vorher gewarnt.
const KEY_NAMES = { 'speisekammer.hhSettings': 'Einstellungen für alle', 'speisekammer.minStock': 'Mindestbestand', 'speisekammer.minPending': 'Mindestbestand (offen)', 'speisekammer.parts': 'Teilmengen', 'speisekammer.recHidden': 'Ausgeblendete Vorschläge',
  'speisekammer.utensils': 'Utensilien', warnDays: 'Warntage', 'speisekammer.offers': 'Angebote', 'speisekammer.acceptedOffers': 'Angenommene Angebote', 'speisekammer.shopping': 'Einkaufsliste', 'speisekammer.recipes': 'Gerichte', 'speisekammer.alexaDigest': 'Plan für Alexa', 'speisekammer.plan': 'Essensplan',
  'speisekammer.shifts': 'Dienstplan', 'speisekammer.shiftConf': 'Schichtzeiten', 'speisekammer.layout': 'Ladenlayout', 'speisekammer.settings': 'Persönliche Einstellungen', 'speisekammer.weight': 'Gewicht' };
async function saveAllNow(btn, showBudget = false) {
  if (store.mode !== 'supabase') return toast('Ohne Supabase liegt alles nur auf diesem Gerät, es ist gespeichert ✓');
  const old = btn?.textContent; if (btn) { btn.disabled = true; btn.textContent = 'Speichere …'; }
  const rd = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const live = (key, v) => MERGE_KEYS.includes(key) && Array.isArray(v) ? v.filter(x => !x.del) : v;
  const nm = k => KEY_NAMES[k] ?? k.replace('speisekammer.', '');
  const bad = [], okKeys = [];
  try {
    const keys = [...HOUSEHOLD_KEYS, ...MEMBER_KEYS].filter(k => rd(k) != null);
    // 1) Wo hat der Server Änderungen, die ich nicht kenne (z. B. vom anderen Handy)?
    const server = {}, conflicts = [];
    for (const key of HOUSEHOLD_KEYS) {
      if (rd(key) == null) continue;
      try {
        server[key] = await store.getShared(key);
        const base = rd(BASEK + key), srv = live(key, server[key]);
        if (srv != null && base != null && canon(srv) !== canon(base) && canon(srv) !== canon(rd(key))) conflicts.push(key);
      } catch (e) { bad.push(`${nm(key)}: ${String(e?.message ?? e).slice(0, 60)}`); }
    }
    let mode = 'over';
    if (conflicts.length) {
      mode = await ask('Das andere Handy hat Neueres gespeichert', `Beim Server liegen Änderungen, die dieses Handy noch nicht kennt:<ul class="plan-diff">${conflicts.map(k => `<li>${esc(nm(k))}</li>`).join('')}</ul><p class="tiny muted">„Überschreiben" setzt den Server genau auf den Stand dieses Handys, Änderungen des anderen Handys in diesen Bereichen gehen verloren. „Zusammenführen" behält beides, soweit möglich.</p>`,
        [{ value: 'over', label: 'Mit meinem Stand überschreiben', cls: 'danger' }, { value: 'merge', label: 'Zusammenführen' }, { value: '', label: 'Abbrechen' }]);
      if (!mode) return;
    }
    // 2) Schreiben: Überschreiben = Server bekommt exakt meinen Stand, Zusammenführen = bisheriges Verfahren
    for (const key of keys) {
      const local = rd(key); let sent = local;
      try {
        if (MEMBER_KEYS.includes(key)) { if (local && typeof local === 'object' && !Array.isArray(local)) { const { health, ...rest } = local; sent = rest; } await store.setMine(key, sent); }
        else if (mode === 'over') { sent = live(key, local); await store.setShared(key, sent); }
        else if (MERGE_KEYS.includes(key)) { await store.mergeList(key, Array.isArray(local) ? local : []); sent = null; }
        else { const theirs = server[key] ?? await store.getShared(key);
          sent = key === 'speisekammer.plan' ? mergePlan(null, local, theirs ?? local) : (theirs && typeof theirs === 'object' && !Array.isArray(theirs) && typeof local === 'object' && !Array.isArray(local) ? { ...theirs, ...local } : local);
          await store.setShared(key, sent); }
        // 3) Zurücklesen und vergleichen
        const back = MEMBER_KEYS.includes(key) ? (await store.listMine()).find(r => r.key === key)?.value : await store.getShared(key);
        if (sent != null && canon(live(key, back)) !== canon(live(key, sent))) { bad.push(`${nm(key)}: Server hat etwas anderes`); continue; }
        localStorage.setItem(BASEK + key, JSON.stringify(live(key, back ?? sent)));
        localStorage.removeItem(DIRTY + key);
        okKeys.push(key);
      } catch (e) { bad.push(`${nm(key)}: ${String(e?.message ?? e).slice(0, 60)}`); }
    }
    const hh = await store.getShared('speisekammer.hhSettings');
    if (bad.length) toast(`⚠️ Nicht alles gespeichert: ${bad.join(' | ')}`, 9000);
    else toast(showBudget ? `✓ Gespeichert. Server: Budget ${hh?.budget > 0 ? hh.budget + ' €' : 'aus'}, Warnen ab ${hh?.budgetWarnPct ?? 80} %` : `✓ Alles gespeichert (${okKeys.length} Bereiche, Server = dieser Stand${mode === 'merge' ? ', zusammengeführt' : ''}). Vorrat und Bons liegen immer direkt in der Datenbank.`, 5000);
  } finally { if (btn) { btn.disabled = false; btn.textContent = old; } }
}
document.addEventListener('click', e => { const b = e.target.closest('[data-save-all]'); if (b) saveAllNow(b, !!b.closest('#settings-budget')); });
$('#tab-kitchen').addEventListener('change', e => {
  if (e.target.id === 'meds-filter') { saveMeds({ ...loadMeds(), filter: e.target.checked }); return renderSettings(); }
  if (e.target.classList.contains('switch')) setSetting(e.target.dataset.k, e.target.checked);
  else if (e.target.classList.contains('time-set') && e.target.value) {
    setSetting(e.target.dataset.k, e.target.value);
    // heute neu prüfen, falls die Uhrzeit verschoben wurde
    localStorage.removeItem(e.target.dataset.k === 'expiryTime' ? 'lastNotify' : 'lastDinnerNotify');
    // Nicht neu zeichnen: Sonst schließt sich die Zeitauswahl bei jedem Drehen am iPhone (Luca 23.11.)
    clearTimeout(pushTimer); pushTimer = setTimeout(syncPush, 1500);
    return;
  } else return;
  renderSettings();
  renderPantry();
  syncPush();
});

// ---------- KI (ai.js): Chat, Gericht anpassen, Fotos einlesen ----------
// Fehlertexte kürzen: Server-Antworten können lang und ohne Leerzeichen sein (JSON), das sprengt sonst den Dialog
function shortErr(m, n = 160) { const s = String(m ?? '').replace(/\s+/g, ' ').trim(); try { const j = JSON.parse(s.slice(s.indexOf('{'))); if (j?.error || j?.message) return String(j.error ?? j.message).slice(0, n); } catch { /* kein JSON */ } return s.length > n ? s.slice(0, n) + ' …' : s; }
document.addEventListener('shared:error', e => toast(`Speichern beim Server fehlgeschlagen: ${String(e.detail.message).slice(0, 120)}`, 6000));
document.addEventListener('shared:saved', e => { if (['speisekammer.settings', 'speisekammer.hhSettings'].includes(e.detail.key)) toast('Einstellung gespeichert ✓', 1500); });
// Abgleich-Anzeige in der Kopfzeile: ☁️ gespeichert, ⏳ wird gesendet, ⚠️ nicht gesendet (antippen = erneut versuchen)
(() => {
  const el = $('#sync-state'); if (!el) return;
  let failed = new Set(), sending = new Set();
  const set = (txt, cls) => { el.textContent = txt; el.className = `ghost sync-state ${cls}`; };
  const upd = () => { if (failed.size) set('⚠️ Speichern', 'bad'); else if (sending.size) set('⏳', 'wait'); else set('💾 Speichern', 'ok'); };
  if (store.mode === 'supabase') upd();   // in der Demo/ohne Server bleibt der Knopf weg
  document.addEventListener('shared:sending', e => { sending.add(e.detail.key); upd(); });
  document.addEventListener('shared:saved', e => { sending.delete(e.detail.key); failed.delete(e.detail.key); upd(); });
  document.addEventListener('shared:error', e => { sending.delete(e.detail.key); failed.add(e.detail.key); upd(); });
  el.addEventListener('click', async () => { document.dispatchEvent(new CustomEvent('shared:retry')); await saveAllNow(null); failed.clear(); upd(); });
})();
function showDebug() {
  const el = $('#app-version'); if (!el) return;
  const g = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return localStorage.getItem(k); } };
  const d = g('speisekammer.dbg'), d2 = g('speisekammer.dbg2'), d3 = g('speisekammer.dbg3'), t = s => s ? String(s).slice(11, 19) : '–';
  el.textContent = `Version v79 · Start ${t(d?.at)}: ${d?.diff?.length ? 'Server überschrieb ' + d.diff.join('; ') : 'nichts überschrieben'} · zuletzt gesendet ${t(d2?.at)} (${d2?.key?.replace('speisekammer.', '') ?? '–'}) · beim Server angekommen ${t(d3)}`;
}
document.addEventListener('shared:saved', showDebug); document.addEventListener('shared:error', e => { const el = $('#app-version'); if (el) el.textContent = 'Speicherfehler: ' + e.detail.message; });
setTimeout(showDebug, 3000);
function toast(msg, ms = 2500) {
  let t = document.getElementById('plan-toast');
  if (!t) { t = Object.assign(document.createElement('div'), { id: 'plan-toast' }); document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms);
}
// Kontext für die KI: Vorrat (bald Ablaufendes zuerst), Geräte, Vorlieben. Keine Gesundheitsangaben (die gehen nur pro Anfrage mit).
async function aiContext() {
  const items = (await store.listItems()).filter(i => i.qty > 0).sort((a, b) => (a.expiry || '9999').localeCompare(b.expiry || '9999')).slice(0, 60);
  return {
    pantry: items.map(i => `${i.name} (${i.qty} ${i.unit}${i.expiry ? ', MHD ' + i.expiry : ''}${i.location === 'Gefrierschrank' ? ', TK' : ''})`),
    utensils: loadUt().filter(u => u.has).map(u => u.name),
    prefs: (getSettings().prefs ?? []).map(p => PREFS.find(x => x[0] === p)?.[1] ?? p),
  };
}
// Foto-Auswahl per Knopfdruck (iPhone: Kamera oder Mediathek)
function pickPhoto() {
  return new Promise(resolve => {
    const i = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
    i.addEventListener('change', () => resolve(i.files[0] ?? null)); i.addEventListener('cancel', () => resolve(null));
    i.click();
  });
}
const aiFail = (e, what) => ask(`${what} hat nicht geklappt`, esc(e.message) + (e.detail ? `<details class="tiny muted"><summary>Technische Details</summary>${esc(e.detail)}</details>` : ''), [{ value: 'ok', label: 'OK' }]);
async function aiRecipePhoto() {
  const f = await pickPhoto(); if (!f) return null;
  toast('🤖 Rezept wird gelesen …', 8000);
  try {
    const d = await parsePhoto('recipe', f);
    if (!d.title && !d.ingredients.length) { await ask('Kein Rezept erkannt', 'Auf dem Foto war kein lesbares Rezept. Tipp: gerade, gut beleuchtet, nur das Rezept im Bild.', [{ value: 'ok', label: 'OK' }]); return null; }
    return d;
  } catch (e) { await aiFail(e, 'Foto-Einlesen'); return null; }
}
$('#scan-ai-file').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  $('#scan-status').textContent = '🤖 Bon wird gelesen …';
  try {
    const d = await parsePhoto('receipt', f), date = new Date();
    scanned = [...d.items.map(x => { const category = guessCategory(x.name);
      return { name: x.name, size: x.size || parseSize(x.name)?.label || '', price: x.price, qty: x.qty, unit: x.unit, category, expiry: defaultExpiry(category, date), selected: category !== 'Haushalt' }; }),
      ...d.deposit.map(x => ({ name: x.name, size: '', price: x.price, qty: 1, unit: 'Stk', category: 'Pfand', expiry: '', selected: false, deposit: true }))];
    $('#scan-status').textContent = scanned.length ? `${scanned.length} Positionen von der KI gelesen. Bitte Namen, Preise und Mengen prüfen, Haltbarkeit ist geschätzt.` : 'Keine Positionen erkannt. Versuche ein geraderes Foto.';
    renderScan();
  } catch (err) { $('#scan-status').textContent = 'Fehler: ' + shortErr(err.message); }
});
$('#pack-ai-file').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const msg = t => $('#item-nutrition').textContent = t;
  msg('🤖 Verpackung wird gelesen …');
  try {
    const d = await parsePhoto('package', f);
    if (!d.name) return msg('Auf dem Foto war nichts Lesbares. Bitte Namen eintragen.');
    form.name.value = d.name; if (d.size) form.size.value = d.size;
    const cat = guessCategory(d.name); form.category.value = cat;
    if (!editing) form.location.value = CATEGORIES[cat]?.location ?? form.location.value;
    if (d.bestBefore) form.expiry.value = d.bestBefore; else if (!editing && !form.expiry.value) form.expiry.value = defaultExpiry(cat);
    msg(`Von der KI gelesen${d.bestBefore ? '' : ', Mindesthaltbarkeit nicht erkannt (geschätzt)'}. Bitte prüfen.`);
  } catch (err) { msg('Foto konnte nicht gelesen werden: ' + shortErr(err.message)); }
});
initAi({ store, ask, toast, context: aiContext });

renderSettings();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
// ---------- Heute (v79, Entwurf 01) ----------
const hhName = () => (store.mode === 'supabase' ? store.household?.()?.name : '') || '';
function hhLine() {
  const n = +getSettings().householdSize || 0, name = hhName();
  return [name, n ? `${n} ${n === 1 ? 'Person' : 'Personen'}` : ''].filter(Boolean).join(' · ');
}
function renderToday() {
  const el = $('#tab-today'); if (!el) return;
  const now = new Date();
  setHead('today', { pre: now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' }), title: 'Heute', sub: hhLine() });
  const st = pantryStats, w = (() => { try { return weekStats(); } catch { return null; } })();
  const t = (() => { try { return todayInfo(); } catch { return null; } })();
  const rings = ringsHtml([
    st && { value: st.soon + st.gone, max: Math.max(1, st.dated), color: 'var(--orange)', label: 'Bald ablaufend', sub: `in ${WARN_DAYS} ${WARN_DAYS === 1 ? 'Tag' : 'Tagen'}${st.gone ? `, ${st.gone} abgelaufen` : ''}`, text: String(st.soon + st.gone) },
    w && { value: w.fish, max: w.goalFish || 1, color: 'var(--blue)', label: 'Fisch', sub: 'diese Woche', text: w.goalFish ? `${w.fish}/${w.goalFish}` : `${w.fish}×` },
    st && st.dated && { value: st.fresh, max: st.dated, color: 'var(--green)', label: 'Vorrat frisch', sub: `von ${st.dated} Artikeln`, text: `${Math.round(st.fresh / st.dated * 100)}%` },
  ].filter(Boolean), 'today-rings');
  const r = t?.recipe, done = t?.status === 'gekocht';
  const hero = t?.day && (r || t.leftover) ? `<button type="button" class="hero-card" ${r ? `data-today-dish="${t.i}"` : 'data-go="plan"'}>
      <span class="hero-img" style="--hue:${t.look.hue}"><span class="hero-time">${done ? '✓ Gekocht' : `${esc(t.mainAt)} Uhr`}</span>
        ${t.look.deco.map((x, k) => `<span class="dish-deco ${k ? 'b' : 'a'}" aria-hidden="true">${x}</span>`).join('')}<span class="hero-big" aria-hidden="true">${t.leftover ? '🍲' : t.look.icon}</span></span>
      <span class="hero-body"><span class="hero-kicker">${esc(t.mainName)} ${esc(t.mainAt)}</span><span class="hero-title">${esc(t.title)}</span>
        <span class="hero-meta">${esc(t.leftover ? 'Reste · Aufwärmen · ca. 10 Min' : [r.min && `${r.min} Min`, r.kcal && `ab ${r.kcal} kcal`, r.method].filter(Boolean).join(' · '))}</span><span class="chev" aria-hidden="true">›</span></span></button>`
    : `<button type="button" class="hero-card empty" data-go="plan"><span class="hero-body"><span class="hero-title">Heute ist noch nichts geplant</span><span class="hero-meta">Im Wochenplan ein Gericht wählen</span><span class="chev" aria-hidden="true">›</span></span></button>`;
  const others = (t?.others ?? []).map(m => `<p class="sec-h">${esc(m.name)}</p><button type="button" class="meal-card2" data-go="plan">
      <span class="mc-img" aria-hidden="true">${m.warm ? '🍲' : '🥣'}</span><span class="main"><span class="hero-kicker">${esc(m.name)} (${m.warm ? 'warm' : 'kalt'}) ${esc(m.from.replace(/^0/, ''))}</span>
      <span class="name">${esc(m.text)}</span></span><span class="chev" aria-hidden="true">›</span></button>`).join('');
  const soon = (st?.soonItems ?? []).slice().sort((a, b) => (daysLeft(a.expiry) ?? 0) - (daysLeft(b.expiry) ?? 0)).slice(0, 5);
  el.innerHTML = `${rings}
    <p class="sec-h">${esc(t?.mainName ?? 'Abendessen')}</p>${hero}${others}
    ${soon.length ? `<p class="sec-h"><span>Bald ablaufend</span><button type="button" class="head-link" data-go="pantry-soon">Alle ›</button></p>
      <ul class="list">${soon.map(i => `<li class="tap" data-item="${i.id}"><span class="it-ico" aria-hidden="true">${iconFor(i.name, i.category)}</span><div class="main"><div class="name">${esc(i.name)}</div>
        <div class="meta">${esc(+(+i.qty).toFixed(2))} ${esc(i.unit)}${i.size ? ' · ' + esc(i.size) : ''}</div></div>${expiryBadge(daysLeft(i.expiry), !!i.frozenAt)}</li>`).join('')}</ul>` : ''}`;
}
$('#tab-today').addEventListener('click', async e => {
  const d = e.target.closest('[data-today-dish]'); if (d) return openDayDish(+d.dataset.todayDish);
  const it = e.target.closest('[data-item]'); if (it) { const x = (await store.listItems()).find(i => i.id === it.dataset.item); if (x) openItemView(x); return; }
});
document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]'); if (!g) return;
  const to = g.dataset.go;
  if (to === 'pantry-soon') { pantrySeg = 'soon'; $('#filter-loc').value = ''; return showTab('pantry'); }
  showTab(to);
});
document.addEventListener('pantry:changed', () => { if (curTab === 'today') renderToday(); });
document.addEventListener('plan:rendered', () => { if (curTab === 'today') renderToday(); });
document.addEventListener('shared:changed', e => { if (curTab === 'today' && ['speisekammer.plan', 'speisekammer.recipes'].includes(e.detail?.key)) renderToday(); updateBadge(); });

// ---------- Mehr (v79, Entwurf 13) ----------
const themeNow = () => localStorage.getItem(THEME_KEY) || 'auto';
const isDark = () => themeNow() === 'dark' || (themeNow() === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
async function renderMore() {
  const s = getSettings(), el = $('#tab-more');
  setHead('more', {});
  const n = +s.householdSize || 0, prefs = (s.prefs ?? []).map(p => PREFS.find(x => x[0] === p)?.[1]).filter(Boolean);
  const me = s.myName, wk = [0, 1, 2, 3, 4, 5, 6].map(k => { const d = new Date(); d.setDate(d.getDate() + k); return shiftOf(me, isoLocal(d)); }).filter(c => c && c !== 'X');
  const calSub = !s.shiftsOn ? 'Schichten eintragen, der Plan richtet sich danach' : wk.length ? `${me || 'Ich'}: ${[...new Set(wk)].map(c => SHIFTS[c].label + 'dienst').join(', ')} in den nächsten 7 Tagen` : `${me || 'Ich'}: keine Schicht in den nächsten 7 Tagen`;
  const mm = mainMeal(s), remindAt = s.dinnerAuto ? `Automatisch vor ${s.dinnerAt} Uhr (nach Zubereitungszeit)` : `Täglich um ${s.dinnerTime} Uhr`;
  const ym = ymOf(new Date()), mName = new Date().toLocaleDateString('de-DE', { month: 'long' });
  let spent = null; try { spent = monthReport(await store.listLog(), ym, await store.getAliases()).spent; } catch { /* egal */ }
  const row = (go, ico, bg, title, sub) => `<li><button type="button" class="nav-row" data-go="${go}"><span class="it-ico" style="background:${bg}" aria-hidden="true">${ico}</span>
    <span class="main"><span class="name">${esc(title)}</span>${sub ? `<span class="meta">${esc(sub)}</span>` : ''}</span><span class="chev" aria-hidden="true">›</span></button></li>`;
  const tint = c => `color-mix(in srgb, ${c} 18%, var(--cell))`;
  el.innerHTML = `<p class="sec-h">Haushalt</p><ul class="list">${row('kitchen', '👫', tint('var(--blue)'), hhName() || 'Unser Haushalt', [n ? `${n} ${n === 1 ? 'Person' : 'Personen'}` : '', ...prefs].filter(Boolean).join(' · ') || 'Personen, Vorlieben, Geräte')}</ul>
    <p class="sec-h">Planung</p><ul class="list">${row('cal', '📅', tint('var(--red)'), 'Kalender und Dienstplan', calSub)}${row('import', '🔗', tint('var(--orange)'), 'Rezept importieren', 'Per Link, mit Vorschau')}${row('scan', '🧾', tint('var(--green)'), 'Kassenbon scannen', 'Foto, KI oder Text einfügen')}</ul>
    <p class="sec-h">Darstellung</p><ul class="list"><li class="switch-row"><label class="main"><span>Dunkler Modus${themeNow() === 'auto' ? '<br><small class="muted">Folgt gerade dem iPhone</small>' : ''}</span>
      <input type="checkbox" role="switch" class="switch" id="more-dark" ${isDark() ? 'checked' : ''}></label></li>
      ${themeNow() !== 'auto' ? '<li><button type="button" class="row-btn" id="more-auto">Wieder wie das iPhone (automatisch)</button></li>' : ''}</ul>
    <p class="sec-h">Erinnerungen</p><ul class="list"><li class="switch-row"><label class="main"><span>${esc(mm.name)}<br><small class="muted">${esc(remindAt)}</small></span>
      <input type="checkbox" role="switch" class="switch" id="more-remind" ${s.remindDinner ? 'checked' : ''}></label></li></ul>
    <p class="sec-h">Auswertung</p><ul class="list">${row('log', '📊', tint('var(--green)'), `Monatsbilanz ${mName}`, spent != null ? `${eur(spent)} ausgegeben · Pfand extra` : 'Ausgaben, Verlust, Verlauf')}</ul>
    <p class="sec-h">Einstellungen</p><ul class="list">${row('kitchen', '⚙️', 'var(--fill)', 'Alle Einstellungen', 'Anzeige, Mahlzeiten, Alexa, KI, Budget …')}</ul>
    <p class="more-foot">Speisekammer · Version v79</p>`;
}
$('#tab-more').addEventListener('change', e => {
  if (e.target.id === 'more-dark') { localStorage.setItem(THEME_KEY, e.target.checked ? 'dark' : 'light'); applyTheme(); renderMore(); }
  if (e.target.id === 'more-remind') { const sw = document.querySelector('#settings-remind [data-k="remindDinner"]'); if (sw && sw.checked !== e.target.checked) sw.click(); else { setSetting('remindDinner', e.target.checked); renderSettings(); } renderMore(); }
});
$('#tab-more').addEventListener('click', e => { if (e.target.id === 'more-auto') { localStorage.removeItem(THEME_KEY); applyTheme(); renderMore(); } });

// ---------- Rezept importieren (v79, Entwurf 18/19) ----------
let impPrev = null, impMode = 'link';
function renderImport() {
  setHead('import', { pre: 'Neues Gericht', title: 'Rezept importieren' });
  const el = $('#tab-import'), r = impPrev;
  const host = (() => { try { return r?.url ? new URL(r.url).hostname.replace(/^www\./, '') : ''; } catch { return ''; } })();
  el.innerHTML = `<p class="lead">Füge den Link einer Rezeptseite ein. Zutaten und Schritte werden übernommen.</p>
    <div class="seg"><button type="button" data-imp-mode="link" class="${impMode === 'link' ? 'active' : ''}">Link</button><button type="button" data-imp-mode="text" class="${impMode === 'text' ? 'active' : ''}">Text einfügen</button></div>
    ${impMode === 'link' ? `<label class="url-field"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>
      <input id="imp-url" type="url" inputmode="url" placeholder="https://…" autocomplete="off" aria-label="Link zur Rezeptseite" value="${esc(r?.url ?? '')}"></label>`
      : `<textarea id="imp-text" rows="7" placeholder="Titel, Zutaten und Zubereitung (von der Webseite kopiert)" aria-label="Rezepttext"></textarea>`}
    <div class="btn-row"><button type="button" id="imp-photo" class="ai-only">Foto (KI)</button><button type="button" class="primary" id="imp-load">Vorschau laden</button></div>
    <p class="tiny muted" id="imp-msg">${impMode === 'link' && store.mode !== 'supabase' ? 'Der Import per Link braucht die gemeinsame Datenbank (das Handy darf fremde Seiten nicht direkt lesen). Hier geht „Text einfügen“.' : ''}</p>
    ${r ? `<p class="sec-h">Vorschau</p>
      <div class="hero-card prev"><span class="hero-img" style="--hue:#5bbf72"><span class="hero-big" aria-hidden="true">🥘</span></span>
        <span class="hero-body"><span class="hero-title">${esc(r.title)}</span><span class="hero-meta">${esc([r.min && `${r.min} Min`, r.kcal && `${r.kcal} kcal`, r.servings && `${r.servings} Portionen`].filter(Boolean).join(' · '))}</span></span></div>
      ${host ? `<p class="tiny muted">Quelle: ${esc(host)}</p>` : ''}
      <ul class="list dish-ing">${(r.need ?? []).map(n => `<li><div class="main"><div class="name">${esc(n[1])}</div>${n[2] ? `<div class="meta">${esc(n[2])}</div>` : ''}</div>${pantryHas(n[0]) ? '<span class="dish-st ok">✓ Im Vorrat</span>' : '<span class="dish-st miss">Fehlt</span>'}</li>`).join('') || '<li class="muted">Keine Zutaten erkannt.</li>'}</ul>
      ${r.steps?.length ? `<p class="tiny muted">${r.steps.length} Schritte erkannt.</p>` : ''}
      <div class="btn-row"><button type="button" id="imp-edit">Bearbeiten</button><button type="button" class="primary" id="imp-plan">In den Plan</button></div>
      <button type="button" class="wide-btn" id="imp-store">In den Rezeptspeicher</button>
      <button type="button" class="wide-btn" id="imp-shop">Fehlendes auf die Einkaufsliste</button>` : ''}`;
}
$('#tab-import').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.impMode) { impMode = b.dataset.impMode; return renderImport(); }
  const msg = t => { const m = $('#imp-msg'); if (m) m.textContent = t; };
  if (b.id === 'imp-load') {
    if (impMode === 'text') { const p = parseRecipeText($('#imp-text').value); if (!p) return msg('Kein Rezept erkannt. Bitte Titel, Zutaten und Zubereitung einfügen.'); impPrev = recipeFromParts(p); renderImport(); return $('#tab-import .sec-h')?.scrollIntoView({ behavior: 'smooth' }); }
    const url = $('#imp-url').value.trim(); if (!/^https?:\/\//i.test(url)) return msg('Bitte einen Link einfügen, der mit https:// beginnt.');
    if (!store.importRecipe) return msg('Der Import per Link braucht die gemeinsame Datenbank. Bitte „Text einfügen“ nutzen: auf der Rezeptseite alles markieren, kopieren und hier einfügen.');
    b.disabled = true; msg('Rezept wird geladen …');
    try { impPrev = recipeFromParts({ ...(await store.importRecipe(url)), url }); renderImport(); }
    catch (err) { b.disabled = false; msg('Import hat nicht geklappt: ' + shortErr(err.message) + ' Tipp: „Text einfügen“.'); }
    return;
  }
  if (b.id === 'imp-photo') { const parts = await aiRecipePhoto(); if (parts) { impPrev = recipeFromParts(parts); renderImport(); } return; }
  if (!impPrev) return;
  if (b.id === 'imp-plan' || b.id === 'imp-store') { saveImported(impPrev, b.id === 'imp-plan' ? 'plan' : 'store'); impPrev = null; return showTab('plan'); }
  if (b.id === 'imp-edit') { editImported(impPrev); return; }
  if (b.id === 'imp-shop') { const add = (impPrev.need ?? []).filter(n => !pantryHas(n[0])).map(n => n[1]).filter(n => addShop(n)); toast(add.length ? `${add.length} ${add.length === 1 ? 'Zutat steht' : 'Zutaten stehen'} auf der Einkaufsliste` : 'Steht schon alles auf der Liste'); }
});

updateBadge();
start().catch(e => { showGate('email'); gateMsg('Fehler beim Start: ' + e.message); });
// Ausschluss-Knopf in Einkaufs-Tipps (z. B. Grapefruit): wirkt nur durch eigenen Tipp
document.addEventListener('click', e => {
  const ex = e.target.closest('#shop-list [data-excl]'); if (!ex) return;
  toggleExclude(ex.dataset.excl, ex.dataset.exclLabel, ex.dataset.exclFrom); renderShop();
});
$('#onb-restart')?.addEventListener('click', () => window.__startOnboarding?.());
