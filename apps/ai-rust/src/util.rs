//! Small shared helpers: canonical JSON (the hash input of every profile identity),
//! SHA-256 hex and monotonic deadlines.

use std::fmt::Write as _;

use serde_json::Value;
use sha2::{Digest, Sha256};

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for byte in digest {
        let _ = write!(out, "{byte:02x}");
    }
    out
}

/// `json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=ascii)`.
pub fn canonical_json(value: &Value, ascii: bool) -> String {
    let mut out = String::new();
    write_value(value, ascii, &mut out);
    out
}

pub fn canonical_hash(value: &Value, ascii: bool) -> String {
    sha256_hex(canonical_json(value, ascii).as_bytes())
}

fn write_value(value: &Value, ascii: bool, out: &mut String) {
    match value {
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            out.push('{');
            for (index, key) in keys.into_iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                write_string(key, ascii, out);
                out.push(':');
                write_value(&map[key], ascii, out);
            }
            out.push('}');
        }
        Value::Array(items) => {
            out.push('[');
            for (index, item) in items.iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                write_value(item, ascii, out);
            }
            out.push(']');
        }
        Value::String(text) => write_string(text, ascii, out),
        other => out.push_str(&other.to_string()),
    }
}

fn write_string(text: &str, ascii: bool, out: &mut String) {
    out.push('"');
    for ch in text.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c if ascii && (c as u32) > 0x7e => {
                let mut units = [0u16; 2];
                for unit in c.encode_utf16(&mut units) {
                    let _ = write!(out, "\\u{unit:04x}");
                }
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn canonical_json_sorts_keys_and_escapes_like_python() {
        let value = json!({"b": 1, "a": {"z": [true, null], "y": "é\n"}});
        assert_eq!(canonical_json(&value, true), r#"{"a":{"y":"\u00e9\n","z":[true,null]},"b":1}"#);
        assert_eq!(canonical_json(&value, false), "{\"a\":{\"y\":\"é\\n\",\"z\":[true,null]},\"b\":1}");
    }

    #[test]
    fn sha256_matches_known_vector() {
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn astral_characters_use_surrogate_pairs() {
        assert_eq!(canonical_json(&json!("😀"), true), r#""\ud83d\ude00""#);
    }
}
