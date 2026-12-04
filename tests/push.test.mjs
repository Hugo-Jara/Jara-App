// Cifrado y firma de las notificaciones (compartido/webpush.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { cifrar, firmaVapid, aB64, deB64 } from '../compartido/webpush.js';

test('cifra igual que el ejemplo oficial del RFC 8291', async () => {
  const r = await cifrar('When I grow up, I want to be a watermelon',
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg',
    { efimera: { publica: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
                 privada: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' },
      sal: deB64('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.equal(aB64(r), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('la firma VAPID es válida y apunta al servicio de push', async () => {
  // Llaves inventadas solo para la prueba.
  const par = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const jwk = await crypto.subtle.exportKey('jwk', par.privateKey);
  const publica = aB64(new Uint8Array(await crypto.subtle.exportKey('raw', par.publicKey)));
  const h = await firmaVapid('https://web.push.apple.com/abc', { publica, privada: jwk.d, contacto: 'mailto:prueba@ejemplo.cl' });
  const [, t, k] = h.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, publica);
  const [a, b, s] = t.split('.');
  assert.equal(JSON.parse(new TextDecoder().decode(deB64(b))).aud, 'https://web.push.apple.com');
  const llave = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, format: 'jwk' });
  assert.ok(verify('sha256', Buffer.from(`${a}.${b}`), { key: llave, dsaEncoding: 'ieee-p1363' }, Buffer.from(deB64(s))));
});
