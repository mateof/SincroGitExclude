# SincroGitExclude - User Manual

## Table of Contents

1. [Overview](#overview)
2. [Getting Started](#getting-started)
3. [Managing Files](#managing-files)
4. [Deployments](#deployments)
5. [Version Control](#version-control)
6. [Tags](#tags)
7. [Import & Export](#import--export)
8. [Settings](#settings)

---

## Overview

SincroGitExclude is a desktop application that solves a common problem in software development: managing files that are excluded from git repositories (credentials, environment variables, local configuration, etc.).

These files typically have no version control, are lost when switching machines, and cannot be synced across multiple repositories. SincroGitExclude creates an internal git repository for each managed file, enabling independent versioning and deployment to multiple locations.

### Key Concepts

- **Managed File**: A file or bundle tracked by SincroGitExclude with its own version history.
- **Bundle**: A group of files managed as a single unit (e.g., a configuration folder).
- **Deployment**: A connection between a managed file and a specific location in an external git repository.
- **Exclude**: Adding a file path to `.git/info/exclude` so git ignores it locally without modifying `.gitignore`.

---

## Getting Started

### Installation

Download the installer for your platform from the [Releases](https://github.com/mateof/SincroGitExclude/releases) page:

- **Windows**: `.exe` installer (NSIS)
- **macOS**: `.dmg` disk image (x64 and arm64)
- **Linux**: `.AppImage` or `.deb` package

#### macOS Note

The macOS builds are not signed with an Apple Developer certificate. After installing, run:

```bash
xattr -cr /Applications/SincroGitExclude.app
```

### First Launch

When you first open the application, you will see:

- A **sidebar** on the left listing your managed files (initially empty). Drag its right edge to make it wider, or focus the edge and use the arrow keys. Double click goes back to the original width. The width is remembered.
- A **dashboard** in the main area showing statistics.
- A **header** with navigation to Settings.

---

## Managing Files

### Creating a File

1. Click the **+** button at the top of the sidebar.
2. Choose the file type:
   - **Single file**: Tracks one file.
   - **Bundle**: Tracks a folder or multiple files as a unit.
3. For a **single file**:
   - Enter a name and optional alias.
   - Select the source file from your filesystem. The file content will be imported into SincroGitExclude's internal storage.
4. For a **bundle**:
   - Enter a name and optional alias.
   - Select a folder. All files within it will be tracked together.
5. Click **Create**.

### Editing a File

- Click on a file in the sidebar to open its detail view.
- Click the edit (pencil) icon next to the file name to change its name, alias, or tags.

### Deleting a File

- Click the delete button on the file detail page.
- Confirm the deletion. This will remove the file, all its deployments, and its entire version history.

---

## Deployments

A deployment connects a managed file to a target location, usually inside a git repository.

### Creating a Deployment

1. Open a managed file from the sidebar.
2. Go to the **Deployments** tab.
3. Click **New Deployment**.
4. Select the destination folder using the folder picker. It is usually inside a git repository, but it does not have to be (see below).
   - For a single file, also specify the relative file path within the repository.
   - For a bundle, select the base directory where the bundle files will be placed.
5. Optionally choose a **source deployment** and **source commit** to start from an existing version.
6. Click **Create**.

The application will:
- Create a new branch in the internal repository for this deployment.
- Copy the file(s) to the target location.
- Optionally add the path(s) to `.git/info/exclude` (if auto-exclude is enabled).
- Start watching the deployed file(s) for changes.

### Folders without git

A destination does not have to be inside a git repository. Pick any folder (a notes folder, a tool's configuration in your home directory) and its changes are versioned, snapshotted and synced to other machines exactly the same way. The folder you pick acts as the root, and the dialogs show **Folder without a git repository** instead of the detected repository.

What changes is that there is nothing to exclude from: the card shows **Folder without git** instead of the exclude status, the exclude and `.gitignore` buttons are hidden, and the folder appears in the **Repos** view with a plain folder icon and only the **Managed files** tab (it has no exclude and cannot be linked to a knowledge note).

### Deployment Card

Each deployment is shown as a card with the following information:

- **Repository name**: Last two segments of the repository path (hover for full path).
- **Relative path**: Path within the repository (hover for full absolute path).
- **Description**: Optional text to identify the deployment's purpose. Click to edit.
- **Status indicators**:
  - Active / Inactive
  - Excluded / Not excluded (whether the file is in `.git/info/exclude`)
  - Globally excluded (whether the file matches a pattern in the global gitexclude)
  - Has changes (whether the deployed file has been modified since last commit)

### Deployment Actions

When a deployment is **active**:

| Action | Description |
|--------|-------------|
| **Exclude toggle** | Add or remove the file from `.git/info/exclude` |
| **View file** | Open the current file content in a viewer |
| **View diff** | See differences between the deployed file and the last committed version (only when changes are detected) |
| **Commit** | Save the current state of the deployed file as a new version |
| **Open folder** | Open the deployment location in the system file explorer |
| **History** | View the commit history for this deployment |
| **Bring changes** | Bring the changes of another deployment of the same file, on this computer or on another machine (only when there are no uncommitted changes). See [Bringing Changes from Another Deployment](#bringing-changes-from-another-deployment) |
| **New deployment** | Create a new deployment using this one as the source |
| **Deactivate** | Stop watching and exclude management (the file remains on disk) |

When a deployment is **inactive**:

| Action | Description |
|--------|-------------|
| **Reactivate** | Resume watching and exclude management |
| **Open folder** | Open the deployment location in the file explorer |
| **History** | View commit history |
| **Delete** | Permanently remove the deployment, with the option to also delete the file from disk |

### Deployment Description

Each deployment has an optional description field:

- Click **"Add description"** to add a note identifying the deployment's purpose.
- Click on an existing description to edit it.
- Press **Enter** or click the check button to save.
- Press **Escape** or click the X button to cancel.

---

## Version Control

### Committing Changes

When a deployed file is modified, the application detects the change and shows a "Has changes" indicator. To save the current state:

1. Click the **Commit** button on the deployment card.
2. Enter a commit message describing the change.
3. Click **Commit**.

This saves a snapshot of the file in the internal git repository. You can later view, compare, or restore any committed version.

### Viewing History

Click **History** on any deployment card to see the timeline of commits:

- Each commit shows the message, date, and hash.
- You can **view the diff** between any two commits.
- You can **checkout** a previous commit to restore the file to that state.
- You can **create a new deployment** from any specific commit.

### Checkout (Restore)

To restore a file to a previous version:

1. Open the commit history.
2. Find the desired commit.
3. Click the checkout button.
4. Confirm the action.

This will update both the internal repository and the deployed file on disk.

### Viewing Diffs

- **Uncommitted changes**: Click "View diff" on a deployment card when changes are detected.
- **Between commits**: From the history view, select a commit to see what changed.

The diff viewer uses a side-by-side or unified format with syntax highlighting.

### Bringing Changes from Another Deployment

The merge icon on a deployment card opens **Bring changes**. Pick the source: a deployment on **This computer** or, after a Pull with remote sync, one under **Other machines**. Then pick the commit and the mode:

- **Merge** (default) combines both sides from their last common commit, line by line, like git. What only one side changed comes in on its own. When both sides changed the same lines (or the lines right next to each other), the file is a conflict: edit the text until the `<<<<<<<` and `>>>>>>>` markers are gone, or keep one whole version. A file deleted on one side and changed on the other, and binary files changed on both, are decided by picking a side. *See the result* shows the final diff before anything is written.
- **Replace** puts the files of the chosen commit in place of yours. Your version stays in the history.

Both need a deployment without uncommitted changes: commit or discard them first, so nothing of yours is lost. A merge is saved as a commit with both parents, so the next merge with the same deployment starts from there and does not bring the same conflicts back. If the deployment gets a new commit while the dialog is open, the merge is refused and you preview it again.

---

## Tags

Tags help organize managed files with colored labels.

### Creating Tags

- Tags are created directly from the file edit dialog.
- Enter a tag name and select a color.
- Tags are shared across all files.

### Filtering by Tags

- In the sidebar, click on a tag to filter the file list.
- Only files with the selected tag will be shown.

### Managing Tags

- Go to **Settings > General > Manage tags** to view all tags.
- You can delete tags from the settings. Tags in use will remain assigned to files until removed manually.

---

## Import & Export

### Export

1. Go to **Settings**.
2. Click **Export data**.
3. Choose a destination for the ZIP file.

The export includes the database and all file version histories. Use this to create backups or transfer data between machines.

### Import

1. Go to **Settings**.
2. Click **Import data**.
3. Select a previously exported ZIP file.

**Warning**: Importing replaces all existing data. The application will restart after a successful import.

---

## Settings

Access settings from the gear icon in the header. They are grouped in sections, listed in a menu on the left (or as tabs on top when the window is narrow):

- **General**: theme, language, auto-exclude, snapshots and tags.
- **Data**: where the data lives, export and import.
- **Sync**: remote sync between computers.
- **Web access** and **MCP access**.
- **Knowledge**: semantic search.
- **About**: version, updates and the application log.

The app remembers the last section you opened.

### Theme

Switch between **Dark** and **Light** appearance.

### Language

Choose between **English** and **Spanish** (Espanol).

### Auto-exclude on Deploy

- **Automatic** (default): When creating a deployment, the file path is automatically added to `.git/info/exclude` in the target repository.
- **Manual**: You must add the exclusion manually from the deployment card.

### Web Access

Serves the application over HTTP so you can use it from a browser on another machine. Everything still runs on the computer hosting the app; the browser is only the interface.

- **Port**: The port the server listens on (8765 by default).
- **Allow access from other machines**: Off by default, so only this computer can connect. Turning it on exposes the app to your local network — anyone with the token can read and write files and run git on the host machine.
- **Access token**: Asked for the first time you open the address in a browser. You can type your own instead of the generated one (at least 8 characters, no spaces) and save it, or regenerate a random one. Either way, every open browser session is signed out.

The server can only be started, stopped or reconfigured from the desktop window: doing it from a browser would cut off that browser's own connection.

### MCP Access for AI Assistants

Lets AI assistants (Claude Code, Codex, Gemini CLI, Cursor, GitHub Copilot, opencode, Claude Desktop...) use the app through MCP while it is open. Start the server, pick your assistant under **Connect a client** and copy the command or configuration: the URL and token are already in it. **Read only** hides every tool that changes something. See [mcp.md](mcp.md) for the full list of tools.

### Remote Sync

Pushes and pulls managed files, with their full history, tags and metadata, to git repositories. Use it to back up your data or to share it between computers, and add several remotes to keep, for example, the files you share with your team apart from your personal ones: each file syncs with one remote, chosen in **Edit** on the file (a cloud badge next to its name shows which one), and new files go to the remote chosen as **Remote of new files**. Moving a file to a remote uploads its whole history and cannot be undone from the app.

- **Remotes**: each one has a name and a git URL, its own Test, Push and Pull buttons, and can be removed (its files stay here, without a remote). **Remote repository URL**: any git URL this computer can reach (`git@github.com:you/sge-data.git`, an HTTPS URL, or a bare repository on a NAS). Authentication uses this computer's git setup (SSH keys or a credential helper); the app never stores passwords or tokens. A private, empty repository dedicated to this is recommended.
- **This machine's name**: Shown to other computers when they pick one of your deployments as a source.
- **Push**: Uploads the branches and tags of every file under `sge/files/<id>/` and the shared metadata under `sge/meta`. Files with nothing new are skipped without a network round trip. If another computer has pushed history that this one has not seen, the branch is reported as a conflict instead of being overwritten.
- **Pull**: Creates the files that only exist in the remote, updates names, aliases, tags and ignore patterns when the remote copy is newer, and fast-forwards shared branches. Branches that belong to deployments on this computer are never moved.
- **Sync on its own**: Pulls and pushes when the app starts, after the computer wakes from sleep and at the chosen interval (15 minutes by default, or off). It only moves what you committed: it never commits and never changes your deployed files. When new commits arrive from another computer you get a notification, a blue dot on the file in the sidebar and a notice on its page; bring them with **Bring changes** or dismiss the notice. If the remote cannot be reached, the card shows the last error and retries are spaced out.

Deployments belong to each computer, because their paths only make sense there. After a pull, the deployments of other computers appear under **Other machines** in the source selector of the **New Deployment** dialog, together with their commits, so you can start a deployment from them. They are also listed in **Bring changes**, to merge their changes into a deployment of this computer.

Deleting a file is synced as a deletion record: the file disappears from the remote metadata and does not come back on the next pull. Other computers keep their copy and list it in the pull report so you can delete it there if you want.

See [storage.md](storage.md) for how local storage, remote sync and ZIP export fit together, how to move from a data folder shared on a network drive, and how to read the remote with plain git.

### Application Data

View and change where the application stores its data:

- **Database**: The SQLite database file.
- **Managed files**: The directory containing internal git repositories.
- Click **Change location** to move all data to a different directory (with options to copy existing data).
- Click **Reset to default** to return to the standard location.

The application will restart after changing the data location.

### About

Shows the application version and a link to the GitHub repository. The update checker automatically verifies if a newer version is available.

#### Notice of a new version

The app looks for new versions at the start and every two hours. When it finds one, a notice in the app window offers:

- **Update**: opens the update in Settings and, on macOS and Windows, starts the download. Restarting to install it is still up to you. On Linux, download it from there.
- **Later** (also Esc): no notices for a day.
- **Dismiss**: no more notices about that version. It stays available in Settings, and the next version is announced.

It waits while you type, while another dialog is open and while you are in Settings.

#### Update channel

Choose which releases the update checker looks at. Each channel also includes the ones above it:

- **Stable** (default): Only final releases.
- **Beta**: Stable releases plus release candidates.
- **Dev**: Everything, including the test builds published from a pull request before it is merged.

Prereleases carry a version such as `1.21.0-beta.1` or `1.21.0-dev.3` and are meant for testing: install them only if you are happy to hit the occasional bug. A build installed from a prerelease follows its own channel by default, so a dev install keeps being offered dev builds.

On macOS, **Update** downloads the new version, checks its size, SHA-256, version, processor and signature integrity, and asks you to restart to install it. If the replacement fails, the previous version is opened again. It needs the app in a folder you can write to, such as Applications, and is only available in the app window. If macOS blocks the replacement, allow SincroGitExclude in System Settings > Privacy & Security > App Management.

On Windows, **Update** downloads the installer of the new version, checks its size and SHA-256, and asks you to restart to install it. The app closes, the installer runs without windows, the downloaded file is deleted and the app opens again. If the installer fails, you stay on the previous version and the app tells you when it opens. It only works on a copy installed with the installer, not on an unpacked one.

On Linux the checker links to the release page so you can download the package yourself.
