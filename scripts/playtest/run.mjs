// THE PLAYTESTER (Sam, 2027-01-01: "can't you learn the skills from the PlayStation game to be able to help me with
// ashes" -> "Yes"). Runs the checks this repo already has, gives each one a verdict, and ranks what to fix next.
// The idea (hard time limit, one log per run, a ranked list, compare with last time) comes from console-tester in
// github.com/Jakeschincariol/console-skill (MIT). No code is taken from it.
//
//   node scripts/playtest/run.mjs                      everything: the unit tests, then every browser test
//   node scripts/playtest/run.mjs --only fight,pen     only the browser tests whose name contains one of these
//   node scripts/playtest/run.mjs --no-unit            skip the unit tests
//   node scripts/playtest/run.mjs --against <json>     compare with another run (default: the last full run here)
//   --jobs 3 (tests side by side)  --timeout 240 (seconds each)  --list
//
// Verdicts: PASS · FAIL (a check said no) · CRASH (stopped without finishing) · HANG (hit the time limit) ·
//           FLAKY (failed, then passed when run again on its own) · SKIP (could not start: says why).
// Every browser test serves its own copy of the map with a stand-in server: no save or fight in the live game is touched
// (the page may still fetch pictures from storage).
// The heroes come from stage.json (level 1 sheets, 2027-01-01) so the result does not depend on who is seated live.
// Exit: 0 all passed · 1 something needs attention · 2 the playtester itself could not run.
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, "..", ".."), OUT = join(ROOT, "playtest-runs")
const argv = process.argv.slice(2), flag = (n) => argv.includes("--" + n)
const opt = (n, d) => { const i = argv.indexOf("--" + n); return i < 0 ? d : argv[i + 1] }
const JOBS = Math.max(1, +opt("jobs", 3)), LIMIT = +opt("timeout", 240) * 1000
const ONLY = opt("only", "").split(",").filter(Boolean)
// These need something this runner does not start; they are reported, never silently left out.
const NOT_RUN = { "road-fight-return": "needs the whole app running and Edge (see the top of the file)", "sandbox-world": "needs a scratch Postgres (see the top of the file)" }

const DIR = join(ROOT, "scripts", "one-world")
const tests = readdirSync(DIR).filter((f) => f.endsWith("-test.mjs")).sort()
  .map((f) => ({ name: f.replace(/-test\.mjs$/, ""), file: join(DIR, f), env: {} }))
  // Nine long scenarios in one file: played as three parts side by side, each on its own range of ports.
  .flatMap((t) => t.name !== "fight-holds-plate" ? [t] : ["1,2,3", "4,5,6", "7,8,9"].map((only, i) => ({ ...t, name: `${t.name}-${i + 1}`, env: { ONLY: only, PORT: String(4400 + 20 * i) } })))
  .filter((t) => !ONLY.length || ONLY.some((o) => t.name.includes(o)))
if (flag("list")) { for (const t of tests) console.log(t.name); process.exit(0) }
if (ONLY.length && !tests.length) { console.error("No browser test matches --only " + ONLY.join(",")); process.exit(2) }

// The tests import "playwright", which is not one of the game's own packages. Use the machine's copy if it has one.
const need = createRequire(join(ROOT, "package.json"))
try { need.resolve("playwright") } catch {
  console.error("Playwright is not installed here. Once: npm i --no-save playwright && npx playwright install chromium"); process.exit(2)
}
const link = join(ROOT, "node_modules", "playwright")
if (!existsSync(link)) { mkdirSync(dirname(link), { recursive: true }); symlinkSync(dirname(need.resolve("playwright")), link, "junction") }

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19), dir = join(OUT, stamp)
const LATEST = join(OUT, "latest.json"), AGAINST = opt("against", LATEST)
const before = existsSync(AGAINST) ? JSON.parse(readFileSync(AGAINST, "utf8")) : null
mkdirSync(dir, { recursive: true })

function run(cmd, args, env, log, limit) {
  return new Promise((done) => {
    const t0 = Date.now(), group = process.platform !== "win32"
    let out = "", hung = false
    const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, detached: group })
    const stop = () => { try { group ? process.kill(-p.pid, "SIGKILL") : spawn("taskkill", ["/pid", String(p.pid), "/T", "/F"]) } catch {} }
    const timer = setTimeout(() => { hung = true; stop() }, limit)
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d))
    p.on("error", (e) => (out += String(e)))
    p.on("close", (code) => { clearTimeout(timer); writeFileSync(log, out); done({ out, code, hung, secs: Math.round((Date.now() - t0) / 1000) }) })
  })
}

const FAILED = /^\s*FAIL\s+(.+)$/, PASSED = /^\s*(PASS|ok)\s+\S/
async function play(t, again = false) {
  const env = { STAGE_JSON: join(HERE, "stage.json"), ...t.env }
  const r = await run(process.execPath, [t.file], env, join(dir, t.name + (again ? ".again" : "") + ".log"), LIMIT)
  const lines = r.out.split("\n"), fails = lines.map((l) => FAILED.exec(l)?.[1].trim()).filter(Boolean), passes = lines.filter((l) => PASSED.test(l)).length
  const verdict = r.hung ? "HANG" : fails.length ? "FAIL" : r.code === 0 ? "PASS" : r.code === 2 && !passes ? "SKIP" : "CRASH"
  const last = lines.map((l) => l.trim()).filter(Boolean)
  const why = verdict === "PASS" ? "" : fails[0] || last.find((l) => /Error/.test(l)) || last.at(-1) || "no output"
  return { name: t.name, verdict, passes, fails: fails.map((f) => f.slice(0, 240)), why: why.slice(0, 240), secs: r.secs }
}

// Two tests that use the same port must not run side by side: each port is a queue.
const portOf = (t) => (t.env.PORT ?? /(?:listen\(|PORT\) \|\| |PORT = )(\d{4})/.exec(readFileSync(t.file, "utf8"))?.[1] ?? t.name)
async function playAll() {
  const queue = [...tests], busy = new Set(), results = []
  const worker = async () => {
    while (queue.length) {
      const i = queue.findIndex((t) => !busy.has(portOf(t)))
      if (i < 0) { await new Promise((r) => setTimeout(r, 300)); continue }
      const t = queue.splice(i, 1)[0], port = portOf(t); busy.add(port)
      const r = await play(t); busy.delete(port); results.push(r)
      console.log(`${r.verdict.padEnd(5)} ${t.name}  (${r.passes} ok, ${r.fails.length} failed, ${r.secs}s)`)
    }
  }
  await Promise.all(Array.from({ length: JOBS }, worker))
  // A failure while two browsers share the machine may only be slowness: run it again alone before believing it.
  for (const r of results.filter((x) => x.verdict !== "PASS" && x.verdict !== "SKIP")) {
    const a = await play(tests.find((t) => t.name === r.name), true)
    if (a.verdict === "PASS") r.verdict = "FLAKY"; else Object.assign(r, a)
    console.log(`again ${r.name}: ${r.verdict}`)
  }
  return results.sort((a, b) => a.name.localeCompare(b.name))
}

async function units() {
  const json = join(dir, "unit.json"), bin = join(ROOT, "node_modules", "vitest", "vitest.mjs")
  if (!existsSync(bin)) return { verdict: "SKIP", fails: [], passes: 0, why: "run pnpm install first" }
  const r = await run(process.execPath, [bin, "run", "--reporter=json", "--outputFile=" + json], {}, join(dir, "unit.log"), LIMIT)
  if (!existsSync(json)) return { verdict: r.hung ? "HANG" : "CRASH", fails: [], passes: 0, why: "see unit.log" }
  const j = JSON.parse(readFileSync(json, "utf8")), fails = []
  for (const f of j.testResults) {
    const at = f.name.slice(ROOT.length + 1).replace(/\\/g, "/"), bad = f.assertionResults.filter((a) => a.status === "failed")
    for (const a of bad) fails.push(`${at}: ${a.fullName}`)
    if (f.status === "failed" && !bad.length) fails.push(`${at}: the file would not load`)
  }
  return { verdict: fails.length ? "FAIL" : "PASS", passes: j.numPassedTests, fails, why: fails[0] || "" }
}

const commit = (await run("git", ["rev-parse", "--short", "HEAD"], {}, join(dir, "commit.log"), 10000)).out.trim()
const unit = flag("no-unit") ? null : await units()
if (unit) console.log(`${unit.verdict.padEnd(5)} unit tests  (${unit.passes} ok, ${unit.fails.length} failed)`)
const browser = await playAll()

// One line per thing to fix. NEW first (this change broke it), then what stops a game, then wrong behaviour, then flaky.
const RANK = { HANG: 1, CRASH: 1, FAIL: 2, FLAKY: 3, SKIP: 4 }
const items = browser.filter((r) => r.verdict !== "PASS").map((r) => ({ key: "browser:" + r.name, verdict: r.verdict, text: `${r.name}: ${r.why}` }))
for (const f of unit?.fails ?? []) items.push({ key: "unit:" + f, verdict: "FAIL", text: "unit " + f })
if (unit && !unit.fails.length && unit.verdict !== "PASS") items.push({ key: "unit", verdict: unit.verdict, text: "unit tests: " + unit.why })
const had = before && new Set(before.items.map((i) => i.key)), ran = new Set([...browser.map((r) => "browser:" + r.name)])
const knewOf = before && new Set(before.browser.map((r) => "browser:" + r.name))
for (const i of items) i.isNew = !!had && !had.has(i.key) && (i.key.startsWith("unit") ? !!before.unit : knewOf.has(i.key))
items.sort((a, b) => (b.isNew - a.isNew) || (RANK[a.verdict] - RANK[b.verdict]) || a.key.localeCompare(b.key))
const now = new Set(items.map((i) => i.key))
const fixed = had ? [...had].filter((k) => !now.has(k) && (k.startsWith("unit") ? !!unit : ran.has(k))) : []

const record = { stamp, commit, unit, browser, items, fixed, notRun: NOT_RUN }
writeFileSync(join(dir, "result.json"), JSON.stringify(record, null, 1)); if (!ONLY.length && unit) writeFileSync(LATEST, JSON.stringify(record, null, 1))   // a partial run never replaces the full picture
console.log(`\nPLAYTEST ${stamp} at ${commit}: ${browser.filter((r) => r.verdict === "PASS").length}/${browser.length} browser tests pass` + (unit ? `, ${unit.fails.length} unit failures` : ""))
console.log(before ? `Compared with ${before.stamp} at ${before.commit}` : "No earlier run to compare with")
console.log(items.length ? "\nFIX NEXT" : "\nNothing to fix.")
items.forEach((i, n) => console.log(`${String(n + 1).padStart(2)}. ${i.isNew ? "NEW " : ""}${i.verdict}  ${i.text}`))
for (const k of fixed) console.log("FIXED  " + k)
for (const [k, why] of Object.entries(NOT_RUN)) console.log(`not run: ${k} (${why})`)
console.log("Logs: " + dir)
process.exit(items.some((i) => i.verdict !== "SKIP") ? 1 : 0)
