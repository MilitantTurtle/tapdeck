"""Share soundboard sounds as a zip: export them already trimmed, import them without doubles.

The zip holds ordinary audio files named like the sounds, so it also plays without TapDeck. A trimmed sound goes in
as an MP3 of just the trimmed part; an untrimmed one goes in as it is. tapdeck-sounds.json next to them has the
names, volumes and ids. An id is the original file's hash plus its trim, which is how an import knows a sound it
already has. Zips come from other people: nothing in them is trusted, only file names' last part is used, sizes are
counted while reading, and nothing already here is ever overwritten.
"""
import ctypes
import hashlib
import io
import json
import logging
import os
import re
import tempfile
import time
import uuid
import zipfile

import micfx

log = logging.getLogger("tapdeck")

MANIFEST = "tapdeck-sounds.json"
MAX_ZIP = 300 * 1024 * 1024      # the zip itself
MAX_FILE = 30 * 1024 * 1024      # one sound, same as adding it by hand
MAX_TOTAL = 600 * 1024 * 1024    # everything unpacked
MAX_SOUNDS = 500
MAX_ENTRIES = 5000


# ---------------------------------------------------------------- ids and names
def _sid(raw, start=None, end=None):
    """Id of a sound: its file's content plus its trim."""
    return "%s:%s:%s" % (hashlib.sha256(raw).hexdigest(), "%.3f" % start if start else "",
                         "%.3f" % end if end is not None else "")


def _read(path):
    with open(path, "rb") as fh:
        return fh.read()


def _base(name):
    """A sound's name as a safe Windows file name, without extension."""
    b = re.sub(r'[<>:"/\\|?*\x00-\x1f\x7f]+', "_", str(name)).strip(" ._")[:60].strip(" ._") or "sound"
    return b + "_" if b.split(".")[0].strip().upper() in micfx.WIN_RESERVED else b


def _free(base, ext, taken):
    """base+ext, or "base (2)"+ext... when taken (a set of lower-case names) has it. Returns the base used."""
    b, i = base, 2
    while (b + ext).lower() in taken:
        b = "%s (%d)" % (base[:54].strip(" ._"), i)
        i += 1
    return b


# ---------------------------------------------------------------- export
def _mp3(data):
    out = io.BytesIO()
    micfx.sf.write(out, data, micfx.RATE, format="MP3", subtype="MPEG_LAYER_III",
                   bitrate_mode="CONSTANT", compression_level=0.2)
    return out.getvalue()


def downloads_dir():
    """This user's Downloads folder (it may have been moved off C:)."""
    try:
        guid = (ctypes.c_byte * 16).from_buffer_copy(uuid.UUID("{374DE290-123F-4565-9164-39C4925E467B}").bytes_le)
        p = ctypes.c_wchar_p()
        if ctypes.windll.shell32.SHGetKnownFolderPath(ctypes.byref(guid), 0, None, ctypes.byref(p)) == 0:
            path = p.value
            ctypes.windll.ole32.CoTaskMemFree(p)
            if path and os.path.isdir(path):
                return path
    except (AttributeError, OSError):
        pass
    path = os.path.join(os.path.expanduser("~"), "Downloads")
    return path if os.path.isdir(path) else os.path.expanduser("~")


def export(mic, files=None, folder=None):
    """Write the chosen sounds (None = all) to a new zip in Downloads. Returns {path, count, failed: [names]}."""
    sounds = mic.sounds()
    if files is not None:
        want = {f for f in files if isinstance(f, str)}
        sounds = [s for s in sounds if s["file"] in want]
    if not sounds:
        raise ValueError("Pick at least one sound to export")
    folder = folder or downloads_dir()
    taken = {n.lower() for n in os.listdir(folder)}
    path = os.path.join(folder, _free("TapDeck sounds " + time.strftime("%Y-%m-%d"), ".zip", taken) + ".zip")
    names, listed, failed = set(), [], []
    part = path + ".part"
    try:
        with zipfile.ZipFile(part, "w", zipfile.ZIP_STORED) as z:  # audio doesn't get smaller by zipping
            for s in sounds:
                try:
                    p = os.path.join(mic.dir, s["file"])
                    raw, ext = _read(p), os.path.splitext(s["file"])[1].lower()
                    ids = [_sid(raw, s["start"], s["end"])]
                    if s["trimmed"]:
                        cut = mic._slice_audio(mic._decode_raw(p), s["start"], s["end"])
                        if not len(cut):
                            raise ValueError("the trimmed part is empty")
                        raw, ext = _mp3(cut), ".mp3"
                    else:  # still the sound it was imported as
                        ids += (mic.s["sounds"].get(s["file"]) or {}).get("ids") or []
                except Exception as e:
                    log.warning("export: %s: %s", s["file"], e)
                    failed.append(s["name"])
                    continue
                base = _free(_base(s["name"]), ext, names)
                names.add((base + ext).lower())
                z.writestr(base + ext, raw)
                listed.append({"file": base + ext, "name": s["name"], "vol": s["vol"], "ids": ids})
            if not listed:
                raise RuntimeError("None of those sounds could be read")
            z.writestr(MANIFEST, json.dumps({"tapdeck": "sounds", "version": 1, "sounds": listed},
                                            ensure_ascii=False, indent=1))
        os.rename(part, path)  # never replaces a file
    finally:
        if os.path.exists(part):
            os.remove(part)
    log.info("exported %d sounds, %d failed", len(listed), len(failed))
    return {"path": path, "count": len(listed), "failed": failed}


# ---------------------------------------------------------------- import
def _is_audio(raw):
    """Whether this really is audio by its content. ffmpeg would also open playlists that point at other files."""
    h = raw[:16]
    if (h[:4] in (b"OggS", b"fLaC", b"\x1aE\xdf\xa3", b"0&\xb2u") or h[:3] == b"ID3" or h[4:8] == b"ftyp"
            or (h[:4] in (b"RIFF", b"RF64") and h[8:12] == b"WAVE") or (h[:4] == b"FORM" and h[8:12] in (b"AIFF", b"AIFC"))
            or (len(h) > 1 and h[0] == 0xFF and h[1] & 0xE0 == 0xE0)):
        ok = True
    else:
        ok = False
    try:
        inf = micfx.sf.info(io.BytesIO(raw))
        # a tiny file can claim to be hours of many-channel sound
        return inf.channels <= 2 or inf.frames * inf.channels <= 2 * micfx.MAX_SOUND_S * 192000
    except Exception:
        return ok


def _entry(z, info, limit):
    """Unpack one file, counting real bytes (the sizes written in a zip can lie)."""
    if info.file_size > limit:
        raise ValueError("too big")
    with z.open(info) as fh:
        raw = fh.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("too big")
    return raw


def _manifest(z, infos):
    """{zip file name: {name, vol, ids}} from tapdeck-sounds.json, keeping only values that make sense."""
    info = next((i for i in infos if i.filename == MANIFEST), None)
    if info is None:
        return {}
    out = {}
    try:
        for s in json.loads(_entry(z, info, 2 * 1024 * 1024).decode("utf-8"))["sounds"]:
            vol = s.get("vol")
            ok = isinstance(vol, (int, float)) and not isinstance(vol, bool) and 0 <= vol <= 200
            out[str(s["file"])] = {
                "name": re.sub(r"[\x00-\x1f\x7f]+", " ", str(s.get("name") or "")).strip()[:60],
                "vol": int(vol) if ok else 100,
                "ids": [i for i in s.get("ids") or [] if isinstance(i, str) and len(i) <= 120][:10]}
    except Exception as e:  # the audio is still good without it
        log.warning("import: unreadable %s: %s", MANIFEST, e)
    return out


def _have(mic):
    """Ids of every sound here."""
    ids = set()
    for s in mic.sounds():
        try:
            ids.add(_sid(_read(os.path.join(mic.dir, s["file"])), s["start"], s["end"]))
        except OSError:
            continue
        ids.update((mic.s["sounds"].get(s["file"]) or {}).get("ids") or [])
    return ids


def _store(mic, raw, ext, name, vol, ids):
    fd, tmp = tempfile.mkstemp(ext)  # try it outside the sounds folder and the lock: decoding can take a second
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(raw)
        if not len(mic._decode_raw(tmp)):
            raise ValueError("it's empty")
    finally:
        os.remove(tmp)
    with mic.lock:
        labels = {s["name"].lower() for s in mic.sounds()}
        name = _free(name, "", labels)
        f = _free(_base(name), ext, {n.lower() for n in os.listdir(mic.dir)}) + ext
        with open(os.path.join(mic.dir, f), "xb") as fh:
            fh.write(raw)
        mic.s["sounds"][f] = {"name": name, "vol": vol, "added": time.time(), "ids": ids}
        if mic.s.get("soundsOrder") and f not in mic.s["soundsOrder"]:
            mic.s["soundsOrder"].append(f)
        mic._save()
    return f


def import_zip(mic, fh):
    """Add the sounds in a zip that aren't here yet. Returns {added: [files], skipped: n, failed: [names]}."""
    try:
        z = zipfile.ZipFile(fh)
    except (zipfile.BadZipFile, ValueError, NotImplementedError):
        raise ValueError("That isn't a zip file TapDeck can read")
    added, skipped, failed, total = [], 0, [], 0
    with z:
        infos = z.infolist()
        if len(infos) > MAX_ENTRIES:
            raise ValueError("That zip has too many files in it")
        known, audio = _manifest(z, infos), []
        for i in infos:
            base = re.split(r"[/\\]", i.filename)[-1]
            if i.is_dir() or base.startswith(".") or "__MACOSX" in i.filename:
                continue
            if os.path.splitext(base)[1].lower() in micfx.SOUND_EXT:
                audio.append((i, base))
        if not audio:
            raise ValueError("There are no sounds in that zip")
        if len(audio) > MAX_SOUNDS:
            raise ValueError("That zip has more than %d sounds in it" % MAX_SOUNDS)
        have = _have(mic)
        for i, base in audio:
            stem, ext = os.path.splitext(base)
            m = known.get(i.filename) or {}
            name = m.get("name") or re.sub(r"[\x00-\x1f\x7f]+", " ", stem).strip()[:60] or "sound"
            if i.flag_bits & 1:
                raise ValueError("That zip has a password: unpack it first, then drop the sounds here")
            try:
                raw = _entry(z, i, MAX_FILE)
                total += len(raw)
                if total > MAX_TOTAL:
                    raise MemoryError
                ids = [_sid(raw)] + [x for x in m.get("ids") or []]
                if have.intersection(ids):
                    skipped += 1
                    continue
                if not _is_audio(raw):
                    raise ValueError("not audio")
                added.append(_store(mic, raw, ext.lower(), name, m.get("vol", 100), ids[1:]))
                have.update(ids)
            except MemoryError:
                failed.append(name + " and anything after it (the zip is too big)")
                break
            except Exception as e:
                log.warning("import: %s: %s", base, e)
                failed.append(name)
    log.info("imported %d sounds, %d already here, %d failed", len(added), skipped, len(failed))
    return {"added": added, "skipped": skipped, "failed": failed}
