import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { startVoiceAudio, type VoiceAudioCapture } from './chatVoiceAudio';

type Provider = 'deepseek' | 'windows';
type Recording = {
  requestId: string;
  provider: Provider;
  controller: AbortController;
  capture?: VoiceAudioCapture;
  timer?: number;
  finishing?: boolean;
};

function discard(voice: Recording) {
  window.clearTimeout(voice.timer);
  voice.controller.abort();
  if (voice.provider === 'deepseek') {
    voice.capture?.cancel();
    return invoke('cancel_deepseek_voice', { requestId: voice.requestId }).catch(() => undefined);
  }
  return invoke('stop_chat_voice', { requestId: voice.requestId, discard: true }).catch(() => undefined);
}

export function useCaptureVoice(open: boolean, onTranscript: (text: string) => void) {
  const [stage, setStage] = useState<'starting' | 'recording' | 'transcribing'>();
  const [message, setMessage] = useState('');
  const [available, setAvailable] = useState<boolean>();
  const [choice, select] = useState<Provider>();
  const provider = choice ?? (available ? 'deepseek' : 'windows');
  const recording = useRef<Recording | undefined>(undefined);
  const transcriptRef = useRef(onTranscript);
  transcriptRef.current = onTranscript;

  useEffect(() => {
    if (!open) return;
    let visible = true;
    void invoke<boolean>('deepseek_voice_available').then(
      result => { if (visible) setAvailable(result === true); },
      () => { if (visible) setAvailable(false); },
    );
    const stopWhenHidden = () => { if (document.hidden) void cancel(); };
    document.addEventListener('visibilitychange', stopWhenHidden);
    setStage(undefined);
    setMessage('');
    return () => {
      visible = false;
      document.removeEventListener('visibilitychange', stopWhenHidden);
      const current = recording.current;
      recording.current = undefined;
      if (current && !current.controller.signal.aborted) void discard(current);
    };
  }, [open]);

  async function cancel() {
    const current = recording.current;
    if (!current || current.controller.signal.aborted) return;
    setStage('transcribing');
    setMessage('正在取消录音…');
    await discard(current);
    if (recording.current !== current) return;
    recording.current = undefined;
    setStage(undefined);
    setMessage('录音已取消。');
  }

  async function finish(current: Recording) {
    if (recording.current !== current || current.finishing || current.controller.signal.aborted) return;
    current.finishing = true;
    window.clearTimeout(current.timer);
    setStage('transcribing');
    setMessage(current.provider === 'deepseek' ? '正在用 DeepSeek 转写语音…' : '正在本机识别语音…');
    try {
      let transcript: string;
      if (current.provider === 'deepseek') {
        const audio = await current.capture!.finish();
        current.controller.signal.throwIfAborted();
        transcript = await invoke<string>('transcribe_deepseek_voice', audio, {
          headers: { 'x-focus-matrix-voice-id': current.requestId },
        });
      } else {
        transcript = await invoke<string>('stop_chat_voice', { requestId: current.requestId, discard: false });
      }
      if (recording.current !== current || current.controller.signal.aborted) return;
      setMessage(transcript.trim() ? '' : '没有听清语音，请重试。');
      if (transcript.trim()) transcriptRef.current(transcript.trim());
    } catch (error) {
      if (recording.current === current && !current.controller.signal.aborted) setMessage(String(error));
    } finally {
      if (recording.current === current && !current.controller.signal.aborted) {
        recording.current = undefined;
        setStage(undefined);
      }
    }
  }

  async function start(onStart: () => void) {
    if (!open || recording.current || available === undefined) return;
    onStart();
    const current: Recording = {
      requestId: crypto.getRandomValues(new Uint32Array(4)).join('-'),
      provider: navigator.onLine === false ? 'windows' : provider,
      controller: new AbortController(),
    };
    recording.current = current;
    setStage('starting');
    setMessage('正在启动麦克风…');
    try {
      if (current.provider === 'deepseek') current.capture = await startVoiceAudio(current.controller.signal);
      else await invoke('start_chat_voice', { requestId: current.requestId });
      if (recording.current !== current || current.controller.signal.aborted) {
        void discard(current);
        return;
      }
      setStage('recording');
      setMessage('正在录音，结束后自动提取事项。');
      current.timer = window.setTimeout(() => { void finish(current); }, 120_000);
    } catch (error) {
      if (recording.current !== current || current.controller.signal.aborted) return;
      recording.current = undefined;
      setStage(undefined);
      setMessage(String(error));
    }
  }

  return {
    available, stage, message, provider, select, cancel, start,
    finish: () => { if (recording.current && stage === 'recording') void finish(recording.current); },
    canCancel: stage === 'recording' || (stage === 'transcribing' && recording.current?.provider === 'deepseek' &&
      !recording.current.controller.signal.aborted),
  };
}
