"""Turns a seed's settings into edits of the clean disc. Standard library only.

Everything is worked out from the player's own disc while patching, so a patch file never holds any game data.
"""
import random
import re
import struct
from typing import Callable, Dict, List, NamedTuple, Optional, Set, Tuple

from .disc import Disc, DiscError

# ------------------------------------------------------------------ program code (USA)
# A leftover network function that nothing calls makes room for the added code.
SPARE, SPARE_END = 0x00112F40, 0x00112FB0
BALANCE = SPARE_END - 4                                 # keeps the program's checksum the same, see balance_checksum
DOOR_HOOK, GIVE_HOOK, GIVE_ITEM = 0x001F0768, 0x002F07A4, 0x002F6810
LOCKED = 0x8000                                         # unused bit of a floor's flags, set by the client


def _jal(address: int) -> int:
    return 0x0C000000 | address >> 2


DOOR_CODE = [0x00021BC2,                                # srl  v1, v0, 15        locked by the client?
             0x38630001,                                # xori v1, v1, 1
             0x00431024,                                # and  v0, v0, v1
             0x03E00008,                                # jr   ra
             0x30420001]                                # andi v0, v0, 1         open and not locked
GIVE_CODE = [0x18C00003,                                # blez a2, +3            a chest that only shows its item
             0x00000000,
             0x08000000 | GIVE_ITEM >> 2,               # j    GetItem
             0x00000000,
             0x03E00008,                                # jr   ra
             0x00000000]
GIVE_AT = SPARE + 4 * len(DOOR_CODE)
# address -> (words the USA disc has there, new words). The hooks come last, so the code they call is there first.
CODE: List[Tuple[int, Optional[List[int]], List[int]]] = [
    (SPARE, None, DOOR_CODE + GIVE_CODE),
    (DOOR_HOOK, [0x9622000E, 0x30420001], [_jal(SPARE), 0x9622000E]),
    (GIVE_HOOK, [_jal(GIVE_ITEM)], [_jal(GIVE_AT)]),
]


def pnach() -> str:
    """The same code as a PCSX2 patch file, for people who keep their normal disc image."""
    lines = ["gametitle=Dark Cloud 2 (USA) [SCUS-97213]", "", "[Archipelago\\Door locks]", "author=dc2.apworld",
             "description=The dungeon map refuses floors that the Archipelago client has locked."]
    for address, _, words in CODE:
        lines += [f"patch=1,EE,{address + 4 * i:08X},word,{word:08X}" for i, word in enumerate(words)]
    return "\n".join(lines) + "\n"


def _words(words: List[int]) -> bytes:
    return struct.pack(f"<{len(words)}I", *words)


# ------------------------------------------------------------------ text scripts
def mask_comments(data: bytes) -> bytes:
    """Same length, with // comments blanked out."""
    return re.sub(rb"//[^\r\n]*", lambda m: b" " * len(m.group()), data)


def splice(data: bytes, changes: List[Tuple[int, int, bytes]]) -> bytes:
    out, at = [], 0
    for start, end, new in sorted(changes):
        out += [data[at:start], new]
        at = end
    return b"".join(out + [data[at:]])


def fit(data: bytes, size: int, room: int, name: str) -> bytes:
    """Bring an edited script back to at least `size` and at most `room` bytes. Blank space at the end is harmless,
    and comments and line breaks can go, since every command ends in a semicolon."""
    for pattern, new in ((rb"//[^\r\n]*", b""), (rb"[ \t]+(?=[\r\n])", b""), (rb"(?<=\n)[ \t]+", b""),
                         (rb"(?<=;)[\r\n]+", b"")):
        if len(data) > room:
            need = len(data) - room
            out, at = [], 0
            for m in re.finditer(pattern, data):
                if need <= 0:
                    break
                out.append(data[at:m.start()] + new)
                at = m.end()
                need -= len(m.group()) - len(new)
            data = b"".join(out) + data[at:]
    if len(data) > room:
        raise DiscError(f"{name} got too long.")
    return data + b" " * (size - len(data))


def _numbers(data: bytes, start: int, end: int) -> List[Tuple[int, int, int]]:
    """(value, start, end) of each whole number in a row of arguments."""
    return [(int(m.group()), m.start(), m.end()) for m in re.compile(rb"-?\d+").finditer(data, start, end)]


# ------------------------------------------------------------------ monsters
TABLE, ROWS, ROW = 0x0033D9E0, 344, 0xB8
LIFE, EXP, ATTACK, DROPS = 80, 86, 102, 160
MIMICS = range(245, 269)
MAX_KINDS = 6                                            # most kinds of monster any floor of the real game loads
STRENGTH = ((80, "<i"), (86, "<H"), (88, "<H"), (92, "<f"), (102, "<H"), (104, "<B"))  # life, exp, money, wear, atk, def


class Monster(NamedTuple):
    id: int
    row: int
    name: str
    model: str
    script: str
    sound: int
    life: int
    boss: int
    next_id: int
    size: int                                           # bytes the game loads for it


def _text(raw: bytes) -> str:
    return raw.split(b"\0")[0].decode("shift_jis", "replace")


def read_monsters(disc: Disc) -> Tuple[bytearray, Dict[int, Monster]]:
    table = bytearray(disc.read_memory(TABLE, ROWS * ROW))
    sizes: Dict[str, int] = {}                          # script name -> bytes of its files, models left out
    for name in disc.names("dungeon/monster/"):
        stem, _, kind = name.rsplit("/", 1)[1].partition(".")
        if kind not in ("chr",):
            sizes[stem] = sizes.get(stem, 0) + disc.index[name][1]
    out: Dict[int, Monster] = {}
    for row in range(ROWS):
        r = table[row * ROW:(row + 1) * ROW]
        if r[4] == 0:
            break
        number = struct.unpack_from("<h", r, 0)[0]
        model, script, sound = _text(r[36:52]), _text(r[52:68]), struct.unpack_from("<i", r, 72)[0]
        chr_file, snd_file = f"dungeon/monster/{model}.chr".lower(), f"snd2/mon/en_{sound:03d}.snd"
        size = 0
        if chr_file in disc.index:
            size = disc.index[chr_file][1] + sizes.get(script.lower(), 0)
            size += disc.index[snd_file][1] if sound > 0 and snd_file in disc.index else 0
        if number not in out:                           # the game uses the first row with the number
            out[number] = Monster(number, row, _text(r[4:36]), model, script, sound,
                                  struct.unpack_from("<i", r, LIFE)[0], struct.unpack_from("<b", r, 106)[0],
                                  struct.unpack_from("<i", r, 156)[0], size)
    if len(out) < 200:
        raise DiscError("The monster table isn't where the USA version has it.")
    return table, out


def load_size(monsters: Dict[int, Monster], number: int) -> Tuple[int, Set[int]]:
    """Bytes and kinds that one monster brings along."""
    total, seen = 0, set()
    while number != -1 and number in monsters and number not in seen:
        seen.add(number)
        total += monsters[number].size
        number = monsters[number].next_id
    return total, seen


def read_placement(data: bytes) -> Dict[int, List[Tuple[int, int, int]]]:
    """Floor -> (monster id, start, end) of every monster the game puts there."""
    clean, out, floor = mask_comments(data), {}, None
    for m in re.finditer(rb"\b(FLS|FLE|FL)\b([^;]*);", clean):
        numbers = _numbers(clean, *m.span(2))
        if m.group(1) == b"FLS":
            floor = numbers[0][0]
            out[floor] = []
        elif m.group(1) == b"FLE":
            floor = None
        elif floor is not None:
            if len(numbers) % 2:
                raise DiscError("A monster list has an odd number of values.")
            out[floor] += numbers[::2]
    return out


def shuffle_monsters(disc: Disc, monsters: Dict[int, Monster], table: bytearray, mode: int, rng: random.Random,
                     log: List[str]):
    """mode 1: swap within each dungeon. 2: swap with monsters of similar strength. 3: any, with matched strength.

    Every monster that stands on a floor trades places with exactly one other. The first dungeon keeps its own, since
    it teaches the game. Mimics are chests, so they stay. No floor may need more memory than the largest floor of the
    same dungeon does in the real game.
    """
    files = {d: f"dungeon/cfg_file/mos_place{d}.cfg" for d in range(1, 7)}
    text = {d: disc.read(name) for d, name in files.items()}
    floors = {(d, f): spots for d, data in text.items() for f, spots in read_placement(data).items()}
    if not floors:
        raise DiscError("No monster lists found on the disc.")

    def normal(number: int) -> bool:
        m = monsters.get(number)
        return m is not None and number not in MIMICS and not m.boss and m.size > 0

    first = {spot[0] for spot in _first_dungeon(disc)}
    kinds = {key: {n for n, _, _ in spots if normal(n)} for key, spots in floors.items()}
    fixed = {key: {n for n, _, _ in spots if not normal(n)} for key, spots in floors.items()}
    cost = {n: load_size(monsters, n) for n in monsters}
    sizes = {n: m.size for n, m in monsters.items()}

    def weigh(numbers: Set[int]) -> Tuple[int, int]:
        loaded: Set[int] = set()
        for n in numbers:
            if n in cost:
                loaded |= cost[n][1]
        return sum(sizes[n] for n in loaded), len(loaded)

    limit = {d: max(weigh(kinds[k] | fixed[k])[0] for k in floors if k[0] == d) for d in files}

    def over(key, swap: Dict[int, int]) -> int:
        size, count = weigh({swap.get(n, n) for n in kinds[key]} | fixed[key])
        return max(0, size - limit[key[0]]) + 1000000 * max(0, count - MAX_KINDS)

    def solve(pool: List[int], keys, allowed: Callable[[int, int], bool]) -> Dict[int, int]:
        """A one-to-one swap that keeps every floor small enough, found by trading pairs."""
        swap = {n: n for n in pool}                     # the real game is always a valid start
        where = {n: [k for k in keys if n in kinds[k]] for n in pool}
        if len(pool) < 2:
            return swap

        def trade(a: int, b: int, slack: int):
            if a == b or not allowed(a, swap[b]) or not allowed(b, swap[a]):
                return
            touched = set(where[a]) | set(where[b])
            before = sum(over(k, swap) for k in touched)
            swap[a], swap[b] = swap[b], swap[a]
            if sum(over(k, swap) for k in touched) > before + slack:
                swap[a], swap[b] = swap[b], swap[a]

        for slack in (1 << 40, 300000, 100000, 0):      # shuffle freely first, then only accept what still fits
            for _ in range(8 * len(pool)):
                trade(*rng.sample(pool, 2), slack)
        for _ in range(4000):                           # then work on the floors that are still too big
            bad = [k for k in keys if over(k, swap)]
            if not bad:
                break
            key = rng.choice(bad)
            mine = [n for n in sorted(kinds[key]) if n in swap]
            if mine:
                trade(rng.choice(mine), rng.choice(pool), 0 if rng.random() < 0.9 else 200000)
        return swap

    swaps: Dict[int, Dict[int, int]] = {}
    for attempt in range(30):
        if mode == 1:
            swaps = {}
            for d in files:
                keys = [k for k in floors if k[0] == d]
                swaps[d] = solve(sorted(set().union(*(kinds[k] for k in keys)) - first), keys, lambda a, b: True)
                swaps[d].update({n: n for n in first})
        else:
            pool = sorted(set().union(*kinds.values()) - first, key=lambda n: (monsters[n].life, n))
            rank = {n: i for i, n in enumerate(pool)}
            near = max(6, len(pool) // 10)
            one = solve(pool, list(floors), (lambda a, b: abs(rank[a] - rank[b]) <= near) if mode == 2
                        else lambda a, b: True)
            one.update({n: n for n in first})
            swaps = {d: one for d in files}
        if any(over(k, swaps[k[0]]) for k in floors):
            continue
        try:
            new = {}
            for d, data in text.items():
                changes = [(start, end, str(swaps[d][n]).encode()) for (dd, _), spots in floors.items() if dd == d
                           for n, start, end in spots if normal(n)]
                new[d] = fit(splice(data, changes), len(data), disc.room(files[d]), files[d])
        except DiscError:
            continue
        break
    else:
        raise DiscError("Couldn't find a monster mix that fits in the game's memory.")
    for d, data in new.items():
        disc.replace(files[d], data)
    if mode == 3:                                       # each monster takes over the strength of the one it replaces
        source = bytes(table)
        for old, newer in swaps[1].items():
            a, b = monsters[old].row * ROW, monsters[newer].row * ROW
            for offset, kind in STRENGTH:
                size = struct.calcsize(kind)
                table[b + offset:b + offset + size] = source[a + offset:a + offset + size]
    for d in files:
        pairs = [f"  {monsters[a].name} -> {monsters[b].name}" for a, b in sorted(swaps[d].items())
                 if a != b and any(a in kinds[k] for k in floors if k[0] == d)]
        log += [f"Monsters, dungeon {d + 1}:"] + pairs


def _first_dungeon(disc: Disc):
    return [spot for spots in read_placement(disc.read("dungeon/cfg_file/mos_place0.cfg")).values() for spot in spots]


def tune_monsters(table: bytearray, monsters: Dict[int, Monster], options: dict, rng: random.Random):
    """Health, attack, experience and drops, straight in the monster table."""
    health, attack, exp = options.get("health", 100), options.get("attack", 100), options.get("abs", 1)
    for m in monsters.values():
        at = m.row * ROW
        life, gain, power = (struct.unpack_from(k, table, at + o)[0] for o, k in ((LIFE, "<i"), (EXP, "<H"), (ATTACK, "<H")))
        if life > 0:
            struct.pack_into("<i", table, at + LIFE, max(1, min(999999, life * health // 100)))
        struct.pack_into("<H", table, at + EXP, min(65535, gain * exp))
        struct.pack_into("<H", table, at + ATTACK, min(65535, max(1, power * attack // 100) if power else 0))
    if options.get("drops"):
        spots = [m.row * ROW + DROPS + 2 * i for m in monsters.values() if not m.boss for i in range(3)
                 if struct.unpack_from("<h", table, m.row * ROW + DROPS + 2 * i)[0] > 0]
        items = [struct.unpack_from("<h", table, at)[0] for at in spots]
        rng.shuffle(items)
        for at, item in zip(spots, items):
            struct.pack_into("<h", table, at, item)


# ------------------------------------------------------------------ chests
def shuffle_floor_chests(disc: Disc, mode: int, rng: random.Random):
    """Swap what random chests on dungeon floors hold, among items of a similar rank. 1: same dungeon, 2: all."""
    files = [f"dungeon/cfg_file/tbox_d0{d + 1}.cfg" for d in range(7)]
    spots: Dict[tuple, List[Tuple[int, Tuple[int, int], Tuple[int, int], bytes, bytes]]] = {}
    text = [disc.read(name) for name in files]
    for i, data in enumerate(text):
        clean = mask_comments(data)
        for m in re.finditer(rb"\bITEM\b([^;]*);", clean):
            n = _numbers(clean, *m.span(1))
            if len(n) % 3:
                raise DiscError("A chest list has an odd number of values.")
            for item, rank, count in zip(n[::3], n[1::3], n[2::3]):
                group = (i if mode == 1 else 0, rank[0] // 20)
                spots.setdefault(group, []).append((i, item[1:], count[1:], clean[item[1]:item[2]],
                                                    clean[count[1]:count[2]]))
    if not spots:
        raise DiscError("No chest lists found on the disc.")
    for attempt in range(50):
        changes: List[list] = [[] for _ in files]
        for group in spots.values():
            mixed = [(item, count) for _, _, _, item, count in group]
            rng.shuffle(mixed)
            for (i, item_at, count_at, _, _), (item, count) in zip(group, mixed):
                changes[i] += [(*item_at, item), (*count_at, count)]
        try:
            new = [fit(splice(data, c), len(data), disc.room(name), name) for data, c, name in zip(text, changes, files)]
        except DiscError:
            continue
        for name, data in zip(files, new):
            disc.replace(name, data)
        return
    raise DiscError("Couldn't fit the new chest contents on the disc.")


def show_town_chests(disc: Disc, chests: Dict[str, Dict[str, int]]):
    """Make town chests show the item this seed put there. A count of -1 tells the added code not to hand it out,
    because the client does that."""
    for map_name, wanted in chests.items():
        found = set()
        names = [n for n in disc.index if n.rsplit("/", 1)[-1] in
                 ((f"{map_name}.map", f"{map_name}_2.map") if map_name == "f01" else (f"{map_name}.map",))]
        for name in names:
            data = disc.read(name)
            clean, changes, flag = mask_comments(data), [], None
            for m in re.finditer(rb"\b(FUNC_FLAG|FUNC_EVENT_DATA)\b([^;]*);", clean):
                if m.group(1) == b"FUNC_FLAG":
                    flag = str(_numbers(clean, *m.span(2))[0][0])
                elif b'"t_box"' in m.group(2) and flag in wanted:
                    start = m.start(2) + m.group(2).index(b'"t_box"') + 7
                    item, count = _numbers(clean, start, m.end(2))[2:4]
                    changes += [(*item[1:], str(wanted[flag]).encode()), (*count[1:], b"-1")]
                    found.add(flag)
            if changes:
                disc.replace(name, fit(splice(data, changes), len(data), disc.room(name), name))
        if found != set(wanted):
            raise DiscError(f"Town chests {sorted(set(wanted) - found)} of {map_name} weren't found on the disc.")


# ------------------------------------------------------------------ all together
def balance_checksum(disc: Disc):
    """PCSX2 tells games apart by the XOR of all program words. Keeping it the same means the game keeps its PCSX2
    settings, and patches made for the normal disc still load."""
    base, _ = disc.program()
    spot, size = disc.address(BALANCE, 4), disc.root["SCUS_972.13"][1]
    total = bytearray(4)
    for at, new in disc.edits.items():
        if base <= at < base + size:
            for i, (a, b) in enumerate(zip(disc._read(at, len(new)), new)):
                total[(at + i - base) % 4] ^= a ^ b
    disc.edits[spot] = bytes(a ^ b for a, b in zip(disc._read(spot, 4), total))


def check_clean(disc: Disc):
    """Refuse a copy that was patched before, or any other changed game."""
    for address, expect, _ in CODE:
        if expect and disc.read_memory(address, 4 * len(expect)) != _words(expect):
            raise DiscError("This copy of the game was changed already. Pick your clean disc image instead.")


def build(disc: Disc, seed: dict) -> List[str]:
    """Collect every edit for one seed in disc.edits. Returns a readable list of what moved."""
    options, rng, log = seed["options"], random.Random(f"dc2:{seed['seed']}:{seed['player']}"), []
    check_clean(disc)
    for address, _, words in CODE:
        disc.write_memory(address, _words(words))
    table, monsters = read_monsters(disc)
    before = bytes(table)
    if options.get("monsters"):
        shuffle_monsters(disc, monsters, table, options["monsters"], rng, log)
    tune_monsters(table, monsters, options, rng)
    if bytes(table) != before:
        disc.write_memory(TABLE, bytes(table), before)
    if options.get("floor_chests"):
        shuffle_floor_chests(disc, options["floor_chests"], rng)
    if seed.get("chests"):
        show_town_chests(disc, seed["chests"])
    balance_checksum(disc)
    return log
