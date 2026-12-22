# FM27 tactic format (`.fmf`)

What the app writes when a tactic is exported (`src/domain/fmTactic.ts` for the content, `src-tauri/src/fm_tactic.rs` for the archive). Worked out on 2026-12-22 from the 90 preset tactics of the game, the user's own exports and public files: every byte of 110 files is accounted for. Loading in FM27 27.2 was confirmed on 2026-12-22 (v0.55.1). Integers are little-endian; `str` = u32 length + UTF-8.

## Archive

| Part | Content |
|---|---|
| Header (26 bytes) | `02 01 "afe." 08 00 00`, u64 catalog position − 9, u64 `17`, u8 `3` |
| Data | the files one after the other |
| Catalog | `02 01 "fmf." 08 00 00`, then zstd |

- File: u32 `16`, u32 `16`, key (16), IV (16), then AES-128-CTR of the zstd-compressed content. The key is in the file itself; ours are random.
- Catalog: `str` name, u32 file count, files, u32 folder count, folders (`str` name + the same structure). File: `str` name, `str` extension, u64 offset (from byte 26), u64 stored size, u64 raw size, two i64 dates (−62135596800 = none).
- Files: `image.img` (10 fixed bytes), `<name>.tac`, `_data/details.aom` (type, tactic name, author; ends with 22 bytes of account ids, made up in ours: the first export, without them, could not be loaded).
- The file name is also written inside, so the internal name is always the name of the file.

## `.tac`

1. Header (16 bytes): `03 01 "cat."`, format `0x44`, version of the game (27.2).
2. `str` name, three empty `str`, `04 02 <mentality 1-7> 07 02 03`.
3. Team instructions: 96 bits, one per value (`TEAM_BITS`); no bit = the default value of FM. The mid block is the exception: it has its own bit (62). Then `ff`, `str` style, 4-letter style code (`LLUN` = none).
4. 11 positions: with-ball record, without-ball record, u8 index of the position whose without-ball record belongs to the same player. We always write the same index, like the game's presets.
5. u8 `0` (`1` = followed by per-player settings, as in the game's own files), u32 `1`, then 187 bytes of old 0-20 slider settings: zeros, like a new tactic. FM keeps stale values there in its own files.

Record: `44 00 02`, u32 position (one bit, plus `0x100000` / `0x200000` for the left / right central lanes), `00 01 01`, u32 number of role options, options, u32 `0`, u64 role chosen (role bit + duty bit). Option (24 bytes): u64 role, `02 02 02`, u64 player instructions, `ff`, u32 player to mark. We write one, for the chosen role, only when it has player instructions.

- Role bits are numbered separately with and without the ball. FM27 no longer shows duties, but each role has a fixed one: 21 defend, 22 support, 23 attack.
- Player instruction bits: `PLAYER_BIT`. With-ball ones go in the with-ball record, the others in the other one.

## What does not fit

- User-made roles: replaced by the basic role of the position (reported).
- GK Distribution « Short »: no such option in FM27 (reported).
- Dribbling and Pressing Trap: two fields in the app, one in the game. The one that is set wins; a contradiction is reported.
- Time Wasting: the option names in the game code are shifted by one from the labels on screen. Bit 79 = Less Often (the Gegenpress preset has it), none = Standard, 78 = More Often.
- Players, set pieces and opposition instructions are not in the file.
