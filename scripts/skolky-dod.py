"""Dny otevřených dveří školek (projekt skolky-p6) → SQL pro tabulku calendar_extra (zdroj skolky_dod).

Použití (po změně CSV ve skolky-p6 pusť znovu, import maže a plní zdroj celý):
  python -X utf8 scripts/skolky-dod.py > %TEMP%/skolky-dod.sql
  npx supabase db query --remote --yes -f %TEMP%/skolky-dod.sql

Do feedu calendar-ics jde vždy jen nadcházející měsíc (řeší SQL calendar_ics_events).
"""
import csv
import re
import sys
from pathlib import Path

SRC = Path(__file__).resolve().parents[2] / 'skolky-p6' / 'data' / 'ms_praha6_dod.csv'
YEAR = 2027  # termíny v tabulce z novin jsou na leden–březen 2027
GROUP = 'DOD školky'

# Soukromé / alternativní školky s konkrétním termínem (ze skolky.csv → dod_termin, text tam není strojově čitelný).
EXTRA = [
    ('Duhovka', 'Mateřská škola Duhovka – bez dětí, nutná online registrace', ['2026-12-08', '2027-02-10', '2027-03-04'], '16:00', '17:00'),
    ('Rozárka Troja', 'Ekoškolka Rozárka – Troja', ['2027-01-26', '2027-02-25', '2027-03-08'], '10:00', '11:00'),
    ('Rozárka Letná', 'Ekoškolka Rozárka – Letná', ['2027-01-28', '2027-02-23', '2027-03-10'], '10:00', '11:00'),
    ('Hvězdy v lese', 'Lesní MŠ Hvězdy v lese – den pro zájemce, rodiče bez dětí', ['2027-03-20'], '10:00', '16:00'),
]
# Samostatné události (klíčové termíny zápisu 2027 ze skolky-p6/CLAUDE.md).
MILESTONES = [
    ('2027-02-22', 'Přihlášky do MŠ od dnes (jakdoskolky.cz)', 'Registrace a formuláře na jakdoskolky.cz, zápis 18. 3.'),
    ('2027-03-18', 'Zápis do MŠ', 'Zápis do mateřských škol Prahy 6.'),
]


def short(name: str) -> str:
    name = re.sub(r'\s*\(.*?\)', '', name).strip()
    if name.startswith('Fakultní MŠ'):
        return 'Fakultní MŠ'
    return re.sub(r'^MŠ\s+|\s+MŠ$', '', name)


def hm(s: str) -> str:
    return s if ':' in s else f'{s}:00'


def parse_dates(s: str) -> list[str]:
    """„22.2.“, „12.1. a 9.2.“, „18. a 19.1.“ → ISO data."""
    out, pending = [], []
    for day, month in re.findall(r'(\d{1,2})\.\s*(?:(\d{1,2})\.)?', s):
        if month:
            for d in pending + [day]:
                out.append(f'{YEAR}-{int(month):02d}-{int(d):02d}')
            pending = []
        else:
            pending.append(day)
    if pending:
        raise ValueError(f'nečitelné datum: {s!r}')
    return out


def parse_time(s: str, iso: str) -> tuple[str, str] | None:
    """„15:30–17“ nebo „9–11 (19.1.) / 15–17 (16.2.)“ → (začátek, konec) pro daný den."""
    parts = [p.strip() for p in s.split('/')] if s else []
    for p in parts:
        m = re.match(r'(\d{1,2}(?::\d\d)?)\s*[–-]\s*(\d{1,2}(?::\d\d)?)\s*(?:\((\d{1,2})\.(\d{1,2})\.\))?', p)
        if not m:
            continue
        if m.group(3) and f'{YEAR}-{int(m.group(4)):02d}-{int(m.group(3)):02d}' != iso:
            continue
        return hm(m.group(1)), hm(m.group(2))
    return None


def q(s: str | None) -> str:
    return 'null' if s is None else "'" + s.replace("'", "''") + "'"


def fmt(t: str) -> str:
    h, m = t.split(':')
    return str(int(h)) if m == '00' else f'{int(h)}:{m}'


rows = []  # (day, start, end, title, notes, group)
with SRC.open(encoding='utf-8') as f:
    for r in csv.DictReader(f):
        if not r['dod_termin_2027'].strip():
            continue
        for iso in parse_dates(r['dod_termin_2027']):
            t = parse_time(r['dod_cas'], iso)
            if not t:
                print(f'-- bez času: {r["nazev"]} {iso}', file=sys.stderr)
            note = f'{r["nazev"]}' + (f' {fmt(t[0])}–{fmt(t[1])}' if t else '')
            if r['poznamka'].strip():
                note += f' ({r["poznamka"].strip()})'
            if r['web'].strip():
                note += f' · {r["web"].strip()}'
            rows.append((iso, t[0] if t else None, t[1] if t else None, short(r['nazev']), note, GROUP))

for title, full, days, a, b in EXTRA:
    for iso in days:
        rows.append((iso, a, b, title, f'{full} {fmt(a)}–{fmt(b)}', GROUP))
for iso, title, note in MILESTONES:
    rows.append((iso, None, None, title, note, None))

print('-- Vygenerováno scripts/skolky-dod.py – nemazat ručně, pustit skript znovu.')
print('begin;')
print("delete from public.calendar_extra where source = 'skolky_dod';")
print('insert into public.calendar_extra (household_id, source, day, start_time, end_time, title, notes, group_title)')
print('select h.id, v.* from public.households h cross join (values')
print(',\n'.join(
    f"  ('skolky_dod', date '{d}', {q(a)}::time, {q(b)}::time, {q(t)}, {q(n)}, {q(g)})"
    for d, a, b, t, n, g in sorted(rows, key=lambda r: (r[0], r[1] or "", r[3]))
))
print(') as v(source, day, start_time, end_time, title, notes, group_title);')
print('commit;')
print(f'-- {len(rows)} řádků', file=sys.stderr)
