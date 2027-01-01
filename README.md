# flaky-test-doctor

Your Playwright test fails, you re-run it, it passes. This tool runs the test many times, compares the passes with the failures, and tells you what was different.

```
"pays the discounted price"  demo/tests/shop.spec.js:10
Alone: 4 failed of 12

LIKELY CAUSE: slow-response
  GET 127.0.0.1:4174/api/discount was slower when the test failed
  median 122 ms in passes, 1.6 s in failures
  The test has a fixed wait of about 590 ms on line 12.

NEXT: Wait for the result on the page, not for a fixed time. Then ask whether a
real user could act before this answer arrives. If yes, it is an app bug and a
longer wait would hide it.
```

You do not change your tests. It reads the traces Playwright already knows how to record.

## Use it as a Claude Code skill

Copy the [`skills/flaky-test-doctor`](skills/flaky-test-doctor) folder into `.claude/skills/` in your project (or `~/.claude/skills/` for all projects). Then ask:

> The test "pays the discounted price" is flaky. Find out why.

The skill runs the tool, then forces the suspected condition to prove the cause, and decides whether the test or the app is wrong. It does not add retries or longer waits.

## Use it from the command line

You need Node 20+ and a project with `@playwright/test` 1.42 or newer.

```
npx github:muhammadsaad91/flaky-test-doctor tests/shop.spec.js:10 --runs 20
```

Give the line where `test(` starts. Playwright options go after `--`:

```
npx github:muhammadsaad91/flaky-test-doctor tests/shop.spec.js:10 -- --project=chromium
```

It saves a report plus one passing and one failing trace in `flaky-report/`. Traces can contain cookies and tokens, so add that folder to `.gitignore`.

## What it can find

| Cause | How it knows |
|---|---|
| `slow-response` | One endpoint is clearly slower in the failures |
| `server-error` | One endpoint answers 4xx/5xx in the failures |
| `race` | Two overlapping calls finish in the opposite order |
| `page-error` | The page throws an error in the failures |
| `other-tests` | Passes alone, fails after other tests, even with one worker |
| `parallel` | Fails only when several workers run |
| `needs-other-test` | Fails alone, passes in the suite |
| `unknown` | Nothing differs from outside, and it says so |

## What it cannot do

- It shows what differs between passes and failures. That is a strong lead, not proof. Force the condition to confirm it.
- It cannot see random values, dates or animations inside the page. Those come out as `unknown`.
- It measures how long the server takes to start answering, so a slow download of a large body is missed.
- WebSocket messages are not compared.
- With only a few failures, a difference can be a coincidence. Use more `--runs`.
- It repeats everything your test does. Use a test environment.

## Try the demo

The demo shop has tests that are flaky for known reasons.

```
npm install
npx playwright install chromium
npm run demo
```

`npm test` runs the tool on the demo and checks that it names the right cause.

## License

MIT
