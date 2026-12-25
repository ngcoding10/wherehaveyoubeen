#!/usr/bin/env python3
"""Writes js/known-places.js: what people call places whose name in our data is a different one.

Our cities keep the name GeoNames gives them ("Köln", "Sevilla", "Bengaluru"), and islands and regions such as Crete or
Tuscany aren't in the data under that name at all. Without this table Quick add guessed, and logged Crete as a town in
Colombia. Each line is:   names people type = country : place [| another choice ...]
A place is a city name as it stands in data/cities/<country>.json, or s:<region name>, or * for the country itself.
The first one is ticked, the others are offered. The script stops if a place doesn't exist, so a typo here can't ship.

Run:  python3 tools/build_known_places.py
"""
import json, os, unicodedata, sys
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
LINES = '''
cologne = DE:Köln
frankfurt = DE:Frankfurt am Main
nuremburg = DE:Nuremberg
bavaria = DE:s:Bayern | DE:Munich
black forest = DE:s:Baden-Württemberg
saxony = DE:s:Sachsen
seville = ES:Sevilla
san sebastian, donostia = ES:Donostia / San Sebastián
la coruna, a coruna = ES:A Coruña
zaragoza, saragossa = ES:Zaragoza
palma de mallorca, palma = ES:Palma
mallorca, majorca = ES:s:Baleares | ES:Palma
menorca, minorca = ES:s:Baleares | ES:Maó
balearic islands, balearics = ES:s:Baleares
formentera = ES:s:Baleares
tenerife = ES:s:Santa Cruz de Tenerife | ES:Santa Cruz de Tenerife
la palma, la gomera, el hierro = ES:s:Santa Cruz de Tenerife
gran canaria = ES:s:Las Palmas | ES:Las Palmas de Gran Canaria
las palmas = ES:Las Palmas de Gran Canaria | ES:s:Las Palmas
lanzarote = ES:s:Las Palmas | ES:Arrecife
fuerteventura = ES:s:Las Palmas | ES:Puerto del Rosario
canary islands, canaries, the canaries = ES:* | ES:s:Las Palmas | ES:s:Santa Cruz de Tenerife
andalusia, andalucia = ES:* | ES:s:Sevilla | ES:s:Granada | ES:s:Málaga | ES:s:Córdoba | ES:s:Cádiz
catalonia, catalunya = ES:* | ES:s:Barcelona | ES:s:Gerona | ES:s:Tarragona | ES:s:Lérida
basque country = ES:* | ES:Bilbao | ES:Donostia / San Sebastián
galicia = ES:* | ES:s:La Coruña | ES:s:Pontevedra | ES:s:Lugo | ES:s:Orense
costa brava = ES:s:Gerona
costa del sol = ES:s:Málaga
algarve = PT:s:Faro | PT:Faro
bruges = BE:Brugge
ghent = BE:Gent
sicily, sicilia = IT:* | IT:Palermo | IT:Catania | IT:Siracusa | IT:Taormina | IT:Trapani
sardinia, sardegna = IT:* | IT:Cagliari | IT:Olbia | IT:Alghero | IT:Sassari
tuscany, toscana = IT:* | IT:Florence | IT:Siena | IT:Pisa | IT:Lucca
umbria = IT:s:Perugia | IT:Perugia | IT:Assisi
lombardy = IT:* | IT:Milan | IT:Bergamo | IT:Brescia
puglia, apulia = IT:* | IT:Bari | IT:Lecce | IT:Brindisi
dolomites, the dolomites = IT:s:Bozen | IT:s:Trento | IT:s:Belluno
amalfi = IT:Amalfi
positano = IT:Positano
capri = IT:Capri
lake garda = IT:* | IT:Sirmione | IT:Riva del Garda
corsica, corse = FR:* | FR:Ajaccio | FR:Bastia | FR:s:Corse-du-Sud | FR:s:Haute-Corse
provence = FR:* | FR:Aix-en-Provence | FR:Avignon | FR:Marseille | FR:s:Vaucluse
french riviera, cote d'azur = FR:s:Alpes-Maritimes | FR:Nice | FR:Cannes
normandy = FR:* | FR:Rouen | FR:Caen | FR:s:Calvados | FR:s:Manche
brittany = FR:* | FR:Rennes | FR:Brest | FR:Saint-Malo | FR:s:Finistère
loire valley = FR:* | FR:Tours | FR:Orléans | FR:Blois
alsace = FR:* | FR:Strasbourg | FR:Colmar
burgundy = FR:* | FR:Dijon | FR:Beaune
french alps = FR:* | FR:Chamonix-Mont-Blanc | FR:Annecy | FR:Grenoble
chamonix = FR:Chamonix-Mont-Blanc
reunion, la reunion, reunion island = FR:s:La Réunion
crete = GR:s:Kriti | GR:Irákleion | GR:Chaniá
heraklion, iraklion = GR:Irákleion
chania = GR:Chaniá
mykonos = GR:Mykonos
naxos, paros, milos, ios, cyclades = GR:s:Notio Aigaio
kos = GR:Kos
zakynthos, zante = GR:Zakynthos
kefalonia, cephalonia = GR:s:Ionioi Nisoi
peloponnese = GR:s:Peloponnisos
hvar = HR:Hvar
istria = HR:s:Istarska
krakow, cracow = PL:Kraków
tromso = NO:Tromsø
lofoten, lofoten islands = NO:s:Nordland
swedish lapland = SE:s:Norrbotten
lucerne = CH:Luzern
interlaken = CH:Interlaken
zermatt = CH:Zermatt
grindelwald = CH:Grindelwald
st moritz, st. moritz, saint moritz = CH:St. Moritz
tyrol, tirol = AT:s:Tirol
hallstatt = AT:Hallstatt
transylvania = RO:* | RO:Braşov | RO:Cluj-Napoca | RO:Sibiu
brasov = RO:Braşov
crimea = UA:*
kiev = UA:Kyiv
odessa = UA:Odesa
st petersburg, saint petersburg = RU:Saint Petersburg
siberia = RU:* | RU:Irkutsk | RU:Novosibirsk
isle of wight = GB:s:Isle of Wight
cotswolds, the cotswolds = GB:s:Gloucestershire
lake district, the lake district = GB:s:Cumbria
manchester = GB:Manchester
channel islands = GB:*
fez = MA:Fes
marrakech = MA:Marrakesh
tangiers, tangier = MA:Tangier
zanzibar city, stone town = TZ:Zanzibar
nosy be = MG:Hell-Ville
bangalore = IN:Bengaluru
mysore = IN:Mysuru
pondicherry = IN:Puducherry
cochin, kochi india = IN:Kochi
kashmir = IN:s:Jammu and Kashmir | PK:s:Azad Kashmir
tibet = CN:s:Xizang | CN:Lhasa
inner mongolia = CN:s:Inner Mongol
canton = CN:Guangzhou
xian = CN:Xi’an
java = ID:* | ID:Jakarta | ID:Yogyakarta | ID:Surabaya | ID:Bandung
sumatra = ID:* | ID:Medan | ID:Padang | ID:Palembang
lombok = ID:s:Nusa Tenggara Barat | ID:Mataram
gili islands, gili trawangan = ID:s:Nusa Tenggara Barat
flores, labuan bajo = ID:s:Nusa Tenggara Timur
sulawesi = ID:* | ID:Makassar | ID:Manado
borneo = MY:s:Sabah | MY:s:Sarawak | ID:s:Kalimantan Timur | BN:*
langkawi = MY:s:Kedah
penang = MY:s:Pulau Pinang | MY:George Town
malaysian borneo = MY:s:Sabah | MY:s:Sarawak
koh samui, ko samui, samui = TH:Ko Samui
koh phangan, koh tao = TH:s:Surat Thani
koh phi phi, phi phi islands, ko phi phi, koh lanta = TH:s:Krabi
boracay = PH:s:Aklan
siargao = PH:s:Surigao del Norte
bohol = PH:s:Bohol
ho chi minh = VN:Ho Chi Minh City
halong, halong bay city = VN:Hạ Long
sapa = VN:Sa Pa
ninh binh = VN:s:Ninh Bình
phu quoc = VN:s:Kiên Giang
washington dc, washington d.c., washington d.c, dc = US:Washington
maui = US:s:Hawaii | US:Kahului | US:Kīhei
oahu = US:s:Hawaii | US:Honolulu
waikiki = US:Honolulu
kauai = US:s:Hawaii | US:Kapa‘a
big island = US:s:Hawaii | US:Hilo
new england = US:* | US:s:Massachusetts | US:s:Vermont | US:s:Maine | US:s:New Hampshire
napa valley = US:Napa
aspen = US:Aspen
quebec city = CA:Québec
jasper = CA:Jasper
whistler = CA:Whistler
prince edward island, pei = CA:s:Prince Edward Island
cabo, cabo san lucas = MX:Cabo San Lucas
playa del carmen = MX:Playa del Carmen
yucatan = MX:s:Yucatán
baja california, baja = MX:s:Baja California
riviera maya = MX:s:Quintana Roo
san juan = PR:San Juan
punta cana = DO:Punta Cana
patagonia = AR:* | AR:El Calafate | AR:Ushuaia | AR:San Carlos de Bariloche | CL:Puerto Natales | CL:*
bariloche = AR:San Carlos de Bariloche
easter island, rapa nui = CL:Hanga Roa
cuzco = PE:Cusco
queenstown = NZ:Queenstown
tahiti = PF:s:Windward Islands | PF:Papeete
moorea = PF:s:Windward Islands
victoria = AU:s:Victoria | CA:Victoria
great ocean road = AU:s:Victoria
gold coast = AU:Gold Coast
sentosa = SG:*
'''


def fold(s):
    s = ''.join(c for c in unicodedata.normalize('NFD', s or '') if not unicodedata.combining(c)).lower()
    for a, b in (('ø', 'o'), ('ł', 'l'), ('đ', 'd'), ('ı', 'i'), ('ß', 'ss'), ('æ', 'ae'), ('’', "'")):
        s = s.replace(a, b)
    return s


meta = json.load(open(f'{ROOT}/data/meta.json'))
states = {}
for sid, s in meta['states'].items():
    states.setdefault(s['cid'], []).append((s['name'], sid))
cache, bad, out = {}, [], {}


def cities(cc):
    if cc not in cache:
        p = f'{ROOT}/data/cities/{cc}.json'
        cache[cc] = json.load(open(p))['cities'] if os.path.exists(p) else []
    return cache[cc]


for line in LINES.strip().splitlines():
    names, targets = line.split(' = ')
    codes = []
    for t in targets.split(' | '):
        cc, what = t.strip().split(':', 1)
        if cc not in meta['countries']:
            bad.append(line); continue
        if what == '*':
            codes.append(cc); continue
        if what.startswith('s:'):
            hit = [sid for n, sid in states.get(cc, []) if n == what[2:]]
            if not hit: bad.append(f'{t}   (regions like it: {[n for n, _ in states.get(cc, []) if fold(n)[:4] == fold(what[2:])[:4]]})'); continue
            codes.append(f'{cc}:s:{hit[0]}'); continue
        hit = sorted((c for c in cities(cc) if c[1] == what), key=lambda c: -c[4])
        if not hit: bad.append(f'{t}   (cities like it: {[c[1] for c in cities(cc) if fold(c[1])[:5] == fold(what)[:5]][:8]})'); continue
        codes.append(f'{cc}:{hit[0][0]}')
    for n in names.split(', '):
        if fold(n) in out: bad.append('twice: ' + n)
        out[fold(n)] = '|'.join(codes)
if bad:
    print('\n'.join(bad)); sys.exit(1)
body = ',\n'.join(f'{json.dumps(k, ensure_ascii=False)}:{json.dumps(v, ensure_ascii=False)}' for k, v in sorted(out.items()))
open(f'{ROOT}/js/known-places.js', 'w').write(
    '// Made by tools/build_known_places.py: edit the list there, not here.\n'
    '// What people call a place -> where it is in our data: country, country:cityId or country:s:regionId, best first.\n'
    'export const KNOWN = {\n' + body + '\n};\n')
print(len(out), 'names')
