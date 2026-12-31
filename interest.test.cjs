const test = require('node:test');
const assert = require('node:assert/strict');
const { prepareInterest, sendInterest } = require('./interest.cjs');

const uid = 'aabbccdd00112233';
const payload = { plotUid: uid, name: 'Mira Test', phone: '+12025550113' };

test('interest uses a stable plot ID and only normalized contact fields', () => {
  assert.deepEqual(prepareInterest(uid, ' Mira Test ', '+1 (202) 555-0113 '), { payload });
  assert.equal(prepareInterest(uid, 'மலர்', '01234 56789').payload.phone, '0123456789');
});

test('invalid details return field errors and no payload', () => {
  for (const name of ['  ', '123', '---']) {
    assert.ok(prepareInterest(uid, name, payload.phone).errors.name);
  }
  for (const phone of ['', '123456', '1234567890123456', '12+345678', 'abcdefg1234567']) {
    const result = prepareInterest(uid, payload.name, phone);
    assert.ok(result.errors.phone);
    assert.equal(result.payload, undefined);
  }
});

test('offline and existing published plans preview without sending personal data', async (t) => {
  const network = t.mock.method(globalThis, 'fetch', () => {
    throw Error('unexpected request');
  });
  for (const live of [
    undefined,
    { version: 2 },
    { interestEnabled: false },
    { interestEnabled: 'true' },
  ]) {
    assert.equal(await sendInterest(payload, live), 'preview');
  }
  assert.equal(network.mock.callCount(), 0);
});

test('only an explicit receipt confirms a request on the current project', async (t) => {
  const live = { interestEnabled: true };
  globalThis.location = { pathname: '/p/example' };
  t.after(() => {
    delete globalThis.location;
  });
  const responses = [
    { ok: false, json: async () => ({ received: true }) },
    { ok: true, json: async () => ({ received: false }) },
    { ok: true, json: async () => ({ received: true }) },
  ];
  const network = t.mock.method(globalThis, 'fetch', async () => responses.shift());
  await assert.rejects(sendInterest(payload, live));
  await assert.rejects(sendInterest(payload, live));
  assert.equal(await sendInterest(payload, live), 'sent');
  assert.equal(network.mock.callCount(), 3);
  for (const call of network.mock.calls) {
    const [url, options] = call.arguments;
    assert.equal(url, '/p/example/interests');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.deepEqual(JSON.parse(options.body), payload);
  }
});
