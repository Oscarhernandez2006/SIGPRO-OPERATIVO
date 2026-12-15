const test = require('node:test');
const assert = require('node:assert/strict');
const { applyQaAuthorization, basicAuthorization, isQaEndpoint } = require('./qa-access');

test('solo envía la clave a la API y al WebSocket QA mediante TLS', () => {
  assert.equal(isQaEndpoint('https://sigproqa.grupo-santacruz.com/operativo/api/auth/login'), true);
  assert.equal(isQaEndpoint('wss://sigproqa.grupo-santacruz.com/operativo/socket.io/?EIO=4'), true);
  for (const url of [
    'http://sigproqa.grupo-santacruz.com/operativo/api/health',
    'https://sigproqa.grupo-santacruz.com.evil.example/operativo/api/health',
    'https://sigproqa.grupo-santacruz.com:444/operativo/api/health',
    'https://sigproqa.grupo-santacruz.com/api/auth/login',
    'https://sigproqa.grupo-santacruz.com/operativo/api-otro',
    'invalid',
  ]) {
    assert.equal(isQaEndpoint(url), false, url);
  }
  assert.equal(basicAuthorization('clave'), 'Basic cWE6Y2xhdmU=');
});

test('agrega la clave al destino QA sin filtrarla a redirecciones ni preflight', () => {
  const authorization = basicAuthorization('clave');
  const url = 'https://sigproqa.grupo-santacruz.com/operativo/api/auth/me';
  const headers = applyQaAuthorization({
    url, method: 'GET', requestHeaders: { authorization: 'Bearer anterior', 'X-Sigpro-Authorization': 'Bearer jwt' },
  }, authorization);
  assert.deepEqual(headers, { Authorization: authorization, 'X-Sigpro-Authorization': 'Bearer jwt' });
  assert.deepEqual(applyQaAuthorization({
    url, method: 'OPTIONS', requestHeaders: { Authorization: authorization },
  }, authorization), {});
  assert.deepEqual(applyQaAuthorization({
    url: 'https://otro.example/', method: 'GET', requestHeaders: { authorization },
  }, authorization), {});
});
