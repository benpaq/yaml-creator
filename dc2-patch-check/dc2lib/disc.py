"""Reads and edits the Dark Cloud 2 disc image. Standard library only.

Only a handful of small files change, and always in place, so nothing has to be repacked: a patched copy is the clean
image plus a few kilobytes. Edits are collected in memory first and written in one go.
"""
import os
import shutil
import struct
from typing import Dict, Iterator, List, Tuple

SECTOR = 2048
SERIAL = "SCUS_972.13"


class DiscError(Exception):
    pass


class Disc:
    """A clean image. `edits` maps an absolute offset to the bytes that replace what is there."""

    def __init__(self, path: str):
        self.path = path
        self.file = open(path, "rb")
        self.edits: Dict[int, bytes] = {}
        self.size_at: Dict[str, int] = {}                            # file name -> where the file list keeps its size
        try:
            self.root = self._root()
            for name in (SERIAL, "DATA.HD3", "DATA.DAT"):
                if name not in self.root:
                    raise DiscError("This is not the USA version of Dark Cloud 2 (SCUS-97213).")
            self.index = self._index()
        except DiscError:
            self.close()
            raise
        except (struct.error, IndexError, UnicodeDecodeError, OSError) as e:
            self.close()
            raise DiscError(f"This file can't be read as a PS2 disc image ({e}).")

    def close(self):
        self.file.close()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def _read(self, offset: int, size: int) -> bytes:
        self.file.seek(offset)
        data = self.file.read(size)
        if len(data) != size:
            raise DiscError("The disc image is cut short.")
        return data

    def _root(self) -> Dict[str, Tuple[int, int]]:
        volume = self._read(16 * SECTOR, SECTOR)
        if volume[1:6] != b"CD001":
            raise DiscError("This is not a disc image in ISO format.")
        sector, size = struct.unpack_from("<I", volume, 158)[0], struct.unpack_from("<I", volume, 166)[0]
        data, out, at = self._read(sector * SECTOR, size), {}, 0
        while at < len(data):
            length = data[at]
            if length == 0:                                          # records never cross a sector
                at = (at // SECTOR + 1) * SECTOR
                continue
            name = data[at + 33:at + 33 + data[at + 32]].decode("latin-1").split(";")[0].upper()
            out[name] = (struct.unpack_from("<I", data, at + 2)[0] * SECTOR, struct.unpack_from("<I", data, at + 10)[0])
            at += length
        return out

    def _index(self) -> Dict[str, Tuple[int, int]]:
        """File name -> (offset in the image, size) for everything inside DATA.DAT."""
        offset, size = self.root["DATA.HD3"]
        head, start, limit = self._read(offset, size), *self.root["DATA.DAT"]
        out = {}
        for i in range(struct.unpack_from("<I", head)[0] // 16):
            name_at, length, sector = struct.unpack_from("<III", head, i * 16)
            name = head[name_at:head.index(b"\0", name_at)].decode("latin-1").replace("\\", "/").lower()
            if sector * SECTOR + length > limit:
                raise DiscError("The disc's file list doesn't match its contents.")
            if name not in out:
                out[name] = (start + sector * SECTOR, length)
                self.size_at[name] = offset + i * 16 + 4
        return out

    # -- files --------------------------------------------------------------
    def names(self, prefix: str = "", suffix: str = "") -> List[str]:
        return sorted(n for n in self.index if n.startswith(prefix) and n.endswith(suffix))

    def read(self, name: str) -> bytes:
        return self._read(*self.index[name.lower()])

    def room(self, name: str) -> int:
        """Bytes a file can grow to without reaching the next one: files fill whole sectors."""
        return -(-self.index[name.lower()][1] // SECTOR) * SECTOR

    def replace(self, name: str, data: bytes):
        """Give a file new contents, never smaller than before and never past its own sectors."""
        offset, size = self.index[name.lower()]
        if not size <= len(data) <= self.room(name):
            raise DiscError(f"{name} changed size ({size} to {len(data)}).")
        if len(data) > size:
            self.edits[self.size_at[name.lower()]] = struct.pack("<I", len(data))
            size = len(data)
        old = self._read(offset, size)
        at = 0
        while at < size:                                             # keep only the runs that changed
            if data[at] == old[at]:
                at += 1
                continue
            end = at + 1
            while end < size and data[end] != old[end]:
                end += 1
            self.edits[offset + at] = data[at:end]
            at = end

    # -- program ------------------------------------------------------------
    def program(self) -> Tuple[int, List[Tuple[int, int, int]]]:
        """Offset of the program file, and its (memory address, file offset, size) segments."""
        base, size = self.root[SERIAL]
        head = self._read(base, 52)
        if head[:4] != b"\x7fELF":
            raise DiscError("The game's program file is damaged.")
        table, count = struct.unpack_from("<I", head, 28)[0], struct.unpack_from("<H", head, 44)[0]
        segments = []
        for i in range(count):
            kind, offset, address, _, length = struct.unpack("<IIIII", self._read(base + table + 32 * i, 20))
            if kind == 1:
                segments.append((address, offset, length))
        return base, segments

    def address(self, memory: int, size: int) -> int:
        base, segments = self.program()
        for start, offset, length in segments:
            if start <= memory and memory + size <= start + length:
                return base + offset + memory - start
        raise DiscError(f"Address {memory:08X} is not part of the program file.")

    def read_memory(self, memory: int, size: int) -> bytes:
        return self._read(self.address(memory, size), size)

    def write_memory(self, memory: int, data: bytes, expect: bytes = None):
        at = self.address(memory, len(data))
        if expect is not None and self._read(at, len(expect)) != expect:
            raise DiscError(f"The program code at {memory:08X} isn't what the USA version has.")
        self.edits[at] = data


JOURNAL = b"DC2APJ1\0"


def _sidecar(target: str) -> str:
    return target + ".patchinfo"


def _read_journal(target: str) -> List[Tuple[int, int]]:
    """Where an earlier patch changed this copy, as (offset, size)."""
    with open(_sidecar(target), "rb") as f:
        data = f.read()
    if data[:8] != JOURNAL or (len(data) - 8) % 16:
        raise ValueError("unknown patch notes")
    return [struct.unpack_from("<QQ", data, at) for at in range(8, len(data), 16)]


def _same(disc: Disc, target: str, old: List[Tuple[int, int]]) -> bool:
    if old != sorted((at, len(data)) for at, data in disc.edits.items()):
        return False
    with open(target, "rb") as f:
        for at, data in disc.edits.items():
            f.seek(at)
            if f.read(len(data)) != data:
                return False
    return True


def write_copy(disc: Disc, target: str, progress=lambda done, total: None) -> bool:
    """Write the edits to `target`. Returns True if an earlier patched copy was reused instead of copied again."""
    if os.path.exists(target) and os.path.samefile(target, disc.path):
        raise DiscError("The patched copy can't replace the clean disc image.")
    total, reused = os.path.getsize(disc.path), False
    if os.path.exists(target) and os.path.getsize(target) == total:
        try:
            old = _read_journal(target)
            if _same(disc, target, old):
                return True                                          # this seed is already in place
            with open(target, "r+b") as out:
                for offset, size in old:                             # undo the earlier seed first
                    out.seek(offset)
                    out.write(disc._read(offset, size))
            reused = True
        except (OSError, ValueError):
            pass
    if not reused:
        if os.path.exists(target) and not os.path.exists(_sidecar(target)):
            raise DiscError(f"{target} already exists and wasn't made by this patcher. Move it or rename it first.")
        folder = os.path.dirname(os.path.abspath(target))
        have = shutil.disk_usage(folder).free + (os.path.getsize(target) if os.path.exists(target) else 0)
        if have < total + (64 << 20):
            raise DiscError(f"The patched copy needs {total / 1e9:.1f} GB free in {folder}.")
        with open(_sidecar(target), "wb") as f:                      # marks the file as ours, even if copying stops
            f.write(b"unfinished")
        disc.file.seek(0)
        with open(target, "wb") as out:
            done = 0
            while done < total:
                block = disc.file.read(8 << 20)
                if not block:
                    raise DiscError("The disc image is cut short.")
                out.write(block)
                done += len(block)
                progress(done, total)
    with open(_sidecar(target), "wb") as f:                          # journal before edits, so a crash can be undone
        f.write(JOURNAL + b"".join(struct.pack("<QQ", at, len(data)) for at, data in sorted(disc.edits.items())))
    with open(target, "r+b") as out:
        for offset, data in sorted(disc.edits.items()):
            out.seek(offset)
            out.write(data)
    return reused
