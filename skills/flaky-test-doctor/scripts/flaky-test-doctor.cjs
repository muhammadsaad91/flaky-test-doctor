#!/usr/bin/env node
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { readTrace } = require('./trace.cjs');
const { diagnose, neverStarted } = require('./diagnose.cjs');

const HELP = `Usage: flaky-test-doctor <file:line> [options] [-- playwright args]

  <file:line>        the test to examine, e.g. tests/cart.spec.js:12
  --runs <n>         how many times to run it alone (default 20)
  --suite-runs <n>   if it never changes result alone, how many times to run
                     the whole suite (default 3, 0 to skip)
  --out <folder>     where to save the report and traces (default flaky-report)
  --help

Exit code: 0 finished with a report, 2 could not run.
Use a test environment: every run repeats whatever your tests create or delete.`;

class Stop extends Error {}

function main() {
  const argv = process.argv.slice(2);
  const split = argv.indexOf('--');
  const extra = split === -1 ? [] : argv.slice(split + 1);
  let parsed;
  try {
    parsed = parseArgs({
      args: split === -1 ? argv : argv.slice(0, split),
      allowPositionals: true,
      options: {
        runs: { type: 'string', default: '20' },
        'suite-runs': { type: 'string', default: '3' },
        out: { type: 'string', default: 'flaky-report' },
        help: { type: 'boolean' },
      },
    });
  } catch (e) {
    throw new Stop(e.message);
  }
  const { values, positionals } = parsed;
  if (values.help) return console.log(HELP);

  const target = /^(.+):(\d+)$/.exec(positionals[0] || '');
  if (!target || positionals.length > 1) throw new Stop(`give one test as file:line.\n\n${HELP}`);
  const runs = Number(values.runs);
  const suiteRuns = Number(values['suite-runs']);
  if (!Number.isInteger(runs) || runs < 2) throw new Stop('--runs must be 2 or more.');
  if (!Number.isInteger(suiteRuns) || suiteRuns < 0) throw new Stop('--suite-runs must be 0 or more.');
  const file = path.resolve(target[1]);
  const line = Number(target[2]);
  if (!fs.existsSync(file)) throw new Stop(`file not found: ${target[1]}`);

  let cli;
  try {
    cli = require.resolve('@playwright/test/cli', { paths: [process.cwd()] });
  } catch {
    throw new Stop('@playwright/test is not installed in this folder.');
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flaky-doctor-'));
  let batch = 0;
  let notStarted = 0;

  // Runs Playwright and returns only the attempts of the test we care about.
  const run = (args) => {
    const out = path.join(tmp, `${++batch}.jsonl`);
    const child = spawnSync(
      process.execPath,
      [cli, 'test', ...extra, ...args, '--retries=0', '--max-failures=0', '--trace=on',
        `--output=${path.join(tmp, `results-${batch}`)}`, `--reporter=${path.join(__dirname, 'reporter.cjs')}`],
      { env: { ...process.env, FLAKY_DOCTOR_OUT: out }, encoding: 'utf8', maxBuffer: 1 << 28 },
    );
    if (!fs.existsSync(out)) throw new Stop(`Playwright did not start.\n${child.stderr || child.stdout}`);
    const records = fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const attempts = records.filter((r) => r.kind === 'attempt' && path.resolve(r.file) === file && r.line === line && r.status !== 'skipped');
    if (!attempts.length) {
      const errors = records.filter((r) => r.kind === 'error').map((r) => r.message).join('\n');
      throw new Stop(`no test ran at ${target[1]}:${line}. Use the line where test(...) starts.\n${errors}`);
    }
    const projects = [...new Set(attempts.map((a) => a.project))];
    if (projects.length > 1) throw new Stop(`this test runs in ${projects.length} projects (${projects.join(', ')}). Pick one: -- --project=${projects[0]}`);
    if (!attempts[0].expectsPass) throw new Stop('this test is marked test.fail(), so its result cannot be compared.');
    const noBrowser = attempts.find((a) => /browserType\.launch|Executable doesn't exist/.test(a.error));
    if (noBrowser) throw new Stop(`the browser did not start, so this says nothing about the test.\n${noBrowser.error}\nTry: npx playwright install`);
    const started = attempts.filter((a) => !neverStarted(a.error));
    notStarted += attempts.length - started.length;
    if (!started.length) throw new Stop('the browser was too slow to open in every run. Close other programs, or raise the test timeout: -- --timeout=60000');
    return started.map((a) => ({ ...a, passed: a.status === 'passed', ...(a.trace ? readTrace(a.trace) : { requests: [], pageErrors: [] }) }));
  };

  try {
    console.log(`Running the test alone ${runs} times...`);
    // Playwright treats the file argument as a regular expression.
    const filter = `${path.basename(file).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:${line}`;
    const alone = run([filter, `--repeat-each=${runs}`, '--workers=1']);
    const mixed = alone.some((a) => a.passed) && alone.some((a) => !a.passed);

    const suite = [];
    const serial = [];
    if (!mixed) {
      for (let i = 1; i <= suiteRuns; i++) {
        console.log(`Same result every time. Running the whole suite (${i} of ${suiteRuns})...`);
        suite.push(...run([]));
      }
      if (alone[0].passed && suite.some((a) => !a.passed)) {
        console.log('It failed in the suite. Running the suite with one worker...');
        serial.push(...run(['--workers=1']));
      }
    }

    const all = [...alone, ...suite, ...serial];
    const verdict = diagnose({ alone, suite, serial });
    const text = render({ target: `${target[1]}:${line}`, all, alone, suite, serial, verdict, notStarted });
    console.log(`\n${text}`);

    fs.mkdirSync(values.out, { recursive: true });
    for (const [name, attempt] of [['pass', all.find((a) => a.passed)], ['fail', all.find((a) => !a.passed)]]) {
      const dest = path.join(values.out, `${name}.zip`);
      fs.rmSync(dest, { force: true });
      if (!attempt?.trace) continue;
      fs.copyFileSync(attempt.trace, dest);
      console.log(`npx playwright show-trace ${dest}`);
    }
    fs.writeFileSync(path.join(values.out, 'report.txt'), text + '\n');
    fs.writeFileSync(path.join(values.out, 'report.json'), JSON.stringify({ test: `${target[1]}:${line}`, verdict, attempts: all.map(({ trace, ...a }) => a) }, null, 2));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
}

function render({ target, all, alone, suite, serial, verdict, notStarted }) {
  const fails = all.filter((a) => !a.passed);
  const passes = all.length - fails.length;
  const count = (xs) => `${xs.filter((a) => !a.passed).length} failed of ${xs.length}`;
  const out = [`"${all[0].title}"  ${target}`, `Alone: ${count(alone)}`];
  if (suite.length) out.push(`In the suite: ${count(suite)}`);
  if (serial.length) out.push(`In the suite, one worker: ${count(serial)}`);
  if (notStarted) out.push(`Not counted: ${notStarted} run(s) where the browser was too slow to open. This machine, or your CI, may be overloaded.`);
  out.push('', `LIKELY CAUSE: ${verdict.cause}`, `  ${verdict.summary}`);
  if (verdict.findings.length) out.push(`  ${verdict.findings[0].evidence}`);

  const waits = [...new Map(all.flatMap((a) => a.fixedWaits).map((w) => [w.line, w])).values()];
  for (const w of waits) out.push(`  The test has a fixed wait of about ${w.ms} ms${w.line ? ` on line ${w.line}` : ''}.`);
  if (verdict.findings.length > 1) {
    out.push('', 'Also different:');
    for (const f of verdict.findings.slice(1, 5)) out.push(`  ${f.summary} (${f.evidence})`);
  }
  out.push('', `NEXT: ${verdict.advice}`);

  const errors = new Map();
  for (const f of fails) {
    const key = `line ${f.failedLine ?? '?'}: ${f.error.split('\n').filter((l, i) => i === 0 || /^(Expected|Received)/.test(l)).join(' | ')}`;
    errors.set(key, (errors.get(key) || 0) + 1);
  }
  if (errors.size) out.push('', 'Failures seen:', ...[...errors].map(([k, n]) => `  ${n}x ${k}`));
  if (fails.length && passes && Math.min(fails.length, passes) < 3) {
    out.push('', `Weak evidence: only ${fails.length} failure(s) and ${passes} pass(es) to compare. Use more --runs.`);
  }
  return out.join('\n');
}

try {
  main();
} catch (e) {
  if (!(e instanceof Stop)) throw e;
  console.error(`flaky-test-doctor: ${e.message}`);
  process.exitCode = 2;
}
