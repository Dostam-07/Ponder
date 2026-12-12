import type { CoursePlan } from "@canvas-learn/shared";
import { PlusIcon, TrashIcon } from "../ui/Icons";

interface Props {
  plan: CoursePlan;
  onChange: (plan: CoursePlan) => void;
  onCancel: () => void;
  onSubmit: () => void;
  saving: boolean;
  error: string;
}

const inputClass =
  "w-full bg-ink-900 border border-ink-700 rounded-lg text-xs text-ink-100 px-2.5 py-1.5 focus:border-spark-500 focus:outline-none";

/** Edit a generated plan before it becomes a course. Structure only - nothing is generated yet. */
export function PlanEditor({ plan, onChange, onCancel, onSubmit, saving, error }: Props) {
  const patch = (next: Partial<CoursePlan>) => onChange({ ...plan, ...next });

  const setModule = (mi: number, patchModule: Partial<CoursePlan["modules"][number]>) => {
    patch({ modules: plan.modules.map((m, i) => (i === mi ? { ...m, ...patchModule } : m)) });
  };
  const setLesson = (mi: number, li: number, patchLesson: Partial<CoursePlan["modules"][number]["lessons"][number]>) => {
    setModule(mi, {
      lessons: plan.modules[mi]!.lessons.map((l, i) => (i === li ? { ...l, ...patchLesson } : l)),
    });
  };
  const moveLesson = (mi: number, li: number, dir: -1 | 1) => {
    const lessons = [...plan.modules[mi]!.lessons];
    const to = li + dir;
    if (to < 0 || to >= lessons.length) return;
    [lessons[li], lessons[to]] = [lessons[to]!, lessons[li]!];
    setModule(mi, { lessons });
  };
  const removeLesson = (mi: number, li: number) => {
    const lessons = plan.modules[mi]!.lessons.filter((_, i) => i !== li);
    if (lessons.length === 0) {
      const modules = plan.modules.filter((_, i) => i !== mi);
      patch({ modules: modules.length > 0 ? modules : plan.modules });
      return;
    }
    setModule(mi, { lessons });
  };
  const addLesson = (mi: number) => {
    setModule(mi, {
      lessons: [...plan.modules[mi]!.lessons, { title: "New lesson", objective: "What you can do afterwards", est_minutes: 3 }],
    });
  };

  const total = plan.modules.reduce((n, m) => n + m.lessons.length, 0);

  return (
    <div>
      <p className="text-xs text-ink-400 mb-3">
        Review the plan before anything is written. Rename, reorder or remove lessons - lessons are generated later, one at a
        time, and can be rewritten individually.
      </p>

      <label className="block mb-2">
        <span className="field-label">Course title</span>
        <input className={`${inputClass} mt-1`} value={plan.title} maxLength={100} onChange={(e) => patch({ title: e.target.value })} />
      </label>
      <label className="block mb-4">
        <span className="field-label">Goal</span>
        <input className={`${inputClass} mt-1`} value={plan.goal} maxLength={280} onChange={(e) => patch({ goal: e.target.value })} />
      </label>

      <div className="space-y-3">
        {plan.modules.map((mod, mi) => (
          <section key={mi} className="border border-ink-700 rounded-lg p-3 bg-ink-850/60">
            <div className="flex items-center gap-2">
              <span className="text-micro uppercase tracking-wider text-ink-500 shrink-0">Module {mi + 1}</span>
              <input
                className={inputClass}
                value={mod.title}
                maxLength={80}
                onChange={(e) => setModule(mi, { title: e.target.value })}
                aria-label={`Module ${mi + 1} title`}
              />
              <button
                className="btn-ghost !p-1 shrink-0"
                onClick={() => patch({ modules: plan.modules.filter((_, i) => i !== mi) })}
                title="Remove module"
                aria-label={`Remove module ${mi + 1}`}
                disabled={plan.modules.length === 1}
              >
                <TrashIcon className="w-3.5 h-3.5" />
              </button>
            </div>

            <ul className="mt-2 space-y-2">
              {mod.lessons.map((lesson, li) => (
                <li key={li} className="border border-ink-700/70 rounded-lg p-2 bg-ink-900/40">
                  <div className="flex items-center gap-2">
                    <input
                      className={inputClass}
                      value={lesson.title}
                      maxLength={80}
                      onChange={(e) => setLesson(mi, li, { title: e.target.value })}
                      aria-label={`Lesson ${li + 1} title`}
                    />
                    <span className="text-micro text-ink-500 shrink-0 tabular-nums">{lesson.est_minutes}m</span>
                    <button
                      className="btn-ghost !p-1 shrink-0"
                      onClick={() => moveLesson(mi, li, -1)}
                      disabled={li === 0}
                      title="Move up"
                      aria-label={`Move ${lesson.title} up`}
                    >
                      <span aria-hidden="true">↑</span>
                    </button>
                    <button
                      className="btn-ghost !p-1 shrink-0"
                      onClick={() => moveLesson(mi, li, 1)}
                      disabled={li === mod.lessons.length - 1}
                      title="Move down"
                      aria-label={`Move ${lesson.title} down`}
                    >
                      <span aria-hidden="true">↓</span>
                    </button>
                    <button
                      className="btn-ghost !p-1 shrink-0"
                      onClick={() => removeLesson(mi, li)}
                      title="Remove lesson"
                      aria-label={`Remove ${lesson.title}`}
                    >
                      <TrashIcon className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <input
                    className={`${inputClass} mt-1.5`}
                    value={lesson.objective}
                    maxLength={200}
                    onChange={(e) => setLesson(mi, li, { objective: e.target.value })}
                    placeholder="Objective"
                    aria-label={`Lesson ${li + 1} objective`}
                  />
                </li>
              ))}
            </ul>

            <button className="inline-flex items-center gap-1 text-micro text-spark-400 hover:text-spark-300 mt-2" onClick={() => addLesson(mi)}>
              <PlusIcon className="w-3 h-3" /> Add lesson
            </button>
          </section>
        ))}
      </div>

      <button
        className="inline-flex items-center gap-1 text-micro text-spark-400 hover:text-spark-300 mt-3"
        onClick={() =>
          patch({
            modules: [...plan.modules, { title: "New module", lessons: [{ title: "New lesson", objective: "What you can do afterwards", est_minutes: 3 }] }],
          })
        }
      >
        <PlusIcon className="w-3 h-3" /> Add module
      </button>

      {error && (
        <p role="alert" className="text-micro text-danger-400 mt-3">
          {error}
        </p>
      )}

      <div className="flex items-center gap-2 mt-4">
        <button className="btn-primary !text-xs" onClick={onSubmit} disabled={saving || total === 0 || !plan.title.trim()}>
          {saving ? "Creating…" : `Create course · ${total} lessons`}
        </button>
        <button className="btn-ghost !text-xs" onClick={onCancel} disabled={saving}>
          Discard plan
        </button>
      </div>
    </div>
  );
}
