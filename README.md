# 📚 Course Tracker for YouTube

> Track your learning progress inside YouTube playlists — know exactly what you've watched, what's left, and how far you've come.

---

## ✨ Features

| Feature | Description |
|---------|-------------|
| ✅ Auto-tracking | Marks videos complete when you watch ≥85% |
| 📊 Progress bar | Animated bar + percentage at the top of every playlist |
| 🏷️ Visual badges | Clean ✓ badges on completed videos in the sidebar |
| 🔄 Sync | Cross-device sync via `chrome.storage.sync` |
| 💾 Export/Import | Backup and restore your progress as JSON |
| ⌨️ Shortcuts | `Alt+C`, `Alt+R`, `Alt+H` keyboard shortcuts |
| 🌙 Dark Mode | Seamlessly matches YouTube's dark theme |
| 🔕 Notifications | Subtle system notifications on video completion |
| 🚫 Ignore videos | Right-click a badge to ignore specific videos |
| ↺ Reset progress | Per-playlist reset with confirmation |

---

## 🚀 Installation

### Method 1: Load Unpacked (Development)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/your-username/course-tracker-youtube.git
   cd course-tracker-youtube
   ```

2. Open Chrome and navigate to:
   ```
   chrome://extensions
   ```

3. Enable **Developer Mode** (toggle in top-right corner).

4. Click **"Load unpacked"** and select the project folder.

5. The extension icon (📚) will appear in your toolbar.

### Method 2: Chrome Web Store
*(Coming soon — after publishing)*

---

## 🎮 How to Use

1. **Open any YouTube playlist** — go to `youtube.com` and open a course playlist.

2. **Watch videos** — the extension automatically detects when you've watched ≥85% and marks it complete.

3. **Check progress** — a progress bar appears at the top of the playlist panel showing:
   - How many videos you've completed
   - Your percentage through the course

4. **Use the popup** — click the 📚 icon in your toolbar to:
   - See all tracked playlists
   - Export/import your data
   - Adjust settings

5. **Manual marking** — click any badge to toggle a video complete/incomplete. Use the "Mark as Completed" button below the video player.

6. **Right-click a badge** to ignore a video (it won't count toward the total).

### Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Alt+C` | Mark current video as completed |
| `Alt+R` | Reset progress for current playlist |
| `Alt+H` | Toggle completion badges visibility |

---

## 📁 Project Structure

```
course-tracker-youtube/
│
├── manifest.json          # Extension configuration (Manifest V3)
│
├── background.js          # Service worker
│                          #   - Cross-device sync scheduling
│                          #   - Keyboard command routing
│                          #   - Notification management
│                          #   - Export / Import handlers
│
├── content.js             # Main content script (injected into YouTube)
│                          #   - YouTubeObserver  : SPA nav + DOM watcher
│                          #   - StorageManager   : chrome.storage wrapper
│                          #   - VideoTracker     : progress detection
│                          #   - UIRenderer       : badges, progress bar, buttons
│
├── styles.css             # Content script styles
│                          #   - YouTube dark/light mode compatible
│                          #   - CSS custom properties for theming
│                          #   - Animations & transitions
│
├── popup.html             # Extension popup UI
├── popup.js               # Popup controller
│                          #   - Current playlist stats
│                          #   - All playlists list with ring charts
│                          #   - Settings management
│                          #   - Export / Import
│
├── icons/
│   ├── icon16.png
│   ├── icon32.png
│   ├── icon48.png
│   └── icon128.png
│
└── README.md              # This file
```

---

## 🛠️ Development

### Prerequisites
- Google Chrome (or any Chromium browser)
- Basic knowledge of Chrome Extension APIs

### Local Development Workflow

1. Make changes to any file.
2. Go to `chrome://extensions` → find "Course Tracker" → click the **refresh icon (↺)**.
3. Reload the YouTube tab.

### Key Design Decisions

**Why `chrome.storage.local` + `chrome.storage.sync`?**
- `local` is used for all reads/writes (fast, 5MB limit)
- `sync` is used for backup/cross-device (100KB limit, only progress data)
- A periodic alarm syncs local → sync every 30 minutes

**Why MutationObserver?**
- YouTube is a Single Page Application (SPA)
- Page navigations don't trigger a full reload
- We listen to `yt-navigate-finish` events AND watch DOM mutations
- A debounce prevents excessive re-renders on rapid DOM changes

**Why 85% threshold?**
- Covers intros, outros, sponsor segments that users may skip
- Configurable in `StorageManager.getSettings()`

**Why Video ID (not title) for tracking?**
- Video IDs are stable; titles can change
- Allows accurate cross-device sync

---

## 🔧 Configuration

Settings are stored in `chrome.storage.local` under key `ct_settings`:

```json
{
  "showMarkers": true,
  "showNotifications": true,
  "completionThreshold": 0.85,
  "syncEnabled": true
}
```

To change the completion threshold programmatically:
```js
chrome.storage.local.set({
  ct_settings: { completionThreshold: 0.90 }
});
```

---

## 🚀 Future Development Ideas

- [ ] **Statistics dashboard** — time spent, completion velocity charts
- [ ] **Notes per video** — add personal notes while watching
- [ ] **Reminder system** — "Continue where you left off" notifications
- [ ] **Multiple completion states** — "In Progress", "Needs Review", "Mastered"
- [ ] **Tag playlists** — group courses by topic/skill
- [ ] **YouTube API integration** — auto-fetch playlist metadata
- [ ] **Firefox port** — using WebExtensions API (largely compatible)
- [ ] **Theme customization** — custom badge colors per playlist
- [ ] **Pomodoro integration** — study session timer overlay

---

## ⚠️ Known Issues & Solutions

### YouTube Updates Breaking Selectors
YouTube frequently updates its DOM structure. If badges stop appearing:

1. Open DevTools on a YouTube playlist page
2. Inspect a playlist item to find the current selector
3. Update `SEL.playlistItems` or `SEL.browseItems` in `content.js`

**Recommended fix**: The `YouTubeObserver` uses multiple fallback selectors. Add new selectors to the `SEL` object rather than replacing existing ones.

### Content Security Policy (CSP)
If YouTube tightens its CSP and blocks inline styles:
- Move all dynamic styles to CSS classes
- Use `classList.add/remove` instead of `element.style`

### Storage Quota
`chrome.storage.sync` has a 100KB quota. If you track many playlists:
- Export and clear old data via the popup
- The extension gracefully falls back to `local` storage if sync fails

---

## 📦 Publishing to Chrome Web Store

1. Zip the entire project folder (excluding `.git/`):
   ```bash
   zip -r course-tracker-v1.0.zip . --exclude "*.git*" --exclude "*.md"
   ```

2. Go to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)

3. Pay the one-time $5 developer fee (if not already)

4. Click "New Item" → upload the zip

5. Fill in store listing:
   - **Name**: Course Tracker for YouTube
   - **Category**: Productivity
   - **Description**: Track your progress through YouTube course playlists

6. Add screenshots (1280×800 or 640×400)

7. Submit for review (typically 1-3 business days)

---

## 📄 License

MIT License — free to use, modify, and distribute.

---

## 🙏 Credits

Built with ❤️ using:
- Chrome Extensions Manifest V3
- `chrome.storage` API (local + sync)
- `MutationObserver` for SPA navigation
- CSS custom properties for dark mode
- SVG ring charts in popup

---

*"The best investment you can make is in yourself." — Warren Buffett*
