// Miniplanes · descarga diaria de la agenda cultural (teatro, música, danza, cine, actividades infantiles…)
// Fuente 1: Kulturklik (Gobierno Vasco, datos abiertos) → Euskadi, Navarra e Iparralde.
// Guarda los eventos de los próximos 45 días troceados en zonas de 0,5° en data/agenda/.
// Si algo falla, termina con error y NO toca la agenda anterior.
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.join(process.env.OUT_DIR || 'data', 'agenda');
const TS = 0.5;
const DIAS = 45;
const espera = ms => new Promise(r => setTimeout(r, process.env.FAST ? 0 : ms));
const hoy = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Madrid' }));
const iso = d => d.toISOString().slice(0, 10);
const HOY = iso(new Date(Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate())));
const LIMITE = iso(new Date(Date.parse(HOY) + DIAS * 864e5));

// Tipos de Kulturklik que nos interesan → nuestro tipo
const TIPOS = { 1: 'concierto', 2: 'teatro', 3: 'expo', 4: 'danza', 8: 'feria', 9: 'cine', 10: 'otro',
  13: 'festival', 14: 'infantil', 15: 'otro', 16: 'fiesta' };
// Al aire libre (para el modo lluvia); el resto se considera bajo techo
const FUERA = new Set(['feria', 'fiesta', 'festival']);

async function pedir(url) {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'Miniplanes/1.0 (agenda diaria)' }, signal: AbortSignal.timeout(60000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) {
      console.log(`  intento ${i + 1} falló: ${e.message}`);
      await espera(5000 * (i + 1));
    }
  }
  throw new Error('No se pudo descargar ' + url);
}

const ENT = { aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó',
  Uacute: 'Ú', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', nbsp: ' ', amp: '&', quot: '"', laquo: '«', raquo: '»', iexcl: '¡', iquest: '¿',
  hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ccedil: 'ç', agrave: 'à', egrave: 'è', ograve: 'ò' };
const texto = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&(\w+);/g, (m, n) => ENT[n] ?? ' ').replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n)).replace(/\s+/g, ' ').trim();

const NINOS = /(público|publico|teatro|espectáculo|espectaculo|actividad|taller|cine|concierto|programa|sesión|sesion|función|funcion) (infantil|familiar)|infantil y familiar|en familia|para toda la familia|para familias|todos los públicos|niñ[oa]s|peques|pequeñ[oa]s\b|beb[eé]s|\bbaby|txiki|haurrentzat|haur(entzako|ak)\b|haur jarduera|umeentzat|familientzat|familia osoarentzat|ipuin kontalari|ipuin-kontaketa|cuentacuentos|hora del cuento|t[ií]teres|marionetas?|txotxongilo|\bmag(ia|o|oa)\b|payas|clown|pailazo|porrotx|edad:? ?\d|\d{1,2} ?(-|a|y) ?\d{1,2} (años|urte)|a partir de \d+ años|\d+ urtetik/i;
const ADULTOS = /adultos|\+ ?18|mayores de 18|\+55|solo para adultos|helduentzat/i;

function edad(t) {
  let m = t.match(/(?:edad:?\s*)?(\d{1,2})\s*(?:-|a|y|–)\s*(\d{1,2})\s*(?:años|urte)/i);
  if (m && +m[1] <= +m[2] && +m[2] <= 18) return m[1] + '-' + m[2];
  m = t.match(/a partir de (\d{1,2}) años|(\d{1,2}) urtetik (?:aurrera|gora)|\+ ?(\d{1,2}) años/i);
  if (m) { const n = m[1] || m[2] || m[3]; if (+n <= 16) return n + '+'; }
  return '';
}
const url = (...us) => us.find(u => u && /^https?:\/\//i.test(u)) || '';

async function kulturklik() {
  const eventos = [];
  const primera = await pedir('https://api.euskadi.eus/culture/events/v1.0/events/upcoming?_page=1');
  const paginas = primera.totalPages || 1;
  console.log(`Kulturklik: ${primera.totalItems} eventos en ${paginas} páginas`);
  for (let p = 1; p <= paginas; p++) {
    const j = p === 1 ? primera : await pedir(`https://api.euskadi.eus/culture/events/v1.0/events/upcoming?_page=${p}`);
    for (const it of j.items || []) {
      const k = TIPOS[it.type];
      if (!k) continue;
      const nombre = texto(it.nameEs || it.nameEu);
      if (/^\((suspendido|cancelado|aplazado|bertan behera|atzeratuta)/i.test(nombre)) continue;
      const from = String(it.startDate || '').slice(0, 10), to = String(it.endDate || it.startDate || '').slice(0, 10);
      if (!from || to < HOY || from > LIMITE) continue;
      const lat = parseFloat(it.municipalityLatitude), lon = parseFloat(it.municipalityLongitude);
      if (!isFinite(lat) || !isFinite(lon)) continue;
      const desc = texto(it.descriptionEs) + ' ' + texto(it.descriptionEu);
      const todo = nombre + ' ' + texto(it.nameEu) + ' ' + desc;
      const ninos = (k === 'infantil' || NINOS.test(todo)) && !ADULTOS.test(nombre + ' ' + desc.slice(0, 300));
      const e = { id: 'kk' + it.id, t: nombre.slice(0, 140), k, from, to, a: +lat.toFixed(4), o: +lon.toFixed(4),
        mu: texto(it.municipalityEs).slice(0, 60) };
      const te = texto(it.nameEu); if (te && te !== nombre) e.te = te.slice(0, 140);
      const v = texto(it.establishmentEs); if (v) e.v = v.slice(0, 80);
      const ve = texto(it.establishmentEu); if (ve && ve !== v) e.ve = ve.slice(0, 80);
      const h = texto(it.openingHoursEs); if (h && !/^(none|null)$/i.test(h)) e.h = h.slice(0, 60);
      const pr = texto(it.priceEs); if (pr) e.p = pr.slice(0, 40);
      const lg = String(it.language || '').toLowerCase(); if (['es', 'eu', 'en', 'fr'].includes(lg)) e.lg = lg;
      const u = url(it.sourceUrlEs, it.purchaseUrlEs, it.urlEventEs); if (u) e.u = u;
      if (!FUERA.has(k)) e.i = 1;
      if (ninos) { e.n = 1; const ed = edad(desc); if (ed) e.ed = ed; }
      eventos.push(e);
    }
    if (p % 25 === 0) console.log(`  página ${p}/${paginas}: ${eventos.length} eventos útiles`);
    await espera(250);
  }
  return eventos;
}

async function main() {
  const fuentes = [];
  const todos = [];
  const kk = await kulturklik();
  if (kk.length < 100) throw new Error(`Muy pocos eventos de Kulturklik (${kk.length}); no se actualiza nada`);
  todos.push(...kk);
  fuentes.push({ id: 'kulturklik', nombre: 'Kulturklik · Gobierno Vasco (Open Data Euskadi)', eventos: kk.length });

  const zonas = new Map();
  for (const e of todos) {
    const k = Math.floor(e.a / TS) + '_' + Math.floor(e.o / TS);
    if (!zonas.has(k)) zonas.set(k, []);
    zonas.get(k).push(e);
  }
  const dir = path.join(OUT, 'tiles');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const [k, v] of zonas) {
    v.sort((x, y) => x.from.localeCompare(y.from));
    fs.writeFileSync(path.join(dir, k + '.json'), JSON.stringify(v));
  }
  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ built: new Date().toISOString(), desde: HOY, hasta: LIMITE,
    size: TS, total: todos.length, ninos: todos.filter(e => e.n).length, fuentes, tiles: [...zonas.keys()].sort() }));
  console.log(`Listo: ${todos.length} eventos (${todos.filter(e => e.n).length} para peques) en ${zonas.size} zonas`);
}

main().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
