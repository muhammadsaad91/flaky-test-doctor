// Compares passing attempts with failing ones. An attempt is:
// { passed, requests: [{ endpoint, status, ms, start, end }], pageErrors: [], fixedWaits: [] }

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const share = (xs, fn) => (xs.length ? xs.filter(fn).length / xs.length : 0);
const ms = (x) => (x === Infinity ? 'no answer' : x >= 1000 ? `${(x / 1000).toFixed(1)} s` : `${Math.round(x)} ms`);

// Chance that a random failing value is larger than a random passing one.
function separation(pass, fail) {
  let wins = 0;
  for (const f of fail) for (const p of pass) wins += f > p ? 1 : f === p ? 0.5 : 0;
  return wins / (pass.length * fail.length);
}

function compare(attempts) {
  const pass = attempts.filter((a) => a.passed);
  const fail = attempts.filter((a) => !a.passed);
  if (!pass.length || !fail.length) return [];
  const findings = [];
  const endpoints = [...new Set(attempts.flatMap((a) => a.requests.map((r) => r.endpoint)))];
  const calls = (a, endpoint) => a.requests.filter((r) => r.endpoint === endpoint);

  for (const endpoint of endpoints) {
    const bad = (a) => calls(a, endpoint).some((r) => r.status >= 400);
    const badFail = share(fail, bad);
    const badPass = share(pass, bad);
    if (badFail - badPass >= 0.5) {
      const codes = [...new Set(fail.flatMap((a) => calls(a, endpoint)).filter((r) => r.status >= 400).map((r) => r.status))];
      findings.push({
        cause: 'server-error',
        score: 3 + badFail - badPass,
        summary: `${endpoint} answered ${codes.join('/')} when the test failed`,
        evidence: `error in ${fail.filter(bad).length} of ${fail.length} failures and ${pass.filter(bad).length} of ${pass.length} passes`,
      });
      continue;
    }

    // Slowest call per attempt. An unanswered call counts as slower than any other.
    const slowest = (group) =>
      group.filter((a) => calls(a, endpoint).length).map((a) => Math.max(...calls(a, endpoint).map((r) => r.ms ?? Infinity)));
    const p = slowest(pass);
    const f = slowest(fail);
    if (!p.length || f.length < fail.length / 2) continue;
    const mp = median(p);
    const mf = median(f);
    const sep = separation(p, f);
    if (sep >= 0.9 && mf >= mp * 1.5 && mf - mp >= 100) {
      findings.push({
        cause: 'slow-response',
        score: 2 + sep,
        summary: `${endpoint} was slower when the test failed`,
        evidence: `median ${ms(mp)} in passes, ${ms(mf)} in failures`,
      });
    }
  }

  // Two calls that were in flight together and finished in the opposite order.
  const once = (a, endpoint) => (calls(a, endpoint).length === 1 ? calls(a, endpoint)[0] : null);
  for (let i = 0; i < endpoints.length; i++) {
    for (let j = i + 1; j < endpoints.length; j++) {
      const order = (a) => {
        const x = once(a, endpoints[i]);
        const y = once(a, endpoints[j]);
        if (!x || !y || x.start >= y.end || y.start >= x.end || x.end === y.end) return null;
        return x.end < y.end ? 1 : -1;
      };
      const po = pass.map(order);
      const fo = fail.map(order);
      if ([...po, ...fo].filter((o) => o === null).length > attempts.length * 0.1) continue;
      const diff = share(fo, (o) => o === 1) - share(po, (o) => o === 1);
      if (Math.abs(diff) < 0.8) continue;
      const [first, second] = diff > 0 ? [endpoints[i], endpoints[j]] : [endpoints[j], endpoints[i]];
      const sign = diff > 0 ? 1 : -1;
      findings.push({
        cause: 'race',
        score: 3 + Math.abs(diff),
        summary: `${first} finished before ${second} when the test failed`,
        evidence: `that order in ${fo.filter((o) => o === sign).length} of ${fail.length} failures and ${po.filter((o) => o === sign).length} of ${pass.length} passes`,
      });
    }
  }

  for (const message of new Set(fail.flatMap((a) => a.pageErrors))) {
    const has = (a) => a.pageErrors.includes(message);
    const diff = share(fail, has) - share(pass, has);
    if (diff < 0.5) continue;
    findings.push({
      cause: 'page-error',
      score: 1 + diff,
      summary: `the page threw "${message}" when the test failed`,
      evidence: `in ${fail.filter(has).length} of ${fail.length} failures and ${pass.filter(has).length} of ${pass.length} passes`,
    });
  }

  return findings.sort((a, b) => b.score - a.score);
}

const ADVICE = {
  'slow-response': 'Wait for the result on the page, not for a fixed time. Then ask whether a real user could act before this answer arrives. If yes, it is an app bug and a longer wait would hide it.',
  'server-error': 'This is not a test problem. Report the failing endpoint. Retrying the test would hide it.',
  race: 'Ask whether the app should ignore the older answer. If a user can see the wrong result too, it is an app bug.',
  'page-error': 'Read the page error first. It may be the cause or only a side effect.',
  'other-tests': 'Another test changes something this one relies on. Give this test its own data, or reset the data before it runs.',
  parallel: 'Tests running at the same time share something: an account, a record, a port. Give each worker its own.',
  'needs-other-test': 'This test relies on something an earlier test sets up. Move that setup into this test.',
  'always-fails': 'This is not flaky, it is broken. Debug it as a normal failure.',
  'not-reproduced': 'Try more runs with --runs, or run it where it usually fails (often CI).',
  unknown: 'Nothing on the network or in page errors explains it. Look at dates, random data and animations, and compare the two saved traces.',
};

// alone: attempts run by themselves. suite / serial: the same test inside the whole
// suite, with normal workers and with one worker. Both are optional.
function diagnose({ alone, suite = [], serial = [] }) {
  const failed = (xs) => xs.filter((a) => !a.passed).length;
  const passed = (xs) => xs.length - failed(xs);
  const result = (cause, summary, findings = []) => ({ cause, summary, advice: ADVICE[cause], findings });

  if (failed(alone) && passed(alone)) {
    const findings = compare(alone);
    if (!findings.length) return result('unknown', 'It fails on its own, but passes and failures look the same from outside.');
    return result(findings[0].cause, findings[0].summary, findings);
  }
  if (failed(alone)) {
    if (passed(suite)) return result('needs-other-test', `It failed ${failed(alone)} of ${alone.length} times alone but passed inside the suite.`);
    return result('always-fails', `It failed every time (${alone.length} of ${alone.length}).`);
  }
  if (failed(serial)) {
    return result('other-tests', `It passed ${alone.length} of ${alone.length} times alone but failed after other tests ran, even with one worker.`);
  }
  if (failed(suite)) {
    return result('parallel', `It passed alone and in a one-worker suite, but failed ${failed(suite)} of ${suite.length} times with parallel workers.`, compare([...alone, ...suite]));
  }
  return result('not-reproduced', `It passed every time (${alone.length} alone, ${suite.length} in the suite).`);
}

// The machine was too busy to open a browser page, so the test itself never began.
const neverStarted = (error) => /while setting up "(page|context|browser)"/.test(error || '');

module.exports = { compare, diagnose, neverStarted };
