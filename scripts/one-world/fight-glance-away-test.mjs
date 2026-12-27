// A GLANCE AWAY IS NOT A HANDOVER — the two-screen test (Sam's playtest, 2026-11-25: the fight swapped between the two
// screens 13 times in 45 minutes). A browser gives no frames to a page that is out of sight, the fight ran on frames,
// and a fight that sends nothing for 8 s is taken over by the other screen, its turn started again.
//   - the screen running the fight goes out of sight for 20 s: it keeps the fight, and still plays the other's press;
//   - the DM stops time for 12 s: the fight stays where it is;
//   - out of sight for more than AWAY_MAX_MS: the other screen does carry it on, and the first shows it when it is back;
//   - alone at the table, a fight out of sight waits for its player.
// "Out of sight" is played here the way a browser does it: no animation frames, and timers no faster than one a second.
//   npm i --no-save playwright && npx playwright install chromium     (once)
//   node scripts/one-world/fight-glance-away-test.mjs     (first two heroes seated in the live run; STAGE_JSON=<file> offline)
import http from "node:http"
import { readFileSync, existsSync, statSync } from "node:fs"
import { join, extname, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { runInNewContext } from "node:vm"
import { chromium } from "playwright"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "public")
const ctx = {}; runInNewContext(readFileSync(join(ROOT, "js/aop-one-world.js"), "utf8") + "\nthis.W = AopOneWorld;", ctx)
const OWL = ctx.W
const STAGE = process.env.STAGE_JSON ? JSON.parse(readFileSync(process.env.STAGE_JSON, "utf8")) : await fetch("https://ashes.playacartagena.com/api/map-stage").then((r) => r.json())
if (!STAGE.seated || STAGE.seated.length < 2) { console.log("two heroes must be seated in the live run; or pass STAGE_JSON"); process.exit(2) }
const SEATED = STAGE.seated.slice(0, 2), [ONE, TWO] = SEATED.map((s) => s.id)
const SEATNO = { [ONE]: 1, [TWO]: 2 }
let world = { campaign_run_id: "00000000-0000-0000-0000-000000000014", version: 0, plate: null, state: {}, heroes: {}, travel: null, seats: {} }
const log = []
const fights = [], msgs = [], fightLog = []; let fightSeq = 0, msgSeq = 0, bytes = 0
const pub = (f) => ({ id: f.id, plate: f.plate, auth_key: f.auth, auth_seen: new Date(f.seen).toISOString(), ended_at: f.ended_at })
function apply(patch, by) {
  const w = world
  if (patch.state) w.state = { ...w.state, ...patch.state }
  if (patch.heroes) for (const [k, v] of Object.entries(patch.heroes)) if ((v.seq || 0) > ((w.heroes[k] && w.heroes[k].seq) ?? -1)) w.heroes[k] = v
  if (patch.seats) w.seats = { ...w.seats, ...patch.seats }
  if ("plate" in patch) w.plate = patch.plate
  if (process.env.OW_DEBUG && ("plate" in patch || patch.travel)) console.log("[server]", by, "plate", patch.plate, "travel", JSON.stringify(patch.travel || null))
  if (patch.travel) w.travel = patch.travel
  const rest = Object.keys(patch).filter((k) => k !== "seats")
  if (rest.length) { w.version++; w.updated_by = by; log.push({ by, keys: rest, v: w.version }) }
  return JSON.parse(JSON.stringify(w))
}
const answer = (w, extra = {}) => ({ version: w.version, digest: OWL.worldDigest(w.plate, w.state), now: Date.now(), seats: w.seats, ...extra })
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".mp3": "audio/mpeg", ".css": "text/css" }
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x"), p = url.pathname
  let body = ""; for await (const c of req) body += c
  const j = body ? (() => { try { return JSON.parse(body) } catch { return {} } })() : {}
  const send = (o, code = 200) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)) }
  if (p === "/api/verify-claim") return send({ valid: true, character: SEATED.find((s) => s.id === j.characterId) })
  if (p === "/api/map-stage") return send({ run: 14, seated: SEATED, present: [], gone: [], npcLanguages: {} })
  if (p === "/api/walk-world") {
    if (req.method === "GET") return send(answer(world, { world, realtime: null }))
    const who = j.characterId || "dm"
    if (j.op === "beat") {
      const w = apply({ seats: { [who]: { at: Date.now(), slug: j.slug, cid: who === "dm" ? null : who, dm: who === "dm", seat: SEATNO[who] ?? null, digest: j.digest, version: j.version, status: j.status } } }, who)
      return send(answer(w, (j.version < w.version || j.full) ? { world: w } : {}))
    }
    const c = OWL.cleanPatch(j.patch, who)
    if (c.error) return send({ error: c.error }, 400)
    const refused = []
    if (c.patch.heroes) for (const [s, h] of Object.entries(c.patch.heroes)) if (!OWL.mayWriteHero(h, who, who === "dm", world.seats, Date.now())) { refused.push(s); delete c.patch.heroes[s] }
    return send(answer(apply(c.patch, who), refused.length ? { refused } : {}))
  }
  if (p === "/api/walk-fight") {
    if (req.method === "GET") {
      const id = url.searchParams.get("fight")
      if (!id) { const f = fights.find(f => !f.ended_at && Date.now() - f.seen < 60000); return send({ fight: f ? pub(f) : null, now: Date.now() }) }
      const f = fights.find(f => f.id === id); const since = +url.searchParams.get("since") || 0; const kind = url.searchParams.get("kind") === "in" ? ["in"] : ["tick", "end"]
      return send({ fight: f ? pub(f) : null, msgs: msgs.filter(m => m.fight === id && m.id > since && kind.includes(m.kind)).slice(0, 200).map(m => ({ id: m.id, kind: m.kind, by_key: m.by, body: m.body })), now: Date.now() })
    }
    const who = j.characterId || "dm"
    if (j.op === "open") {
      const live = fights.find(f => !f.ended_at)
      if (live && Date.now() - live.seen < 60000) return send({ auth: live.auth === who, fight: pub(live) })
      if (live) live.ended_at = new Date().toISOString()
      const f = { id: "f" + (++fightSeq), plate: String(j.plate), auth: who, seen: Date.now(), ended_at: null }; fights.push(f); fightLog.push({ open: f.id, by: who })
      return send({ auth: true, fight: pub(f) })
    }
    const f = fights.find(f => f.id === j.fight)
    if (!f || f.ended_at) return send({ error: "no such live fight", ended: true }, 409)
    // A FIGHT OUTLIVES A REFRESH: the claim and the release, as /api/walk-fight does them (CLAIM_QUIET_MS 8 s)
    const lastIn = () => Math.max(0, ...msgs.filter((m) => m.fight === f.id && m.kind === "in").map((m) => m.id))
    if (j.op === "release"){ if (f.auth === who){ f.seen = Date.now() - 9000; fightLog.push({ release: f.id, by: who }) } return send({ ok: true, released: f.auth === who }) }
    if (j.op === "claim"){
      if (f.auth === who) return send({ auth: true, fight: pub(f), lastIn: lastIn() })
      if (Date.now() - f.seen < 8000) return send({ auth: false, fight: pub(f) })
      f.auth = who; f.seen = Date.now(); fightLog.push({ claim: f.id, by: who }); return send({ auth: true, fight: pub(f), lastIn: lastIn() })
    }
    if (j.op !== "in" && f.auth !== who) return send({ error: "not yours" }, 403)
    const m = { id: ++msgSeq, fight: f.id, kind: j.op, by: who, body: j.body || {} }; msgs.push(m); bytes += JSON.stringify(m.body).length
    if (j.op === "tick") f.seen = Date.now()
    if (j.op === "end") f.ended_at = new Date().toISOString()
    return send({ ok: true, id: m.id })
  }
  if (p.startsWith("/api/")) return send({})
  let f = join(ROOT, p === "/" ? "velkynvelve-walk/index.html" : p)
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, "index.html")
  if (!existsSync(f)) { res.writeHead(404); return res.end() }
  res.writeHead(200, { "content-type": TYPES[extname(f)] || "application/octet-stream" }); res.end(readFileSync(f))
})
await new Promise((r) => server.listen(4131, r))



const browser = await chromium.launch()
async function screen(cid, name) {
  const c = await browser.newContext({ viewport: { width: 1280, height: 760 } })
  await c.addInitScript(([id]) => { localStorage.setItem("aop_character_id", id); localStorage.setItem("aop_claim_token", "tok"); localStorage.setItem("vk-music", "off") }, [cid])
  await c.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window), st = window.setTimeout.bind(window), held = []
    window.__away = (on) => { window.__out = on; if (!on) for (const f of held.splice(0)) raf(f) }
    window.requestAnimationFrame = (f) => window.__out ? held.push(f) : raf((t) => window.__out ? held.push(f) : f(t))
    window.setTimeout = (f, ms, ...a) => st(f, window.__out ? Math.max(1000, ms || 0) : ms, ...a)
  })
  const pg = await c.newPage()
  pg.on("pageerror", (e) => console.log(`[${name} pageerror]`, e.stack.slice(0, 500)))
  await c.route(/supabase\.co|jsdelivr|fonts\.g/, (r) => r.abort())
  await pg.goto("http://localhost:4131/velkynvelve-walk/index.html?oneworld=1")
  await pg.waitForFunction(() => typeof mode !== "undefined" && mode === "explore" && typeof OW !== "undefined" && OW.on, null, { timeout: 60000 })
  return pg
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
let fails = 0
const check = (name, ok, detail) => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""}`) }
const A = await screen(ONE, "A"), B = await screen(TWO, "B")
await wait(6000)
await A.evaluate(async () => { for (const id of ["drow-guard-male"]) await loadSpriteManifest(id); state.wardBroken = true; guardsAlarm = null; for (const n of [...npcs]) if (n.hostile){ actors = actors.filter(a => a !== n); npcs = npcs.filter(a => a !== n); } startCombat(["drow-guard-male", "drow-guard-male"], "refresh test fight", {noAllies: true}) })
await wait(7000)
const fightOf = (pg) => pg.evaluate(() => ({ auth: FIGHT.auth, mirror: FIGHT.mirror, id: FIGHT.id, mode, round: cbt && cbt.round, who: (activeActor() || {}).id, foes: Object.fromEntries(foes.map((f) => [akey(f), f.c && f.c.hp])) }))
const fa = await fightOf(A), fb = await fightOf(B)
check("A runs the fight, B shows it", fa.auth && fb.mirror && fa.id === fb.id && fb.mode === "combat", { fa, fb })
// keep the fight from ending while we watch: the foes stand fast at full health
const id0 = fa.id
await A.evaluate(() => { window.__hold = setInterval(() => { for (const f of foes) if (f.c) f.c.hp = f.c.hpMax; for (const p of party) if (p.c) p.c.hp = p.c.hpMax }, 100) })
const claims = () => fightLog.filter((l) => l.claim).length
const turnOf = (pg, slug) => pg.waitForFunction((s) => cbt && cbt.phase === "menu" && (activeActor() || {}).id === s, slug, { timeout: 90000 })
const slugB = await B.evaluate(() => mySlug), slugA = await A.evaluate(() => mySlug)
// play on until it is B's hero's turn, A's hero passing
const passA = setInterval(() => A.evaluate((s) => { if (cbt && cbt.phase === "menu" && !combatBusy && (activeActor() || {}).id === s) nextTurn() }, slugA).catch(() => {}), 1500)
await turnOf(A, slugB); await wait(1000)
// 1. A OUT OF SIGHT for 20 s
const n0 = await A.evaluate(() => { window.__away(true); return now })
await wait(12000)
const f1 = await fightOf(A), g1 = await fightOf(B)
check("out of sight for 12 s, A still runs the fight", f1.auth && g1.mirror && claims() === 0, { a: f1.auth, b: g1.mirror, claims: claims() })
const n1 = await A.evaluate(() => now)
check("...and its world kept its time", n1 - n0 > 10000, Math.round(n1 - n0))
const before = await A.evaluate(() => cbt && `${cbt.round}:${cbt.idx}`)
await B.evaluate(() => { const b = [...$("cbtMenu").querySelectorAll("button")].find((x) => /End turn/.test(x.textContent)); if (b) b.click() })
let moved = false; for (let i = 0; i < 8 && !moved; i++){ await wait(1000); moved = (await A.evaluate(() => cbt && `${cbt.round}:${cbt.idx}`)) !== before }
check("...and B's End turn is played there", moved, before)
await A.evaluate(() => window.__away(false)); await wait(1500)
check("A back in sight: same screens, no handover", (await fightOf(A)).auth && (await fightOf(B)).mirror && claims() === 0, fightLog)
// 2. THE DM STOPS TIME
await turnOf(A, slugB); await A.evaluate(() => { setTimeStopped(true); window.__ts = setInterval(() => setTimeStopped(true), 50) })
await wait(12000)
check("time stopped for 12 s: the fight stays where it is", (await fightOf(A)).auth && claims() === 0, fightLog)
await A.evaluate(() => { clearInterval(window.__ts); setTimeStopped(false) })
// 3. TOO LONG OUT OF SIGHT (the clock is moved on rather than waited for)
clearInterval(passA)
await A.evaluate(() => { window.__away(true); if (typeof drawnAt !== "undefined") drawnAt -= 241000 })
let took = false; for (let i = 0; i < 20 && !took; i++){ await wait(1000); took = (await fightOf(B)).auth }
check("out of sight past the limit: B carries the fight on", took, fightLog)
await A.evaluate(() => window.__away(false))
let shown = false; for (let i = 0; i < 15 && !shown; i++){ await wait(1000); const a = await fightOf(A); shown = a.mirror && !a.auth }
check("A, back, shows B's fight", shown && (await fightOf(B)).auth && fights.length === 1, await fightOf(A))
// 4. ALONE: B runs it now, A leaves the table for good
await A.context().close(); await wait(15000)
const s0 = await B.evaluate(() => { window.__away(true); return now }); await wait(5000)
const s1 = await B.evaluate(() => now)
check("alone at the table, a fight out of sight waits", s1 - s0 < 1000, Math.round(s1 - s0))
await browser.close(); server.close()
console.log(fails ? `${fails} FAILED` : "ALL PASS"); process.exit(fails ? 1 : 0)
