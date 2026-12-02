//! Request-schema checks for constrained decoding. They run before any model work and
//! fail closed on anything the decoder would reject or silently drop; error messages
//! never carry schema content.

use std::collections::HashSet;

use llguidance::{JsonCompileOptions, api::TopLevelGrammar};
use serde_json::{Map, Value};

pub const MAX_SCHEMA_BYTES: usize = 256 * 1024;
pub const MAX_SCHEMA_NODES: usize = 5_000;
pub const MAX_SCHEMA_DEPTH: usize = 48;
const SCALAR_TYPES: [&str; 7] = ["object", "array", "string", "number", "integer", "boolean", "null"];

#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct UnsupportedJsonSchema(pub String);

fn unsupported<T>(message: &str) -> Result<T, UnsupportedJsonSchema> {
    Err(UnsupportedJsonSchema(message.to_owned()))
}

fn definitions(root: &Map<String, Value>) -> Map<String, Value> {
    for key in ["definitions", "$defs"] {
        if let Some(Value::Object(map)) = root.get(key) {
            return map.clone();
        }
    }
    Map::new()
}

fn non_negative_integer(value: &Value) -> bool {
    value.as_u64().is_some()
}

struct Walker<'a> {
    definitions: &'a Map<String, Value>,
    nodes: usize,
}

impl Walker<'_> {
    fn walk(&mut self, node: &Value, depth: usize, resolving: &HashSet<String>) -> Result<(), UnsupportedJsonSchema> {
        self.nodes += 1;
        if self.nodes > MAX_SCHEMA_NODES || depth > MAX_SCHEMA_DEPTH {
            return unsupported("JSON schema is too complex");
        }
        if matches!(node, Value::Bool(_)) {
            return Ok(());
        }
        let Value::Object(node) = node else {
            return unsupported("JSON schema node must be an object");
        };
        for keyword in ["anyOf", "oneOf", "allOf"] {
            if let Some(options) = node.get(keyword) {
                let Some(list) = options.as_array().filter(|l| !l.is_empty()) else {
                    return unsupported(&format!("{keyword} must be a non-empty list"));
                };
                for option in list {
                    self.walk(option, depth + 1, resolving)?;
                }
                if keyword == "anyOf" {
                    return Ok(());
                }
            }
        }
        if node.contains_key("const") {
            return Ok(());
        }
        let node_type = node.get("type").filter(|t| !t.is_null());
        if let Some(reference) = node.get("$ref")
            && node_type.is_none()
        {
            let Some(reference) = reference.as_str() else {
                return unsupported("$ref must be a string");
            };
            let name = reference.rsplit('/').next().unwrap_or(reference);
            let Some(target) = self.definitions.get(name) else {
                return unsupported("$ref target is not defined");
            };
            if !resolving.contains(name) {
                // Recursive schemas are checked once.
                let mut next = resolving.clone();
                next.insert(name.to_owned());
                self.walk(target, depth + 1, &next)?;
            }
            return Ok(());
        }
        if let Some(enum_values) = node.get("enum").filter(|e| !e.is_null()) {
            let Some(list) = enum_values.as_array().filter(|l| !l.is_empty()) else {
                return unsupported("enum must be a non-empty list");
            };
            let strings = list.iter().all(Value::is_string);
            let numbers = list.iter().all(Value::is_number);
            if !(strings || numbers) {
                return unsupported("enum values must be all strings or all numbers");
            }
            if node_type.is_none() || node_type.and_then(Value::as_str) == Some("string") {
                return Ok(());
            }
        }
        let Some(node_type) = node_type else {
            let has_one_of =
                node.get("oneOf").is_some_and(|v| !v.is_null() && v.as_array().is_none_or(|l| !l.is_empty()));
            let has_all_of =
                node.get("allOf").is_some_and(|v| !v.is_null() && v.as_array().is_none_or(|l| !l.is_empty()));
            if has_one_of || has_all_of {
                return Ok(());
            }
            return unsupported("JSON schema node has no supported type");
        };
        let types: Vec<&Value> = match node_type {
            Value::Array(list) => list.iter().collect(),
            other => vec![other],
        };
        if types.is_empty() || types.iter().any(|t| t.as_str().is_none_or(|name| !SCALAR_TYPES.contains(&name))) {
            return unsupported("Unsupported JSON schema type");
        }
        let has = |name: &str| types.iter().any(|t| t.as_str() == Some(name));

        if has("string")
            && let Some(pattern) = node.get("pattern").filter(|p| !p.is_null())
        {
            let Some(pattern) = pattern.as_str() else {
                return unsupported("pattern must be a string");
            };
            if regex::Regex::new(pattern).is_err() {
                return unsupported("pattern is not a valid expression");
            }
            let truthy = |key: &str| {
                node.get(key)
                    .is_some_and(|v| v.as_u64().is_some_and(|n| n != 0) || v.as_f64().is_some_and(|n| n != 0.0))
            };
            if truthy("minLength") || truthy("maxLength") {
                return unsupported("pattern with length bounds is not supported");
            }
        }
        if has("object") {
            match node.get("properties") {
                None | Some(Value::Null) => {}
                Some(Value::Object(properties)) => {
                    for child in properties.values() {
                        self.walk(child, depth + 1, resolving)?;
                    }
                }
                Some(_) => return unsupported("properties must be an object"),
            }
            if let Some(additional @ Value::Object(_)) = node.get("additionalProperties") {
                self.walk(additional, depth + 1, resolving)?;
            }
        }
        if has("array") {
            match node.get("items") {
                Some(items @ Value::Object(_)) => self.walk(items, depth + 1, resolving)?,
                None | Some(Value::Null) | Some(Value::Bool(_)) => {}
                Some(_) => return unsupported("tuple-form items are not supported"),
            }
            for bound in ["minItems", "maxItems"] {
                if let Some(value) = node.get(bound).filter(|v| !v.is_null())
                    && !non_negative_integer(value)
                {
                    return unsupported(&format!("{bound} must be a non-negative integer"));
                }
            }
        }
        Ok(())
    }
}

/// Declared-properties-only objects: an object schema that lists `properties` and says nothing
/// about `additionalProperties` is closed, as the previous decoder (LM Format Enforcer)
/// did. Plain JSON Schema would let the model invent keys until it runs out of tokens.
fn close_objects(node: &mut Value) {
    let Value::Object(map) = node else { return };
    if map.get("properties").is_some_and(Value::is_object) && !map.contains_key("additionalProperties") {
        map.insert("additionalProperties".into(), Value::Bool(false));
    }
    for keyword in ["properties", "patternProperties", "$defs", "definitions"] {
        if let Some(Value::Object(children)) = map.get_mut(keyword) {
            children.values_mut().for_each(close_objects);
        }
    }
    for keyword in ["items", "additionalProperties", "not", "if", "then", "else"] {
        if let Some(child) = map.get_mut(keyword) {
            close_objects(child);
        }
    }
    for keyword in ["anyOf", "oneOf", "allOf"] {
        if let Some(Value::Array(children)) = map.get_mut(keyword) {
            children.iter_mut().for_each(close_objects);
        }
    }
}

/// The grammar the decoder enforces for a request schema: objects are closed (see
/// `close_objects`), root `x-guidance` overrides are dropped and replaced by the service's own
/// whitespace policy (at most one whitespace character between JSON tokens).
pub fn grammar_for(schema: &Value) -> Value {
    let mut schema = schema.clone();
    close_objects(&mut schema);
    if let Value::Object(map) = &mut schema {
        map.remove("x-guidance");
    }
    let options = JsonCompileOptions {
        whitespace_flexible: true,
        whitespace_pattern: Some("[ \\n\\r\\t]?".to_owned()),
        ..JsonCompileOptions::default()
    };
    options.apply_to(&mut schema);
    schema
}

pub fn validate_decoding_schema(schema: &Value) -> Result<(), UnsupportedJsonSchema> {
    let Value::Object(root) = schema else {
        return unsupported("JSON schema must be a non-empty object");
    };
    if root.is_empty() {
        return unsupported("JSON schema must be a non-empty object");
    }
    let encoded =
        serde_json::to_string(schema).map_err(|_| UnsupportedJsonSchema("JSON schema is not valid JSON".into()))?;
    if encoded.len() > MAX_SCHEMA_BYTES {
        return unsupported("JSON schema is too large");
    }
    let defs = definitions(root);
    Walker { definitions: &defs, nodes: 0 }.walk(schema, 0, &HashSet::new())?;
    // The decoder itself must be able to compile the schema.
    compile_check(schema)
}

fn compile_check(schema: &Value) -> Result<(), UnsupportedJsonSchema> {
    let grammar = TopLevelGrammar::from_json_schema(grammar_for(schema));
    let compiled = llguidance::api::GrammarInit::Serialized(grammar).to_internal(None, Default::default());
    compiled.map(|_| ()).map_err(|_| UnsupportedJsonSchema("JSON schema is not supported by the decoder".into()))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn check(schema: Value) -> Result<(), String> {
        validate_decoding_schema(&schema).map_err(|e| e.0)
    }

    #[test]
    fn typical_extraction_schema_is_accepted() {
        assert!(
            check(json!({
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "skills": {"type": "array", "items": {"type": "string"}, "maxItems": 10},
                    "level": {"enum": ["junior", "senior"]},
                    "years": {"type": ["integer", "null"]}
                },
                "required": ["name"]
            }))
            .is_ok()
        );
    }

    #[test]
    fn refs_resolve_against_definitions_including_recursive_ones() {
        assert!(
            check(json!({
                "$defs": {"node": {"type": "object", "properties": {"child": {"$ref": "#/$defs/node"}}}},
                "$ref": "#/$defs/node"
            }))
            .is_ok()
        );
        assert_eq!(check(json!({"$ref": "#/$defs/missing"})).unwrap_err(), "$ref target is not defined");
    }

    #[test]
    fn structural_problems_are_reported_without_schema_content() {
        assert_eq!(check(json!({})).unwrap_err(), "JSON schema must be a non-empty object");
        assert_eq!(check(json!([])).unwrap_err(), "JSON schema must be a non-empty object");
        assert_eq!(check(json!({"description": "x"})).unwrap_err(), "JSON schema node has no supported type");
        assert_eq!(check(json!({"type": "date"})).unwrap_err(), "Unsupported JSON schema type");
        assert_eq!(check(json!({"enum": ["a", 1]})).unwrap_err(), "enum values must be all strings or all numbers");
        assert_eq!(
            check(json!({"type": "array", "items": [{"type": "string"}]})).unwrap_err(),
            "tuple-form items are not supported"
        );
        assert_eq!(
            check(json!({"type": "array", "maxItems": -1})).unwrap_err(),
            "maxItems must be a non-negative integer"
        );
        assert_eq!(check(json!({"anyOf": []})).unwrap_err(), "anyOf must be a non-empty list");
    }

    #[test]
    fn pattern_rules() {
        assert!(check(json!({"type": "string", "pattern": "^[a-z]+$"})).is_ok());
        assert_eq!(check(json!({"type": "string", "pattern": "("})).unwrap_err(), "pattern is not a valid expression");
        assert_eq!(
            check(json!({"type": "string", "pattern": "a", "maxLength": 3})).unwrap_err(),
            "pattern with length bounds is not supported"
        );
    }

    #[test]
    fn size_and_depth_limits() {
        let mut deep = json!({"type": "string"});
        for _ in 0..60 {
            deep = json!({"type": "object", "properties": {"a": deep}});
        }
        assert_eq!(check(deep).unwrap_err(), "JSON schema is too complex");
        let huge = json!({"type": "string", "description": "x".repeat(MAX_SCHEMA_BYTES + 1)});
        assert_eq!(check(huge).unwrap_err(), "JSON schema is too large");
    }

    #[test]
    fn objects_with_declared_properties_are_closed_unless_the_schema_says_otherwise() {
        let grammar = grammar_for(&json!({
            "type": "object",
            "properties": {
                "a": {"type": "object", "properties": {"x": {"type": "string"}}},
                "b": {"type": "array", "items": {"type": "object", "properties": {"y": {"type": "string"}}}},
                "properties": {"type": "string"},
                "open": {"type": "object", "properties": {}, "additionalProperties": true}
            },
            "$defs": {"d": {"type": "object", "properties": {"z": {"type": "string"}}}}
        }));
        assert_eq!(grammar["additionalProperties"], false);
        assert_eq!(grammar["properties"]["a"]["additionalProperties"], false);
        assert_eq!(grammar["properties"]["b"]["items"]["additionalProperties"], false);
        assert_eq!(grammar["$defs"]["d"]["additionalProperties"], false);
        assert_eq!(grammar["properties"]["open"]["additionalProperties"], true, "explicit choices are kept");
        assert!(
            grammar["properties"]["properties"].get("additionalProperties").is_none(),
            "a property named properties is not a schema"
        );
    }

    #[test]
    fn user_supplied_guidance_overrides_are_replaced() {
        let grammar = grammar_for(&json!({"type": "string", "x-guidance": {"whitespace_flexible": false}}));
        assert_eq!(grammar["x-guidance"]["whitespace_pattern"], "[ \\n\\r\\t]?");
        assert_eq!(grammar["x-guidance"]["whitespace_flexible"], true);
    }
}
