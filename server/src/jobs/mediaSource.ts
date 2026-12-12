import type { NodeEntity } from "@canvas-learn/shared";
import type { NodeRepo } from "../db/repos.js";
import type { CourseRepo } from "../db/courseRepos.js";
import { lessonPlainText } from "../pipeline/courseContent.js";

export interface MediaSourceDeps {
  nodes: NodeRepo;
  courses: CourseRepo;
}

export interface MediaSource {
  title: string;
  question: string;
  answer: string;
  sourceNodeId: string | null;
  lessonId: string | null;
  courseId: string | null;
}

/**
 * Resolve the one thing a generated asset is built from: a completed answer or a
 * ready lesson, always inside the job's workspace. Shared by video and podcast so
 * both refuse the same foreign or unfinished sources with the same words.
 */
export function resolveMediaSource(deps: MediaSourceDeps, canvasId: string, payload: Record<string, unknown>): MediaSource {
  const lessonId = typeof payload.lesson_id === "string" ? payload.lesson_id : "";
  if (lessonId) {
    const lesson = deps.courses.getLesson(canvasId, lessonId);
    if (!lesson) throw new Error("The lesson is not in this workspace");
    if (lesson.status !== "ready" || !lesson.content) throw new Error("That lesson has no content yet — generate it first");
    const answer = lessonPlainText(lesson.content);
    if (!answer.trim()) throw new Error("That lesson has no readable content");
    return {
      title: lesson.title,
      question: lesson.objective || lesson.title,
      answer,
      sourceNodeId: null,
      lessonId: lesson.id,
      courseId: lesson.course_id,
    };
  }

  const nodeId = typeof payload.node_id === "string" ? payload.node_id : "";
  if (!nodeId) throw new Error("This job has no source answer or lesson");
  const node: NodeEntity | undefined = deps.nodes.get(nodeId);
  if (!node || node.canvas_id !== canvasId) throw new Error("The source answer is not in this workspace");
  if (node.status !== "complete" || !node.answer_text.trim()) {
    throw new Error("That answer has not finished yet — try again once it is complete");
  }
  return {
    title: node.title || node.question,
    question: node.question,
    answer: node.answer_text,
    sourceNodeId: node.id,
    lessonId: null,
    courseId: null,
  };
}
