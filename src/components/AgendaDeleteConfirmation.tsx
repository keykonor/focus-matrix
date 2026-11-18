import type { CalendarEvent } from '../agenda';

interface Props {
  repeat: CalendarEvent['repeat'];
  onCancel: () => void;
  onConfirm: () => void;
}

export function AgendaDeleteConfirmation({ repeat, onCancel, onConfirm }: Props) {
  return <div className="agenda-delete-confirm" role="group" aria-label="确认删除日程">
    <span>{repeat && repeat !== 'none' ? '删除这项重复日程及其全部日期？' : '删除这项日程？'}</span>
    <button type="button" onClick={onCancel}>取消</button>
    <button type="button" onClick={onConfirm}>确认删除</button>
  </div>;
}
