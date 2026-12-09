# Zadání: napojení Plánovače na ePaper (Živý obraz) – obrazovka „Přehled týden + ToDo“

## Kontext

Doma mám ePaper displej napojený na službu Živý obraz (zivyobraz.eu):
- displej „Marketky“, 648 × 480 px, trojbarevný (černá / bílá / červená)
- nová obrazovka **„Přehled týden + ToDo“** (ID 7510) je hotová v editoru Živého obrazu. Na displeji zatím běží stará obrazovka „Test1“, přepnu ji ručně, až bude tohle hotové.

Tahle aplikace (Plánovač) už umí posílat (pushovat) hodnoty do Živého obrazu. Používá to například pro hodnoty `marek_pripnuto`, `marketa_pripnuto`, `random_fun_fact`. **Najdi v kódu existující mechanismus pushování a použij ho.** Nevymýšlej nový. Pushnutá hodnota vždy přepíše celý text dané hodnoty.

**Layout obrazovky neměň.** Upravuje se v editoru Živého obrazu. Aplikace jen dodává data pod přesnými názvy hodnot níže.

### Co obrazovka zobrazuje a odkud se to bere

| Oblast na displeji | Zdroj | Kdo to řeší |
|---|---|---|
| Hlavička (datum, svátek), graf teploty, Hředle, Klementinum, progress roku | vestavěné hodnoty Živého obrazu | hotové, neřešit |
| Rámeček **Kalendář** (levý) | kalendáře nastavené u ePaperu (iCal), zobrazení „denní sekce“ na 7 dní dopředu, prázdné dny skryté | **úkol 2** (přidat události z aplikace) |
| Rámeček **ToDo dnes** (pravý) | hodnota `todo_dnes` | **úkol 1** |
| Řádek pod rámečky | hodnota `vanocni_flotila` | **úkol 4** |
| „Příští týden v Dejvicích:“ | hodnota `akce_dejvice` | **úkol 3** |

---

## Úkol 1: ToDo dnes → hodnota `todo_dnes`

### Chování
- U každého úkolu v Plánovači chci akci **„Na displej – dnes“** (tlačítko / přepínač).
- Úkoly můžu na displej přidávat **postupně** během dne. Při každé změně seznamu (přidání, odškrtnutí, smazání, přejmenování) aplikace pushne **celý aktuální seznam** do `todo_dnes`. Hodnota se přepisuje celá, takže se nesmí posílat jen nová položka.
- Odškrtnutý (hotový) úkol na displeji zůstane se zaškrtnutým čtverečkem (změna 2026-12-03, dřív zmizel).
- O půlnoci se seznam vyprázdní. Nesplněné úkoly z minulého dne **nepřenášet automaticky**, jen je v aplikaci nabídni k přidání na nový den.
- Prázdný seznam = pushnout text `Nic na dnes 🙂`. Pokud font emoji nevykreslí, nech jen `Nic na dnes`.

### Formát textu
- Rámeček má na text zhruba 276 × 148 px a písmo 13 px. Vejde se tedy přibližně **8 řádků po ~32 znacích**.
- Jedna položka na řádek jako zaškrtávací seznam: nesplněná `☐ Zalít kytky`, hotová `☑ Nákup`
  (**ověřit na displeji**, jestli font znaky ☐ ☑ vykreslí; jinak `[ ]` / `[x]`).
  Při přetečení mají přednost nesplněné.
- Řádky odděl `\n`. **Ověř na prvním pushi**, jestli Živý obraz `\n` v prvku „Text – blok“ zalomí. Pokud ne, použij oddělovač ` · ` a nech zalamování na prvku.
- Položky delší než ~32 znaků zkrať a přidej „…“.
- Při více položkách, než je limit řádků, zobraz limit − 1 a jako poslední řádek `+ další 3`.
- **Změna 2026-12-09 (SPEC-navyky fáze 2):** rámeček ToDo se dělí na dvě poloviny – nahoře `todo_dnes`, dole
  `rutina_dnes` (domácí rutiny na dnes, volitelně nadpis `rutina_stav`). Limit řádků je v Nastavení → Živý obraz
  → Rámeček ToDo, výchozí **4 + 4** (dřív 8 u `todo_dnes`). Formát rutiny viz `docs/SPEC-navyky.md` kap. 3.2.

### Příklad
Vstup v aplikaci: „Zalít kytky“ → Na displej – dnes, „Nákup“ → Na displej – dnes
Push do `todo_dnes`:
```
☐ Zalít kytky
☐ Nákup
```
Po odškrtnutí „Nákup“:
```
☐ Zalít kytky
☑ Nákup
```

---

## Úkol 2: Položky do kalendáře (s datem)

### Chování
- Při zadávání položky v Plánovači si vyberu, kam jde:
  - **ToDo dnes** (úkol 1), nebo
  - **Kalendář** s datem a volitelně časem.
- Příklad: „Jít k Romanovi“, čtvrtek, bez času → celodenní událost na čtvrtek. Na displeji se objeví v kalendáři pod „Čtvrtek“, ve středu pod „Zítra“ a ve čtvrtek pod „Dnes“. **Posun dní řeší kalendářový widget sám**, aplikace nic každý den nepřepočítává.
- Smazání nebo přesunutí položky v Plánovači musí smazat nebo přesunout i událost.

### Jak to technicky napojit (vyber podle toho, co aplikace už umí)
Kalendářový widget čte až 4 iCal adresy, nastavené u ePaperu v Živém obrazu. Teď je tam společný kalendář („Kalendárium“), ten zůstává.

- **Varianta A (preferovaná, pokud aplikace už má Google přihlášení):** zapisuj události přes Google Calendar API do **samostatného kalendáře „Plánovač – displej“**. Jeho tajnou iCal adresu pak ručně přidám do nastavení ePaperu jako kalendář 2 (může mít vlastní prefix a barvu).
- **Varianta B:** aplikace sama vystaví iCal feed (`.ics`) na neveřejné URL s tajným tokenem. Tu URL přidám k ePaperu jako kalendář 2.

Na konci mi napiš, **kterou iCal adresu** mám do Živého obrazu vložit.

### Omezení, se kterým počítej
Živý obraz načítá kalendář **nejdřív hodinu po posledním načtení**. Nová událost se tedy na displeji může objevit až s hodinovým zpožděním. To je v pořádku, jen to zmiň v UI („na displeji do ~1 h“).

---

## Úkol 3: Akce v Dejvicích na příští týden → hodnota `akce_dejvice`

### Chování
- Naplánovaná úloha **jednou týdně, v neděli večer** (a ručně spustitelná tlačítkem) najde akce na **příští týden (po–ne)** v Dejvicích a okolí (Bubeneč, Hradčanská, Vítězné náměstí, Stromovka, obecně Praha 6).
- Vybere **2–3 nejzajímavější** a pushne je do `akce_dejvice`.

### Zdroje
Nejdřív prozkoumej tyto kandidáty a vyber 1–2, které mají nejstabilnější strukturu. Ideální je RSS, JSON, iCal nebo strukturovaná data `schema.org/Event` (JSON-LD), až potom parsování HTML.
- web MČ Praha 6, kalendář akcí (praha6.cz)
- Kudy z nudy, filtr Praha 6 (kudyznudy.cz)
- prague.eu, akce
- Městská knihovna, pobočka Dejvice (mlp.cz), programy pro děti
- Planetárium Praha, Národní technické muzeum (program pro rodiny)

Respektuj `robots.txt` a podmínky webů, dotazuj se střídmě (1× týdně, s rozumným User-Agent), výsledky cachuj.

### Výběr a priorita
- Přednost mají: **akce pro rodiny s malými dětmi**, trhy (např. Trhy na Kulaťáku), venkovní akce, adventní a sezónní akce.
- Vyřaď duplicity (stejná akce z více zdrojů) a dlouhodobé výstavy bez konkrétního data.

### Formát textu
- Prostor: šířka 616 px, písmo 10 px, **max. 2 řádky, celkem ~180 znaků**.
- Tvar: `So 12. 12. Trhy na Kulaťáku · Ne 13. 12. Pohádka v knihovně Dejvice · St 16. 12. Planetárium – Vánoční obloha`
- Když nic nenajde: `Žádné akce nenalezeny`
- Když scraping selže: **nepřepisuj** poslední platnou hodnotu a zaloguj chybu.

---

## Úkol 4: Vánoční flotila DPP → hodnota `vanocni_flotila`

### Chování
- Denně v **5:00** stáhni stránku https://www.dpp.cz/vanoce.
- Pro dnešní datum zjisti, na které lince jede které vánoční vozidlo. Zápis na stránce je `datum – linka/pořadí`, např. `2. 12.: 7/4` = linka 7. Zajímá nás jen číslo linky.
- Některá vozidla mají místo konkrétních dnů jen „Pracovní dny od …“ nebo „Soboty a neděle od …“ s pevnou linkou. Ty taky započítej podle dne v týdnu.
- PDF s časy **neparsuj**, stačí čísla linek.
- Mimo období vánoční flotily (zhruba od konce listopadu do 6. 1.) nebo když pro dnešek nic není, pushni prázdný text.

### Formát textu
- Jeden řádek, max. ~95 znaků (šířka 616 px, písmo 11 px).
- Tvar: `Vánoční vozy dnes: T3 → 7 · 15T → 15 · 14T → 24 · historická → 42 · bus → 175`
- Krátké názvy vozidel: T3, T3 dvojice, 14T, 15T, K2, historická, mazací, bus, kloubový bus, trolejbus.
- Při chybě nepřepisuj poslední platnou hodnotu, jen zaloguj.

---

## Plánování úloh

Použij plánovač, který aplikace už má. Když žádný nemá, navrhni nejjednodušší řešení pro její stack (cron / časový trigger) a zeptej se mě.

| Úloha | Kdy |
|---|---|
| Vyprázdnění `todo_dnes` | denně 0:00 |
| Vánoční flotila | denně 5:00 |
| Akce v Dejvicích | neděle 19:00 + ručně tlačítkem |
| Push `todo_dnes` | při každé změně seznamu |

---

## Akceptační kritéria

1. Přidám „Zalít kytky“ a „Nákup“ na displej → do `todo_dnes` dorazí oba řádky. Odškrtnu „Nákup“ → zůstane jako „☑ Nákup“.
2. Přidám „Jít k Romanovi“ s datem čtvrtek → událost je ve zvoleném kalendáři (A nebo B) na čtvrtek. Po smazání v Plánovači zmizí.
3. Ruční spuštění „Akce v Dejvicích“ pošle do `akce_dejvice` 2–3 akce na příští týden ve formátu výše.
4. Ruční spuštění flotily pošle do `vanocni_flotila` dnešní linky ve formátu výše.
5. Žádný push nepřekročí uvedené délky textu.
6. Chyba scrapingu nepřepíše poslední platnou hodnotu.

## Na konci mi pošli
- iCal adresu pro kalendář 2 (z úkolu 2),
- seznam změněných souborů a kde se úlohy plánují,
- jestli Živý obraz zalomil `\n` v `todo_dnes`, nebo se použil oddělovač ` · `.
