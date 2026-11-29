// Tests der reinen Rechenfunktionen: node --test tests/budget
import test from 'node:test';
import assert from 'node:assert/strict';
import { transferFlow, potForecast, potRateSuggestion, accountBalance, accountPending, accountEffect, etfValue, etfGain, isValidIsin, inScope, defaultOwner, sumsToTx, byAccount, pantryDone, potBalances, potPlan, monthsUntil, groupPantry, similarTx, parseAmount, addMonths, nthDue, occurrences, bookDueLocal, monthSummary, noticeInfo, budgetLevel, toCsv, nextFrom, monthlyCents, isIso, matches } from '../../budget/logic.js';
import { rank, chunkPages, selectExcerpts, queryTerms } from '../../budget/retrieval.js';

test('Beträge lesen', () => {
  const cases = { '12,50': 1250, '12.5': 1250, '1.234,56': 123456, '1,234.56': 123456, '1234': 123400, '1.234': 123400, '0,99 €': 99, ' 7 ': 700, '+3,1': 310, ',5': 50 };
  for (const [k, v] of Object.entries(cases)) assert.equal(parseAmount(k), v, k);
  for (const bad of ['', 'abc', '12,345', '-5', '1,2,3', '12.345,6.7', '.', '1e5']) assert.equal(parseAmount(bad), null, bad);
});

test('Monate addieren schneidet am Monatsende ab (wie Postgres)', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(addMonths('2026-01-31', 2), '2026-03-31');
  assert.equal(addMonths('2026-12-15', 1), '2027-01-15');
  assert.equal(addMonths('2026-03-31', -1), '2026-02-28');
  assert.equal(addMonths('2026-01-10', -13), '2024-12-10');
});

test('Fälligkeiten vom Start aus, nicht verkettet (31. bleibt 31.)', () => {
  assert.deepEqual([0, 1, 2, 3].map(n => nthDue('2026-01-31', 'monthly', n)), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  assert.equal(nthDue('2026-11-30', 'quarterly', 1), '2027-02-28');
  assert.equal(nthDue('2024-02-29', 'yearly', 1), '2025-02-28');
  assert.equal(nthDue('2026-11-24', 'weekly', 2), '2026-12-08');
  assert.equal(nextFrom('2026-01-15', 'monthly', '2026-11-24'), '2026-12-15');
});

test('Fixkosten buchen: alle verpassten Termine, keine doppelten', () => {
  const r = { id: 'r1', name: 'Miete', amount: 90000, kind: 'expense', category: 'wo-miete', freq: 'monthly', startDate: '2026-09-01', nextDue: '2026-09-01', n: 0, endDate: null, active: true };
  const keys = new Set(['r1|2026-10-01']);
  const out = bookDueLocal([r], '2026-11-24', keys);
  assert.deepEqual(out.map(t => t.date), ['2026-09-01', '2026-11-01']);
  assert.equal(r.nextDue, '2026-12-01'); assert.equal(r.n, 3);
  assert.equal(bookDueLocal([r], '2026-11-24', keys).length, 0);
});

test('Fixkosten mit Enddatum werden beendet', () => {
  const r = { id: 'r2', name: 'Kredit', amount: 10000, kind: 'expense', category: 'fi-kredit', freq: 'monthly', startDate: '2026-09-15', nextDue: '2026-09-15', n: 0, endDate: '2026-10-15', active: true };
  assert.equal(bookDueLocal([r], '2026-11-24').length, 2);
  assert.equal(r.active, false);
  assert.deepEqual(occurrences(r, '2026-01-01', '2027-12-31'), []);
});

test('Monatsübersicht: frei = Einnahmen − Ausgaben − offene Fixkosten', () => {
  const tx = [
    { date: '2026-11-01', amount: 250000, kind: 'income', category: 'ei-gehalt' },
    { date: '2026-11-01', amount: 90000, kind: 'expense', category: 'wo-miete', recurringId: 'r1' },
    { date: '2026-11-10', amount: 5000, kind: 'expense', category: 'mo-sprit' },
    { date: '2026-10-31', amount: 99999, kind: 'expense', category: 'mo-sprit' },
  ];
  const rec = [{ id: 's', amount: 1399, kind: 'expense', category: 'ab-streaming', freq: 'monthly', startDate: '2026-11-28', nextDue: '2026-11-28', n: 0, active: true }];
  const g = id => ({ 'wo-miete': 'wohnen', 'mo-sprit': 'mobilitaet', 'ab-streaming': 'abos', 'ei-gehalt': 'einkommen' })[id];
  const s = monthSummary({ tx, recurring: rec, key: '2026-11', today: '2026-11-24', groupOf: g });
  assert.equal(s.income, 250000); assert.equal(s.expense, 95000); assert.equal(s.pendingExpense, 1399);
  assert.equal(s.free, 250000 - 95000 - 1399); assert.equal(s.daysLeft, 7); assert.equal(s.fixedBooked, 90000);
  assert.equal(s.perDay, Math.floor(s.free / 7));
  assert.deepEqual(s.byGroup, { wohnen: 90000, mobilitaet: 5000 });
  const dec = monthSummary({ tx, recurring: rec, key: '2026-12', today: '2026-11-24', groupOf: g });
  assert.equal(dec.pendingExpense, 1399); assert.equal(dec.daysLeft, null);
});

test('Kündigungsfrist und Vertragsverlängerung', () => {
  assert.deepEqual(noticeInfo('2026-12-31', 1, '2026-11-24'), { end: '2026-12-31', deadline: '2026-11-30', daysLeft: 6, missed: false });
  const late = noticeInfo('2026-12-31', 3, '2026-11-24'); // Frist 30.09. verpasst → nächstes Jahr
  assert.equal(late.deadline, '2027-09-30'); assert.equal(late.missed, true);
  assert.equal(noticeInfo('2024-01-01', 1, '2026-11-24').deadline, '2026-12-01');
  assert.equal(noticeInfo(null, 1, '2026-11-24'), null);
  assert.equal(noticeInfo('2026-12-31', null, '2026-11-24'), null);
});

test('Budget-Ampel und Monatsanteil', () => {
  assert.equal(budgetLevel(8000, 10000).level, 'ok');
  assert.equal(budgetLevel(8500, 10000).level, 'warn');
  assert.equal(budgetLevel(10001, 10000).level, 'over');
  assert.equal(monthlyCents({ amount: 48600, freq: 'yearly' }), 4050);
  assert.equal(monthlyCents({ amount: 1000, freq: 'weekly' }), 4333);
});

test('CSV: Semikolon, Komma, Schutz vor Formeln', () => {
  const csv = toCsv([{ date: '2026-11-02', amount: 1250, kind: 'expense', category: 'x', note: '=HYPERLINK("x")', source: 'manual' }], () => 'Kat; A');
  assert.ok(csv.startsWith('﻿Datum;Art'));
  assert.ok(csv.includes('02.11.2026;Ausgabe;"Kat; A";-12,50;"\'=HYPERLINK(""x"")";von Hand'));
});

test('Datum prüfen und Suche', () => {
  assert.ok(isIso('2026-02-28')); assert.ok(!isIso('2026-02-30')); assert.ok(!isIso('24.11.2026'));
  assert.ok(matches('Café Müller', 'cafe muller')); assert.ok(matches('Straße', 'strasse')); assert.ok(!matches('Aral', 'shell'));
});

const POLICY = [
  'Versicherungsschein Kfz. Vollkasko 300 EUR Selbstbeteiligung, Teilkasko 150 EUR Selbstbeteiligung. Schutzbrief nicht vereinbart.',
  'A.2.2.5 Glasbruch: Versichert sind Bruchschäden an der Verglasung. A.2.2.6 Tierbiss: Schäden an Kabeln durch Tierbiss, z. B. Marderbiss. Folgeschäden bis 3.000 EUR.',
  'A.2.4 Geltungsbereich: Versicherungsschutz besteht in den geografischen Grenzen Europas. A.2.9 Nicht versichert sind Schäden durch Rennen.',
];
test('Policen-Suche findet die richtige Seite', () => {
  const chunks = chunkPages(POLICY, { policyId: 'p', policy: 'Auto' });
  assert.equal(rank(chunks, 'Ist Marderbiss abgedeckt?')[0].page, 2);
  assert.equal(rank(chunks, 'Bin ich im Urlaub in Spanien versichert?')[0].page, 3);
  assert.equal(rank(chunks, 'Was zahle ich bei einer kaputten Scheibe?')[0].page, 2);
  assert.equal(rank(chunks, 'Wie hoch ist mein Selbstbehalt?')[0].page, 1);
  assert.equal(rank(chunks, 'versichert police').length, 0); // nur Füllwörter
  assert.ok(queryTerms('Fahrräder geklaut').has('fahrrad'));
});
test('Auszüge: Versicherungsschein immer dabei, Grenze eingehalten', () => {
  const { excerpts } = selectExcerpts([{ id: 'p', name: 'Auto', pages: POLICY }], 'Marder', { maxChars: 400 });
  assert.equal(excerpts[0].page, 1); assert.ok(excerpts[0].cover);
  assert.ok(excerpts.some(x => x.page === 2));
  assert.ok(excerpts.reduce((a, x) => a + x.text.length, 0) <= 400);
  const long = chunkPages(['x'.repeat(5000)], {});
  assert.ok(long.every(c => c.text.length <= 1440));
});

test('Sparen mindert „frei“, ist aber keine Ausgabe', () => {
  const tx = [
    { date: '2026-11-01', amount: 200000, kind: 'income', category: 'ei-gehalt' },
    { date: '2026-11-02', amount: 50000, kind: 'expense', category: 'wo-miete' },
    { date: '2026-11-03', amount: 10000, kind: 'save', category: 'fi-sparen', potId: 'p' },
    { date: '2026-11-04', amount: 3000, kind: 'unsave', category: 'fi-sparen', potId: 'p' },
  ];
  const rec = [{ id: 'r', amount: 5000, kind: 'save', category: 'fi-sparen', freq: 'monthly', startDate: '2026-11-28', nextDue: '2026-11-28', n: 0, active: true, potId: 'p' }];
  const s = monthSummary({ tx, recurring: rec, key: '2026-11', today: '2026-11-24', groupOf: () => 'x' });
  assert.equal(s.expense, 50000); assert.equal(s.saved, 10000); assert.equal(s.unsaved, 3000); assert.equal(s.pendingSave, 5000);
  assert.equal(s.free, 200000 - 50000 - 10000 + 3000 - 5000);
  assert.deepEqual(Object.keys(s.byGroup), ['x']);
});

test('Spartopf: Stand und Ziel', () => {
  const b = potBalances([{ id: 'p', startBalance: 20000 }], [{ potId: 'p', kind: 'save', amount: 5000 }, { potId: 'p', kind: 'unsave', amount: 1000 }, { potId: 'q', kind: 'save', amount: 999 }]);
  assert.equal(b.get('p'), 24000); assert.equal(b.has('q'), false);
  assert.equal(monthsUntil('2026-11-24', '2027-08-01'), 9);   // Dez … Aug
  assert.equal(monthsUntil('2026-11-24', '2026-11-30'), 1);
  assert.equal(monthsUntil('2026-11-24', '2026-10-01'), 0);
  const plan = potPlan({ goal: 150000, targetDate: '2027-08-01' }, 24000, 10000, '2026-11-24');
  assert.equal(plan.missing, 126000); assert.equal(plan.need, 14000); assert.equal(plan.status, 'behind'); assert.equal(plan.etaMonths, 13);
  assert.equal(potPlan({ goal: 1000 }, 1500, 0, '2026-11-24').status, 'done');
  assert.equal(potPlan({ goal: null }, 0, 0, '2026-11-24').hasGoal, false);
});

test('Speisekammer-Einkäufe: Artikel zu Einkäufen bündeln, Doppelbuchung erkennen', () => {
  const rows = [
    { id: 'a', name: 'Milch', price: 119, at: '2026-11-20T10:00:00Z', by: 'u1' },
    { id: 'b', name: 'Brot', price: 249, at: '2026-11-20T10:00:30Z', by: 'u1' },
    { id: 'c', name: 'Käse', price: 399, at: '2026-11-20T10:02:00Z', by: 'u1' },
    { id: 'd', name: 'Äpfel', price: 299, at: '2026-11-20T10:02:10Z', by: 'u2' },
    { id: 'e', name: 'Wein', price: 599, at: '2026-11-20T18:00:00Z', by: 'u1' },
    { id: 'f', name: 'Ohne Preis', price: null, at: '2026-11-20T18:00:01Z', by: 'u1' },
    { id: 'g', name: 'Spülmittel', price: 199, at: '2026-11-20T18:00:20Z', by: 'u1', category: 'Haushalt' },
  ];
  const g = groupPantry(rows);
  assert.deepEqual(g.map(x => [x.key, x.amount, x.items.length]), [['sk:a', 767, 3], ['sk:d', 299, 1], ['sk:e', 798, 2]]);
  assert.deepEqual(g[2].parts, { 'lm-supermarkt': 599, 'hh-waren': 199 });
  // Bon wird gerade noch gespeichert: Einkauf erst nach 3 Minuten Ruhe vorschlagen
  assert.equal(groupPantry(rows, 3, { now: new Date('2026-11-20T18:02:00Z') }).length, 2);
  assert.equal(groupPantry(rows, 3, { now: new Date('2026-11-20T18:04:00Z') }).length, 3);
  // Einkauf, der vor dem Stichtag beginnt, taucht nicht mit neuem Schlüssel wieder auf
  assert.deepEqual(groupPantry(rows, 3, { since: '2026-11-20T10:01:00Z' }).map(x => x.key), ['sk:d', 'sk:e']);
  assert.ok(pantryDone('sk:a', ['sk:a:lm-supermarkt'])); assert.ok(!pantryDone('sk:a', ['sk:ab:x']));
  const tx = [{ kind: 'expense', date: g[0].date, category: 'lm-supermarkt', amount: 780 }];
  assert.ok(similarTx(tx, g[0], () => 'lebensmittel'));
  assert.equal(similarTx(tx, g[1], () => 'lebensmittel'), null); // 2,99 € ist nicht ähnlich zu 7,80 €
});

test('Personen: Ansicht, Vorgabe privat/gemeinsam, Summen, Konten', () => {
  assert.ok(inScope(null, 'shared', 'me')); assert.ok(!inScope('me', 'shared', 'me'));
  assert.ok(inScope('me', 'mine', 'me')); assert.ok(!inScope(null, 'mine', 'me'));
  assert.ok(inScope('lea', 'lea', 'me')); assert.ok(inScope('lea', 'all', 'me'));
  const joint = { owner: null }, mineAcc = { owner: 'me' }, leaAcc = { owner: 'lea' };
  assert.equal(defaultOwner(joint, 'me', true), null);
  assert.equal(defaultOwner(mineAcc, 'me', true), 'me'); assert.equal(defaultOwner(mineAcc, 'me', false), null);
  assert.equal(defaultOwner(leaAcc, 'me', true), null);
  assert.equal(defaultOwner(null, 'me', true), 'me');
  const tx = sumsToTx([{ owner: 'lea', area: 'tx', month: '2026-11', kind: 'expense', category: 'kl-kleidung', total: 6000 }, { owner: 'lea', area: 'potbal', total: 9 }]);
  assert.equal(tx.length, 1); assert.equal(tx[0].date, '2026-11-01'); assert.ok(tx[0].synthetic);
  const acc = byAccount([{ date: '2026-11-02', amount: 100, kind: 'expense', accountId: 'a' }, { date: '2026-11-03', amount: 50, kind: 'save', accountId: 'a' },
    { date: '2026-11-03', amount: 70, kind: 'expense' }, { date: '2026-11-03', amount: 999, kind: 'income', accountId: 'a' }, ...tx], '2026-11-01', '2026-11-30');
  assert.equal(acc.get('a'), 150); assert.equal(acc.get(''), 70); assert.equal(acc.size, 2);
});

test('ETF: Gewinn/Verlust und ISIN-Prüfung', () => {
  assert.deepEqual(etfGain(320000, 410000), { gain: 90000, pct: 28.125 });
  assert.equal(etfGain(100000, 90000).gain, -10000);
  assert.equal(etfGain(0, 5000).pct, null);
  assert.equal(etfGain(1000, null), null);
  assert.ok(isValidIsin('IE00B4L5Y983')); assert.ok(isValidIsin('ie00b4l5y983'));
  assert.ok(isValidIsin('US0378331005'));
  assert.ok(!isValidIsin('IE00B4L5Y984')); assert.ok(!isValidIsin('DE123')); assert.ok(!isValidIsin(''));
});

test('ETF: Wert wird mit Bewegungen nach dem letzten Eintrag fortgeschrieben', () => {
  const p = { id: 'e', marketValue: 410000, marketValueAt: '2026-11-01' };
  const moves = [{ potId: 'e', date: '2026-11-01', kind: 'save', amount: 15000 }, { potId: 'e', date: '2026-11-10', kind: 'unsave', amount: 100000 }, { potId: 'e', date: '2026-11-20', kind: 'save', amount: 15000 }, { potId: 'x', date: '2026-11-20', kind: 'save', amount: 999 }];
  assert.deepEqual(etfValue(p, moves), { value: 325000, estimated: true });
  assert.deepEqual(etfValue(p, []), { value: 410000, estimated: false });
  assert.deepEqual(etfValue({ id: 'e', marketValue: null }, moves), { value: null, estimated: false });
});

const WORK = [
  'Arbeitsvertrag zwischen Muster GmbH und Max Muster. § 1 Beginn: 01.03.2025. Die ersten sechs Monate gelten als Probezeit.',
  '§ 4 Vergütung: Das Bruttomonatsgehalt beträgt 3.800 EUR. Mit der Vergütung sind bis zu 10 Überstunden im Monat abgegolten. § 5 Arbeitszeit: Die regelmäßige Wochenarbeitszeit beträgt 40 Stunden.',
  '§ 7 Urlaub: Der Arbeitnehmer hat Anspruch auf 30 Arbeitstage Erholungsurlaub im Kalenderjahr. § 9 Kündigung: Nach der Probezeit gilt die gesetzliche Kündigungsfrist. § 10 Sonderzahlung: Eine Weihnachtsgratifikation wird freiwillig gezahlt.',
];
test('Arbeitsvertrag: Suche findet Urlaub, Überstunden, Sonderzahlung', () => {
  const chunks = chunkPages(WORK, { policyId: 'w', policy: 'Arbeitsvertrag' });
  assert.equal(rank(chunks, 'Wie viele Urlaubstage habe ich?')[0].page, 3);
  assert.equal(rank(chunks, 'Sind Überstunden mit dem Gehalt abgegolten?')[0].page, 2);
  assert.equal(rank(chunks, 'Gibt es Weihnachtsgeld?')[0].page, 3);
  assert.equal(rank(chunks, 'Wie lange ist die Probezeit?')[0].page, 1);
  assert.equal(rank(chunks, 'Wie viele Stunden muss ich arbeiten?')[0].page, 2);
});

test('Spartopf bezahlt Fixkosten: Prognose mit Sparraten, Vorschlag je Rhythmus', () => {
  // 300 € drin, 50 € am 1. jedes Monats, Kfz 486 € am 1.1.: Dez 350, Jan 400 → fehlen 86 €
  const deposits = ['2026-12-01', '2027-01-01'].map(date => ({ date, amount: 5000 }));
  const f = potForecast({ balance: 30000, deposits, dues: [{ date: '2027-01-01', amount: 48600, name: 'Kfz' }] });
  assert.equal(f.ok, false); assert.equal(f.missing, 8600); assert.equal(f.name, 'Kfz'); assert.equal(f.date, '2027-01-01');
  // Sparrate am selben Tag kommt vor der Zahlung
  const g = potForecast({ balance: 43600, deposits, dues: [{ date: '2027-01-01', amount: 48600, name: 'Kfz' }] });
  assert.equal(g.ok, true); assert.equal(g.next.name, 'Kfz'); assert.equal(g.end, 5000);
  // Zahlung vor der Sparrate: reicht nicht
  assert.equal(potForecast({ balance: 0, deposits: [{ date: '2027-01-20', amount: 15000 }], dues: [{ date: '2027-01-05', amount: 15000, name: 'V' }] }).ok, false);
  assert.equal(potForecast({ balance: 0 }).ok, true);
  // Kfz 486 €/Jahr + Rundfunk 55,08 €/Quartal = 40,50 + 18,36 = 58,86 €/Monat
  const recs = [{ amount: 48600, freq: 'yearly' }, { amount: 5508, freq: 'quarterly' }];
  assert.equal(potRateSuggestion(recs, 'monthly'), 5900);
  assert.equal(potRateSuggestion(recs, 'quarterly'), 17700);
  assert.equal(potRateSuggestion(recs, 'yearly'), 70700);
  assert.equal(potRateSuggestion([], 'monthly'), 0);
});

test('Fixkosten aus Spartopf werden ohne Konto gebucht', () => {
  const r = { id: 'k', name: 'Kfz', amount: 48600, kind: 'expense', category: 'vers-kfz', freq: 'yearly', startDate: '2026-01-01', nextDue: '2026-01-01', n: 0, active: true, accountId: 'acc', payPotId: 'pot' };
  const [t] = bookDueLocal([r], '2026-06-01');
  assert.equal(t.accountId, null); assert.equal(t.kind, 'expense');
  const [u] = bookDueLocal([{ ...r, payPotId: null, nextDue: '2026-01-01', n: 0 }], '2026-06-01');
  assert.equal(u.accountId, 'acc');
});

test('Umbuchung: keine Ausgabe, keine Einnahme; Kontostand rechnet alles nach dem Eintrag', () => {
  const g = () => 'x';
  const tx = [{ date: '2026-11-10', amount: 30000, kind: 'transfer', accountId: 'a', toAccountId: 'j', category: 'umbuchung' },
    { date: '2026-11-10', amount: 5000, kind: 'expense', accountId: 'j', category: 'lm' }];
  const s = monthSummary({ tx, recurring: [{ id: 'd', kind: 'transfer', amount: 80000, freq: 'monthly', startDate: '2026-11-28', nextDue: '2026-11-28', n: 0, active: true, accountId: 'a', toAccountId: 'j' }], key: '2026-11', today: '2026-11-15', groupOf: g });
  assert.equal(s.expense, 5000); assert.equal(s.income, 0); assert.equal(s.pendingExpense, 0);
  assert.equal(accountEffect(tx[0], 'a'), -30000); assert.equal(accountEffect(tx[0], 'j'), 30000); assert.equal(accountEffect(tx[1], 'a'), 0);
  const at = new Date(2026, 10, 10, 12, 0).toISOString();
  const all = [
    { date: '2026-11-09', amount: 999, kind: 'expense', accountId: 'a', createdAt: '2026-11-09T08:00:00.000Z' },           // vorher
    { date: '2026-11-10', amount: 100, kind: 'expense', accountId: 'a', createdAt: new Date(2026, 10, 10, 9).toISOString() }, // gleicher Tag, früher erfasst
    { date: '2026-11-10', amount: 200, kind: 'expense', accountId: 'a', createdAt: new Date(2026, 10, 10, 15).toISOString() }, // gleicher Tag, später
    { date: '2026-11-12', amount: 50000, kind: 'income', accountId: 'a' },
    { date: '2026-11-12', amount: 1000, kind: 'save', accountId: 'a', potId: 'p' },
    { date: '2026-11-13', amount: 30000, kind: 'transfer', accountId: 'a', toAccountId: 'j' },
    { date: '2026-11-13', amount: 777, kind: 'expense', accountId: 'a', synthetic: true }];
  assert.equal(accountBalance({ id: 'a', startBalance: 100000, balanceAt: at }, all), 100000 - 200 + 50000 - 1000 - 30000);
  assert.equal(accountBalance({ id: 'a', startBalance: null, balanceAt: null }, all), null);
  // bis Monatsende: Miete −900 vom Konto, Dauerauftrag −800 an j, Kfz aus Spartopf zählt nicht
  const rec = [{ kind: 'expense', amount: 90000, freq: 'monthly', startDate: '2026-11-20', nextDue: '2026-11-20', n: 0, active: true, accountId: 'a' },
    { kind: 'transfer', amount: 80000, freq: 'monthly', startDate: '2026-11-28', nextDue: '2026-11-28', n: 0, active: true, accountId: 'a', toAccountId: 'j' },
    { kind: 'expense', amount: 48600, freq: 'yearly', startDate: '2026-11-25', nextDue: '2026-11-25', n: 0, active: true, accountId: 'a', payPotId: 'p' }];
  assert.equal(accountPending('a', rec, '2026-11-15', '2026-11-30'), -170000);
  assert.equal(accountPending('j', rec, '2026-11-15', '2026-11-30'), 80000);
});

test('Umbuchung zählt bei „Frei“, wenn Geld die Ansicht verlässt oder aufs Sparkonto geht', () => {
  const g = () => 'x';
  // Ansicht „Nur ich“: me = eigenes Konto, j = Gemeinschaftskonto (außerhalb), sp = eigenes Sparkonto
  const mine = id => ({ me: 'free', sp: 'save', j: 'out' })[id] ?? null;
  const shared = id => ({ me: 'out', sp: 'out', j: 'free' })[id] ?? null;
  const all = id => ({ me: 'free', sp: 'save', j: 'free' })[id] ?? null;
  const tx = [{ date: '2026-12-02', amount: 100000, kind: 'income', accountId: 'me', category: 'gehalt' },
    { date: '2026-12-03', amount: 30000, kind: 'transfer', accountId: 'me', toAccountId: 'j' },
    { date: '2026-12-04', amount: 20000, kind: 'transfer', accountId: 'me', toAccountId: 'sp' },
    { date: '2026-12-05', amount: 5000, kind: 'transfer', accountId: 'sp', toAccountId: 'me' },
    { date: '2026-12-06', amount: 7000, kind: 'expense', accountId: 'sp', category: 'lm' }];
  const rec = [{ kind: 'transfer', amount: 10000, freq: 'monthly', startDate: '2026-12-20', nextDue: '2026-12-20', n: 0, active: true, accountId: 'me', toAccountId: 'sp' }];
  assert.equal(transferFlow(tx[1], mine), 'out'); assert.equal(transferFlow(tx[1], shared), 'in'); assert.equal(transferFlow(tx[1], all), null);
  assert.equal(transferFlow(tx[2], mine), 'save'); assert.equal(transferFlow(tx[3], mine), 'unsave');
  const m = monthSummary({ tx, recurring: rec, key: '2026-12', today: '2026-12-10', groupOf: g, flow: mine });
  assert.equal(m.savExpense, 7000); assert.equal(m.savIncome, 0);
  assert.equal(m.transferOut, 30000); assert.equal(m.toSavings, 20000); assert.equal(m.pendingToSavings, 10000); assert.equal(m.fromSavings, 5000 + 7000);
  // 1000 − 300 − 200 + 50 − 70 (Ausgabe) + 70 (vom Sparkonto) − 100 (Dauerauftrag aufs Sparkonto)
  assert.equal(m.free, 100000 - 30000 - 20000 + 5000 - 7000 + 7000 - 10000);
  const sh = monthSummary({ tx, recurring: rec, key: '2026-12', today: '2026-12-10', groupOf: g, flow: shared });
  assert.equal(sh.transferIn, 30000); assert.equal(sh.plannedIncome, 100000 + 30000);
  const al = monthSummary({ tx, recurring: rec, key: '2026-12', today: '2026-12-10', groupOf: g, flow: all });
  assert.equal(al.transferOut + al.transferIn, 0); assert.equal(al.free, m.free + 30000);
  // ohne flow (alte Aufrufe): Umbuchungen neutral
  assert.equal(monthSummary({ tx, recurring: rec, key: '2026-12', today: '2026-12-10', groupOf: g }).free, 100000 - 7000);
});
