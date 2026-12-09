# Speisekammer (Version 1)

Web-App für das iPhone (Homebildschirm), ohne Build-Schritt.

## Funktionen
- Vorrat mit Menge, Kategorie, Lagerort, Haltbarkeit und Preis
- Tab „Einkauf“: Einkaufsliste zum Abhaken, „Wieder kaufen?“-Vorschläge (mind. 2× in 90 Tagen gekauft), Tipps mit Alternativen zum Antippen (tips.js; Quelle: recherche/reports/Mehlarten und Morbus Crohn Vorbeugung.md). Mit Supabase für den Haushalt geteilt.
- Tab „Einstellungen“: Schalter für Tipps (Haupt- und Themenschalter), Einfrier-Frage, Vorschläge (settings.js), dazu Utensilien und Warn-Vorlauf.
- (alt) Tab „Küche“: Liste der Küchenutensilien (vorhanden ja/nein, eigene ergänzen). Wird pro Gerät gespeichert, noch nicht über Supabase geteilt.
- Sortierung nach Ablaufdatum, Warnleiste ab 3 Tagen (im Tab „Küche“ einstellbar: 1–7 Tage), Benachrichtigung beim Öffnen (nach Freigabe über 🔔)
- Antippen eines Artikels: verbraucht / weggeworfen / einfrieren / auftauen / bearbeiten
- Einfrieren (ganz oder Teilmenge): Ort wird Gefrierschrank, `frozenAt` = heute, `expiry` wird durch die empfohlene maximale Tiefkühl-Lagerdauer ersetzt (altes MHD in `origExpiry`). Hackfleisch 4 Monate (Lebensmittelüberwachung Bremen, Infoblatt 21), übriges Fleisch/Fisch 6, Obst/Gemüse 12 Monate (Verbraucherzentrale NRW). Brot, Milchprodukte, Sonstiges: 3 Monate, Annahme ohne Quelle. Abgelaufenes lässt sich nicht einfrieren. Auftauen: Kühlschrank, Fleisch/Fisch 1 Tag, sonst 2 Tage (Annahme).
- Beim Anlegen und nach dem Bon-Scan fragt die App bei Fleisch & Fisch mit Knöpfen: alles einfrieren / nur 1 einfrieren / Kühlschrank. Weitere Fragen nutzen dieselbe Funktion `ask()` in app.js.
- Supabase: bestehende Datenbank braucht die zwei `alter table items add column ...`-Zeilen aus `schema.sql`.
- Bon-Scan per Foto (Texterkennung mit Tesseract.js lokal auf dem Handy) oder eingefügter Text, Lidl-Format
- Verlauf und Monatsbilanz (ausgegeben, weggeworfen, nach Kategorie)
- Pfand und Leergut-Rückgabe vom Bon landen in der Kategorie „Pfand“: zählen zu „Ausgegeben“ (wie auf dem Bon), nicht zu den Lebensmitteln und nicht in den Vorrat. Die Bilanz zeigt bezahlt / zurück / netto. Das Leergut-Zeilenformat ist am echten Bon noch nicht geprüft.
- Export/Import als JSON
- Haushaltsweit (Luca 22.11.): Mindestbestand, Einkaufsliste, Utensilien, Angebote, Gerichte, Plan, Dienstplan und Haushalts-Einstellungen
  werden mit Supabase geteilt (shared.js, Tabelle household_data; Listen eintragsweise über `merge_list`, damit gleichzeitiges Abhaken nichts überschreibt).
  Persönlich (member_data, nur für die Person selbst): eigene Anzeige, Erinnerungszeiten, Gewicht. Erkrankungen bleiben nur auf dem Gerät.
  Anzeige: Haushalts-Standard, jede Person kann für sich abweichen („Als Standard für alle übernehmen“ / „Haushalts-Standard verwenden“).
- Gefrierschrank-Übersicht (Filter „Gefrierschrank“): älteste Einfrierung zuerst, mit Datum und Dauer.
- Monatsbudget (Einstellungen → Budget): Balken in der Bilanz, Hochrechnung bis Monatsende, Warnung im Vorrat ab 70/80/90/100 %.
- Einkaufsliste nach Ladenweg: Abteilungen in eigener Reihenfolge je Laden (🧭 pro Eintrag änderbar), Erledigtes unten.
- Gewicht (Einstellungen → Persönlich, standardmäßig aus): ein Eintrag pro Woche, Kurve ohne Bewertung (weight.js).
- Essensplan (plan.js, recipes.js): Wochenplan aus eigenen Gerichten (oder 14 Beispielgerichten), bald Ablaufendes, Vorrat,
  Angebote, Lieblingsgerichte, lange nicht Gegessenes, 2× Fisch / max. 2× Rind, Reste. „Gekocht“ fragt, was verbraucht wurde.
  Gerichte: eigene eintragen, Rezepttext einfügen, per Link (Edge Function `recipe-import`, liest schema.org-Rezeptdaten).
  Jedes Rezept ist im Editor voll änderbar (Name, Art, Dauer, kcal, Gerät, Portionen, Zutaten, Schritte, Link, Merkmale); Zutaten → need neu erkannt.
  Rezeptspeicher (Luca 23.11.): Rezepte mit store=true liegen nur zum Nachschlagen bereit, der Planer nimmt sie nicht; Suche über Titel/Zutaten.
- Essen und Medikamente (meds.js, Einstellungen → 💊): allgemeine Info-Karten in eigenen Worten nach Verbraucherzentrale (Stand 25.07.2025),
  Hinweis beim ersten Öffnen, optionaler Filter nach Wirkstoffgruppen (nur auf dem Gerät). Grundregel (Luca 23.11.): Erkrankungen und Medikamente
  ändern den Plan nie automatisch; Lebensmittel werden nur per eigenem Tipp ausgeschlossen (settings.planExclude, Haushalt, ohne Grund gespeichert).
  Abgleich 23.11. mit der Nachprüfung (Übermäßiger Verzehr, Abschnitt 7.2): Karten ohne Zeitangaben, Quelle je Karte (SOURCES), „nicht bestätigt“ entfernt
  (Milch/Antibiotika, Koffein); nur von der VZ genannte Karten bleiben mit VZ-Quelle. Tipps: „Mehr dazu“ (more) mit Arztzeile, Gicht/Vitamin K/Grapefruit.
  Nicht gebaut: persönliche Warnungen, Dosis, Einnahme-Erinnerungen. Rechtliche Einordnung: recherche/reports/Medikamenten-Infos rechtlich absichern.md.
- Dienstplan (shifts.js, Einstellungen → Persönlich): Früh/Spät/Nacht/Frei je Person; Nacht = leichte Gerichte, Vortag = Portion für die Dose,
  Spätschicht = Erinnerung 11:30 statt Abendessen. Quellen: DGE (DGEwissen 3/2024), gesundheit.gv.at (Stand 10.11.2020), AOK (Stand 28.05.2024).
  Schichtzeiten (6–14, 13:30–21:30, 21–6:30) und die Mittagszeit bei Spätschicht sind Annahmen.
  Kalender im Stil der iPhone-Kalender-App (Plan → 🗓️ Kalender, Luca 23.11.): Monat mit farbigen Schichten je Person, Wischen, Heute;
  Tag antippen → Blatt von unten: Person (auch andere, z. B. Mama), Schicht, Zeiten nur für diesen Tag. „Meine Zeiten“ = Standard je Schichtart
  (Beginn, Ende, Hauptmahlzeit, Pause; speisekammer.shiftConf, Haushalt). Tipps nur passend zur Schicht und den eigenen Zeiten, Schalter settings.shiftTips.

## Ersteinrichtung (onboarding.js, Luca 23.11.)
Beim ersten Öffnen (je Gerät, Flag `speisekammer.onboarded`): Einführung, Kennenlern-Fragen zum Antippen (Name/Personen, Essenszeit, Küche, Vorlieben und Ziele,
Ausschlüsse, Gesundheit freiwillig nur lokal, Schichtdienst) und Bestandsaufnahme (typische Artikel antippen = +1 Stück, Barcode, Bon). Bekanntes ist als
Vorschlag vorausgewählt und gilt erst mit „Weiter“; jeder Schritt ist überspringbar. Ausschlüsse setzt die Person selbst. Bestandsaufnahme bucht nichts in die Ausgaben
(noLog), Haltbarkeit sind Schätzwerte. Erneut starten: Einstellungen → 🧭 Einrichtung wiederholen. In der Demo startet sie nicht automatisch (Knopf „Einrichtung“).

## Gemeinsame Daten mit Supabase einrichten
1. Projekt auf supabase.com anlegen (Region Frankfurt).
2. SQL Editor → Inhalt von `supabase/schema.sql` einfügen → Run (mehrfach ausführbar).
3. Authentication → Sign In / Providers → Email: „Confirm email“ ausschalten. Die App meldet mit E-Mail + Passwort an (ohne Mail).
   Optional (Code per Mail): in den Vorlagen „Magic Link“ und „Confirm signup“ `{{ .Token }}` einfügen; am iPhone ließ sich die Vorlage nicht bearbeiten (22.11.).
4. Project URL und anon key in `config.js` eintragen. Den service_role key nie in die App.
5. Edge Function für den Rezeptimport: `supabase functions deploy recipe-import` (prüft die Anmeldung).
6. Person 1 meldet sich an und legt den Haushalt an. Den Einladungscode (Verlauf → Haushalt & Konto) an Person 2 geben, die „Beitreten“ wählt.

Ohne Eintrag in `config.js` läuft die App rein lokal.

## Grenzen dieser Version
- Ablaufwarnung nur beim Öffnen der App, keine Push-Nachricht im Hintergrund. Kommt mit Backend.
- Haltbarkeiten sind grobe Richtwerte je Kategorie.
- Bon-Parser ist an einem nachgebauten Lidl-Bon getestet, nicht an echten Fotos.

## Lokal starten
    python3 -m http.server 8000
Dann http://localhost:8000 öffnen.

## Auf dem iPhone
Auf GitHub Pages (oder einem anderen HTTPS-Host) veröffentlichen, in Safari öffnen, Teilen → „Zum Home-Bildschirm“.

## Barcode-Scan (22.11.2026)
Im Artikel-Dialog „📷 Barcode scannen“: Kamera (BarcodeDetector bzw. html5-qrcode von unpkg), Foto oder Nummer eintippen.
Produktname, Packungsgröße, Kategorie und Nährwerte je 100 g kommen aus Open Food Facts (ODbL, Quelle wird angezeigt).
Bekannte Barcodes werden lokal gemerkt. In der Claude-Vorschau gehen Kamera und Abruf nicht (Sandbox), in der echten App schon.

## Push-Erinnerungen
Einstellungen → Erinnerungen: Ablaufwarnung und Abendessen, je Uhrzeit (Standard 16:00).
Ohne Server erinnert die App, sobald sie nach der Uhrzeit offen ist. Für echte Push-Nachrichten:
1. VAPID-Schlüssel erzeugen: `npx web-push generate-vapid-keys`. Öffentlichen Schlüssel in `config.js` (VAPID_PUBLIC_KEY).
2. `supabase secrets set VAPID_PUBLIC_KEY=… VAPID_PRIVATE_KEY=… VAPID_SUBJECT=mailto:… CRON_SECRET=<zufällig>`
3. (inkl. „Was wurde gegessen?“) `supabase functions deploy reminders --no-verify-jwt` (die Funktion prüft stattdessen den Header x-cron-secret).
4. `supabase/cron.sql` mit Projekt-Ref und CRON_SECRET im SQL Editor ausführen.
5. Auf dem iPhone: App über „Teilen → Zum Home-Bildschirm“ installieren (iOS 16.4+), dann in den Einstellungen „Benachrichtigungen erlauben“.

## Angebote
Einkauf → Angebote: Links zu den Prospekten (Lidl, Aldi Nord, Netto, Rewe, Edeka, Kaufland), Angebote per Antippen eintragen (offers.js).
Passende Angebote erscheinen am Listeneintrag. Abgelaufene verschwinden automatisch.

### Automatische Angebote (Marktguru, inoffiziell; Lucas Entscheidung vom 22.11.2026)
Die Edge Function `supabase/functions/offers` fragt die Marktguru-Suche für PLZ 19249, 19230, 19243, 19288 und 29451 ab
(Suchbegriffe: offene Einkaufsliste plus Produkte, die in 90 Tagen mindestens zweimal gekauft wurden) und schreibt
die Treffer in die Tabelle `offers`. Stammartikel `ALWAYS` (Dinkel-Vollkorn-Toast) wird immer mitgesucht. Ablauf: täglich 05:00 UTC per `cron.sql` und beim Öffnen des Einkauf-Tabs (höchstens einmal am Tag),
außerdem über „🔄 Angebote jetzt suchen“.

Einrichtung:
1. Schlüssel: marktguru.de im Browser öffnen, Entwicklertools → Netzwerk, eine Suche ausführen, beim Abruf an `api.marktguru.de`
   die Header `x-apikey` und `x-clientkey` ablesen. Nur als Supabase-Secret speichern, nie in den Code:
   `supabase secrets set MARKTGURU_API_KEY=… MARKTGURU_CLIENT_KEY=…`
2. `supabase functions deploy offers --no-verify-jwt` (die Funktion prüft selbst: Cron-Secret oder angemeldeter Nutzer).
3. Den Angebots-Teil aus `cron.sql` ausführen.

Risiko: keine offizielle Schnittstelle. Marktguru kann die Schlüssel ändern oder Abrufe sperren; dann bleiben die selbst eingetragenen Angebote.
Für eine offizielle Freigabe liegt ein Entwurf in `entwuerfe/anfrage-marktguru-api.md`.

### Einkaufs-Check (offers.js → shoppingCheck)
Vergleicht für die offene Liste: alles im Stammladen oder Stammladen plus ein zweiter Laden.
Vergleichspreis ist der letzte eigene Kassenbon-Preis (meist Lidl), bei Angeboten im Stammladen der günstigere von beiden.
Mit „Eigenmarke zählt als gleich“ wird der Angebotspreis über den Grundpreis (€/kg, €/l) auf die eigene Packungsgröße umgerechnet.
Ein angenommenes Angebot legt den zweiten Laden fest. Empfehlung „lohnt sich“ ab der eingestellten Grenze (Standard 2 €), ohne Fahrtkosten.
Artikel ohne Bon-Preis werden als „ohne Vergleichspreis“ aufgeführt. Ergebnis ist eine Schätzung.
Einstellungen → Angebote & Preisvergleich: automatische Suche, Stammladen, Anzahl Läden, Grenze, Eigenmarke.

## Demo (22.11.2026)
`demo/demo.js` legt alle Daten unter dem Präfix `demo:` ab (echte Daten bleiben unberührt), füllt Beispieldaten
(Vorrat, Liste, Angebote inkl. Kaufland, sieben Wochen Verlauf), zeigt einen Rundgang und „Zurücksetzen“ (zweimal tippen). Die Demo nutzt den echten Planer (plan.js) und übernimmt beim ersten Start die Beispielgerichte; dazu ein Beispiel-Dienstplan („Beispiel Pflege“).
Bauen: `sh demo/build.sh /pfad/ausgabe` → dann veröffentlichen. Veröffentlicht als Artifact „Speisekammer (Demo)“.

## Bewegung aus Apple Health (vorbereitet, nicht live)
Tagesschritte und aktive Kalorien per iPhone-Kurzbefehl → Edge Function `health-ingest` → Tabelle `health_daily` → Anzeige „Bewegung heute“ im Tab Verlauf (health.js).
Aus, solange `HEALTH_ENABLED = false` in config.js. Konzept, Live-Schritte und Kurzbefehl-Anleitung: `KURZBEFEHL.md`.

## Wochenziele, Zutaten pro Tag, Vorschläge (23.11.)
- **Wochenziele** (Plan-Tab, aufklappbar): Fisch pro Woche, Rind höchstens, vegetarische Abende, Mindest-Gemüse pro Abend. Gelten für den Haushalt, offene Tage werden neu geplant. Nur aktiv bei „Wochenregeln im Plan“.
- **Zutaten anpassen** pro Tag: ersetzen, weglassen, ergänzen. Gilt nur für den Tag (`d.need` im Plan), Vorrat-Abgleich, Einkaufsliste und „Verbraucht?“ folgen. „Im Rezept übernehmen“ schreibt es ins Rezept. Der Tag bleibt beim Neuplanen erhalten; „Anderes Gericht“ verwirft die Anpassung.
- **Vorschläge** (Gerichte-Tab): Rezeptspeicher + Grundstock (`suggestions.js`, eigene Formulierungen, keine fremden Rezepte), bewertet wie der Plan (Vorrat, Ablauf, Vorlieben, Ausschlüsse). Ausgeblendete Vorschläge nur lokal.
- **Rezept dazu suchen**: öffnet Chefkoch-Suche mit bis zu 3 Vorrat-Zutaten (URL-Format ungeprüft); Rezept danach per „Per Link“ importieren (braucht die Edge Function `recipe-import`).


## KI-Assistent (Chat, Gericht anpassen, Fotos einlesen)
Über die Edge Function `ai` (`supabase/functions/ai`), nur mit kostenlosen Anbietern: Text über Cloudflare Workers AI, Fotos über Mistral.
Einrichtung Schritt für Schritt: [anleitung/ai-setup.md](anleitung/ai-setup.md).
- 🤖 oben: Chat mit Vorrat, Geräten und Vorlieben als Kontext. Antworten sind Vorschläge, keine Beratung.
- Rezept bearbeiten → „🤖 Mit KI anpassen“ (Knopf-Wünsche), Vorschlag füllt das Formular, gespeichert wird erst nach deiner Prüfung.
- Gerichte → „📷 Per Foto (KI)“, Bon → „🤖 Foto mit KI einlesen“, Artikel → „🤖 Verpackung fotografieren“.
- Gesundheitsangaben nur mit Haken pro Anfrage, Fotos nie damit. Tageslimit pro Haushalt: 40 Text, 10 Foto. Schalter: Einstellungen → 🤖 KI-Assistent.

## „Was wurde gegessen?“ mit Teilmengen (23.11.)
- `eaten.js`: Teile je Packung pro Artikelname (Haushalt, `speisekammer.parts`), z. B. Toast 20 Scheiben, Eier 10 Stück (Vorbelegung = Annahme, änderbar), Reis 500 g. Gegessene Teile verringern `qty` (in Packungen, auch als Bruchteil); Preisanteil und Bilanz laufen wie beim normalen Verbrauchen.
- Nachfragen zu eigenen Zeiten (persönlich, Standard 12:45 Frühstück, 18:30 Abendessen, einzeln abschaltbar unter Einstellungen → Vorrat). App offen: Dialog mit Zählern; App im Hintergrund: Mitteilung, falls erlaubt. Danach folgt wie bisher „Alles aufgegessen?“ (Reste).
- Per Hand: Artikel antippen → „🍞 Teile entnehmen“. Im Plan fragt „Gekocht“ bei Packungen mit Teilen nach der Menge statt „aufgebraucht ja/nein“.
- Nachfragen laufen nur, solange die App geöffnet ist oder die Mitteilung angetippt wird (kein Server-Push dafür).

## Abgleich zwischen den Handys (23.11.)
- Geteilt (Haushalt, `HOUSEHOLD_KEYS` in shared.js): Vorrat und Verlauf (Tabellen items/log, live), Einkaufsliste und Gerichte (eintragsweise), Wochenplan (tageweise, neuester Tag gewinnt), Dienstplan, Zeiten je Schichtart, Packungs-Teile, Mindestbestand, Haushalts-Einstellungen (Wochenziele, Ausschlüsse), Utensilien, Angebote, Ablaufwarn-Tage, ausgeblendete Vorschläge.
- Pro Person (`MEMBER_KEYS`, member_data): persönliche Einstellungen (Anzeige, Erinnerungs- und Nachfragezeiten, Name), Gewicht.
- Nur lokal: Gesundheitsangaben und Medikamenten-Filter (Art. 9 DSGVO), Trinkzähler, Barcode-Zwischenspeicher, kleine Merker (Hinweise ausgeblendet, „heute schon gefragt“).
- Konflikte: vor jedem Schreiben holt die App den Serverstand und führt per Dreiwege-Vergleich zusammen (`merge3`); nur wirklich geänderte Felder überschreiben. Der Plan wird tageweise über die Änderungszeit `t` zusammengeführt. Eigenes Echo wird ignoriert, ungesendete Änderungen gehen beim Start vor.

## Essen im Plan frei ändern (23.11.)
Am Tag: „🍴 Anders gegessen“ öffnet ein Blatt: wie geplant abhaken, Zutaten anpassen, frei eintippen und Zutaten aus dem Vorrat antippen (Packungen mit Teilen per Zähler, sonst „alles/Teil/nichts“) oder ein anderes Gericht aus der Liste wählen. Freie Tage (`d.free`) können als Gericht in den Rezeptspeicher übernommen oder zurückgesetzt werden (abgebuchter Vorrat bleibt abgebucht).

## Plan-Tab vereinfacht (v49)
Tage sind eingeklappt (nur heute offen, Auswahl bleibt beim Neuzeichnen), Kopfzeile fasst Fisch/Rind/Gemüse zusammen und enthält Wochenziele, Hinweise und Regeln, „🔄 Neu prüfen“ steht oben. Pro Tag: „✓ Gekocht“ und „⋯ Mehr“ (Anderes Gericht, Zutaten anpassen, Anders gegessen, Überspringen, Fehlendes auf die Liste). Nur Struktur, keine Funktionsänderung.

## v55: Plan-Änderungen bleiben, Suche im Plan
Selbst gewählte Gerichte (Anderes Gericht, Heute kochen, „Anders gegessen → Gericht aus der Liste") sind mit `pinned` markiert und gehen bei einer Neuplanung (Wochenziele, Rezepte, Schichten, „Neu prüfen") nicht mehr verloren. Die Suchfelder im Plan (Vorrat/Gericht in „Anders gegessen", Rezeptsuche) blenden jetzt wirklich aus (`[hidden]` wurde von Knopf-Styles überschrieben), behalten den Text beim Antippen und ignorieren Umlaute/Groß-/Kleinschreibung.

## v56: Abgleich sichtbar und wiederholt
Jede Änderung an Haushaltsdaten (Plan, Rezepte, Einkaufsliste, Einstellungen für alle …) wird sofort gesendet. Kopfzeile zeigt ⏳ (wird gesendet), ☁️✓ (gespeichert, verschwindet nach 3 s) oder ⚠️ (nicht gesendet; antippen = erneut versuchen). Nicht gesendete Änderungen werden beim Zurückkehren in die App, bei Netz und alle 20 s erneut geschickt (shared.js `retryDirty`). Gesundheitsangaben und Medikamente bleiben lokal.

## v59: Abgleich-Fehler beim Start behoben
`initShared` benutzte beim Start `bases`/`busy` vor deren Deklaration (TDZ-Fehler, still abgefangen): Hochladen lokaler, noch nicht gesendeter Stände und fehlender Schlüssel beim Start schlug fehl. Jetzt deklariert vor Gebrauch. Dazu: zuletzt bekannter Serverstand wird je Schlüssel gespeichert (`speisekammer.base.*`) und als Grundlage für Wiederholungen genutzt, damit ein veralteter Zweitstand keine neueren Einstellungen überschreibt; nach jedem Senden wird zurückgelesen und ein Fehler gemeldet, wenn der Server etwas anderes hat.

## v60: Persönliche Einstellungen beim Start
Beim Start zählen Serverzeilen nur noch aus der richtigen Tabelle (Haushalt: `household_data`, persönlich: `member_data`). Eine alte Zeile `speisekammer.settings` in `household_data` hatte vorgetäuscht, die persönliche Zeile existiere, überschrieb lokale Werte (z. B. Erinnerungszeit) und verhinderte das erste Hochladen. Persönliche Einstellungen werden beim Start dreifach zusammengeführt (lokale Änderungen bleiben, Neues vom Server kommt dazu) und bei Abweichung hochgeladen.

## v61: Speichern-Knopf
Einstellungen → oben und unter „Budget": „💾 Jetzt speichern und mit dem Server abgleichen". Schreibt Haushalts- und persönliche Einstellungen (ohne Listen) direkt zum Server, liest zurück und zeigt, was dort steht (Budget, Warnschwelle) oder welcher Schlüssel nicht ankam. Ohne Supabase (Demo) liegt alles auf dem Gerät.

## v62: Speichern-Knopf überall
Oben in der Kopfzeile steht immer „💾 Speichern" (nur mit Supabase). Tippen: alles zum Server schreiben (Haushalts- und persönliche Einstellungen direkt, Listen eintragsweise, Plan nach Tageszeit), zurücklesen und Ergebnis melden. Die Anzeige wird zu ⏳ beim Senden und ⚠️ bei Fehlern.

## v63: „Nur aus dem Vorrat"
Plan-Tab: Knopf „🏠 Nur Vorrat" (auch im Aufklappmenü der Kopfzeile erklärt), Haushalts-Einstellung `planOnlyPantry`, Standard aus. An: `score()` verwirft Gerichte, bei denen eine Zutat (`need`) im Vorrat fehlt (Tiefkühlware zählt, Menge wird nicht geprüft); offene Tage werden neu geplant, gewählte/angepasste Tage bleiben; Wochenziele gelten nur unter den möglichen Gerichten; leere Tage zeigen „Fast möglich: … (fehlt: …)".

## v64: Angebote gedrosselt (Luca 24.11., Marktguru-AGB)
Automatisch nur noch einmal pro Woche: Freitag 14:00 Uhr deutscher Zeit (`cron.sql`: Einträge 12 und 13 Uhr UTC, die Function prüft die Berliner Uhrzeit und tut sonst nichts). Kein Abruf mehr beim Öffnen des Einkauf-Tabs. Von Hand höchstens einmal pro Tag (App merkt es sich, die Function gibt sonst die vorhandenen Angebote zurück). Die Sonntag-18-Uhr-Nachricht ist im Code nicht gebaut; Hinweis nach dem Freitagsabruf wäre ein späterer Schritt.

## v65: Wochenvorschau „Nächste Woche planen"
Plan-Tab → „📅 Nächste Woche planen": Entwurf für Montag bis Sonntag der nächsten Woche (`draftWeek` mit derselben Bewertung wie der Plan: Lieblinge, Wochenziele, Vorrat/Ablauf, Angebote, „Nur Vorrat"). Pro Tag 🔄 Anderes, 🔒 Behalten, ✕ Mag ich nicht (nur für diesen Entwurf); 🎲 Neu mischen behält gesperrte Tage. Zeigt fehlende Zutaten der Woche und legt sie auf Wunsch auf die Einkaufsliste. Erst „Übernehmen" schreibt die Tage (mit `pinned`) in den Plan; gekochte/gewählte/angepasste Tage bleiben. Der Plan kann dadurch länger als 7 Tage sein (`build`/`rebuildFrom` behalten gepinnte Tage ab +7, Kopfzeilen-Zähler nur erste 7 Tage). Fr/Sa Hinweis „Einkaufstag".

## v67: Speichern überschreibt den Server mit dem jetzigen Stand
„💾 Speichern" schreibt jeden geteilten Bereich (Einstellungen, Plan, Einkaufsliste, Gerichte, Dienstplan, Angebote, Utensilien …) und die persönlichen Einstellungen 1:1 mit dem Stand dieses Handys auf den Server (kein Zusammenführen), liest zurück und meldet Abweichungen. Vorher wird je Bereich geprüft, ob der Server seit dem letzten bekannten Stand (`speisekammer.base.*`, wird beim Start, bei Live-Updates und nach jedem Senden aktualisiert) vom anderen Handy verändert wurde. Dann Warnung mit Auswahl: Überschreiben / Zusammenführen (altes Verfahren) / Abbrechen. Vorrat und Bons sind keine lokale Kopie, sondern liegen immer direkt in der Datenbank. Gesundheitsangaben bleiben lokal.

## v68: Tab „➡️ Nächste Woche" (ersetzt den Vorschau-Dialog aus v65)
Plan-Tab hat jetzt zwei Ansichten: „Diese Woche" (heute bis Sonntag) und „➡️ Nächste Woche" (Mo–So). Nächste Woche nutzt dieselben Tageskarten wie diese Woche (Suche, Zutaten anpassen, Überspringen, Fehlendes auf die Liste, Anderes Gericht), nur ohne „Gekocht"/„Anders gegessen". Fehlende Tage werden beim Öffnen automatisch mit derselben Bewertung wie der Plan gefüllt (Lieblinge, Wochenziele, Vorrat, Angebote, „Nur Vorrat"), als Entwurf (`draft`). „🎲 Neu vorschlagen" würfelt nur automatische Tage neu; gewählte, angepasste und gepinnte Tage bleiben. „🛒 Fehlendes auf die Liste" für die ganze Woche. „✏️ Selbst wählen" (auch in Diese Woche): vorhandenes Gericht wählen oder eigenes zusammenstellen (Name, Zutaten aus dem Vorrat antippen, weitere Zutaten per Komma, optional als Gericht speichern). Gewählte Tage sind `pinned`.

## v69: „Ohne Auftauen" (Luca 24.11.)
Die Plan-Karte zeigt „❄️ … am Vorabend in den Kühlschrank legen" nur noch für Tiefkühlware, die aufgetaut werden muss. Haushalts-Einstellung `noThaw` (Teilwörter im Artikelnamen, vorbelegt: Fischstäbchen, Pommes, Pizza, Nuggets, Kroketten, Backfisch, TK-Gemüse, Spinat). Am Hinweis steht der Knopf „Ohne Auftauen" (merkt sich den Artikel); Liste ändern unter Einstellungen → Essensplan → „Ohne Auftauen zubereitet". Gilt auch für `getPlannedMeal().thawFrom`. Die Push-Function (reminders) erinnert nicht ans Auftauen; kein Supabase-Schritt nötig.

## Haushaltskasse (eigenes Repo, seit 2.12.2026)
Die Budget-App ist ausgezogen: https://github.com/lucagraf1904-sketch/budget-app (Historie übernommen, eigene Tests, eigene `CLAUDE.md`, eigener Workflow für `budget.sql`). Sie nutzt weiter dasselbe Supabase-Projekt, dieselbe Anmeldung und denselben Haushalt.
Was hier bleibt und die Budget-App voraussetzt: `supabase/schema.sql` (households, `my_household()`), die Tabelle `log` (Einkaufsvorschläge, nur lesend) und die Edge Function `ai` (Aktion `policy`, Foto-Arten `expense`/`doc`). Änderungen daran bitte abwärtskompatibel halten oder im Repo `budget-app` mitziehen.

## v70: Rubrik „Badezimmer"; Süßigkeiten erweitert (Luca 24.11.)
Neue Kategorie `Badezimmer` (Zahnpasta, Duschgel, Shampoo, Seife, Deo … in `categories.js`, wird vor allen anderen erkannt, damit „Mundwasser“ kein Getränk und „Haarspülung“ kein Spülmittel wird). Seife, Shampoo und Zahnpasta sind aus „Haushalt“ dorthin gewandert. Die Kategorien Badezimmer, Haushalt und Pfand sind `nonFood`: nicht im Essensplan, nicht als Zutat, nicht bei „Anders gegessen“, nicht in der Lebensmittel-Ablaufwarnung (App und Push-Function). Mindestbestand, Einkaufsliste (Ladenweg-Abteilung „Badezimmer“ vor „Haushalt“), Bon-Import und Monatsbilanz funktionieren wie bei allem anderen; in der Bilanz steht eine eigene Zeile „🧴 Badezimmer", und der Betrag zählt nicht zum Lebensmittel-Budget. Bon-Positionen aus Badezimmer sind vorausgewählt (Vorrat), Haushalt weiter nicht. „Süßes & Snacks" (heißt so, gab es schon) kennt mehr Wörter (Bonbons, Lakritz, Fruchtgummi …); im Gericht-wählen-Fenster werden Süßigkeiten nicht als Zutat angeboten. Supabase: Function reminders (`dynamic-handler`) muss mit `supabase/functions/reminders/index.ts` neu bereitgestellt werden, sonst kommen Badartikel mit Ablaufdatum weiter in der Push-Meldung.

## v71: Alexa-Anbindung (Luca 1.12.)
Neue Einstellungsgruppe „🔊 Alexa“: Hauptschalter `alexaOn` plus zehn Einzelschalter (`alexaToday`, `alexaSteps`, `alexaPantryAsk`, `alexaPantryChange`, `alexaExpiry`, `alexaShopping`, `alexaShopSync`, `alexaCooked`, `alexaTimer`, `alexaReminder`; Haushalt, Standard an sobald der Hauptschalter an ist). Backend: Edge Function `supabase/functions/alexa/index.ts` (Custom Skill, Intent-Modell `alexa/interaction-model.de-DE.json`, Einrichtung `anleitung/alexa-einrichten.md`, SQL `supabase/alexa.sql`). Koppelung ohne OAuth über 4-stelligen Code (`alexa_make_code()`, Tabelle `alexa_links`). Die App schreibt den Plan der nächsten 8 Tage als `speisekammer.alexaDigest` (neuer Haushalts-Schlüssel, enthält Kochschritte und Zutaten); Alexa-„Gekocht“ setzt `usedPending` am Plantag, die App fragt beim nächsten Plan-Öffnen „Was wurde verbraucht?“. Ungetestet auf echtem Echo.

## v72: Vorrat per Wischen bearbeiten (Luca 1.12.)
Im Vorrat: Karte nach **links** wischen zeigt „✓ Aufgebraucht“ und „🗑️ Entsorgt“ (verbucht die ganze Menge wie im Dialog: `consume(…, 'eaten'|'wasted')`, Entsorgt zählt als Verlust in der Bilanz), nach **rechts** „🛒 Einkaufsliste“ und „✏️ Bearbeiten“. Nach Aufgebraucht/Entsorgt erscheint 7 Sekunden „Rückgängig“ (`store.undoConsume` löscht den Verbrauchs-Eintrag samt Trinkzähler und stellt den Artikel wieder her). Technik: Pointer Events plus `touch-action: pan-y` (senkrecht scrollt der Browser), Geste startet erst ab 12 px und klar waagerecht, Knöpfe rasten ab ca. 60 px ein, nichts löst beim bloßen Wischen aus; Tippen auf offene Karte schließt sie. Persönlicher Schalter `swipePantry` (Einstellungen → Vorrat, Standard an). Tippen öffnet weiter den Dialog (Teilmengen, Einfrieren usw.).

## v73: Navigationsleiste im Vorrat wieder sichtbar
Seit v72 lagen die Vorrats-Karten (`.sw-body` mit z-index) über der festen Leiste unten. `nav` hat jetzt z-index 40 (Knopf „+“ 30, Meldungen 50/60).

## v74: Weitere Nicht-Lebensmittel-Rubriken (Luca 1.12.)
Neu neben „Badezimmer“: „Geschenke & Deko“ (Geschenkpapier, Kerzen, Weihnachtsdeko …), „Elektro & Technik“ (Batterien, Kabel, Glühbirnen), „Tierbedarf“, „Büro & Schule“. Alle `nonFood`: Erkennung beim Eintippen, Bon und Scan vor den Lebensmittel-Kategorien (`guessCategory`; „Kabeljau“ bleibt Fisch), kein Ablaufdatum, nicht im Essensplan, nicht in der Ablaufwarnung (App, `reminders`, `alexa`). Ladenweg: eigene Abteilungen. Bilanz: eine Zeile „Kein Essen“ mit Aufschlüsselung, zählt nicht zum Lebensmittel-Budget (`OTHER_CATS`). Supabase: Functions `reminders` und `alexa` neu bereitstellen, damit die neuen Namen ausgefiltert werden.

## v75: Alexa steuert die ganze Speisekammer (Luca 2.12.)
Neue Intents in `supabase/functions/alexa` und `alexa/interaction-model.de-DE.json`: Gericht setzen (`GerichtSetzenIntent`, mit Datum) und tauschen, Wochenplan, „anders gegessen“, „übersprungen“, Vorrat mit Menge, entfernen und wegwerfen, Einkaufsliste streichen, fehlende Zutaten auf die Liste. Der Alexa-Plan (`speisekammer.alexaDigest`) enthält jetzt eine Gerichteliste (`recipes`) und wird von der Function nach Änderungen sofort angepasst. Neuer Schalter `alexaPlanSet` („Gericht setzen und tauschen“), „Gekocht-Meldung“ heißt „Mahlzeit melden“. Alexa-„Anders gegessen“ setzt `eatPending` am Plantag; die App öffnet beim nächsten Plan-Besuch „Was wurde gegessen?“ mit dem Namen vorbelegt. Neu bei Amazon einspielen: das Interaktionsmodell (JSON Editor → Save → Build).

## v76: Oberfläche im iOS-Stil (Luca 2.12.)
Rein optischer Umbau, keine Funktion geändert. Vorlage: Entwurf „F1 Listen mit Frische-Chips“, dazu ein großes Heute-Kärtchen im Plan (Richtung F2) und echtes Schwarz im Dunkelmodus (F3).
- Farben = iOS-Systemfarben als CSS-Variablen (`style.css` oben). Hell/Dunkel folgt dem iPhone; unter Einstellungen → Anzeige → **Darstellung** lässt sich „Hell“ oder „Dunkel“ fest wählen (`speisekammer.theme`, nur dieses Gerät, wird nicht abgeglichen). Ein kleines Script im `<head>` setzt `data-theme` vor dem ersten Zeichnen.
- Navigationsleiste oben mit großem Titel je Tab (Large Title); beim Scrollen erscheint der kleine Titel mit Unschärfe. Tab-Leiste unten mit Unschärfe und Linien-Symbolen. Erneutes Tippen auf den aktiven Tab scrollt nach oben.
- Listen als „Inset Grouped“ (abgerundete Gruppe, Trennlinien), Ablauf als farbige Frische-Chips (grün frisch, orange bald, rot abgelaufen, blau gefroren).
- Alle Dialoge sind Sheets von unten mit Griff; Knopfzeile bleibt unten sichtbar. Tastatur öffnet sich weiter erst beim Antippen eines Feldes.
- Touch-Ziele mindestens 44 px, Eingabefelder mindestens 16 px (kein Zoom), `safe-area-inset-*` für Notch und Home-Leiste.
- Wischen im Vorrat wie bisher (links: Aufgebraucht/Entsorgt, rechts: Einkaufsliste/Bearbeiten), jetzt in iOS-Farben.

## v77: Gericht im Vollbild und Fortschrittsringe (Luca 2.12.)
Nur Anzeige, keine neuen Daten, keine Änderung an Schema oder Edge Functions.
- **Gericht im Vollbild (F2):** Im Plan hat jeder Tag mit Gericht den Knopf „📖 Gericht ansehen“ (am Heute-Kärtchen gleich oben). Er öffnet eine Vollbild-Ansicht (`openDish` in `plan.js`) mit Farbfläche je Art, Dauer/kcal/Art, Gründen aus dem Plan, „Zubereitung mit“ (Gerät aus dem Rezept und Eigenschaften), Zutaten mit Status „im Vorrat“, „auftauen“, „auf der Liste“ oder „fehlt“ und nummerierten Schritten. Unten: „Gekocht“, „Anders gegessen“, „Fehlendes auf die Liste“ bzw. „Rückgängig“. Diese Knöpfe lösen dieselbe Plan-Aktion aus wie im Tages-Eintrag (`onClick`), nichts ist doppelt programmiert. Für die nächste Woche gibt es kein „Gekocht“. Schließen: „‹“ oben links, Wisch vom linken Rand nach rechts oder Escape.
- **Fortschrittsringe (F3):** `rings.js`. Im Plan: Fisch (Ziel `weekFish`), Fleisch (rot, wenn mehr Rind als `weekBeef`), vegetarische Abende (nur mit Ziel `weekVeg`) und Gekochtes der Woche. Im Vorrat: frisch, bald fällig (bis zur Warnfrist) und abgelaufen, nur wenn das Ablauf-Badge eingeschaltet ist und mindestens 3 Lebensmittel ein Datum haben. Im Dunkelmodus leuchten die Ringe leicht.

## v76: Mahlzeiten frei konfigurierbar (Luca 2.12.)
Neue Einstellungsgruppe „🍽️ Mahlzeiten“ (`meals.js`): 1–4 Mahlzeiten pro Tag („Erste/Zweite/Dritte Mahlzeit“, Namen änderbar), je Mahlzeit Zeit von–bis, kalt/warm, Planung (Hauptmahlzeit / Idee anzeigen / nichts planen) und eigene Ideen. Haushaltseinstellung (`mealCount`, `meals`), weil der Plan gemeinsam ist; Erinnerungs- und Nachfragezeiten bleiben persönlich. Voreinstellung für zwei Mahlzeiten = bisherige Festwerte (kalt 11–12:30, warm 17–18). Genau eine **Hauptmahlzeit** bekommt ein geplantes Gericht, Erinnerung, „Gekocht“ und Alexa-Funktionen; ihre Zeit ist immer `dinnerAt`. Plan: Tageskarten zeigen alle Mahlzeiten mit Zeit und Idee (`day.ideas`, alt `day.breakfast`). „Was wurde gegessen?“ fragt bei der ersten Mahlzeit und der Hauptmahlzeit; die Nachfragezeit ist leer = Ende der Mahlzeit + 15/30 Minuten (`eatenTime`). Alexa liest bei mehreren Mahlzeiten alle vor (Digest enthält `meals`). Grenze: Die Push-Meldung vom Server (`reminders`) sagt weiter „Abendessen“, der Name steht dort nicht zur Verfügung.

## v78 – Alexa-Listenabgleich entfernt
Test am 9.12.2026: Die Alexa-Listen-Schnittstelle antwortet für Skills nicht mehr (Amazon hat sie zum 1.7.2024 abgeschaltet). Der Schalter „Mit der Alexa-Liste abgleichen“ ist aus den Einstellungen entfernt, der Befehl „übertrage die Einkaufsliste“ erklärt das. Einkaufsliste per Alexa geht nur im Skill („Milch auf die Einkaufsliste“).

## v79: iOS-Entwürfe umgesetzt (Luca 9.12.)
Vorlage: `mockup-ios` (21 Screens, hell/dunkel). Keine Änderung an Schema, Tabelle `log` oder Edge Functions.
- **Tab-Leiste neu:** Heute, Vorrat, Plan, Einkauf (mit Zähler offener Einträge), Mehr. Kassenbon, Monatsbilanz/Verlauf, Einstellungen, Kalender und Rezept-Import sind Unterseiten von „Mehr“ mit „‹ Mehr“ oben links (oder Wisch vom linken Rand). Kopf mit kleiner Zeile über dem großen Titel und grauer Unterzeile.
- **Heute (01):** Ringe „Bald ablaufend“, „Fisch diese Woche“, „Vorrat frisch“ (vorher im Vorrat), große Karte der Hauptmahlzeit (öffnet das Gericht), Karten der übrigen Mahlzeiten, Liste „Bald ablaufend“.
- **Vorrat (02–05):** Suche, Segment „Alle / Bald ablaufend“, Gruppen nach Ort mit Anzahl, Symbol je Artikel (`iconFor` in `categories.js`), Chips „Heute / Morgen / 3 Tage / 2 Wochen / Lange haltbar“. Gefrierschrank-Inventar über „Inventar ›“ in der Gruppe. Wischen wie v72, jetzt mit Linien-Symbolen. Antippen öffnet die **Detailansicht** (Frischebalken, Aufgebraucht / Einkaufsliste / Bearbeiten, Details, „Im Wochenplan“); Teilmenge, Einfrieren, Auftauen, Geöffnet bleiben unter „Weitere Aktionen“ (bisheriges Sheet).
- **Plan (06/07):** Zeitraum über dem Titel, Tagesleiste Mo–So (Punkt grün = gekocht), Wochenziele als Ringe (Fisch, Rind max., Schwein bzw. Vegetarisch, Gekocht), „Plan anhand Vorrat neu prüfen“, kompakte Zeilen. **Wischen nach links:** Tauschen / Entfernen (= Überspringen), bei erledigten Tagen „Rückgängig“. Antippen öffnet das Gericht; Tage ohne Gericht, Reste und selbst Eingetragenes klappen auf. Ziele und „Nur Vorrat“ unter „Ziele und Regeln ändern“. Der Kalender ist aus dem Plan nach „Mehr“ gewandert.
- **Gericht (08/09):** „Zurück“-Pille, Chips (Dauer, Portionen, Art), Hinweis „… läuft heute ab“, Auftau- und Vorkoch-Hinweis, Kalorien pro Portion, Utensilien (eigene Geräte, passendes grün umrandet), Zutaten mit „✓ Im Vorrat / Fehlt · auf Liste / Fehlt“, nummerierte Schritte, unten „Anders gegessen“ und „Gekocht“. Unter „Ändern“: anderes Gericht, selbst wählen, Zutaten anpassen, Fehlendes auf die Liste, entfernen. Funktioniert auch, wenn der Plan-Tab nicht offen ist (Aufruf von „Heute“ oder Kalender).
- **Einkauf (10–12):** „N offen“, Segment „Liste“ (nach Abteilung gruppiert) / „Ladenlayout“ (nummerierte Abteilungen in der Reihenfolge des Ladens, Laden wechseln, Reihenfolge ändern), Angebots-Banner mit grob gespartem Betrag, runde Haken, Angebot in Blau mit Rabatt-Chip (antippen = annehmen). **Wischen nach links:** Löschen (mit Rückgängig), nach rechts: Angebot eintragen, Abteilung ändern. „Wie eingetragen“ als Sortierung entfällt.
- **Mehr (13):** Haushalt, Kalender und Dienstplan, Rezept importieren, Kassenbon scannen, Dunkler Modus (Schalter, plus „wieder automatisch“), Erinnerung an die Hauptmahlzeit, Monatsbilanz, alle Einstellungen.
- **Kalender (14/15):** Monat mit Punkten je Schicht (Früh blau, Spät orange, Nacht lila, Frei grau) und Legende. Tag antippen wählt ihn; darunter Schichten und das geplante Abendessen (öffnet das Gericht). Eintragen über „＋ Schicht“ oder eine Schicht-Zeile.
- **Monatsbilanz (16/17):** Segment Kategorie / Packungsgröße / Lebensmittel. Ring nach Kategorie mit Summe in der Mitte, Liste mit Farbpunkt, Beispielen und Anteil. Packungsgröße: Klein bis 250 g, Mittel bis 500 g, Groß bis 1 kg, Vorteilspack, dazu „Ohne Größe“ (Stückware). Grundlage Bon-Größe oder Name, ohne Pfand.
- **Rezept importieren (18/19):** eigene Seite: Link (braucht weiter die gemeinsame Datenbank) oder Text einfügen, Foto per KI; Vorschau-Karte mit Zutaten-Status, dann „In den Plan“, „In den Rezeptspeicher“, „Bearbeiten“ oder „Fehlendes auf die Einkaufsliste“.
- **Einrichtung (20/21):** große Titel, weiße Auswahl-Chips mit grünem Rand, Seitenpunkte, breiter „Weiter“-Knopf, „Zurück“ und „Später“ darunter, „Überspringen“ oben rechts.
- Nebenbei behoben: Die iOS-Schalter (`.switch`) wurden seit v76 als normale Kästchen gezeichnet (allgemeine Checkbox-Regel war stärker).
- Abweichungen vom Entwurf: „Kalorien je Zubereitung“ zeigt nur einen Wert (es gibt pro Rezept nur eine kcal-Angabe). Gänge-Namen wie „Gang 1 · links hinter dem Eingang“ gibt es nicht (keine Daten), stattdessen „Abteilung N von M“. Personen-Liste mit Avataren in der Einrichtung: es gibt nur den eigenen Namen und die Personenzahl. Schichtfarben je Schicht, nicht je Person. Detailansichten (Vorrat, Gericht) überdecken die Tab-Leiste.
- Getestet nur im Browser (Chromium, iPhone-Größe, hell und dunkel, Demo-Daten), nicht auf einem echten iPhone, nicht mit Supabase.
