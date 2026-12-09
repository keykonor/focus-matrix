import { useRef, useState, type Ref } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { weeklyDocumentBlocks, type WeeklyDocumentBlock } from '../weeklyDocument';

export function WeeklyDocumentBody({ blocks }: { blocks: WeeklyDocumentBlock[] }) {
  return <>{blocks.map((block, index) => block.type === 'heading' ? <h4 key={index}>{block.text}</h4> :
    <p key={index} className={block.type === 'bullet' ? 'weekly-document-bullet' : undefined}>{block.text}</p>)}</>;
}

interface Turn { question: string; answer: string; modelLabel: string }

export function WeeklyConversation({ week, context, report, reviewBusy, inputRef, onBusyChange }: {
  week: string; context: string; report: string; reviewBusy: boolean; inputRef: Ref<HTMLTextAreaElement>;
  onBusyChange: (busy: boolean) => void;
}) {
  const [threads, setThreads] = useState<Record<string, Turn[]>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [request, setRequest] = useState<{ week: string; question: string }>();
  const [error, setError] = useState<{ week: string; message: string }>();
  const pending = useRef(false);
  const thread = threads[week] ?? [];
  const draft = drafts[week] ?? '';
  const send = async () => {
    const question = draft.trim();
    if (!question || pending.current || reviewBusy) return;
    pending.current = true;
    onBusyChange(true);
    setRequest({ week, question });
    setError(undefined);
    try {
      const result = await invoke<Pick<Turn, 'answer' | 'modelLabel'>>('ask_weekly_review', {
        week, context, report, question,
        history: thread.slice(-3).map(({ question, answer }) => ({ question, answer })),
      });
      if (!result?.answer?.trim() || typeof result.modelLabel !== 'string') throw Error('模型没有返回可用的回答。');
      setThreads(current => ({ ...current, [week]: [...(current[week] ?? []), { question, ...result }] }));
      setDrafts(current => ({ ...current, [week]: '' }));
    } catch (cause) {
      setError({ week, message: typeof cause === 'string' ? cause : cause instanceof Error ? cause.message : '对话失败，请重试。' });
    } finally {
      pending.current = false;
      onBusyChange(false);
      setRequest(undefined);
    }
  };
  return <section className="weekly-conversation" aria-label="和 AI 对话">
    <h3>和 AI 对话</h3>
    <div className="weekly-thread" aria-live="polite">
      {thread.map((turn, index) => <div className="weekly-turn" key={index}>
        <div className="weekly-question"><strong>你</strong><p>{turn.question}</p></div>
        <div className="weekly-answer"><strong>{turn.modelLabel}</strong>
          <WeeklyDocumentBody blocks={weeklyDocumentBlocks(turn.answer)} />
        </div>
      </div>)}
      {request?.week === week && <div className="weekly-question"><strong>你</strong><p>{request.question}</p><p role="status">正在结合记录回答…</p></div>}
    </div>
    <form onSubmit={event => { event.preventDefault(); void send(); }}>
      <textarea ref={inputRef} aria-label="向 AI 提问" value={draft} rows={2} maxLength={2000} disabled={request?.week === week}
        placeholder="例如，下周我应该先处理什么？"
        onChange={event => setDrafts(current => ({ ...current, [week]: event.target.value }))} />
      <button type="submit" className="primary" disabled={Boolean(request) || reviewBusy || !draft.trim()}>发送</button>
    </form>
    {error?.week === week && <p role="alert">{error.message}</p>}
  </section>;
}
