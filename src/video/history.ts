import type { Project } from "./model";

type Edit = Pick<
  Project,
  "name" | "format" | "scenes" | "audio" | "captions" | "captionStyle"
>;
type Snapshot = { edit: Edit; frame: number };
export type EditHistory = { past: Snapshot[]; future: Snapshot[] };

export const emptyHistory = (): EditHistory => ({ past: [], future: [] });

// Keep only editable fields. A save between operations must not roll back
// revision numbers, disk targets, or ownership. Media is shared by reference.
function snapshot(project: Project, frame: number): Snapshot {
  const { name, format, scenes, audio, captions, captionStyle } = project;
  return {
    edit: { name, format, scenes, audio, captions, captionStyle },
    frame,
  };
}

export function remember(
  history: EditHistory,
  project: Project,
  frame: number,
  coalesce = false,
): EditHistory {
  if (coalesce && history.past.length && !history.future.length) return history;
  return {
    past: [...history.past.slice(-49), snapshot(project, frame)],
    future: [],
  };
}

export function step(
  history: EditHistory,
  project: Project,
  frame: number,
  direction: "undo" | "redo",
) {
  const undo = direction === "undo";
  const take = undo ? "past" : "future";
  const put = undo ? "future" : "past";
  const current = history[take].at(-1);
  if (!current) return null;
  return {
    project: { ...project, ...current.edit },
    frame: current.frame,
    history: {
      ...history,
      [take]: history[take].slice(0, -1),
      [put]: [...history[put], snapshot(project, frame)],
    },
  };
}

// The API normalizes string whitespace and can reorder object keys. Match
// editable content rather than identity when recognising the result of a save.
export function editSignature(project: Project): string {
  const { edit } = snapshot(project, 0);
  return JSON.stringify(
    {
      ...edit,
      name: edit.name.trim(),
      scenes: edit.scenes.map((s) => ({ ...s, text: s.text.trim() })),
    },
    (_, value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(value).sort(([a], [b]) =>
              a < b ? -1 : a > b ? 1 : 0,
            ),
          )
        : value,
  );
}
