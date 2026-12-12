# UI refinements: tokens, cards and rendered visuals

Status: shipped. Measured on 2026-12-12 against the running app (Vite 5179, API 8787) and the two design gates in the installed UI kit.

## 1. Token migration

- `frontend/src` went from **391 hardcoded values to 0** (`lint_hardcodes.py`, 76 files). The only literals left are in the theme source (`index.css`, `tailwind.config.js`) behind `ds-allow-hardcode` markers for motion tokens, keyframes and preview swatches.
- Every arbitrary type size became a named step: `micro` 11px, `caption` 12px, `body-sm` 13px, `body` 14px, `reading` 15px.
- Status colours use semantic tokens (`success`, `warning`, `danger`, `info`), and the eight-series chart palette plus visual chrome are CSS variables with dark and light values. Mermaid, Recharts and the simulation SVG all read those variables instead of carrying hex values.
- `check_no_emoji.py` passes on the same 76 files: no emoji, no em dash, no en dash.

## 2. Node cards

| Before | After |
| --- | --- |
| 8 header icon buttons | Title + Star, Note, Collapse, More |
| 9 footer tool buttons | Go deeper, Practice, Save card, More |
| 13px body, 8px section gaps | 14px body, 24px leading, 12px section gaps |
| Plain text follow-ups | 12px rows with a hover surface |
| 12px compact card title | 13px |

The header More menu holds Read aloud, Copy answer, Save to library, Regenerate answer and Delete node and branch (styled as destructive). The footer More menu holds the thinking modes plus Why, Challenge, Make a diagram, Generate a picture, Explain it from memory and Build a learning path.

Measured: menu rows are 40px, the dark surface stays inside the viewport at 1500px and 390px, Escape closes the menu, and no page has horizontal overflow.

## 3. Visual renderers

- **Composer clearance:** the canvas fit now subtracts the floating composer's measured height plus 28px from the pane before fitting. Result: card bottoms at 770px against a composer top at 963px.
- **Mermaid:** flowchart surfaces now map to `mainBkg`, `nodeBorder`, `textColor`, `lineColor`, `edgeLabelBackground` and cluster tokens. `primaryColor` alone was ignored by Mermaid's flowchart theme, which is why the earlier diagrams stayed on Mermaid's default palette. Diagrams also re-render on theme change instead of keeping the first palette.
  - Dark: 5 nodes, fill `rgb(28, 34, 41)`, text `rgb(230, 234, 239)`.
  - Light: 5 nodes, fill `rgb(238, 240, 244)`, text `rgb(17, 24, 39)`.
  - Tall diagrams are capped at 18rem with their own scroll area.
- **Charts:** donut and line charts have a single-column legend with swatch, label and value, all values right-aligned at one x position, and a `figure` with an `aria-label` summarising every series (`Chart. Reflected: 30, Heat: 60, Captured: 10`).
- **Color format:** `cssVar()` now emits comma-separated `rgb()`, because Mermaid's colour parser rejects the modern space-separated form.

## 4. Accessibility checks on the refined canvas

- 0 buttons without an accessible name (zoom, fullscreen, undo and redo gained explicit `aria-label`s).
- 0 console errors in both themes.
- No horizontal document overflow at 1280, 1500 and 390px.
- Chart figures expose a text summary, so the data is never colour-only.

## Limits

- The kit's static render gates (`axe_audit`, `verify_states`, `slop_tells`) still cannot run against the Vite app; the checks above are in-page probes plus screenshots, not a full WCAG audit.
- The seeded render check used temporary data (`DB_PATH=data/ui-visual.db`) and was removed afterwards; it did not touch the real library.
- Mermaid diagrams taller than 18rem scroll inside the card; this is deliberate, but a long vertical flowchart still asks the reader to scroll within the visual area.


## 5. P1.4 surfaces (same day)

- The canvas toolbar had lost its entry points when the primary-action layout landed: 8 buttons, no More menu, and no way to open the concept graph, video or podcast panels. It is back to four primaries plus a More menu with Map, Evidence, Artifacts, Recap, Concept graph, Video and Podcast. The menu closes when an item is chosen.
- The concept graph page and panel share `ConceptGraphView` instead of duplicating the radial layout. Node labels sit on a translucent background, co-occurrence edges are dashed or dotted and visible at 0.45 opacity, and rings distribute evenly when a ring holds only two or three concepts.
- Measured: 8 concepts and 9 edges for the seeded course; every dot exposes its evidence count; the module select enables after a course is chosen; a module filter returns 2 concepts and 2 edges with no dangling lines; 0 nameless buttons, 0 console errors, no horizontal overflow.
- The repo's warm-graphite redesign renamed the accent utilities; the remaining `amber-*` classes were migrated to the equivalent `spark-*` token so `lint_hardcodes.py` is back to 0 on 77 files, and the em dashes left in `index.css` and one homepage title were removed.


## 6. Spoken recall session (P1.5)

- The session lives in one modal: progress dots, the spoken prompt with "Hear it again" and "Stop speaking", a mic button with live interim text, and a textarea that always works as the fallback.
- Grading returns the verdict, feedback, missing pieces and the misconception. A weak verdict shows "An easier follow-up is queued" and the next round carries an "Easier follow-up" badge.
- Recap shows the count per verdict, each topic (follow-ups labelled), what was left out, and a note that review schedules moved. "Start another set" rebuilds the plan.
- Verified with the real local model: 5 rounds, 0 strong / 1 partial / 4 weak in the observed session, 11 `concept_mastery` rows written, 0 console errors, no nameless buttons. Browser speech recognition was available in Chrome; the typed path was exercised for grading.
- Limits: speech recognition depends on the browser and its language setting; the recap is a presentation of already-graded rounds, not a separate write; a small workspace may repeat the same easier follow-up because only one spare answer exists.


## 7. Exam grading and progress (P1.6)

- The exam sheet now grades free text before reveal, shows "Partial credit (60%)" when earned, prints the grader feedback and puts the model answer behind "What a strong answer includes". Results carry per-item score, feedback and rubric; the summary reports percent credit.
- New Progress page (`#/progress`, Learn nav) with one workspace scope: accuracy card, 7-day and 30-day retention cards with eligible counts, a six-week accuracy chart, weak spots, per-concept accuracy with review timing, and the four most recent stored exam answers.
- Verified with a seeded workspace: 8 attempts, 50% accuracy, 33% 7-day retention (1 of 3), 3 weak spots, 6 weekly buckets, 4 recent answers, no overflow at 1280 or 390, 0 nameless buttons, 0 console errors.
- Live exam run against the local model generated questions, graded a multiple-choice answer and advanced to the next question. Free-text grading and rubric display are covered by the API tests.
- Limits: retention needs genuinely old attempts before it reports a rate; a partial answer never counts as correct; the weak-spot threshold (2 attempts, under 70%) is fixed, not configurable.


## 8. Workspace agent (P1.7 v1)

- Reachable from canvas More as "Agent (with approval)". The panel keeps the request, the proposed plan, the confirmation step and the execution log in one column so the boundary is visible.
- The run button stays disabled until the learner ticks "I reviewed these actions". Undo is offered both on the fresh result and on every recent run that has not been undone.
- Verified with the real local model: the request "Make a review card from the photosynthesis answer" produced one planned action from the correct answer; the run button was disabled before confirmation, created exactly one card, logged the run, and undo removed the card. 0 console errors.
- Scope: only `make_cards` and `save_to_library` are allowed. Media, course and source actions wait for job cancellation and file deletion to be designed, so undo can stay truthful.


## 9. Local Whisper activation

- Installed `openai-whisper` (20250625) with CPU torch; `whisper --help` runs into a Windows code-page crash while printing non-ASCII help text, but the engine detection only needs the process to start, and transcription itself works.
- Generated a 10-second spoken WAV, then ran the real upload route: `202` plus a `transcribe_media` job, transcript of 119 characters, two timed segments (0 ms and 5,520 ms), 1 chunk, 1 embedding, provider `whisper-cli`, stored as an `audio` source in that workspace only.
- Source Explorer shows the recording with its real size. Fixed a display defect found during this check: a 119-character transcript was rounded up to "1K chars"; sources under 1,000 characters now show the exact count.
- Limits: CPU-only speed, `base` model by default (set `CANVAS_WHISPER_MODEL=small` for accuracy), no speaker labels or word-level timestamps.


## 10. Citation playback, analytics and offline shell

- **Clause-level provenance** was already sentence-based; a new test locks the behaviour: a block matching the second sentence of a two-sentence passage cites only that sentence with exact character offsets.
- **Recordings stay playable**: successful transcriptions keep their original file, and `GET /api/materials/:id/audio` serves it with range support. The source viewer seeks to the citation timestamp and offers "Play from 1:05" because autoplay is blocked. Range requests were verified (206, 100 bytes).
- **Progress** adds course completion, median time to mastery, and generated media counts, plus an Export CSV button covering every number on the page. Seeded check: 75% completion (3 of 4 lessons), 0.0 d median (first-try mastery), 1 video + 1 podcast at 4 minutes, 33-line CSV.
- **Offline shell**: service worker caches the shell and hashed assets, serves cached navigation offline, and caches full media responses. Verified by loading once, switching the browser context offline, and reloading: the app rendered with the offline banner and no root content loss. The preflight banner also names `ollama serve` when the local model is unreachable and no remote key is configured.

## 11. Portable course package

- Each course row in the Courses panel gains a compact **Export** link that downloads a single zip; **Import package** sits beside New course and opens a file picker limited to `.zip` files up to 150 MB.
- Import reports what happened in one line (`Photosynthesis: 2 lessons, 0 new sources, 0 media files.`) with `role="status"` and the success token. A duplicate course title surfaces the server's sentence ("A course called ... already exists in this workspace") instead of a generic failure.
- Captions travel inside media metadata, so imported videos keep chapters and transcripts without a second job.

## 12. Content language and captions

- The Courses panel carries a **Content language** select (15 languages). It drives course plan drafts, lesson writing, video scripts and podcast scripts through one appended prompt directive; quoted sources stay in their original words. The setting is stored per workspace, so switching workspaces switches languages.
- Video and podcast players show their existing transcripts and now offer **Download .vtt** when a caption file exists. Videos keep clickable narration lines that seek the player, and podcasts keep line-level "Ask about this moment".
- Courses dialog: Escape closes it, the language select has an explicit `aria-label`, and the import confirmation is a `role="status"` line.
- Probes at 1280 px and 390 px: zero nameless buttons on Courses, Progress and Concept graph, no horizontal overflow, and motion reduced to 1 ms under `prefers-reduced-motion`.

## 13. Local agent bridge panel

- The canvas More menu gains **Local agent bridge**, a right-side dialog with a status card (token prefix, created, last used, call count), two explicit scope checkboxes, Enable/Rotate, and a two-step Disable.
- The full token appears once in a bordered block with Copy; the panel states it is not stored and will not be shown again. A curl example uses the current origin, so it works behind the dev proxy and in production.
- Recent calls list method, path and status newest first, with a manual Refresh. Errors use `role="alert"`, status uses `aria-live`, Escape closes the dialog, and the panel keeps no horizontal overflow at 390 px.
- The dialog initially rendered even while closed; it now returns null unless open (found by probing the page before opening it).
