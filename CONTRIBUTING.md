# Contributing to GRB Mod Manager

## Run the app

Use Windows x64, Node.js 24 and the .NET 10 SDK.

```powershell
npm ci
npm start
```

You can build and run the manager without the game, AnvilToolkit or a Nexus key. Update checks are disabled in development. The [bridge](proof/Toolkit.cs) loads the verified toolkit at runtime when a player configures it.

## Build and test

| Command | What it does |
| --- | --- |
| `npm test` | Run unit and filesystem tests. |
| `npm run package` | Build the self-contained bridge, Windows installer and unpacked app in `artifacts/`. |
| `npm run smoke` | Exercise the packaged app in an isolated profile with synthetic game files. Covers first run, the update dialog, profile editing, library refresh and full backups. |

For optional read-only Nexus metadata tests, set `GRB_NEXUS_TEST_FILE` to the path of an environment file containing your personal key. These tests use temporary app data and skip download links. Keep keys, personal paths, game files and mod archives out of commits.

## Archive integration tests

Run `npm run package` first. These optional tests need your own files. Point the environment variables below at the original inputs. The repack tests use copies. Playwright supplies file dialogs and intercepts the game launch.

### Unlock Everything

Set `GRB_TOOLKIT_ZIP` to AnvilToolkit 1.3.7, `GRB_MOD_ZIP` to Unlock Everything 3.0 and `GRB_FIXTURE` to a directory containing the original `DataPC.forge` and `DataPC_patch_01.forge` files. Run `npm run smoke:auto` for a repack and restore.

### Gear

Also set `GRB_BASE_RESOURCES` to `DataPC_Resources.forge` (read only for its directory), `GRB_RESOURCE_ORIGINAL` to the original `DataPC_Resources_patch_01.forge`, and `GRB_VEST_ZIP` and `GRB_TOP_ZIP` to the two gear ZIPs.

- `npm run test:gear` verifies all six gear combinations.
- `npm run smoke:gear` covers the legacy UE upgrade, conflict blocking, profile changes and restoration.
- `npm run smoke:auto -- --fresh-gear` covers a first gear install with a renamed ZIP and automatic restore.

### Hair, clothing and faces

Add `GRB_HAIR_ZIP` and `GRB_ALMA_ZIP` for the hair and Alma tests.

```powershell
npm run test:gear -- hair alma hair,alma hair,ue hair,alma,top,vest,ue
npm run smoke:auto -- --resources
```

The packaged test covers a one-file install, restart, backup verification, restore, combined install, disabling Alma and returning to Vanilla.

Add `GRB_FACE_ZIP` and `GRB_STYLES_ZIP` for Gamer Girl. These tests cover indexing, restart, invalidation, conflicting variants, selective backups and restoration.

```powershell
npm run test:gear -- face styles styles,face styles,face,top,vest,ue,alma,hair
npm run smoke:auto -- --gamer
```

### True Sling

Set `GRB_SLING_ZIP` to Main and `GRB_ANIM_ZIP` to Animations. Check destinations, malformed inputs, archive verification, backups and restoration.

```powershell
npm run test:gear -- sling anim sling,anim
npm run smoke:auto -- --sling
```

For the ten-mod test, also set `GRB_TURTLE_ZIP` to Tacticool Turtlenecks and run `npm run test:gear -- ue,top,vest,hair,alma,styles,face,turtle,sling,anim`. See the [archive verification results](proof/README.md) for the checks performed by the bridge.

## Changes and releases

1. For a player-facing change, run `npm run changeset` on your branch. Select the version bump and write a short description of what players can do. Commit the generated file with your changes.
2. Open a pull request into `main`. **Windows build and tests** builds the bridge from source, packages the app and tests the portable and installed versions on an isolated runner.
3. Merging a changeset creates or updates **Version GRB Mod Manager**. Review the version and changelog in that PR. **Merging the version PR publishes the release.**
4. The [Windows workflow](.github/workflows/windows.yml) checks the version increase, builds both downloads, calculates checksums, attests the files and publishes an immutable release from a draft. Versions 0.x are previews. The initial push skips publication. Manual workflow runs only perform checks.

[Changesets' GitHub formatter](https://changesets.dev/packages/changelog-github) adds a linked PR number or, for direct commits, a short commit reference after the summary. The app displays the reference as text. The template is experimental, so keep the package pinned and verify the generated notes when upgrading.

The version step uses the GitHub Actions token. To preview `npm run version:release` locally, use a disposable checkout with full history and a `GITHUB_TOKEN` that can read the repository and PRs. This command consumes changesets and rewrites the version, lockfile and changelog. Ordinary development and tests need no GitHub token.

Keep GitHub Actions PR creation enabled and protect `main` with the **Windows build and tests** check. If a release fails before publication, rerun the workflow for that commit. Published assets and tags are locked. Ship corrections in a new version.
