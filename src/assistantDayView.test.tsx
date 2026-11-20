import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AssistantDay, type AssistantDayProps } from './components/AssistantDay';

const date = '2026-11-20';
const base: AssistantDayProps = { date, today: date, tasks: [], completedTasks: [],
  onDateChange() {}, async onPlan() {}, async onSaveReport() {} };

it('reopens the edited report for its own date', () => {
  const markup = renderToStaticMarkup(<AssistantDay {...base} initialView="report"
    reports={{ [date]: '我修改并保存的报告', '2026-11-19': '另一天的报告' }} />);
  expect(markup).toContain('我修改并保存的报告');
  expect(markup).not.toContain('另一天的报告');
});

it('opens an editable draft on a blank date, without marking it saved', () => {
  const markup = renderToStaticMarkup(<AssistantDay {...base} initialView="report" />);
  expect(markup).toContain('<textarea');
  expect(markup).toContain('暂无可核实的完成记录');
  expect(markup).toContain('保存日报');
  expect(markup).not.toContain('已保存');
});
