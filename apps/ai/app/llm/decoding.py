"""JSON-schema constrained decoding (LM Format Enforcer) for one loaded model."""

from typing import Any

from lmformatenforcer import (
    CharacterLevelParserConfig,
    JsonSchemaParser,
    TokenEnforcer,
    TokenEnforcerTokenizerData,
)
from lmformatenforcer.tokenlist import TokenList

from app.core.generation import GenerationStop
from app.llm.json_schema import derive_array_limit
from app.llm.profiles import (
    FORCE_FIELD_ORDER,
    MAX_CONSECUTIVE_WHITESPACES,
    LlmProfileError,
)


class _PrivateTokenEnforcer(TokenEnforcer):
    """Pinned LMFE adapter: fail closed instead of logging document prefixes.

    LMFE 0.11.3's default error path logs the decoded prefix and substitutes EOS.
    Its Transformers adapter imports a module removed in Transformers 5.
    Keep its parser/trie/token filtering, without either unsafe path.
    """

    def _compute_allowed_tokens(self, state_tokens, state):
        allowed = TokenList(self.use_bitmask, self.vocab_size)
        key = state.parser.cache_key()
        if key is not None and key in self.allowed_token_cache:
            state.allowed_tokens = self.allowed_token_cache[key]
            return
        self._collect_allowed_tokens(
            state.parser, self.tokenizer_tree.root, allowed, state.parser.shortcut_key()
        )
        if state.parser.can_end():
            allowed.extend(
                self.eos_token_id
                if isinstance(self.eos_token_id, list)
                else [self.eos_token_id]
            )
        if not allowed:
            raise RuntimeError("Constrained decoder has no valid continuation")
        state.allowed_tokens = allowed
        if key is not None:
            self.allowed_token_cache[key] = allowed

    def _apply_new_characters(self, state, token_sequence):
        updated = self.OutputTensorState(parser=state.parser)
        token = token_sequence[-1]
        if token in self.tokenizer_tree.new_word_tokens:
            updated.current_word_tokens = [token]
            characters = self.tokenizer_tree.tokens_to_strs[token]
        else:
            updated.current_word_tokens = state.current_word_tokens + [token]
            previous = self.decoder(state.current_word_tokens)
            characters = self.decoder(updated.current_word_tokens)[len(previous) :]
        for character in characters:
            if character not in updated.parser.get_allowed_characters():
                raise RuntimeError("Constrained decoder rejected a continuation")
            updated.parser = updated.parser.add_character(character)
        return updated


class JsonSchemaDecoder:
    """Owned by one provider for the lifetime of its model. The tokenizer data is
    built on the first constrained request only, and published only when complete."""

    def __init__(self, tokenizer: Any, model: Any) -> None:
        self._tokenizer = tokenizer
        self._model = model
        self._tokenizer_data: TokenEnforcerTokenizerData | None = None

    def close(self) -> None:
        self._tokenizer = None
        self._model = None
        self._tokenizer_data = None

    def _build_tokenizer_data(self, stop: GenerationStop) -> TokenEnforcerTokenizerData:
        # Same preprocessing as the upstream integration, without its obsolete
        # Transformers import. The owned generation thread initializes it once.
        tokenizer = self._tokenizer
        zero = tokenizer.encode("0")[-1]
        special = set(tokenizer.all_special_ids)
        regular = []
        vocab_size = len(tokenizer)
        for token in range(vocab_size):
            if token % 1024 == 0:
                stop.raise_if_stopped()
            if token in special:
                continue
            after_zero = tokenizer.decode(
                [zero, token], clean_up_tokenization_spaces=False
            )[1:]
            alone = tokenizer.decode([token], clean_up_tokenization_spaces=False)
            regular.append((token, after_zero, len(after_zero) > len(alone)))
        eos = getattr(self._model.generation_config, "eos_token_id", None)
        if eos is None:
            eos = tokenizer.eos_token_id
        if eos is None:
            raise LlmProfileError("Constrained decoding requires EOS")
        if isinstance(eos, tuple):
            eos = list(eos)
        return TokenEnforcerTokenizerData(
            regular,
            lambda tokens: tokenizer.decode(
                tokens, clean_up_tokenization_spaces=False
            ).rstrip("\ufffd"),
            eos,
            False,
            vocab_size,
        )

    def prefix_allowed_tokens(self, json_schema: dict[str, Any], stop: GenerationStop):
        # Compile the request parser only inside the owned generation thread.
        stop.raise_if_stopped()
        if self._tokenizer is None:
            raise LlmProfileError("LLM tokenizer is not loaded")
        if self._tokenizer_data is None:
            self._tokenizer_data = self._build_tokenizer_data(stop)
        tokenizer_data = self._tokenizer_data
        stop.raise_if_stopped()
        parser = JsonSchemaParser(json_schema)
        enforcer = _PrivateTokenEnforcer(tokenizer_data, parser)
        # TokenEnforcer replaces parser.config during construction.
        parser.config = CharacterLevelParserConfig(
            alphabet=tokenizer_data.tokenizer_alphabet,
            max_consecutive_whitespaces=MAX_CONSECUTIVE_WHITESPACES,
            force_json_field_order=FORCE_FIELD_ORDER,
            max_json_array_length=derive_array_limit(json_schema),
        )

        def allowed_tokens(batch_id, sent):
            stop.raise_if_stopped()
            return enforcer.get_allowed_tokens(sent.tolist()).allowed_tokens

        return allowed_tokens
