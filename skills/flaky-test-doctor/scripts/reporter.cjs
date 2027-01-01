// Playwright reporter: writes one JSON line per test attempt.
const fs = require('node:fs');

const flatten = (steps) => steps.flatMap((s) => [s, ...flatten(s.steps)]);
const plain = (text) => (text || '').replace(/\u001b\[[0-9;]*m/g, '');

module.exports = class {
  constructor() {
    this.file = process.env.FLAKY_DOCTOR_OUT;
    fs.writeFileSync(this.file, '');
  }
  write(record) {
    fs.appendFileSync(this.file, JSON.stringify(record) + '\n');
  }
  onError(error) {
    this.write({ kind: 'error', message: plain(error.message) });
  }
  onTestEnd(test, result) {
    const steps = flatten(result.steps);
    const failed = steps.filter((s) => s.error && s.location).pop();
    this.write({
      kind: 'attempt',
      file: test.location.file,
      line: test.location.line,
      title: test.title,
      project: test.parent.project()?.name || '',
      expectsPass: test.expectedStatus === 'passed',
      status: result.status,
      error: plain(result.error?.message).split('\n').filter((l) => l.trim()).slice(0, 5).join('\n'),
      failedLine: failed ? failed.location.line : null,
      fixedWaits: steps
        .filter((s) => s.category === 'pw:api' && /wait for timeout|waitForTimeout/i.test(s.title))
        .map((s) => ({ line: s.location?.line ?? null, ms: Math.round(s.duration) })),
      trace: result.attachments.find((a) => a.name === 'trace')?.path || null,
    });
  }
};
