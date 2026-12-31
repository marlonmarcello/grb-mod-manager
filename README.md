<h1 align="center"><img src="ui/assets/emblem.svg" width="32" alt=""> GRB Mod Manager</h1>

<p align="center">
  What started as a collection of scripts for AnvilToolkit slowly turned into a mod manager.<br/>
  Drop in your <strong>Ghost Recon Breakpoint</strong> mods, pick a profile and launch the game.
</p>

<p align="center">
  <strong><a href="https://github.com/marlonmarcello/grb-mod-manager/releases">Download for Windows x64</a></strong> ·
  <a href="docs/user-guide.md">User guide</a> ·
  <a href="docs/compatibility.md">Supported mods</a> ·
  <a href="https://github.com/marlonmarcello/grb-mod-manager/issues">Report an issue</a>
</p>

![The Library shows eight mods, six enabled for Co-op and two waiting to be applied with Repack & Launch.](docs/images/library.png)

## Features

- **Drag and drop** mods into the Library, or save them to your mod folder and click **Refresh**.
- **Create profiles** for solo play and co-op. Switching profiles leaves game files untouched until you repack.
- **Spot conflicts** before you repack. See which mods try to replace the same item.
- **Automatic backups** protect just the archives your mods change. Full backups are optional.
- **Browse Nexus Mods** to find gear, bookmark favourites and check for updates. Connecting is optional.
- **Repack & Launch** applies your mods, verifies the game files and starts Breakpoint.

## Get started

1. [Download the manager](https://github.com/marlonmarcello/grb-mod-manager/releases). Choose the installer for in-app updates or the portable ZIP for manual updates.
2. In **Settings**, check your game folder and select the original [AnvilToolkit 1.3.7 ZIP](https://www.nexusmods.com/ghostreconbreakpoint/mods/16). Leave it zipped.
3. Drop a supported mod ZIP into **Library** and enable it. Close Breakpoint and AnvilToolkit, then click **Repack & Launch**.

**Going back to vanilla?** Select **Vanilla** in the bottom left and repack. This restores the original game files without rolling back your saves.

## Screenshots

| [Discover mods](docs/images/discover.png) | [Manage profiles](docs/images/profiles.png) |
| :---: | :---: |
| [![Browse gear on Nexus Mods](docs/images/discover.png)](docs/images/discover.png) | [![Switch between Co-op, Solo and Vanilla](docs/images/profiles.png)](docs/images/profiles.png) |
| **[Review changes](docs/images/repack.png)** | **[Restore backups](docs/images/backups.png)** |
| [![Review the affected files and disk space before repacking](docs/images/repack.png)](docs/images/repack.png) | [![Inspect and restore verified backups](docs/images/backups.png)](docs/images/backups.png) |

## Compatibility

[![Latest release](https://img.shields.io/github/v/release/marlonmarcello/grb-mod-manager?include_prereleases&color=b8eb6a)](https://github.com/marlonmarcello/grb-mod-manager/releases)
[![Downloads](https://img.shields.io/github/downloads/marlonmarcello/grb-mod-manager/total?color=b8eb6a)](https://github.com/marlonmarcello/grb-mod-manager/releases)
[![Windows build and tests](https://img.shields.io/github/actions/workflow/status/marlonmarcello/grb-mod-manager/windows.yml?branch=main&label=build)](https://github.com/marlonmarcello/grb-mod-manager/actions/workflows/windows.yml)

This Windows preview supports selected ZIPs, including Unlock Everything 3.0, gear, hairstyles and animations. You can store RAR and 7z files in the Library, but only [compatible ZIPs](docs/compatibility.md) can be repacked.
