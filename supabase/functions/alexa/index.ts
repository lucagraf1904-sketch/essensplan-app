// Supabase Edge Function „alexa“: Endpunkt für den Alexa-Skill „Meine Speisekammer“ (Entwicklermodus, kostenlos).
// Deploy ohne JWT-Prüfung (Verify JWT aus), Alexa schickt keinen Supabase-Schlüssel.
// Secrets: ALEXA_SKILL_ID (Skill-ID aus der Alexa Developer Console, amzn1.ask.skill.…). SUPABASE_URL und
// SUPABASE_SERVICE_ROLE_KEY stellt Supabase bereit.
// Schutz: Skill-ID und Zeitstempel der Anfrage werden geprüft; ohne Koppelung (Code aus der App) tut der Skill nichts.
// NICHT umgesetzt: die vollständige Prüfung der Amazon-Signatur (Zertifikatskette). Für einen privaten Entwicklungs-Skill
// ist das vertretbar, für eine Veröffentlichung wäre sie Pflicht.
// Welche Funktionen aktiv sind, steht in den Haushalts-Einstellungen der App (alexaOn + alexaXxx, Standard: an, wenn alexaOn).
// Daten kommen aus household_data: speisekammer.alexaDigest (Plan für 8 Tage mit Schritten, schreibt die App),
// speisekammer.plan, speisekammer.shopping, speisekammer.hhSettings; Vorrat aus der Tabelle items.
import { createClient } from 'npm:@supabase/supabase-js@2';

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const SKILL = Deno.env.get('ALEXA_SKILL_ID') ?? '';
const TZ = 'Europe/Berlin';
const NONFOOD = ['Badezimmer', 'Geschenke & Deko', 'Elektro & Technik', 'Tierbedarf', 'Büro & Schule', 'Haushalt', 'Pfand'];

type Json = Record<string, any>;
const FEATURE_NAMES: Record<string, string> = {
  alexaToday: 'Heute-Frage', alexaPlanSet: 'Gericht setzen/tauschen', alexaSteps: 'Rezept vorlesen', alexaPantryAsk: 'Vorrat abfragen', alexaPantryChange: 'Vorrat ändern',
  alexaShopping: 'Einkaufsliste', alexaShopSync: 'Abgleich mit der Alexa-Liste', alexaCooked: 'Gekocht-Meldung', alexaTimer: 'Timer',
  alexaReminder: 'Abendessen-Erinnerung', alexaExpiry: 'Ablauf-Ansage',
};

// ---------- Hilfen ----------
function berlin(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const hm = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const toHM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const dur = (m: number) => m >= 60 ? `${Math.floor(m / 60)} Stunde${m >= 120 ? 'n' : ''}${m % 60 ? ' ' + (m % 60) + ' Minuten' : ''}` : `${m} Minuten`;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const clean = (s: unknown) => String(s ?? '').replace(/[<>&]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
const day = (iso: string) => ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'][new Date(iso + 'T12:00:00Z').getUTCDay()];

async function getData(hh: string, key: string) {
  const { data } = await sb.from('household_data').select('value').eq('household_id', hh).eq('key', key).maybeSingle();
  return data?.value ?? null;
}
async function setData(hh: string, key: string, value: unknown) {
  await sb.from('household_data').upsert({ household_id: hh, key, value, updated_at: new Date().toISOString() }, { onConflict: 'household_id,key' });
}

function reply(text: string, o: { end?: boolean; session?: Json; reprompt?: string; card?: Json } = {}) {
  const end = o.end ?? true;
  return Response.json({
    version: '1.0', sessionAttributes: o.session ?? {},
    response: {
      outputSpeech: { type: 'PlainText', text: text.replace(/\.\./g, '.') },
      ...(o.reprompt ? { reprompt: { outputSpeech: { type: 'PlainText', text: o.reprompt } } } : {}),
      ...(o.card ? { card: o.card } : {}),
      shouldEndSession: end && !o.reprompt,
    },
  });
}
const consentCard = (scopes: string[]) => ({ type: 'AskForPermissionsConsent', permissions: scopes });
const slot = (intent: Json, name: string) => { const v = intent?.slots?.[name]?.value; return v ? clean(v) : ''; };

// Alexa-APIs (Timer, Erinnerungen, Listen): Basis-URL und Token stehen in der Anfrage
async function alexaApi(ctx: Json, method: string, path: string, body?: Json) {
  const base = ctx?.System?.apiEndpoint, token = ctx?.System?.apiAccessToken;
  if (!base || !token) return { status: 403, json: null };
  const r = await fetch(base + path, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await r.json(); } catch { /* leere Antwort */ }
  return { status: r.status, json };
}

// ---------- Anfrage ----------
Deno.serve(async req => {
  if (req.method !== 'POST') return new Response('Alexa-Endpunkt', { status: 200 });
  if (!SKILL) return new Response('ALEXA_SKILL_ID fehlt', { status: 500 });
  let body: Json;
  try { body = await req.json(); } catch { return new Response('bad request', { status: 400 }); }
  const appId = body?.session?.application?.applicationId ?? body?.context?.System?.application?.applicationId;
  if (appId !== SKILL) return new Response('forbidden', { status: 403 });
  const ts = Date.parse(body?.request?.timestamp ?? '');
  if (!ts || Math.abs(Date.now() - ts) > 150000) return new Response('stale', { status: 400 });

  const rq = body.request, type = rq.type, ctx = body.context, userId = ctx?.System?.user?.userId ?? body?.session?.user?.userId;
  const sess: Json = body.session?.attributes ?? {};
  if (type === 'SessionEndedRequest') return Response.json({ version: '1.0', response: {} });
  if (!userId) return reply('Ich konnte dein Alexa-Konto nicht erkennen.');

  const intent: Json = rq.intent ?? {};
  const name: string = type === 'LaunchRequest' ? 'Launch' : intent.name;

  // Koppelung
  if (name === 'VerbindenIntent' || (slot(intent, 'code') && name !== 'AMAZON.StopIntent')) return link(userId, slot(intent, 'code'));
  const { data: lk } = await sb.from('alexa_links').select('household_id').eq('user_id', userId).maybeSingle();
  if (!lk) return reply('Dieses Alexa-Konto ist noch nicht mit deiner Speisekammer verbunden. Öffne in der App die Einstellungen, dann Alexa, und tippe auf Code erzeugen. Danach sage: verbinde mit Code, und die vier Ziffern.',
    { end: false, reprompt: 'Sage: verbinde mit Code, und die vier Ziffern aus der App.' });
  const hh: string = lk.household_id;
  const st: Json = (await getData(hh, 'speisekammer.hhSettings')) ?? {};
  if (!st.alexaOn) return reply('Alexa ist in den Einstellungen der Speisekammer ausgeschaltet.');
  const on = (k: string) => st[k] !== false;
  const off = () => reply('Diese Funktion ist in den Einstellungen der Speisekammer ausgeschaltet.');

  // Fragen wie „was gibt es heute zum Essen“ landen manchmal bei den Freitext-Befehlen (Gericht setzen/gegessen). Das ist eine Frage, kein Befehl.
  if (['GerichtSetzenIntent', 'AndersGegessenIntent'].includes(name)) {
    const g = slot(intent, 'gericht').toLowerCase();
    if (/^(was|welche[sn]?|wie)\b/.test(g) || /\b(zu|zum)\s+essen$/.test(g)) return on('alexaToday') ? await today(hh, st, /morgen/.test(g) ? 1 : 0) : off();
  }
  try {
    switch (name) {
      case 'Launch':
        return reply('Meine Speisekammer. Du kannst zum Beispiel fragen: was gibt es heute zu essen, haben wir Milch, was steht auf der Einkaufsliste, oder sagen: lies das Rezept vor.',
          { end: false, reprompt: 'Was möchtest du wissen?' });
      case 'HeuteIntent': case 'MorgenIntent': return on('alexaToday') ? await today(hh, st, name === 'MorgenIntent' ? 1 : 0) : off();
      case 'WocheIntent': return on('alexaToday') ? await weekPlan(hh) : off();
      case 'GerichtSetzenIntent': return on('alexaPlanSet') ? await setDinner(hh, slot(intent, 'gericht'), slot(intent, 'datum')) : off();
      case 'GerichtTauschenIntent': return on('alexaPlanSet') ? await swapDinner(hh, slot(intent, 'datum')) : off();
      case 'AndersGegessenIntent': return on('alexaCooked') ? await ateOther(hh, slot(intent, 'gericht'), slot(intent, 'datum')) : off();
      case 'UebersprungenIntent': return on('alexaCooked') ? await skipDay(hh, slot(intent, 'datum')) : off();
      case 'VorratEntfernenIntent': return on('alexaPantryChange') ? await pantryRemove(hh, slot(intent, 'artikel')) : off();
      case 'VorratWegwerfenIntent': return on('alexaPantryChange') ? await pantryWaste(hh, slot(intent, 'artikel')) : off();
      case 'EinkaufEntfernenIntent': return on('alexaShopping') ? await shopRemove(hh, slot(intent, 'artikel')) : off();
      case 'FehlendesIntent': return on('alexaShopping') ? await missingToShop(hh, slot(intent, 'datum')) : off();
      case 'RezeptStartIntent': return on('alexaSteps') ? await recipeStart(hh) : off();
      case 'AMAZON.NextIntent': case 'AMAZON.PreviousIntent': case 'AMAZON.RepeatIntent': case 'AMAZON.StartOverIntent':
        return on('alexaSteps') ? await recipeStep(hh, sess, name) : off();
      case 'ZutatenIntent': return on('alexaSteps') ? await ingredients(hh) : off();
      case 'AMAZON.YesIntent':
        if (sess.timerMin) return on('alexaTimer') ? await setTimer(ctx, sess.timerMin, sess) : off();
        return reply('Okay.');
      case 'AMAZON.NoIntent': return reply('Alles klar.', { end: sess.date ? false : true, session: sess, reprompt: sess.date ? 'Sage weiter für den nächsten Schritt.' : undefined });
      case 'VorratFragenIntent': return on('alexaPantryAsk') ? await pantryAsk(hh, slot(intent, 'artikel')) : off();
      case 'AblaufIntent': return on('alexaExpiry') ? await expiring(hh) : off();
      case 'VorratHinzuIntent': return on('alexaPantryChange') ? await pantryAdd(hh, slot(intent, 'artikel'), slot(intent, 'menge')) : off();
      case 'VorratVerbrauchtIntent': return on('alexaPantryChange') ? await pantryUse(hh, slot(intent, 'artikel'), slot(intent, 'menge')) : off();
      case 'EinkaufHinzuIntent': return on('alexaShopping') ? await shopAdd(hh, slot(intent, 'artikel')) : off();
      case 'EinkaufLesenIntent': return on('alexaShopping') ? await shopRead(hh) : off();
      case 'EinkaufAbgleichIntent': return on('alexaShopSync') ? await shopSync(hh, ctx) : off();
      case 'GekochtIntent': return on('alexaCooked') ? await cooked(hh) : off();
      case 'TimerIntent': return on('alexaTimer') ? await timerFromSlot(ctx, slot(intent, 'dauer'), sess) : off();
      case 'ErinnerungIntent': return on('alexaReminder') ? await dinnerReminder(hh, st, ctx) : off();
      case 'FunktionenIntent': case 'AMAZON.HelpIntent': return help(st);
      case 'AMAZON.StopIntent': case 'AMAZON.CancelIntent': return reply('Bis später.');
      default: return reply('Das habe ich nicht verstanden. Sage hilfe, dann zähle ich auf, was ich kann.', { end: false, reprompt: 'Sage hilfe.' });
    }
  } catch (e) {
    console.error(e);
    return reply('Da ist etwas schiefgegangen. Versuche es bitte gleich noch einmal.');
  }
});

// ---------- Koppelung ----------
async function link(userId: string, code: string) {
  const c = code.replace(/\D/g, '').padStart(4, '0');
  if (!/^\d{4}$/.test(c)) return reply('Ich habe den Code nicht verstanden. Sage: verbinde mit Code, und dann die vier Ziffern.', { end: false, reprompt: 'Wie lautet der Code?' });
  const { data } = await sb.from('alexa_codes').select('household_id, expires_at').eq('code', c).maybeSingle();
  if (!data || Date.parse(data.expires_at) < Date.now()) return reply('Dieser Code stimmt nicht oder ist abgelaufen. Erzeuge in der App einen neuen.');
  await sb.from('alexa_links').upsert({ user_id: userId, household_id: data.household_id });
  await sb.from('alexa_codes').delete().eq('code', c);
  return reply('Verbunden. Schalte in der App unter Einstellungen, Alexa, die Funktionen ein, die du nutzen möchtest. Dann frag zum Beispiel: was gibt es heute zu essen?');
}

function help(st: Json) {
  const list: string[] = [];
  const on = (k: string) => st[k] !== false;
  if (on('alexaToday')) list.push('was gibt es heute zu essen');
  if (on('alexaSteps')) list.push('lies das Rezept vor');
  if (on('alexaPantryAsk')) list.push('haben wir Milch');
  if (on('alexaPantryChange')) list.push('füge Butter zum Vorrat hinzu');
  if (on('alexaShopping')) list.push('setze Eier auf die Einkaufsliste');
  if (on('alexaShopSync')) list.push('gleiche die Einkaufsliste ab');
  if (on('alexaPlanSet')) list.push('heute gibt es Spaghetti', 'tausche das Abendessen');
  if (on('alexaCooked')) list.push('ich habe fertig gekocht', 'wir haben Pizza gegessen');
  if (on('alexaTimer')) list.push('stelle einen Timer auf zehn Minuten');
  if (on('alexaReminder')) list.push('erinnere mich ans Abendessen');
  if (on('alexaExpiry')) list.push('was läuft bald ab');
  return reply('Du kannst zum Beispiel sagen: ' + list.join(', ') + '.', { end: false, reprompt: 'Was möchtest du wissen?' });
}

// ---------- Plan ----------
async function digestDay(hh: string, date: string) {
  const dg = await getData(hh, 'speisekammer.alexaDigest');
  return { dg, d: (dg?.days ?? []).find((x: Json) => x.date === date) };
}
async function today(hh: string, st: Json, off: number) {
  const date = berlin(off).date, { dg, d } = await digestDay(hh, date);
  const when = off ? 'Morgen' : 'Heute';
  if (!d) return reply(`Für ${off ? 'morgen' : 'heute'} steht kein Gericht im Plan. Öffne die App, damit sie den Plan für Alexa aktualisiert.`);
  if (d.status === 'uebersprungen') return reply(`${when} ist der Abend übersprungen, es wird nicht gekocht.`);
  const at = dg?.dinnerAt ?? st.dinnerAt ?? '17:00';
  const extra = d.min ? ` Das dauert etwa ${dur(d.min)}.` : '';
  const done = d.status === 'gekocht' ? ' Das ist schon als gekocht eingetragen.' : '';
  const say = (hmm: string) => hmm.replace(':', ' Uhr ').replace(/ 00$/, '');
  const meals: Json[] = dg?.meals ?? [];
  if (meals.length > 1) { // mehrere Mahlzeiten: alle der Reihe nach vorlesen
    const parts = meals.filter(m => m.mode !== 'none').map(m => m.main
      ? `${m.name} um ${say(m.from)}: ${d.title}.${extra}${done}`
      : `${m.name} um ${say(m.from)}: ${d.ideas?.[m.key] ?? 'nach Wahl'}.`);
    return reply(`${when}. ${parts.join(' ')}`);
  }
  return reply(`${when} gibt es: ${d.title}.${extra} Essenszeit ist um ${say(at)}.${done}`);
}
async function ingredients(hh: string) {
  const { d } = await digestDay(hh, berlin().date);
  if (!d || !d.need?.length) return reply('Für heute habe ich keine Zutatenliste.');
  return reply(`Für ${d.title} brauchst du: ${d.need.join(', ')}.`);
}
const minutesIn = (s: string) => { const m = /(\d{1,3})(?:\s*(?:-|bis)\s*(\d{1,3}))?\s*(?:min|minute)/i.exec(s); return m ? +(m[2] ?? m[1]) : 0; };
function stepSay(d: Json, i: number) {
  const n = d.steps.length, txt = d.steps[i], tm = minutesIn(txt);
  const last = i === n - 1;
  const tail = tm > 0 && tm <= 120 ? ` Soll ich einen Timer auf ${tm} Minuten stellen? Sage ja oder weiter.` : last ? ' Das war der letzte Schritt. Guten Appetit!' : ' Sage weiter für den nächsten Schritt.';
  return { text: `Schritt ${i + 1} von ${n}: ${txt}${tail}`, tm: tm > 0 && tm <= 120 ? tm : 0, last };
}
async function recipeStart(hh: string) {
  const date = berlin().date, { d } = await digestDay(hh, date);
  if (!d) return reply('Für heute steht kein Gericht im Plan.');
  if (!d.steps?.length) {
    const need = d.need?.length ? ` Zutaten: ${d.need.join(', ')}.` : '';
    return reply(`Für ${d.title} sind in der App keine Kochschritte gespeichert.${need}${d.method ? ` Zubereitung: ${d.method}.` : ''}${d.min ? ` Dauer etwa ${dur(d.min)}.` : ''}`);
  }
  const s = stepSay(d, 0);
  return reply(`${d.title}. ${s.text}`, { end: false, session: { date, step: 0, timerMin: s.tm || undefined }, reprompt: 'Sage weiter, wiederholen oder zurück.' });
}
async function recipeStep(hh: string, sess: Json, intent: string) {
  if (!sess.date) return reply('Sage zuerst: lies das Rezept vor.', { end: false, reprompt: 'Sage: lies das Rezept vor.' });
  const { d } = await digestDay(hh, sess.date);
  if (!d?.steps?.length) return reply('Die Schritte sind nicht mehr da. Sage: lies das Rezept vor.');
  let i = +sess.step || 0;
  if (intent === 'AMAZON.NextIntent') i++; else if (intent === 'AMAZON.PreviousIntent') i--; else if (intent === 'AMAZON.StartOverIntent') i = 0;
  if (i >= d.steps.length) return reply('Das war schon der letzte Schritt. Guten Appetit! Wenn du fertig bist, sage: ich habe fertig gekocht.', { end: false, session: { ...sess, step: d.steps.length - 1 }, reprompt: 'Sage: ich habe fertig gekocht.' });
  i = Math.max(0, i);
  const s = stepSay(d, i);
  return reply(s.text, { end: false, session: { date: sess.date, step: i, timerMin: s.tm || undefined }, reprompt: 'Sage weiter, wiederholen oder zurück.' });
}
async function cooked(hh: string) {
  const date = berlin().date;
  const plan = await getData(hh, 'speisekammer.plan');
  const d = plan?.days?.find((x: Json) => x.date === date);
  if (!d || (!d.dinner && !d.leftover)) return reply('Für heute steht kein Gericht im Plan, das ich abhaken könnte.');
  if (d.status === 'gekocht') return reply('Das ist schon als gekocht eingetragen.');
  d.status = 'gekocht'; d.usedPending = true; d.t = Date.now();
  await setData(hh, 'speisekammer.plan', plan);
  await patchDigest(hh, date, { status: 'gekocht' });
  return reply('Eingetragen: gekocht. Wenn du die App das nächste Mal öffnest, fragt sie, welche Zutaten aus dem Vorrat abgebucht werden.');
}

// ---------- Vorrat ----------
const like = (t: string) => `%${t.replace(/[%_,()]/g, ' ').trim()}%`;
async function findItems(hh: string, term: string) {
  const { data } = await sb.from('items').select('id, name, qty, unit, size, expiry, category').eq('household_id', hh).ilike('name', like(term)).order('expiry', { nullsFirst: false }).limit(6);
  return data ?? [];
}
const amount = (i: Json) => `${String(i.qty).replace('.', ',')} ${i.unit === 'Stk' ? (i.qty == 1 ? 'Stück' : 'Stück') : i.unit}${i.size ? ' à ' + i.size : ''}`;
async function pantryAsk(hh: string, term: string) {
  if (!term) return reply('Wonach soll ich im Vorrat suchen?', { end: false, reprompt: 'Zum Beispiel: haben wir Milch?' });
  const it = await findItems(hh, term);
  if (!it.length) return reply(`Nein, ${term} ist nicht im Vorrat. Soll ich es auf die Einkaufsliste setzen? Sage: setze ${term} auf die Einkaufsliste.`);
  const t = it.slice(0, 3).map(i => `${i.name}: ${amount(i)}${i.expiry ? `, haltbar bis ${i.expiry.slice(8, 10)}.${i.expiry.slice(5, 7)}.` : ''}`).join('. ');
  return reply(`Ja. ${t}.`);
}
async function expiring(hh: string) {
  const warn = +((await getData(hh, 'warnDays')) ?? 3) || 3, lim = addDays(berlin().date, warn), today = berlin().date;
  const { data } = await sb.from('items').select('name, expiry, category').eq('household_id', hh).not('expiry', 'is', null).lte('expiry', lim).order('expiry').limit(20);
  const l = (data ?? []).filter((i: Json) => !NONFOOD.includes(i.category));
  if (!l.length) return reply(`In den nächsten ${warn} Tagen läuft nichts ab.`);
  const w = (i: Json) => { const d = Math.round((Date.parse(i.expiry) - Date.parse(today)) / 86400000); return `${i.name} ${d < 0 ? 'ist abgelaufen' : d === 0 ? 'heute' : d === 1 ? 'morgen' : 'in ' + d + ' Tagen'}`; };
  return reply(`${l.length === 1 ? 'Ein Artikel läuft' : l.length + ' Artikel laufen'} bald ab: ${l.slice(0, 5).map(w).join(', ')}.${l.length > 5 ? ' Und weitere.' : ''}`);
}
async function pantryAdd(hh: string, term: string, menge = '') {
  if (!term) return reply('Was soll ich in den Vorrat legen?', { end: false, reprompt: 'Zum Beispiel: füge Butter zum Vorrat hinzu.' });
  const sq = splitQty(term, menge); term = sq.term; menge = sq.qty;
  const qty = Math.min(99, Math.max(1, parseInt(menge, 10) || 1));
  await sb.from('items').insert({ household_id: hh, name: capital(term), qty, unit: 'Stk', category: 'Sonstiges', location: 'Vorratsschrank' });
  return reply(`${qty > 1 ? qty + ' mal ' : ''}${capital(term)} liegt jetzt im Vorrat. Kategorie und Ablaufdatum kannst du in der App ergänzen.`);
}
async function pantryRemove(hh: string, term: string) {
  if (!term) return reply('Was soll ich aus dem Vorrat entfernen?', { end: false, reprompt: 'Zum Beispiel: entferne Butter aus dem Vorrat.' });
  const it = await findItems(hh, term);
  if (!it.length) return reply(`${capital(term)} habe ich im Vorrat nicht gefunden.`);
  await sb.from('items').delete().eq('id', it[0].id);
  return reply(`${it[0].name} ist aus dem Vorrat entfernt, ohne Eintrag in der Bilanz. Wenn es aufgebraucht oder weggeworfen war, sage das lieber so.`);
}
async function pantryWaste(hh: string, term: string) {
  if (!term) return reply('Was hast du weggeworfen?', { end: false, reprompt: 'Zum Beispiel: wir haben Milch weggeworfen.' });
  const it = await findItems(hh, term);
  if (!it.length) return reply(`${capital(term)} habe ich im Vorrat nicht gefunden.`);
  const { error } = await sb.rpc('consume_item', { p_id: it[0].id, p_qty: +it[0].qty, p_type: 'wasted' });
  if (error) throw error;
  return reply(`${it[0].name} ist als weggeworfen gebucht. Das zählt in der Bilanz als Verlust.`);
}
async function pantryUse(hh: string, term: string, menge = '') {
  if (!term) return reply('Was ist aufgebraucht?', { end: false, reprompt: 'Zum Beispiel: Milch ist aufgebraucht.' });
  const sq = splitQty(term, menge); term = sq.term; menge = sq.qty;
  const it = await findItems(hh, term);
  if (!it.length) return reply(`${capital(term)} habe ich im Vorrat nicht gefunden.`);
  const i = it[0], used = Math.min(Math.max(1, parseInt(menge, 10) || 1), +i.qty);
  const { error } = await sb.rpc('consume_item', { p_id: i.id, p_qty: used, p_type: 'eaten' });
  if (error) throw error;
  const left = +i.qty - used;
  return reply(`${i.name}: eine Einheit abgebucht${left > 0 ? `, es bleiben ${String(left).replace('.', ',')}` : ', nichts mehr übrig'}.`);
}

// ---------- Einkaufsliste ----------
const SHOP = 'speisekammer.shopping';
async function shopList(hh: string): Promise<Json[]> { const v = await getData(hh, SHOP); return Array.isArray(v) ? v : []; }
async function shopAdd(hh: string, term: string) {
  if (!term) return reply('Was soll auf die Einkaufsliste?', { end: false, reprompt: 'Zum Beispiel: setze Eier auf die Einkaufsliste.' });
  const l = await shopList(hh), n = capital(term);
  if (l.some(x => !x.done && !x.del && String(x.name).toLowerCase() === n.toLowerCase())) return reply(`${n} steht schon auf der Liste.`);
  l.push({ id: crypto.randomUUID(), name: n, done: false, t: Date.now() });
  await setData(hh, SHOP, l);
  return reply(`${n} steht jetzt auf der Einkaufsliste.`);
}
async function shopRead(hh: string) {
  const l = (await shopList(hh)).filter(x => !x.done && !x.del);
  if (!l.length) return reply('Die Einkaufsliste ist leer.');
  return reply(`Auf der Einkaufsliste ${l.length === 1 ? 'steht' : 'stehen ' + l.length + ' Artikel'}: ${l.slice(0, 12).map(x => x.name).join(', ')}.${l.length > 12 ? ' Und weitere.' : ''}`);
}
// Abgleich: neue Alexa-Einträge kommen in die App-Liste, offene App-Einträge in die Alexa-Liste. Nichts wird gelöscht.
async function shopSync(hh: string, ctx: Json) {
  const scopes = ['read::alexa:household:list', 'write::alexa:household:list'];
  const lists = await alexaApi(ctx, 'GET', '/v2/householdlists/');
  if (lists.status === 403 || lists.status === 401) return reply('Dafür brauche ich die Berechtigung für Listen. Ich habe dir eine Karte in die Alexa-App geschickt.', { card: consentCard(scopes) });
  const all: Json[] = lists.json?.lists ?? [];
  const sl = all.find(x => /shopping|einkauf/i.test(x.name ?? '') || x.listType === 'shopping') ?? all[0];
  if (lists.status >= 300 || !sl) return reply('Die Alexa-Einkaufsliste konnte ich nicht abrufen.');
  const cur = await alexaApi(ctx, 'GET', `/v2/householdlists/${sl.listId}/active`);
  if (cur.status >= 300) return reply('Die Einträge der Alexa-Liste konnte ich nicht lesen.');
  const aItems: string[] = (cur.json?.items ?? []).map((x: Json) => clean(x.value)).filter(Boolean);
  const app = await shopList(hh), open = app.filter(x => !x.done && !x.del);
  const have = new Set(open.map(x => String(x.name).toLowerCase()));
  const neu = aItems.filter(v => !have.has(v.toLowerCase()));
  for (const v of neu) app.push({ id: crypto.randomUUID(), name: capital(v), done: false, t: Date.now() });
  if (neu.length) await setData(hh, SHOP, app);
  const aSet = new Set(aItems.map(v => v.toLowerCase()));
  let sent = 0;
  for (const x of open) if (!aSet.has(String(x.name).toLowerCase())) {
    const r = await alexaApi(ctx, 'POST', `/v2/householdlists/${sl.listId}/items`, { value: x.name, status: 'active' });
    if (r.status < 300) sent++;
  }
  return reply(`Abgeglichen. ${neu.length} neu in der App, ${sent} neu in der Alexa-Liste.`);
}


// ---------- Plan ändern ----------
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const dateOf = (slotVal: string) => /^\d{4}-\d{2}-\d{2}$/.test(slotVal) ? slotVal : berlin().date;
// Amazon erlaubt SearchQuery nicht zusammen mit anderen Slots in einem Satz: Datum und Menge stehen deshalb im Freitext und werden hier herausgelöst.
const WD = ['sonntag', 'montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag'];
function splitDate(text: string, dSlot: string): { term: string; date: string } {
  let t = String(text ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(dSlot)) return { term: t, date: dSlot };
  const today = berlin().date, words = ['übermorgen', 'morgen', 'heute', 'gestern', ...WD.slice(1), WD[0]];
  for (const w of words) {
    const re = new RegExp(`^(?:am\\s+)?${w}\\s+|\\s+(?:am\\s+)?${w}$`, 'i');
    if (!re.test(t)) continue;
    t = t.replace(re, '').trim();
    const off = w === 'übermorgen' ? 2 : w === 'morgen' ? 1 : w === 'gestern' ? -1 : w === 'heute' ? 0
      : ((WD.indexOf(w) - new Date(today + 'T12:00:00Z').getUTCDay() + 7) % 7 || 7);
    return { term: t, date: addDays(today, off) };
  }
  return { term: t, date: today };
}
const NUMW: Record<string, number> = { ein: 1, eine: 1, einen: 1, einem: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10 };
function splitQty(text: string, mSlot: string): { term: string; qty: string } {
  const t = String(text ?? '').trim();
  if (mSlot) return { term: t, qty: mSlot };
  const m = t.match(/^(\d+|[a-zäöüß]+)\s+(?:mal\s+|stück\s+|packungen?\s+|packung\s+)?(.+)$/i);
  if (m) { const n = /^\d+$/.test(m[1]) ? m[1] : NUMW[m[1].toLowerCase()] ? String(NUMW[m[1].toLowerCase()]) : ''; if (n) return { term: m[2], qty: n }; }
  return { term: t, qty: '' };
}
const dayName = (iso: string) => iso === berlin().date ? 'heute' : iso === berlin(1).date ? 'morgen' : day(iso);
function findRecipe(recipes: Json[], q: string): Json | null {
  const n = norm(q); if (!n) return null;
  const list = recipes.map(r => ({ r, t: norm(r.title) }));
  const words = n.split(' ').filter(w => w.length > 2);
  return (list.find(x => x.t === n) ?? list.find(x => x.t.startsWith(n)) ?? list.find(x => x.t.includes(n))
    ?? list.find(x => words.length && words.every(w => x.t.includes(w))) ?? list.find(x => n.includes(x.t)))?.r ?? null;
}
async function weekPlan(hh: string) {
  const { dg } = await digestDay(hh, berlin().date);
  const days = (dg?.days ?? []).filter((d: Json) => d.date >= berlin().date).slice(0, 7);
  if (!days.length) return reply('Der Plan ist leer. Öffne die App, damit sie ihn für Alexa aktualisiert.');
  return reply('Die nächsten Tage: ' + days.map((d: Json) => `${dayName(d.date)} ${d.status === 'uebersprungen' ? 'nichts' : d.title}`).join('. ') + '.');
}
// Nach Änderungen per Alexa den Alexa-Plan sofort anpassen (die App aktualisiert ihn beim nächsten Öffnen ohnehin)
async function patchDigest(hh: string, date: string, patch: Json) {
  const dg = await getData(hh, 'speisekammer.alexaDigest'); const d = dg?.days?.find((x: Json) => x.date === date);
  if (!d) return;
  Object.assign(d, patch); await setData(hh, 'speisekammer.alexaDigest', dg);
}
async function loadPlan(hh: string) { return (await getData(hh, 'speisekammer.plan')) as Json | null; }
async function assignRecipe(hh: string, plan: Json, d: Json, r: Json) {
  if (d.dinner && !d.free) d.plannedDinner = d.plannedDinner ?? d.dinner;
  Object.assign(d, { pinned: true, dinner: r.id, title: r.title, why: ['Per Alexa gewählt'], status: 'geplant', t: Date.now() });
  delete d.need; delete d.free; delete d.draft; delete d.eatPending; delete d.usedPending;
  await setData(hh, 'speisekammer.plan', plan);
  await patchDigest(hh, d.date, { title: r.title, min: r.min || 0, method: '', status: 'geplant', steps: [], need: [] });
}
async function setDinner(hh: string, name: string, dSlot: string) {
  if (!name) return reply('Welches Gericht soll es geben?', { end: false, reprompt: 'Zum Beispiel: heute gibt es Spaghetti.' });
  const sd = splitDate(name, dSlot); name = sd.term; if (!name) return reply('Welches Gericht soll es geben?', { end: false, reprompt: 'Zum Beispiel: heute gibt es Spaghetti.' });
  const date = sd.date, plan = await loadPlan(hh), d = plan?.days?.find((x: Json) => x.date === date);
  if (!d) return reply(`Für ${dayName(date)} gibt es keinen Plantag. Öffne die App, damit der Plan angelegt wird.`);
  const dg = await getData(hh, 'speisekammer.alexaDigest');
  let r = findRecipe(dg?.recipes ?? [], name), made = false;
  if (!r) { // Gericht kennt die App noch nicht: schlichtes eigenes Gericht anlegen, Zutaten ergänzt ihr in der App
    const rs = await getData(hh, 'speisekammer.recipes'), list: Json[] = Array.isArray(rs) ? rs : [];
    r = { id: crypto.randomUUID(), src: 'own', store: false, title: capital(name), kind: 'sonstiges', method: '', min: 30, need: [], ingredients: [], steps: [], tags: [], t: Date.now() };
    list.push(r); await setData(hh, 'speisekammer.recipes', list); made = true;
  }
  await assignRecipe(hh, plan!, d, r);
  return reply(`${capital(dayName(date))} gibt es: ${r.title}.${made ? ' Das Gericht war neu und ist ohne Zutaten angelegt. Ergänze sie in der App.' : ''}`);
}
async function swapDinner(hh: string, dSlot: string) {
  const sd = splitDate(name, dSlot); name = sd.term; if (!name) return reply('Was habt ihr gegessen?', { end: false, reprompt: 'Zum Beispiel: wir haben Pizza gegessen.' });
  const date = sd.date, plan = await loadPlan(hh), d = plan?.days?.find((x: Json) => x.date === date);
  if (!d) return reply(`Für ${dayName(date)} gibt es keinen Plantag.`);
  const dg = await getData(hh, 'speisekammer.alexaDigest');
  const used = new Set((plan!.days as Json[]).map(x => x.dinner).filter(Boolean));
  const pool = (dg?.recipes ?? []).filter((r: Json) => !r.store && !used.has(r.id));
  if (!pool.length) return reply('Ich finde gerade kein anderes Gericht, das noch nicht im Plan steht.');
  const r = pool[Math.floor(Math.random() * pool.length)];
  await assignRecipe(hh, plan!, d, r);
  return reply(`${capital(dayName(date))} gibt es jetzt: ${r.title}. Wenn dir das nicht passt, sage: tausche das Abendessen.`, { end: false, reprompt: 'Soll ich noch einmal tauschen?' });
}
// Anders gegessen: Tag als gegessen eintragen; die App fragt beim nächsten Öffnen, was aus dem Vorrat weg ist
async function ateOther(hh: string, name: string, dSlot: string) {
  if (!name) return reply('Was habt ihr gegessen?', { end: false, reprompt: 'Zum Beispiel: wir haben Pizza gegessen.' });
  const date = dateOf(dSlot), plan = await loadPlan(hh), d = plan?.days?.find((x: Json) => x.date === date);
  if (!d) return reply(`Für ${dayName(date)} gibt es keinen Plantag.`);
  const dg = await getData(hh, 'speisekammer.alexaDigest');
  const r = findRecipe(dg?.recipes ?? [], name), title = r?.title ?? capital(name);
  if (d.dinner && !d.free) d.plannedDinner = d.plannedDinner ?? d.dinner;
  Object.assign(d, { dinner: null, title, why: [], status: 'gekocht', free: { items: [] }, eatPending: true, t: Date.now() });
  delete d.need; delete d.usedPending;
  await setData(hh, 'speisekammer.plan', plan);
  await patchDigest(hh, date, { title, status: 'gekocht', min: 0, steps: [], need: [] });
  return reply(`Eingetragen: ${dayName(date)} gab es ${title}. Beim nächsten Öffnen der App wählst du, was dafür aus dem Vorrat abgebucht wird.`);
}
async function skipDay(hh: string, dSlot: string) {
  const date = dateOf(dSlot), plan = await loadPlan(hh), d = plan?.days?.find((x: Json) => x.date === date);
  if (!d) return reply(`Für ${dayName(date)} gibt es keinen Plantag.`);
  d.status = 'uebersprungen'; d.t = Date.now(); await setData(hh, 'speisekammer.plan', plan); await patchDigest(hh, date, { status: 'uebersprungen' });
  return reply(`${capital(dayName(date))} ist als übersprungen eingetragen.`);
}
async function shopRemove(hh: string, term: string) {
  if (!term) return reply('Was soll ich von der Einkaufsliste streichen?', { end: false, reprompt: 'Zum Beispiel: streiche Eier von der Einkaufsliste.' });
  const l = await shopList(hh), n = norm(term);
  const hit = l.filter(x => !x.done && !x.del && norm(String(x.name)).includes(n));
  if (!hit.length) return reply(`${capital(term)} steht nicht auf der Einkaufsliste.`);
  for (const x of hit) { x.del = true; x.t = Date.now(); }
  await setData(hh, SHOP, l);
  return reply(`${hit.map(x => x.name).join(', ')} ${hit.length === 1 ? 'ist' : 'sind'} von der Einkaufsliste gestrichen.`);
}
// Fehlende Zutaten des Tages (laut Plan) auf die Einkaufsliste
async function missingToShop(hh: string, dSlot: string) {
  const date = dateOf(dSlot), { d } = await digestDay(hh, date);
  if (!d || !d.need?.length) return reply(`Für ${dayName(date)} habe ich keine Zutatenliste.`);
  const { data } = await sb.from('items').select('name').eq('household_id', hh);
  const have = (data ?? []).map((i: Json) => norm(String(i.name)));
  const miss = (d.need as string[]).filter(n => { const k = norm(n); return !have.some((h: string) => h.includes(k) || k.includes(h) || (k.length > 5 && h.includes(k.slice(0, 5)))); });
  if (!miss.length) return reply(`Für ${d.title} ist alles im Vorrat.`);
  const l = await shopList(hh); let added = 0;
  for (const m of miss) if (!l.some(x => !x.done && !x.del && norm(String(x.name)) === norm(m))) { l.push({ id: crypto.randomUUID(), name: m, done: false, t: Date.now() }); added++; }
  if (added) await setData(hh, SHOP, l);
  return reply(`Für ${d.title} fehlt: ${miss.join(', ')}.${added ? ` ${added} davon stehen jetzt auf der Einkaufsliste.` : ' Alles steht schon auf der Liste.'}`);
}

// ---------- Timer und Erinnerung ----------
function isoMinutes(iso: string) { // PT1H30M → 90
  const m = /^P(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso); if (!m) return 0;
  return (+(m[1] ?? 0)) * 60 + (+(m[2] ?? 0)) + Math.round((+(m[3] ?? 0)) / 60);
}
async function timerFromSlot(ctx: Json, d: string, sess: Json) {
  const min = isoMinutes(d);
  if (!min) return reply('Wie lange soll der Timer laufen?', { end: false, session: sess, reprompt: 'Zum Beispiel: Timer auf zehn Minuten.' });
  return setTimer(ctx, min, sess);
}
async function setTimer(ctx: Json, min: number, sess: Json) {
  const r = await alexaApi(ctx, 'POST', '/v1/alerts/timers', {
    duration: `PT${min}M`, timerLabel: 'Speisekammer',
    creationBehavior: { displayExperience: { visibility: 'VISIBLE' } },
    triggeringBehavior: { operation: { type: 'ANNOUNCE', textToAnnounce: [{ locale: 'de-DE', text: 'Der Timer aus der Speisekammer ist abgelaufen.' }] }, notificationConfig: { playAudible: true } },
  });
  if (r.status === 401 || r.status === 403) return reply('Dafür brauche ich die Berechtigung für Timer. Ich habe dir eine Karte in die Alexa-App geschickt.', { card: consentCard(['alexa::alerts:timers:skill:readwrite']) });
  if (r.status >= 300) return reply('Den Timer konnte ich nicht stellen.');
  const keep = sess.date ? { end: false, session: { date: sess.date, step: sess.step }, reprompt: 'Sage weiter für den nächsten Schritt.' } : {};
  return reply(`Timer auf ${dur(min)} gestellt.${sess.date ? ' Sage weiter, wenn es weitergehen soll.' : ''}`, keep);
}
async function dinnerReminder(hh: string, st: Json, ctx: Json) {
  const { date, time } = berlin(), { dg, d } = await digestDay(hh, date);
  if (!d) return reply('Für heute steht kein Gericht im Plan.');
  const at = hm(dg?.dinnerAt ?? st.dinnerAt ?? '17:00'), start = dg?.dinnerAuto !== false && d.min ? at - d.min : at;
  if (start <= hm(time) + 1) return reply('Dafür ist es heute schon zu spät, die Zeit zum Anfangen ist vorbei.');
  const r = await alexaApi(ctx, 'POST', '/v1/alerts/reminders', {
    requestTime: new Date().toISOString(),
    trigger: { type: 'SCHEDULED_ABSOLUTE', scheduledTime: `${date}T${toHM(start)}:00`, timeZoneId: TZ },
    alertInfo: { spokenInfo: { content: [{ locale: 'de-DE', text: `Zeit zum Kochen: ${d.title}` }] } },
    pushNotification: { status: 'ENABLED' },
  });
  if (r.status === 401 || r.status === 403) return reply('Dafür brauche ich die Berechtigung für Erinnerungen. Ich habe dir eine Karte in die Alexa-App geschickt.', { card: consentCard(['alexa::alerts:reminders:skill:readwrite']) });
  if (r.status >= 300) return reply('Die Erinnerung konnte ich nicht anlegen.');
  return reply(`Ich erinnere dich um ${toHM(start).replace(':', ' Uhr ').replace(/ 00$/, '')} ans Kochen: ${d.title}.`);
}
