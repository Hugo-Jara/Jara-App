// Notificaciones al teléfono (Web Push) sin librerías: solo WebCrypto, que
// existe igual en Cloudflare y en Node. Lo usa functions/api/push.js.
//
// - Firma VAPID (RFC 8292): el servicio de push de Google, Apple o Mozilla
//   sabe que el aviso viene de hugojara.cl.
// - Cifrado aes128gcm (RFC 8291): solo el teléfono puede leer el mensaje.
// Las pruebas (tests/push.test.mjs) revisan el ejemplo oficial del RFC 8291.

const te = new TextEncoder();

export const aB64 = (bytes) => {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const deB64 = (texto) => {
  const s = atob(texto.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((texto.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

const juntar = (...partes) => {
  const total = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of partes) { total.set(p, i); i += p.length; }
  return total;
};

async function hmac(llave, datos) {
  const k = await crypto.subtle.importKey('raw', llave, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, datos));
}

// Llave privada P-256 a partir de la pública (65 bytes) y la privada (32 bytes).
function jwkPrivada(publica, privada) {
  return {
    kty: 'EC', crv: 'P-256', ext: true,
    x: aB64(publica.slice(1, 33)), y: aB64(publica.slice(33, 65)), d: aB64(privada),
  };
}

// Cifra el mensaje para un teléfono. `efimera` y `sal` solo se pasan en las
// pruebas; en uso real se crean nuevas para cada envío.
export async function cifrar(texto, p256dh, auth, { efimera, sal } = {}) {
  const uaPublica = deB64(p256dh);
  const secretoAuth = deB64(auth);
  sal = sal || crypto.getRandomValues(new Uint8Array(16));

  let par;
  if (efimera) {
    const pub = deB64(efimera.publica);
    par = {
      privateKey: await crypto.subtle.importKey('jwk', jwkPrivada(pub, deB64(efimera.privada)),
        { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']),
      publica: pub,
    };
  } else {
    const p = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    par = { privateKey: p.privateKey, publica: new Uint8Array(await crypto.subtle.exportKey('raw', p.publicKey)) };
  }

  const llaveUa = await crypto.subtle.importKey('raw', uaPublica, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const compartido = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: llaveUa }, par.privateKey, 256));

  const prkClave = await hmac(secretoAuth, compartido);
  const info = juntar(te.encode('WebPush: info\0'), uaPublica, par.publica, new Uint8Array([1]));
  const ikm = await hmac(prkClave, info);
  const prk = await hmac(sal, ikm);
  const cek = (await hmac(prk, juntar(te.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, juntar(te.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);

  const llaveAes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const claro = juntar(te.encode(texto), new Uint8Array([2]));
  const cifrado = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, llaveAes, claro));

  const rs = new Uint8Array([0, 0, 0x10, 0]); // registros de 4096 bytes
  return juntar(sal, rs, new Uint8Array([par.publica.length]), par.publica, cifrado);
}

// Encabezado Authorization con la firma VAPID para el servicio de push.
export async function firmaVapid(endpoint, vapid, ahora = Date.now()) {
  const publica = deB64(vapid.publica);
  const llave = await crypto.subtle.importKey('jwk', jwkPrivada(publica, deB64(vapid.privada)),
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const cabecera = aB64(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const datos = aB64(te.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(ahora / 1000) + 12 * 60 * 60,
    sub: vapid.contacto,
  })));
  const firma = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, llave, te.encode(`${cabecera}.${datos}`));
  return `vapid t=${cabecera}.${datos}.${aB64(firma)}, k=${vapid.publica}`;
}

// Manda un aviso a un teléfono. Devuelve el código HTTP del servicio de push:
// 201 = entregado; 404 o 410 = esa suscripción ya no existe (se borra).
export async function enviar(sub, mensaje, vapid) {
  const cuerpo = await cifrar(JSON.stringify(mensaje), sub.p256dh, sub.auth);
  const r = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await firmaVapid(sub.endpoint, vapid),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(24 * 60 * 60),
      Urgency: 'high',
    },
    body: cuerpo,
  });
  return r.status;
}
