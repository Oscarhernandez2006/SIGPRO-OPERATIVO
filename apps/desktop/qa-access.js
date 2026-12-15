const QA_ORIGIN = 'https://sigproqa.grupo-santacruz.com';
const QA_HEALTH_URL = `${QA_ORIGIN}/operativo/api/health`;

function isQaEndpoint(value) {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'https:' || url.protocol === 'wss:') &&
      url.hostname === 'sigproqa.grupo-santacruz.com' &&
      !url.port &&
      (url.pathname.startsWith('/operativo/api/') ||
        url.pathname.startsWith('/operativo/socket.io/'))
    );
  } catch {
    return false;
  }
}

function basicAuthorization(password) {
  return `Basic ${Buffer.from(`qa:${password}`, 'utf8').toString('base64')}`;
}

function applyQaAuthorization(details, authorization) {
  const headers = { ...details.requestHeaders };
  if (!authorization) return headers;
  const target = isQaEndpoint(details.url) && details.method !== 'OPTIONS';
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === 'authorization' && (target || headers[key] === authorization)) {
      delete headers[key];
    }
  }
  if (target) headers.Authorization = authorization;
  return headers;
}

module.exports = { QA_HEALTH_URL, applyQaAuthorization, basicAuthorization, isQaEndpoint };
