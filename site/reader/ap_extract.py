"""Describes an Archipelago world's options as plain JSON.

Used in two places: the nightly job (tools/extract_all.py) and the browser / Windows app, which
run it with Pyodide to read an .apworld that somebody adds by hand (see entry.py).

Adapted from Archi_Yaml_Manager by zBrozen (MIT License, Copyright (c) 2026 zBrozen).
https://github.com/zBrozen/Archi_Yaml_Manager - see THIRD_PARTY.md.
"""
from __future__ import annotations

import json
import os
import re
from inspect import cleandoc
from typing import Any


def json_safe(value: Any) -> Any:
    if isinstance(value, (set, frozenset)):
        return sorted((json_safe(v) for v in value), key=str)
    if isinstance(value, (list, tuple)):
        return [json_safe(v) for v in value]
    if isinstance(value, dict):
        return {str(k): json_safe(v) for k, v in value.items()}
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


# Order matters: subclasses come before the classes they extend.
KINDS = [
    ("removed", "Removed"), ("plando", "PlandoConnections"), ("plando", "PlandoTexts"), ("plando", "PlandoItems"),
    ("plando", "ItemLinks"), ("toggle", "Toggle"), ("text_choice", "TextChoice"), ("choice", "Choice"),
    ("range", "Range"), ("text", "FreeText"), ("counter", "OptionCounter"), ("dict", "OptionDict"),
    ("set", "OptionSet"), ("list", "OptionList"),
]


def option_kind(Options, option) -> str:
    for kind, class_name in KINDS:
        cls = getattr(Options, class_name, None)
        if cls is not None and issubclass(option, cls):
            return kind
    return "unknown"


def tidy_doc(text: str | None) -> str:
    """Option descriptions are written for several renderers. Keep the words, drop the markup."""
    if not text:
        return ""
    text = cleandoc(text)
    text = re.sub(r"``([^`]*)``", r"\1", text)
    text = re.sub(r"`([^`<]+?)\s*<(https?://[^>]+)>`_+", r"\1 (\2)", text)
    text = re.sub(r"\*\*([^*\n]+)\*\*", r"\1", text)
    text = re.sub(r"(?m)^\s*\.\. \w+::.*$", "", text)
    return text.strip()


def describe_option(Options, key: str, option) -> dict[str, Any]:
    kind = option_kind(Options, option)
    data: dict[str, Any] = {"id": key, "name": str(getattr(option, "display_name", key)), "kind": kind}
    if doc := tidy_doc(option.__doc__):
        data["doc"] = doc
    if not option.supports_weighting:
        data["fixed"] = True
    if int(option.visibility) != int(Options.Visibility.all):
        data["vis"] = int(option.visibility)

    default = option.default
    if kind == "toggle":
        data["default"] = bool(int(default)) if not isinstance(default, str) else default
    elif kind in ("choice", "text_choice"):
        # Sorted by id: some worlds build their choices from a set, whose order changes between runs.
        names = sorted(option.name_lookup.items(), key=lambda kv: (str(type(kv[0])), kv[0]))
        data["choices"] = [[str(name), str(option.get_option_name(value))] for value, name in names]
        canonical = set(option.name_lookup.values())
        aliases = {str(n): str(option.name_lookup.get(v, v)) for n, v in sorted(option.options.items())
                   if n not in canonical and n != "random"}
        if aliases:
            data["aliases"] = aliases
        data["default"] = str(option.name_lookup[default]) if not isinstance(default, str) \
            and default in option.name_lookup else json_safe(default)
        if isinstance(default, str) and default.lower() in canonical:
            data["default"] = default.lower()
    elif kind == "range":
        data["min"], data["max"], data["default"] = option.range_start, option.range_end, json_safe(default)
        if special := getattr(option, "special_range_names", None):
            data["special"] = [[str(k), v] for k, v in special.items()]
    else:
        data["default"] = json_safe(default)

    if kind in ("set", "list", "dict", "counter"):
        # Same rules as Archipelago's VerifyKeys: valid_keys first, then item or location names.
        if keys := sorted({str(k) for k in getattr(option, "valid_keys", []) or []}):
            data["keys"] = keys
        if getattr(option, "verify_item_name", False):
            data["names"] = "items"
        elif getattr(option, "verify_location_name", False):
            data["names"] = "locations"
        if data.get("names") and getattr(option, "convert_name_groups", False):
            data["groups"] = True
    if kind == "counter":
        for name in ("min", "max"):
            if isinstance(value := getattr(option, name, None), int):
                data["c" + name] = value
    return data


def describe_presets(Options, world, known: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """The presets a world offers, with every value written the way it belongs in a YAML."""
    result = {}
    for name, values in (getattr(world.web, "options_presets", None) or {}).items():
        preset = {}
        for key, value in values.items():
            option = known.get(key)
            if option is None:
                continue
            kind = option_kind(Options, option)
            try:
                if isinstance(value, str) and value.startswith("random"):
                    preset[key] = value
                    continue
                parsed = option.from_any(value)
                if kind == "toggle":
                    preset[key] = bool(parsed.value)
                elif kind in ("choice", "text_choice"):
                    preset[key] = str(parsed.current_key)
                else:
                    preset[key] = json_safe(parsed.value)
            except Exception:
                continue
        if preset:
            result[str(name)] = preset
    return result


def is_custom(worlds_module, world) -> bool:
    name = (world.__module__.split(".") + [""])[1]
    return any(s.name == name and not s.relative for s in worlds_module.world_sources)


def manifest_version(world) -> str | None:
    """The version from archipelago.json, even if this Archipelago is too old to accept that manifest."""
    version = getattr(world, "world_version", None)
    if version and any(version):
        return version.as_simple_string()
    import zipfile
    try:
        with zipfile.ZipFile(world.zip_path) as archive:
            names = sorted((n for n in archive.namelist() if n.endswith("archipelago.json")), key=lambda n: n.count("/"))
            manifest = json.loads(archive.read(names[0])) if names else {}
        found = manifest.get("world_version")
        return found if isinstance(found, str) and re.fullmatch(r"\d+(\.\d+)*", found) else None
    except Exception:
        return None


def usable_groups(groups: dict[str, Any], names: Any) -> list[str]:
    """Archipelago refuses a group that holds a name which doesn't exist."""
    names = set(names)
    return sorted(str(name) for name, members in (groups or {}).items() if set(members) <= names)


def describe_world(Options, game: str, world) -> dict[str, Any]:
    groups, known = [], {}
    for group_name, options in Options.get_option_groups(world, visibility_level=Options.Visibility.none).items():
        known.update(options)
        described = [describe_option(Options, key, option) for key, option in options.items()]
        described = [o for o in described if o["kind"] != "removed"]
        if described:
            groups.append({"name": str(group_name), "options": described})
    return {
        "game": game,
        "version": manifest_version(world),
        "file": os.path.basename(str(getattr(world, "zip_path", None) or "")) or None,
        "groups": groups,
        "presets": describe_presets(Options, world, known),
        "items": sorted(world.item_names),
        "item_groups": usable_groups(getattr(world, "item_name_groups", {}), world.item_names),
        "locations": sorted(world.location_names),
        "location_groups": usable_groups(getattr(world, "location_name_groups", {}), world.location_names),
    }
