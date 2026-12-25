"""Convert a JSON schema into the subset that every provider's structured output accepts."""
from __future__ import annotations

import json
import re
from typing import Any, Dict, Optional

_LIMITS = ("minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength", "minItems", "maxItems")
_FENCED = re.compile(r"^\s*```(?:json)?\s*(.*?)\s*```\s*$", re.DOTALL)


class _Unsupported(Exception):
    pass


def portable_schema(schema: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """
    Inline $refs, require every property, forbid extra ones, and move limits into the description.
    Returns None when the schema can't be expressed this way (recursive or free-form objects).
    """
    defs = schema.get("$defs", {})

    def convert(node: Dict[str, Any], seen: tuple) -> Dict[str, Any]:
        if "$ref" in node:
            name = node["$ref"].rsplit("/", 1)[-1]
            if name in seen or name not in defs:
                raise _Unsupported
            return convert(defs[name], (*seen, name))

        if len(node.get("allOf", ())) == 1:
            return convert({**node["allOf"][0], **{k: v for k, v in node.items() if k != "allOf"}}, seen)

        out: Dict[str, Any] = {}
        options = node.get("anyOf") or node.get("oneOf")
        if options:
            out["anyOf"] = [convert(option, seen) for option in options]
        elif "const" in node:
            out["enum"] = [node["const"]]
        elif "enum" in node:
            out["enum"] = node["enum"]
        elif "type" not in node:
            raise _Unsupported
        if "type" in node and not options:
            out["type"] = node["type"]

        if node.get("type") == "object":
            if not node.get("properties"):
                raise _Unsupported
            out["properties"] = {name: convert(prop, seen) for name, prop in node["properties"].items()}
            out["required"] = list(node["properties"])
            out["additionalProperties"] = False
        if node.get("type") == "array":
            out["items"] = convert(node.get("items", {}), seen)

        notes = [node["description"]] if node.get("description") else []
        notes += [f"{name}: {node[name]}" for name in _LIMITS if name in node]
        if notes:
            out["description"] = "; ".join(notes)
        return out

    try:
        return convert(schema, ())
    except _Unsupported:
        return None


def with_schema_prompt(system: str, schema: Dict[str, Any]) -> str:
    """For models without structured output: describe the JSON in the prompt instead."""
    return f"{system}\n\nReply with one JSON object only, no other text. It must match this JSON schema:\n{json.dumps(schema)}"


def strip_fences(text: str) -> str:
    match = _FENCED.match(text)
    return match.group(1) if match else text
