import { expect, it } from 'vitest';
import { assistantImport, undoAssistantImport } from './assistantImport';
import { defaultSettings } from './types';
import { createDataPatch } from './storage';

const now = '2026-11-20T00:00:00.000Z';
const task = { id:'old', text:'原任务', completed:false, quadrant:'important-urgent' as const, createdAt:now, updatedAt:now };
const base = { tasks:[task], settings:defaultSettings, dailyMemos:{} };
const visible = {...base,tasks:[{...task,text:'草稿'}]};
const entry = {date:'2026-11-20',period:'morning' as const,text:'查阅原文',quadrant:'important-not-urgent' as const, sourceText:'第 3 期，查阅原文'};
it('imports and undoes mixed destinations without committing unrelated drafts', () => {
  let n=0;
  const entries=[entry,{...entry,text:'参加讨论',quadrant:undefined}];
  const imported=assistantImport(visible,base,entries,{},now,()=>String(++n));
  expect(imported.persisted.tasks.map(t=>t.text)).toEqual(['原任务','查阅原文']);
  expect(imported.visible.agenda?.events).toHaveLength(1);
  expect(assistantImport(imported.visible,imported.persisted,entries,{},now,()=>String(++n)).count).toBe(0);
  const undone=undoAssistantImport(imported.visible,imported.persisted,imported.visible.agenda!.batches[0].id,now);
  expect(undone.visible.tasks).toEqual(visible.tasks);
  expect(undone.persisted.tasks).toEqual(base.tasks);
  expect(undone.persisted.agenda?.events).toHaveLength(0);
});
it('saves reports independently of handwritten diaries', () => {
  const dailyReports={'2026-11-20':'我的日报'};
  expect(createDataPatch(base,{...base,dailyReports})).toEqual({dailyReports});
});
it('links a requested quadrant task and calendar event in the same write', () => {
  let n=0;
  const row={...entry, includeAgenda:true};
  const result=assistantImport(visible,base,[row],{},now,()=>String(++n));
  expect(result.persisted.agenda?.events[0]?.taskId).toBe(result.persisted.tasks[1].id);
});
