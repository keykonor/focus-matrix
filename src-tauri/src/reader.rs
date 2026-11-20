use serde::Serialize;
use std::path::Path;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReaderIssue {
    publication_id: String,
    date: String,
    edition: u32,
    text: String,
}
#[derive(Serialize)]
pub struct ReaderLibrary {
    directory: String,
    issues: Vec<ReaderIssue>,
}

#[derive(serde::Deserialize)]
struct Index {
    schema: String,
    version: u32,
    issues: Vec<IndexEntry>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct IndexEntry {
    publication_id: String,
    date: String,
    edition: u32,
    published_at: String,
    content_key: String,
    media_count: u32,
    sha256: String,
    file: String,
    superseded_by: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct IssueFile {
    schema: String,
    publication_id: String,
    date: String,
    edition: u32,
    text: String,
}

fn read_json<T: serde::de::DeserializeOwned>(root: &Path, name: &str) -> Result<T, String> {
    use std::{fs, io::Read};
    let path = fs::canonicalize(root.join(name)).map_err(|_| format!("找不到 {name}"))?;
    if !path.starts_with(root) { return Err("刊期文件位于资料目录以外".into()); }
    let mut bytes = Vec::new();
    let limit = 16 * 1024 * 1024;
    fs::File::open(path).and_then(|file| file.take(limit + 1).read_to_end(&mut bytes)).map_err(|e| e.to_string())?;
    if bytes.len() > limit as usize { return Err(format!("{name} 超过读取上限")); }
    serde_json::from_slice(&bytes).map_err(|_| format!("{name} 格式不正确"))
}

fn load_library(path: &Path) -> Result<ReaderLibrary, String> {
    use sha2::{Digest, Sha256};
    use std::collections::HashMap;
    let directory = if path.join("data/index.json").is_file() { path.join("data") } else { path.to_owned() };
    let root = directory.canonicalize().map_err(|_| "请选择含 data/index.json 的阅读项目或其 data 目录")?;
    let index: Index = read_json(&root, "index.json")?;
    if index.schema != "ai-daily-reader/issues" || index.version != 1 { return Err("不支持的刊期索引格式".into()); }
    let mut winners: HashMap<(String, String), IndexEntry> = HashMap::new();
    for entry in index.issues.into_iter().filter(|e| e.superseded_by.is_none()) {
        let id = &entry.publication_id;
        if id.is_empty() || id.len() > 120 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            || entry.file != format!("issues/{id}.json") { return Err("刊期文件名无效".into()); }
        let key = (entry.date.clone(), entry.content_key.clone());
        let better = winners.get(&key).map_or(true, |old| {
            (entry.media_count, &entry.published_at) > (old.media_count, &old.published_at)
        });
        if better { winners.insert(key, entry); }
    }
    let mut entries: Vec<_> = winners.into_values().collect();
    entries.sort_by(|a, b| (&b.date, &b.published_at, b.edition, &b.publication_id)
        .cmp(&(&a.date, &a.published_at, a.edition, &a.publication_id)));
    let mut issues = Vec::with_capacity(entries.len());
    for entry in entries {
        let body: IssueFile = read_json(&root, &entry.file)?;
        if body.schema != "ai-daily-reader/issue" || body.publication_id != entry.publication_id
            || body.date != entry.date || body.edition != entry.edition
            || format!("{:x}", Sha256::digest(body.text.as_bytes())) != entry.sha256 {
            return Err(format!("{} 正文与索引不一致，请刷新重试", entry.date));
        }
        issues.push(ReaderIssue { publication_id: body.publication_id, date: body.date, edition: body.edition, text: body.text });
    }
    Ok(ReaderLibrary { directory: directory.to_string_lossy().into_owned(), issues })
}

#[tauri::command]
pub async fn read_reader_library(app: tauri::AppHandle, directory: Option<String>) -> Result<ReaderLibrary, String> {
    use tauri::Manager;
    let path = match directory {
        Some(value) => std::path::PathBuf::from(value),
        None => app.path().document_dir().map_err(|e| e.to_string())?.join("ChatGPT/本地/ai-daily-reader/data"),
    };
    tauri::async_runtime::spawn_blocking(move || load_library(&path)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn choose_reader_directory(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        use windows::Win32::{
            Foundation::{ERROR_CANCELLED, HWND},
            System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED},
            UI::Shell::{FileOpenDialog, IFileOpenDialog, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS, SIGDN_FILESYSPATH},
        };
        use windows::core::{w, HRESULT};
        let owner = window.hwnd().map_err(|e| e.to_string())?.0 as usize;
        return tauri::async_runtime::spawn_blocking(move || {
            // The dialog needs its own STA even when the runtime worker is initialized as MTA.
            std::thread::spawn(move || unsafe {
                CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().map_err(|e| e.to_string())?;
                let result = (|| -> windows::core::Result<Option<String>> {
                    let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
                    dialog.SetOptions(dialog.GetOptions()? | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM)?;
                    dialog.SetTitle(w!("选择 ai-daily-reader 项目或 data 资料目录"))?;
                    if let Err(e) = dialog.Show(Some(HWND(owner as _))) {
                        if e.code() == HRESULT::from_win32(ERROR_CANCELLED.0) { return Ok(None); }
                        return Err(e);
                    }
                    let path = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
                    let result = path.to_string();
                    CoTaskMemFree(Some(path.0.cast()));
                    Ok(Some(result?))
                })();
                CoUninitialize();
                result.map_err(|e| e.to_string())
            }).join().map_err(|_| "无法打开目录选择器".to_string())?
        }).await.map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    { let _ = window; Err("目录选择功能目前在 Windows 上可用".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use sha2::{Digest, Sha256};
    use std::fs;

    #[test]
    fn reads_only_indexed_publications_and_preserves_distinct_editions() {
        let dir = std::env::temp_dir().join(format!("reader-fixture-{}", std::process::id()));
        fs::create_dir_all(dir.join("issues")).unwrap();
        let mut entries = Vec::new();
        for (id, key, media, text) in [("first", "a", 0, "稿一"), ("illustrated", "a", 2, "配图稿一"), ("second", "b", 0, "不同正文")] {
            let sha = format!("{:x}", Sha256::digest(text.as_bytes()));
            let file = format!("issues/{id}.json");
            let entry = json!({"publicationId":id,"date":"2026-11-10","edition":2,
                "publishedAt":"2026-11-10T12:00:00Z","contentKey":key,"mediaCount":media,"sha256":sha,"file":file});
            entries.push(entry);
            let body = json!({"schema":"ai-daily-reader/issue","publicationId":id,"date":"2026-11-10","edition":2,"text":text});
            fs::write(dir.join(file), body.to_string()).unwrap();
        }
        let index = json!({"schema":"ai-daily-reader/issues","version":1,"issues":entries});
        fs::write(dir.join("index.json"), index.to_string()).unwrap();
        let result = load_library(&dir).unwrap();
        assert_eq!(result.issues.len(), 2);
        assert!(result.issues.iter().any(|i| i.publication_id == "illustrated"));
        assert!(result.issues.iter().any(|i| i.text == "不同正文"));
        fs::write(dir.join("issues/second.json"), r#"{"schema":"ai-daily-reader/issue","publicationId":"second","date":"2026-11-10","edition":2,"text":"改动"}"#).unwrap();
        assert!(load_library(&dir).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}
