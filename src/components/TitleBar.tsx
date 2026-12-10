import type { ReactNode, Ref } from 'react';

interface Props {
  navigation?: ReactNode;
  onSettings: () => void;
  today: string;
  calendarOpen: boolean;
  onCalendar: () => void;
  onCommand?: () => void;
  pomodoro?: ReactNode;
  onSave: () => void;
  saving?: boolean;
  onImport?: () => void;
  importButtonRef?: Ref<HTMLButtonElement>;
  disabled?: boolean;
}

export function TitleBar({ navigation, onSettings, today, calendarOpen, onCalendar, onCommand, pomodoro, onSave, saving, onImport, importButtonRef, disabled }: Props) {
  return <header className="title-bar">
    <div className="title-start">
      <div className="title-home">
        <div className="brand">
          <svg className="brand-mark" width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="7" height="7" rx="2" fill="#2f6f55" />
            <rect x="11" y="2" width="7" height="7" rx="2" fill="#c94f3d" />
            <rect x="2" y="11" width="7" height="7" rx="2" fill="#526d88" />
            <rect x="11" y="11" width="7" height="7" rx="2" fill="#b97622" />
          </svg>
          <span>知序</span>
        </div>
        <button className="calendar-button" type="button" onClick={onCalendar} disabled={disabled}
          aria-label={calendarOpen ? '切到四宫格' : '日期备忘录'} aria-pressed={calendarOpen} title={calendarOpen ? '切到四宫格' : '打开日期界面'}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {calendarOpen ? <><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M12 3v18M3 12h18" /></> :
              <><rect x="3" y="4" width="18" height="17" rx="3" /><path d="M8 2v4M16 2v4M3 10h18" /></>}
          </svg>
          <span>{calendarOpen ? '切到四宫格' : `${Number(today.slice(5, 7))}月${Number(today.slice(8))}日`}</span>
        </button>
      </div>
      {onCommand && <button className="command-trigger" type="button" disabled={disabled} onClick={onCommand}
        aria-label="全局速查与命令面板" title="全局速查与快捷指令 (Ctrl+P)">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
        </svg>
        <span className="command-trigger-label">速查</span>
        <kbd>Ctrl+P</kbd>
      </button>}
      {pomodoro}
      {navigation}
    </div>
    <div className="title-actions">
      <button ref={importButtonRef} title="AI提取 · Ctrl+K 快速记录" className="history-button import-button" type="button" disabled={disabled || !onImport} onClick={onImport}>AI提取</button>
      <button className="history-button save-version-button" type="button" disabled={disabled || saving} onClick={onSave}
        aria-label="保存待办版本" title="保存待办，可在历史中恢复 (Ctrl+S)">
        <span>{saving ? '保存中…' : '保存'}</span>
      </button>
      <button className="settings-button" type="button" disabled={disabled} onClick={onSettings} aria-label="打开设置" title="设置">
        <span className="sr-only">⚙</span>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      </button>
    </div>
  </header>;
}
