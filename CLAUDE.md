# CLAUDE.md

Domácí PWA pro správu potravin (lednice, mrazák, spíž), kuchařku, plánovač, návyky a e-ink displej Živý obraz. Uživatelé: Marek a Markéta.

- Kompletní zadání: `docs/SPEC.md` – přečti před každou novou fází.
- Stack: Vite + React + TypeScript + Tailwind + vite-plugin-pwa, Supabase (Postgres, Auth, RLS, Storage, Realtime, Edge Functions, pg_cron), hosting Vercel.
- UI česky, časová zóna Europe/Prague, mobile-first, ale responzivní i pro PC (SPEC kap. 5.1).
- Aplikace musí fungovat bez AI. Claude API jen přes Edge Function `ai`, za přepínačem `ai_enabled`, s limitem útraty.
- Tajné klíče jen v Supabase secrets, nikdy ve frontendu ani v gitu.
- Soukromá data (nálady, osobní návyky, soukromé úkoly) chrání RLS. Domácí rutiny jsou společné.
- Schéma měň jen migracemi v `supabase/migrations`.
- Pracuj po fázích ze SPEC kap. 10. Na začátku fáze navrhni plán, na konci shrň stav a commitni.

## Příkazy
- `npm run dev` / `npm run build` / `npm run lint`
- `npm run db:push` – migrace do cloudu (vývoj běží rovnou proti cloudu, bez Dockeru; testy běží v transakci s ROLLBACK, lokální Supabase zatím není potřeba)
- `npm run db:test` – RLS testy (`supabase/tests/*.sql`, běží v transakci s ROLLBACK)
- `npm run db:types` – přegenerovat `src/lib/database.types.ts`
- Supabase CLI je devDependency (`npx supabase …`), u hosted příkazů nutné `--remote`.

## Aktuální stav
- Fáze 1 (rozpracováno): kostra, migrace + RLS testy, přihlášení (odkaz + OTP kód), domácnost, pozvánky, PWA – hotovo v kódu.
  Nasazeno: https://planovac-topaz.vercel.app (Vercel, auto-deploy z main).
  Přihlášení (rozhodnuto 2026-11-03): bez vlastního SMTP, výchozí šablony e-mailů. Na iPhonu
  se odkaz z e-mailu zkopíruje a vloží do PWA (`src/lib/authLink.ts` → verifyOtp s token_hash);
  pole bere i 6místný kód, kdyby se později přidalo SMTP + {{ .Token }} v šablonách.
  Ověřeno na obou iPhonech (2026-11-04) – fáze 1 hotová.
- Fáze 2 hotová (ověřeno uživatelem 2026-11-05): Sklad (seznam + mapa, filtry, přesun přetažením na PC),
  Přidat (rychlé/ruční, dávkové přidávání), akce u položky, „Zachraň dnes“, Nastavení (editor zón,
  kategorie, produkty, dny varování), realtime (`src/stock/`).
  Zásoby se mění jen přes RPC (add/take/open/move/adjust_stock).
- Fáze 3 hotová (ověřeno 2026-11-06): sken (BarcodeDetector / @zxing/browser, ruční zadání),
  Edge Function `off-lookup` (nasazená, cache `off_cache`), předvyplnění produktu + odhad kategorie,
  přiřazení kódu k existujícímu produktu, přehled na Dnes (prošlé/dnes/brzy/otevřené → filtr Skladu).
  Push notifikace: původně NE, změna 2026-12-09 – web push přijde ve fázi 3 SPEC-navyky (uzávěrka, ranní plán, review).
- Fáze 4a hotová (ověřeno 2026-11-06): kuchařka s kapitolami (`src/kitchen/`, `src/pages/kitchen/`), suroviny
  + aliasy (seed ~180) a párování (`kitchen/parse.ts`: parser řádků + kmenové párování), stav mám/prochází/chybí,
  recept z fotky/odkazu/textu, fotky v Storage `recipe-photos`, Edge Functions `recipe-import` (JSON-LD)
  a `ai` (status, recipe_extract; Claude přes `output_config.format` json_schema; útrata v `ai_usage`).
  Klíč `ANTHROPIC_API_KEY` je nastavený; funkce ho čistí (uvozovky/mezery) a hlásí špatný tvar.
- Fáze 4b (v kódu, čeká na test): nákupní seznam v záložce Plánovač (`src/shopping/`, `src/pages/planner/`,
  RPC `add_shopping_items` slučuje stejnou surovinu), „Uvařeno“ (`kitchen/CookSheet.tsx`, RPC `cook_recipe`
  odečte kusy + cook_log), „Co uvařit?“ (`kitchen/suggest.ts`, `/co-uvarit`, karta na Dnes), „Dokoupit“ u položky skladu.
  Další: 4c účtenka → sklad (+ odškrtnuté z nákupu). Plán jídel a AI nápady mimo kuchařku vypuštěny.
- Fáze 5a (v kódu, čeká na test): úkoly v Plánovači (`src/tasks/`, `pages/planner/TasksPage.tsx`), RLS: sdílené vidí
  domácnost, soukromé jen vlastník; RPC `set_task_done` (opakování → další výskyt, vrácení ho smaže), Top 3 na Dnes,
  klávesy N/R/T. Další: 5b návyky/rituály/nálady/statistiky, 5c deník. Import z Plánovače vypuštěn, 4c účtenka odložena.
- Fáze 5b (v kódu, čeká na test): návyky (`src/habits/`, Plánovač → Návyky, detail s historií), denní záznam
  nálada + radost (Plánovač → Radost, karty na Dnes). Tabulky habits / habit_logs / day_entries jsou jen pro vlastníka.
  Rituály vypuštěny.
- Fáze 5c (v kódu, čeká na test): deník (`src/journal/`, `src/pages/journal/`, /denik), kapitoly soukromé/sdílené
  (výchozí Myšlenky + Deník přes RPC `ensure_journal_defaults`), fotky v Storage `journal-photos`
  ({household}/{owner}/{entry}/…), rychlá Myšlenka, řádky → úkoly. Další: fáze 6 (Živý obraz).
- Fáze 6 (v kódu, čeká na test): Živý obraz v DB (migrace 20261108*: `display_pins`, `display_config`, pg_net + pg_cron job
  `push-display` každou minutu), Nastavení → Živý obraz (klíč, pole, náhled, Odeslat teď), „📟 Na displej“ (`src/display/`)
  u úkolu, zápisu a položky skladu, karta „Na displeji teď“ na Dnes. Klíč je nastavený, první odeslání 200 OK (2026-11-08).
  Změna 2026-11-08: jídelníček (`meal_plan`, `src/meals/`, Plánovač → Jídlo), displej posílá jídlo + společné úkoly
  (dnes / týden), osobní návyky NIKDY (rutiny ano – SPEC-navyky fáze 2); úkoly výchozí soukromé. Automatická pole displeje ve výchozím stavu VYPNUTÁ –
  na displej jde jen to, co uživatel pošle 📟 (i jídlo, s platností do dne jídla). Úkol po termínu červeně,
  Hotové po dnech dokončení s časem + načíst starší. Zbývá fáze 7 (zbytek AI).
- Fáze 4c (v kódu, čeká na test): `ai` feature `receipt_photo` (nasazeno), `pages/UnpackPage.tsx` „Vybalit nákup“
  z účtenky nebo z košíku nákupního seznamu; nové produkty se zakládají, cena se ukládá k produktu.
- 2026-11-08 (v kódu, čeká na test): pozvánka jde přijmout i s vlastní domácností – RPC `switch_household`
  (sám → stará domácnost se smaže i s daty, jinak ji opustí a správu převezme nejstarší člen), souhrn
  `current_household_summary` + potvrzení na `/pozvanka/:token`. Naplnění položky `stock_items.fill_level`
  (2 plná / 1 půlka / 0 prázdná, RPC `set_stock_fill`, `stock/FillControl.tsx`), při prázdné nabídne nákupní seznam.
  Výběr místa: vybraná buňka plnou barvou s fajfkou, v pickeru bez barev expirace.
- 2026-11-09 (v kódu, čeká na test): naplnění jen u položek mimo „ks“ (`hasFill`); úkoly rozdělené
  Dnes / Tento týden / Dlouhodobé (`tasks.horizon`, termín dnes/po termínu → vždy Dnes, přesun šipkou
  nebo na PC přetažením, `tasks/dates.ts` taskBucket/movePatch); Plánovač → Chata (`cottage_items`,
  Na chatu / Do Prahy, zabaleno, „Znovu příště“); kuchařka začíná Obsahem kapitol (`?kapitola=`);
  Deník ve spodní liště (6 položek). Automatická pole displeje s úkoly stále jen podle termínu.
  Úkoly pracovní / osobní (`tasks.is_work`, indigo pruh + „Práce“), stránka úkolů ve stylu Todoistu:
  karta nového úkolu s vlastnostmi (sekce, Jen já/Společný, Osobní/Pracovní – výchozí Dnes · Jen já · Osobní,
  drží se jen v paměti do restartu aplikace), jediná ikona filtru (Všechny výchozí / Hotové / Jen osobní /
  Jen pracovní), u každého úkolu ikony 1 postava / 2 postavy a domeček / kufřík, sekce sbalitelné, barevné termíny.
- 2026-11-11: kuchařka „Babičovy dobroty“ (PDF z Google Docu) + 7 receptů z odkazů naimportována přímo do DB
  (19 receptů, kapitoly Koření / Svačiny / Zavařování, 3 fotky; podklady a SQL v `import/`, mimo git).
  Párování surovin (`kitchen/parse.ts` stemMatches) už nebere jiná slova ani přídavná jména (kurkuma ≠ kuře).
- ePaper „Přehled týden + ToDo“ (`docs/SPEC-epaper.md`, pořadí: 1 todo_dnes → 4 flotila → 2 iCal → 3 akce Dejvice).
  2026-12-02 bod 1 v kódu, čeká na test: `tasks.display_at` („Na displej – dnes“, ikona monitoru v sekci Dnes,
  v detailu i v kartě nového úkolu), hodnota `todo_dnes` (`_display_todo`, max 8 řádků po 32 znacích, `\n` – ověřit
  na displeji), o půlnoci se vyprázdní sama, nesplněné z minulých dnů jen nabídne. Společné hodnoty se posílají
  po dávkách max. 10. Karta nového úkolu má výběr termínu. Do kalendáře (iCal) jen úkoly s volbou „do kalendáře“.
  2026-12-02 bod 4 nasazen: tabulka `display_feeds` (globální, zapisuje jen Edge Function `display-feeds`, bez JWT,
  max 1 stažení / 10 min; chyba nepřepíše hodnotu), parser `functions/_shared/flotila.ts` (dpp.cz/vanoce: h3 vozidlo
  + li „Středa 2. prosince 2026 – 15/1“ / „Pracovní dny – 23/2“). Text max 95 znaků: když se tvar „T3 → 7 · …“
  nevejde, použije „tram 7, 15 · bus 175 · trolejbus 59“. Cron `display-feeds` každou hodinu, čas hlídá
  `display_feeds_cron()` v pražském čase (5:00 flotila). Ruční spuštění: Nastavení → Živý obraz → Z webu.
  Typy: `npm run db:types` s novým CLI funguje.
  2026-12-02 bod 2 nasazen, čeká na test na displeji: varianta B – vlastní iCal feed, Edge Function `calendar-ics`
  (bez JWT, GET `?t=<token>`, token v `display_config.ics_token`, RPC `display_ics_token`, reset jen správce).
  Úkoly `tasks.in_calendar` + volitelný `tasks.due_time` (bez času celodenní, s časem 1 h); ve feedu jen SPOLEČNÉ
  nesplněné, od včera na 120 dní (SQL `calendar_ics_events`, jen service role). „Kalendář“ v kartě nového úkolu
  udělá úkol společným. Adresa: Nastavení → Živý obraz → Kalendář na displeji. Ověřeno na displeji (2026-12-02).
  2026-12-02 bod 3 nasazen: `display-feeds` job `akce` → `akce_dejvice`. Zdroj jen praha6.cz
  (`/cs/akce/akce-rozcestnik.html`, všechny akce v jedné stránce; místo z JSON-LD na stránce akce, max 15 dotazů
  s pauzou). Ostatní kandidáti (Planetum = JS aplikace, Kudy z nudy, prague.eu) nepoužitelné. Výběr bodováním bez AI
  (`functions/_shared/akce.ts`: děti/Mikuláš/trh/advent/venku +, výstavy/senioři/přednášky −, Dejvice +3, celá
  Praha 6 povolená, víkend +1, víc akcí v jeden den povoleno, 3 akce / ~180 znaků). Cron neděle 19:00 Praha
  (`display_feeds_cron`), v Nastavení → Z webu tlačítko + „Proč tyhle“ s body. Všechny 4 body ePaperu hotové.
  2026-12-03 (migrace 20261203100000 nasazena, čeká na test na displeji): `todo_dnes` jako zaškrtávací
  seznam – „☐ úkol“, hotový zůstává „☑ úkol“ (bez přeškrtnutí), při přetečení mají přednost nesplněné; ikona displeje
  v aplikaci platí i pro hotový (lze sundat).
  2026-12-03 nasazeno: dny otevřených dveří školek v iCal feedu. Tabulka `calendar_extra` (jen čtení pro členy,
  plní import) jde do `calendar_ics_events` jen na nadcházející měsíc. Řádky se stejným `group_title` se po dnech
  sloučí do jedné celodenní události („DOD školky: Motýlek 9:30, Vokovická 16“). Zdroj:
  `../skolky-p6/data/ms_praha6_dod.csv` + soukromé školky a termíny zápisu ve `scripts/skolky-dod.py`.
  Po změně CSV vygeneruj SQL skriptem znovu a pusť ho přes `supabase db query` (zdroj se celý přepíše).
- 2026-12-09 (migrace 20261209100000 nasazena, čeká na test): modulární opakování úkolů – `tasks.recurrence`
  jako „jednotka:interval[:dny]“ (d:2 obden, w:1:3 každou středu, w:2:1,4, m:1, y:1; staré hodnoty převedeny),
  SQL `next_due` + `tasks/recurrence.ts` (popisky, zarovnání termínu na nejbližší vybraný den), `RecurrencePicker`
  v detailu úkolu i v kartě nového úkolu (pilulka „Opakovat“). Deník receptu `recipe_notes` (poznámka, datum,
  fotky v `recipe-photos/{hh}/{recept}/notes/`), `kitchen/RecipeNotes.tsx` na stránce receptu.
  Do DB přidány recepty Jablečný perník (fotka z `import/fotky`), Kváskový chleba, Focaccia (`import/import-recepty-2.sql`).
  Fotky do Storage: `npx supabase --experimental storage cp <soubor> ss:///recipe-photos/<cesta> --remote --yes`.
- SPEC-navyky (`docs/SPEC-navyky.md`, fáze 1 → 2 → 3 → 4, po každé čekat na pokyn).
  Fáze 1 (2026-12-09, migrace 20261209200000 nasazena, DB testy `habits_v2.sql` OK, UI čeká na test):
  `habits` rozšířené (kind osobni/rutina, schedule_type daily/every_n_days/weekdays + every_n/weekdays/anchor_date,
  day_part, cue, stack_after, bundle, min_version, identity, make_tasks, status active/paused/archived, paused_until,
  active_from); staré sloupce schedule/days/per_week/archived/kind/show_on_display zrušeny (Sport 3× týdně → obden).
  `habit_occurrences` (planned/done/done_min/skipped/missed) = zdroj statistiky, mění se jen RPC `habit_mark`.
  `tasks.habit_id/habit_date` – úkoly z návyků zakládá `_habit_ensure` (trigger po změně návyku + `habits_roll`).
  Synchronizace úkol ⇄ výskyt jen triggery `tasks_habit_sync` / `habit_occurrences_sync`. Propadlé a přeskočené
  úkoly z návyků se MAŽOU (historie je ve výskytech). Cron `habits-roll` každou hodinu v :01 UTC (idempotentní),
  klient volá `habits_roll(hh)` při načtení. UI: `src/habits/` (HabitWizard 7 kroků, HabitParts, schedule.ts
  statistiky), úkol z návyku v `TaskSheet` = Hotovo / Minimum / Přeskočit, bez displeje a kalendáře, Top 3 ho
  automaticky nedoplňuje. Zápisy „druh + poznámka“ (habit_logs) zůstaly v DB, UI je už nepoužívá.
  Fáze 2 (2026-12-09, migrace 20261209300000 nasazena, test `display_rutina.sql` OK, čeká na test na displeji):
  hodnoty `rutina_dnes` + `rutina_stav` (`_display_rutina`, filtr kind = 'rutina' na serveru, přeskočené se
  neukazují, „!“ = včera propadlo), limity `settings.display_todo_lines` / `display_rutina_lines` (výchozí 4 + 4,
  Nastavení → Živý obraz → Rámeček ToDo). Dirty při změně rutiny / jejího výskytu (`_display_habit_dirty`).
  Společných hodnot je teď >10 → odesílají se ve 2 dávkách.
- Edge Functions: `npx supabase functions deploy <name> --use-api --yes` (bez Dockeru).
- SPEC rozšířen o Deník (fáze 5) a ruční odesílání na displej `display_pins` (fáze 6), `handwriting_notes` (fáze 7).
- PWA: HTML se načítá NetworkFirst (jinak Safari po odkazu z e-mailu spustilo starou verzi).
- Uživatel pushuje sám (Claude nemá přihlášení ke GitHubu).
<!-- Tuto sekci po každé fázi aktualizuj. -->
