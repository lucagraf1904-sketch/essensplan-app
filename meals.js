// Mahlzeiten pro Tag frei einstellbar (Luca 2.12.): Anzahl 1–4, je Mahlzeit Name, Zeit, kalt/warm, Planung, eigene Ideen.
// Haushaltseinstellung (der Plan ist gemeinsam): `mealCount` und `meals` (Liste, passend zur Anzahl, sonst Voreinstellung).
// Genau eine Mahlzeit ist die Hauptmahlzeit (mode 'dish'): nur sie bekommt ein geplantes Gericht, Erinnerung und „Gekocht“.
// Die anderen zeigen Ideen (mode 'idea') oder nichts (mode 'none'). Die Zeit der Hauptmahlzeit ist immer `dinnerAt`.
import { getSettings } from './settings.js';

export const ORD = ['Erste', 'Zweite', 'Dritte', 'Vierte'];
// Voreinstellung für zwei Mahlzeiten = bisherige Festwerte (kalt 11–12:30, warm 17–18)
export const DEFAULT_MEALS = {
  1: [{ from: '17:00', to: '18:00', warm: true, mode: 'dish' }],
  2: [{ from: '11:00', to: '12:30', warm: false, mode: 'idea' }, { from: '17:00', to: '18:00', warm: true, mode: 'dish' }],
  3: [{ from: '08:00', to: '09:00', warm: false, mode: 'idea' }, { from: '12:30', to: '13:30', warm: false, mode: 'idea' }, { from: '18:00', to: '19:00', warm: true, mode: 'dish' }],
  4: [{ from: '08:00', to: '09:00', warm: false, mode: 'idea' }, { from: '12:30', to: '13:30', warm: false, mode: 'idea' }, { from: '15:30', to: '16:00', warm: false, mode: 'none' }, { from: '18:30', to: '19:30', warm: true, mode: 'dish' }],
};
const hm = s => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
const toHM = m => `${String(Math.floor(((m % 1440) + 1440) % 1440 / 60)).padStart(2, '0')}:${String(((m % 60) + 60) % 60).padStart(2, '0')}`;
export const mealCountOf = s => Math.min(4, Math.max(1, +s.mealCount || 2));

// Fertige Liste: [{ key, idx, name, from, to, warm, mode, ideas, main }]
export function getMeals(s = getSettings()) {
  const n = mealCountOf(s), defs = DEFAULT_MEALS[n];
  const cfg = Array.isArray(s.meals) && s.meals.length === n ? s.meals : [];
  let list = defs.map((d, i) => ({ ...d, ...(cfg[i] ?? {}), key: 'm' + (i + 1), idx: i }));
  let main = list.findIndex(m => m.mode === 'dish');
  if (main < 0) main = n - 1;
  list = list.map((m, i) => {
    const base = { ...m, main: i === main, mode: i === main ? 'dish' : (m.mode === 'none' ? 'none' : 'idea') };
    base.name = String(m.name ?? '').trim() || (n === 1 ? 'Mahlzeit' : `${ORD[i]} Mahlzeit`);
    if (i === main && s.dinnerAt) base.from = s.dinnerAt; // eine Quelle für die Zeit der Hauptmahlzeit
    return base;
  });
  return list;
}
export const mainMeal = s => getMeals(s).find(m => m.main);
// Meldung „Was wurde gegessen?“: erste Mahlzeit vor der Hauptmahlzeit und die Hauptmahlzeit
export const firstMeal = s => { const l = getMeals(s); return l.length > 1 && !l[0].main ? l[0] : null; };
// Zeit der Nachfrage: eingestellte Zeit, sonst Ende der Mahlzeit + 15 (erste) bzw. + 30 Minuten (Haupt)
export const eatenTime = (s, kind) => {
  const set = kind === 'bf' ? s.eatenBfTime : s.eatenDinTime;
  if (set) return set;
  const m = kind === 'bf' ? firstMeal(s) : mainMeal(s);
  return m ? toHM(hm(m.to) + (kind === 'bf' ? 15 : 30)) : (kind === 'bf' ? '12:45' : '18:30');
};
