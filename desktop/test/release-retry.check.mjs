// Checks when a failed desktop release is tried again (desktop/scripts/release-retry.mjs).
// Run with: node desktop/test/release-retry.check.mjs

import { BUILD_ATTEMPTS, NO_RUNNER_ATTEMPTS, decide, lostMachine, neverStarted, sayItNow } from "../scripts/release-retry.mjs";

let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};
const steps = (n) => Array.from({ length: n }, () => ({}));
// the jobs as GitHub gave them for desktop-v0.4.0 (2026-12-22): no Mac came, so the release was skipped
const linux = { name: "build (ubuntu-22.04, linux, --bundles deb,appimage)", status: "completed", conclusion: "success", runner_id: 1000000055, steps: steps(23) };
const noMac = { name: "build (macos-latest, macos, --target universal-apple-darwin --bundles app,dmg, aarch64-apple-darw...", status: "completed", conclusion: "cancelled", runner_id: 0, steps: [] };
const skipped = { name: "release", status: "completed", conclusion: "skipped", runner_id: null, steps: [] };
const badMac = { ...noMac, conclusion: "failure", runner_id: 1000000070, steps: steps(14) };
// desktop-v0.10.0 (2026-12-28), attempt 2: the Mac dropped off the network while it installed Rust
const step = (status, conclusion) => ({ status, conclusion });
const lostMac = { ...noMac, conclusion: "failure", runner_id: 1000000179, steps: [step("completed", "success"), step("completed", "success"), step("completed", "success"), step("in_progress", null), step("pending", null)] };
const run = (over = {}) => ({ status: "completed", conclusion: "failure", run_attempt: 1, updated_at: "2026-12-22T09:14:27Z", ...over });
const tag = "desktop-v0.4.0";
const on = (over) => decide({ tag, released: false, run: run(), jobs: [linux, noMac, skipped], ...over });

check(neverStarted(noMac) && !neverStarted(linux) && !neverStarted(skipped) && !neverStarted(badMac), "a job that got no machine is told from one that ran, failed or was skipped");
check(on().action === "rerun" && on().why === `${tag}: no machine for macos, attempt 2 of ${NO_RUNNER_ATTEMPTS}`, `no Mac: tried again (${on().why})`);
check(on({ run: run({ run_attempt: NO_RUNNER_ATTEMPTS }) }).action === "give-up", "no Mac after every attempt: said");
check(lostMachine(lostMac) && ![linux, noMac, skipped, badMac].some(lostMachine) && !neverStarted(lostMac), "a job whose machine vanished is told from the others");
const lost = on({ jobs: [linux, lostMac, skipped], run: run({ run_attempt: BUILD_ATTEMPTS }) });
check(lost.action === "rerun" && lost.why === `${tag}: the machine was lost for macos, attempt 3 of ${NO_RUNNER_ATTEMPTS}`, `a lost Mac: tried again (${lost.why})`);
check(on({ jobs: [badMac, { ...lostMac, name: "build (windows-latest, windows, --bundles nsis)" }], run: run({ run_attempt: 2 }) }).action === "give-up", "a real failure counts even beside a lost machine");
check(on({ jobs: [linux, badMac, skipped] }).action === "rerun", "a build that failed is tried once more");
check(on({ jobs: [linux, badMac, skipped], run: run({ run_attempt: BUILD_ATTEMPTS }) }).action === "give-up", "a build that failed twice is left to a person");
check(on({ jobs: [badMac, { ...noMac, name: "build (windows-latest, windows, --bundles nsis)" }], run: run({ run_attempt: 2 }) }).action === "give-up", "a real failure counts even beside a job with no machine");
check(on({ released: true }).action === "none", "a release that is out is left alone");
check(on({ run: run({ status: "in_progress", conclusion: null }) }).action === "none", "a run still going is left alone");
check(on({ run: null }).action === "none" && decide({ tag: null }).action === "none", "no run, or no tag: nothing to do");
const ended = Date.parse(run().updated_at);
check(sayItNow(run(), ended + 20 * 60_000) && !sayItNow(run(), ended + 90 * 60_000), "giving up is said once, not every hour");
process.exit(failed ? 1 : 0);
