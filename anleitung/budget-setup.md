# Haushaltskasse einrichten (einmalig, ca. 10 Minuten)

> **Neu:** Updates in Supabase gehen auch automatisch. Einmal einrichten nach `anleitung/automatik-setup.md`, danach führt GitHub `budget.sql` und das Deployment der KI-Funktion nach jedem Merge selbst aus. Die Schritte unten sind dann nur noch für die allererste Einrichtung nötig.

Die Haushaltskasse liegt unter `/budget/` im selben Repo wie die Speisekammer, also z. B.
`https://<dein-github-name>.github.io/essensplan-app/budget/`. Sie nutzt dasselbe Supabase-Projekt, dieselbe Anmeldung und denselben Haushalt.
Ohne Einrichtung kannst du sie mit `…/budget/?demo=1` sofort mit Beispieldaten ausprobieren (nur auf dem Gerät, ohne KI).

## 1. Datenbank (Pflicht)
1. Supabase-Dashboard → **SQL Editor** → Inhalt von `supabase/budget.sql` einfügen → **Run**.
   Die Datei ist wiederholbar. Sie legt an: Buchungen, Fixkosten, Versicherungen, Einstellungen, das automatische Buchen (`budget_book_due`) und den privaten Speicher `budget-policies` für die Policen-PDFs.
2. Kontrolle: unter *Storage* erscheint der Bucket `budget-policies` (privat), unter *Table Editor* die Tabellen `budget_*`.

## 2. KI-Funktion aktualisieren (für Police fragen und Bon-Foto)
Die Funktion `ai` der Speisekammer wurde erweitert (neue Aktion `policy`, neue Foto-Arten `expense` und `doc`). Ohne Update meldet die App „Unbekannte Aktion“ bzw. „Unbekannte Foto-Art“.
1. Dashboard → *Edge Functions* → `ai` → Code durch den aktuellen Inhalt von `supabase/functions/ai/index.ts` ersetzen → **Deploy**.
2. Neue Schlüssel sind nicht nötig (weiter Cloudflare Workers AI, siehe `anleitung/ai-setup.md`).

## 3. Auf dem Handy
Seite in Safari öffnen → Teilen → „Zum Home-Bildschirm“. Die App heißt dort „Kasse“.
Wer in der Speisekammer angemeldet ist, ist es hier auch (gleiche Adresse, gleiche Anmeldung).

## Update: Spartöpfe und Speisekammer-Einkäufe (24.11.2026)
`supabase/budget.sql` **noch einmal** im SQL Editor ausführen (wiederholbar, bestehende Buchungen bleiben). Die KI-Funktion muss dafür nicht neu deployt werden.
- **Spartöpfe:** Stand = Startbetrag + Einzahlungen − Entnahmen. Geld kommt über eine monatliche Sparrate (wird wie Fixkosten automatisch gebucht) und den Monatsrest: Nach Monatsende fragt die App, in welchen Topf der Rest soll, oder legt ihn automatisch in den Topf mit „Monatsrest automatisch“. Gefragt wird nur für Monate mit mindestens 5 eigenen Buchungen und Einnahmen. Sparen mindert „Noch frei“, ist aber keine Ausgabe. Ein Topf mit Buchungen lässt sich nur auflösen, nicht löschen.
- **Einkäufe aus der Speisekammer:** Bons, die in der Speisekammer erfasst werden, erscheinen in der Übersicht als Vorschlag (ab Einführung, höchstens 45 Tage zurück). Putzmittel („Haushalt“) wird als Drogerie & Haushalt gebucht, Getränke und Pfand als Getränke, alles andere als Supermarkt. Gibt es am selben Tag schon eine ähnliche Lebensmittel-Buchung, fragt die App nach, ob es derselbe Einkauf ist. Die Speisekammer selbst merkt davon nichts.

## Update: Personen, Konten, Freigaben und Bargeld (Version 3 und 4; Bargeld seit Version 9 entfernt)
`supabase/budget.sql` **noch einmal** ausführen (wiederholbar, bestehende Daten bleiben und gelten als gemeinsam).
- **Privat oder gemeinsam:** Jeder Eintrag gehört dem Haushalt oder einer Person (🔒). Was eine Person privat anlegt, sieht die andere nur nach Freigabe: Einstellungen → Freigabe, je Bereich „Nichts“, „Nur Summen“ oder „Alles“. Die Datenbank setzt das durch (Row Level Security), auch für Policen-Dateien. Freigegebenes kann angesehen, aber nur vom Besitzer geändert werden.
- **Konten:** Jede Person bekommt automatisch ein eigenes Konto, bei mehreren Personen entsteht ein Gemeinschaftskonto. Weitere unter Einstellungen → Konten. „Bezahlt von“ steht an jeder Buchung, die Fixkosten zeigen die Abbuchungen je Konto. Es wird kein Ausgleich zwischen Personen gerechnet.
- **Ansicht:** Oben „Alles · Gemeinsam · Nur ich · Partner“ (nur bei mehreren Personen).
- **Monatsrest:** bei mehreren Personen getrennt: gemeinsamer Rest in einen gemeinsamen Topf, eigener Rest in einen eigenen Topf.
- *(Seit Version 9 entfernt)* **Bargeld-Umschläge:** in der Übersicht unter „Bargeld“. Jeder Umschlag hat einen Monatsbetrag und eine Kategorie. Die Summe ist der Betrag zum Abheben. Bis zum Tipp auf „Abgehoben“ zählt er wie offene Fixkosten, danach wird je Umschlag eine Ausgabe gebucht. Restgeld wird nicht mitgeführt.

## Update: ETFs (Version 5)
`supabase/budget.sql` noch einmal ausführen. In der Übersicht unter „ETFs“: Name, optional ISIN (wird auf Prüfziffer geprüft), monatlicher Sparplan mit Ausführungstag und Konto, was schon eingezahlt ist, und der aktuelle Depotwert.
- **Eingezahlt** zählt die App selbst: Startbetrag + jede Sparplan-Ausführung + Einmalzahlungen − Verkäufe.
- **Wert** trägst du selbst ein (z. B. aus der Banking-App); die App zeigt das Datum und erinnert nach 45 Tagen ans Aktualisieren. Daraus: Gewinn/Verlust in € und %. Es gibt keine Kursabfrage.
- Der Sparplan zählt wie Sparen: mindert „Noch frei“, ist aber keine Ausgabe (Kategorie Geldanlage). Privat/gemeinsam und Freigabe wie bei Spartöpfen (Bereich Spartöpfe).
- Keine Anlageberatung.

## Update: Verträge statt nur Versicherungen (Version 6)
`supabase/budget.sql` noch einmal ausführen (für die getrennte Freigabe). Der Tab heißt jetzt „Verträge“: Versicherungen, Arbeitsvertrag, Nebenjob, Mietvertrag, Strom, Gas, Internet, Handy, Abos, Kredit und sonstige Verträge, jeweils mit Dokument (PDF/Foto), Fragen-Chat und Kündigungsfrist.
- **Arbeitsvertrag:** Felder Arbeitgeber, Nettogehalt und nächster Zahltag. Daraus entsteht die regelmäßige Einnahme; gibt es schon ein „Gehalt“, fragt die App, ob sie es verknüpfen soll (kein doppeltes Gehalt). Standardmäßig privat.
- **Freigabe:** Versicherungen und andere Verträge (Arbeit, Miete, Handy …) werden getrennt freigegeben. Eine bestehende Freigabe für Versicherungen gilt also nicht automatisch für den Arbeitsvertrag.
- **Fragen:** z. B. „Wie viele Urlaubstage habe ich?“, „Wie lang ist die Kündigungsfrist?“, „Darf ich Haustiere halten?“.
- **Empfohlen:** Edge Function `ai` noch einmal mit dem aktuellen `supabase/functions/ai/index.ts` deployen. Der Prompt ist jetzt auf Verträge allgemein ausgelegt und weist auf gesetzliche Mindestregeln hin (z. B. Mindesturlaub). Ohne Update funktioniert es auch, die KI denkt dann aber „Versicherung“.

## Update: Rücklage-Umschläge für Fixkosten (Version 7, seit Version 9 ersetzt)
`supabase/budget.sql` noch einmal ausführen. Bei jeder Fixkosten-Position und jedem Vertrag gibt es „Aus Bargeld-Umschlag bezahlen“.
- Wählst du einen Umschlag (oder „+ Neuer Umschlag „Rücklagen““), wird er zur **Rücklage**: Den Monatsbetrag legst du selbst fest, „Abgehoben“ bucht ihn als zurückgelegt (mindert „Noch frei“, keine Ausgabe), das Geld bleibt im Umschlag.
- Am Zahltag bucht die App die Fixkosten wie bisher als Ausgabe und nimmt den gleichen Betrag automatisch aus dem Umschlag. „Noch frei“ wird dadurch nicht noch einmal belastet.
- Der Umschlag zeigt, wie viel drin ist, welche Fixkosten daraus bezahlt werden und ob das Geld bis zur nächsten Fälligkeit reicht (Annahme: Abheben jeweils zu Monatsbeginn).
- Normale Umschläge (ohne Fixkosten) verfallen weiter jeden Monat.

## Update: Umschläge einstellbar (Version 8, seit Version 9 ersetzt)
`supabase/budget.sql` noch einmal ausführen. Im Umschlag (Übersicht → Bargeld → Umschlag antippen):
- **Betrag je Abhebung** und **Rhythmus** (monatlich, vierteljährlich, halbjährlich, jährlich) ab einem **Startmonat**.
- **Abhebetag**: ab diesem Tag erscheint in der Übersicht „Bargeld abheben“. Knopf „Erinnerung in den Kalender eintragen“ legt einen wiederkehrenden Termin mit Erinnerung im Handy-Kalender an (.ics-Datei; auf dem iPhone „Zum Kalender hinzufügen“ antippen).
- **Einzelne Abhebungen anpassen**: für die nächsten Termine einen anderen Betrag eintragen (leer = normaler Betrag).
- **Fixkosten per Häkchen** wählen, mit Vorschlag für den Betrag je Abhebung. Es sind nur Fixkosten mit gleichem Besitzer wählbar (beide gemeinsam oder beide privat).
- **Stand anpassen** (Rücklagen): dazulegen, entnehmen oder den aktuellen Inhalt direkt eintragen (die Differenz wird als Korrektur gebucht).

## Update: Fixkosten aus einem Spartopf bezahlen (Version 9, ersetzt die Bargeld-Umschläge)
Läuft mit der Automatik von selbst (sonst `supabase/budget.sql` noch einmal ausführen).
- **Bezahlt aus:** Bei jeder Fixkosten-Position und jedem Vertrag „Vom Konto (normal)“ oder einen Spartopf wählen. „+ Neuer Spartopf „Rücklagen““ legt einen Topf mit monatlicher Sparrate an (Vorschlag aus den Fixkosten).
- **Was vom Konto abgeht:** Für Fixkosten aus einem Topf nichts. Vom Konto geht nur die **Sparrate des Topfs** ab, so oft wie im Topf eingestellt: monatlich, vierteljährlich, halbjährlich oder jährlich. Die Übersicht „Abbuchungen je Konto“ zählt deshalb nur die Sparrate.
- **Am Zahltag** bucht die App die Fixkosten als Ausgabe ihrer Kategorie (Statistik und Budget zählen sie mit) und nimmt den gleichen Betrag aus dem Topf. „Noch frei“ wird dadurch nicht noch einmal belastet, das hat schon die Sparrate getan.
- **Im Topf:** Sparrate, Rhythmus und Datum einstellen, Fixkosten per Häkchen zuordnen (nur gleicher Besitzer: beide gemeinsam oder beide privat), Vorschlag für die Sparrate im gewählten Rhythmus, und ob das Geld für die nächsten 12 Monate reicht.
- **Topf auflösen:** Die zugeordneten Fixkosten gehen danach wieder vom Konto ab.
- **Umstellung:** Rücklage-Umschläge wurden automatisch zu Spartöpfen mit gleichem Namen und Inhalt. Ihre Fixkosten werden daraus bezahlt. Der Abhebe-Betrag wurde zur Sparrate im gleichen Rhythmus, ab der nächsten noch nicht abgehobenen Abhebung und vom zuletzt genutzten Konto. Einzelne abweichende Beträge wurden nicht übernommen. Normale Umschläge sind entfallen, ihre bisherigen Buchungen bleiben.

## Update: Umbuchungen und Kontostand (Version 10)
Läuft mit der Automatik von selbst.
- **Umbuchung:** Beim Erfassen „Umbuchung“ wählen, dann „Von Konto“ und „Auf Konto“, z. B. 200 € von deinem Konto aufs Gemeinschaftskonto. Zählt weder als Ausgabe noch als Einnahme, „Noch frei“ bleibt gleich.
- **Dauerauftrag:** Fixkosten → „Umbuchungen (Daueraufträge)“ → Hinzufügen. Wird wie Fixkosten automatisch gebucht. „Abbuchungen je Konto“ zeigt ihn beim Absender, beim Empfänger als „+ Umbuchung“.
- **Einnahmen:** Die Konto-Auswahl heißt dort „Eingang auf“.
- **Kontostand:** Übersicht → Konten → „Stand eintragen“ (oder Einstellungen → Konten → Stand). Danach rechnet die App alles, was ab dann gebucht wird, mit: Einnahmen und Entnahmen aus Spartöpfen +, Ausgaben, Sparraten und Einzahlungen in Spartöpfe −, Umbuchungen − beim Absender und + beim Empfänger. „Monatsende ca.“ zieht zusätzlich die Fixkosten, Einnahmen, Sparraten und Daueraufträge ab, die bis Monatsende noch kommen. Fixkosten, die aus einem Spartopf bezahlt werden, gehen nicht vom Konto ab.
- **Spartopf:** Bei „Einzahlen“ und „Entnehmen“ gibt es jetzt die Auswahl, von bzw. auf welches Konto.
- **Neues Konto:** In jeder Konto-Auswahl über „＋ Konto“ (eigenes oder gemeinsames). Das Konto deines Partners legt dein Partner selbst an.
- **Wer sieht welchen Stand:** Den Stand sieht man für eigene und gemeinsame Konten. Beim Gemeinschaftskonto zählen auch private Buchungen der anderen Person mit, die darüber laufen (nur in der Summe, keine Einzelbuchung), sonst stimmte der Stand nicht.
- Die App ist nicht mit der Bank verbunden. Weicht der Stand ab (z. B. vergessene Buchung), einfach neu eintragen.

## Update: Umbuchungen bei „Frei“, Sparkonto, Beleg-Foto (Version 11)
Läuft mit der Automatik von selbst (neue Spalten und ein privater Speicher „budget-receipts“ für Belege).
- **Umbuchungen bei „Frei“:** Eine Umbuchung zählt, wenn das Geld die gewählte Ansicht verlässt. In „Nur ich“ geht eine Umbuchung vom eigenen Konto aufs Gemeinschaftskonto von „Frei“ ab, in „Gemeinsam“ kommt sie als Eingang dazu, in „Alles“ ist sie neutral (dort zählen die Ausgaben vom Gemeinschaftskonto).
- **Sparkonto:** Einstellungen → Konten → „Sparkonto“ (oder beim Anlegen über „＋ Konto“ ankreuzen). Umbuchungen dorthin gehen in jeder Ansicht von „Frei“ ab und erscheinen unter „Gespart“, Rücküberweisungen kommen wieder dazu. Ausgaben direkt vom Sparkonto ändern „Frei“ nicht (das Geld war schon gespart).
- **Beleg-Foto:** Beim Erfassen auf „Bon“ tippen: Foto aufnehmen oder ein vorhandenes Foto/Screenshot aus der Galerie wählen. Die KI liest Betrag, Datum und Kategorie, das Foto wird als Beleg an der Buchung gespeichert (abwählbar). Bei einer gespeicherten Buchung: „Ansehen“ oder „Entfernen“. Belege privater Buchungen sieht der Partner nur bei Freigabe, löschen kann sie nur, wer die Buchung ändern darf. Offline geht kein Beleg-Upload.

## Was wohin geht (Datenschutz)
| Was | Wohin |
|---|---|
| Buchungen, Fixkosten, Budgets, Policen-Text | eure Supabase-Datenbank, nur für euren Haushalt lesbar (Row Level Security) |
| Policen-PDF | Supabase Storage, privater Ordner je Haushalt; Ansehen nur über einen 10 Minuten gültigen Link |
| Frage an die Police | **nur die passenden Auszüge** (höchstens ca. 14.000 Zeichen) gehen an Cloudflare Workers AI. Laut Cloudflare kein Training, keine Speicherung. Die Auszüge können Name, Adresse und Versicherungsnummer enthalten. |
| Bon-Foto, eingescannte Policenseite | als Bild an Cloudflare (Mistral Small 3.1 bzw. Gemma), siehe `ai-setup.md` |

Antworten des Chats sind ohne Gewähr und keine Rechtsberatung. Die App zeigt zu jeder Antwort die gefundenen Stellen mit Seitenzahl, damit man selbst nachlesen kann.

## Grenzen
- Tageslimit der KI gilt gemeinsam mit der Speisekammer: 40 Text- und 10 Foto-Anfragen pro Haushalt und Tag (`ai_use()` in `schema.sql`).
- Eingescannte PDFs ohne Text: höchstens 6 Seiten auf einmal werden per KI abgeschrieben. Besser: PDF aus dem Kundenportal des Versicherers (enthält Text).
- Das automatische Buchen der Fixkosten passiert beim Öffnen der App (holt verpasste Termine nach, höchstens 60 je Eintrag).
- Kündigungsfristen: die App rechnet „Vertragsende minus Frist“ und nimmt an, dass sich Verträge um ein Jahr verlängern. Maßgeblich ist euer Vertrag.

## Tests
```
node --test tests/budget/*.test.mjs     # Rechenlogik und Policen-Suche
node tests/budget/e2e.mjs [ordner]      # Oberfläche im Demo-Modus (Playwright), optional mit Screenshots
bash tests/budget/sql.sh                # Schema gegen lokalen Postgres (Zugriffsregeln, automatisches Buchen)
bash tests/budget/sql-migrate.sh        # Umstellung Version 8 → 9 (Umschläge → Spartöpfe)
```
