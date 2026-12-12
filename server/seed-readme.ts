import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { LessonContent, SourceMaterial } from "@canvas-learn/shared";
import { createDb } from "./src/db/client.js";
import { runMigrations } from "./src/db/migrate.js";
import { CanvasRepo } from "./src/db/repos.js";
import { MaterialRepo } from "./src/db/learningRepos.js";
import { CourseRepo } from "./src/db/courseRepos.js";

const dbPath = process.argv[2] ?? "data/demo-readme.db";
fs.rmSync(path.resolve(dbPath), { force: true });
const ctx = createDb(dbPath);
runMigrations(ctx.sqlite);

const canvas = new CanvasRepo(ctx.db).create("Photosynthesis: from light to sugar");
const material = new MaterialRepo(ctx.db);
const sourceId = crypto.randomUUID();
const text =
  "Photosynthesis happens in the chloroplast. Thylakoid membranes hold chlorophyll, which absorbs red and blue light and reflects green. " +
  "Light drives the electron transport chain, splitting water and releasing oxygen. The products, ATP and NADPH, power the Calvin cycle in the stroma. " +
  "There, rubisco fixes carbon dioxide into a three-carbon sugar, which is later converted into glucose. At night the light reactions stop, but the Calvin cycle can continue briefly using stored ATP.";
const source: SourceMaterial = {
  id: sourceId,
  kind: "text",
  title: "Biology notes: chloroplast",
  content: text,
  char_count: text.length,
  canvas_id: canvas.id,
  summary: "How light energy becomes chemical energy in the chloroplast.",
  key_points: ["Chlorophyll absorbs red and blue light", "Water is split and oxygen released", "Calvin cycle fixes carbon dioxide"],
  concepts: ["chlorophyll", "thylakoid", "Calvin cycle", "rubisco", "ATP"],
  pages: [],
  time_map: [],
  indexed_at: null,
  chunk_count: 0,
  created_at: Date.now(),
};
material.insert(source);

const courses = new CourseRepo(ctx.db);
const plan = {
  title: "Photosynthesis",
  goal: "Explain how a leaf turns light into sugar, without memorising disconnected steps",
  modules: [
    { title: "Capturing light", lessons: [{ title: "Chlorophyll and the thylakoid", objective: "Explain why leaves are green and where light is absorbed", est_minutes: 4 }] },
    { title: "Making sugar", lessons: [{ title: "The Calvin cycle", objective: "Trace carbon dioxide into glucose", est_minutes: 5 }] },
  ],
};
const course = courses.create(canvas.id, crypto.randomUUID(), plan, sourceId);
courses.setStatus(canvas.id, course.id, "active");

const lessonSpecs = [
  {
    title: "Chlorophyll and the thylakoid",
    blocks: [
      { type: "heading", text: "Why leaves look green" },
      { type: "prose", text: "Chlorophyll sits in the thylakoid membranes of the chloroplast. It absorbs red and blue light well, and reflects green light back to your eye, which is why most leaves look green rather than black." },
      { type: "source", quote: "Thylakoid membranes hold chlorophyll, which absorbs red and blue light and reflects green.", label: "Biology notes" },
      { type: "callout", text: "Green is the light the leaf does not use. The colour you see is the part of the spectrum left over." },
      { type: "prose", text: "Absorbed light excites electrons. The electron transport chain uses that energy to pump protons, split water, and release oxygen as a by-product." },
      { type: "source", quote: "Light drives the electron transport chain, splitting water and releasing oxygen.", label: "Biology notes" },
      { type: "check", prompt: "Why does a leaf reflect green light instead of absorbing it?", answer: "Chlorophyll absorbs red and blue light and reflects green", concept: "chlorophyll" },
    ],
    citations: [
      { block_index: 2, citation: { material_id: sourceId, material_title: "Biology notes: chloroplast", chunk_id: null, quote: "Thylakoid membranes hold chlorophyll, which absorbs red and blue light and reflects green.", start_char: text.indexOf("Thylakoid"), end_char: text.indexOf("Thylakoid") + 84, page: null, at_ms: null, label: "passage 1" } },
      { block_index: 5, citation: { material_id: sourceId, material_title: "Biology notes: chloroplast", chunk_id: null, quote: "Light drives the electron transport chain, splitting water and releasing oxygen.", start_char: text.indexOf("Light drives"), end_char: text.indexOf("Light drives") + 79, page: null, at_ms: null, label: "passage 1" } },
    ],
  },
  {
    title: "The Calvin cycle",
    blocks: [
      { type: "heading", text: "Turning air into sugar" },
      { type: "prose", text: "The Calvin cycle runs in the stroma, the fluid around the thylakoids. It does not need light directly; it needs the ATP and NADPH that the light reactions just made." },
      { type: "source", quote: "The products, ATP and NADPH, power the Calvin cycle in the stroma.", label: "Biology notes" },
      { type: "prose", text: "Rubisco fixes carbon dioxide onto a five-carbon sugar. The unstable six-carbon product splits, and the cycle rebuilds its starting material while exporting a three-carbon sugar that becomes glucose." },
      { type: "source", quote: "There, rubisco fixes carbon dioxide into a three-carbon sugar, which is later converted into glucose.", label: "Biology notes" },
      { type: "callout", text: "The cycle is a loop, not a line. Most of the carbon it fixes goes back into rebuilding the cycle itself." },
    ],
    citations: [
      { block_index: 2, citation: { material_id: sourceId, material_title: "Biology notes: chloroplast", chunk_id: null, quote: "The products, ATP and NADPH, power the Calvin cycle in the stroma.", start_char: text.indexOf("The products"), end_char: text.indexOf("The products") + 68, page: null, at_ms: null, label: "passage 1" } },
      { block_index: 4, citation: { material_id: sourceId, material_title: "Biology notes: chloroplast", chunk_id: null, quote: "There, rubisco fixes carbon dioxide into a three-carbon sugar, which is later converted into glucose.", start_char: text.indexOf("There, rubisco"), end_char: text.indexOf("There, rubisco") + 104, page: null, at_ms: null, label: "passage 1" } },
    ],
  },
];

const created = courses.get(canvas.id, course.id)!;
const allLessons = created.modules.flatMap((m) => m.lessons);
lessonSpecs.forEach((spec, i) => {
  const lesson = allLessons[i];
  if (!lesson) return;
  courses.setLesson(canvas.id, lesson.id, { status: "ready", content: spec as unknown as LessonContent });
});

// One lesson completed, one partly read, so Progress and the course list show real state.
ctx.sqlite
  .prepare("INSERT INTO lesson_progress (canvas_id, lesson_id, read_at, completed_at) VALUES (?, ?, ?, ?)")
  .run(canvas.id, allLessons[0]!.id, Date.now() - 86_400_000 * 2, Date.now() - 86_400_000 * 2);

const exam = ctx.sqlite.prepare(
  "INSERT INTO exam_results (id, canvas_id, topic, concept, question, response, correct, partial, score, feedback, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
);
const rows: [string, string, number, boolean, boolean, number][] = [
  ["chlorophyll", "Why are leaves green?", 0, true, false, 1],
  ["thylakoid", "Where does the light reaction happen?", 1, true, false, 1],
  ["Calvin cycle", "What powers the Calvin cycle?", 2, true, false, 1],
  ["rubisco", "What does rubisco fix?", 3, true, false, 1],
  ["ATP", "Which two products leave the light reaction?", 5, false, true, 0.6],
  ["Calvin cycle", "Does the Calvin cycle need light directly?", 8, false, false, 0],
  ["chlorophyll", "Which wavelengths does chlorophyll absorb?", 10, true, false, 1],
  ["rubisco", "Where does carbon fixation happen?", 12, false, false, 0],
  ["thylakoid", "Why is oxygen released?", 15, true, false, 1],
  ["ATP", "What happens at night to the light reactions?", 20, false, true, 0.6],
  ["Calvin cycle", "Trace one carbon atom from air to glucose", 27, false, false, 0],
  ["chlorophyll", "Why is green reflected rather than absorbed?", 34, true, false, 1],
];
for (const [concept, question, daysAgo, correct, partial, score] of rows) {
  exam.run(
    crypto.randomUUID(),
    canvas.id,
    "Photosynthesis",
    concept,
    question,
    correct ? "A complete answer" : partial ? "A partly right answer" : "A mistaken answer",
    correct ? 1 : 0,
    partial ? 1 : 0,
    score,
    correct ? "Correct." : partial ? "Part right: you named the product but not the process." : "The chloroplast does not absorb green light.",
    Date.now() - daysAgo * 86_400_000,
  );
}

// Two real answers so the concept graph and canvas have content to draw.
const insertNode = ctx.sqlite.prepare(
  "INSERT INTO nodes (id, canvas_id, parent_id, branch_origin, status, title, question, answer_text, position_x, position_y, review_due_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'complete', ?, ?, ?, ?, ?, ?, ?, ?)",
);
const firstId = crypto.randomUUID();
const now = Date.now();
insertNode.run(
  firstId,
  canvas.id,
  null,
  "thread",
  "Why leaves are green",
  "Why are leaves green?",
  "Chlorophyll absorbs red and blue light and reflects green light, so the light that reaches your eye is green. The colour is a by-product of the wavelengths the leaf cannot use.",
  0,
  0,
  now + 86_400_000,
  now - 172_800_000,
  now - 172_800_000,
);
insertNode.run(
  crypto.randomUUID(),
  canvas.id,
  firstId,
  "followup_box",
  "Where sugar is built",
  "Where does the Calvin cycle happen?",
  "The Calvin cycle runs in the stroma, the fluid around the thylakoids. It uses ATP and NADPH from the light reactions to fix carbon dioxide into sugar.",
  420,
  180,
  now + 86_400_000,
  now - 86_400_000,
  now - 86_400_000,
);

console.log(JSON.stringify({ canvas_id: canvas.id, course_id: course.id, lesson_id: allLessons[0]!.id, source_id: sourceId }));
ctx.close();
