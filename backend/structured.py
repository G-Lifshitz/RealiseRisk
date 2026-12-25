"""Read a model's JSON answer into a Pydantic model."""
from __future__ import annotations

import json
from typing import Optional, Tuple, Type, TypeVar

from pydantic import BaseModel, ValidationError

M = TypeVar("M", bound=BaseModel)


def parse_json(model: Type[M], text: str) -> Tuple[Optional[M], str]:
    """
    Read a model's reply. Returns (value, "") or (None, a short reason that can be sent back to the model).
    Text around the JSON and unknown keys are ignored, because a retry costs the user money.
    """
    try:
        obj = json.loads(text[text.find("{") : text.rfind("}") + 1])
    except ValueError:
        return None, "The reply was not a complete JSON object."
    try:
        return model.model_validate(obj), ""
    except ValidationError as e:
        errors = e.errors()

    for err in errors:
        if err["type"] == "extra_forbidden":
            *path, key = err["loc"]
            node = obj
            for step in path:
                node = node[step]
            del node[key]
    try:
        return model.model_validate(obj), ""
    except ValidationError as e:
        problems = [f"{'.'.join(map(str, err['loc']))}: {err['msg']}" for err in e.errors()[:5]]
        return None, "; ".join(problems)[:600]
