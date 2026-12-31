# Using GRB Mod Manager

[Getting started](#getting-started) · [Library](#library) · [Profiles](#profiles) · [Backups](#backups) · [Nexus Mods](#nexus-mods) · [Updates](#updates) · [Troubleshooting](#troubleshooting)

## Getting started

You'll need **Ghost Recon Breakpoint on Windows x64** and the original [AnvilToolkit 1.3.7 ZIP](https://www.nexusmods.com/ghostreconbreakpoint/mods/16). The manager includes its own .NET runtime.

1. Open [GitHub Releases](https://github.com/marlonmarcello/grb-mod-manager/releases) and choose a download.

   | Download | How to start | Updates |
   | --- | --- | --- |
   | `setup.exe` | Run the installer for your Windows account. | Download and install from Settings. |
   | `win-x64.zip` | Extract to a new folder and run `GRB Mod Manager.exe`. Keep the extracted files together. | Download the next ZIP and extract it yourself. |

   Versions 0.x are previews. Windows may show an unknown publisher warning because the installer has no code-signing certificate.

2. In **Settings**, confirm that the game folder contains `GRB.exe`. Select **Choose toolkit ZIP** and pick the unmodified download. The manager verifies it and keeps a private copy. You can leave AnvilToolkit closed.
3. Keep the suggested mod and backup folders or choose your own. Your mods can live on another drive. Changing a path leaves existing files where they are. Select the previous folder again to regain access.

Keep the data folder at `%LOCALAPPDATA%\GRB Mod Manager` and any custom backup folder intact. Installed and portable copies share the same settings and library on this Windows account.

## Library

Drop ZIP, RAR or 7z archives onto **Library** or click **Import mods**. The default action **moves** the files into your library. Tick **Keep a copy in the original location** if you also want them in Downloads.

Already have a folder full of mods? Pick it as your mod folder in Settings and click **Refresh** in Library. Do the same after adding, renaming or removing files in Explorer. Identical archives appear once.

Click any mod name to see its location, size, version when available and repack status. You can **Open archive**, **Show in Explorer** or **Copy path** even if the mod has no Nexus match.

Only [supported ZIPs](compatibility.md) can be enabled. If a mod has a **Choose one** or **Unsupported** label, check the [compatibility guide](compatibility.md#troubleshooting-imports-and-conflicts).

## Profiles

Use the profile menu below Settings to create a list or switch between lists. **Manage profiles** lets you rename, duplicate or remove a profile. All profiles share one library.

For example, duplicate **Modded**, name the copy **Co-op**, then switch off anything you only use in solo play. The **Applied** label at the top tells you what's currently on disk. **Repack needed** means your selection differs from that setup.

Close Breakpoint and AnvilToolkit before repacking. Open the arrow next to the launch button to choose an action.

| Action | What happens |
| --- | --- |
| **Repack & Launch** | Review the changes, apply the selected mods and start Breakpoint after verification. |
| **Repack** | Apply and verify the changes while keeping the game closed. |
| **Launch Game** | Play with the files already on disk. Pending changes stay pending. |

Check the disk space estimate and affected files before confirming. The manager builds from clean originals, so files left over from the previous selection are restored as part of the same repack.

**To play without mods**, select **Vanilla** and repack. Your other profiles stay available. Returning to Vanilla cannot undo changes to character progression or cloud saves. Consider testing new mods on a spare character.

## Backups

The manager saves each original archive before changing it for the first time. Every profile uses the same automatic backup. **Backups → Verify** checks a backup's integrity.

- **Restore original archives** from the automatic backup to remove the manager's changes while keeping the selected profile. Repack when you're ready to apply that profile again.
- **Full backup** includes every top-level `.forge` archive, using the original for any managed replacement. Check the space estimate first. Before a full restore, review the differences carefully. They may include changes made by other tools.

Neither backup covers saves. If a repack or restore is interrupted, open **Backups** and follow the recovery prompt before playing.

## Nexus Mods

Nexus is optional. In **Settings**, choose **Connect Nexus** and enter your personal key. You can also import `NEXUS_API_KEY` from a local environment file. The manager leaves that file in place and encrypts its saved copy of the key using Windows. **Remove key** clears the manager's copy and hides Discover and Saved.

- Browse **Discover** by category, name or Nexus ID. Bookmark mods to find them later in **Saved**.
- **Get files** opens the mod's files page in your browser. Save the archive to the mod folder and click **Refresh**, or import it from Downloads.
- Connecting checks your existing library. Subsequent imports reuse known matches. **Refresh** checks for updates to matched files. A newer page version alone doesn't mean your particular file has an update.

## Updates

A green dot beside Settings signals an available update. Click **Update** and expand **Changelog** to see what changed. **GitHub release** opens the linked notes. Use **Settings → App updates** to change startup checks or include previews.

**Installed copies** can use **Download update**. The manager checks the GitHub build attestation against this repository's release workflow on `main` and verifies the installer's SHA-256 digest. Failed verification blocks installation. Close Breakpoint and AnvilToolkit and choose **Restart and install**. In-app installation requires a per-user installation on local NTFS storage.

**Portable copies** can use **Download ZIP**. Close the app, extract the new ZIP to a fresh folder and run the new executable. Your library, profiles, backups and Nexus settings remain available.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Import or drag and drop is disabled | Finish AnvilToolkit setup in Settings, then return to Library. |
| A mod is missing | Check the mod folder, put the archive back if needed and click **Refresh**. |
| A switch is locked | Leave the read-only Vanilla profile and check the mod's [compatibility](compatibility.md). |
| A repack is blocked | Read the warning in Library. Disable one of the conflicting mods or choose a single variation. |
| Game files changed outside the manager | Check **Backups** before restoring. A game update may require a compatible mod or manager version. |

[Back to GRB Mod Manager](../README.md)
