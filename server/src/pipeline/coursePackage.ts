import type { CoursePlan, PackageModule } from "@canvas-learn/shared";

/** Build a create-ready course plan from a package manifest. */
export function planFromPackage(modules: PackageModule[], title: string, goal: string): CoursePlan {
  return {
    title,
    goal: goal || "Imported course",
    modules: modules.map((m) => ({
      title: m.title,
      lessons: m.lessons.map((l) => ({ title: l.title, objective: l.objective, est_minutes: l.est_minutes })),
    })),
  };
}

/**
 * Rewrite citation and media references from original package ids to the ids the
 * target workspace actually created. Unknown references are left untouched, so a
 * missing source stays visibly missing instead of silently pointing at a wrong row.
 */
export function remapIds<T>(value: T, map: Map<string, string>): T {
  if (Array.isArray(value)) return value.map((v) => remapIds(v, map)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if ((key === "material_id" || key === "lesson_id" || key === "course_id") && typeof v === "string" && map.has(v)) {
        out[key] = map.get(v);
      } else {
        out[key] = remapIds(v, map);
      }
    }
    return out as T;
  }
  return value;
}

/** Every material id referenced by citations anywhere in a lesson content tree. */
export function collectMaterialIds(value: unknown): string[] {
  const ids = new Set<string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) {
      for (const item of v) walk(item);
      return;
    }
    if (!v || typeof v !== "object") return;
    for (const [key, child] of Object.entries(v as Record<string, unknown>)) {
      if (key === "material_id" && typeof child === "string" && child) ids.add(child);
      else walk(child);
    }
  };
  walk(value);
  return [...ids];
}
