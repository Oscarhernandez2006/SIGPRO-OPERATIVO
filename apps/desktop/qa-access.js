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

module.exports = { QA_HEALTH_URL, basicAuthorization, isQaEndpoint };
