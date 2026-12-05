use serde::Deserialize;
use std::{path::PathBuf, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdout, Command},
    sync::Mutex,
};

const SCRIPT: &str = include_str!("../../scripts/chat-voice.ps1");
static RECORDING: Mutex<Option<Recording>> = Mutex::const_new(None);

struct Recording {
    request_id: String,
    child: Child,
    output: BufReader<ChildStdout>,
}

#[derive(Deserialize)]
struct VoiceResult {
    text: Option<String>,
    error: Option<String>,
}

fn decode_result(line: &str) -> Result<String, String> {
    let result: VoiceResult = serde_json::from_str(line).map_err(|_| "无法读取 Windows 听写结果。")?;
    if let Some(error) = result.error {
        return Err(match error.as_str() {
            "recognizer" => "无法启动 Windows 中文听写，请检查中文语音识别组件。",
            "microphone" => "无法打开默认麦克风，请检查设备连接和 Windows 麦克风权限。",
            _ => "Windows 听写未能完成，请重试。",
        }.into());
    }
    result.text.filter(|text| !text.trim().is_empty() && text.chars().count() <= 12_000)
        .ok_or_else(|| "未识别到可用的文字，请靠近麦克风再试。".into())
}

#[tauri::command]
pub async fn start_chat_voice(request_id: String) -> Result<(), String> {
    let mut recording = RECORDING.lock().await;
    if recording.is_some() {
        return Err("已有录音正在进行。".into());
    }
    let powershell = std::env::var_os("SystemRoot").map(PathBuf::from)
        .map(|root| root.join("System32/WindowsPowerShell/v1.0/powershell.exe"))
        .filter(|path| path.is_file()).ok_or("语音输入需要 Windows 中文听写。")?;
    let mut command = Command::new(powershell);
    command.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", SCRIPT])
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    let mut child = command.spawn().map_err(|_| "无法启动 Windows 听写。")?;
    let stdout = child.stdout.take().ok_or("无法读取 Windows 听写状态。")?;
    let mut output = BufReader::new(stdout);
    let mut line = String::new();
    tokio::time::timeout(Duration::from_secs(12), output.read_line(&mut line))
        .await.map_err(|_| "启动麦克风超时，请重试。")?
        .map_err(|_| "无法读取 Windows 听写状态。")?;
    if line.trim() != "ready" {
        return Err(decode_result(&line).err().unwrap_or_else(|| "Windows 听写未就绪。".into()));
    }
    *recording = Some(Recording { request_id, child, output });
    Ok(())
}

#[tauri::command]
pub async fn stop_chat_voice(request_id: String, discard: bool) -> Result<String, String> {
    let mut voice = RECORDING.lock().await;
    if !voice.as_ref().is_some_and(|recording| recording.request_id == request_id) {
        return if discard { Ok(String::new()) } else { Err("该录音已结束，请重新录音。".into()) };
    }
    let Recording { mut child, mut output, .. } = voice.take().ok_or("无法读取当前录音。")?;
    if discard {
        let _ = child.kill().await;
        return Ok(String::new());
    }
    let mut line = String::new();
    let mut input = child.stdin.take().ok_or("无法结束录音。")?;
    tokio::time::timeout(Duration::from_secs(12), async {
        input.write_all(b"finish\n").await?;
        drop(input);
        output.read_line(&mut line).await?;
        child.wait().await
    }).await.map_err(|_| "语音识别超时，请重试。")?
        .map_err(|_| "Windows 听写连接已中断。")?;
    decode_result(&line)
}
