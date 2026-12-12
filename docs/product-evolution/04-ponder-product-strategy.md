# 04 — Ponder Product Strategy

**Premise:** Ponder already has the hard half — a real thinking surface, grounded provenance, deterministic visuals, local models, a durable SQLite workspace. What it lacks is the *learning loop* that turns a good conversation into a course the learner can finish, hear, watch and remember. Wondering has the loop and lacks the depth. The strategy is therefore **"depth with a loop"**, not "Wondering but local".

---

## 1. Positioning

**One line:** *Ponder is a local-first learning workspace where curiosity becomes a course you can think through, hear, watch, and still remember a month later — inside the workspace where the question started.*

**Category:** not a course marketplace (Coursera), not a notebook (NotebookLM), not a habit game (Duolingo/Wondering), not a chat tutor (ChatGPT). The closest accurate category is **personal learning workspace** — a place where exploration and curriculum are the same object at different levels of structure.

**Who it is for**

1. **The self-directed learner with material** — a paper, a book chapter, a lecture, a report — who wants structure without surrendering the source. (Wondering serves this partially; Ponder can serve it with citations.)
2. **The technical/analytical learner** — wants simulations, graphs, provenance, and local models; distrusts black-box content. (Wondering does not serve this at all.)
3. **The privacy- and cost-conscious learner** — will run Ollama, owns a key, refuses an account. (Wondering cannot serve this.)

**Who it is not for:** people who want a social streak game, a certificate, or a zero-setup mobile app. Chasing those would break the architecture.

**Positioning statement (competitive):** *Wondering gives you a three-minute lesson it wrote. Ponder gives you a workspace that can explain, show, simulate, cite, teach, narrate, film, and quiz — from your own sources, on your own machine, one tab at a time.*

---

## 2. Product pillars (conceptual, not new navigation)

The four pillars are **jobs**, not pages. They map onto the existing navigation almost entirely, which is what keeps the product cohesive.

| Pillar | Job | Lives in | New surface needed |
|---|---|---|---|
| **THINK** | Understand a question, follow branches, keep evidence | Canvas (existing), Evidence Board, Thinking Map, Knowledge Graph | Concept graph upgrade only |
| **LEARN** | Turn curiosity or a source into a course, finish lessons | **new Course panel inside the workspace** | Plan editor, lesson reader |
| **CREATE** | Produce learning media from a lesson | **new Media panel inside the workspace** + Ask Ponder | Podcast player, video player, job progress |
| **MASTER** | Practise, test, recall, review, see what is weak | Practice/Recall/Exam sheets (existing), Review (existing), per-workspace filter | Objective mastery + analytics |

**Non-negotiable:** a course belongs to the workspace where it was created. It never appears in another workspace, never contributes context to another workspace, and never shares review state by concept name. "Continue learning" on Home lists courses from *all* workspaces but opening one navigates into its workspace — the same way canvas history works today. It is a launcher, not a merge.

---

## 3. Differentiation bets (where Ponder can be clearly better)

### Bet 1 — Evidence-backed lessons (Wondering cannot do this)
Every lesson block carries the source chunks it was derived from and its provenance class (sourced / context / uncertain), reusing the existing per-answer audit. A learner can click any claim in a lesson and see the quote, page or timestamp.
**Why it wins:** the category's core criticism is "AI wrote it, trust it". Ponder can answer that structurally, locally.

### Bet 2 — One canonical lesson, four fidelities
A lesson is a structured document, not prose. Read, Listen, Watch and Practise are four projections of the same object, so content can never disagree between formats. Wondering has three formats but no evidence they derive from one object.
**Why it wins:** cheaper generation, perfect consistency, and it enables "compare explanations across formats" (see below).

### Bet 3 — Manipulable visuals, not decorative ones
Ponder already ships 7 deterministic simulations plus Mermaid/charts/tables. A lesson scene can *be* a simulation the learner drives (drag gravity, change r0). No competitor does this.
**Why it wins:** active learning without question fatigue; impossible to fake with a video frame.

### Bet 4 — The graph is the curriculum
Lesson prerequisites, concept edges, evidence links and mastery all live in one workspace graph. The next lesson is chosen by prerequisite satisfaction and weakest objective, not a fixed index.
**Why it wins:** personalization that is inspectable ("why this lesson?") instead of a black box.

### Bet 5 — Sovereign media
Audio and video are rendered locally (Piper/Kokoro voices, Remotion + ffmpeg), stored as files the learner owns, downloadable as mp4/mp3/srt. Optional cloud voices/keys for quality, never required.
**Why it wins:** Wondering's media vanishes with the account; Ponder's media is a file you can keep, move and put in a talk.

### Bet 6 — Spoken recall with the same grading
Browser ASR + existing free-text grader + FSRS = a spoken quiz that updates mastery. Wondering's Live Challenge is cloud-locked and non-portable; Ponder's is a loop over the workspace's own lessons.

### Bet 7 (deliberate non-bet) — Do not compete on habit mechanics
No friend streaks, XP leagues, public library, or notification nagging. Ponder's retention comes from a course that resumes where you stopped, and from review that is visibly working.

---

## 4. What "significantly better" concretely means

A learner should be able to do this entirely offline, in one workspace, in under an hour of setup:

1. Drop a 200-page PDF and a lecture transcript.
2. Get a **plan** (6 modules, 24 lessons) with objectives, prerequisites and per-lesson source anchors — editable before generation.
3. Read lesson 7, click a claim, see the page-42 quote.
4. Generate a 6-minute podcast of module 2 and listen on a walk; download the mp3.
5. Watch a 4-minute video of lesson 7 with burned captions and 6 chapters; click a scene to open the source.
6. Take 6 practice items (one written, AI-graded), get a re-teach for the missed one.
7. See "Objective 3 — 62% mastery, next review in 2 days", and a next-best lesson that is *not* simply lesson 8.
8. Export the course as a portable package and open it on another machine.

That is a defensible product that Wondering does not offer, without cloning it.

---

## 5. Strategic recommendations (ordered)

1. **Fix isolation before adding features.** Seven verified leaks; every new table would inherit them. This is a prerequisite, not a workstream.
2. **Build the job + media foundation next.** Without it, audio and video will each be bespoke and fragile.
3. **Ship the course object + lesson reader as P0.** This is the parity feature; nothing else in LEARN matters until it exists.
4. **Ship podcast before video.** Cheapest true media win, exercises the job/TTS/storage stack that video then reuses.
5. **Ship video v1 as deterministic scenes + narration + captions**, not generative video. It is honest, cheap, reproducible and uniquely Ponder (simulations can be scenes).
6. **Then differentiate**: prerequisite/objective mastery, interactive scenes, evidence-backed lessons, spoken recall.
7. **Keep the thinking surface primary.** The course panel is a peer to the canvas, not a replacement. A learner must always be able to leave the course and ask a free question.
8. **Extend, never duplicate.** Learning path → course. Source explorer → collections. Knowledge graph → concept graph. One item renderer for practice/recall/exam. One media player component.

---

## 6. Risks to the strategy

| Risk | Mitigation |
|---|---|
| Scope explosion (courses + media + graph + agent at once) | Hard P0 gate: isolation → jobs/media → course/lesson → podcast → video; nothing else ships in between |
| Local rendering too slow on CPU-only machines | Deterministic scenes, 720p, ≤4 min, job queue with progress, cancel, and a "low-cost draft" mode; measure before promising |
| TTS voice licensing | Piper (MIT) or Kokoro (Apache-2.0) only for the default path; cloud voices are opt-in with the user's key |
| Loss of the thinking-first identity | Course panel is additive; /api/nodes/ask and the canvas remain untouched; every lesson block links back to a canvas node |
| Drift into an LMS | No cohorts, instructors, certificates, grades export, or deadlines — ever |
| Isolation regressions | Every new table has `canvas_id NOT NULL`, every route validates ownership, plus a dedicated test suite |
| Model quality on small local models | Keep the fast/quality role split, structured JSON with repair, and honest failure states; lesson generation is quality-role and resumable |

---

## 7. Success measures (instrumentation Ponder does not have yet)

Because there is no telemetry (by design), measurement must be **local and user-visible**:

- Course completion rate per workspace (lessons completed / lessons planned).
- Median lessons per active day; resume rate after a gap.
- Practice accuracy by objective; retention at 7/30 days from FSRS state.
- Media: renders attempted / succeeded / cancelled, median render time, bytes per workspace.
- Isolation: zero cross-workspace rows in the test suite; zero global queries in new routes.

These can be derived from existing tables + new progress/media tables; no analytics SDK.
