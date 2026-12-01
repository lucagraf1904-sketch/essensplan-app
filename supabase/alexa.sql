-- ---------- Alexa-Anbindung (Skill „Meine Speisekammer“) ----------
-- Koppelung ohne OAuth: Die App erzeugt einen 4-stelligen Code (10 Minuten gültig). Auf dem Echo sagt jemand
-- „Alexa, öffne meine Speisekammer“ und dann „verbinde mit Code 1234“. Die Edge Function „alexa“ merkt sich die Alexa-Nutzer-ID
-- und ordnet sie dem Haushalt zu. Mehrfach ausführbar.
create table if not exists alexa_links (
  user_id text primary key,                       -- Alexa-Nutzer-ID aus der Anfrage (gilt für alle Echos desselben Amazon-Kontos)
  household_id uuid not null references households(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists alexa_codes (
  code text primary key,
  household_id uuid not null references households(id) on delete cascade,
  expires_at timestamptz not null
);
alter table alexa_links enable row level security;
alter table alexa_codes enable row level security;
drop policy if exists alexa_links_read on alexa_links;
create policy alexa_links_read on alexa_links for select using (household_id = my_household());
-- alexa_codes: keine Policy, Zugriff nur über die Funktionen unten und über die Edge Function (Service-Schlüssel)

create or replace function alexa_make_code() returns text
language plpgsql security definer set search_path = public as $$
declare hh uuid := my_household(); c text; n int := 0;
begin
  if hh is null then raise exception 'Kein Haushalt'; end if;
  delete from alexa_codes where expires_at < now() or household_id = hh;
  loop
    c := lpad((floor(random() * 10000))::int::text, 4, '0');
    begin
      insert into alexa_codes(code, household_id, expires_at) values (c, hh, now() + interval '10 minutes');
      return c;
    exception when unique_violation then
      n := n + 1; if n > 20 then raise exception 'Kein freier Code'; end if;
    end;
  end loop;
end $$;

create or replace function alexa_unlink_all() returns void
language sql security definer set search_path = public as $$
  delete from alexa_links where household_id = my_household();
$$;
