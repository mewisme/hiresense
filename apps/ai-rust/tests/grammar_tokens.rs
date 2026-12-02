//! The grammar mask must accept the canonical tokenization of any text the schema
//! allows, token by token. Needs a cached Qwen tokenizer (skipped when absent).

use std::path::PathBuf;

use llguidance::{Matcher, ParserFactory, api::TopLevelGrammar};
use serde_json::json;
use tokenizers::Tokenizer;
use toktrie_hf_tokenizers::ByteTokenizer;

fn tokenizer_path() -> Option<PathBuf> {
    let root = std::env::var("AI_MODEL_CACHE_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../ai/.cache/huggingface"));
    let snapshots = root.join("models--Qwen--Qwen2.5-3B-Instruct/snapshots");
    std::fs::read_dir(snapshots).ok()?.flatten().map(|e| e.path().join("tokenizer.json")).find(|p| p.is_file())
}

#[test]
fn canonical_tokenization_of_json_text_is_accepted_token_by_token() {
    let Some(path) = tokenizer_path() else {
        eprintln!("skipped: no cached Qwen tokenizer");
        return;
    };
    let tokenizer = Tokenizer::from_file(&path).unwrap();
    let mut bytes = ByteTokenizer::from_tokenizer(tokenizer.clone()).unwrap();
    let eos = tokenizer.token_to_id("<|im_end|>").unwrap();
    bytes.set_eos_tokens(&[eos]);
    let env = bytes.into_tok_env(Some(151_936)).unwrap();
    let factory = ParserFactory::new_simple(&env).unwrap();

    let schema = json!({
        "type": "object",
        "properties": {"fullName": {"type": "string"}, "skills": {"type": "array", "items": {"type": "string"}}},
        "required": ["fullName", "skills"]
    });
    let grammar = TopLevelGrammar::from_json_schema(hiresense_ai::llm::json_schema::grammar_for(&schema));
    let mut matcher = Matcher::new(factory.create_parser(grammar));
    assert!(matcher.get_error().is_none(), "{:?}", matcher.get_error());

    let text = "{\"fullName\": \"NGUYỄN MẬU MINH\", \"skills\": [\"TypeScript\", \"Công ty Phần mềm\"]}";
    let ids = tokenizer.encode(text, false).unwrap().get_ids().to_vec();
    for (position, id) in ids.iter().enumerate() {
        let mask = matcher.compute_mask().unwrap();
        let piece = tokenizer.decode(&[*id], false).unwrap();
        assert!(mask.is_allowed(*id), "token #{position} {id} {piece:?} is rejected by the grammar mask");
        matcher.consume_token(*id).unwrap_or_else(|e| panic!("consume #{position} {piece:?}: {e}"));
    }
    assert!(matcher.is_accepting().unwrap(), "the grammar accepts the complete document");
}

#[test]
fn declared_properties_close_the_object_so_the_model_cannot_invent_keys() {
    let Some(path) = tokenizer_path() else { return };
    let tokenizer = Tokenizer::from_file(&path).unwrap();
    let mut bytes = ByteTokenizer::from_tokenizer(tokenizer.clone()).unwrap();
    bytes.set_eos_tokens(&[tokenizer.token_to_id("<|im_end|>").unwrap()]);
    let env = bytes.into_tok_env(Some(151_936)).unwrap();
    let factory = ParserFactory::new_simple(&env).unwrap();
    let schema = json!({"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]});
    let mut matcher = Matcher::new(
        factory.create_parser(TopLevelGrammar::from_json_schema(hiresense_ai::llm::json_schema::grammar_for(&schema))),
    );
    let allowed = |text: &str, matcher: &mut Matcher| -> bool {
        let mut probe = matcher.deep_clone();
        let ids = tokenizer.encode(text, false).unwrap().get_ids().to_vec();
        ids.iter().all(|id| {
            probe.compute_mask().map(|m| m.is_allowed(*id)).unwrap_or(false) && probe.consume_token(*id).is_ok()
        })
    };
    assert!(allowed("{\"name\": \"x\"}", &mut matcher));
    assert!(!allowed("{\"name\": \"x\", \"extra\": 1}", &mut matcher), "an undeclared key is rejected");
}
