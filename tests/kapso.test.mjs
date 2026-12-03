import { createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { enviarTexto, firmaValida, mensajesEntrantes } from '../lib/whatsapp.js';

beforeEach(() => {
  Object.assign(process.env, {
    WHATSAPP_PROVIDER: 'kapso',
    KAPSO_WEBHOOK_SECRET: 'secreto-ficticio',
    KAPSO_PHONE_NUMBER_ID: '123',
    KAPSO_API_KEY: 'llave-ficticia',
    KAPSO_TELEFONOS_PRUEBA: '+59170000001',
    KAPSO_ACTIVACION_PUBLICA: 'false',
  });
});

test('reconoce únicamente la firma de Kapso para el cuerpo original', () => {
  const raw = Buffer.from('{"texto":"Ñandutí"}');
  const signature = createHmac('sha256', 'secreto-ficticio').update(raw).digest('hex');
  const headers = new Headers({ 'x-webhook-signature': signature });
  assert.equal(firmaValida(raw, headers), true);
  assert.equal(firmaValida(Buffer.from('{}'), headers), false);
  assert.equal(firmaValida(raw, new Headers()), false);
  delete process.env.KAPSO_WEBHOOK_SECRET;
  assert.equal(firmaValida(raw, headers), false);
});

test('solo acepta mensajes entrantes de Manechi y de teléfonos del piloto', () => {
  const valido = { id: 'wamid.prueba', from: '59170000001', type: 'text', text: { body: 'Menú' } };
  const value = {
    metadata: { phone_number_id: '123' },
    contacts: [{ wa_id: valido.from, profile: { name: 'Cliente de prueba' } }],
    messages: [
      valido,
      { ...valido, from: '59170000002' },
      { ...valido, kapso: { direction: 'outbound' } },
      { ...valido, from: undefined },
    ],
  };
  const body = { entry: [{ changes: [
    { field: 'messages', value },
    { field: 'smb_message_echoes', value },
    { field: 'messages', value: { ...value, metadata: { phone_number_id: '456' } } },
  ] }] };
  assert.deepEqual(mensajesEntrantes(body), [{ mensaje: valido, nombre: 'Cliente de prueba' }]);
  delete process.env.KAPSO_TELEFONOS_PRUEBA;
  assert.deepEqual(mensajesEntrantes(body), []);
});

test('envía por Kapso desde el número configurado solo al contacto de prueba', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
  assert.equal(await enviarTexto('59170000002', 'Hola'), false);
  assert.equal(await enviarTexto('59170000001', 'Hola'), true);
  assert.equal(fetch.mock.callCount(), 1);
  const [url, req] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'https://api.kapso.ai/meta/whatsapp/v23.0/123/messages');
  assert.equal(req.headers['X-API-Key'], 'llave-ficticia');
  assert.equal(JSON.parse(req.body).text.body, 'Hola');
});

test('el modo directo de Meta conserva su firma y transporte', async t => {
  Object.assign(process.env, {
    WHATSAPP_PROVIDER: 'meta',
    WHATSAPP_APP_SECRET: 'secreto-meta-ficticio',
    WHATSAPP_TOKEN: 'token-ficticio',
    WHATSAPP_PHONE_NUMBER_ID: '456',
  });
  const raw = Buffer.from('{}');
  const digest = createHmac('sha256', 'secreto-meta-ficticio').update(raw).digest('hex');
  assert.equal(firmaValida(raw, new Headers({ 'x-hub-signature-256': 'sha256=' + digest })), true);
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
  assert.equal(await enviarTexto('59170000002', 'Hola'), true);
  const [url, req] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'https://graph.facebook.com/v21.0/456/messages');
  assert.equal(req.headers.Authorization, 'Bearer token-ficticio');
});
