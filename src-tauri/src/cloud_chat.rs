use serde_json::{json, Value};
use std::{path::Path, process::Stdio, time::Duration};
use tauri::Manager;
use tokio::io::AsyncWriteExt;

const RUNNER: &str = concat!(
    include_str!("../../scripts/cloud-ai/ai.mjs"), "\n",
    include_str!("../../scripts/cloud-ai/local.mjs")
);
const PROMPT: &str = r#"从文字、图片或文档中提取适合导入日历的事项。先匹配日期和时间，再查找与这段时间对应的事项、地点、地址、需要提前准备的东西和提醒。材料有多段时间时，各自对应各自的事项和信息。reference 和 referenceTime 是参考日期和时分，calendar 是星期日期对照。

同一批有文字和图片时，两部分都要识别。能互相补充的线索关联到对应事项，图文里的安排有冲突时分别保留，让用户判断。网页只使用已经读取到的正文，打不开或要求登录的链接略过，继续识别其他材料。

同一天的安排时间相同或重叠时，比较是否为同一地点。地点不同属于时间冲突，把两件事分别放入 events，保留各自的日期、时间、地点和准备事项，让导入预览同时展示并由用户选择。同一地点且确为同一安排的重复描述可以合并。地点不明时留空。

用 JSON 给出 events，包含标题 title，可附 kind（event 或 deadline）、date（YYYY-MM-DD）、time 和 end（HH:mm）、period（morning、afternoon 或 evening）、location、address、preparation、remindMinutes、repeat（daily 或 weekly）、dateStatus（ambiguous）和原文 source。全天可用 allDay。图片可附 imageSources 转写。"#;

#[cfg(windows)]
pub(crate) fn user_key(name: &str) -> Option<String> {
    use windows::{core::{w, PCWSTR}, Win32::{Foundation::ERROR_SUCCESS, System::Registry::{
        RegGetValueW, HKEY_CURRENT_USER, RRF_NOEXPAND, RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ,
    }}};
    let name: Vec<u16> = name.encode_utf16().chain([0]).collect();
    let mut value = [0u16; 512];
    let mut size = std::mem::size_of_val(&value) as u32;
    let result = unsafe { RegGetValueW(HKEY_CURRENT_USER, w!("Environment"), PCWSTR(name.as_ptr()),
        RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ | RRF_NOEXPAND,
        None, Some(value.as_mut_ptr().cast()), Some(&mut size)) };
    if result != ERROR_SUCCESS || size < 2 {
        return None;
    }
    let key = String::from_utf16(&value[..size as usize / 2 - 1]).ok()?;
    let key = key.trim();
    (!key.is_empty() && key.bytes().all(|byte| byte.is_ascii_graphic())).then(|| key.to_owned())
}

async fn call_runner(directory: &Path, request: Value) -> Result<Value, String> {
    #[cfg(windows)]
    let executable = std::env::var_os("ProgramFiles")
        .map(std::path::PathBuf::from)
        .map(|path| path.join("nodejs/node.exe"))
        .filter(|path| path.is_file())
        .ok_or("云端模型需要本机安装 Node.js 24。")?;
    #[cfg(not(windows))]
    let executable = "node";
    let mut command = tokio::process::Command::new(executable);
    command.args(["--use-env-proxy", "--input-type=module", "-e", RUNNER])
        .env_remove("NODE_OPTIONS")
        .env("FOCUS_MATRIX_AI_DIRECTORY", directory)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    {
        command.creation_flags(0x08000000);
        for name in ["ZHIPUAI_API_KEY", "DEEPSEEK_API_KEY"] {
            command.env_remove(name);
            if let Some(key) = user_key(name) {
                command.env(name, key);
            }
        }
    }
    let mut child = command.spawn().map_err(|_| "无法启动云端模型连接。")?;
    let mut stdin = child.stdin.take().ok_or("无法传递模型参数。")?;
    let request = serde_json::to_vec(&request).map_err(|_| "模型参数格式无效。")?;
    let output = tokio::time::timeout(Duration::from_secs(125), async move {
        stdin.write_all(&request).await?;
        drop(stdin);
        child.wait_with_output().await
    }).await.map_err(|_| "云端模型处理超时，请稍后重试。")?
        .map_err(|_| "云端模型连接中断，请稍后重试。")?;
    if !output.status.success() {
        return Err("云端模型连接启动失败，请检查 Node.js 24。".into());
    }
    let envelope: Value = serde_json::from_slice(&output.stdout).map_err(|_| "云端模型返回无法读取。")?;
    if envelope["status"] != 200 {
        return Err(envelope["body"]["error"].as_str().unwrap_or("云端模型暂不可用。").into());
    }
    Ok(envelope["body"].clone())
}

pub fn directory(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path().app_local_data_dir().map(|path| path.join("cloud-ai"))
        .map_err(|_| "无法读取本机云端模型目录。".into())
}

#[tauri::command]
pub async fn get_cloud_chat_models(app: tauri::AppHandle) -> Result<Value, String> {
    call_runner(&directory(&app)?, json!({ "action":"models" })).await
}

pub async fn extract(directory: &Path, selection: String, task: String, input: String) -> Result<String, String> {
    let input: Value = serde_json::from_str(&input).map_err(|_| "提取正文格式无效。")?;
    let reply = call_runner(directory, json!({
        "action":"extract", "selection":selection, "task":task, "input":input, "instructions":PROMPT,
    })).await?;
    Ok(reply.to_string())
}

pub async fn review(directory: &Path, week: &str, context: &str, instructions: &str) -> Result<Value, String> {
    let reply = call_runner(directory, json!({
        "action":"review", "selection":"recommended", "task":"text", "instructions":instructions,
        "input": { "source":context, "reference":week, "calendar":[] },
    })).await?;
    Ok(json!({"report":reply["output"], "modelLabel":reply["modelLabel"]}))
}
