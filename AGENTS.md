# AGENTS.md — Ashes of Prometheus

Onboarding for coding agents (Codex, Claude, anyone new). Read this before touching code.
Last verified against branch `claude/dice-forge-round1` @ `d40f0bc`, 2026-08-02.

---

## 0. What this actually is

Not a D&D game. **An AI-directed persistent narrative simulation** that happens to run 5e
rules. The difference drives every design decision: games fake persistence, this project
is trying to hold canonical memory, emotional continuity, and systemic consequence across
sessions.

Four layers, only two of which live in this repo:

| Layer | Name | Where it lives |
|---|---|---|
| **1 — DM Core** | Rules engine, persistent world memory, the AI DM ("Malachar"), narrative control. The brain. Non-visual. | `app/api/chat/route.ts`, `lib/world-ai/*`, Supabase edge functions |
| **2 — World Simulation** | Environments, inventory (canonical UUID'd items), NPCs as semi-autonomous agents, monsters. | Supabase tables + (future) Unreal Engine 5 |
| **3 — Player Interface** | This dashboard. Player input in, world state out. Players never touch the world directly. | This repo — `app/page.tsx`, `components/dashboard/*` |
| **4 — Cinematic Pipeline** | Turns simulation into video: shots, trailers, social clips. | `app/shotlist/page.tsx` + external (Runway, Kling, DaVinci, UE5 Sequencer) |

Flow: player acts → Layer 3 receives → Layer 1 validates rules + narrative → Layer 1
updates memory → Layer 1 issues commands → Layer 2 manifests → NPCs/monsters react →
inventory updates → Layer 4 captures the moment.

**Two invariants that come from the architecture, not from taste:**

1. **The AI cannot invent items.** Everything awarded must resolve against the canonical
   `items` catalog. Improvised loot breaks the whole premise.
2. **Facts are canon, flavour is the AI's.** Locations, named NPCs, stat blocks, what is
   actually in a room — those come from the database and the campaign book. Prose,
   sensory detail, dialogue, cruelty, pacing — those are Malachar's.

---

## 1. Stack and how to run it

- **Next.js 16.2.6** (App Router) · **React 19** · **TypeScript 5.7** (`strict: true`)
- **Tailwind v4**, CSS-first — there is **no `tailwind.config.*`**. The theme is oklch CSS
  variables in `app/globals.css`.
- **Supabase** (project `ppadxmvvvxmnnejeaoer`, `supabase-ashesofprometheus`) — Postgres,
  Realtime, Edge Functions, pgvector.
- **Vercel** hosting + Blob storage. Live at `ashes.playacartagena.com`.
- **pnpm** (`pnpm-lock.yaml`).

```bash
pnpm install
pnpm dev            # localhost:3000
pnpm build
npx tsc --noEmit    # DO THIS — see the warning below
```

Copy `.env.local.example` → `.env.local`. Note the example file only documents the three
Supabase vars; the full set is in §6.

> **`next.config.mjs` sets `typescript.ignoreBuildErrors: true`.** A green build proves
> nothing about types. Always run `tsc --noEmit` yourself before claiming a change compiles.

> **`tsc --noEmit` does not currently exit 0 on `main`, and never has recently.** The gate
> is therefore **no NEW errors against `main`'s baseline**, plus `pnpm build` exiting 0 —
> not "both exit 0". Do not repair pre-existing errors you did not cause; they are out of
> scope and belong to whoever owns those files. Measure it like this, on a clean tree:
>
> ```bash
> git stash list && git diff --stat origin/main   # must be EMPTY before you measure
> rm -f tsconfig.tsbuildinfo
> npx tsc --noEmit 2>/dev/null | grep "error TS" | sed 's/(\([0-9]*\),[0-9]*)/(/' | sort > /tmp/before.txt
> # ...make changes, then repeat into /tmp/after.txt...
> diff /tmp/before.txt /tmp/after.txt            # only deletions are acceptable
> ```
>
> Strip the line numbers as shown, or your own edits will make unchanged errors look like
> both an addition and a removal. **As of 2026-10-23 the baseline is 11 errors in 4 files**
> (`app/api/chat/route.ts`, `app/api/combat/route.ts`, `lib/camp-haul-route.test.ts`,
> `lib/repair.test.ts`). When that reaches zero, delete this note and
> make the gate a plain `exit 0`.

> **`pnpm lint` does not work.** The script is `eslint .` but no ESLint config exists in
> the repo. The `eslint-disable-next-line` comments in source are vestigial.

> **Tests: `node scripts/playtest/run.mjs`** runs the unit tests and the two-screen browser tests in
> `scripts/one-world/`, gives each a verdict and ranks what to fix (`--only fight,pen` for a few of them;
> a full run takes about ten minutes). CI runs only `tsc`, so nothing else tells you a change broke one of
> these. Some were already red on `main` on 2027-01-01, and at least one of those is a test that did not keep up
> with the game: run the same test on `main` before blaming your change or the game.

---

## 2. Repository map

### Pages (`app/`)

| Route | File | What it is |
|---|---|---|
| `/` | `app/page.tsx` (1078 L) | The player dashboard. Three columns, `DiceProvider` wrapper, all Supabase fetches + realtime channels, claim-link flow. |
| `/join` | `app/join/page.tsx` | The access-code gate + character picker. A valid player code shows a card (portrait/class/level) with Enter / Create / Import paths; a forge code shows Create / Import; the DM code skips the picker entirely. Nothing hits localStorage until a path is chosen. |
| `/forge` | `app/forge/page.tsx` | Character Forge importer — paste `aop-character-v1` JSON; POSTs `/api/forge/import`, returns a claim link + three-word code. Quick build is retired (it produced incomplete sheets). |
| `/forge/builder` | `app/forge/builder/page.tsx` | The Character Forge 2014 builder embedded same-origin (iframe of `public/forge2014.html`, an exact copy of `docs/design/CharacterForge_2014Edition.html` — regenerate with `cp` if the source changes). Lists this browser's saved builds (`aop_forge2014_v1`); "Add to campaign" calls the iframe's own `exportPayload()`/`migrateChar()` (window-scoped function declarations) and POSTs `/api/forge/import`. |
| `/battle` | *(retired)* | The 3D battle board (`components/tactical/combat-board-3d.tsx`) was retired 2026-10-23 (Sam: "We are done with the 3d battle board"). `/battle` redirects to `/velkynvelve` in `next.config.mjs`; fights happen on the pixel map. The board-only modules went with it; the rest of `components/tactical/` is still used elsewhere. Recover from git history if ever needed. |
| `/cinematics` | `app/cinematics/page.tsx` | The DM's film catalogue on its own page (Sam, 2026-11-12: "an easier way to get to my cinematics"): the DM Assets Cinematics tab, full width, bookmarkable, linked from the DM's map header. Reading is open; every write re-checks the DM code. |
| `/shotlist` | `app/shotlist/page.tsx` | Layer 4 view: cinematic beat timeline over `session_beats`, realtime. |
| `/music-upload` | `app/music-upload/page.tsx` | Bulk audio upload into 12 mood categories. |
| `/admin` | `app/admin/page.tsx` | Tabbed CMS over 8 tables. `force-dynamic`. |
| `/admin/npc-assets` | `app/admin/npc-assets/page.tsx` | NPC canon-asset manager (face / idle / talking media, voice, conditions). |

`app/layout.tsx` hardcodes `<html className="dark">`, loads Cinzel (`--font-serif`) and
Crimson Text (`--font-sans`), mounts `SupabaseStatus` + Vercel Analytics.

### API routes (`app/api/**/route.ts`)

| Route | Does | Service | Service-role? |
|---|---|---|---|
| `chat/route.ts` **(2066 L — the game engine)** | The Malachar DM turn: resolve speaker → build world context → call Claude → parse inline tags out of the prose → write game state. | Anthropic direct (`claude-sonnet-4-6` narration, `claude-haiku-4-5` secondary); fal `flux/schnell` for NPC/location art | only at the claim-token check |
| `forge/import/route.ts` | Validates `aop-character-v1` against column whitelists, inserts `characters` + `inventory_items`, issues a three-word `claim_code` into `character_secrets`, returns claim URL + `claimCode`, 409-warns on duplicates. | Supabase | yes |
| `verify-claim/route.ts` | Verifies `(characterId, claim_token)`; never echoes the token. | Supabase | yes |
| `inventory/transfer/route.ts` | Moves `environment_inventory` → a character's `inventory_items`. | Supabase | no |
| `ground-items/route.ts` | Items on the floor of the battle map (`vtt_ground_items`). GET lists the piles on the active board; POST `pickup` moves one into a character's `inventory_items` (must be within one square; on their turn if a fight is on, first pickup free, second costs the action per SRD "Interacting with Objects"); POST `drop` sets an inventory row down on the character's square. Everything on the floor resolves against `items` — nothing invented. | Supabase | yes |
| `lich-personality/route.ts` | GET/PUT the single personality-dial row. | Supabase | no |
| `tts/route.ts` | Malachar/player TTS. Voice IDs hardcoded, `eleven_multilingual_v2`. | ElevenLabs | no |
| `npc-tts/route.ts` | Per-NPC TTS; resolves voice via `lib/tts.ts`, persists the resolved id back. | ElevenLabs | yes |
| `npc-face/route.ts` | Canon face → `faces/<slug>.png` (overwrite); sets `face_url` on **every** row with that name. | Vercel Blob | yes |
| `npc-video/route.ts` | Same for idle/talking loops, 50 MB cap. | Vercel Blob | yes |
| `upload/route.ts`, `upload/delete/route.ts`, `file/route.ts` | Private blob upload/delete + the streaming proxy. This is why image URLs look like `/api/file?pathname=…`. | Vercel Blob | no |
| `music/route.ts`, `music/upload/route.ts` | Track listing / upload. | Vercel Blob | no |
| `generate-item-icon/route.ts` | 256×256 item icon via `gemini-3.1-flash-image-preview` through the Vercel AI Gateway. | AI Gateway + Blob | no |
| `world-ai/chat/route.ts` | Streaming World-AI assistant with an `updateEnvironment` zod tool (upsert on `name`). | Anthropic via AI Gateway | yes (in the tool) |
| `world-ai/claude/route.ts` | Bare fallback stream. | AI Gateway | no |
| `world-ai/malachar/session/route.ts`<br>`…/[sessionId]/message/route.ts`<br>`…/[sessionId]/stream/route.ts` | Anthropic **Managed Agents** beta (`anthropic-beta: managed-agents-2026-04-01`): create session, post message with world context prepended, proxy the SSE stream so the key never reaches the browser. | Anthropic direct | no |

### The inline tag protocol

Malachar emits tags inside his prose; `app/api/chat/route.ts` parses them out and writes
state. **This is the core mechanism of the app.** Do not change the syntax without
updating both the system prompt and the parser.

```
[DAMAGE:  [HEAL:  [ITEM_ADD:  [ITEM_AWARD:  [ITEM_REMOVE:
[CONDITION_ADD:  [CONDITION_REMOVE:
[NPC_ENCOUNTER:  [NPC_DAMAGE:  [NPC_LEAVE:  [NPC_MOVE:  [NPC_WANTS_WORD:  [NPC_IMAGE:
[LOCATION_IMAGE:  [UPDATE_LOCATION:
[TIME:  [STORY_ADVANCE  [CINEMATIC:
```

`[CINEMATIC: <cue>]` is the one tag with a **closed** vocabulary. `app/api/chat/route.ts`
queries `cinematic_clips` for the action states that have film at the party's current
location, injects them into the prompt as a whitelist, and discards any cue that is not on
it — so Malachar cannot invent a cue. The cue name alone crosses to the client (via
`lib/cinematic-cue.ts`); resolution, the once-per-character rule and solo-vs-party scope
stay in `/api/cinematics`.

**A film's trigger lives on its `cinematic_clips` row** (Sam, 2026-11-10): `moment` (one sentence — when it
fires; Malachar reads it beside the cue name), `fired_by` (`malachar` / `engine` / `map` / `look` / `system` /
`dm`), `plate` (a `party_situation.sub_location` slug, null = anywhere in the scene) and `retired`. "Awaiting
film" is not stored — it is `video_url is null`. `lib/cinematic-doors.ts` builds Malachar's list from those
columns; a cue the rules engine or the map fires itself is never offered to him, whatever the row says. A new
film needs a `moment`, or Malachar is back to guessing from the name.

`lib/tts.ts` `sanitizeForTTS()` strips these before speech. If you add a tag, add it there too.

### Components (`components/`)

**Shared primitives — change these once, everything follows:**

- `components/ui/fantasy-panel.tsx` — the gold-bracket ornate frame. **Every dashboard
  panel renders through it.**
- `components/dice/dice-provider.tsx` (462 L) — the *single* 3D dice engine
  (`@3d-dice/dice-box`) + cinematic overlay, mounted once. Exposes `useDice()`,
  `describeRoll()`, `parseDamage()`.
- `components/ui/fantasy-icons.tsx` — hand-written SVG icon set.
- `components/ui/floating-window.tsx` — modal shell for expanded sheet/inventory.
- `lib/utils.ts` `cn()` — clsx + tailwind-merge.

**`components/dashboard/`** — `left-column.tsx` (scene, interactive log, dialogue input,
TTS), `center-column.tsx` (1266 L: actions/spells/resources, NPC cards, speaker
segmentation), `right-column.tsx` (913 L: sheet, equipment, XP, rollable stats),
`panels/*` (attacks-spellcasting, character-status, detailed-stats, equipment-slots,
proficiencies), `party-status.tsx`, `basic-inventory.tsx`, `top-nav.tsx`,
`status-bar.tsx`, `dice-roller.tsx` (UI only), `dynamic-music.tsx`, `xp-tracker.tsx`,
`reactions-panel.tsx`.

**`components/world-ai/`** — `world-ai-panel.tsx` (chat/map/lore), `personality-dials.tsx`,
`dice-modal.tsx`.
**`components/admin/`** — one CRUD panel per table + `bestiary-autopopulate.tsx`, `image-uploader.tsx`.
**`components/conditions/`** — `condition-badges.tsx`, `conditions-editor.tsx`.
**`components/ui/`** — ~60 stock shadcn/ui "new-york" components. Untouched except the fantasy files above.

### `lib/`

| File | Purpose |
|---|---|
| `lib/supabase/client.ts` | Browser client. **Falls back to a chainable no-op stub** returning `{data: [], error: null}` when env vars are missing. |
| `lib/supabase/server.ts` | Cookie-bound server client for route handlers. |
| `lib/supabase/admin.ts` | `createAdminClient()` — service role. Throws if creds missing. **This is the live one.** |
| `lib/supabase.ts`, `lib/supabase-admin.ts` | **Legacy singletons.** Do not use in new code. |
| `lib/game-data.ts` | XP thresholds, class action/spell tables, `CANONICAL_START_LOCATION`, seed fallbacks. |
| `lib/conditions.ts` | Condition vocabulary, canonicalization, colour map. Stored as jsonb `string[]`. |
| `lib/character-visual-state.ts` | HP + conditions → `downed / restrained / poisoned / injured / idle` and the CSS filter. Single source for portrait effects. |
| `lib/sprite-token.ts` | Pixel-art battle tokens (HD-2D). A `vtt_tokens.model_url` / `bestiary.model_url` ending in `.json` is a sprite manifest: 8 facings × idle/walk/attack/cast/hurt/dead, lit, shadowed, picked from facing vs camera. Assets live in `public/sprites/<slug>/`, built from a PixelLab character by `scripts/sprites/build-sprite.py`. No DB migration — it rides the existing `model_url`. |
| `lib/bestiary-match.ts` | Fuzzy name matching + stat diff/patch for admin bestiary autopopulate. |
| `lib/tts.ts` | `sanitizeForTTS` + `resolveVoice` against curated ElevenLabs voices. |
| `lib/music-library.ts` | Static track catalog with moods. |
| `lib/data/spells.json` | ~377 KB spell dataset consumed by the chat route. |
| `lib/types/database.ts` | Hand-written row interfaces. **Not generated from Supabase** — keep in sync manually. |
| `lib/hooks/use-lich.ts` | `sendMessage(text, characterId, claimToken)` → `/api/chat`. |
| `lib/hooks/use-panel-assets.ts` | `dashboard_assets` override layer per panel. |
| `lib/hooks/use-telemetry.ts` | Writes `session_telemetry` (feeds the external Gemini DM integration). |
| `lib/world-ai/campaigns.ts` | `CAMPAIGNS` — system prompts, maps, lore, quick actions, scavenge tables, NPC stat helpers. |
| `lib/world-ai/world-context.ts` | `buildWorldContext` / `formatWorldContextForAI` — assembles the whole prompt. |
| `lib/world-ai/book-retrieval.ts` | RAG over the campaign book via the `ask-world` edge function. **See §4.** |
| `lib/world-ai/dice.ts` | Separate pure roller used only by the World AI panel. |
| `lib/world-ai/use-malachar.ts` | Client hook for the Managed-Agents session/message/SSE routes. |

---

## 3. Data model

**The core schema has no migration in this repo.** Tables were created through the
Supabase UI / v0. You **cannot** recreate this database from the repo, and
`migrations/*.sql` **do not run on deploy** — they are pasted into the Supabase SQL Editor
by hand.

What is in-repo: `supabase/migrations/20250528000000_lich_personality.sql` (creates the
dial table, RLS on with permissive policies), `migrations/shared_npc_encounters.sql`
(partial unique index — one active encounter per creature name, globally),
`migrations/seed_bestiary_act1.sql` (15 Act-1 creatures).

**Tables the code touches:** `characters`, `inventory_items`, `equipment_items`,
`environment_inventory`, `environments`, `npc_encounters`, `dialogue`, `items`,
`bestiary`, `abilities`, `actions`, `dashboard_assets`, `lich_personality`, `sessions`,
`session_beats`, `session_telemetry`, `campaign_saves`, plus `campaign_books` /
`campaign_chunks` (Layer 1 retrieval, service-role only).

Worth knowing:

- **`characters`** — full 5e block (`hp_current/hp_max`, `ac`, ability scores + modifiers,
  `proficiency_bonus`), `is_player`, `character_type: 'player'|'npc'|'monster'`,
  `conditions` jsonb array, `claim_token` (never readable by anon), and a large `sheet_*`
  family (`sheet_species`, `sheet_background`, `sheet_hit_dice`, `sheet_save_proficiencies`,
  `sheet_attacks`, `sheet_spellcasting`, `sheet_currency`, `sheet_backstory`,
  `sheet_appearance`, …) whitelisted in `app/api/forge/import/route.ts`.
- **`npc_encounters`** — canon identity is keyed by **name, not id**: `portrait_url`,
  `face_url`, `voice_id`, `voice_description`, `idle_url`, `talking_url`, `conditions`,
  `is_active`, `ac/hp/cr/xp`.
- **`items`** — the canonical catalog, 32 rows (19 Out of the Abyss, 13 imported from
  Sam's registry with serials like `WPN-VR-000001`). RLS on, public read / server write.
  `inventory_items.item_id` FK, nullable. Awards resolve name → alias → fuzzy against this.
- **`sessions.active_character_id`** — the DM "spotlight" pointer only. It is **not** who is
  speaking; see §5.

### Realtime

Supabase Postgres Changes only — no polling, no broadcast, no presence. Channels in
`app/page.tsx`:

| Channel | Table | Purpose |
|---|---|---|
| `dialogue-changes` | `dialogue` (INSERT) | New lines, deduped by id against optimistic entries |
| `environment-changes` | `environments` (`*`) | Party moved |
| `npc-encounters-shared` | `npc_encounters` (`*`) | Shared world state — NPC HP change on one browser updates all |
| `inventory-${characterId}` | `inventory_items`, filtered | Live item awards |
| `equipment-${characterId}` | `equipment_items`, filtered | Live equip changes |

`/shotlist` adds `shotlist-beats-${sessionId}` on `session_beats`.

Realtime only works if the table is in the `supabase_realtime` publication — **nothing in
the repo does that**, it is dashboard configuration.

---

## 4. Layer 1 — grounded retrieval (do not break this)

Malachar's Out of the Abyss knowledge used to be one ~15-line hardcoded prompt string, so
everything past Velkynvelve was improvised and presented as canon. Supabase now holds the
guide as **89 embedded passages across all 17 chapters** (`campaign_books`,
`campaign_chunks`, `vector(384)`, HNSW cosine, service-role only). Edge functions: `embed`
(gte-small, free, 384 dims), `ingest-book` (**batch size must be ≤ 3** or you hit
`WORKER_RESOURCE_LIMIT`), `ask-world` (retrieve → optionally generate).

**Two things that will silently produce confidently wrong output if you touch them:**

1. **Scene anchoring.** `lib/world-ai/book-retrieval.ts` sends `anchor_to_scene: true`
   plus the act label and resolved location. Measured on the live endpoint: a raw player
   message lands in the right chapter **1 time in 7**; anchored, **7 in 7**. "I try to slip
   out of the manacles" alone retrieves chapters 2 and 10 while the party is standing in
   the Velkynvelve slave pen. **Do not remove the anchoring.**
2. **The similarity thresholds.** gte-small compresses cosine similarity into a narrow high
   band — *unrelated text still scores ~0.76*. A fixed threshold is useless. `ask-world`
   uses `FLOOR 0.74` (hard reject), `STRONG 0.82` (the book genuinely covers it),
   `SPREAD 0.06` (keep only hits within this of the top). Measured: real questions
   0.84–0.90, nonsense 0.769, off-domain 0 hits.

Retrieval is **best-effort by contract**: 6 s timeout, returns empty on any failure, never
blocks a turn. Keep it that way.

**Malachar must never cite pages, chapters, or "the book" to players.** The DM dashboard
cites sources because Sam reads it behind the screen. Malachar citing them breaks the
fiction. The rule lives in `formatBookPassages`.

The personality dials (`lich_personality`: snark / cruelty / crassness 0–10, plus
`swearing`, `fourth_wall`, `roast_target`) feed `formatPersonality()` — they are dials on
**delivery, never on facts**. A cruel Malachar is still an accurate one.

---

## 5. Ownership, claims, and the "one global seat" rule

Per-browser identity is **not** in the database.

- Each browser stores its character in `localStorage` under `aop_character_id`.
- A claim link `/?c=<characterId>&k=<claimToken>` is verified through `/api/verify-claim`
  (service-role), then locks the selection and hides the character picker.
- `/api/chat` **re-verifies the claim token on every message** before accepting speaker
  attribution.
- **The player pass (2026-11-23, `lib/player-pass.ts`).** The same pair is ALSO kept in an httpOnly
  cookie `aop_player` set by `/api/player-pass` after a server-side check, because Safari deletes a site's
  localStorage after seven days without a visit. `components/player-pass.tsx` (mounted in the layout) keeps
  the two in step by watching the keys: a chosen hero is saved, a hero cleared on purpose is forgotten, and a
  browser that lost both its keys and the `aop_pass_mirror` key gets its hero back with one reload. Pages
  still read and write the localStorage keys exactly as before — do not read the cookie from page code.
- **One game tab per browser (`lib/one-tab.ts`).** The newest game tab wins; others dim behind "Play here".
- **Stale tabs (2026-11-23, `lib/safe-reload.ts`).** `BuildWatch` reloads a tab running an old build by itself, once
  per new build, only on a page between scenes (`/intro`, `/table`, `/join`, `/choose`, `/t/<code>`) and never while
  someone is typing; everywhere else it shows the notice. Do not add a page with unsaved local work to that list.
- **Repair this device (`lib/repair-device.ts`, Settings on the title).** Forgets this site's browser storage except
  `REPAIR_KEEPS` (the hero pair, the pass mirror, the DM key, settings, Forge drafts, and what the device has already seen: films, the intro, the Pit) and reloads clean.
  A new localStorage key that holds something a player would hate to lose belongs in `REPAIR_KEEPS`.
- **Every message and every mutation must carry its own `characterId`.** Never fall back to
  `sessions.active_character_id` to decide who acted — that is the "one global seat" bug,
  where whatever one player did got attributed to whoever the DM last spotlighted.

---

## 6. Environment variables

| Variable | Used by |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | all Supabase clients, `book-retrieval.ts` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | browser/server clients, `book-retrieval.ts` |
| `SUPABASE_SERVICE_ROLE_KEY` | `lib/supabase/admin.ts` |
| `ANTHROPIC_API_KEY` | `app/api/chat/route.ts`, all three `world-ai/malachar/*` routes |
| `ANTHROPIC_AGENT_ID` | `world-ai/malachar/session/route.ts` (falls back to a hardcoded id) |
| `ANTHROPIC_ENVIRONMENT_ID` | `world-ai/malachar/session/route.ts` — **hard-required**, 500s without it |
| `ELEVENLABS_API_KEY` | `api/tts`, `api/npc-tts` |
| `FAL_KEY` | `app/api/chat/route.ts` (warns at module load if unset) |
| `BLOB_READ_WRITE_TOKEN` | never referenced explicitly; `@vercel/blob` picks it up |

`.env.local.example` documents only the three Supabase vars. Real secrets live in Vercel →
Settings → Environment Variables, never in the repo.

**Three separate paths to Anthropic** — changing one changes nothing about the others:
direct SDK with `ANTHROPIC_API_KEY` (`/api/chat` — deliberate; the Vercel AI Gateway 403s
on Anthropic models on the free tier), bare model strings through the AI Gateway
(`/api/world-ai/chat`, `/api/world-ai/claude`), and the Managed Agents beta REST API
(`/api/world-ai/malachar/*`).

---

## 7. Conventions

- **Which D&D rules this campaign runs on (Sam's ruling, 2026-10-30)**: **SRD 5.2.1 is
  canon.** Fall back to **SRD 5.1** as the default only where 5.2.1 is unclear or is not
  available to the session. Note the practical catch: only 5.1 is ingested into
  `campaign_chunks`, so a 5.2.1 rule cannot be quoted or checked from a session — ingesting
  5.2.1 is open work. Where the two differ and it matters, say so in the PR rather than
  quietly picking one.
- **Retrying an ability check (Sam's ruling, 2026-10-30)**: there is no blanket "one
  attempt" rule in 5e — the DMG leaves it to the DM, and the test is whether a retry could
  produce a different outcome. For a **knowledge** check (identifying a sigil, a creature, a
  spell) it cannot, so it is **one attempt per hero**, and a long rest does NOT reopen it:
  "long rest doesn't teach you arcane". It reopens only when the READER changes — new
  proficiency, expertise, or a special skill. What the game stores is therefore the hero's
  standing at the time of the attempt, not a bare "tried" flag. Another hero trying, the
  **Help** action (advantage) and **Guidance** are the sanctioned ways to improve the odds;
  none of them is a reroll.

- **Path alias** `@/*` → repo root (`tsconfig.json`). shadcn "new-york", lucide icons.
- **Styling**: `FantasyPanel` + raw Tailwind. Palette literals (`bg-[#0a0908]`, `amber-*`,
  `stone-*`) rather than shadcn tokens in the game UI. Dark mode is forced —
  `next-themes` is installed but `ThemeProvider` is never mounted.
- **`app/globals.css` is live. `styles/globals.css` is a stale light-theme duplicate that
  nothing imports** — editing it does nothing.
- **Supabase query discipline**: `.limit(1)` / `.maybeSingle()`, never a bare `.single()`
  on an unfiltered query. See §8.
- **Portrait rule, non-negotiable**: character and NPC art is **never cropped through the
  head**. `object-fit: contain` for framed portraits; where a cover crop is unavoidable
  (circular avatars) anchor with `object-position: center 10–18%`. Everywhere art renders.
- **Voice size rule (Sam's ruling, 2026-10-09)**: a creature's voice follows its body.
  Gnomes (deep gnomes included) are small, with shorter vocal tracts, so they sound
  high and childlike even as adults: "that's just physics and audio mechanics". When
  choosing or designing a voice for a small creature, ask for a small, childlike voice
  first and the personality second. Canon voices live in `NAMED_NPC_VOICES`
  (`lib/tts.ts`) and must match `npc_encounters.voice_id`, which wins at runtime.
- **Rapport spores rule (Sam's ruling, 2026-10-12)**: a myconid (Stool) "doesn't actually
  talk, spores get released and you should be able to hear them in your mind. It might sound
  like an altered version of your own voice, ethereal, and like that voice heard in a cave."
  So a myconid line is rendered in the LISTENER's saved voice (`characters.voice_id`), never
  the row's, marked `audio/mpeg; profile=rapport` by `/api/npc-tts`, and played through
  `lib/rapport-voice.ts` (dashboard) / the same chain in the map. On the map it is a thought
  bubble, not speech. `lib/rapport.ts` holds the test and the mark.
- **Kuo-toa throat (Sam's ruling, 2026-10-13)**: kuo-toa "are fish people and should sound
  nothing like a human." Shuushar's lines keep the row's voice but are marked
  `audio/mpeg; profile=croak` and played through `croakChain` (`lib/rapport-voice.ts`, setting B
  of three auditioned): deeper and slower, a gurgle, a throat flutter, a hollow resonance.
  Same chain in the map. The row's voice should be the designed kuo-toa voice
  `Uzt8OVGqinnV0TMbbk28` (`NAMED_NPC_VOICES` has it; the row carried a stock narrator until Sam's SQL).
- **Sprite height rule (Sam's ruling)**: a battle sprite's `ppu` (pixels per 5-ft square)
  is set so the figure stands at its real height, measured from the drawn figure in its
  `idle` sheet (`ppu = figure_px × 5 / feet`), never left at the default. Humans (and
  half-elves) 5.5–6.5 ft, default 5.9 ft; a height on the character sheet
  (`sheet_appearance.height`) wins. Elves (drow included) 6 ft, except Ilvara Mizzrym 6.4 ft (Sam, 9/27: "a little taller and regal"). Dwarves (duergar included)
  4–4.5 ft, default 4.3 ft. Halflings just above gnomes: Freía 3.8 ft (Sam, 9/27: halflings 15% larger), deep gnome 3.0 ft.
  Orcs 7.5 ft (Sam, 9/26: "orcs need to be about 15% taller" — Ront went 6.5 → 7.5; above the
  book's 6–7 ft, a ruling not a lookup).
  Creatures without a stated height stand at their 5e size: Tiny ~2 ft, Small ~3–3.5 ft,
  Large ~9–10 ft (wide ones measured across, to fill their 10-ft space); the ancient deep
  dragon is 40 ft across. `scripts/sprites/underdark-roster.json` holds every monster's
  target.
- **Item art**: the inventory uses the uploaded `icon_url` when present, otherwise a neutral
  framed glyph tile. The battle board draws `items.pixel_icon_url` (48px pixel art in
  `public/item-pixels/<slug>.png`) for items lying on the floor, falling back to the 3D
  proxy.
  **The art rule is about supervision, not about AI** (Sam, 2026-09-30: "I just didn't want
  malachar generating things without my supervision"). Nothing is generated live at runtime
  without Sam: no game code, route or Malachar turn creates art on its own. Art made at
  build time by a session is fine, painted inventory art included, **but every image goes
  to Sam for approval before it is cut out, uploaded or attached to an item row.** The
  alchemy bench art went this way (review page with approve/redo, 2026-09-30). The fal
  NPC/location images in `app/api/chat/route.ts` predate this rule and do generate at
  runtime; routing them through approval is open work, not a precedent.
  **The two styles stay split — that is the decision, not a gap** (Sam, 2026-09-27, asked
  directly). Painted art in the bag, pixel art on the floor. Do not "converge" them.
- **Item pixel scale ladder (Sam's ruling, 2026-09-27)**: board icons are sized against
  each other, not each drawn to fill the canvas. Pixel density is held CONSTANT and only
  the canvas changes, so a dagger is literally fewer pixels than a spear; each icon is
  generated at its own canvas size and padded to 48x48, so the renderer still draws one
  quad per item. Measured extents: gold-coin 16, dart 20, dagger 23, shortsword 28,
  battleaxe 32, pike 46, spear 47. Ammunition and thrown weapons 16-24, knives 24,
  one-handed 32, two-handed and long blades 40, polearms/staves/bows 48 corner-to-corner.
  A new weapon icon that fills the canvas is a bug — the first pass drew darts as long as
  pikes. PixelLab canvases must be multiples of 4, and a style reference must be <= the
  target canvas (crop an existing icon, never downscale one).
- **World events (Sam's ruling, 2026-11-20: "all events should be world events")**: a scene on the painted map
  is played by ONE screen and shown on every other screen on that plate. Phase 1 (built): outside a fight, the
  screen that triggers a scene is its authority and the rest watch it over One Fight's own lane (same tables, same
  route, `RELAY_FNS` / `RELAY_ARRAYS` in `scripts/velkynvelve-walk/template.html`). A scene's `walk_fights` row
  carries its plate as `scene:<plate>`, so there is no migration; a fight outranks a scene (`lib/walk-fight.ts`
  `openDecision`). To share a new scene: `await sceneBegin("<name>", () => <still going>)` at its trigger and stop
  if it resolves false (another screen's scene is being shown here instead); anything it does that is not on the
  relay lists goes through `sceneDo()`. Only the authority rolls dice or calls the server. A watching screen is
  flagged `FIGHT.watch` (never `FIGHT.mirror`, which means "showing a fight" and takes the bag and the menu away)
  and is not put into dialog mode. `mapFilm` / `playFilm` cues reach every screen on the plate. The 2026-10-26 voice
  ruling holds: pass `to: <hero>` on a voiced `bark` so only that hero's screen and the DM's hear it. Run
  `node scripts/one-world/world-events-test.mjs` and `one-fight-test.mjs` before merging any change to either.
  Covered so far: the pen gate (warning, volley, drop, drag, Liana), the escort's volleys on a work detail, the body
  carried out of the pen, and every film cue. Phases 2 and 3 are separate PRs.
- **Don't build empty pages.** A nav item with an honest "soon" badge beats a dead page.

---

## 8. Landmines — read before refactoring

`app/api/chat/route.ts` carries comments documenting production bugs already fixed. They
are load-bearing:

1. **"never use an unfiltered `.single()` here"** — 12 characters in prod made
   `.eq("is_player", true).single()` throw, silently skipping the entire item-award block.
2. **The Jimjar bug** — `fetchNpcCanonByName` exists so a re-encountered NPC never gets a
   re-synthesized face or voice. Canon is keyed by **name across all rows**, not by id.
3. **The "every NPC has 75 HP" bug** — `resolveNpcStats` has a strict priority chain
   (bestiary → campaign stat block → CR-appropriate improvised, flagged) with **no silent
   default**.
4. **The "one global seat" bug** — see §5.

Other things that will bite you:

- **Two of several things.** `lib/supabase.ts` + `lib/supabase-admin.ts` (legacy) vs
  `lib/supabase/{client,server,admin}.ts` (live). `hooks/use-mobile.ts` + `use-toast.ts`
  vs the `components/ui/` copies. `app/globals.css` (live) vs `styles/globals.css` (dead).
  `sanitizeForTTS` exists in `lib/tts.ts` **and** inline in `left-column.tsx`. Pick the live one.
- **Two dice paths.** `dice-provider.tsx` is declared the single source of truth, but
  `components/world-ai/dice-modal.tsx` still rolls independently via `lib/world-ai/dice.ts`.
- **`dialogue` vs `dialogues`.** Both names appear in `.from(…)` calls
  (`components/admin/dialogue-panel.tsx` uses `dialogues`; `app/page.tsx` and `/api/chat`
  use `dialogue`). Verify against the live DB before touching either.
- **The Supabase client degrades silently.** Missing env vars → every query resolves
  `{data: [], error: null}` and channels are inert. The UI renders fine and looks *empty*
  rather than erroring. Check the `SupabaseStatus` badge before debugging "no data".
- **Private blobs** are served through `/api/file?pathname=…`. NPC face/video uploads use
  deterministic overwrite paths, so a re-upload replaces the canon asset for **every** row
  with that NPC's name.
- **Hardcoded values**: ElevenLabs voice IDs in `api/tts/route.ts`, the default agent id in
  `malachar/session/route.ts`, the Supabase project URL in `docs/GEMINI_DM_INTEGRATION.md`,
  and player names (`sam|kenta|fifi|scott`) baked into the `lich_personality.roast_target`
  CHECK constraint.
- **`SPELL_INTEGRATION_STATUS.md` is stale** — it claims the spell library is an empty
  placeholder. `lib/data/spells.json` is populated (~377 KB).
- **Biggest / most fragile files**: `app/api/chat/route.ts` (2066), `center-column.tsx`
  (1266), `app/page.tsx` (1078), `right-column.tsx` (913).
- **Test copies are silent; never turn the sound on** (Sam, 2026-10-22: "test previews
  shouldn't have any sound unless I'm actively the one checking them out"). Three sessions
  each served a local copy of the painted map and clicked around in it; the map unlocks its
  audio on any click, so Sam heard three fights start at once in games nobody was playing.
  `public/test-copy-silence.js` now mutes every page off `*.playacartagena.com` and shows a
  "Test copy · sound off" pill. **Never click that pill** — it is Sam's switch. Every static
  page that makes sound loads it as the FIRST script in `<head>` (`/test-copy-silence.js`); a
  new static page that plays audio must do the same. React pages get it from `app/layout.tsx`
  (`<Script strategy="beforeInteractive">`) — until 2026-10-26 they did not, which is how a
  preview of `/intro` played its score out loud. Close your preview tab when you are done.
- **A hidden page is silent, live site included** (Sam, 2026-10-26, after the intro score kept
  playing from a window he could not find). The same script pauses every film, song and voice
  and suspends Web Audio when a tab is hidden, and resumes them when it is shown; sound that
  tries to start while hidden waits. It also catches `autoPlay` media and page code setting
  `muted = false`, both of which the first version let through.
- **A page nobody is using is silent, live site included** (Sam, 2026-11-20: "What happened to not
  playing music if the active tab is not maximized and in use" — the live game was playing from the
  Claude app's browser pane while he typed in the chat beside it; on screen, so the hidden rule never
  fired). Rule 3 in the same script: a page that is visible but does not have the keyboard
  (`document.hasFocus()` on the TOP page, so a framed map or Pit follows the page around it) is
  **muted, not paused** — media elements get `muted = true`, every AudioContext's master gain goes to
  0 — so the game keeps running in step with the table and is heard again on the next click into it.
  Sam chose "everywhere" over "Claude pane only", knowing that with two game windows open only the
  one last clicked is heard. Half a second of grace before it mutes; none when it un-mutes. On the
  live site it only un-mutes what it muted itself, never a `muted` the page set (the Music-off
  switch). Do not "fix" a silent unfocused window; that is the rule. The Pit
  (`public/pit-arena/index.html`) had shipped without the script at all; `lib/sound-rules.test.ts`
  now fails if any static page that makes sound forgets it.

---

## 9. Current state

`main` @ `6555f21`. Feature branch **`claude/dice-forge-round1` @ `d40f0bc`** — shipped to
a Vercel preview, **not yet merged**.

**Round 1 — dice, forge, living portraits**
- One dice roller, one truth: the 3D engine lifted into `components/dice/dice-provider.tsx`
  (queue, promise API, cinematic overlay mounted once). Tray is UI-only. No sheet-local RNG.
- Rollable sheet: ability checks, saves, skills (expertise doubles proficiency), initiative,
  weapon attacks (attack → damage, dice doubled on nat 20), spell attacks. Save-DC spells
  show the DC only.
- Roll flow: checks → 🎲 line into shared `dialogue` (realtime, all browsers); attacks →
  also to `/api/chat` as that character (claim token honoured). **Malachar narrates the
  exact totals and never re-rolls.**
- `/forge`: import `aop-character-v1` JSON or quick-build.
- Portrait effects via `lib/character-visual-state.ts` (poisoned tint, injured vignette —
  reduced-motion safe, downed greyscale).

**Round 2 — v3.0 restyle** (target: `docs/design/Dashboard_Player_Version3.0.png`)
- `FantasyPanel` rebuilt: gold-bronze rule, filigree corner brackets, centred small-caps
  serif titles. Every panel inherits it.
- `TopNav` (Forge is real, the rest are badged), `StatusBar` (live last-saved clock,
  Auto-Save, DM Mode, Export Campaign).
- Left: Current Environment + Interactive Log with All/Narration/Dialogue/Combat/System
  filters, speaker colours, quick replies, Roll for Initiative.
- Right: ability boxes + saving throws (both roll through the shared roller),
  Senses/Skills, View Full Character Sheet, `BasicInventory` with weight/capacity, filters,
  coin purse.

### Open work

- **Merge `claude/dice-forge-round1` to main** — that is what goes live on
  `ashes.playacartagena.com`.
- NPC/DM window: disposition + attitude + speaking meter in the centre-column header;
  "View NPC Sheet".
- Per-section routes for Journal / Quests / Maps / NPCs / Lore — currently all open the
  World AI panel.
- `/forge` still uses its own styling, not the Character Forge 2014 look
  (`docs/design/CharacterForge_2014Edition.html`).
- **Item catalog wiring not yet applied**: `awardItem` should resolve the catalog first
  (name → alias → fuzzy), canonical name wins, insert carries `item_id`/slot/weight/value,
  slot badge suggested but **never auto-equip**, cursed items reveal nothing.
- **RLS on `sessions` and `session_beats` is DONE** (2026-10-08). This entry used to say
  RLS was disabled on both and that anon could "read or rewrite" them; measured against
  the live database, it had been enabled at some point and the claim was stale. Actual
  state now: `sessions` is anon SELECT only, `session_beats` is anon SELECT only. The one
  real hole was an anon INSERT policy on `session_beats` with a `with_check` of plain
  `true` — anyone holding the public key could forge a cinematic beat. Dropped in
  `migrations/session_beats_drop_anon_insert.sql`, together with the code change it
  required: `app/api/chat/route.ts` wrote its three beats through the cookie-bound ANON
  client, so dropping the policy alone would have broken them — silently, since those
  writes are best-effort and only `console.error`.
- **`dialogue` is the wide-open one now.** Its single policy is `ALL` for role `public`
  with `using true` / `with_check true`, so the anon key can UPDATE and DELETE every line
  in the log, not just append to it. The browser genuinely needs SELECT, INSERT and
  DELETE here (`app/page.tsx` deletes), so this cannot simply be dropped the way the
  session_beats one was — it needs narrowing to those three commands at minimum, and
  ideally a rule about whose lines may be removed. Not yet done.
- `ANTHROPIC_API_KEY` must be set in Supabase → Settings → Edge Functions → Secrets, or
  `ask-world` returns 503 (retrieval itself still works).
- `music_cues` is empty: items carry `music_theme` filenames that have no files yet.

---

## 10. Working agreement

- **Sam is a solo founder and not a programmer.** Explain what a change does and why in
  plain language. Don't hand back a diff and assume it reads itself.
- **Inspect the current code before changing it.** Preserve working behaviour — realtime
  channels, per-browser character selection, claim links, the chat route, TTS — unless a
  spec explicitly replaces it.
- **No new Supabase migrations without saying so out loud.** Migrations don't run on
  deploy; someone has to paste SQL into the dashboard, and that someone is Sam.
- **Never invent game data.** No fabricated stat blocks, no improvised loot, no NPC facts
  that aren't in the DB or the guide. If the source is silent, say so rather than filling
  the gap.
- **Verify before claiming done.** `npx tsc --noEmit` must report **no new errors against
  `main`'s baseline** (see the note in §1 — it does not exit 0 on `main`), and `pnpm build`
  must exit 0. The plan docs carry numbered post-deploy checklists — use them.
- Branch, push, and let Sam merge from GitHub's banner. Don't push to `main` unasked.
- **Every ask comes with a link (Sam's rule, 2026-10-25: "whenever you ask me to do something give
  me a link").** When a step is Sam's to do — paste SQL, merge a PR, approve a connector prompt, delete a
  branch, flip a setting — hand it over as a clickable link to the exact page, never just a name. The
  usual ones: the SQL Editor is
  `https://supabase.com/dashboard/project/ppadxmvvvxmnnejeaoer/sql/new`; a PR is
  `https://github.com/wolfhound0376/v0-ashes-of-prometheus/pull/<n>`; opening one from a pushed branch is
  `https://github.com/wolfhound0376/v0-ashes-of-prometheus/compare/main...<branch>?expand=1`; the branch
  list (for deletes) is `https://github.com/wolfhound0376/v0-ashes-of-prometheus/branches`; Vercel env vars
  are under the project's Settings → Environment Variables. A command is still fine (`git push origin
  --delete …`) but it rides alongside the link, not instead of it.

---

## 11. Lanes — how work reaches `main`

Sam runs several sessions at once and they cannot see each other. Every rule
below is here because something went wrong at least once, and the cost was
always the same: work done twice, or work lost.

**A lane is one branch, one worktree, one PR.** Name the worktree after the
branch — `C:\ashes-wt-<slug>` for `feat/<slug>` — so `git worktree list` is the
board. A directory whose name stops matching what is checked out in it will lie
to you a week later.

**Branch from a freshly fetched `origin/main`, never from local `main`.** Local
`main` is routinely a hundred commits behind and nothing warns you.

```bash
git fetch origin && git worktree add C:\ashes-wt-<slug> -b <slug> origin/main
```

**Three open lanes at most, and they must be file-disjoint.** Run the collision
check before the first edit, not after — once code exists, sunk cost starts
arguing about whether the overlap really matters.

```bash
node scripts/who-else.mjs <every file you intend to touch>
```

`app/page.tsx` is the repeat offender. If your change needs it, expect to
sequence behind someone.

**Push the moment the branch exists**, even as an empty commit. The collision
check only sees pushed branches. Until you push, you are invisible to every
other session and they are building on sand.

**A lane grows; it does not get a new name each time it grows.** Four branches
once turned out to be one job snapshotted at four points — three of them
ancestors of the fourth, with no unique commits at all. Proving that cost more
than the work did.

**Pushing is where an agent stops.** There is no `gh` CLI on the machine, so
agents cannot open or merge PRs. Say the branch name plainly when you hand it
over, or it joins the pile nobody can see.

### Finishing

**Opening a PR is not merging it.** Two PRs sat open while `main` stayed exactly
where it was, and everyone believed the work had shipped. `main` is the only
source of truth about what shipped — not the PR page, not a branch name, not a
previous session's summary.

```bash
git fetch origin && git log origin/main -1 --oneline
```

### Deleting a branch

The branch list lies in both directions. Squash-merged work still reads as
"ahead of main", so merged branches look unmerged forever; and a branch can
carry commits pushed *after* its PR merged, which are in no PR and in no `main`.

What settles it: GitHub keeps `refs/pull/<n>/head` permanently, even after the
branch is deleted.

```bash
git ls-remote origin 'refs/pull/<n>/head'
```

Equal to the branch tip → the work is recoverable forever, delete freely. Ahead
of the tip → something never reached a PR. **A branch that never had a PR has no
safety net at all; deleting it is permanent.** Three `v0/*` branches that looked
disposable turned out to hold a media manifest, a set of item-removal rules, and
an admin section, none of which had ever reached `main`.

### Closing out a lane (Sam's rule, 2026-09-30)

The section above says how to check. This says **when** — because nobody ever
did it, and on 2026-09-30 there were 13 branches on the remote, two of them
fully merged and sitting there for weeks.

**When a session's work has landed on `main`, the last thing the session does
is offer to delete its branch.** Not "the PR is open", not "the PR says
merged" — landed, verified against `main` itself. The offer is one
ready-to-paste command, and it is only made after the two checks below both
pass.

Do not delete the branch yourself. Sam deletes it. Agents verify and hand over.

**Check 1 — is every commit on `main`?**

```bash
git fetch origin main -q
SHA=$(git ls-remote origin "refs/heads/<branch>" | awk '{print $1}')
git merge-base --is-ancestor "$SHA" origin/main && echo "ON MAIN" || echo "not-ancestor"
git log --oneline origin/main.."$SHA"          # commits not on main — want zero
```

**`ON MAIN` with zero commits listed → done. Offer the delete.** Every commit
is in `main`'s own history, so there is nothing left to lose and no pull ref
to consult. Skip check 2 entirely.

Anything else — not an ancestor, or commits listed — means some work is not on
`main`. That is either a squash merge (normal; a squashed branch reads
"ahead of main" forever) or genuinely unmerged work. Check 2 tells them apart.
Never settle it from the PR page.

**Check 2 — only when check 1 did not clear it.**

You need the PR number; use the one this session handed over, or ask Sam. Do
not go hunting by scanning every `refs/pull/*`.

```bash
git ls-remote origin "refs/pull/<n>/head"      # compare against $SHA
```

| Result | Verdict |
|---|---|
| Pull ref **equals** the branch tip | Squash-merged. GitHub keeps `refs/pull/<n>/head` forever, so the work stays recoverable after deletion. **Offer the delete.** |
| Branch tip is **ahead of** the pull ref | Commits were pushed after the PR merged. They are in no PR and no `main`. **Do not offer.** Name the commits and ask what they are. |
| **No pull ref** | The branch never had a PR. No safety net; deletion is permanent and unrecoverable. **Do not offer.** |

The middle row is not hypothetical. On 2026-09-30 `claude/camp-poses` had
merged as PR #532 and then taken **one further commit**, in no PR and not on
`main`. A rule that deleted on "merged = yes" would have destroyed it.

Worked examples from that same day, which is how this check got corrected —
an earlier draft demanded a pull ref even for ancestors and so refused to
clear the two branches that were plainly safe:

| Branch | Check 1 | Verdict |
|---|---|---|
| `claude/inspiring-hawking-3s2hux` | ancestor, 0 ahead | **offer** — cleared outright |
| `v0/playadecartagena-3023-4e04bec4` | ancestor, 0 ahead | **offer** — cleared outright |
| `claude/camp-poses` | not ancestor, 1 ahead | **hold** — commit after PR #532 |
| `feat/journal-module` | not ancestor, 1 ahead | **hold** — needs its PR number |

**What the handover looks like** — only when both checks pass:

> Done and on `main` (verified: `<sha>` is an ancestor of `origin/main`; PR #N
> head matches the tip, so it stays recoverable). Branch is safe to delete:
>
> ```
> git push origin --delete <branch>
> ```

One command, with the evidence that earned it. No command when the checks
fail — say which check failed and what is unexplained instead. Silence is
better than a confident delete.

### The type gate

`tsc` does not exit 0 on `main` (see §1), so compare the error **sets**, never
the counts:

```bash
git checkout origin/main && npx tsc --noEmit | grep "error TS" | sort > base.txt
git checkout <branch>    && npx tsc --noEmit | grep "error TS" | sort > mine.txt
comm -13 base.txt mine.txt      # anything printed here is yours
```

Inserting code pushes every error below it downward, so a pre-existing error
reappears at a new line number and reads as new. Same file, same column, same
code means displaced, not introduced. Measure the baseline yourself on the day —
never quote a number from an earlier session.

That last rule is not pedantry: on 2026-08-31 the baseline fell from 36 errors
to 14 in a single evening, because another session was fixing them while three
lanes were being verified against the old number.
