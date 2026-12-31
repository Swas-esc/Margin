<div align="center">
  <img src="Margin128.png" alt="Margin icon" width="84" />
  <h1>Margin</h1>
  <p><strong>Warm light and quiet timestamp notes for YouTube.</strong></p>
  <p>
    <a href="#features">Features</a> &middot;
    <a href="#installation">Installation</a> &middot;
    <a href="#shortcuts">Shortcuts</a> &middot;
    <a href="#how-it-works">How it works</a> &middot;
    <a href="#privacy">Privacy</a> &middot;
    <a href="#roadmap">Roadmap</a>
  </p>
</div>

---

Margin softens harsh YouTube videos with a customizable reading-light filter and tucks a distraction-free notes panel right beside the player. Everything runs locally in Chrome with no accounts or backend servers.

<!-- Drop a banner or side-by-side preview GIF/PNG here once captured -->
<!--
<p align="center">
  <img src="docs/preview.png" alt="Margin popup and YouTube notes sidebar" width="100%" />
</p>
-->

## Features

- **Warm reading filter:** Adjust **Yellow Warmth** (`10%–100%`), **Brightness** (`30%–100%`), **Contrast** (`50%–130%`), and **Saturation** (`0%–150%`) directly on YouTube `<video>` elements.
- **Filter presets:** Switch in one click between **Study Warm**, **Night Dim**, and **Paper Sepia** from the popup; active chips highlight automatically when sliders match.
- **Timestamp notes sidebar:** Press `Alt + N` on any video to open a collapsible notes panel with accordion cards, in-place editing, and instant timestamp seeking.
- **Live sync & Pause on Type:** Timestamps follow playback in real time, lock the moment you start typing, and can auto-pause the video (toggleable) while you write.
- **Organized & searchable:** Notes save per video, sort chronologically by timestamp, and filter live by title, body text, or timestamp.
- **Export & bulk tools:** Copy all notes as Markdown, download `.md` or tab-separated **Anki** (`.txt`) decks, or clear a video's notes with confirmation.
- **Look & Feel themes:** Choose between **Default (M3 Dark)** and 12 MonkeyType-inspired palettes (*Red Dragon, Dracula, Red Samurai, Phantom, Shadow, Matrix, Cyberspace, Paper, Cheesecake, Taro, Retro,* and *Passion Fruit*). Themes sync across the popup, sidebar, and edit modal.

## Showcase

<!-- Replace these comments with real screenshots or GIFs stored in a /docs folder -->

| Popup & Filter Controls | Notes Sidebar ||
| :---: | :---: | :---: |
| ![Popup](docs/popup.png) | ![Sidebar](docs/sideBar.png) |

## Demo Clips

| Warm Filter & Themes | Timestamp Notes |
| :---: | :---: |
| ![Filter Demo](docs/yellowFilter.gif) | ![Notes Demo](docs/notesPanel.gif) |
## Shortcuts

| Action | Shortcut | Scope |
| :--- | :--- | :--- |
| Toggle warm reading filter | `Alt + Shift + Y` | YouTube `/watch` & `/shorts` |
| Open / close notes sidebar | `Alt + N` | YouTube |
| Close edit modal or theme menu | `Esc` | Active overlay |

## Installation

1. **Get the files:** Click **Code → Download ZIP** and extract it to a permanent folder (or run `git clone https://github.com/Swas-esc/Margin.git`).
2. **Open Extensions:** Visit `chrome://extensions` in Chrome and toggle **Developer mode** ON (top-right).
3. **Load unpacked:** Click **Load unpacked** (top-left) and select the `Margin` folder containing `manifest.json`.

### Pin & launch
1. Click the **puzzle piece** icon in Chrome's toolbar and **pin Margin**.
2. Hard-refresh any open YouTube tab (`Ctrl + Shift + R` / `Cmd + Shift + R`).
3. Click the **Margin** icon for filters and themes, or press `Alt + N` on a video for notes.

### Updating Margin later
- **Git:** Run `git pull origin main` in the `Margin` folder, then click **Reload (↻)** on the Margin card in `chrome://extensions`.
- **ZIP:** Extract the new version over your existing folder, then click **Reload (↻)** in `chrome://extensions`.

### Quick fixes
- **Manifest missing:** Select the inner `Margin` folder that directly holds `manifest.json`.
- **Path not found:** Folder was moved or renamed—click **Remove** and run **Load unpacked** again.
- **Shortcut not working:** Hard-refresh the YouTube tab after installing or reloading.

## License

This project is licensed under the [MIT License](LICENSE) — you are free to use, modify, and distribute it with attribution.