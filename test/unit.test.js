const test = require('node:test');
const assert = require('node:assert/strict');
const { endpointOf, serverTime } = require('../skills/flaky-test-doctor/scripts/trace.cjs');
const { compare, diagnose, neverStarted } = require('../skills/flaky-test-doctor/scripts/diagnose.cjs');

const req = (endpoint, ms, { status = 200, start = 0 } = {}) => ({ endpoint, status, ms, start, end: ms === null ? Infinity : start + ms });
const attempt = (passed, requests = [], pageErrors = []) => ({ passed, requests, pageErrors, fixedWaits: [] });
const times = (n, make) => Array.from({ length: n }, (_, i) => make(i));
const causes = (attempts) => compare(attempts).map((f) => f.cause);

test('endpoints ignore ids, query strings and static files', () => {
  assert.equal(endpointOf('GET', 'https://a.test/orders/12?x=1'), 'GET a.test/orders/:id');
  assert.equal(endpointOf('GET', 'https://a.test/u/3f2b8c1e-1111-4222-8333-944445555666'), 'GET a.test/u/:id');
  assert.equal(endpointOf('GET', 'https://a.test/app.js'), null);
  assert.equal(endpointOf('GET', 'data:text/plain,hi'), null);
});

test('a slow download on a busy machine is not a slow server', () => {
  assert.equal(serverTime({ time: 503, timings: { wait: 12, receive: 444 } }), 12);
  assert.equal(serverTime({ time: 503 }), 503);
});

test('slow response', () => {
  assert.deepEqual(causes([...times(5, () => attempt(true, [req('A', 100)])), ...times(3, () => attempt(false, [req('A', 1500)]))]), ['slow-response']);
});

test('a request with no answer counts as slow', () => {
  const [f] = compare([...times(5, () => attempt(true, [req('A', 100)])), ...times(3, () => attempt(false, [req('A', null, { status: null })]))]);
  assert.equal(f.cause, 'slow-response');
  assert.match(f.evidence, /no answer/);
});

test('small or overlapping time differences are ignored', () => {
  assert.deepEqual(causes([...times(5, () => attempt(true, [req('A', 20)])), ...times(3, () => attempt(false, [req('A', 60)]))]), []);
  assert.deepEqual(causes([...times(6, (i) => attempt(true, [req('A', i % 2 ? 100 : 900)])), ...times(3, () => attempt(false, [req('A', 900)]))]), []);
});

test('an error that is also there in passes is not the cause', () => {
  const r = [req('A', 50, { status: 404 })];
  assert.deepEqual(causes([...times(5, () => attempt(true, r)), ...times(3, () => attempt(false, r))]), []);
});

test('race needs overlapping calls in the opposite order', () => {
  const pass = () => attempt(true, [req('A', 50), req('B', 90)]);
  const fail = () => attempt(false, [req('A', 120), req('B', 90)]);
  assert.deepEqual(causes([...times(5, pass), ...times(3, fail)]), ['race']);
  const later = (passed) => attempt(passed, [req('A', 50), req('B', 90, { start: 200 })]);
  assert.deepEqual(causes([...times(5, () => later(true)), ...times(3, () => later(false))]), []);
});

test('verdicts that come from where the test was run', () => {
  const p = attempt(true);
  const f = attempt(false);
  const cause = (o) => diagnose(o).cause;
  assert.equal(cause({ alone: [p, f, p] }), 'unknown');
  assert.equal(cause({ alone: [p, p], suite: [f], serial: [f] }), 'other-tests');
  assert.equal(cause({ alone: [p, p], suite: [f, p], serial: [p] }), 'parallel');
  assert.equal(cause({ alone: [f, f], suite: [p] }), 'needs-other-test');
  assert.equal(cause({ alone: [f, f], suite: [f] }), 'always-fails');
  assert.equal(cause({ alone: [p, p], suite: [p] }), 'not-reproduced');
});

test('a browser that did not open in time is not a test failure', () => {
  assert.equal(neverStarted('Test timeout of 10000ms exceeded while setting up "page".'), true);
  assert.equal(neverStarted('Test timeout of 10000ms exceeded while setting up "loggedInUser".'), false);
  assert.equal(neverStarted('Test timeout of 10000ms exceeded.'), false);
});
