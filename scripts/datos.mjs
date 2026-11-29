// KidsRadar · descarga semanal de planes infantiles de toda España desde OpenStreetMap.
// Guarda los datos troceados en zonas de 0,2° (unos 20 km) en data/tiles/ y un índice en data/index.json.
// Si algo falla, termina con error y NO toca los datos anteriores.
import fs from 'node:fs';
import path from 'node:path';

// Provincias (y comunidades de una sola provincia), por su código ISO en OpenStreetMap
const COMUNIDADES = ['ES-C','ES-LU','ES-OR','ES-PO','ES-AS','ES-CB','ES-BI','ES-SS','ES-VI','ES-NC','ES-RI',
  'ES-HU','ES-Z','ES-TE','ES-B','ES-GI','ES-L','ES-T','ES-MD','ES-AV','ES-BU','ES-LE','ES-P','ES-SA','ES-SG',
  'ES-SO','ES-VA','ES-ZA','ES-AB','ES-CR','ES-CU','ES-GU','ES-TO','ES-BA','ES-CC','ES-A','ES-CS','ES-V','ES-MC',
  'ES-IB','ES-AL','ES-CA','ES-CO','ES-GR','ES-H','ES-J','ES-MA','ES-SE','ES-GC','ES-TF','ES-CE','ES-ML'];
const SERVIDORES = ['https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter'];
const TS = 0.2;                      // tamaño de cada zona en grados
const IDIOMAS = ['es','eu','ca','gl','en','fr','de'];
const OUT = process.env.OUT_DIR || 'data';
const espera = ms => new Promise(r => setTimeout(r, process.env.FAST ? 0 : ms));

const consulta = c => `[out:json][timeout:600];area["ISO3166-2"="${c}"]->.a;(` +
  `nwr["leisure"="playground"](area.a);` +
  `nwr["tourism"~"^(museum|zoo|aquarium|theme_park)$"](area.a);` +
  `nwr["leisure"~"^(water_park|indoor_play|trampoline_park)$"](area.a);` +
  `nwr["amenity"="library"](area.a);` +
  `nwr["leisure"="park"]["name"](area.a););out center tags;`;

async function pedir(q, etiqueta) {
  for (let intento = 0; intento < 9; intento++) {
    const url = SERVIDORES[intento % SERVIDORES.length];
    try {
      const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'KidsRadar/1.0 (datos semanales)' },
        signal: AbortSignal.timeout(660000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (j.remark && /error|timed out|out of memory/i.test(j.remark)) throw new Error(j.remark);
      if (!Array.isArray(j.elements) || j.elements.length === 0) throw new Error('respuesta vacía');
      console.log(`  ${etiqueta}: ${j.elements.length} elementos (${new URL(url).host})`);
      return j.elements;
    } catch (e) {
      console.log(`  ${etiqueta}: intento ${intento + 1} falló (${new URL(url).host}): ${e.message}`);
      await espera(20000 * (intento + 1));
    }
  }
  throw new Error(`No se pudieron descargar los datos de ${etiqueta}`);
}

function clasificar(g) {
  const cubierto = g.covered === 'yes' || g.indoor === 'yes';
  if (g.leisure === 'playground') return { c: cubierto ? 'cubierto' : 'parque', i: cubierto };
  if (g.leisure === 'indoor_play' || g.leisure === 'trampoline_park') return { c: 'cubierto', i: true };
  if (g.tourism === 'museum' || g.tourism === 'aquarium') return { c: 'museo', i: true };
  if (g.amenity === 'library') return { c: 'biblioteca', i: true };
  if (g.tourism === 'zoo' || g.tourism === 'theme_park' || g.leisure === 'water_park') return { c: 'atraccion', i: false };
  return { c: 'naturaleza', i: false };
}

function registro(e) {
  const g = e.tags || {}, p = e.center || e;
  if (typeof p.lat !== 'number') return null;
  const k = clasificar(g);
  const r = { a: +p.lat.toFixed(5), o: +p.lon.toFixed(5), c: k.c };
  if (k.i) r.i = 1;
  if (g.name) r.n = g.name;
  const l = {};
  for (const id of IDIOMAS) { const v = g['name:' + id]; if (v && v !== g.name) l[id] = v; }
  if (Object.keys(l).length) r.l = l;
  if (g.fee === 'no') r.f = 0; else if (g.fee === 'yes') r.f = 1;
  if (g.min_age) r.m = String(g.min_age).slice(0, 4);
  const w = g.website || g['contact:website'];
  if (w && /^https?:\/\//i.test(w)) r.w = w;
  return r;
}

// Distancia aproximada en metros
function dist(a, b, c, d) {
  const R = 6371000, t = Math.PI / 180, x = (c - a) * t, y = (d - b) * t;
  const h = Math.sin(x / 2) ** 2 + Math.cos(a * t) * Math.cos(c * t) * Math.sin(y / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Los parques infantiles sin nombre toman el del parque con nombre más cercano (menos de 200 m)
function nombrarParques(items) {
  const G = 0.005, rejilla = new Map(), clave = (a, o) => Math.floor(a / G) + '_' + Math.floor(o / G);
  for (const p of items) if (p.c === 'naturaleza' && p.n) {
    const k = clave(p.a, p.o); if (!rejilla.has(k)) rejilla.set(k, []); rejilla.get(k).push(p);
  }
  for (const i of items) {
    if (i.n || (i.c !== 'parque' && i.c !== 'cubierto')) continue;
    const ga = Math.floor(i.a / G), go = Math.floor(i.o / G);
    let mejor = null, md = 200;
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++)
      for (const p of rejilla.get((ga + x) + '_' + (go + y)) || []) {
        const d = dist(i.a, i.o, p.a, p.o); if (d < md) { md = d; mejor = p; }
      }
    if (mejor) i.p = mejor.n;
  }
}

async function main() {
  const vistos = new Set(), items = [], porComunidad = {};
  for (const c of COMUNIDADES) {
    const els = await pedir(consulta(c), c);
    let n = 0;
    for (const e of els) {
      const id = e.type + e.id;
      if (vistos.has(id)) continue;
      vistos.add(id);
      const r = registro(e);
      if (r) { items.push(r); n++; }
    }
    porComunidad[c] = n;
    await espera(5000);
  }

  // Añadidos a mano (por ejemplo, parques cubiertos que OpenStreetMap no marca)
  const extraFile = path.join(OUT, 'extra.json');
  if (fs.existsSync(extraFile)) {
    const extra = JSON.parse(fs.readFileSync(extraFile, 'utf8'));
    for (const r of extra) {
      if (typeof r.a !== 'number' || typeof r.o !== 'number' || !r.c) continue;
      // si OpenStreetMap ya tiene ese sitio (a menos de 80 m y del mismo tipo), no se duplica
      if (items.some(x => x.c === r.c && dist(x.a, x.o, r.a, r.o) < 80)) continue;
      items.push(r);
    }
    console.log(`Añadidos a mano: ${extra.length}`);
  }

  if (items.length < 5000) throw new Error(`Muy pocos datos (${items.length}); no se actualiza nada`);
  nombrarParques(items);

  const zonas = new Map();
  for (const r of items) {
    const k = Math.floor(r.a / TS) + '_' + Math.floor(r.o / TS);
    if (!zonas.has(k)) zonas.set(k, []);
    zonas.get(k).push(r);
  }

  const dir = path.join(OUT, 'tiles');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const [k, v] of zonas) fs.writeFileSync(path.join(dir, k + '.json'), JSON.stringify(v));
  const tiles = [...zonas.keys()].sort();
  fs.writeFileSync(path.join(OUT, 'index.json'),
    JSON.stringify({ built: new Date().toISOString(), size: TS, total: items.length, porComunidad, tiles }));
  console.log(`Listo: ${items.length} planes en ${tiles.length} zonas`);
}

main().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
