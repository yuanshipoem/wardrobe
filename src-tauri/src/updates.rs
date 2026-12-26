//! 轻量更新提示：读取 GitHub Releases 最新版本并与当前版本比较。
//! 只做手动检查，不后台下载、不自动安装。

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current: String,
    pub latest: String,
    pub has_update: bool,
    pub url: String,
    pub name: String,
    pub published_at: String,
    pub notes: String,
}

/// 解析 `0.6.4` / `v0.7.0` / `1.2.3-beta.1` 一类的版本号为主次修订三元组。
pub fn parse_version(raw: &str) -> Option<(u64, u64, u64)> {
    let s = raw.trim().trim_start_matches(['v', 'V']);
    let core = s.split(['-', '+']).next().unwrap_or("");
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

/// 最新版本是否比当前版本新。
pub fn is_newer(latest: &str, current: &str) -> bool {
    match (parse_version(latest), parse_version(current)) {
        (Some(a), Some(b)) => a > b,
        _ => false,
    }
}

fn text_of(v: &serde_json::Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string()
}

/// 从 GitHub `releases/latest` 的 JSON 生成更新信息；字段不完整时返回 None。
pub fn update_info_from_release(v: &serde_json::Value, current: &str) -> Option<UpdateInfo> {
    let tag = text_of(v, "tag_name");
    let latest = tag.trim_start_matches(['v', 'V']).to_string();
    parse_version(&latest)?;
    let mut notes = text_of(v, "body");
    // 只保留前 1200 个字符，避免设置页被超长发布说明撑开
    if notes.chars().count() > 1200 {
        notes = notes.chars().take(1200).collect::<String>() + "…";
    }
    let url = {
        let u = text_of(v, "html_url");
        if u.starts_with("https://github.com/yuanshipoem/wardrobe/releases/") {
            u
        } else {
            format!("https://github.com/yuanshipoem/wardrobe/releases/tag/v{latest}")
        }
    };
    Some(UpdateInfo {
        current: current.to_string(),
        has_update: is_newer(&latest, current),
        latest,
        url,
        name: text_of(v, "name"),
        published_at: text_of(v, "published_at"),
        notes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_versions_numerically() {
        assert!(is_newer("0.7.0", "0.6.4"));
        assert!(is_newer("v0.10.0", "0.9.9"));
        assert!(!is_newer("0.6.4", "0.6.4"));
        assert!(!is_newer("0.6.3", "0.6.4"));
        assert!(!is_newer("not-a-version", "0.6.4"));
        assert_eq!(parse_version("v1.2.3-beta.1"), Some((1, 2, 3)));
        assert_eq!(parse_version("0.7"), Some((0, 7, 0)));
    }

    #[test]
    fn parses_release_payload() {
        let payload = serde_json::json!({
            "tag_name": "v0.7.0",
            "name": "衣橱 · MAISON WARDROBE v0.7.0",
            "html_url": "https://github.com/yuanshipoem/wardrobe/releases/tag/v0.7.0",
            "published_at": "2026-12-30T08:00:00Z",
            "body": "本版更新：完整归档备份。"
        });
        let info = update_info_from_release(&payload, "0.6.4").unwrap();
        assert_eq!(info.latest, "0.7.0");
        assert!(info.has_update);
        assert!(info.url.ends_with("/v0.7.0"));
        assert!(info.notes.contains("完整归档"));

        let same = update_info_from_release(&payload, "0.7.0").unwrap();
        assert!(!same.has_update);

        let missing_tag = serde_json::json!({"name": "x"});
        assert!(update_info_from_release(&missing_tag, "0.6.4").is_none());

        let huge = serde_json::json!({"tag_name": "v9.0.0", "body": "长".repeat(3000)});
        let inf = update_info_from_release(&huge, "0.6.4").unwrap();
        assert!(inf.notes.chars().count() <= 1201);
        // 非本仓库的 URL 不会被采用，回退到标准 Release 地址
        let bad_url = serde_json::json!({"tag_name": "v9.0.0", "html_url": "https://evil.example/x"});
        assert!(update_info_from_release(&bad_url, "0.6.4").unwrap().url.starts_with("https://github.com/yuanshipoem/wardrobe/releases/"));
    }
}
