// hugojara.cl/api/push · manda las notificaciones pendientes al teléfono.
//
// La base la llama sola (migración 0070, con pg_net) cada vez que deja un
// aviso en la cola: un partido nuevo, un aviso del club o un boletín. Esta
// función pide a la base la lista de teléfonos que corresponden, manda cada
// aviso y le cuenta a la base qué suscripciones ya no existen para borrarlas.
//
// Variables en Cloudflare Pages (Settings > Variables and secrets, tipo Secret):
//   PUSH_SECRETO   la misma clave que se guardó en la tabla push_config
//   VAPID_PRIVADA  la llave privada VAPID (la pública va en src/lib/push.js)
// Sin ellas la función responde 503 y no hace nada.
import { enviar } from '../../compartido/webpush.js';
import { VAPID_PUBLICA, SUPABASE_URL, SUPABASE_KEY } from '../../compartido/push-config.js';

const CONTACTO = 'mailto:contacto@hugojara.cl';

async function rpc(nombre, parametros) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${nombre}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(parametros),
  });
  if (!r.ok) throw new Error(`${nombre}: ${r.status}`);
  return r.json();
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.PUSH_SECRETO || !env.VAPID_PRIVADA) return new Response('Falta configurar', { status: 503 });
  if (request.headers.get('x-push-secreto') !== env.PUSH_SECRETO) return new Response('No', { status: 403 });

  // Se responde al tiro y se manda en segundo plano: la base no espera.
  waitUntil(mandarPendientes(env).catch((e) => console.error('push', e.message)));
  return new Response('ok', { status: 202 });
}

async function mandarPendientes(env) {
  const vapid = { publica: VAPID_PUBLICA, privada: env.VAPID_PRIVADA, contacto: CONTACTO };
  const envios = await rpc('push_tomar', { p_secreto: env.PUSH_SECRETO });

  const muertas = [];
  let ok = 0;
  let fallas = 0;
  // De a 20 a la vez: son pocos teléfonos y así no se pasa del límite de Cloudflare.
  for (let i = 0; i < envios.length; i += 20) {
    await Promise.all(envios.slice(i, i + 20).map(async (e) => {
      try {
        const estado = await enviar(e, e.mensaje, vapid);
        if (estado === 404 || estado === 410) muertas.push(e.endpoint);
        else if (estado >= 200 && estado < 300) ok += 1;
        else fallas += 1;
      } catch {
        fallas += 1;
      }
    }));
  }
  if (muertas.length) await rpc('push_limpiar', { p_secreto: env.PUSH_SECRETO, p_endpoints: [...new Set(muertas)] });

  console.log('push', JSON.stringify({ enviados: ok, borrados: muertas.length, fallas }));
}
