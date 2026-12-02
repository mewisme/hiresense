//! Structured logging. Production: one redacted JSON object per line on stdout (same
//! fields as the Python service). Development: short human lines on stderr.
//! No request body, credential or document text is ever passed to this module.

use std::{
    io::Write,
    sync::atomic::{AtomicU8, Ordering},
};

use serde_json::{Map, Value, json};

const REDACTED: &str = "[REDACTED]";

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum Level {
    Debug = 10,
    Info = 20,
    Warning = 30,
    Error = 40,
}

impl Level {
    fn name(self) -> &'static str {
        match self {
            Level::Debug => "debug",
            Level::Info => "info",
            Level::Warning => "warning",
            Level::Error => "error",
        }
    }
}

static THRESHOLD: AtomicU8 = AtomicU8::new(Level::Info as u8);
static JSON_OUTPUT: AtomicU8 = AtomicU8::new(0);

pub fn configure(production: bool, level_name: &str) {
    let level = match level_name {
        "DEBUG" => Level::Debug,
        "WARNING" | "WARN" => Level::Warning,
        "ERROR" | "CRITICAL" => Level::Error,
        _ => Level::Info,
    };
    THRESHOLD.store(level as u8, Ordering::Relaxed);
    JSON_OUTPUT.store(u8::from(production), Ordering::Relaxed);
}

fn normalize_key(key: &str) -> String {
    key.to_lowercase().replace(['_', '-'], "")
}

fn is_sensitive(key: &str) -> bool {
    const KEYS: [&str; 15] = [
        "accesstoken",
        "authorization",
        "cookie",
        "email",
        "password",
        "passwordhash",
        "rawoutput",
        "rawtext",
        "refreshtoken",
        "refreshtokenhash",
        "resumetext",
        "setcookie",
        "token",
        "tokenhash",
        "apikey",
    ];
    KEYS.contains(&normalize_key(key).as_str())
}

pub fn redact(value: Value) -> Value {
    match value {
        Value::Object(map) => Value::Object(
            map.into_iter()
                .map(|(key, item)| {
                    let item = if is_sensitive(&key) { json!(REDACTED) } else { redact(item) };
                    (key, item)
                })
                .collect(),
        ),
        Value::Array(items) => Value::Array(items.into_iter().map(redact).collect()),
        other => other,
    }
}

pub fn log(level: Level, logger: &str, message: &str, fields: Value) {
    if (level as u8) < THRESHOLD.load(Ordering::Relaxed) {
        return;
    }
    if JSON_OUTPUT.load(Ordering::Relaxed) == 1 {
        let mut payload = Map::new();
        payload
            .insert("timestamp".into(), json!(chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Micros, true)));
        payload.insert("level".into(), json!(level.name()));
        payload.insert("service".into(), json!("hiresense-ai"));
        payload.insert("logger".into(), json!(logger));
        payload.insert("message".into(), json!(message));
        if let Value::Object(extra) = redact(fields) {
            payload.extend(extra);
        }
        let line = Value::Object(payload).to_string();
        let _ = writeln!(std::io::stdout().lock(), "{line}");
    } else {
        let _ = writeln!(
            std::io::stderr().lock(),
            "{} {}: {message}{}",
            level.name().to_uppercase(),
            logger,
            match &fields {
                Value::Object(map) if !map.is_empty() => format!(" {}", redact(fields.clone())),
                _ => String::new(),
            }
        );
    }
}

pub fn info(logger: &str, message: &str) {
    log(Level::Info, logger, message, Value::Null);
}

pub fn warn(logger: &str, message: &str) {
    log(Level::Warning, logger, message, Value::Null);
}

pub fn error(logger: &str, message: &str) {
    log(Level::Error, logger, message, Value::Null);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sensitive_keys_are_redacted_at_any_depth() {
        let redacted = redact(json!({
            "requestId": "r1",
            "Authorization": "Bearer x",
            "nested": [{"resume_text": "secret", "ok": 1}],
            "refresh-token": "t"
        }));
        assert_eq!(redacted["requestId"], "r1");
        assert_eq!(redacted["Authorization"], REDACTED);
        assert_eq!(redacted["nested"][0]["resume_text"], REDACTED);
        assert_eq!(redacted["nested"][0]["ok"], 1);
        assert_eq!(redacted["refresh-token"], REDACTED);
    }
}
