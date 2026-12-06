use serde::Serialize;
use std::path::{Path, PathBuf};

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
    revision: String,
    issues: Vec<ReaderIssue>,
}

#[derive(serde::Deserialize)]
struct Index {
    schema: Option<String>,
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

fn read_file(root: &Path, name: &str) -> Result<Vec<u8>, String> {
    use std::{fs, io::Read};
    let path = fs::canonicalize(root.join(name)).map_err(|_| format!("找不到 {name}"))?;
    if !path.starts_with(root) { return Err("刊期文件位于资料目录以外".into()); }
    let mut bytes = Vec::new();
    let limit = 16 * 1024 * 1024;
    fs::File::open(path).and_then(|file| file.take(limit + 1).read_to_end(&mut bytes)).map_err(|e| e.to_string())?;
    if bytes.len() > limit as usize { return Err(format!("{name} 超过读取上限")); }
    Ok(bytes)
}

fn library_directory(path: &Path) -> PathBuf {
    let project = if path.file_name().is_some_and(|name| name == "data") {
        path.parent().unwrap_or(path)
    } else {
        path
    };
    if project.join("daily/index.json").is_file() {
        project.join("daily")
    } else if path.join("data/index.json").is_file() {
        path.join("data")
    } else {
        path.to_owned()
    }
}

fn valid_archive_file(file: &str, date: &str) -> bool {
    let valid_day = date.len() == 10 && date.bytes().enumerate().all(|(i, b)| {
        if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() }
    });
    if !valid_day { return false; }
    match file.strip_prefix(date).and_then(|name| name.strip_suffix(".md")) {
        Some("") => true,
        Some(tail) => tail.strip_prefix('.').is_some_and(|hash| {
            (12..=24).contains(&hash.len()) && hash.bytes().all(|b| b.is_ascii_hexdigit())
        }),
        None => false,
    }
}

fn load_library(path: &Path, known_revision: Option<&str>) -> Result<Option<ReaderLibrary>, String> {
    use sha2::{Digest, Sha256};
    use std::collections::HashMap;
    let directory = library_directory(path);
    let root = directory.canonicalize().map_err(|_| "请选择 AI 日报项目或其资料目录")?;
    let index_bytes = read_file(&root, "index.json")?;
    let revision = format!("{:x}", Sha256::digest(&index_bytes));
    if known_revision == Some(revision.as_str()) { return Ok(None); }
    let index: Index = serde_json::from_slice(&index_bytes).map_err(|_| "刊期索引格式不正确")?;
    let archive = index.schema.is_none() && directory.file_name().is_some_and(|name| name == "daily");
    if index.version != 1 || (!archive && index.schema.as_deref() != Some("ai-daily-reader/issues")) {
        return Err("不支持的刊期索引格式".into());
    }
    let mut winners: HashMap<(String, String), IndexEntry> = HashMap::new();
    for entry in index.issues.into_iter().filter(|e| e.superseded_by.is_none()) {
        let id = &entry.publication_id;
        let valid_file = if archive {
            valid_archive_file(&entry.file, &entry.date)
        } else {
            entry.file == format!("issues/{id}.json")
        };
        if id.is_empty() || id.len() > 120 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            || !valid_file { return Err("刊期文件名无效".into()); }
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
        let bytes = read_file(&root, &entry.file)?;
        let text = if archive {
            String::from_utf8(bytes).map_err(|_| "刊期正文编码不正确")?
        } else {
            let body: IssueFile = serde_json::from_slice(&bytes).map_err(|_| "刊期正文格式不正确")?;
            if body.schema != "ai-daily-reader/issue" || body.publication_id != entry.publication_id
                || body.date != entry.date || body.edition != entry.edition {
                return Err(format!("{} 刊期标识与索引不一致", entry.date));
            }
            body.text
        };
        if format!("{:x}", Sha256::digest(text.as_bytes())) != entry.sha256 {
            return Err(format!("{} 正文与索引不一致，请刷新重试", entry.date));
        }
        issues.push(ReaderIssue { publication_id: entry.publication_id, date: entry.date, edition: entry.edition, text });
    }
    Ok(Some(ReaderLibrary { directory: directory.to_string_lossy().into_owned(), revision, issues }))
}

#[tauri::command]
pub async fn read_reader_library(app: tauri::AppHandle, directory: Option<String>, revision: Option<String>) -> Result<Option<ReaderLibrary>, String> {
    use tauri::Manager;
    let path = match directory {
        Some(value) => std::path::PathBuf::from(value),
        None => app.path().document_dir().map_err(|e| e.to_string())?.join("ChatGPT/本地/ai-daily-reader"),
    };
    tauri::async_runtime::spawn_blocking(move || load_library(&path, revision.as_deref())).await.map_err(|e| e.to_string())?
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
    fn refreshes_the_published_markdown_archive_before_the_web_mirror() {
        let folder = std::env::temp_dir().join(format!("reader-live-{}", std::process::id()));
        let daily = folder.join("daily");
        fs::create_dir_all(folder.join("data")).unwrap();
        fs::create_dir_all(&daily).unwrap();
        fs::write(folder.join("data/index.json"), "stale mirror").unwrap();
        let entry = |id: &str, date: &str, text: &str| {
            let file = format!("{date}.md");
            fs::write(daily.join(&file), text).unwrap();
            json!({"publicationId":id,"date":date,"edition":1,"publishedAt":format!("{date}T09:00:00Z"),
                "contentKey":id,"mediaCount":0,"sha256":format!("{:x}",Sha256::digest(text.as_bytes())),"file":file})
        };
        let first = entry("first", "2026-12-05", "历史刊期");
        let index = daily.join("index.json");
        fs::write(&index, json!({"version":1,"issues":[first.clone()]}).to_string()).unwrap();
        let loaded = load_library(&folder.join("data"), None).unwrap().unwrap();
        assert_eq!(loaded.issues[0].text, "历史刊期");
        assert!(load_library(&folder, Some(&loaded.revision)).unwrap().is_none());

        let new = entry("new", "2026-12-06", "今日刊期");
        fs::write(&index, json!({"version":1,"issues":[first,new]}).to_string()).unwrap();
        let updated = load_library(&folder, Some(&loaded.revision)).unwrap().unwrap();
        assert_eq!(updated.issues[0].text, "今日刊期");
        assert_eq!(updated.issues.len(), 2);
        fs::write(daily.join("2026-12-06.md"), "正文不完整").unwrap();
        assert!(load_library(&folder, Some(&loaded.revision)).is_err());
        fs::remove_dir_all(&folder).unwrap();
    }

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
        let result = load_library(&dir, None).unwrap().unwrap();
        assert!(load_library(&dir, Some(&result.revision)).unwrap().is_none());
        assert_eq!(result.issues.len(), 2);
        assert!(result.issues.iter().any(|i| i.publication_id == "illustrated"));
        assert!(result.issues.iter().any(|i| i.text == "不同正文"));
        fs::write(dir.join("issues/second.json"), r#"{"schema":"ai-daily-reader/issue","publicationId":"second","date":"2026-11-10","edition":2,"text":"改动"}"#).unwrap();
        assert!(load_library(&dir, None).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}
