import type { Db } from '../database/db';
import { PRIORITIES, type TaskRow } from './types';
import { bool, day, fail, id, oneOf, optionalId, record, text } from './validate';

const SELECT = `
  SELECT t.id, t.title, t.project_id AS projectId, t.due_date AS dueDate, t.priority, t.done, t.done_at AS doneAt,
         t.created_at AS createdAt, p.name AS projectName, p.color AS projectColor
  FROM biz_tasks t LEFT JOIN biz_projects p ON p.id = t.project_id`;

// Open tasks first; among them, dated ones by due date, then high priority first.
const ORDER = `ORDER BY t.done, t.due_date IS NULL, t.due_date,
  CASE t.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, t.id DESC`;

const toRow = (r: Record<string, unknown>): TaskRow => ({ ...(r as unknown as TaskRow), done: r.done === 1 });

export function cleanTask(input: unknown) {
  const t = record(input);
  return {
    title: text(t.title, 'Task', 300, { required: true }),
    projectId: optionalId(t.projectId, 'project'),
    dueDate: day(t.dueDate, 'Due date'),
    priority: oneOf(t.priority, PRIORITIES, 'Priority', 'normal'),
    done: bool(t.done),
  };
}

export function createTasksStore(db: Db) {
  const all = db.prepare(`${SELECT} ${ORDER}`);
  const forProject = db.prepare(`${SELECT} WHERE t.project_id = ? ${ORDER}`);
  const one = db.prepare(`${SELECT} WHERE t.id = ?`);
  const projectExists = db.prepare('SELECT 1 FROM biz_projects WHERE id = ?');
  const insert = db.prepare('INSERT INTO biz_tasks (title, project_id, due_date, priority, done, done_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const update = db.prepare('UPDATE biz_tasks SET title = ?, project_id = ?, due_date = ?, priority = ? WHERE id = ?');
  // Keeps the original completion time when a done task is saved again.
  const setDone = db.prepare('UPDATE biz_tasks SET done = ?, done_at = CASE WHEN ? = 1 THEN COALESCE(done_at, ?) ELSE NULL END WHERE id = ?');
  const remove = db.prepare('DELETE FROM biz_tasks WHERE id = ?');

  const get = (taskId: unknown): TaskRow | null => {
    const row = one.get(id(taskId, 'task')) as Record<string, unknown> | undefined;
    return row ? toRow(row) : null;
  };
  const mustGet = (taskId: unknown): TaskRow => get(taskId) ?? fail('That task no longer exists.');

  return {
    list: (): TaskRow[] => (all.all() as Record<string, unknown>[]).map(toRow),
    forProject: (projectId: unknown): TaskRow[] => (forProject.all(id(projectId, 'project')) as Record<string, unknown>[]).map(toRow),
    get,
    mustGet,
    save(input: unknown, now = Date.now()): TaskRow {
      const t = cleanTask(input);
      if (t.projectId != null && !projectExists.get(t.projectId)) fail('That project no longer exists.');
      const existing = record(input).id;
      if (existing != null) {
        mustGet(existing);
        update.run(t.title, t.projectId, t.dueDate, t.priority, existing as number);
        setDone.run(t.done ? 1 : 0, t.done ? 1 : 0, now, existing as number);
        return mustGet(existing);
      }
      const { lastInsertRowid } = insert.run(t.title, t.projectId, t.dueDate, t.priority, t.done ? 1 : 0, t.done ? now : null, now);
      return mustGet(Number(lastInsertRowid));
    },
    setDone(taskId: unknown, done: unknown, now = Date.now()): TaskRow {
      const task = mustGet(taskId);
      const flag = bool(done) ? 1 : 0;
      setDone.run(flag, flag, now, task.id);
      return mustGet(task.id);
    },
    remove(taskId: unknown): void {
      remove.run(id(taskId, 'task'));
    },
  };
}
export type TasksStore = ReturnType<typeof createTasksStore>;
