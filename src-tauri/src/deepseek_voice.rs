use serde::Deserialize;
use std::{sync::Mutex, time::Duration};
use tauri::ipc::{InvokeBody, Request};

const ENDPOINT: &str = "https://api.deepseek.com/v1/tools/asr";
const MAX_WAV_BYTES: usize = 44 + 16_000 * 2 * 120;
static ACTIVE: Mutex<Option<(String, tokio::task::AbortHandle)>> = Mutex::new(None);

#[derive(Deserialize)]
struct Transcript {
    text: String,
}

fn key() -> Option<String> {
    #[cfg(windows)]
    return crate::cloud_chat::user_key("DEEPSEEK_API_KEY");
    #[cfg(not(windows))]
    std::env::var("DEEPSEEK_API_KEY").ok().filter(|value| !value.trim().is_empty())
}

#[tauri::command]
pub fn deepseek_voice_available() -> bool {
    key().is_some()
}

#[tauri::command]
pub fn cancel_deepseek_voice(request_id: String) {
    if let Ok(active) = ACTIVE.lock() {
        if let Some((_, handle)) = active.as_ref().filter(|(id, _)| id == &request_id) {
            handle.abort();
        }
    }
}

#[tauri::command]
pub async fn transcribe_deepseek_voice(request: Request<'_>) -> Result<String, String> {
    let id = request.headers().get("x-focus-matrix-voice-id").and_then(|value| value.to_str().ok())
        .filter(|value| !value.is_empty() && value.len() <= 60).ok_or("缺少有效的录音编号。")?.to_owned();
    let InvokeBody::Raw(audio) = request.body() else {
        return Err("无法读取录音文件。".into());
    };
    if !(46..=MAX_WAV_BYTES).contains(&audio.len()) || &audio[0..4] != b"RIFF" || &audio[8..12] != b"WAVE" {
        return Err("录音格式不正确或超过 120 秒。".into());
    }
    let key = key().ok_or("请先配置 DeepSeek API Key，或切换 Windows 本机听写。")?;
    let task = {
        let mut active = ACTIVE.lock().map_err(|_| "语音识别状态不可用。")?;
        if active.is_some() {
            return Err("上一段录音正在转写，请稍后重试。".into());
        }
        let task = tokio::spawn(send_audio(audio.clone(), key));
        *active = Some((id.clone(), task.abort_handle()));
        task
    };
    let result = task.await;
    if let Ok(mut active) = ACTIVE.lock() {
        if active.as_ref().is_some_and(|(request_id, _)| request_id == &id) {
            *active = None;
        }
    }
    result.map_err(|_| "语音转写已取消。")?
}

async fn send_audio(audio: Vec<u8>, key: String) -> Result<String, String> {
    let mut nonce = [0; 16];
    getrandom::fill(&mut nonce).map_err(|_| "无法准备语音上传。")?;
    let boundary = format!("focus-matrix-{:032x}", u128::from_le_bytes(nonce));
    let opening = format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"speech.wav\"\r\nContent-Type: audio/wav\r\n\r\n");
    let closing = format!("\r\n--{boundary}--\r\n");
    let mut body = Vec::with_capacity(opening.len() + audio.len() + closing.len());
    body.extend_from_slice(opening.as_bytes());
    body.extend_from_slice(&audio);
    body.extend_from_slice(closing.as_bytes());

    let client = reqwest::Client::builder().https_only(true).redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(5)).timeout(Duration::from_secs(45))
        .build().map_err(|_| "无法建立 DeepSeek 语音连接。")?;
    let response = client.post(ENDPOINT).bearer_auth(key)
        .header(reqwest::header::CONTENT_TYPE, format!("multipart/form-data; boundary={boundary}"))
        .body(body).send().await.map_err(|error| {
            if error.is_timeout() { "DeepSeek 语音转写超时，请稍后重试。" }
            else { "无法连接 DeepSeek，请检查网络或切换 Windows 本机听写。" }
        })?;
    if !response.status().is_success() {
        return Err(match response.status().as_u16() {
            401 | 403 => "DeepSeek 未授权语音识别，请核对 API Key 和权限。",
            402 => "DeepSeek 余额不足，请检查账户余额。",
            429 => "DeepSeek 请求过多，请稍后重试。",
            408 | 504 => "DeepSeek 语音转写超时，请稍后重试。",
            _ => "DeepSeek 语音转写失败，请重试或切换 Windows 本机听写。",
        }.into());
    }
    let transcript = response.json::<Transcript>().await.map_err(|_| "无法读取 DeepSeek 转写结果。")?;
    let text = transcript.text.trim();
    if text.is_empty() || text.chars().count() > 12_000 {
        return Err("未识别到可用的文字，请重新录音。".into());
    }
    Ok(text.to_owned())
}
