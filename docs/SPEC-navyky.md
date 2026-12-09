# SPEC: Návyky a domácí rutiny (Atomové návyky), úkoly z návyků, večerní uzávěrka, push, displej

Verze 1 · prosinec 2026 · zadání pro Claude Code

---

## 0. Kontext

Marek má problém s nepravidelností: návyk chvíli dělá, pak tři dny nic. Doma je bordel a svačiny na zítra se nepřipravují.
Aplikace má fungovat jako **trenér podle knihy Atomové návyky** (James Clear): pomoct naplánovat, připomenout,
zmenšit laťku, když se nedaří, a ukázat poctivou statistiku.

Zásady:
- **Vše funguje bez AI.** Žádné volání Claude API v tomto zadání.
- **Rozšiř existující modul Návyky**, nevymýšlej paralelní. Existující návyky a jejich historie se nesmí ztratit.
- **Použij existující pushování na Živý obraz** (příznak „je co poslat“ + minutová úloha + dávky po 10 hodnotách). Nový mechanismus nevymýšlej.
- **Použij existující Úkoly.** Úkoly z návyků jsou normální úkoly s vazbou na návyk, ne nová entita.
- **Změna rozhodnutí:** do aplikace se přidávají **push notifikace** (web push v PWA). Aktualizuj `docs/SPEC.md` a `CLAUDE.md`, kde stojí „žádné push notifikace“.
- **Změna pravidla displeje:** dosud „na displej nikdy nejdou návyky“. Nově: **osobní návyky nikdy, domácí rutiny (společné) ano.** Nálady dál nikdy. Uprav dokumentaci.
- Pořadí práce: **Fáze 1 → 2 → 3 → 4**. Po každé fázi commit a krátké hlášení (viz kap. 7). S další fází nezačínej bez Markova pokynu.

---

## 1. Datový model (Fáze 1)

### 1.1 Návyk: jeden model, dva typy

Rozšiř existující tabulku návyků (nebo ji migruj) o:

| Pole | Typ | Popis |
|---|---|---|
| `kind` | `osobni` \| `rutina` | **osobní** = soukromý (vidí jen vlastník, RLS jako dnes); **rutina** = domácí rutina, společná pro celou domácnost |
| `name` | text | např. „Cvičení“, „Svačiny na zítra“ |
| `schedule_type` | `daily` \| `every_n_days` \| `weekdays` | denně / každý N-tý den / vybrané dny v týdnu |
| `every_n` | int (≥2) | pro `every_n_days` (obden = 2) |
| `weekdays` | int[] (1=po … 7=ne) | pro `weekdays`; „1× týdně“ = jeden vybraný den |
| `anchor_date` | date | od kdy plán běží; pro `every_n_days` se dny počítají pevně od tohoto data (neposouvají se podle splnění) |
| `day_part` | `rano` \| `den` \| `vecer` \| null | část dne, kvůli řazení a pro „kdy“ |
| `cue` | text | **Kdy a kde** (zákon 1 „zřejmý“), např. „Po večeři v kuchyni“ |
| `stack_after` | text | **Navázání na existující zvyk** („Až dojím večeři…“) |
| `bundle` | text | **Spojení s něčím příjemným** (zákon 2 „přitažlivý“), např. „pustím si podcast“ |
| `min_version` | text | **2minutová verze** (zákon 3 „snadný“), např. „dát do krabičky aspoň ovoce“ |
| `identity` | text | **Identita** (zákon 4 „uspokojivý“), např. „člověk, který se stará předem“ |
| `make_tasks` | bool | generovat úkoly do ToDo (výchozí `true` u nových, `false` u migrovaných) |
| `status` | `active` \| `paused` \| `archived` | |
| `paused_until` | date \| null | pauza do data (dovolená, nemoc) |
| `owner_id` | uuid | u osobního vlastník; u rutiny zakladatel |
| `household_id` | uuid | |

Všechna pole ze zákonů 1–4 jsou **volitelná**, ale formulář je nabízí (viz 2.2).

Migrace stávajících návyků: `kind = osobni`, `schedule_type = daily`, `anchor_date` = datum vytvoření, `make_tasks = false`. Historie odškrtnutí se převede do `habit_occurrences` (1.2).

### 1.2 Výskyt návyku: jediný zdroj pravdy pro statistiku

Nová tabulka `habit_occurrences`:

| Pole | Popis |
|---|---|
| `habit_id`, `date` | unikátní dvojice |
| `status` | `planned` \| `done` \| `done_min` \| `skipped` \| `missed` |
| `completed_by` | uuid (u rutiny kdo odškrtl; ukládat, ve statistice zatím nezobrazovat po osobách) |
| `completed_at` | timestamp |
| `task_id` | vazba na vygenerovaný úkol (nullable) |

- `done` = splněno, `done_min` = splněna 2minutová verze (**počítá se jako splněno**, ve statistice se jen zvlášť uvádí počet).
- `skipped` = vědomě přeskočeno (nemoc, chata…), **do statistiky se nepočítá** (ani jako plán, ani jako výpadek).
- `missed` = den skončil a nic. Nastaví ho noční úloha.

RLS: výskyty osobního návyku vidí jen vlastník; výskyty rutiny celá domácnost.

### 1.3 Úkoly z návyků

Do existující tabulky úkolů přidej `habit_id` (nullable) a `habit_date` (nullable).

- Úkol z **osobního** návyku: soukromý („Jen já“), osobní, termín = daný den, sekce Dnes.
- Úkol z **rutiny**: společný, termín = daný den, sekce Dnes.
- Název úkolu = název návyku. V detailu úkolu je vidět `cue` a `min_version`.
- Úkol z návyku **nejde** přidat „Na displej – dnes“ ani „Do kalendáře“ (rutina jde na displej vlastní hodnotou, viz Fáze 2; osobní nikdy).
- **Odškrtnutí úkolu = odškrtnutí výskytu** a naopak (obousměrně, včetně zrušení odškrtnutí). Řeš to na jednom místě (DB trigger nebo jedna serverová funkce), ať se to nerozjede.
- U úkolu z návyku jsou místo „Smazat“ akce: **Hotovo**, **Hotovo – jen minimum**, **Přeskočit dnes**.

---

## 2. Chování (Fáze 1)

### 2.1 Generování úkolů

- Noční úloha (napoj se na existující půlnoční běh, pražský čas, pozor na přechod letního času):
  1. Všechny včerejší výskyty ve stavu `planned` → `missed`. Jejich úkoly se **nepřenášejí** na další den. Uzavři je (skryj z Dnes, v historii zůstanou jako nesplněné).
  2. Pro každý `active` návyk, který má dnes podle plánu výskyt a není v pauze, vytvoř výskyt `planned`, a pokud `make_tasks`, i úkol.
- Když se návyk založí nebo upraví v průběhu dne a dnes má výskyt, vytvoř dnešní výskyt (a úkol) hned.
- Změna plánu platí **jen do budoucna**. Minulé výskyty se nemění. Dnešní `planned`, který podle nového plánu dnes není, se smaže i s úkolem.
- Pozastavení nebo archivace: budoucí výskyty se negenerují, dnešní `planned` se smaže.
- Návyk lze odškrtnout i bez úkolů (`make_tasks = false`) přímo v seznamu Návyky. Výskyt se vytváří vždy, úkol jen při `make_tasks`.

### 2.2 Formulář nového návyku (průvodce)

Krok za krokem, každý krok jde přeskočit:
1. Název + typ: **Osobní návyk** / **Domácí rutina (společná, jde na displej)**
2. Jak často: denně / obden / každý N-tý den / vybrané dny (1× týdně = jeden den), od kdy
3. **Kdy a kde?** (`day_part` + `cue`) · **Navážu to na…** (`stack_after`). Nápověda: „Až udělám X, udělám Y.“
4. **Co mi to zpříjemní?** (`bundle`)
5. **2minutová verze**. Nápověda: „Co nejmenšího stačí, aby se to počítalo?“
6. **Kým se tím stávám?** (`identity`). Nápověda: „Jsem člověk, který…“
7. Generovat úkoly do ToDo? (výchozí ano)

**Měkký limit:** když má uživatel už 2 aktivní osobní návyky se splněním pod 80 % za posledních 21 dní, průvodce ukáže upozornění:
„Doporučení z Atomových návyků: nejdřív upevni rozjeté návyky. Chceš tenhle dát do zásobníku ‚Chci časem‘?“
Volby: **Do zásobníku** (`status = paused`, bez data) / **Přesto přidat**. Nic se neblokuje.

### 2.3 „Nikdy nevynechej dvakrát“

- Když je **předchozí plánovaný výskyt** návyku `missed` a dnešní je `planned`, dnešní výskyt je **důležitý den**:
  - v aplikaci (úkol i seznam návyků) štítek **„Nevynechej dvakrát“** a zvýrazněná 2minutová verze: „Dnes stačí: {min_version}“
  - na displeji (jen rutina) prefix `!` (viz Fáze 2)
- Přeskočené (`skipped`) výskyty se při hledání „předchozího“ přeskakují.
- Po **3 a více** `missed` v řadě nabídne aplikace u návyku kartu **Restart**: „Pauza se stane. Začni znovu, klidně jen 2minutovou verzí.“ Tlačítka: **Začít znovu od zítra** (nový `anchor_date`) / **Zmenšit návyk** (otevře editaci na kroku 5) / **Pozastavit**. Žádný text s výčitkou.

### 2.4 Statistika (stejná pro osobní i rutinu)

Na detailu návyku:
- **„X z Y“ za posledních 7 a 30 dní** (Y = výskyty kromě `skipped`, X = `done` + `done_min`) + procenta
- z toho kolikrát jen minimum
- **Nevynechal(a) dvakrát:** kolikrát po výpadku následovalo splnění / kolik bylo výpadků
- mřížka posledních 8 týdnů (barva podle stavu, přeskočené šedě)
- série se může ukázat, ale **hlavní číslo je X z 30**, ne série
- **Hlasy pro identitu:** „{X} hlasů pro: {identity}“ (X = splněné za 30 dní)

Přehled na záložce Návyky: seznam aktivních (osobní moje + rutiny domácnosti), dnešní stav, X/30. Sekce „Chci časem“ a „Pozastavené“.
Rutiny vidí a odškrtává kdokoli z domácnosti; osobní jen vlastník.

Po odškrtnutí krátká zpětná vazba (toast): „+1 hlas pro: {identity}“ (když `identity` chybí: „Hotovo ✓“).

### 2.5 Akceptační kritéria (Fáze 1)

1. Založím osobní návyk „Cvičení“, obden od dneška, s úkoly → v Úkolech Dnes mám soukromý úkol „Cvičení“; Markéta ho nevidí; zítra úkol není, pozítří je.
2. Založím rutinu „Svačiny na zítra“, denně → oba vidíme společný úkol v Dnes; Markéta ho odškrtne → u mě je odškrtnutý úkol i výskyt v Návycích (realtime).
3. Odškrtnu návyk v seznamu Návyky → odpovídající úkol je hotový. Zruším odškrtnutí úkolu → výskyt je zpět `planned`.
4. Nesplním „Cvičení“ → po půlnoci je výskyt `missed`, úkol se nepřenesl; při dalším plánovaném dni má úkol štítek „Nevynechej dvakrát“ a text 2minutové verze.
5. Dám „Hotovo – jen minimum“ → ve statistice se počítá do X a zároveň do „z toho minimum“.
6. Dám „Přeskočit dnes“ → statistika X z Y se nezmění (Y nezahrnuje přeskočený den) a další den není „důležitý“.
7. Mám 2 osobní návyky pod 80 % a zakládám třetí → upozornění s volbou „Do zásobníku“.
8. Stávající návyky po migraci mají zachovanou historii a nevytvářejí úkoly, dokud to nezapnu.
9. Úkol z návyku nemá volbu „Na displej – dnes“ ani „Do kalendáře“.

---

## 3. Živý obraz: rutina pod ToDo (Fáze 2)

Displej zůstává **jedna obrazovka**. Rámeček ToDo (vpravo) se rozdělí: **horní polovina** = ruční ToDo jako dnes, **dolní polovina** = domácí rutina na dnes. Rozložení udělá Marek ručně v editoru Živého obrazu. Zadání jen dodá hodnoty.

| Oblast na displeji | Hodnota | Zdroj |
|---|---|---|
| ToDo, horní polovina | `todo_dnes` (existující) | úkoly „Na displej – dnes“, beze změny logiky |
| ToDo, dolní polovina | `rutina_dnes` (**nová**) | dnešní výskyty návyků `kind = rutina` |
| (volitelně nadpis) | `rutina_stav` (**nová**) | např. „Rutina 2/4“ |

### 3.1 Chování
- `rutina_dnes` se přepočítá a označí „je co poslat“ při každé změně výskytu rutiny nebo rutiny samotné, a po půlnočním generování.
- Osobní návyky se **nikdy** nedostanou do žádné hodnoty. Pojistka: filtr na `kind = 'rutina'` na serveru + test.
- Prázdný stav (dnes žádná rutina): `rutina_dnes` = `Dnes bez rutiny`, `rutina_stav` = prázdný řetězec.

### 3.2 Formát textu
- Řádek: `☐ Název` / `☑ Název`. Důležitý den (nevynechej dvakrát) a nesplněno: `! Název`.
- Pořadí: nesplněné před splněnými; uvnitř podle `day_part` (ráno, den, večer, bez části), pak podle názvu.
- Max **4 řádky × 32 znaků** (výchozí). Delší název zkrátit na 31 znaků + `…`. Když se nevejde: poslední řádek `+N další`.
- Limity řádků jsou nastavitelné v Nastavení → Živý obraz pro `todo_dnes` i `rutina_dnes` (výchozí: `todo_dnes` 4 řádky, `rutina_dnes` 4 řádky). **Pozor: dnešní výchozí 8 řádků u `todo_dnes` změň na 4.**
- `rutina_stav`: `Rutina {splněno}/{celkem}`, a když je vše hotové: `Rutina hotová ✓`.
- Ověř, že znaky `☐ ☑ ! … ✓` se v náhledu hodnot zobrazí stejně jako dnešní `todo_dnes`. Pokud ✓ dělá potíže, použij `OK`.

Příklad `rutina_dnes`:
```
! Svačiny na zítra
☐ Večerní reset 10 min
☑ Vynést tříděný odpad
```

### 3.3 Akceptační kritéria (Fáze 2)
1. Mám rutiny „Svačiny na zítra“ (denně) a „Vynést tříděný odpad“ (st) → ve středu je v náhledu `rutina_dnes` obojí s `☐`.
2. Markéta v aplikaci odškrtne odpad → do ~1 min je v hodnotě `☑ Vynést tříděný odpad` na konci seznamu a `rutina_stav` = `Rutina 1/2`.
3. Osobní návyk „Cvičení“ se neobjeví v žádné hodnotě (ověřeno testem).
4. Po půlnoci je `rutina_dnes` přepočítaná na nový den.
5. Rutina včera nesplněná → dnes řádek začíná `!`.
6. Pět rutin na dnes → 3 řádky + `+2 další`.

---

## 4. Push notifikace + večerní uzávěrka + ranní plán (Fáze 3)

### 4.1 Web push
- Standardní Web Push (VAPID) přes service worker PWA. Klíče VAPID jen v tajných proměnných Supabase, veřejný klíč smí do klienta.
- Tabulka `push_subscriptions` (uživatel, zařízení, endpoint, klíče, vytvořeno, naposledy úspěšně). RLS: jen vlastník.
- Edge Function `push-send`: pošle notifikaci uživateli na všechna jeho zařízení. Při odpovědi 404/410 odběr smaže. Použij knihovnu, která v Deno/Supabase Edge spolehlivě funguje (ověř podpis VAPID a šifrování, ideálně testem s reálným odběrem).
- Nastavení → **Notifikace**: tlačítko „Zapnout na tomto zařízení“ (žádost o povolení jen po kliknutí uživatele, iOS to vyžaduje), „Poslat zkušební“, přepínače a časy:
  - **Večerní uzávěrka**: zapnuto, **20:00**
  - **Ranní plán**: zapnuto, **7:00**
  - **Týdenní review** (Fáze 4): zapnuto, **neděle 19:00**
- Když aplikace neběží jako nainstalovaná PWA na iPhonu, místo tlačítka ukaž návod: „Na iPhonu fungují notifikace jen z aplikace přidané na plochu (Sdílet → Přidat na plochu).“
- Plánování: existující minutová úloha (nebo nová `pg_cron`) zkontroluje, komu teď v pražském čase nastal čas, a zavolá `push-send`. Každá notifikace max 1× denně na uživatele (ulož si, co bylo odesláno).
- Nastavení notifikací jsou per uživatel (Markéta si je může zapnout nebo vypnout sama).

### 4.2 Večerní uzávěrka (`/uzaverka`)
Notifikace ve 20:00: titulek **„Večerní uzávěrka“**, text „3 minuty: shrň den a připrav zítřek.“ Pošle se **jen když dnešní uzávěrka ještě není hotová**. Klik otevře `/uzaverka`.
Na kartě Dnes je od 18:00 karta „Večerní uzávěrka“ (funguje i bez notifikací).

Kroky (každý jde přeskočit, průběh se průběžně ukládá):
1. **Návyky dnes:** dnešní výskyty (moje osobní + rutiny) s tlačítky Hotovo / Minimum / Přeskočit. U nesplněného osobního: „Zítra stačí: {min_version}“.
2. **Jak bylo:** nálada (1–5) a radost dne (existující, soukromé) + nové volitelné pole „Co jsem se dnes naučil“ (soukromé, uloží se k uzávěrce).
3. **Nedodělané úkoly:** moje dnešní a prošlé úkoly (ne z návyků) → Hotovo / Na zítra / Jiný den / Smazat. Cíl: nic nezůstane viset.
4. **Příprava na zítra:** zobrazí zítřejší výskyty návyků a rutin s `day_part = rano` (co připravit už večer) a zítřejší jídlo z jídelníčku. Pokud je to recept a některé jeho suroviny leží v zóně typu mrazák, řádek „Vyndat z mrazáku: …“. Jen informace a odškrtávací checklist pro dnešní večer, nic se neukládá do skladu.
5. **Top 3 na zítra:** návrh = úkoly s termínem zítra a prošlé, seřazené podle termínu. Uživatel vybere max 3 → nastaví se jako Top 3 pro zítřek. (Pokud existující Top 3 nemá vazbu na datum, doplň ji tak, aby šlo nastavit Top 3 na zítra a dnešní se o půlnoci nahradily.)
6. Hotovo → uloží `daily_reviews` (uživatel, datum, `learned`, dokončeno v) a zobrazí shrnutí: „Dnes {X} hlasů pro tvé identity. Zítra: {Top 3}.“

### 4.3 Ranní plán (7:00)
Notifikace: titulek **„Dobré ráno“**, text sestavený z dat (max ~120 znaků), např.
`Top 3: Zavolat do školky, Faktura, Kola · Návyky: Cvičení (stačí 2 min)`
- Když nejsou Top 3: „Top 3 nejsou vybrané, ťukni a vyber.“
- Důležitý den u návyku → v závorce „(stačí 2 min)“.
- Klik otevře Dnes.
- Obsah notifikace je soukromý, posílá se jen vlastníkovi na jeho zařízení.

### 4.4 Akceptační kritéria (Fáze 3)
1. Na iPhonu (PWA z plochy) zapnu notifikace a „Poslat zkušební“ → přijde do pár sekund.
2. Ve 20:00 bez hotové uzávěrky přijde notifikace. Když uzávěrku udělám v 19:30, ve 20:00 nepřijde nic.
3. Uzávěrka: v kroku 3 dám úkolu „Na zítra“ → úkol má termín zítra. V kroku 5 vyberu 3 úkoly → ráno jsou na Dnes jako Top 3.
4. V 7:00 přijde ranní notifikace s mými Top 3 a dnešními návyky.
5. Markéta notifikace nezapne → nedostane žádné.
6. Smazaný nebo neplatný odběr (410) se odstraní a další odesílání nepadá.

---

## 5. Týdenní review (Fáze 4)

Notifikace v neděli v 19:00 (jen když review za tento týden není hotové), stránka `/tyden`, karta na Dnes v neděli a v pondělí.

Kroky:
1. **Návyky za týden:** pro každý můj osobní návyk a každou rutinu X/Y, kolikrát minimum, jestli platilo „nevynechej dvakrát“. Ke každému jedna volba: **Nechat** / **Zmenšit** (editace 2min verze nebo četnosti) / **Jiný čas** (editace `cue`, `day_part`) / **Pozastavit**.
   - Když má osobní návyk 3 týdny v řadě ≥ 80 %: „Tenhle návyk drží. Chceš přidat další ze zásobníku?“
2. **Co se povedlo:** seznam mých hotových úkolů za týden + mé radosti dne (soukromé).
3. **3 priority na příští týden:** volný text nebo výběr úkolů. Zobrazují se celý týden nahoře na Dnes.
4. Uloží `weekly_reviews` (uživatel, týden, priority, poznámka).

Akceptační kritéria:
1. V neděli v 19:00 přijde notifikace. Po dokončení review se už ten týden neposílá.
2. Priority zadané v neděli vidím v pondělí až neděli na Dnes.
3. Volba „Zmenšit“ otevře editaci návyku a změna platí od zítřka.

---

## 6. Plánování (pražský čas)

| Úloha | Kdy |
|---|---|
| Uzavření včerejška (`missed`) + generování výskytů a úkolů | každý den po půlnoci (existující půlnoční běh) |
| Přepočet `rutina_dnes`, `rutina_stav` | při změně + po půlnočním generování (existující pushování) |
| Kontrola a odeslání notifikací | každou minutu (podle nastavení uživatelů: 20:00, 7:00, ne 19:00) |

---

## 7. Na konci každé fáze mi pošli

- seznam migrací, nových a změněných souborů, Edge Functions a cron úloh
- co mám ručně nastavit (VAPID klíče do Supabase secrets, příkazy k nasazení)
- **Fáze 2:** přesný návod pro editor Živého obrazu: názvy hodnot `todo_dnes`, `rutina_dnes`, `rutina_stav` a doporučené rozměry, aby se vešly 4 + 4 řádky do rámečku ToDo
- co mám ověřit na telefonu nebo na displeji (projdi akceptační kritéria a napiš, která jsi ověřil testy a která musím ověřit já)
- co jsi aktualizoval v `docs/SPEC.md`, `docs/SPEC-epaper.md` a `CLAUDE.md`
