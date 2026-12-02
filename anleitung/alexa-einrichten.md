# Alexa einrichten (Skill „Meine Speisekammer“, Entwicklermodus, kostenlos)

Es entstehen keine Kosten: Der Skill wird nicht veröffentlicht, er läuft nur auf Geräten deines Amazon-Kontos (Echo Dot 5 ×3). Der Server ist die Supabase Edge Function `alexa`.
Geheime Schlüssel gehören nie in den Chat. Die Skill-ID (`amzn1.ask.skill.…`) ist kein Passwort, trage sie trotzdem nur im Supabase-Dashboard ein.

## 1. Supabase (ca. 5 Minuten)
1. **SQL Editor** → neue Abfrage → Inhalt von `supabase/alexa.sql` einfügen → **Run**. (Legt die Tabellen für die Koppelung an, mehrfach ausführbar.)
2. **Edge Functions** → **Deploy a new function** → im Editor den Inhalt von `supabase/functions/alexa/index.ts` einfügen → **Deploy**. Danach in den Einstellungen der Function **Verify JWT ausschalten** (Alexa sendet keinen Supabase-Schlüssel).
3. Die Adresse der Function kopieren: `https://<dein-projekt>.supabase.co/functions/v1/<name-der-function>` (der Name kann vom Dashboard automatisch vergeben sein, nimm die angezeigte Adresse).
4. Wichtig: Wenn die Function `reminders` (`dynamic-handler`) noch nicht mit dem Stand von v70 neu bereitgestellt ist, das gleich miterledigen (Badartikel aus der Ablaufnachricht).

## 2. Amazon Developer Console (ca. 10 Minuten)
1. https://developer.amazon.com/alexa/console/ask → mit **demselben Amazon-Konto** anmelden, mit dem die Echos eingerichtet sind. Gratis-Konto anlegen, falls gefragt (Name, Land; keine Zahlungsdaten nötig).
2. **Create Skill** → Name „Meine Speisekammer“ → Sprache **German (DE)** → Typ **Custom** → Hosting **Provision your own** → Vorlage **Start from scratch** → anlegen.
3. Links **Interaction Model → JSON Editor**: den Inhalt von `alexa/interaction-model.de-DE.json` komplett einfügen → **Save** → **Build Skill**. (Aufrufname: „meine speisekammer“.)
4. Links **Endpoint** → **HTTPS** → bei „Default Region“ die Supabase-Adresse eintragen, darunter die Option **„My development endpoint is a sub-domain of a domain that has a wildcard certificate“** wählen → **Save Endpoints**.
5. **Skill-ID** kopieren (Reiter „Endpoint“ oder Skill-Übersicht, beginnt mit `amzn1.ask.skill.`).
6. Zurück in Supabase → **Edge Functions → Secrets** → neues Secret `ALEXA_SKILL_ID` mit dieser ID anlegen. Die Function danach neu starten (erneut deployen), damit sie das Secret sieht.
7. Links **Build → Permissions**: Schalter für **Reminders**, **Timers** und **Lists Read/Write** einschalten (nur nötig für Timer, Erinnerung und Listenabgleich).
8. Reiter **Test** → oben auf „Development“ stellen. Danach ist der Skill auf deinen Echos nutzbar.

## 3. In der App
1. **Einstellungen → Alexa**: Schalter „Alexa nutzen“ an, dann die Funktionen einzeln ein- oder ausschalten.
2. **🔗 Code erzeugen** (4 Ziffern, 10 Minuten gültig).
3. Zum Echo: „Alexa, öffne meine Speisekammer“ → „verbinde mit Code 1 2 3 4“.
4. Berechtigungen (Timer, Erinnerung, Listen): Beim ersten Mal schickt der Skill eine Karte in die **Alexa-App**; dort **Berechtigungen erteilen**.

**Nach einem Update des Skills (z. B. v75):** In der Developer Console den Inhalt von `alexa/interaction-model.de-DE.json` erneut im **JSON Editor** einfügen → **Save** → **Build Skill**. Die Function selbst wird beim Push automatisch deployt. Ohne das neue Modell kennt Alexa die neuen Sätze nicht.

Beispiele: „Alexa, frag meine Speisekammer, was es heute zu essen gibt“ · „…lies das Rezept vor“ (dann „weiter“) · „…haben wir Milch“ · „…setze Eier auf die Einkaufsliste“ · „…ich habe fertig gekocht“ · „…stelle einen Timer auf zehn Minuten“.

## Komplette Steuerung (seit v75)
- **Plan:** „Heute gibt es Spaghetti“ / „Morgen gibt es Lachs“, „Tausche das Abendessen“, „Was gibt es diese Woche?“. Unbekannte Gerichte legt der Skill als schlichtes eigenes Gericht ohne Zutaten an.
- **Gegessen melden:** „Ich habe fertig gekocht“, „Wir haben Pizza gegessen“, „Heute wird nicht gekocht“. Die App fragt beim nächsten Öffnen, was aus dem Vorrat abgebucht wird („Was wurde gegessen?“, Name vorbelegt).
- **Vorrat:** abfragen, hinzufügen (auch „drei Butter“), entfernen, aufgebraucht, weggeworfen (zählt als Verlust), „Was läuft bald ab?“.
- **Einkaufsliste:** hinzufügen, streichen, vorlesen, „Setze fehlende Zutaten auf die Einkaufsliste“, Abgleich mit der Alexa-Liste.
- Jede Gruppe ist in der App unter Einstellungen → Alexa einzeln schaltbar (11 Schalter).

## Grenzen (ehrlich)
- Nicht auf einem echten Echo getestet; die Logik der Function ist mit Testanfragen geprüft. Die Alexa-Schnittstellen für Listen, Timer und Erinnerungen sind nach bestem Wissen angebunden, das genaue Verhalten (z. B. Listen-Endpunkt) weiß ich nicht sicher.
- Ansagen auf allen Echos von allein („Abendessen in einer Stunde“) sind für private Skills nicht möglich. Es gibt nur: auf Zuruf („Was läuft bald ab?“) und Alexa-Erinnerungen, die du per Zuruf anlegst.
- Die Amazon-Signatur der Anfragen wird nicht geprüft (nur Skill-ID und Zeitstempel). Ohne Koppelung passiert nichts; für eine Veröffentlichung wäre die Prüfung Pflicht.
- Rezept vorlesen geht nur mit gespeicherten Kochschritten (Import per Link/Foto). Für die Start-Gerichte ohne Schritte liest Alexa Zutaten, Methode und Dauer vor.
- Der Plan für Alexa wird aktualisiert, wenn die App den Plan speichert oder den Plan-Tab öffnet. Stand „heute“ ist also so aktuell wie der letzte Plan-Besuch.
- „Gekocht“ per Alexa hakt den Abend ab; abgebucht wird erst, wenn jemand die App öffnet und die Frage „Was wurde verbraucht?“ beantwortet.
- Artikel per Sprache kommen mit Kategorie „Sonstiges“ und Menge 1 in den Vorrat; Ablaufdatum und Kategorie ergänzt du in der App. Die Spracherkennung für freie Artikelnamen (Slot „AMAZON.SearchQuery“) ist bei seltenen Wörtern ungenau.
- Mehrere Amazon-Konten: Jedes Konto braucht einmal den Koppel-Code; der Skill läuft aber nur auf Geräten des Konto-Inhabers (Entwicklermodus).
