import { EMPTY_AGENDA, importAgendaEntries, undoAgendaImport } from './agenda';
import { chatEntryFingerprint, type ChatEntry, type ChatLayouts } from './chatImport';
import type { CaptureCommit } from './captureCommit';
import { defaultMemoSchedule } from './memoSchedule';
import type { AppData } from './storage';
import { type Task } from './types';

export function assistantImport(current: AppData, baseline: AppData, entries: ChatEntry[], modes: ChatLayouts, now: string, id: () => string): CaptureCommit {
  const calendar = entries.filter(entry => !entry.quadrant || entry.includeAgenda);
  const imported = importAgendaEntries(current.agenda ?? EMPTY_AGENDA, calendar, now, id);
  let agenda = imported.agenda;
  const added: Task[] = [];
  const sources: { id: string; source: string; text: string }[] = [];
  const links = new Map<string,string>();
  const seen = new Set([...current.tasks, ...baseline.tasks].map(task => task.text.trim()));
  for (const entry of entries) {
    const text = (entry.description ?? entry.text).trim();
    if (!entry.quadrant || !text) continue;
    if (seen.has(text)) {
      const matches = [...baseline.tasks,...added].filter(t => !t.completed && t.text.trim() === text);
      if (entry.includeAgenda && matches.length === 1) links.set(chatEntryFingerprint(entry),matches[0].id);
      continue;
    }
    seen.add(text);
    const task = { id: id(), text, quadrant: entry.quadrant, completed: false, createdAt: now, updatedAt: now };
    added.push(task);
    if (entry.includeAgenda) links.set(chatEntryFingerprint(entry),task.id);
    sources.push({ id: task.id, text, source: entry.sourceText ?? '' });
  }
  if (links.size && imported.batchId) {
    agenda = { ...agenda, events: agenda.events.map(event => {
      const taskId = event.batchId === imported.batchId ? links.get(chatEntryFingerprint(event)) : undefined;
      return taskId ? { ...event, taskId } : event;
    }) };
  }
  if (added.length) {
    const batches = imported.batchId ? agenda.batches.map(batch => batch.id === imported.batchId ? { ...batch, importedTasks: sources } : batch)
      : [...agenda.batches, { id: id(), createdAt: now, eventIds: [], importedTasks: sources }];
    agenda = { ...agenda, batches };
  }
  let schedules = current.dailyMemoSchedules;
  for (const [date, mode] of Object.entries(modes)) {
    const before = schedules?.[date] ?? defaultMemoSchedule;
    const hours = [...new Set([...before.hours, ...calendar.filter(e => e.date === date && e.startTime).map(e => Number(e.startTime!.slice(0, 2)))])].sort((a, b) => a - b);
    schedules = { ...schedules, [date]: { ...before, mode, hours } };
  }
  const visible = { ...current, tasks: [...current.tasks, ...added], agenda, dailyMemoSchedules: schedules };
  return { visible, persisted: { ...visible, tasks: [...baseline.tasks, ...added], completedTasks: baseline.completedTasks, taskDay: baseline.taskDay }, count: added.length + imported.count };
}

export function undoAssistantImport(current: AppData, baseline: AppData, batchId: string, now: string): CaptureCommit {
  const original = current.agenda ?? EMPTY_AGENDA;
  const batch = original.batches.find(item => item.id === batchId && !item.undoneAt);
  const undo = undoAgendaImport(original, batchId, now);
  const remove = new Set<string>();
  for (const record of batch?.importedTasks ?? []) {
    const unchanged = (task: Task) => task.id === record.id && task.text === record.text && task.createdAt === batch!.createdAt && task.updatedAt === task.createdAt && !task.completed;
    if (current.tasks.some(unchanged) && baseline.tasks.some(unchanged) && !original.events.some(e => e.taskId === record.id)) remove.add(record.id);
  }
  const visible = { ...current, tasks: current.tasks.filter(task => !remove.has(task.id)), agenda: undo.agenda };
  return { visible, persisted: { ...visible, tasks: baseline.tasks.filter(task => !remove.has(task.id)), completedTasks: baseline.completedTasks, taskDay: baseline.taskDay },
    count: batch ? 1 : 0 };
}
