"""Puts one device's layout changes on top of what others saved meanwhile (PUT /api/config, see server.py).

base is the layout the device started from, mine is what it wants to save, theirs is what's saved now.
Whatever differs between base and mine is applied to theirs. If both changed the same thing, mine wins.
"""
import copy

_GONE = object()


def merge(base, mine, theirs):
    out = _dict(base, mine, theirs, skip=("pages",))
    out["pages"] = _pages(base.get("pages") or [], mine["pages"], theirs.get("pages") or [])
    return out


def _dict(base, mine, theirs, skip=()):
    out = copy.deepcopy(theirs)
    for k in list(base) + [k for k in mine if k not in base]:
        b, m, t = base.get(k, _GONE), mine.get(k, _GONE), theirs.get(k, _GONE)
        if k in skip or m == b:
            continue
        if m is _GONE:
            out.pop(k, None)
        elif isinstance(m, dict) and isinstance(b, dict) and isinstance(t, dict):
            out[k] = _dict(b, m, t)
        elif isinstance(m, list) and isinstance(b, list) and isinstance(t, list) and t != b:
            out[k] = [x for x in t if x in m or x not in b] + [x for x in m if x not in b and x not in t]
        else:
            out[k] = copy.deepcopy(m)
    return out


def _ids(items):
    return [x.get("id") for x in items]


def _pages(base, mine, theirs):
    if theirs == base:
        return copy.deepcopy(mine)
    if any(None in _ids(ps) or len(set(_ids(ps))) != len(ps) for ps in (base, mine, theirs)):
        return copy.deepcopy(mine)  # pages can't be told apart (hand-edited file)
    b, m, t = ({p["id"]: p for p in ps} for ps in (base, mine, theirs))
    pages = {}
    for pid in list(t) + [i for i in m if i not in t]:
        if pid in t and pid in m:
            old = b.get(pid, {"buttons": []})
            pages[pid] = _dict(old, m[pid], t[pid], skip=("buttons",))
            pages[pid]["buttons"] = _buttons(old["buttons"], m[pid]["buttons"], t[pid]["buttons"])
        elif pid in t:
            if pid not in b:
                pages[pid] = copy.deepcopy(t[pid])  # they added it (if it's in base, this device deleted it)
        elif pid not in b or m[pid] != b[pid]:
            pages[pid] = copy.deepcopy(m[pid])  # added or changed here
    # the page order: this device's if it moved pages, else the saved one; the other side's extra pages go after their neighbour
    moved = [i for i in _ids(mine) if i in b] != [i for i in _ids(base) if i in m]
    lead, rest = (_ids(mine), _ids(theirs)) if moved else (_ids(theirs), _ids(mine))
    order = [i for i in lead if i in pages]
    for k, pid in enumerate(rest):
        if pid in pages and pid not in order:
            before = next((i for i in reversed(rest[:k]) if i in order), None)
            order.insert(order.index(before) + 1 if before is not None else 0, pid)
    out = [pages[i] for i in order]
    _one_each(base, mine, theirs, out)
    return out


def _one_each(base, mine, theirs, out):
    """A key that both sides moved, or one moved and the other edited, would now be on the deck twice: keep one."""
    def places(pages):
        at = {}
        for p in pages:
            for i, k in enumerate(p["buttons"]):
                if k and k.get("id"):
                    at.setdefault(k["id"], []).append((p["id"], i, k))
        return at
    b, m, t, o = places(base), places(mine), places(theirs), places(out)
    now = {p["id"]: p["buttons"] for p in out}
    for kid, spots in o.items():
        if len(spots) < 2 or len(m.get(kid, [])) > 1 or len(t.get(kid, [])) > 1:
            continue
        i_moved = kid in m and (kid not in b or m[kid][0][0] != b[kid][0][0])
        page = (m if i_moved or kid not in t else t)[kid][0][0]
        keep = next((s for s in spots if s[0] == page), spots[0])
        if kid in m and kid in b and m[kid][0][2] != b[kid][0][2]:  # edited here
            now[keep[0]][keep[1]] = copy.deepcopy(m[kid][0][2])
        for pid, i, _ in spots:
            if (pid, i) != keep[:2]:
                now[pid][i] = None


def _trim(keys):
    n = len(keys)
    while n and not keys[n - 1]:
        n -= 1
    return keys[:n]


def _buttons(base, mine, theirs):
    if _trim(theirs) == _trim(base):
        return copy.deepcopy(mine)
    if _trim(mine) == _trim(base):
        return copy.deepcopy(theirs)
    n = max(len(base), len(mine), len(theirs))
    b, m, out = (list(x) + [None] * (n - len(x)) for x in (base, mine, copy.deepcopy(theirs)))

    def find(keys, key, slot):
        if keys[slot] and (keys[slot] == key or key.get("id") and keys[slot].get("id") == key.get("id")):
            return slot
        return next((i for i, k in enumerate(keys) if k and key.get("id") and k.get("id") == key.get("id")), None)

    changed = [i for i in range(n) if m[i] != b[i]]
    todo, taken = [], {}
    for i in changed:  # lift the keys this device edited, moved or removed
        if not b[i]:
            continue
        at = find(out, b[i], i)
        if m[i] and b[i].get("id") and m[i].get("id") == b[i].get("id"):  # edited where it was
            if at is None:
                todo.append((i, m[i]))
            else:
                out[at] = copy.deepcopy(m[i])
        elif at is not None:
            taken[b[i].get("id")] = (b[i], out[at])
            out[at] = None
    for i in changed:
        if m[i] and not (b[i] and b[i].get("id") and m[i].get("id") == b[i].get("id")):
            old, now = taken.get(m[i].get("id"), (None, None))
            todo.append((i, now if m[i].get("id") and old == m[i] else m[i]))  # only moved: keep their edits to it
    for i, key in todo:
        at = i if not out[i] else next((k for k in range(n) if not out[k]), None)
        if at is None:
            out.append(copy.deepcopy(key))
        else:
            out[at] = copy.deepcopy(key)
    return out
