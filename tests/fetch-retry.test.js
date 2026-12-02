const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('../scripts/collect.js');

// Stub the global fetch with a scripted sequence of responses/errors.
// Each entry is either {status, body} or an Error to throw.
function stubFetch(sequence) {
  const calls = [];
  const original = global.fetch;
  global.fetch = async (url) => {
    calls.push(url);
    const next = sequence[calls.length - 1];
    if (next instanceof Error) throw next;
    return {
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      statusText: next.status === 503 ? 'Service Unavailable' : next.status === 403 ? 'Forbidden' : 'OK',
      text: async () => next.body || '',
    };
  };
  return { calls, restore: () => { global.fetch = original; } };
}

const OPTS = { retryDelayMs: 0 };

test('fetchText returns body on first 200 without retrying', async () => {
  const s = stubFetch([{ status: 200, body: 'hello' }]);
  try {
    assert.equal(await c.fetchText('https://example.com/a', OPTS), 'hello');
    assert.equal(s.calls.length, 1);
  } finally { s.restore(); }
});

test('fetchText recovers when a transient 503 is followed by 200', async () => {
  const s = stubFetch([{ status: 503 }, { status: 200, body: 'recovered' }]);
  try {
    assert.equal(await c.fetchText('https://example.com/b', OPTS), 'recovered');
    assert.equal(s.calls.length, 2);
  } finally { s.restore(); }
});

test('fetchText recovers when a network error is followed by 200', async () => {
  const s = stubFetch([new TypeError('fetch failed'), { status: 200, body: 'ok' }]);
  try {
    assert.equal(await c.fetchText('https://example.com/c', OPTS), 'ok');
    assert.equal(s.calls.length, 2);
  } finally { s.restore(); }
});

test('fetchText does not retry 403 (blocked sources stay blocked, no extra load)', async () => {
  const s = stubFetch([{ status: 403 }, { status: 200, body: 'must not be fetched' }]);
  try {
    await assert.rejects(() => c.fetchText('https://example.com/d', OPTS), /403 Forbidden/);
    assert.equal(s.calls.length, 1);
  } finally { s.restore(); }
});

test('fetchText gives up after one retry on persistent 503', async () => {
  const s = stubFetch([{ status: 503 }, { status: 503 }, { status: 200, body: 'too late' }]);
  try {
    await assert.rejects(() => c.fetchText('https://example.com/e', OPTS), /503 Service Unavailable/);
    assert.equal(s.calls.length, 2);
  } finally { s.restore(); }
});
