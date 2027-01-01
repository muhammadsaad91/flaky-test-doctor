// Runs the real tool on demo tests whose cause is known.
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const spec = 'demo/tests/shop.spec.js';
const source = fs.readFileSync(path.join(root, spec), 'utf8').split('\n');
const lineOf = (title) => source.findIndex((l) => l.includes(`test('${title}'`)) + 1;

function doctor(port, args) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-test-'));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['skills/flaky-test-doctor/scripts/flaky-test-doctor.cjs', ...args, '--out', out, '--', '--config', 'demo/playwright.config.js'], {
      cwd: root, env: { ...process.env, PORT: String(port) },
    });
    let text = '';
    child.stdout.on('data', (d) => (text += d));
    child.stderr.on('data', (d) => (text += d));
    child.on('close', (code) => {
      const file = path.join(out, 'report.json');
      const report = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
      fs.rmSync(out, { recursive: true });
      resolve({ code, text, report });
    });
  });
}

// More than 3 at once overloads a normal laptop and browsers stop opening in time.
describe('known causes', { concurrency: 3 }, () => {
  const cases = [
    ['pays the discounted price', 'slow-response', /api\/discount/],
    ['shows two reviews', 'server-error', /api\/reviews answered 503/],
    ['shows results for the full search', 'race', /search\/keyboard finished before .*search\/key /],
    ['cart starts empty', 'other-tests', /even with one worker/],
    ['stable: product page has a title', 'not-reproduced', /passed every time/],
  ];
  cases.forEach(([title, cause, summary], i) => {
    test(title, async () => {
      const r = await doctor(4300 + i, [`${spec}:${lineOf(title)}`, '--runs', '9', '--suite-runs', '1']);
      assert.equal(r.code, 0, r.text);
      assert.equal(r.report.verdict.cause, cause, r.text);
      assert.match(r.report.verdict.summary, summary);
    });
  });

  test('a line with no test is an error', async () => {
    const r = await doctor(4310, [`${spec}:2`, '--runs', '2']);
    assert.equal(r.code, 2, r.text);
    assert.match(r.text, /no test ran/);
  });
});
