"""Strict decoder for the research producer. No diagnostic or proof verdict inference."""
import re
from urllib.parse import unquote

PIN = "3237c1496bb7566637d2bacf51c67d8c984d4e56"
SCHEMA = "sidefang.origins.v2"
LIMIT = 8 * 1024 * 1024


def require(ok, message):
    if not ok:
        raise ValueError(message)


def uint(value, bits=32):
    require(re.fullmatch(r"0|[1-9][0-9]{0,19}", value) and int(value) < 1 << bits, "bad integer")
    return int(value)


def atom(value):
    require(not re.search(r"%(?!25|09|0A|0D)", value), "bad escaping")
    return unquote(value, errors="strict")


# Letters are positional argument types: reference to a node, unsigned ID, text.
KINDS = {
    "global": "tt", "universe-at": "t", "level": "t", "number": "t", "wide": "t",
    "universe": "t", "above": "t", "body-universe": "", "own-universe": "",
    "above-both": "", "unknown-hole": "", "bound": "ut", "apply": "rr", "lambda": "utr",
    "pi": "utrr", "instance-pi": "utrr", "pair": "rr", "project": "rt", "field": "tutrr",
    "empty": "t", "opened": "r", "cases": "tr", "let": "utrr", "let-instance": "rr",
    "snippet": "uutt", "given": "utrr", "filled": "r", "higher-ranked": "uu",
    "lemma-proof": "ur",
}


def graph(take, peek, roots):
    nodes, links = {}, {}
    while peek() == "node":
        key, tag, *args = take("node")
        key = uint(key)
        require(key not in nodes and len(nodes) < 16384, "duplicate or oversized node set")
        spec = KINDS.get(tag)
        if tag == "global-at" and 2 <= len(args) <= 10:
            spec = "t" * len(args)
        if tag == "known" and len(args) in (3, 5):
            spec = "uut" if len(args) == 3 else "uutut"
        require(spec is not None and len(spec) == len(args), "invalid node")
        fields = [atom(v) if k == "t" else uint(v) for v, k in zip(args, spec)]
        nodes[key] = [tag, *fields]
        links[key] = [v for v, k in zip(fields, spec) if k == "r"]
    pending = [(key, False) for key in roots]
    active, seen = set(), set()
    while pending:
        key, leaving = pending.pop()
        require(key in links, "missing node")
        if leaving:
            active.remove(key)
            seen.add(key)
        elif key not in seen:
            require(key not in active, "cyclic node graph")
            active.add(key)
            pending.append((key, True))
            pending.extend((child, False) for child in links[key])
    require(len(seen) == len(nodes), "unreachable node")
    return nodes


def decode(data, crate, owner):
    require(0 < len(data) <= LIMIT and data.endswith(b"\n") and b"\r" not in data, "bad frame")
    lines = iter(data.decode("utf-8")[:-1].split("\n"))
    row = next(lines, None)

    def peek():
        return row.partition("\t")[0] if row is not None else None

    def take(tag):
        nonlocal row
        require(peek() == tag, f"expected {tag}, got {peek()}")
        parts = row.split("\t")[1:]
        row = next(lines, None)
        return parts

    pin, name, selected, mode, avx = take(SCHEMA)
    name, selected = atom(name), atom(selected)
    require((pin, name, selected, mode) == (PIN, crate, owner, "trial-no-callees"), "selection mismatch")
    require(avx in ("true", "false"), "unexpected target")
    files, goals, keys, items = {}, [], set(), set()
    while peek() == "file":
        number, path = take("file")
        index = uint(number)
        require(path and index not in files, "bad module")
        files[index] = atom(path)
    while peek() == "goal":
        item, actual, goal, point, route = take("goal")
        uint(item, 64)
        items.add(item)
        actual, goal, route = map(atom, (actual, goal, route))
        require(actual == owner and len(items) == 1, "ambiguous owner")
        require(goal and goal not in keys, "ambiguous goal")
        keys.add(goal)
        if route.startswith("shared:"):
            _, subject, answer = route.split(":", 2)
            uint(subject, 64)
            require(answer, "missing shared answer")
        else:
            require(route in ("whole", "written", "unselected", "tactic", "generator-default"),
                    "unknown route")
        site = None
        if peek() == "site":
            src, off, size, outer, pos, length = map(uint, take("site"))
            require(off and size and off + size < 2**32 and pos + length < 2**32, "bad span")
            site = {"raw": [src, off, size], "placed": [outer, pos, length]}
        root, binder, record = take("root")
        require(record in ("true", "false"), "invalid context")
        entries = []
        ids = set()
        while peek() == "bind":
            entry, number, label, ty, display = take("bind")
            require(record == "true" and entry not in ids and len(entries) < 1024, "bad binding")
            ids.add(entry)
            entries.append({"entry": uint(entry), "binder": uint(number), "name": atom(label),
                            "type": uint(ty), "display": atom(display)})
        nodes = graph(take, peek, [uint(root), *(e["type"] for e in entries)])
        display, = take("display")
        require(not take("close"), "bad goal trailer")
        goals.append({"item": item, "owner": actual, "name": goal, "point": uint(point),
                      "route": route, "site": site, "root": uint(root), "binder": uint(binder),
                      "context": entries if record == "true" else None, "nodes": nodes,
                      "display": atom(display)})
    companions, seen = [], set()
    while peek() in ("manual", "inferred", "shared"):
        kind = peek()
        item, actual, *fields = take(kind)
        uint(item, 64)
        items.add(item)
        require(atom(actual) == owner and len(items) == 1, "companion owner mismatch")
        entry = {"kind": kind, "item": item, "owner": owner, "root": None,
                 "point": None, "site": None, "context": None}
        if kind == "manual":
            name, subject = map(atom, fields)
            require(name and subject, "missing manual entry")
            entry.update(name=name, entrySubject=subject)
            key = (kind, name)
        elif kind == "inferred":
            method, display, count, *names = fields
            uint(method, 64)
            require(uint(count) == len(names) and all(names), "incomplete inferred contract")
            entry.update(method=method, display=atom(display), pre=list(map(atom, names)))
            key = (kind, method)
        else:
            goal, subject, answer, groups = fields
            uint(subject, 64)
            goal, answer = atom(goal), atom(answer)
            require(goal and answer and uint(groups) > 0, "missing shared request")
            parts = []
            for _ in range(uint(groups)):
                count, *claims = take("group")
                require(uint(count) == len(claims) and claims and all(claims), "missing shared claims")
                parts.append(list(map(atom, claims)))
            entry.update(goal=goal, subject=subject, answer=answer, parts=parts)
            key = (kind, goal)
        require(key not in seen, "duplicate companion")
        seen.add(key)
        companions.append(entry)
    requests = {c["goal"]: f'shared:{c["subject"]}:{c["answer"]}'
                for c in companions if c["kind"] == "shared"}
    for goal in goals:
        if goal["route"].startswith("shared:"):
            require(requests.get(goal["name"]) == goal["route"], "unmatched shared route")
    count, extra = take("end")
    require(uint(count) == len(goals) and uint(extra) == len(companions) and row is None,
            "observation count mismatch or trailing records")
    return {"schema": SCHEMA, "pin": pin, "crate": name, "owner": selected, "selection": mode,
            "scope": "selected", "companions": companions,
            "unsupported": ["companion-graphs", "companion-contexts", "companion-sites"],
            "coverage": "observed" if goals or companions else "unobserved", "avx512": avx == "true",
            "files": files, "goals": goals}
