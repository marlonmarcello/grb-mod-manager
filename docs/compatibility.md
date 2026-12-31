# Supported mods

The Library accepts ZIP, RAR and 7z files. To **enable and repack** a mod, you need a ZIP containing a layout the manager recognises. Check the status in Library before you plan a profile. A Nexus match identifies a download independently of repack support.

## What works

| Mod type | Examples | What to check |
| --- | --- | --- |
| Complete archive and database edits | [Unlock Everything 3.0](https://www.nexusmods.com/ghostreconbreakpoint/mods/1564) | Use the tested 3.0 ZIP. The manager checks the original game archives and the replacement. Other complete archive swaps aren't supported. |
| Gear | Vest and Top from [mod 1358](https://www.nexusmods.com/ghostreconbreakpoint/mods/1358), Alma – Shorts and Leggings | Use a ZIP containing the gear definitions and their matching assets. The Vest and Top tests used separate ZIPs. |
| Resource replacements | Delta Force Mia Alt hair, Gamer Girl – Face and Hairstyles | The replacement must match an existing game resource. Look for the long hairstyle under Afro, the short one under Pompadour and the face under Vasily. |
| Equipment and animations | True Sling 2.0.5 | Import Main and Animations separately. Enable both for the combined setup. Keep the filenames inside both ZIPs intact. |

Archive verification checks the rebuilt files. It can't confirm how a mod looks or behaves in game. In particular, the Gamer Girl and True Sling examples still need in-game confirmation. A game update may change which archives are compatible.

## Troubleshooting imports and conflicts

Click its name in **Library** to inspect the archive and the reason it needs attention. You can use **Open archive** even without a Nexus connection.

- **Choose one** means the ZIP appears to contain competing variations. Expand **Show conflicting files**. Put your preferred option and any shared files in a new ZIP, then import that ZIP. Identical duplicate files are fine.
- **Unsupported** means the manager can't safely repack the file. Check the author's installation instructions, file format and dependencies. Renaming the ZIP or its folders won't make an unsupported layout work.
- **Repack blocked** can mean two enabled mods change the same target. Disable one and review the selection again. The manager doesn't pick a winner or merge competing edits. Shared nested records must have identical names and contents.
- **Missing** means the library can't find that archive. Put it back in the mod folder and click **Refresh**.

An enabled ZIP is applied as a unit. The manager doesn't install dependencies. The combined limit for unpacked gear and resource files is **4 GiB**.

## How the manager checks files

The manager reads binary formats and embedded IDs. Folder names such as `Teammate`, `23t` and `res` are optional. Nexus matching uses the archive checksum, so repackaging a mod can affect recognition on Nexus.

- Each BuildTable must match a known game record and refer to an asset in the same ZIP. The manager checks the original Teammate template first and reads the supported base container if necessary.
- A resource must be referenced by a BuildTable in the ZIP or match an original resource by ID. For ordinary replacements, the manager reads the directory of `DataPC_Resources.forge` and writes overrides to `DataPC_Resources_patch_01.forge`. A first installation of only these replacements backs up just the resources patch.
- True Sling Main overrides equipment in the resources patch and replaces one entry in the main patch. Animations replaces six animation records and one SplashFX record. An Animations-only first installation backs up just the main patch.

Indexes are built on demand under `%LOCALAPPDATA%\GRB Mod Manager\Automatic\GameIndex`. The manager reuses them across sessions and rebuilds stale or damaged indexes. Repacking independently checks the original data and each enabled archive.

[User guide](user-guide.md) · [Archive verification results](../proof/README.md) · [Back to GRB Mod Manager](../README.md)
