# AnvilToolkit 1.3.7 archive proof

The standalone test applies the database portion of UE 3.0 to a copy of Ghost Recon Breakpoint’s patch archive without opening AnvilToolkit. The desktop manager packages the same helper. The helper only builds candidates in a temporary folder. The manager handles review, backups, installation and restoration.

## Result on the supplied files

The initial test passed on Windows with the .NET 9.0.23 desktop runtime. The full ten-mod build has since passed with the self-contained .NET 10 bridge. The verification phase took 47.6 seconds, excluding bootstrap and cleanup.

| Check | Observed |
| --- | --- |
| Database before edits | All 61,462 records survived an unchanged unpack and repack, compared by ID and bytes |
| UE 3.0 database changes | All 235 targets existed. 176 differed and 59 were already identical |
| Reopened patch | All 2,409 IDs, names and types matched. All 61,462 nested records matched the expected result |
| Unrelated patch entries | 2,407 payloads were byte-identical |
| Prefetch metadata | All 2,407 decoded objects matched despite different compression |
| Complete DataPC.forge supplied by UE | Both base archives indexed 48,707 identical IDs. Contents and compatibility require separate validation |
| Live game files | SHA-256 of both game archives matched before and after the test |

UE 3.0 distributes a whole base archive as well as individual records for a nested database in the patch. The standalone test checks the base archive's index separately. It never deploys that replacement, merges base changes, starts the game or tests gameplay. Matching resource IDs alone cannot establish that two versions are compatible. The manager also checks the exact original game archive hashes and the supplied base archive hash before deploying either candidate.

## Gear and mixed profiles

The packaged bridge accepts a verified selection of ZIPs. The standalone PowerShell runner still exercises the original UE-only case. The [contributing guide](../CONTRIBUTING.md#gear) lists the gear test commands.

On the tested game build, both gear ZIPs work independently and together at the archive level, with and without UE. All six combinations passed. The two gear ZIPs target different existing BuildTables and supply four new resource containers in total. The bridge unpacks the patch once, verifies a clean round trip for each targeted container, then applies both types of changes before repacking. The final checks include all 2,459 Teammate records and, when selected, all 61,462 UE database records. Every unrelated patch payload and decoded prefetch object must match.

The resources patch has 1,437 original entries. The bridge checks their IDs, names, types and payloads, comparing decoded prefetch metadata where compression changes. It then verifies each added file's name, size, embedded ID and SHA-256 digest. The resulting index contains 1,439 entries with one piece or 1,441 with both. These checks do not establish appearance, clipping, or compatibility in gameplay.

## Resource replacements and mixed folders

Delta Force Mia Alt hair contains 16 PonytailB files at the ZIP root. All 16 match the base resources directory by embedded ID and filename after stripping the numeric prefix. The bridge reads the directory of the v27 archive and leaves the base file untouched. The four repeated nested IDs pass a name and SHA-256 comparison of their decoded contents. Hair alone produces a resources patch with 1,453 entries. In a separate test, two temporary ZIPs each supplied one hairstyle file. Changing one byte of shared record `0x193A622E3F9` in one copy caused the packaged bridge to reject the pair and identify both ZIPs.

Alma – Shorts and Leggings places a BuildTable and its referenced asset together under `Uhh/`. The bridge matches these by ID and validates the table against the original Teammate records. Alma alone produces 1,438 resource entries, both new mods produce 1,454, and enabling both with Vest, Top and UE yields 1,458. All five selections tested (including hair with UE) passed archive verification on copies. Confirm the visual results in game.

## On-demand indexes and base-game BuildTables

The bridge reads only the supported sources needed for each inspection. The resources directory contains 123,571 IDs. The two table indexes record all IDs and types in the original patch’s `TEAMMATE_Template` and the base archive’s `Y1LE3MM20_Buyer`. The latter is consulted only for IDs absent from the former. A source must match the expected directory or container checksum before populating a cache. Each index carries a checksum, a format version, the source path, length and last-write time. Repacking ignores cached mappings and checks the game records again.

Gamer Girl – Hairstyles contributes 19 BuildTables and nine resources. Seventeen tables match the patch directly. The Afro and Pompadour records exist in the base container, so the bridge copies only those two verified records into the patch’s Teammate template before applying the edits. It checks all 2,461 records again after reopening. This operation does not deploy a new base archive. Gamer Girl – Face replaces one Vasily BuildTable and adds two resources. Both ZIPs use existing game IDs for their renamed menu icons.

The seven-mod test with UE, Vest, Top, Alma, Delta Force Mia, Face and Hairstyles verified 23 BuildTables, 32 resource containers, 1,469 resource patch entries and all 61,462 database records. The packaged test also checked cache reuse, corruption recovery, invalidation and returning to Vanilla. Whether the game loads the two additional records in every gameplay context still needs visual confirmation.

## Equipment and animation records

True Sling 2.0.5 Main supplies 124 compact, single-record containers of type `0x24AECB7C`. The bridge checks the original base and main patch directories and validates each replacement’s ID, name and decoded type. For this ZIP, 123 base-only overrides go into the resources patch. One entry is already present in the main patch and is replaced there. The bridge compares that entry byte for byte after reopening. These changes leave the base archive available for UE.

True Sling Animations supplies six raw `.Animation` files and one `.SplashFX` file. The verified source is `MIS_Y2E4_Katya_Maksimov` (ID `0x1DE8F05D119`) in the main patch. Raw clips lack an embedded target ID. The bridge requires a unique typed name and checks the clip layout against the corresponding original. The effect also requires its embedded ID. When unpacking, the manager checks that each file on disk has the expected original bytes before changing it. After packing and again after reopening the forge, it compares all 10,588 record IDs and payloads.

The ten-mod copy test used the seven mods above, TacticoolTurtlenecks and both True Sling ZIPs. It verified 24 BuildTables, 157 added resources, 1,594 resources patch entries and 2,409 main patch entries. The packaged app test also checked backing up and restoring the main patch alone, enabling both ZIPs and restoring Vanilla. These tests cannot verify game behavior, soft dependencies or interactions between mods that affect different IDs.

## Repeat locally

Use 64-bit PowerShell 7 and the .NET 10 SDK. The runner publishes the same self-contained helper as the app. The first build restores dependencies from NuGet. Leave several GB free on the temporary drive for scratch copies and over 61,000 extracted files.

From the project root, edit the three input paths as needed.

```powershell
$downloads = Join-Path $HOME 'Downloads'
.\proof\Run-Proof.ps1 -GameFolder 'D:\Games\Breakpoint' -ToolkitZip (Join-Path $downloads 'AnvilToolkit-1.3.7.zip') -ModZip (Join-Path $downloads 'UE-3.0.zip')
```

Supply the folder containing GRB.exe. Use the exact UE 3.0 ZIP for this standalone check. The runner verifies the toolkit checksum and loads its assembly at runtime. It prints a JSON result, returns a nonzero exit code on failure and cleans up its own temporary folder.

## Packaged Windows manager

See the [user guide](../docs/user-guide.md) for setup, repacking and backups, or the [contributing guide](../CONTRIBUTING.md#archive-integration-tests) for automated tests. The standalone script above is read-only with respect to the game. The desktop app can change game archives after a repack or restore confirmation.

## Scope and limitations

- The helper dynamically loads the user's unmodified AnvilToolkit assembly and its bundled compression library. Its private extraction-folder setter is version-sensitive. Support for another release needs a separate test.
- The implementation identifies this exact mod’s DBUnlockableGroup records from their embedded type and ID. Gear identification checks binary headers, BuildTable references and resource IDs independently of folder names. Complete base replacements are restricted to the known UE package. All new resource entries must be additions to the resources patch. The bridge requires a compact, uncompressed resource index. Files with additional index metadata and replacements of existing resources patch entries are unsupported.
- Archive verification compares resource data after reopening. Archive offsets, compressed representations and timestamps may differ. The result is specific to these inputs.
- No binaries, game data, credentials or mod archives are included here. In the standalone test the game is only accessed for read-only input copies and checksum comparisons.

Reference pages include [AnvilToolkit](https://www.nexusmods.com/ghostreconbreakpoint/mods/16), [the toolkit wiki](https://github.com/Kamzik123/AnvilToolkit-Resources/wiki) and [UE 3.0](https://www.nexusmods.com/ghostreconbreakpoint/mods/1564).
