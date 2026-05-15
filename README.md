# Mindmap PPT

An Obsidian plugin that converts your markdown outline into an animated, interactive mindmap PPT presentation — directly inside Obsidian.

Inspired by [agegr/mindmap-ppt](https://github.com/agegr/mindmap-ppt).

## Features

- Open any markdown note as a full-screen animated mindmap presentation
- Navigate nodes with keyboard (↑ ↓ / Page Up / Page Down), scroll wheel, or swipe
- Animated transitions and smooth camera tracking
- Adjustable zoom and active-node scale
- Progress slider for quick jumps
- Works on desktop and mobile

## Markdown Format

Your note should use an unordered list to define the mindmap tree. The first list item at the top level becomes the root node.

```markdown
- My Presentation
  - Chapter 1
    - Topic A
    - Topic B
  - Chapter 2
    - Topic C
      - Detail 1
      - Detail 2
    - Topic D
```

Multi-line node labels are supported — indent extra lines beneath the list item:

```markdown
- Root
  - Node with subtitle
    Second line becomes the title
```

Image attachments can be added with `@image`:

```markdown
- Node with image
    @image https://example.com/photo.jpg
```

## How to Use

1. Open a markdown note with a list structure.
2. Click the **presentation** icon in the left ribbon, or run the command **"Open current note as Mindmap PPT"** from the command palette.
3. The mindmap presentation opens in a new tab.

### Controls

| Action | How |
|---|---|
| Next node | ↓ / Page Down / scroll down / swipe up |
| Previous node | ↑ / Page Up / scroll up / swipe down |
| Jump to node | Drag the progress slider |
| Focus a specific node | Click any visible node |
| Zoom | Drag the Zoom slider |
| Active node scale | Drag the scale slider |
| Collapse controls | Click the − button |

## Settings

Go to **Settings → Mindmap PPT** to configure:

- **Default zoom level** — initial canvas zoom (70–140)
- **Default active node scale** — scale multiplier for the active node (100–200)

## Installation

### Manual

1. Download `main.js`, `styles.css`, `manifest.json` from the [latest release](https://github.com/hanzhichao/mindmap-ppt/releases).
2. Copy them to `<your vault>/.obsidian/plugins/mindmap-ppt/`.
3. Reload Obsidian and enable the plugin in Settings → Community plugins.

### Development

```bash
git clone https://github.com/hanzhichao/mindmap-ppt
cd mindmap-ppt
npm install
npm run dev
```

Copy the plugin folder into your vault's `.obsidian/plugins/` directory and enable it.

## Releasing

- Update version in `manifest.json` and `versions.json`.
- Run `npm run build` to produce `main.js`.
- Create a GitHub release tagged with the version number.
- Attach `main.js`, `styles.css`, `manifest.json` to the release.

## License

MIT
