# GRB Mod Manager

Manage Ghost Recon Breakpoint mods, switch profiles and restore original game archives on Windows x64.

[Download from GitHub Releases](https://github.com/marlonmarcello/grb-mod-manager/releases). Choose the **setup.exe** for integrated updates, or extract the **win-x64.zip** into a separate folder and run `GRB Mod Manager.exe`. Keep the extracted files together. Versions 0.x are previews. Windows may show an unknown-publisher warning because the installer has no Windows code-signing certificate.

The manager includes its own .NET 10 runtime. You supply the original AnvilToolkit 1.3.7 ZIP for importing and repacking. The game, mods and toolkit are distributed separately.

## Start here

1. In **Settings**, check the game folder and choose your original [AnvilToolkit ZIP](https://www.nexusmods.com/ghostreconbreakpoint/mods/16). The manager verifies the download and keeps a private copy. Leave the suggested library and backup paths in place or choose separate folders. Changing a path leaves existing files where they are.
2. Drop ZIP, RAR or 7z files on the **Library** page or choose **Import mods**. The manager moves archives into the library by default. Select **Keep a copy in the original location** to retain your downloads. If you place files directly into the library folder, click **Refresh**. Duplicates are identified by content.
3. Select a profile in the lower left. Enable the mods you want. Profiles share archives. Changing profiles or switches only changes the selected list.
4. Close Breakpoint and AnvilToolkit. Choose **Repack** from the launch menu to build and apply the changes, or **Repack & Launch** to start Breakpoint after verification. **Launch Game** uses the files already on disk and warns you about unapplied changes.
5. To return to the original files, select **Vanilla** and repack. You can also restore the automatic backup directly. This leaves the profile selection unchanged.

Click any mod name in **Library** to see its archive path, size, version when known and repack status. **Open archive** uses your Windows archive app. **Show in Explorer** selects the library file. **Copy path** copies its full path. These actions also work for unsupported archives and without Nexus. If an archive moved or changed outside the manager, click **Refresh**.

## App updates

The manager checks GitHub at startup. Configure automatic checks and preview releases under **Settings → App updates**. A green dot beside Settings indicates an available update. Select **Update** at the top of Settings and expand **Changelog** to see what changed.

For installed copies, choose **Download update**. The manager verifies the signed GitHub build attestation against this repository’s release workflow on `main` and checks the downloaded installer against its SHA-256 digest. Close Breakpoint and AnvilToolkit, then choose **Restart and install**. Automatic installation requires a per-user installation and local NTFS storage. Failed verification blocks installation. For portable copies, choose **Download ZIP** and extract it to a fresh folder after closing the app.

App updates leave the configured game, library, backups, profiles and Nexus credentials in place. Development builds skip update checks.

## Supported mods

The library stores ZIP, RAR and 7z archives. Repacking supports the tested [Unlock Everything 3.0](https://www.nexusmods.com/ghostreconbreakpoint/mods/1564) ZIP, compatible gear ZIPs, resource replacements and the verified animation layout on the matching game build. The manager checks files inside each ZIP, so renaming the ZIP has no effect on compatibility. Nexus matching still uses the original archive checksum.

You can import the original ZIPs for Vest and Top from [mod 1358](https://www.nexusmods.com/ghostreconbreakpoint/mods/1358), Alma – Shorts and Leggings, Delta Force Mia Alt hair, Gamer Girl – Face and Gamer Girl – Hairstyles. Each ZIP is enabled as a unit. The two Gamer Girl hairstyles use separate slots. Check the long style under Afro, the short style under Pompadour and the face under Vasily. Their appearance still needs in-game confirmation.

True Sling 2.0.5 Main and Animations are separate ZIPs. Enable both for the combined build. Keep the original names of the files inside these packages. Main overrides equipment in the resources patch and replaces one existing entry in the main patch. Animations replaces six animation records and one SplashFX record in the main patch. An Animations-only build needs just that patch backed up. These packages have passed archive verification on copies. Check their behavior in game.

The manager identifies the supported binary formats and reads embedded IDs. Folder names such as `Teammate`, `23t` and `res` are optional. Each BuildTable must refer to an asset in the same ZIP and match a known game record. A resource must either be referenced by a BuildTable in its ZIP or match an original game resource by ID. For ordinary resource replacements the manager reads the directory of `DataPC_Resources.forge` and puts resource overrides in `DataPC_Resources_patch_01.forge`. A fresh resource-only installation needs a backup of just that patch.

Game indexes are created on demand under `%LOCALAPPDATA%\GRB Mod Manager\Automatic\GameIndex`. The manager checks the original Teammate template first for BuildTables and reads the supported base container only if necessary. It reuses indexes across sessions and rebuilds stale or damaged ones. A repack checks original data independently.

**Possible mod variations detected** means the manager found competing files within a ZIP. Expand **Show conflicting files** in the Library. Create a new ZIP with your preferred variation and any shared files, then import it. Identical duplicates within one ZIP are accepted. If different ZIPs target the same file, disable one of them. Shared nested records must have identical names and contents. The manager does not choose options, install dependencies or merge conflicting edits. The combined gear and resource limit is 4 GiB unpacked.

A repack builds the selected set from clean originals. Files left over from a previous selection are restored in the same operation. Selecting a profile or changing a switch alone never edits the game. See the [archive checks](proof/README.md) for validation details.

## Backups

The default data folder is `%LOCALAPPDATA%\GRB Mod Manager`. Keep this folder and your configured backup folder intact. The **Backups** page shows the automatic originals and optional full backups for this game. Automatic backups cover just the archives modified by the manager. Full backups include every top-level .forge file, using clean originals for any managed replacements. Review the disk estimate before starting one.

After an interruption, use **Backups** to finish recovery before playing. A full restore compares files and lists differences before replacing them. Review the list carefully, including changes made by other tools. These backups cannot restore character progress or saves.

## Nexus Mods

Nexus is optional. In Settings use **Connect Nexus** to validate a personal key or explicitly import `NEXUS_API_KEY` from a local environment file. The original file is left unchanged. The manager encrypts the saved key using Windows through Electron safeStorage. Use **Remove key** to remove the manager's copy.

When connected, use Discover and Saved. **Get files** opens the mod’s files page in your browser. Download the chosen archive to the mod folder and refresh, or use Import mods.

Imports reuse existing checksums and metadata. Only new content needs a Nexus lookup. Use **Refresh** to discover files added, renamed, replaced or removed outside the manager and check Nexus for updates. Connecting Nexus also checks the existing library. Repacking always verifies the contents of each enabled archive before changing game files.

## Development and tests

Use Windows x64, Node.js 24 and the .NET 10 SDK. Run `npm ci`, then `npm start` for development or `npm run package` for a Windows installer and an unpacked copy in `artifacts/`. Neither command needs AnvilToolkit, a Nexus key or game files. The bridge loads the checked toolkit ZIP at runtime through [Toolkit.cs](proof/Toolkit.cs). Only the local archive integration tests need proprietary inputs.

- `npm test` runs unit and filesystem tests.
- `npm run smoke` drives the packaged app with a temporary profile and small synthetic game files. It exercises profile editing, folder refresh and full backup management.
- `npm run smoke:auto` needs `GRB_TOOLKIT_ZIP`, `GRB_MOD_ZIP` and `GRB_FIXTURE`. The last variable points to a directory containing the original DataPC.forge and DataPC_patch_01.forge files. This test copies the archives and mod ZIP before exercising the real repack and restore. File dialogs are supplied by Playwright and the launch request is intercepted.
- For the gear tests also set `GRB_BASE_RESOURCES` (the path to `DataPC_Resources.forge`, read only for its directory), `GRB_VEST_ZIP`, `GRB_TOP_ZIP` and `GRB_RESOURCE_ORIGINAL` (the original `DataPC_Resources_patch_01.forge` file). Run `npm run test:gear` after building the bridge to verify all six gear combinations. Run `npm run smoke:gear` after packaging to test the UI, legacy UE upgrade, conflict blocking, profile changes and restoration. Run `npm run smoke:auto -- --fresh-gear` for a first gear install with a renamed ZIP and the automatic Restore button. All three tests use temporary copies.
- For hair and Alma also set `GRB_HAIR_ZIP` and `GRB_ALMA_ZIP`. Run `npm run test:gear -- hair alma hair,alma hair,ue hair,alma,top,vest,ue` for archive and layout checks. Use `npm run smoke:auto -- --resources` for a one-file install, restart, backup verification, restore, combined install, disabling Alma and returning to Vanilla.
- For Gamer Girl set `GRB_FACE_ZIP` and `GRB_STYLES_ZIP` as well. Use `npm run test:gear -- face styles styles,face styles,face,top,vest,ue,alma,hair` to check the archive combinations. `npm run smoke:auto -- --gamer` checks indexing, restart, invalidation, conflicting variants, selective backups and restoration in the packaged app.
- For True Sling set `GRB_SLING_ZIP` to Main and `GRB_ANIM_ZIP` to Animations. Run `npm run test:gear -- sling anim sling,anim` for destination checks, malformed inputs and archive verification. Run `npm run smoke:auto -- --sling` for the packaged app, selective backups and restoration. For the ten-mod test also set `GRB_TURTLE_ZIP` to TacticoolTurtlenecks and run `npm run test:gear -- ue,top,vest,hair,alma,styles,face,turtle,sling,anim`.
- To include read-only live Nexus metadata tests, set `GRB_NEXUS_TEST_FILE` to an environment file containing your personal key. These tests use a temporary app data folder and do not request download links.
## Releasing

1. Run `npm run changeset` on a feature branch, choose the version bump and write the user-facing changes. Commit the generated file with the feature.
2. Open a pull request into `main`. The Windows workflow tests the code, builds the bridge from source and packages and checks the app on an isolated runner.
3. Merging the feature creates or updates **Version GRB Mod Manager**. Review the version and changelog. Merge this PR to publish the release.
4. The workflow validates the version increase, builds both Windows assets, calculates checksums and attests the downloads. It creates a draft, attaches the files and publishes an immutable release. The first repository push skips publishing. A manually dispatched workflow only runs checks.

Published assets and tags are locked. Fix mistakes by shipping a new version. If a release job fails before publication, rerun that workflow for the same commit. Keep GitHub Actions PR creation enabled and protect `main` with the **Windows build and tests** check.
