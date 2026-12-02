//! Chat-template rendering. The model repo's own Jinja `chat_template`
//! (`tokenizer_config.json`) is rendered with the same environment settings
//! Transformers uses (`trim_blocks`, `lstrip_blocks`, Python string methods), so the
//! prompt text is identical to `tokenizer.apply_chat_template(..., tokenize=False,
//! add_generation_prompt=True)`.

use minijinja::{Environment, Error, ErrorKind, UndefinedBehavior, context};
use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Serialize, Clone)]
pub struct TemplateMessage<'a> {
    pub role: &'a str,
    pub content: &'a str,
}

pub struct ChatTemplate {
    env: Environment<'static>,
    bos_token: String,
    eos_token: String,
}

fn token_text(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Object(map)) => map.get("content").and_then(Value::as_str).unwrap_or_default().to_owned(),
        _ => String::new(),
    }
}

fn default_template() -> String {
    // ChatML, the format of the Qwen family, used only when a repo ships no template.
    "{% for message in messages %}<|im_start|>{{ message.role }}\n{{ message.content }}<|im_end|>\n{% endfor %}{% if add_generation_prompt %}<|im_start|>assistant\n{% endif %}".to_owned()
}

impl ChatTemplate {
    /// `config` is the parsed `tokenizer_config.json`.
    pub fn from_tokenizer_config(config: &Value) -> Result<Self, Error> {
        let template = match config.get("chat_template") {
            Some(Value::String(text)) => text.clone(),
            // Named template list: `default` is the one used without tools.
            Some(Value::Array(entries)) => entries
                .iter()
                .find(|e| e.get("name").and_then(Value::as_str) == Some("default"))
                .or_else(|| entries.first())
                .and_then(|e| e.get("template").and_then(Value::as_str))
                .map(str::to_owned)
                .unwrap_or_else(default_template),
            _ => default_template(),
        };
        let mut env = Environment::new();
        env.set_trim_blocks(true);
        env.set_lstrip_blocks(true);
        env.set_undefined_behavior(UndefinedBehavior::Lenient);
        env.set_unknown_method_callback(minijinja_contrib::pycompat::unknown_method_callback);
        env.add_function("raise_exception", |message: String| -> Result<String, Error> {
            Err(Error::new(ErrorKind::InvalidOperation, message))
        });
        env.add_function("strftime_now", |format: String| -> String { chrono::Utc::now().format(&format).to_string() });
        env.add_template_owned("chat", template)?;
        Ok(Self { env, bos_token: token_text(config.get("bos_token")), eos_token: token_text(config.get("eos_token")) })
    }

    pub fn render(&self, messages: &[TemplateMessage<'_>], assistant_prefix: Option<&str>) -> Result<String, Error> {
        let template = self.env.get_template("chat")?;
        let rendered = template.render(context! {
            messages => messages,
            add_generation_prompt => true,
            bos_token => &self.bos_token,
            eos_token => &self.eos_token,
        })?;
        Ok(rendered + assistant_prefix.unwrap_or(""))
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    /// The Qwen2.5 template, verbatim from the model repo (tools branch included).
    const QWEN25: &str = "{%- if tools %}\n    {{- '<|im_start|>system\\n' }}\n    {%- if messages[0]['role'] == 'system' %}\n        {{- messages[0]['content'] }}\n    {%- else %}\n        {{- 'You are Qwen, created by Alibaba Cloud. You are a helpful assistant.' }}\n    {%- endif %}\n    {{- \"\\n\\n# Tools\\n\\nYou may call one or more functions to assist with the user query.\" }}\n{%- else %}\n    {%- if messages[0]['role'] == 'system' %}\n        {{- '<|im_start|>system\\n' + messages[0]['content'] + '<|im_end|>\\n' }}\n    {%- else %}\n        {{- '<|im_start|>system\\nYou are Qwen, created by Alibaba Cloud. You are a helpful assistant.<|im_end|>\\n' }}\n    {%- endif %}\n{%- endif %}\n{%- for message in messages %}\n    {%- if (message.role == \"user\") or (message.role == \"system\" and not loop.first) or (message.role == \"assistant\" and not message.tool_calls) %}\n        {{- '<|im_start|>' + message.role + '\\n' + message.content + '<|im_end|>' + '\\n' }}\n    {%- endif %}\n{%- endfor %}\n{%- if add_generation_prompt %}\n    {{- '<|im_start|>assistant\\n' }}\n{%- endif %}\n";

    fn template(source: &str) -> ChatTemplate {
        ChatTemplate::from_tokenizer_config(&json!({"chat_template": source, "eos_token": "<|im_end|>"})).unwrap()
    }

    #[test]
    fn qwen_template_adds_the_default_system_prompt_and_generation_prompt() {
        let out = template(QWEN25).render(&[TemplateMessage { role: "user", content: "hi" }], None).unwrap();
        assert_eq!(
            out,
            "<|im_start|>system\nYou are Qwen, created by Alibaba Cloud. You are a helpful assistant.<|im_end|>\n<|im_start|>user\nhi<|im_end|>\n<|im_start|>assistant\n"
        );
    }

    #[test]
    fn explicit_system_message_replaces_the_default_and_prefix_is_appended() {
        let out = template(QWEN25)
            .render(
                &[
                    TemplateMessage { role: "system", content: "be brief" },
                    TemplateMessage { role: "user", content: "q" },
                ],
                Some("{\"a\":"),
            )
            .unwrap();
        assert!(out.starts_with("<|im_start|>system\nbe brief<|im_end|>\n<|im_start|>user\nq<|im_end|>\n"));
        assert!(out.ends_with("<|im_start|>assistant\n{\"a\":"));
        assert!(!out.contains("Alibaba"));
    }

    #[test]
    fn missing_template_falls_back_to_chatml() {
        let out = ChatTemplate::from_tokenizer_config(&json!({}))
            .unwrap()
            .render(&[TemplateMessage { role: "user", content: "x" }], None)
            .unwrap();
        assert_eq!(out, "<|im_start|>user\nx<|im_end|>\n<|im_start|>assistant\n");
    }

    #[test]
    fn python_string_methods_work_in_templates() {
        let out = template("{{ messages[0].content.strip().startswith('a') }}")
            .render(&[TemplateMessage { role: "user", content: "  abc " }], None)
            .unwrap();
        assert_eq!(out, "True");
    }
}
