---
name: flaky-test-doctor
description: Find out why a Playwright test sometimes passes and sometimes fails. Runs the test many times, compares passing runs with failing ones, proves the cause, and decides whether the test or the app is wrong. Use when a test is flaky, intermittent or random, fails only in CI, passes on retry, or passes alone but fails in the suite, and before anyone adds a retry or a longer wait.
---

# Flaky test doctor

A flaky test has a cause. Find it, prove it, then fix the right thing. Adding a retry or a longer wait first destroys the evidence, and it can hide a bug that real users hit.

## 1. Check it is safe to repeat

The tool runs the test many times, and may run the whole suite. Read the test and the config. If they point at production, or if they pay, email or delete real things, stop and ask the user for a test environment.

## 2. Run the doctor

Use the script in this skill's `scripts` folder. Run it from the project folder, where `@playwright/test` is installed. Give the line where `test(` starts.

```
node <this skill's folder>/scripts/flaky-test-doctor.cjs tests/cart.spec.js:12 --runs 20
```

- Playwright options go after `--`, for example `-- --project=chromium --config e2e/playwright.config.js`.
- It can take minutes. Run it in the background if your shell has a time limit.
- It writes `flaky-report/` with `report.txt`, `report.json` (every attempt, with its requests) and one passing and one failing trace. Traces can contain cookies and tokens: do not commit or upload them.

## 3. Read the cause as a lead, not as proof

| Cause | What it means | How to prove it |
|---|---|---|
| `slow-response` | One endpoint was slower in the failures | Delay that endpoint |
| `server-error` | One endpoint answered 4xx/5xx in the failures | Return that status every time |
| `race` | Two calls finished in the opposite order | Delay one call so that order always happens |
| `page-error` | The page threw an error in the failures | Find the line that throws and what triggers it |
| `other-tests` | Passes alone, fails after other tests | Run it with one suspect test at a time |
| `parallel` | Fails only when workers run together | Compare `--workers=1` with the normal count |
| `needs-other-test` | Fails alone, passes in the suite | Find the setup it borrows |
| `unknown` | Passes and failures look the same from outside | Read the test and page code for dates, random values, animations |
| `not-reproduced` | It never changed result | Raise `--runs`, or run where it fails |
| `always-fails` | Broken, not flaky | Debug it as a normal failure |

With fewer than 3 failures or 3 passes, run more before you trust the cause.

## 4. Prove it

Write a temporary copy of the test that forces the suspected condition, and run it a few times. To force a slow answer:

```js
await page.route('**/api/discount', async (route) => {
  await new Promise((r) => setTimeout(r, 2000));
  await route.continue();
});
```

To force an error, use `route.fulfill({ status: 503, body: '{}' })`.

It should now fail every time, with the same message as the original. If it does not, the lead was wrong: go back to the report and take the next difference. If you cannot prove any cause, say so. Do not present a guess as the answer. Delete the temporary test when you are done.

## 5. Decide: is the test wrong, or the app?

Ask: **could a real user do what the test just did, and get the wrong result?**

- **Yes: app bug.** Example: Pay can be clicked before the discount loads, so the user pays full price. Do not touch the wait. Write the bug with steps, expected, actual and the evidence. Changing app code is the user's decision, so ask first.
- **No: test bug.** Fix the test:
  - replace fixed waits with an assertion on what the user should see
  - give the test its own data, and set it up inside the test
  - never fix it with a retry, a longer timeout, `test.skip` or a weaker assertion

Both can be true. Report the app bug even if you also improve the test.

## 6. Check the fix

If you fixed something, run the doctor again. To be about 95% sure, you need roughly 3 divided by the old failure rate: a test that failed 1 time in 10 needs 30 clean runs, 1 in 50 needs 150. For `other-tests` and `parallel`, the suite runs are the ones that count.

If you did not fix anything because it is an app bug, say that the test will keep failing until the app is fixed.

## 7. Report

```
Test:      <title> (<file:line>)
Result:    failed <x> of <n> before, <y> of <m> after (or: not fixed, app bug)
Cause:     <one sentence>
Evidence:  <passes compared with failures, in numbers>
Proof:     <what was forced and what happened>
Verdict:   test bug / app bug / both / not found
Change:    <what was changed, or the bug report>
```
