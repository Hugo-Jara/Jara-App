// Jara · Fotos del plantel (Apps Script, cuenta del club)
//
// Guarda en el Drive del club las fotos y videos que suben los jugadores y el
// cuerpo técnico desde la app (migraciones 0071 y 0074). Unidad compartida
// "Fotos y Videos", carpeta "Fotos del plantel/<día> <plantel> vs <rival>".
//
// Los videos (0074) llegan en trozos de 5 MB: el mini programa abre una subida
// reanudable en el Drive y va pasando cada trozo. Así un video de cientos de MB
// no choca con el límite de tamaño de cada pedido a Apps Script.
//
// Se publica como app web: Ejecutar como "Yo" (la cuenta del club), acceso
// "Cualquiera". No confía en quien llama: cada foto trae un ticket que firmó
// la base de datos con SECRETO (vale 2 horas y es para un partido y una
// persona). Sin ticket válido no guarda nada.
//
// SECRETO es el mismo que se guarda en la base (fotos_plantel_config). Este
// archivo va en el repo SIN el secreto: la copia con el secreto la tiene el
// administrador de la app.

const SECRETO = 'PEGAR_AQUI_EL_SECRETO';
// Unidad compartida "Fotos y Videos". La cuenta del club debe ser Gestor de contenido.
const UNIDAD_ID = '0ADoGnNfid0iRUk9PVA';
const RAIZ = 'Fotos del plantel';
const MAX_BYTES = 8 * 1024 * 1024; // la app manda fotos de unos 300-900 KB
const MAX_VIDEO = 300 * 1024 * 1024; // igual que en la app (src/lib/fotosPlantel.js)
const TROZO = 5 * 1024 * 1024; // múltiplo de 256 KB, como pide el Drive
const TIPOS_VIDEO = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/3gpp': '3gp', 'video/x-m4v': 'm4v' };
const SUBIR_DRIVE = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true';

// Correr una vez desde el editor para que Google pida los permisos.
// (Con los videos pide además "conectarse a un servicio externo": es el Drive.)
function preparar() {
  const c = carpeta_('_prueba');
  c.setTrashed(true);
  UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/about?fields=user', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  Logger.log('Listo: ya tiene permiso para guardar en la unidad del club.');
}

function hex_(bytes) {
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}
function firma_(texto) {
  return hex_(Utilities.computeHmacSha256Signature(texto, SECRETO, Utilities.Charset.UTF_8));
}
function iguales_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function responder_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function carpeta_(nombre) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const unidad = DriveApp.getFolderById(UNIDAD_ID);
    let it = unidad.getFoldersByName(RAIZ);
    let raiz;
    if (it.hasNext()) raiz = it.next();
    else {
      raiz = unidad.createFolder(RAIZ);
      try { raiz.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
    }
    it = raiz.getFoldersByName(nombre);
    if (it.hasNext()) return it.next();
    const c = raiz.createFolder(nombre);
    try { c.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
    return c;
  } finally {
    lock.releaseLock();
  }
}

// Revisa el ticket de la base: "<datos en base64>.<firma>".
function leerTicket_(ticket) {
  const partes = String(ticket || '').split('.');
  if (partes.length !== 2 || !iguales_(firma_(partes[0]), partes[1])) return null;
  let d;
  try { d = JSON.parse(Utilities.newBlob(Utilities.base64Decode(partes[0])).getDataAsString('UTF-8')); }
  catch (e) { return null; }
  if (!d || !d.p || !d.q || !d.c || !(d.v * 1000 > Date.now())) return null;
  return d;
}

function nombreCarpeta_(t) {
  return String(t.c).replace(/[\\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Partido';
}
function nombreArchivo_(t, ext) {
  return Utilities.formatDate(new Date(), 'America/Santiago', 'HHmmss') + '-'
    + String(t.q).slice(0, 8) + '-' + Math.random().toString(36).slice(2, 6) + '.' + ext;
}
function cabecera_(r, nombre) {
  const h = r.getHeaders() || {};
  for (const k in h) if (k.toLowerCase() === nombre) return String(h[k]);
  return '';
}

// Respuesta del Drive a un trozo: 308 = sigue (Range dice hasta dónde llegó),
// 200/201 = terminó (trae el id del archivo).
function trasTrozo_(s, r) {
  const codigo = r.getResponseCode();
  if (codigo === 308) {
    const m = cabecera_(r, 'range').match(/bytes=0-(\d+)/);
    return responder_({ ok: true, siguiente: m ? Number(m[1]) + 1 : 0 });
  }
  if (codigo === 200 || codigo === 201) {
    let id = '';
    try { id = String(JSON.parse(r.getContentText()).id || ''); } catch (err) {}
    if (!/^[A-Za-z0-9_-]{10,100}$/.test(id)) return responder_({ ok: false, error: 'El Drive no devolvió el video.' });
    try { DriveApp.getFileById(id).setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (err) {}
    CacheService.getScriptCache().remove('v-' + s.id);
    return responder_({ ok: true, archivo: id, firma: firma_('video:' + id + ':' + s.p + ':' + s.q) });
  }
  if (codigo === 404 || codigo === 410) return responder_({ ok: false, error: 'La subida del video venció. Súbelo de nuevo.' });
  return responder_({ ok: false, error: 'El Drive no recibió esa parte del video (' + codigo + ').' });
}

function sesion_(id) {
  if (!/^[A-Za-z0-9-]{20,60}$/.test(String(id || ''))) return null;
  const guardada = CacheService.getScriptCache().get('v-' + id);
  if (!guardada) return null;
  const s = JSON.parse(guardada);
  s.id = id;
  return s;
}

function doGet() {
  return responder_({ ok: true, servicio: 'fotos-del-plantel' });
}

function doPost(e) {
  let b;
  try { b = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return responder_({ ok: false, error: 'pedido' }); }

  if (b.accion === 'subir') {
    const t = leerTicket_(b.ticket);
    if (!t) return responder_({ ok: false, error: 'El permiso para subir venció. Vuelve a intentarlo.' });
    let bytes;
    try { bytes = Utilities.base64Decode(String(b.foto || '')); }
    catch (err) { return responder_({ ok: false, error: 'La foto llegó mal.' }); }
    if (!bytes.length || bytes.length > MAX_BYTES) return responder_({ ok: false, error: 'La foto pesa demasiado.' });
    // Solo JPEG (la app siempre convierte a JPEG): empieza con FF D8 FF.
    if ((bytes[0] & 0xff) !== 0xff || (bytes[1] & 0xff) !== 0xd8 || (bytes[2] & 0xff) !== 0xff) {
      return responder_({ ok: false, error: 'Eso no es una foto.' });
    }
    const c = carpeta_(nombreCarpeta_(t));
    const archivo = c.createFile(Utilities.newBlob(bytes, 'image/jpeg', nombreArchivo_(t, 'jpg')));
    try { archivo.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (err) {}
    const id = archivo.getId();
    return responder_({ ok: true, archivo: id, firma: firma_('subida:' + id + ':' + t.p + ':' + t.q) });
  }

  // Video, paso 1: abre la subida reanudable en el Drive. Devuelve una "sesión"
  // (vale 6 horas) para mandar los trozos.
  if (b.accion === 'video') {
    const t = leerTicket_(b.ticket);
    if (!t) return responder_({ ok: false, error: 'El permiso para subir venció. Vuelve a intentarlo.' });
    const tamano = Number(b.tamano);
    const tipo = String(b.tipo || '');
    if (!TIPOS_VIDEO[tipo]) return responder_({ ok: false, error: 'Ese formato de video no se puede subir.' });
    if (!(tamano > 0) || tamano > MAX_VIDEO || Math.floor(tamano) !== tamano) {
      return responder_({ ok: false, error: 'El video pesa demasiado.' });
    }
    const c = carpeta_(nombreCarpeta_(t));
    const r = UrlFetchApp.fetch(SUBIR_DRIVE, {
      method: 'post',
      contentType: 'application/json; charset=UTF-8',
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
                 'X-Upload-Content-Type': tipo, 'X-Upload-Content-Length': String(tamano) },
      payload: JSON.stringify({ name: nombreArchivo_(t, TIPOS_VIDEO[tipo]), parents: [c.getId()], mimeType: tipo }),
      muteHttpExceptions: true,
    });
    const destino = cabecera_(r, 'location');
    if (r.getResponseCode() !== 200 || !/^https:\/\/www\.googleapis\.com\//.test(destino)) {
      return responder_({ ok: false, error: 'El Drive no abrió la subida del video. Intenta de nuevo en un rato.' });
    }
    const id = Utilities.getUuid();
    CacheService.getScriptCache().put('v-' + id, JSON.stringify({ u: destino, n: tamano, tipo: tipo, p: t.p, q: t.q }), 21600);
    return responder_({ ok: true, sesion: id, trozo: TROZO });
  }

  // Video, paso 2: un trozo (en base64) desde el byte "desde".
  if (b.accion === 'trozo') {
    const s = sesion_(b.sesion);
    if (!s) return responder_({ ok: false, error: 'La subida del video venció. Súbelo de nuevo.' });
    const desde = Number(b.desde);
    let bytes;
    try { bytes = Utilities.base64Decode(String(b.trozo || '')); }
    catch (err) { return responder_({ ok: false, error: 'Una parte del video llegó mal.' }); }
    const hasta = desde + bytes.length - 1;
    if (!(desde >= 0) || Math.floor(desde) !== desde || !bytes.length || bytes.length > TROZO || hasta >= s.n
        || (hasta < s.n - 1 && bytes.length % (256 * 1024) !== 0)) {
      return responder_({ ok: false, error: 'Una parte del video llegó mal.' });
    }
    const r = UrlFetchApp.fetch(s.u, {
      method: 'put', contentType: s.tipo, payload: bytes,
      headers: { 'Content-Range': 'bytes ' + desde + '-' + hasta + '/' + s.n },
      muteHttpExceptions: true,
    });
    return trasTrozo_(s, r);
  }

  // Video: ¿hasta dónde llegó? (si se cortó la señal a mitad de un trozo).
  if (b.accion === 'estado') {
    const s = sesion_(b.sesion);
    if (!s) return responder_({ ok: false, error: 'La subida del video venció. Súbelo de nuevo.' });
    const r = UrlFetchApp.fetch(s.u, {
      method: 'put', headers: { 'Content-Range': 'bytes */' + s.n }, muteHttpExceptions: true,
    });
    return trasTrozo_(s, r);
  }

  if (b.accion === 'borrar') {
    const id = String(b.archivo || '');
    if (!/^[A-Za-z0-9_-]{10,100}$/.test(id) || !iguales_(firma_('borrar:' + id), String(b.firma || ''))) {
      return responder_({ ok: false, error: 'firma' });
    }
    try { DriveApp.getFileById(id).setTrashed(true); } catch (err) { return responder_({ ok: false, error: 'no-esta' }); }
    return responder_({ ok: true });
  }

  return responder_({ ok: false, error: 'accion' });
}
