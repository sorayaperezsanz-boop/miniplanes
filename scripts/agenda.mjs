// Miniplanes · descarga diaria de la agenda cultural (teatro, música, danza, cine, actividades infantiles…)
// Fuentes oficiales en datos abiertos:
//   Kulturklik (Gobierno Vasco) · Ayuntamiento de Madrid · Ayuntamiento de Barcelona ·
//   Generalitat de Catalunya · Ayuntamiento de Zaragoza · Junta de Castilla y León
// Guarda los eventos de los próximos 45 días troceados en zonas de 0,5° en data/agenda/.
// Si una fuente falla, se conservan sus eventos del día anterior; las demás se actualizan igual.
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.join(process.env.OUT_DIR || 'data', 'agenda');
const TS = 0.5;
const DIAS = 45;
const MAX_DURACION = 120; // días; lo que dura más es casi permanente (museos), ya está en "Sitios"
const espera = ms => new Promise(r => setTimeout(r, process.env.FAST ? 0 : ms));
const hoy = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Madrid' }));
const iso = d => d.toISOString().slice(0, 10);
const HOY = process.env.HOY || iso(new Date(Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate())));
const LIMITE = iso(new Date(Date.parse(HOY) + DIAS * 864e5));
const FUERA = new Set(['feria', 'fiesta', 'festival']);

async function pedir(url, tipo = 'json') {
  let ultimo = '';
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Miniplanes/1.0; +https://sorayaperezsanz-boop.github.io/miniplanes/)', Accept: 'application/json,text/plain,*/*' }, signal: AbortSignal.timeout(300000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const txt = await r.text();
      if (tipo !== 'json') return txt;
      try { return JSON.parse(txt.replace(/^\uFEFF/, '')); } catch (e) { throw new Error('respuesta no es JSON: ' + txt.slice(0, 120).replace(/\s+/g, ' ')); }
    } catch (e) {
      ultimo = e.message;
      console.log(`  intento ${i + 1} falló (${url.slice(0, 80)}): ${e.message}`);
      await espera(5000 * (i + 1));
    }
  }
  throw new Error('No se pudo descargar ' + url.slice(0, 90) + ' · ' + ultimo);
}

const ENT = { aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó',
  Uacute: 'Ú', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', nbsp: ' ', amp: '&', quot: '"', laquo: '«', raquo: '»', iexcl: '¡', iquest: '¿',
  hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ccedil: 'ç', agrave: 'à', egrave: 'è', ograve: 'ò', middot: '·', apos: "'" };
const texto = h => String(h ?? '').replace(/<[^>]+>/g, ' ').replace(/&(\w+);/g, (m, n) => ENT[n] ?? ' ').replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n)).replace(/\s+/g, ' ').trim();
const corta = (s, n) => { s = texto(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

const NINOS = /(público|publico|teatro|espectáculo|espectaculo|actividad|taller|cine|concierto|programa|sesión|sesion|función|funcion) (infantil|familiar)|infantil y familiar|en familia|para toda la familia|para familias|niñ[oa]s|peques|pequeñ[oa]s\b|beb[eé]s|\bbaby|txiki|haurrentzat|haur(entzako|ak)\b|haur jarduera|umeentzat|familientzat|familia osoarentzat|ipuin kontalari|ipuin-kontaketa|cuentacuentos|hora del cuento|t[ií]teres|marionetas?|txotxongilo|\bmag(ia|o|oa)\b|payas|clown|pailazo|porrotx|edad:? ?\d|\d{1,2} ?(-|a|y) ?\d{1,2} (años|urte)|a partir de \d+ años|\d+ urtetik|infants|famílies|en família|titelles|contacontes|\bnens\b|criança/i;
const ADULTOS = /adultos|\+ ?18|mayores de 18|\+55|solo para adultos|helduentzat|per a adults|majors de 18/i;
function edad(t) {
  let m = t.match(/(?:edad:?\s*)?(\d{1,2})\s*(?:-|a|y|–)\s*(\d{1,2})\s*(?:años|urte|anys)/i);
  if (m && +m[1] <= +m[2] && +m[2] <= 18) return m[1] + '-' + m[2];
  m = t.match(/a partir de (\d{1,2}) (?:años|anys)|(\d{1,2}) urtetik (?:aurrera|gora)|\+ ?(\d{1,2}) (?:años|anys)/i);
  if (m) { const n = m[1] || m[2] || m[3]; if (+n <= 16) return n + '+'; }
  return '';
}
const web = (...us) => us.find(u => u && /^https?:\/\//i.test(String(u).trim()))?.trim() || '';
const dia = s => String(s || '').slice(0, 10);
const hora = s => { const m = String(s || '').match(/[T ](\d{2}):(\d{2})/); return m && m[1] + m[2] !== '0000' ? `${m[1]}:${m[2]}` : ''; };
const titulo = s => String(s || '').toLowerCase().replace(/(^|[\s\-'(\/])(\p{L})/gu, (m, a, b) => a + b.toUpperCase())
  .replace(/ (De|Del|La|Las|Les|Los|El|I|Y|D'|L')(?= )/g, m => m.toLowerCase());
const CANCEL = /^\(?\s*(suspendido|cancelado|aplazado|anulado|bertan behera|atzeratuta|suspès|ajornat|cancel·lat)/i;

// Construye el registro común; devuelve null si no vale
function evento(src, o) {
  const t = corta(o.t, 140);
  if (!t || CANCEL.test(t)) return null;
  const from = dia(o.from), to = dia(o.to || o.from);
  if (!/^\d{4}-\d\d-\d\d$/.test(from) || !/^\d{4}-\d\d-\d\d$/.test(to) || to < from) return null;
  if (to < HOY || from > LIMITE) return null;
  if ((Date.parse(to) - Date.parse(from)) / 864e5 > MAX_DURACION) return null;
  const a = parseFloat(o.lat), lo = parseFloat(o.lon);
  if (!isFinite(a) || !isFinite(lo) || a < 27 || a > 44.5 || lo < -18.5 || lo > 4.6) return null; // España (y alrededores)
  const desc = texto(o.desc).slice(0, 1500);
  const todo = t + ' ' + (o.te || '') + ' ' + (o.extra || '') + ' ' + desc;
  const ninos = (o.kids || o.k === 'infantil' || NINOS.test(todo)) && !o.adultos && !ADULTOS.test(t + ' ' + desc.slice(0, 300));
  if (!o.k) { if (!ninos) return null; o.k = 'otro'; }
  const e = { id: src + o.id, t, k: o.k, from, to, a: +a.toFixed(4), o: +lo.toFixed(4), mu: corta(o.mu, 60) };
  const te = corta(o.te, 140); if (te && te !== t) e.te = te;
  const v = corta(o.v, 80); if (v) e.v = v;
  const ve = corta(o.ve, 80); if (ve && ve !== v) e.ve = ve;
  const h = corta(o.h, 60); if (h && !/^(none|null|undefined)$/i.test(h)) e.h = h;
  const p = o.free ? 'Gratis' : corta(o.p, 40); if (p) e.p = p;
  if (['es', 'eu', 'en', 'fr', 'ca'].includes(o.lg)) e.lg = o.lg;
  const u = web(o.u); if (u) e.u = u;
  if (!FUERA.has(e.k) && !o.fuera) e.i = 1;
  if (ninos) { e.n = 1; const ed = o.ed || edad(todo); if (ed) e.ed = ed; }
  return e;
}

/* ───────── Kulturklik · Euskadi, Navarra e Iparralde ───────── */
const KK = { 1: 'concierto', 2: 'teatro', 3: 'expo', 4: 'danza', 8: 'feria', 9: 'cine', 10: 'otro', 13: 'festival', 14: 'infantil', 15: 'otro', 16: 'fiesta' };
async function kulturklik() {
  const out = [];
  const base = 'https://api.euskadi.eus/culture/events/v1.0/events/upcoming?_page=';
  const primera = await pedir(base + 1);
  const paginas = primera.totalPages || 1;
  console.log(`  ${primera.totalItems} eventos en ${paginas} páginas`);
  for (let p = 1; p <= paginas; p++) {
    const j = p === 1 ? primera : await pedir(base + p);
    for (const it of j.items || []) {
      const k = KK[it.type]; if (!k) continue;
      const lg = String(it.language || '').toLowerCase();
      out.push(evento('kk', { id: it.id, t: it.nameEs || it.nameEu, te: it.nameEu, k, from: it.startDate, to: it.endDate,
        lat: it.municipalityLatitude, lon: it.municipalityLongitude, mu: it.municipalityEs, v: it.establishmentEs, ve: it.establishmentEu,
        h: it.openingHoursEs, p: it.priceEs, lg, u: web(it.sourceUrlEs, it.purchaseUrlEs, it.urlEventEs), desc: (it.descriptionEs || '') + ' ' + (it.descriptionEu || '') }));
    }
    await espera(250);
  }
  return out;
}

/* ───────── Ayuntamiento de Madrid · próximos 100 días ───────── */
const MAD = [[/Teatro|Performance|Comedia|Zarzuela|Musical|CircoMagia|Opera/i, 'teatro'], [/Cuentacuentos|Titeres|Infantil/i, 'infantil'],
  [/Musica|Coro|Flamenco|Jazz|Clasica|Rock|Pop|Concierto|Cantautor|Electronica|Tango/i, 'concierto'], [/Danza|Baile/i, 'danza'],
  [/Cine|Audiovisual/i, 'cine'], [/Exposicion|^Arte$|Fotografia/i, 'expo'], [/Festival/i, 'festival'], [/Feria|Mercad/i, 'feria'],
  [/Fiesta|Navidad|Belen|Cabalgata|Carnaval/i, 'fiesta'], [/Excursion|Itinerario|Calle|Taller|Curso|Campamento|Deportiva/i, null]];
const MAD_NO = /Conferencia|ClubesLectura|Capacitacion|Idiomas|EnLinea|Concurso|Recitales|Literatura|Historia|Comemoracion/i;
async function madrid() {
  const j = await pedir('https://datos.madrid.es/egob/catalogo/206974-0-agenda-eventos-culturales-100.json');
  const g = j['@graph'] || [];
  console.log(`  ${g.length} eventos`);
  return g.map(x => {
    const ty = String(x['@type'] || '').split('/').pop();
    const aud = String(x.audience || '');
    const kids = /Niños|Familias/i.test(aud) || /Cuentacuentos|Titeres/i.test(ty);
    let k = (MAD.find(([re]) => re.test(ty)) || [, 'otro'])[1];
    if (MAD_NO.test(ty) && !kids) return null;
    const loc = x.location || {}, ar = x.address?.area || {};
    return evento('md', { id: x.id || x.uid, t: x.title, k: k || (kids ? 'otro' : 'otro'), from: x.dtstart, to: x.dtend, lat: loc.latitude, lon: loc.longitude,
      mu: titulo(ar.locality || 'Madrid'), v: x['event-location'], h: x.time, free: +x.free === 1, p: x.price, u: x.link, desc: x.description,
      kids, adultos: /^(Mayores|Mujeres|Jovenes)(,(Mayores|Mujeres|Jovenes|PoblaciónGeneral))*$/.test(aud), fuera: /Calle|Cabalgata/i.test(ty), lg: 'es' });
  });
}

/* ───────── Ayuntamiento de Barcelona · agenda cultural ───────── */
const BCN = [[/Titelles|Contes|Contacontes/i, 'infantil'], [/Teatre|Circ|Màgia|Òpera|Musical|Monòleg|Clown/i, 'teatro'],
  [/Concert|Música|Pop|Rock|Jazz|Cant coral|Hip-hop|Flamenc|Sardanes|carilló|Electrònica/i, 'concierto'], [/Dansa|Balls/i, 'danza'],
  [/Cinema|Projecc|Audiovisual|Animació/i, 'cine'], [/Exposici|Fotografia|Pintura|Escultura|Arts plàstiques/i, 'expo'], [/Festival/i, 'festival'],
  [/Fira|Mostres|mercat/i, 'feria'], [/Festes|Nadal|Cavalcad|Tradicions|Correfoc|Castellers|Gegants|Cercaviles|Pessebre|Bestiari|Diables|Focs/i, 'fiesta']];
const BCN_NO = /Alteracions de trànsit|Manifestacions|Campanyes|Cooperació|Horaris d'atraccions/i;
async function barcelona() {
  const a = await pedir('https://opendata-ajuntament.barcelona.cat/data/dataset/2767159c-1c98-46b8-a686-2b25b40cb053/resource/59b9c807-f6c1-4c10-ac51-1ace65485079/download');
  const arr = Array.isArray(a) ? a : (a.result || a.data || []);
  console.log(`  ${arr.length} eventos`);
  return arr.map(x => {
    if (/Suspès|Ajornat|Cancel/i.test(x.event_status_name || '')) return null;
    const cls = (x.classifications_data || []).map(c => c.name || '').join(' | ');
    if (BCN_NO.test(cls) && !/Concert|Teatre|Dansa|Exposici/i.test(cls)) return null;
    const kids = /infants|famílies/i.test(cls);
    const k = (BCN.find(([re]) => re.test(cls)) || [])[1] || (kids ? 'otro' : null);
    const ad = (x.addresses || []).find(d => d.main_address) || (x.addresses || [])[0] || {};
    const g = x.geo_epgs_4326_latlon || {};
    const un = x.start_date && dia(x.start_date) === dia(x.end_date || x.start_date);
    const lliure = (x.tickets_data || []).some(t => /Lliure|Gratu/i.test(t.name || ''));
    const u = (x.values || []).map(v => v.url_value).find(Boolean);
    return evento('bc', { id: x.register_id, t: x.name, k, from: x.start_date, to: x.end_date || x.start_date, lat: g.lat, lon: g.lon,
      mu: titulo(ad.town || 'Barcelona'), v: ad.place, h: un ? hora(x.start_date) : '', free: lliure, u, desc: x.body, extra: cls, kids,
      adultos: /joves \( = > 18/i.test(cls) && !kids, fuera: /aire lliure/i.test(cls), lg: 'ca' });
  });
}

/* ───────── Generalitat de Catalunya · agenda cultural (toda Cataluña) ───────── */
const CAT = [[/teatre|circ|magia|opera/i, 'teatro'], [/concerts/i, 'concierto'], [/dansa/i, 'danza'], [/cinema|audiovisual/i, 'cine'],
  [/exposicions/i, 'expo'], [/festivals/i, 'festival'], [/fires/i, 'feria'], [/festes|nadal|carnaval|sant-joan/i, 'fiesta'], [/rutes|visites/i, 'otro']];
async function catalunya() {
  const w = `data_fi>='${HOY}T00:00:00' AND data_inici<='${LIMITE}T23:59:59'`;
  const out = [];
  for (let off = 0; off < 20000; off += 2000) {
    const a = await pedir(`https://analisi.transparenciacatalunya.cat/resource/rhpv-yr4f.json?$limit=2000&$offset=${off}&$order=codi&$where=${encodeURIComponent(w)}`);
    for (const x of a) {
      if (/^s[ií]$/i.test(x.permanent || '')) continue;
      const tags = String(x.tags_categor_es || '');
      const kids = /infantil/.test(tags);
      const k = (CAT.find(([re]) => re.test(tags)) || [])[1] || (kids ? 'otro' : null);
      const mu = String(x.comarca_i_municipi || x.municipi || '').split('/').pop().replace(/-/g, ' ');
      out.push(evento('ct', { id: x.codi, t: x.denominaci, k, from: x.data_inici, to: x.data_fi, lat: x.latitud, lon: x.longitud,
        mu: titulo(mu), v: x.espai, h: x.horari, free: /^s[ií]$/i.test(x.gratuita || '') && !/€/.test(x.entrades || ''), p: x.entrades,
        u: web(x.url, x.linkbotoentrades), desc: x.descripcio, extra: tags, kids, lg: 'ca' }));
    }
    if (a.length < 2000) break;
    await espera(500);
  }
  console.log(`  ${out.length} eventos`);
  return out;
}

/* ───────── Ayuntamiento de Zaragoza ───────── */
const ZGZ = [[/Teatro/i, 'teatro'], [/Música/i, 'concierto'], [/Cine|Imagen/i, 'cine'], [/Exposiciones|Artes plásticas/i, 'expo'],
  [/Ferias y Fiestas/i, 'fiesta'], [/Ocio y Juegos|Medio Ambiente|Ciencia|Cursos y Talleres|vacacionales|Visitas/i, null]];
const ZGZ_NO = /Formación|Idiomas|Desarrollo personal|Conferencias|Deporte|Gastronomía|Turismo/i;
async function zaragoza() {
  const q = encodeURIComponent(`endDate=ge=${HOY}T00:00:00Z;startDate=le=${LIMITE}T23:59:59Z`);
  const out = [];
  for (let start = 0; start < 10000; start += 500) {
    const j = await pedir(`https://www.zaragoza.es/sede/servicio/cultura/evento/list.json?srsname=wgs84&rows=500&start=${start}&q=${q}`);
    const R = j.result || [];
    for (const x of R) {
      const cat = (x.category || []).map(c => c.title).join(' | ');
      const pop = (x.population || []).map(c => c.title).join(' | ');
      const kids = /Infancia/i.test(pop) || (x.maxAge != null && +x.maxAge <= 14);
      if (ZGZ_NO.test(cat) && !/Teatro|Música|Cine|Exposiciones/.test(cat) && !kids) continue;
      const k = (ZGZ.find(([re]) => re.test(cat)) || [, null])[1];
      const sub = (x.subEvent || [])[0] || {};
      const g = x.geometry?.coordinates || sub.location?.geometry?.coordinates || [];
      const pr = (x.price || [])[0] || {};
      let ed = '';
      if (x.minAge != null && x.maxAge != null && +x.maxAge <= 16) ed = `${+x.minAge}-${+x.maxAge}`;
      else if (x.minAge != null && +x.minAge > 0 && +x.minAge <= 16 && (x.maxAge == null || +x.maxAge >= 90)) ed = `${+x.minAge}+`;
      out.push(evento('zg', { id: x.id, t: x.title, k: k || (kids ? 'otro' : null), from: x.startDate, to: x.endDate, lat: g[1], lon: g[0],
        mu: 'Zaragoza', v: sub.location?.title, h: hora(sub.startDate || x.startDate), free: /Gratu/i.test(pr.fareGroup || '') || pr.hasCurrencyValue === 0,
        p: pr.hasCurrencyValue ? pr.hasCurrencyValue + ' €' : '', u: web(x.url, `https://www.zaragoza.es/sede/servicio/cultura/evento/${x.id}`),
        desc: x.description, extra: pop, kids, ed, adultos: x.minAge != null && +x.minAge >= 18, lg: 'es' }));
    }
    if (start + 500 >= (j.totalCount || 0) || !R.length) break;
    await espera(500);
  }
  console.log(`  ${out.length} eventos`);
  return out;
}

/* ───────── Junta de Castilla y León · agenda cultural ───────── */
const CYL = [[/Concierto|Música/i, 'concierto'], [/Teatro|Espectáculo/i, 'teatro'], [/Danza/i, 'danza'], [/Cine/i, 'cine'],
  [/Exposici/i, 'expo'], [/Feria|Fiesta/i, 'fiesta'], [/Festival/i, 'festival'], [/Infantil|Cuentacuentos/i, 'infantil']];
async function castillayleon() {
  const ds = 'https://analisis.datosabiertos.jcyl.es/api/explore/v2.1/catalog/datasets/eventos-de-la-agenda-cultural-categorizados-y-geolocalizados/records';
  const w = encodeURIComponent(`fecha_fin>="${HOY}" and fecha_inicio<="${LIMITE}"`);
  const out = [];
  for (let off = 0; off < 9900; off += 100) {
    const j = await pedir(`${ds}?limit=100&offset=${off}&where=${w}`);
    const R = j.results || [];
    for (const x of R) {
      const c = (x.categoria || '') + ' ' + (x.tematica || '');
      const kids = /infan|niñ|famil|beb/i.test(x.destinatarios || '');
      out.push(evento('cl', { id: x.id_evento, t: x.titulo, k: (CYL.find(([re]) => re.test(c)) || [, 'otro'])[1], from: x.fecha_inicio, to: x.fecha_fin,
        lat: x.latitud ?? x.posicion?.lat, lon: x.longitud ?? x.posicion?.lon, mu: x.nombre_localidad, v: x.lugar_celebracion,
        h: x.hora_inicio ? String(x.hora_inicio).slice(0, 5) : '', free: /gratu/i.test(x.precio || ''), p: x.precio, u: x.enlace_contenido,
        desc: x.descripcion, extra: x.destinatarios, kids, lg: 'es' }));
    }
    if (R.length < 100) break;
    await espera(300);
  }
  console.log(`  ${out.length} eventos`);
  return out;
}

const FUENTES = [
  { id: 'kk', nombre: 'Kulturklik · Gobierno Vasco', fn: kulturklik },
  { id: 'md', nombre: 'Ayuntamiento de Madrid', fn: madrid },
  { id: 'bc', nombre: 'Ajuntament de Barcelona', fn: barcelona },
  { id: 'ct', nombre: 'Generalitat de Catalunya', fn: catalunya },
  { id: 'zg', nombre: 'Ayuntamiento de Zaragoza', fn: zaragoza },
  { id: 'cl', nombre: 'Junta de Castilla y León', fn: castillayleon },
];

// Eventos guardados ayer (para no perder una fuente si hoy falla)
function anteriores() {
  const dir = path.join(OUT, 'tiles'), v = [];
  try { for (const f of fs.readdirSync(dir)) v.push(...JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); } catch (e) {}
  return v.filter(e => e && e.to >= HOY);
}

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

export async function main() {
  const viejos = anteriores();
  const todos = [], resumen = [];
  for (const f of FUENTES) {
    console.log(`▶ ${f.nombre}`);
    let ev = [], ok = true, error = '';
    try { ev = (await f.fn()).filter(Boolean); if (!ev.length) throw new Error('0 eventos'); }
    catch (e) { ok = false; error = String(e.message || e).slice(0, 200); console.log(`  ⚠ ${f.nombre} falló: ${e.message}. Se mantienen los eventos de ayer.`); ev = viejos.filter(x => String(x.id).startsWith(f.id)); }
    console.log(`  → ${ev.length} eventos útiles (${ev.filter(e => e.n).length} para peques)${ok ? '' : ' [de ayer]'}`);
    todos.push(...ev);
    resumen.push({ id: f.id, nombre: f.nombre, eventos: ev.length, ok, ...(error ? { error } : {}) });
  }
  // Quitar duplicados (misma obra, mismo día, mismo sitio: p. ej. Barcelona y la Generalitat)
  const vistos = new Map(), lista = [];
  for (const e of todos) {
    const k = norm(e.t).slice(0, 50) + '|' + e.from + '|' + Math.round(e.a * 50) + '_' + Math.round(e.o * 50);
    if (vistos.has(k)) { const p = vistos.get(k); if (e.n) p.n = 1; continue; }
    vistos.set(k, e); lista.push(e);
  }
  if (lista.length < 300) throw new Error(`Muy pocos eventos (${lista.length}); no se actualiza nada`);

  const zonas = new Map();
  for (const e of lista) {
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
    size: TS, total: lista.length, ninos: lista.filter(e => e.n).length, fuentes: resumen, tiles: [...zonas.keys()].sort() }));
  console.log(`Listo: ${lista.length} eventos (${lista.filter(e => e.n).length} para peques) en ${zonas.size} zonas`);
}

if (!process.env.NO_MAIN) main().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
