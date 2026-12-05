const sampleRate = 16_000;
const maxSamples = sampleRate * 120;

export interface VoiceAudioCapture {
  finish(): Promise<ArrayBuffer>;
  cancel(): void;
}

function encodeWav(samples: Float32Array): ArrayBuffer {
  const byteLength = samples.length * 2;
  const result = new ArrayBuffer(44 + byteLength);
  const view = new DataView(result);
  view.setUint32(0, 0x52494646); // RIFF
  view.setUint32(4, result.byteLength - 8, true);
  view.setUint32(8, 0x57415645); // WAVE
  view.setUint32(12, 0x666d7420); // fmt
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(36, 0x64617461); // data
  view.setUint32(40, byteLength, true);
  for (let index = 0; index < samples.length; index++) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(44 + index * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return result;
}

export async function startVoiceAudio(signal: AbortSignal): Promise<VoiceAudioCapture> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw Error('此窗口无法访问麦克风，可在「详细介绍」中切换 Windows 本机听写。');
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio:true, video:false });
  } catch {
    throw Error('无法打开麦克风，请检查设备和权限，或切换 Windows 本机听写。');
  }
  const release = () => { for (const track of stream.getTracks()) track.stop(); };
  if (signal.aborted) {
    release();
    signal.throwIfAborted();
  }

  const chunks: Blob[] = [];
  let recorder: MediaRecorder;
  let audio: Promise<Blob>;
  try {
    recorder = new MediaRecorder(stream);
    audio = new Promise<Blob>((resolve, reject) => {
      recorder.addEventListener('dataavailable', event => {
        if (event.data.size) chunks.push(event.data);
      });
      recorder.addEventListener('error', () => reject(Error('录音中断，请重试。')), { once:true });
      recorder.addEventListener('stop', () => resolve(new Blob(chunks, { type:recorder.mimeType })), { once:true });
    });
    void audio.catch(() => {});
    recorder.start();
  } catch (error) {
    release();
    throw error;
  }

  const stop = () => {
    try {
      if (recorder.state !== 'inactive') recorder.stop();
    } finally {
      release();
    }
  };
  return {
    cancel: stop,
    async finish() {
      stop();
      const recorded = await audio;
      signal.throwIfAborted();
      if (!recorded.size) throw Error('录音为空，请重新录音。');
      const decoder = new AudioContext();
      const decoded = await decoder.decodeAudioData(await recorded.arrayBuffer()).finally(() => decoder.close());
      signal.throwIfAborted();
      const frames = Math.min(maxSamples, Math.floor(decoded.duration * sampleRate));
      if (!frames) throw Error('录音太短，请重新录音。');
      const mono = new OfflineAudioContext(1, frames, sampleRate);
      const source = mono.createBufferSource();
      source.buffer = decoded;
      source.connect(mono.destination);
      source.start();
      const speech = await mono.startRendering();
      signal.throwIfAborted();
      return encodeWav(speech.getChannelData(0));
    },
  };
}
