"""Make the CUDA 12 cuBLAS and cuDNN 9 DLLs from the nvidia-*-cu12 wheels findable on Windows.

The wheels put their DLLs under site-packages/nvidia/<lib>/bin, which Windows does not search.
CTranslate2 loads them by name, so each folder goes on the DLL search path *and* on PATH, before
faster_whisper (and so ctranslate2) is imported. Same recipe as the benchmark venv; written for Wren.

A missing cuDNN sub-library makes CTranslate2 abort the whole process at the first decode (not raise),
so `cuda_problem()` checks the files up front and the caller goes straight to the CPU model instead.
"""
from __future__ import annotations

import ctypes
import os
import sys
import time
from collections.abc import Callable
from pathlib import Path

# The DLLs CTranslate2 4.x needs for float16/int8 decoding with cuDNN 9.
REQUIRED_DLLS = {
    "cublas": ("cublas64_12.dll", "cublasLt64_12.dll"),
    "cudnn": ("cudnn64_9.dll", "cudnn_ops64_9.dll", "cudnn_cnn64_9.dll"),
}

_added: list[str] = []


def nvidia_root() -> Path:
    return Path(sys.prefix) / "Lib" / "site-packages" / "nvidia"


def add_dll_directories() -> list[str]:
    """Idempotent. Adds all `site-packages/nvidia/*/bin` folders to PATH and Windows DLL search path.

    Covers cuBLAS, cuDNN 9 (including lazy-loaded sublibraries for ONNX Runtime CUDA EP), cuFFT,
    cuRAND, NVRTC, and CUDA runtime wheels.
    """
    if _added:
        return list(_added)
    root = nvidia_root()
    if not root.is_dir():
        return []
    cur_path = os.environ.get("PATH", "")
    new_paths: list[str] = []
    for sub in sorted(root.iterdir()):
        bin_dir = sub / "bin"
        if bin_dir.is_dir():
            s = str(bin_dir)
            if hasattr(os, "add_dll_directory"):
                try:
                    os.add_dll_directory(s)
                except OSError:
                    pass
            if s not in cur_path:
                new_paths.append(s)
            _added.append(s)
    if new_paths:
        os.environ["PATH"] = os.pathsep.join(new_paths) + os.pathsep + cur_path
    return list(_added)


def cuda_problem() -> str | None:
    """None if CUDA looks usable, else a short reason (no paths that could leak anything personal)."""
    for sub, names in REQUIRED_DLLS.items():
        bin_dir = nvidia_root() / sub / "bin"
        for name in names:
            if not (bin_dir / name).is_file():
                return f"{name} is missing from the runtime"
    add_dll_directories()
    try:
        import ctranslate2

        if ctranslate2.get_cuda_device_count() < 1:
            return "no CUDA GPU found"
    except Exception as e:  # noqa: BLE001 - any failure here means "no CUDA"
        return f"CUDA check failed ({type(e).__name__})"
    return None


class _NvmlMemory(ctypes.Structure):
    _fields_ = [("total", ctypes.c_ulonglong), ("free", ctypes.c_ulonglong), ("used", ctypes.c_ulonglong)]


def gpu_used_mb(index: int = 0) -> int | None:
    """Total GPU memory in use (MB) via NVML, or None. Per-process numbers are N/A under WDDM, so the
    sidecar reports the rise across model load + warm-up."""
    try:
        nvml = ctypes.WinDLL("nvml.dll")
    except OSError:
        return None
    try:
        if nvml.nvmlInit_v2() != 0:
            return None
        handle = ctypes.c_void_p()
        if nvml.nvmlDeviceGetHandleByIndex_v2(index, ctypes.byref(handle)) != 0:
            return None
        mem = _NvmlMemory()
        if nvml.nvmlDeviceGetMemoryInfo(handle, ctypes.byref(mem)) != 0:
            return None
        return int(mem.used // (1024 * 1024))
    except Exception:  # noqa: BLE001
        return None
    finally:
        try:
            nvml.nvmlShutdown()
        except Exception:  # noqa: BLE001
            pass


def settled_gpu_used_mb(
    *,
    read: Callable[[], int | None] | None = None,
    sleep: Callable[[float], None] = time.sleep,
    clock: Callable[[], float] = time.monotonic,
    interval_s: float = 0.1,
    quiet_mb: int = 32,
    max_wait_s: float = 2.0,
) -> int | None:
    """The card's usage (MB) once it stops falling: the baseline for `vram_mb`.

    Right after another sidecar exits, the driver is still freeing that process's memory, so a single
    reading counts it as used and the rise across our own load comes out too small (06c: 886 MB where
    about 2108 MB was right). Per-process numbers would avoid this but read as "not available" under
    WDDM. So: read again every `interval_s` until a reading falls by less than `quiet_mb`, at most
    `max_wait_s`. On a quiet card that is one extra reading, 100 ms."""
    read = read or gpu_used_mb
    start = clock()
    prev = read()
    if prev is None:
        return None
    while clock() - start < max_wait_s:
        sleep(interval_s)
        cur = read()
        if cur is None:
            return prev
        if prev - cur < quiet_mb:
            return min(prev, cur)
        prev = cur
    return prev
