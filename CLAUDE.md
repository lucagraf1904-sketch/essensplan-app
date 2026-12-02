# Speisekammer (essensplan-app)

Eigenes Projekt. Sprache der App und Doku: Deutsch. Siehe `README.md`.

## Getrennt davon: Haushaltskasse
Die Budget-App ist ein eigenes Repo (`lucagraf1904-sketch/budget-app`). Hier nichts dafür ändern.
Gemeinsam genutzt wird dasselbe Supabase-Projekt. Die Budget-App verlässt sich auf:
- `supabase/schema.sql` (`households`, `my_household()`)
- Tabelle `log` (nur lesend, Spalten `id, item_name, category, price, at, by_user, type`)
- Edge Function `ai` (Aktion `policy`, Foto-Arten `expense`, `doc`)
Diese Teile abwärtskompatibel ändern. Bei Schema-Änderungen den Schnappschuss `tests/budget/speisekammer-schema.sql` im Repo `budget-app` mitziehen.
