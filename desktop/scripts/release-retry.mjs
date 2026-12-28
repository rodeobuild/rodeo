// Gets a desktop release out when its build failed for want of a machine. GitHub gives up on a job after
// 15 minutes without a runner ("The job was not acquired by Runner of type hosted"), which has happened to the
// Mac build on several releases, and nothing tried again. A machine can also drop off the network part-way ("The
// hosted runner lost communication with the server"). .github/workflows/desktop-release-retry.yml runs this
// after every Desktop release run and every hour. Node's own modules and gh only.
//
//   node desktop/scripts/release-retry.mjs          runs the failed jobs of the newest release again when that can help
//   node desktop/scripts/release-retry.mjs --dry    says what it would do
//   node desktop/scripts/release-retry.mjs --wait   first lets a run that is just ending end (WAIT_MS at most)
//
// The newest desktop-v* tag is the one that counts: an older one that never came out is covered by it, and its
// notes start at the last release that did come out (desktop-release.yml).

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { lastTag } from "./release-version.mjs";

/** Attempts in all when the only trouble is a machine that never came or was lost: each asks another kind of Mac (desktop-release.yml). */
export const NO_RUNNER_ATTEMPTS = 8;
/** Attempts in all when a step failed: one more, for a download that broke, then it is a person's to look at. */
export const BUILD_ATTEMPTS = 2;

/** How long --wait lets a release run finish: its last job starts this, so the run has seconds left. */
export const WAIT_MS = 3 * 60_000;

/** True for a job GitHub never gave a machine to: it ended without a runner or a step. */
export const neverStarted = (job) => job.status === "completed" && job.conclusion !== "skipped" && job.conclusion !== "success" && !job.runner_id && (job.steps?.length ?? 0) === 0;

/** True for a job whose machine vanished part-way: it is over, yet GitHub still has one of its steps going. */
export const lostMachine = (job) => job.status === "completed" && job.conclusion !== "success" && (job.steps ?? []).some((s) => s.status === "in_progress");

/**
 * What to do about the newest release: "none", "rerun" or "give-up", and why.
 * `run` is its latest Desktop release run ({status, conclusion, run_attempt}) or null, `jobs` that run's jobs.
 */
export function decide({ tag, released, run, jobs }) {
  if (!tag) return { action: "none", why: "no desktop release has been tagged" };
  if (released) return { action: "none", why: `${tag} is out` };
  if (!run) return { action: "none", why: `${tag} has no Desktop release run` };
  if (run.status !== "completed") return { action: "none", why: `${tag} is still building (attempt ${run.run_attempt})` };
  if (run.conclusion === "success") return { action: "give-up", why: `${tag}'s run went through but there is no release` };
  const failed = jobs.filter((j) => j.conclusion !== "success" && j.conclusion !== "skipped");
  const waiting = failed.length > 0 && failed.every((j) => neverStarted(j) || lostMachine(j));
  const most = waiting ? NO_RUNNER_ATTEMPTS : BUILD_ATTEMPTS;
  const names = failed.map((j) => j.name.replace(/^build \((?:[^,]*, )?([^,)]*).*$/, "$1")).join(", ") || "a job";
  const what = !waiting ? `${names} failed` : failed.some(lostMachine) ? `the machine was lost for ${names}` : `no machine for ${names}`;
  if (run.run_attempt >= most) return { action: "give-up", why: `${tag}: ${what} after ${run.run_attempt} attempts` };
  return { action: "rerun", why: `${tag}: ${what}, attempt ${run.run_attempt + 1} of ${most}` };
}

/** Giving up is said once, by failing the run that follows the last attempt (GitHub mails that), not every hour. */
export const sayItNow = (run, now) => now - Date.parse(run.updated_at) < 75 * 60_000;

const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();

/** The newest release as GitHub has it now, for decide(). */
function look(repo, tag) {
  if (!tag) return { tag, released: false, run: null, jobs: [] };
  const released = JSON.parse(gh("api", `repos/${repo}/releases?per_page=30`)).some((r) => r.tag_name === tag && !r.draft);
  if (released) return { tag, released, run: null, jobs: [] };
  const run = JSON.parse(gh("api", `repos/${repo}/actions/workflows/desktop-release.yml/runs?branch=${tag}&per_page=1`)).workflow_runs[0] ?? null;
  const jobs = run ? JSON.parse(gh("api", `repos/${repo}/actions/runs/${run.id}/jobs?per_page=50`)).jobs : [];
  return { tag, released, run, jobs };
}

async function main() {
  const repo = process.env.GH_REPO ?? "rodeobuild/rodeo";
  const tag = lastTag();
  let now = look(repo, tag);
  if (process.argv.includes("--wait")) {
    const until = Date.now() + WAIT_MS;
    while (now.run && now.run.status !== "completed" && Date.now() < until) {
      await new Promise((done) => setTimeout(done, 10_000));
      now = look(repo, tag);
    }
  }
  const { run } = now;
  const { action, why } = decide(now);
  const line = action === "rerun" ? `Trying again: ${why}` : action === "give-up" ? `Needs a look: ${why}` : `Nothing to do: ${why}`;
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
  if (process.argv.includes("--dry")) return;
  if (action === "rerun") gh("run", "rerun", String(run.id), "--failed", "-R", repo);
  if (action === "give-up" && sayItNow(run, Date.now())) {
    console.log(`::error::${why} (${run.html_url})`);
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
