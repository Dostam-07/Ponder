# 02 — Wondering Competitive Analysis

**Evidence checked:** 2026-12-12
**Target:** https://wondering.app/ (Wondering Labs, Inc.; YC S26)
**Method:** public pages fetched directly (`/`, `/docs`, `/canvas`, `/upgrade`, `/explore`, `/learn/*`, `/learn-ai`, `/compare/*`, `/blog/*`, `/terms`), app-store listings, and two independent review sites used only for cross-checking. Enrollment-gated surfaces (the authenticated course player, the paywall) were **not** accessed; everything below is marked when it comes from a third party.

**Confidence legend:** `[V]` verified on a Wondering-owned page, `[R]` reported by a reliable third party, `[U]` unverified / not published.

---

## 1. Positioning and product thesis

Wondering sells a **habit**, not a workspace. Its own one-liner: *"Wondering: Duolingo for learning anything"* — turn any topic, link or notes into **a personalized course of three-minute lessons** with visuals, podcasts, and interactive exercises, then keep the learner coming back with streaks and spaced review `[V]`.

Three structural consequences:

1. **The course is the product unit.** Everything (lesson, podcast, video, practice, review) hangs off a course. There is no free-form thinking surface as the primary object — Canvas is a secondary web workspace.
2. **The daily loop is the moat.** 5 lessons/day free, streak freezes, friend streaks, XP, calendar slot. Depth is traded for return frequency.
3. **Production, not composition.** Lessons are auto-written, videos/podcasts are rendered on demand, quizzes are auto-graded. The learner consumes; they do not build a knowledge structure.

Ponder's thesis is the inverse (workspace + evidence + canvas). The competitive risk is not that Wondering thinks better; it is that Wondering **ships a complete learn-loop** while Ponder has thinking primitives and only a thin learning outline.

---

## 2. Complete feature inventory

### A. Course & curriculum generation

| Capability | Evidence | Notes |
|---|---|---|
| Course from a topic, goal, background | `[V]` homepage, App Store | Learner states goal + current level |
| Course from source material | `[V]` user guide | PDF ≤50 MB, up to 10 photos, public article URL, YouTube link, Apple Podcasts episode with transcript, book title, pasted text |
| AI proposes a **course plan** (name, goal, sections, ordered lessons) **before creating** | `[V]` blog + user guide | Plan is reviewed/edited first — the clearest product difference from Ponder's instant outline |
| Ordered unlocking (lesson N+1 after N) | `[V]` user guide | "Current courses" are a dated feed, open in any order |
| Jump-ahead controls | `[V]` Pro meta / App Store | Paid unlock to skip ahead |
| Lesson length setting, personal goals per course | `[V]` toollist summary of course settings | Lesson depth/focus adjustable |
| 3-minute lesson size | `[V]` homepage | Core design constraint |
| 70+ content languages, separate UI language | `[V]` user guide | UI: English + Traditional Chinese |
| Prerequisite graph / adaptive sequencing | `[U]` | Ordering exists; no evidence of prerequisite-aware adaptivity |
| Learning objectives / mastery tracking per objective | `[U]` | Not described publicly |

### B. Content generation and formats

| Capability | Evidence | Notes |
|---|---|---|
| Visually rich **read** lesson (diagrams) | `[V]` | Default format |
| **Listen** — lesson as podcast episode | `[V]` user guide | "Podcasts and videos are made when you ask for them" |
| **Watch** — narrated lesson video | `[V]` | Same trigger; iPhone push notification when ready |
| One format per lesson, chosen by learner | `[V]` | Not all lesson types offer all three |
| Interactive video (select anything in the video to ask about) | `[V]` LinkedIn launch post | "Interact with your video by selecting anything to ask about" |
| Interactive podcast (talk to the episode, save notes) | `[V]` LinkedIn launch post | Live Podcast |
| AI tutor on any passage in a lesson | `[V]` user guide | Explain / Ask, lesson chat |
| AI tutor can search the web | `[V]` `/compare/coursera` | Used as a differentiator vs Coursera |
| Lesson video quality, resolution, duration caps, download | `[U]` | Not published anywhere public; paywall-only |

### C. Video generation (deep dive — what is knowable)

Public evidence establishes only the **shape** of the system, not its internals:

1. A lesson already exists as structured content, so the video is a **derivative of a lesson**, not a text-to-video generation from a prompt `[V]`.
2. Generation is **on demand** and **asynchronous** — the UI tells the learner it "can take a little while" and notifies them when ready `[V]`.
3. Length is tied to the 3-minute lesson norm `[V]`.
4. The video is **interactive**: selecting content inside it opens a question about that content `[V]`.
5. Videos are a **metered paid resource**: Pro advertises "more lesson podcasts and videos" `[V]`, and Pro includes "unlimited daily lessons, AI learning chats, and podcast episodes" but does **not** call videos unlimited in the same sentence `[V]` — consistent with a per-render cost model.
6. No public claim of downloadable MP4s, captions, chapters, or resolution `[U]`.

**Inference (clearly labelled as such):** a narrated slide/scene renderer (script + visuals + TTS) with an interactive overlay is the only architecture consistent with 3-minute derivative lessons produced on demand at consumer price points. A full generative-video model per lesson would not be economically viable at $14.99/mo with 150 lessons/day.

**What must not be assumed:** that Wondering's video is a cinematic generative model, that it is downloadable, or that it supports chapters/subtitles.

### D. Podcast generation

| Capability | Evidence |
|---|---|
| Per-lesson podcast episode | `[V]` |
| On demand, takes time | `[V]` |
| Talk to the podcast, ask questions, save notes | `[V]` LinkedIn (Live Podcast) |
| Two-speaker / multi-voice format, voice choice, downloads, chapter markers | `[U]` — not stated publicly. Stork describes "course podcasts"; no format detail |
| Course-level podcast vs lesson-level | `[U]` — "course podcasts" in App Store copy, "Every lesson … listen as a podcast" in the guide. Both phrasings exist |

### E. Learning, practice, assessment

| Capability | Evidence |
|---|---|
| Post-lesson practice | `[V]` |
| Question types: flashcards, multiple choice, fill in the blank, ordering, short written answers **AI-graded** | `[V]` user guide |
| Spaced review with **FSRS**, global across all courses | `[V]` homepage/user guide |
| Per-course review block + global Review | `[V]` |
| Review sessions do not consume the daily lesson limit | `[V]` |
| Live Challenge: spoken quiz, 5 rounds, adaptive difficulty, ≤10 min | `[V]` user guide |
| Live Tutor: spoken podcast-style conversation with recap | `[R]` Stork review |
| Knowledge cards library | `[V]` App Store |
| Progress: streak, accuracy, activity history | `[V]` App Store |
| Certificates | `[V]` **none, explicitly** |
| Interleaving / misconception model | `[U]` |

### F. Source ingestion

| Source | Supported | Evidence |
|---|---|---|
| PDF ≤50 MB | yes | `[V]` blog/user guide |
| Public article URL | yes | `[V]` |
| YouTube video (captions; ≤20 min without captions; one at a time) | yes | `[V]` blog |
| Apple Podcasts episode (requires published transcript) | yes | `[V]` |
| Photos of pages/slides (≤10, 10 MB each) | yes | `[V]` |
| Pasted text / class notes / draft | yes | `[V]` |
| Book title | yes | `[V]` |
| DOCX / PPTX / Keynote | **no** ("export slides to PDF first") | `[V]` |
| Audio file upload / own transcription | not documented | `[U]` |
| Source collections / multiple docs per course | partial — sources can be added to a course via chat → Sources | `[V]` |
| Citation quality / provenance per claim | not described | `[U]` |

### G. Knowledge management

| Capability | Evidence |
|---|---|
| **Canvas**: web workspace, movable question cards, branches, notes, highlights, shareable board link | `[V]` `/canvas`, `/docs` |
| Select text → highlight / note / dive deeper | `[V]` |
| Saved items per course (lessons, questions, chat, notes); **no global saved page** | `[V]` |
| Public course library + explore categories | `[V]` `/explore` |
| Global knowledge graph / concept map / evidence board | **no evidence** `[U]` |
| Workspace-scoped memory | implicit per course; no user-facing memory controls `[U]` |

### H. Creation, automation, habit, platform

| Capability | Evidence |
|---|---|
| **Wondy** — learning assistant agent: analyzes learning patterns, suggests follow-up topics, generates podcast/video from articles/essays, answers questions and saves them as notes | `[V]` launch thread (Dec 2026) |
| MCP access for ChatGPT/Claude — read what you're learning, create multiple courses, add lessons; **Pro/Max early access** | `[V]` `/upgrade` meta + Ludbee docs quote |
| Personal "learn AI for your job" course (3-question intake) | `[V]` `/learn-ai` |
| Streaks, XP, streak freezes (2 start, +2 per 5 days, cap 10), friend streaks, calendar slot | `[V]` |
| Ads on any plan | none `[V]` |
| Platforms | Web, iOS, Android `[V]` |
| Offline use | **no** — "needs an internet connection" `[V]` |
| Account | required for learning; Google/Apple sign-in `[V]` terms |
| Data | account-based cloud; delete account anytime `[V]` |

---

## 3. Core user workflows (reconstructed from `[V]` sources)

**First run → course**
1. Pick topic or add a source (link/PDF/photos/text).
2. State a one-sentence goal + background.
3. Wondering proposes course name, goal, sections, ordered lessons.
4. Learner edits focus/depth, confirms.
5. Course is built; next lesson unlocks.

**Daily loop**
1. Home shows the daily lesson + due review count.
2. Open a lesson → read, listen or watch.
3. Select a passage → ask the tutor (or Live Challenge).
4. Answer 2–3 practice questions → FSRS schedules them.
5. Streak increments; XP awarded; optional friend nudge.

**Review loop (cross-course)**
1. Global Review = union of all due questions from all courses.
2. Answer → FSRS reschedules; sessions don't consume the lesson quota.

**Source → course**
1. Paste a public article / upload a PDF / a YouTube link.
2. Wondering extracts the material, proposes a plan.
3. Long sources are decomposed into ordered short lessons, grouped into sections.

**Agent loop (newest)**
1. Wondy / MCP client asks what is being learned.
2. Creates courses, adds lessons, turns an article into audio/video.

---

## 4. Plans and limits

| Capability | Free | Pro | Max |
|---|---|---|---|
| Monthly price | $0 `[V]` | **$14.99** `[V]` | **$29.99** `[R]` (US App Store IAP, period not named) |
| Annual price | — | **$99.99 web / $107.99 iOS** `[V]` | **$199.99** `[R]` (US App Store IAP) |
| Own courses / month | 3 `[V]` | 15 `[V]` | higher `[U]` |
| Lessons / day | 5 `[V]` | 150 `[V]` (App Store also phrases as "unlimited" with guardrails `[V]`) | higher `[U]` |
| AI chats / day | 10 `[V]` | unlimited-ish ("15x more", "unlimited … for normal personal learning use") `[V]` | higher `[U]` |
| Podcasts | limited `[U]` | "more lesson podcasts" `[V]` (App Store: unlimited episodes) | higher `[U]` |
| Lesson videos | limited `[U]` | "more … videos" `[V]` | higher `[U]` |
| Live tutor | no `[V]` (Pro meta) | yes `[V]` | yes `[U]` |
| MCP access | no `[V]` | yes (early access) `[V]` | yes `[R]` |
| Jump-ahead | no `[V]` | yes `[V]` | yes `[U]` |
| Review sessions | unlimited (not metered) `[V]` | unlimited `[V]` | unlimited `[U]` |
| Ads | none `[V]` | none `[V]` | none `[U]` |
| Platform | web, iOS, Android `[V]` | same | same |

**Not verifiable without an account:** Max's exact limits, video resolution/length/download, per-render quotas, model choice, family/region pricing, educator plans. Any number for these in an internal plan must be treated as an assumption, not a competitor fact.

**Pricing observations relevant to Ponder's strategy**

1. Wondering charges for **volume and media rendering**, not for thinking capability. Its free tier is generous in features and tight in throughput.
2. Video and podcast are the metered costs, which is why Pro's copy separates "unlimited lessons/chats/podcasts" from "more videos".
3. Ponder's local-first architecture removes the dominant marginal cost (text tokens) but has **no** rendering capability, so it currently sits outside this entire value ladder.

---

## 5. Where Wondering is genuinely strong

1. **The course plan is a real artifact** the learner reviews and edits before anything is built. Ponder generates an outline without a plan-approval step.
2. **Three fidelities of one lesson** (read/listen/watch) with a single source of truth.
3. **Media generation is a product feature**, with asynchronous notification and a paid ladder — not a developer demo.
4. **A complete retention loop**: practice immediately after learning, FSRS review across everything, streaks that reward either a lesson *or* a review.
5. **Ingestion breadth**: public article, YouTube with captions, Apple Podcasts transcript, 10 page photos.
6. **Spoken interaction**: Live Challenge (adaptive spoken quiz) and Live Podcast (conversation with the episode).
7. **Agent surface** (Wondy + MCP): learning state is programmable.
8. **Onboarding clarity**: one goal sentence → one course → one 3-minute lesson. No blank canvas.

## 6. Where Wondering is weak (attack surface for Ponder)

1. **Shallow structure.** Content is consumed linearly; there is no evidence board, no concept graph, no provenance per claim, no way to contest or keep a line of reasoning.
2. **Recycling, not thinking.** Every lesson is AI-written; there is no distinction between "from your source" and "from the model", and no citation audit.
3. **Global review by design.** One FSRS queue across all courses, no workspace isolation — the opposite of the constraint Ponder must satisfy.
4. **Cloud-only, account-required, online-only.** No offline, no local models, no data portability beyond account deletion.
5. **Habit mechanics over depth.** XP, friend streaks, streaks and freezes; the depth ceiling is a 3-minute lesson plus a chat.
6. **Opaque limits.** Max is not documented publicly; video specs are not published.
7. **No manipulable models.** Static diagrams/video frames; no deterministic simulation the learner can drive (Ponder has 7).
8. **No export of a course as a portable artifact.** Sharing happens inside their library, not as a file you own.

## 7. Sources

- Wondering homepage — https://wondering.app/
- Docs / Canvas guide — https://wondering.app/docs
- Canvas page — https://wondering.app/canvas
- User guide (updated 2026-11-29) — https://wondering.app/blog/wondering-user-guide
- Source → course guide (2026-11-11) — https://wondering.app/blog/turn-any-article-pdf-or-video-into-a-course
- Plans page metadata — https://wondering.app/upgrade
- Comparisons — https://wondering.app/compare/duolingo , /compare/coursera , /compare/brilliant , /compare/notebooklm
- Personal AI course — https://wondering.app/learn-ai
- Public library — https://wondering.app/explore
- Terms of service (2026-11-13) — https://wondering.app/terms
- App Store listing — https://apps.apple.com/us/app/wondering-learn-anything/id6754904253
- Google Play listing — https://play.google.com/store/apps/details?id=com.wondering.app
- Max IAP prices — https://toollist.ai/v4/products/wondering (facts checked 2026-11-10)
- Review (Pro 150 lessons/day, global review, Live Tutor) — https://www.stork.ai/en/wondering
- Launch posts: Live Challenge (2026-08-29), "4 ways our AI buddy helps you actively learn" (2026-10-09), Wondy (2026-12-09) — LinkedIn / X threads linked from https://wondering.app/
