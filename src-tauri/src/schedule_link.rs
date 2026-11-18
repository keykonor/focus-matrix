use reqwest::{header, redirect::Policy, Client, Url};
use serde::Serialize;
use std::net::IpAddr;
use std::time::Duration;

#[derive(Serialize)]
pub struct Article {
    url: String,
    html: bool,
    body: String,
}

fn public_address(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(addr) => {
            let [a, b, c, _] = addr.octets();
            !addr.is_private() && !addr.is_loopback() && !addr.is_link_local()
                && !addr.is_documentation() && a != 0 && a < 224
                && !(a == 100 && (64..128).contains(&b))
                && !(a == 198 && (18..=19).contains(&b))
                && !(a == 192 && (b == 0 || (b == 88 && c == 99)))
        }
        IpAddr::V6(addr) => {
            let [a,b,..] = addr.segments();
            (a & 0xe000) == 0x2000 && a != 0x2002
                && !(a == 0x2001 && (b <= 0x1ff || b == 0xdb8))
        }
    }
}

async fn read_article(input: String) -> Result<Article, String> {
    let mut url = Url::parse(&input).map_err(|_| "链接格式无效。")?;
    for _ in 0..5 {
        if !matches!(url.scheme(), "http" | "https") || url.port().is_some()
            || !url.username().is_empty() || url.password().is_some() {
            return Err("请使用标准端口的公开 HTTP 或 HTTPS 网页。".into());
        }
        let host = url.host_str().ok_or("链接缺少主机名。")?.trim_matches(['[', ']']);
        let addresses: Vec<_> = tokio::net::lookup_host((host, url.port_or_known_default().unwrap()))
            .await.map_err(|_| "无法解析网页域名。")?.collect();
        if addresses.is_empty() || addresses.iter().any(|addr| !public_address(addr.ip())) {
            return Err("仅支持读取公开网页。".into());
        }
        let client = Client::builder().no_proxy().redirect(Policy::none())
            .resolve_to_addrs(host, &addresses).build().map_err(|_| "无法初始化网页读取。")?;
        let mut response = client.get(url.clone()).send().await.map_err(|_| "无法连接网页，请复制正文或使用截图。")?;
        if response.status().is_redirection() {
            url = response.headers().get(header::LOCATION).and_then(|h| h.to_str().ok())
                .and_then(|location| url.join(location).ok()).ok_or("网页跳转无效。")?;
            continue;
        }
        if !response.status().is_success() { return Err(format!("网页返回 HTTP {}，可复制正文或使用截图。", response.status().as_u16())); }
        let content_type = response.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok())
            .unwrap_or("").split(';').next().unwrap_or("").trim().to_ascii_lowercase();
        if !matches!(content_type.as_str(), "text/html" | "text/plain" | "application/xhtml+xml") {
            return Err("链接未返回网页或纯文字，请复制正文或使用截图。".into());
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| "网页读取中断。")? {
            if bytes.len() + chunk.len() > 2_000_000 { return Err("网页过大，请复制相关段落。".into()); }
            bytes.extend_from_slice(&chunk);
        }
        let body = String::from_utf8(bytes).map_err(|_| "此网页编码暂不支持，请复制正文。")?;
        return Ok(Article { url: url.into(), html: content_type != "text/plain", body });
    }
    Err("网页跳转过多，请复制正文。".into())
}

#[tauri::command]
pub async fn read_schedule_link(url: String) -> Result<Article, String> {
    tokio::time::timeout(Duration::from_secs(15), read_article(url))
        .await.map_err(|_| "读取网页超时，请复制正文或使用截图。".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_public_destinations() {
        for ip in ["127.0.0.1","10.1.2.3","169.254.169.254","::1","::ffff:127.0.0.1","2002:7f00::1","100.64.1.1"] {
            assert!(!public_address(ip.parse().unwrap()));
        }
        assert!(public_address("1.1.1.1".parse().unwrap()));
    }
}
