// Browser-only acceptance harness. It never opens the user's Tauri data files.
import React from 'react';
import ReactDOM from 'react-dom/client';
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import { emit } from '@tauri-apps/api/event';
import '../src/styles.css';

const saved = sessionStorage.getItem('calendar-check-data');
const store: Record<string, unknown> = saved ? JSON.parse(saved) : {
  tasks: [{ id: 'existing-task', text: '更新前已有的任务', completed: false, quadrant: 'important-urgent', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }],
  settings: { autostart: false, desktopMode: false, opacity: 90, fontSize: 'medium', showCompleted: true, closeBehavior: 'tray' },
};
const versions: import('../src/contentHistory').ContentVersion[] = JSON.parse(sessionStorage.getItem('content-check-history') ?? '[]');
let lastFingerprint: string | null = null;
const record = (content: import('../src/contentHistory').HistoryContent, reason: import('../src/contentHistory').HistoryReason, force = false) => {
  const fingerprint = JSON.stringify(content);
  if (!force && fingerprint === lastFingerprint) return null;
  const version = { schemaVersion: 1, id: `version-test-${versions.length}.json`, createdAt: Date.now(), reason, content: structuredClone(content) };
  versions.push(version);
  lastFingerprint = fingerprint;
  sessionStorage.setItem('content-check-history', JSON.stringify(versions));
  return version;
};
// Only this browser fixture can pause IPC; production code has no test hooks.
const paused = new Set<string>(JSON.parse(sessionStorage.getItem('interaction-check-gates') ?? '[]'));
const waiting = new Map<string, { resolve: () => void; reject: (error: Error) => void }[]>();
const interactionCheck = {
  pause: (command: string) => { paused.add(command); },
  pending: (command: string) => waiting.get(command)?.length ?? 0,
  release: (command: string, fail = false) => {
    paused.delete(command);
    const pending = waiting.get(command) ?? []; waiting.delete(command);
    for (const item of pending) fail ? item.reject(new Error('Simulated delayed IPC failure')) : item.resolve();
  },
  emit,
  quitCalls: 0,
  localCommitCalls: 0,
  historySaveCalls: 0,
  syncContents: [] as unknown[],
  documentOpens: [] as string[],
  linkOpens: [] as string[],
  cancelledChatRequests: [] as string[],
  chatInputs: [] as unknown[],
  scheduleLinks: [] as string[],
  voiceActions: [] as unknown[],
  voiceUploads: [] as { wav: boolean; samples: number }[],
  readerQuestions: [] as unknown[],
  weeklyReviewRequests: [] as unknown[],
  weeklyConversationRequests: [] as unknown[],
  notifications: [] as unknown[],
};
Object.assign(window, { interactionCheck });
mockWindows('main');
mockIPC(async (command, payload) => {
  if (command === 'plugin:window|is_maximized') return sessionStorage.getItem('window-check-maximized') === '1';
  if (command === 'plugin:window|toggle_maximize') {
    const maximized = sessionStorage.getItem('window-check-maximized') === '1';
    sessionStorage.setItem('window-check-maximized', maximized ? '0' : '1');
    return;
  }
  if (command === 'plugin:window|is_fullscreen') return sessionStorage.getItem('window-check-fullscreen') === '1';
  if (command === 'plugin:window|set_fullscreen') {
    sessionStorage.setItem('window-check-fullscreen', payload?.value ? '1' : '0');
    return;
  }
  if (command === 'read_reader_library') {
    if (sessionStorage.getItem('reader-check-offline')) throw Error('Simulated disconnected reader directory');
    return { directory: 'isolated-reader', issues: JSON.parse(sessionStorage.getItem('reader-check-issues') ?? '[]') };
  }
  if (command === 'generate_weekly_review') {
    interactionCheck.weeklyReviewRequests.push(JSON.parse(String(payload?.context)));
    return { report: '## 任务完成\n- **核对进度**。\n\n## 下周提醒\n准备评审。', modelLabel: '隔离测试模型' };
  }
  if (command === 'ask_weekly_review') {
    interactionCheck.weeklyConversationRequests.push(structuredClone(payload));
    return { answer: '## 建议\n先为评审留出时间。', modelLabel: '隔离测试模型' };
  }
  if (command === 'ask_reader') {
    interactionCheck.readerQuestions.push(structuredClone(payload));
    if (sessionStorage.getItem('reader-check-model-fail')) throw Error('Simulated model unavailable');
    return '评审会在 K317 会议室。';
  }
  if (command === 'read_schedule_link') {
    const url = String(payload?.url);
    interactionCheck.scheduleLinks.push(url);
    if (url.endsWith('/private')) throw Error('网页返回 HTTP 403');
    if (url.endsWith('/sign-in')) return { url, html:true, body:'<main>请登录<form><input type="password"></form></main>' };
    return { url, html:true, body:'<article><p>明天下午三点开会</p></article><script>不得提取</script>' };
  }
  if (command === 'get_cloud_chat_models') return {
    models: sessionStorage.getItem('chat-check-cloud-model') === '1' ? [
      { id:'glm-5.3-flash', label:'GLM-5.3-Flash', provider:'zhipu', available:true, vision:true },
      { id:'deepseek-flash', label:'DeepSeek V4.1 Flash', provider:'deepseek', available:true, vision:true },
    ] : [],
  };
  if (command === 'deepseek_voice_available') return sessionStorage.getItem('chat-check-deepseek-voice') === '1';
  if (command === 'transcribe_deepseek_voice') {
    if (!(payload instanceof ArrayBuffer)) throw Error('Expected a binary WAV recording');
    const view = new DataView(payload);
    interactionCheck.voiceUploads.push({ wav:view.getUint32(0) === 0x52494646 && view.getUint32(24,true) === 16000, samples:(view.byteLength-44)/2 });
    return '2026年12月8日15:00在K317召开云端联调会议。';
  }
  if (command === 'start_chat_voice' || command === 'stop_chat_voice') {
    interactionCheck.voiceActions.push({command,...payload});
    return command === 'stop_chat_voice' && !payload?.discard ? '2026年12月8日15:00在K317召开云端联调会议。' : '';
  }
  if (command === 'extract_chat_events') {
    interactionCheck.chatInputs.push(structuredClone(payload));
    if (paused.has(command)) await new Promise<void>((resolve, reject) => {
      waiting.set(command, [...(waiting.get(command) ?? []), { resolve, reject }]);
    });
    const documentEvents = sessionStorage.getItem('chat-check-document-events');
    if (documentEvents && typeof payload?.input === 'string') {
      const { source } = JSON.parse(payload.input);
      return JSON.stringify({ events: JSON.parse(documentEvents).filter((event: { source: string }) => source.includes(event.source)) });
    }
    const fixture = sessionStorage.getItem('chat-check-model-output');
    if (sessionStorage.getItem('chat-check-vision-failure') && typeof payload?.input === 'string' && JSON.parse(payload.input).images) {
      throw Error('Vision fixture unavailable');
    }
    if (!fixture) throw Error('Missing chat extraction fixture');
    return payload?.model ? JSON.stringify({ output:fixture, modelLabel:'GLM-5.3-Flash' }) : fixture;
  }
  if (command === 'cancel_chat_extraction') {
    interactionCheck.cancelledChatRequests.push(String(payload?.requestId));
    return;
  }
  if (command === 'save_task_document') return 'b'.repeat(64) + '.pdf';
  if (command === 'paste_task_documents') return [{ id:'c'.repeat(64)+'.pdf',name:'复制的文档.pdf' }];
  if (command === 'take_dropped_files') return [{id:'d'.repeat(64)+'.txt',name:'原生拖入.txt',kind:'document'}];
  if (command === 'open_task_document') { interactionCheck.documentOpens.push(String(payload?.id)); return; }
  if (command === 'open_task_link') { interactionCheck.linkOpens.push(String(payload?.url)); return; }
  if (command === 'sync_cloud') interactionCheck.syncContents.push(structuredClone(payload?.content));
  if (command === 'notify_agenda') interactionCheck.notifications.push(structuredClone(payload));
  if (paused.has(command)) await new Promise<void>((resolve, reject) => {
    waiting.set(command, [...(waiting.get(command) ?? []), { resolve, reject }]);
  });
  if (command === 'read_local_data') return { data: structuredClone(store), guardDate: sessionStorage.getItem('update-check-guard'), updateNonce: sessionStorage.getItem('update-check-nonce') };
  if (command === 'ack_update_restore') { sessionStorage.setItem('update-check-verified', '1'); sessionStorage.removeItem('update-check-nonce'); return; }
  if (command === 'read_update_request') return sessionStorage.getItem('update-check-request');
  if (command === 'save_task_image') {
    const id = 'a'.repeat(64);
    sessionStorage.setItem(`image-${id}`, JSON.stringify(payload?.bytes));
    return id;
  }
  if (command === 'read_task_image') {
    const bytes = sessionStorage.getItem(`image-${String(payload?.id)}`);
    if (!bytes) throw new Error('Image missing');
    return JSON.parse(bytes);
  }
  if (command === 'finish_update_prepare') { sessionStorage.setItem('update-check-ready', String(payload?.nonce)); return; }
  if (command === 'quit_app') { interactionCheck.quitCalls++; sessionStorage.setItem('update-check-quit', '1'); return; }
  if (command === 'commit_local_data') {
    interactionCheck.localCommitCalls++;
    if (sessionStorage.getItem('history-check-store-fail') === '1') { sessionStorage.removeItem('history-check-store-fail'); throw new Error('Simulated atomic data write failure'); }
    const next = structuredClone(store);
    const patch = payload?.patch as Record<string, unknown>;
    for (const [key, value] of Object.entries(patch)) {
      if (key === 'settings') next[key] = { ...(next[key] as object), ...(value as object) };
      else if (key === 'dailyMemos') {
        const memos = { ...(next[key] as Record<string, unknown> ?? {}) };
        for (const [date, memo] of Object.entries(value as Record<string, unknown>)) {
          if (memo === null) delete memos[date]; else memos[date] = { ...(memos[date] as object), ...(memo as object) };
        }
        next[key] = memos;
      } else next[key] = value;
    }
    sessionStorage.setItem('calendar-check-data', JSON.stringify(next));
    Object.assign(store, next); return;
  }
  if(command==='ack_cloud_applied'){sessionStorage.removeItem('cloud-check-delivery');sessionStorage.setItem('cloud-check-ack','1');}
  if (['get_cloud_status', 'sync_cloud', 'set_cloud_sharing', 'rotate_cloud_link','set_share_editing','ack_cloud_applied'].includes(command)) return {
    delivery:JSON.parse(sessionStorage.getItem('cloud-check-delivery')??'null'),editingEnabled:true,configured: true, enabled: command === 'set_cloud_sharing' ? Boolean(payload?.enabled) : false,
    shareUrl: 'https://example.invalid/#test', lastSyncedAt: Date.now(), error: null,
  };
  if (command === 'list_mobile_devices') return {devices:[]};
  if (command === 'create_mobile_pairing') return {pairingUrl:'https://example.invalid/mobile/index.html#pair=test',expiresAt:Date.now()+600000};
  if (command === 'get_cloud_changes') return {items:[]};
  if (command === 'save_content_version') {
    interactionCheck.historySaveCalls++;
    if (sessionStorage.getItem('history-check-fail') === '1') throw new Error('Simulated history write failure');
    const persisted = sessionStorage.getItem('calendar-check-data');
    if (persisted) {
      const previous = JSON.parse(persisted);
      record({ tasks: previous.tasks, dailyMemos: previous.dailyMemos ?? {} }, lastFingerprint === null ? 'initial' : 'automatic');
    }
    const reason = payload?.reason as import('../src/contentHistory').HistoryReason;
    const version = record(payload?.content as import('../src/contentHistory').HistoryContent, reason, reason !== 'automatic');
    if (reason === 'before-restore' && sessionStorage.getItem('history-check-restore-fail') === '1') {
      sessionStorage.removeItem('history-check-restore-fail');
      sessionStorage.setItem('history-check-store-fail', '1');
    }
    return version;
  }
  if (command === 'list_content_versions') return { versions: [...versions].reverse().map((version) => ({ ...version,
    taskCount: version.content.tasks.length,
    pendingCount: version.content.tasks.filter(task => !task.completed).length,
    completedCount: version.content.tasks.filter(task => task.completed).length,
    memoCount: Object.values(version.content.dailyMemos).filter((memo) => memo.morning.trim() || memo.afternoon.trim() || memo.evening.trim()).length,
    content: undefined,
  })), unreadableCount: 0 };
  if (command === 'get_content_version') {
    const version = versions.find((item) => item.id === payload?.id);
    if (!version) throw new Error('Version not found');
    return structuredClone(version);
  }
  if (command === 'plugin:store|load') return 1;
  if (command === 'plugin:store|get') { const key = String(payload?.key); return [store[key], key in store]; }
  if (command === 'plugin:store|set') { store[String(payload?.key)] = payload?.value; return; }
  if (command === 'plugin:store|save') {
    if (sessionStorage.getItem('history-check-store-fail') === '1') { sessionStorage.removeItem('history-check-store-fail'); throw new Error('Simulated current data write failure'); }
    sessionStorage.setItem('calendar-check-data', JSON.stringify(store)); return;
  }
}, { shouldMockEvents: true });
// App obtains the current native window at module initialization.
const { default: App } = await import('../src/App');
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);

