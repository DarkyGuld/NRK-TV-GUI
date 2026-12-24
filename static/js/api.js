/* ==========================================================================
   NRK Nedlaster – API-klient
   Tynne wrappere rundt fetch med enhetlig feilhåndtering for /api/*.
   ========================================================================== */

import { isPlainObject } from './util.js';

export async function api(path, options = {}) {
  const { method = 'GET', body, signal } = options;
  const init = { method, signal, headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    if (error && error.name === 'AbortError') throw error;
    const wrapped = new Error('Får ikke kontakt med tjenesten. Sjekk at serveren kjører.');
    wrapped.isNetwork = true;
    throw wrapped;
  }

  let text = '';
  try {
    text = await response.text();
  } catch {
    text = '';
  }

  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    let message = isPlainObject(data) && typeof data.error === 'string' ? data.error.trim() : '';
    if (!message) message = response.status === 404 ? 'Fant ikke innholdet.' : `Noe gikk galt (HTTP ${response.status}).`;
    const failure = new Error(message);
    failure.status = response.status;
    throw failure;
  }

  if (!isPlainObject(data)) {
    throw new Error('Tjenesten svarte med noe uventet.');
  }
  return data;
}
