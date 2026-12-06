"""PC stats for the deck.

Preferred source is AIDA64, which may already be polling the sensors (e.g. for an LCD panel),
so reading its output costs nothing extra:
  * shared memory "AIDA64_SensorValues" (AIDA: Preferences > Hardware Monitoring >
    External Applications > Enable shared memory), or
  * the registry copy (HKCU\\Software\\FinalWire\\AIDA64\\SensorValues, "Enable writing
    sensor values to Registry").
Anything AIDA doesn't supply is filled in with cheap in-process calls (one syscall for
RAM, NVML for the GPU). Nothing runs in the background: stats are read only when the
iPad asks, and cached for a moment.
"""
import ctypes
import re
import threading
import time
import winreg
from ctypes import wintypes

import psutil

_k32 = ctypes.WinDLL("kernel32", use_last_error=True)
_k32.OpenFileMappingW.restype = wintypes.HANDLE
_k32.OpenFileMappingW.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.LPCWSTR]
_k32.MapViewOfFile.restype = ctypes.c_void_p
_k32.MapViewOfFile.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.DWORD, wintypes.DWORD, ctypes.c_size_t]
_k32.UnmapViewOfFile.argtypes = [ctypes.c_void_p]
_k32.CloseHandle.argtypes = [wintypes.HANDLE]

FILE_MAP_READ = 0x0004
_ITEM_RE = re.compile(r"<(\w+)><id>(.*?)</id><label>(.*?)</label><value>(.*?)</value></\1>", re.S)


def _aida_shared_memory():
    h = _k32.OpenFileMappingW(FILE_MAP_READ, False, "AIDA64_SensorValues")
    if not h:
        return None, ctypes.get_last_error()
    try:
        p = _k32.MapViewOfFile(h, FILE_MAP_READ, 0, 0, 0)
        if not p:
            return None, ctypes.get_last_error()
        try:
            raw = ctypes.string_at(p)  # null-terminated
        finally:
            _k32.UnmapViewOfFile(p)
    finally:
        _k32.CloseHandle(h)
    text = raw.decode("latin-1", "replace")
    items = {}
    for kind, iid, label, value in _ITEM_RE.findall(text):
        items[iid] = {"kind": kind, "label": label, "value": value}
    return items, 0


def _aida_registry():
    try:
        key = winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\FinalWire\AIDA64\SensorValues")
    except OSError:
        return None
    items = {}
    try:
        i = 0
        while True:
            try:
                name, val, _ = winreg.EnumValue(key, i)
            except OSError:
                break
            i += 1
            if name.startswith("Value."):
                iid = name[6:]
                items.setdefault(iid, {"kind": "", "label": iid})["value"] = str(val)
            elif name.startswith("Label."):
                iid = name[6:]
                items.setdefault(iid, {"kind": "", "value": ""})["label"] = str(val)
    finally:
        winreg.CloseKey(key)
    return items or None


def _num(s):
    try:
        return float(str(s).replace(",", ".").split()[0])
    except (ValueError, IndexError):
        return None


def _from_aida(items):
    """Map AIDA items onto our stat keys. IDs first, labels as a fallback."""
    out = {}

    def by_id(*ids):
        for i in ids:
            if i in items:
                v = _num(items[i]["value"])
                if v is not None:
                    return v
        return None

    def by_label(pattern):
        rx = re.compile(pattern, re.I)
        for it in items.values():
            if rx.search(it["label"]):
                v = _num(it["value"])
                if v is not None:
                    return v
        return None

    cpu = by_id("SCPUUTI")
    if cpu is None:
        cpu = by_label(r"^CPU Utili[sz]ation")
    if cpu is not None:
        out["cpu"] = cpu

    used = by_id("SUSEDMEM")
    free = by_id("SFREEMEM")
    if used is not None:
        tot = used + free if free is not None else None
        out["ram"] = {"used": used / 1024, "total": tot / 1024 if tot else None}

    vram = by_id("SGPU1USEDDEMEM", "SGPU1USEDMEM", "SVMEMUSAGE")
    if vram is None:
        vram = by_label(r"(GPU1? )?(Used )?Dedicated Memory|Used Video Memory|GPU Memory Used")
    if vram is not None:
        out["vram"] = {"used": vram / 1024}

    gpu = by_id("SGPU1UTI")
    if gpu is None:
        gpu = by_label(r"^GPU1? Utili[sz]ation")
    if gpu is not None:
        out["gpu"] = gpu

    t = by_id("TCPU", "TCPUDIO", "TCCD1")
    if t is not None:
        out["cpuTemp"] = t
    t = by_id("TGPU1")
    if t is not None:
        out["gpuTemp"] = t
    return out


# ---------- built-in fallback (only for what AIDA didn't give us) ----------
class _Nvml:
    def __init__(self):
        self.ok = False
        self.handle = None
        try:
            self.dll = ctypes.CDLL("nvml.dll")
        except OSError:
            try:
                self.dll = ctypes.CDLL(r"C:\Program Files\NVIDIA Corporation\NVSMI\nvml.dll")
            except OSError:
                return
        if self.dll.nvmlInit_v2() != 0:
            return
        h = ctypes.c_void_p()
        if self.dll.nvmlDeviceGetHandleByIndex_v2(0, ctypes.byref(h)) != 0:
            return
        self.handle = h
        self.ok = True

    def mem(self):
        class Mem(ctypes.Structure):
            _fields_ = [("total", ctypes.c_ulonglong), ("free", ctypes.c_ulonglong), ("used", ctypes.c_ulonglong)]
        m = Mem()
        if self.dll.nvmlDeviceGetMemoryInfo(self.handle, ctypes.byref(m)) != 0:
            return None
        return m.used / 2**30, m.total / 2**30

    def util(self):
        class Util(ctypes.Structure):
            _fields_ = [("gpu", ctypes.c_uint), ("memory", ctypes.c_uint)]
        u = Util()
        if self.dll.nvmlDeviceGetUtilizationRates(self.handle, ctypes.byref(u)) != 0:
            return None
        return float(u.gpu)

    def temp(self):
        t = ctypes.c_uint()
        if self.dll.nvmlDeviceGetTemperature(self.handle, 0, ctypes.byref(t)) != 0:
            return None
        return float(t.value)


class Stats:
    def __init__(self, ttl=1.5):
        self.ttl = ttl
        self.lock = threading.Lock()
        self.cache = None
        self.cache_t = 0
        self.nvml = None
        self.vram_total = None
        self.source_pref = "auto"
        self.last_aida_error = None
        psutil.cpu_percent(None)  # prime the counter

    def raw_aida(self):
        items, err = _aida_shared_memory()
        src = "shared memory"
        if items is None:
            items = _aida_registry()
            src = "registry"
        return {"source": src if items else None, "error": err, "items": items or {}}

    def _nv(self):
        if self.nvml is None:
            self.nvml = _Nvml()
        return self.nvml if self.nvml.ok else None

    def get(self):
        with self.lock:
            now = time.monotonic()
            if self.cache and now - self.cache_t < self.ttl:
                return self.cache
            out, source = {}, "built-in"
            if self.source_pref != "builtin":
                items, err = _aida_shared_memory()
                if items is None:
                    self.last_aida_error = err
                    items = _aida_registry()
                if items:
                    out = _from_aida(items)
                    source = "AIDA64"
            # fill gaps cheaply
            if "cpu" not in out:
                out["cpu"] = psutil.cpu_percent(None)
            vm = None
            if "ram" not in out or not out["ram"].get("total"):
                vm = psutil.virtual_memory()
                out["ram"] = {"used": (vm.total - vm.available) / 2**30, "total": vm.total / 2**30}
            nv = None
            if "vram" not in out or self.vram_total is None or "gpu" not in out or "gpuTemp" not in out:
                nv = self._nv()
            if nv:
                if self.vram_total is None or "vram" not in out:
                    m = nv.mem()
                    if m:
                        self.vram_total = m[1]
                        if "vram" not in out:
                            out["vram"] = {"used": m[0]}
                if "gpu" not in out:
                    g = nv.util()
                    if g is not None:
                        out["gpu"] = g
                if "gpuTemp" not in out:
                    t = nv.temp()
                    if t is not None:
                        out["gpuTemp"] = t
            if "vram" in out:
                out["vram"]["total"] = self.vram_total
            out["source"] = source
            self.cache, self.cache_t = out, now
            return out
