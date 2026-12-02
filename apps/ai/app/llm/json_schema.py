"""Request-schema checks for constrained decoding; they run before any model work."""

import json
import re
from typing import Any

from lmformatenforcer import JsonSchemaParser
from lmformatenforcer.characterlevelparser import CharacterLevelParserConfig

MAX_SCHEMA_BYTES = 256 * 1024
MAX_SCHEMA_NODES = 5_000
MAX_SCHEMA_DEPTH = 48
_SCALAR_TYPES = frozenset(
    {"object", "array", "string", "number", "integer", "boolean", "null"}
)


class UnsupportedJsonSchema(ValueError):
    """The schema cannot be enforced by the decoder; never carries schema content."""


def default_array_limit() -> int:
    return CharacterLevelParserConfig().max_json_array_length


def derive_array_limit(schema: Any) -> int:
    """Array cap for the decoder: the largest `maxItems` the request declares, else
    the library default. Never a fixed number chosen for one business schema."""
    largest = 0
    stack = [schema]
    while stack:
        node = stack.pop()
        if isinstance(node, dict):
            value = node.get("maxItems")
            if (
                isinstance(value, int)
                and not isinstance(value, bool)
                and value > largest
            ):
                largest = value
            stack.extend(node.values())
        elif isinstance(node, list):
            stack.extend(node)
    return largest if largest > 0 else default_array_limit()


def _definitions(root: dict[str, Any]) -> dict[str, Any]:
    for key in ("definitions", "$defs"):
        value = root.get(key)
        if isinstance(value, dict):
            return value
    return {}


def validate_decoding_schema(schema: Any) -> None:
    """Fail closed on anything the pinned decoder would reject or silently drop."""
    if not isinstance(schema, dict) or not schema:
        raise UnsupportedJsonSchema("JSON schema must be a non-empty object")
    try:
        encoded = json.dumps(schema, ensure_ascii=False, allow_nan=False)
    except (TypeError, ValueError):
        raise UnsupportedJsonSchema("JSON schema is not valid JSON") from None
    if len(encoded.encode("utf-8")) > MAX_SCHEMA_BYTES:
        raise UnsupportedJsonSchema("JSON schema is too large")

    definitions = _definitions(schema)
    nodes = 0

    def walk(node: Any, depth: int, resolving: frozenset[str]) -> None:
        nonlocal nodes
        nodes += 1
        if nodes > MAX_SCHEMA_NODES or depth > MAX_SCHEMA_DEPTH:
            raise UnsupportedJsonSchema("JSON schema is too complex")
        if node is True or node is False:
            return
        if not isinstance(node, dict):
            raise UnsupportedJsonSchema("JSON schema node must be an object")
        for keyword in ("anyOf", "oneOf", "allOf"):
            options = node.get(keyword)
            if options is not None:
                if not isinstance(options, list) or not options:
                    raise UnsupportedJsonSchema(f"{keyword} must be a non-empty list")
                for option in options:
                    walk(option, depth + 1, resolving)
                if keyword == "anyOf":
                    return
        if "const" in node:
            return
        reference = node.get("$ref")
        if reference is not None and node.get("type") is None:
            if not isinstance(reference, str):
                raise UnsupportedJsonSchema("$ref must be a string")
            name = reference.split("/")[-1]
            if name not in definitions:
                raise UnsupportedJsonSchema("$ref target is not defined")
            if name not in resolving:  # recursive schemas are checked once
                walk(definitions[name], depth + 1, resolving | {name})
            return
        node_type = node.get("type")
        enum = node.get("enum")
        if enum is not None:
            if not isinstance(enum, list) or not enum:
                raise UnsupportedJsonSchema("enum must be a non-empty list")
            numeric = all(
                isinstance(item, (int, float)) and not isinstance(item, bool)
                for item in enum
            )
            if not (all(isinstance(item, str) for item in enum) or numeric):
                raise UnsupportedJsonSchema(
                    "enum values must be all strings or all numbers"
                )
            if node_type is None or node_type == "string":
                return
        if node_type is None:
            if node.get("oneOf") or node.get("allOf"):
                return
            raise UnsupportedJsonSchema("JSON schema node has no supported type")
        types = node_type if isinstance(node_type, list) else [node_type]
        if not types or any(
            not isinstance(item, str) or item not in _SCALAR_TYPES for item in types
        ):
            raise UnsupportedJsonSchema("Unsupported JSON schema type")
        if "string" in types:
            pattern = node.get("pattern")
            if pattern is not None:
                if not isinstance(pattern, str):
                    raise UnsupportedJsonSchema("pattern must be a string")
                try:
                    re.compile(pattern)
                except re.error:
                    raise UnsupportedJsonSchema(
                        "pattern is not a valid expression"
                    ) from None
                if node.get("minLength") or node.get("maxLength"):
                    raise UnsupportedJsonSchema(
                        "pattern with length bounds is not supported"
                    )
        if "object" in types:
            properties = node.get("properties", {})
            if not isinstance(properties, dict):
                raise UnsupportedJsonSchema("properties must be an object")
            for child in properties.values():
                walk(child, depth + 1, resolving)
            additional = node.get("additionalProperties")
            if isinstance(additional, dict):
                walk(additional, depth + 1, resolving)
        if "array" in types:
            items = node.get("items")
            if isinstance(items, dict):
                walk(items, depth + 1, resolving)
            elif items is not None and not isinstance(items, bool):
                raise UnsupportedJsonSchema("tuple-form items are not supported")
            for bound in ("minItems", "maxItems"):
                value = node.get(bound)
                if value is not None and (
                    not isinstance(value, int) or isinstance(value, bool) or value < 0
                ):
                    raise UnsupportedJsonSchema(
                        f"{bound} must be a non-negative integer"
                    )

    walk(schema, 0, frozenset())
    try:
        JsonSchemaParser(schema).get_allowed_characters()
    except Exception:  # noqa: BLE001  model backends can raise anything; mapped to a typed error
        raise UnsupportedJsonSchema(
            "JSON schema is not supported by the decoder"
        ) from None
