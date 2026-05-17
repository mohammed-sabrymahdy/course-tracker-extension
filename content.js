"use strict";

// ══════════════════════════════════════════════════════════════════
// 1. CONSTANTS
// ══════════════════════════════════════════════════════════════════

const COMPLETION_THRESHOLD = 0.85; // 85% watched = complete
const STORAGE_PREFIX = "pl_"; // storage key prefix
const TICK_INTERVAL_MS = 5000; // progress save interval
const DEBOUNCE_MS = 500; // mutation debounce

const SEL = {
  // Playlist sidebar items (watch page)
  playlistItems: "ytd-playlist-panel-video-renderer",
  playlistHeader: "#playlist-header",
  playlistTitle:
    "ytd-playlist-panel-renderer #playlist-header-description, ytd-playlist-panel-renderer yt-formatted-string.title",

  // Playlist browse page items
  browseItems: "ytd-playlist-video-renderer",

  // Video player
  video: "video.html5-main-video",

  // Metadata
  videoTitle:
    "h1.ytd-watch-metadata yt-formatted-string, #title h1 yt-formatted-string",
};

// ══════════════════════════════════════════════════════════════════
// 2. STORAGE MANAGER
// ══════════════════════════════════════════════════════════════════

const StorageManager = {
  /**
   * Returns full playlist data object from local storage.
   * Shape: { videos: { [videoId]: { watched: bool, progress: 0-1, ignoreed: bool } }, title: string }
   */
  async getPlaylist(playlistId) {
    const key = STORAGE_PREFIX + playlistId;
    return new Promise((resolve) => {
      chrome.storage.local.get(key, (result) => {
        resolve(result[key] || { videos: {}, title: "" });
      });
    });
  },

  async savePlaylist(playlistId, data) {
    const key = STORAGE_PREFIX + playlistId;
    return new Promise((resolve) => {
      chrome.storage.local.set({ [key]: data }, resolve);
    });
  },

  async getSettings() {
    return new Promise((resolve) => {
      chrome.storage.local.get("ct_settings", (result) => {
        resolve(
          result.ct_settings || {
            showMarkers: true,
            showNotifications: true,
            completionThreshold: COMPLETION_THRESHOLD,
          },
        );
      });
    });
  },

  async saveSettings(settings) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ ct_settings: settings }, resolve);
    });
  },

  /**
   * Mark a single video watched/unwatched within a playlist.
   */
  async markVideo(playlistId, videoId, watched, progress = 1) {
    const data = await this.getPlaylist(playlistId);
    data.videos[videoId] = { ...data.videos[videoId], watched, progress };
    await this.savePlaylist(playlistId, data);
  },

  async ignoreVideo(playlistId, videoId, ignored) {
    const data = await this.getPlaylist(playlistId);
    if (!data.videos[videoId]) data.videos[videoId] = {};
    data.videos[videoId].ignored = ignored;
    await this.savePlaylist(playlistId, data);
  },

  async resetPlaylist(playlistId) {
    const data = await this.getPlaylist(playlistId);
    data.videos = {};
    await this.savePlaylist(playlistId, data);
  },

  async getAllPlaylists() {
    return new Promise((resolve) => {
      chrome.storage.local.get(null, (items) => {
        const playlists = {};
        for (const [key, value] of Object.entries(items)) {
          if (key.startsWith(STORAGE_PREFIX)) {
            playlists[key.slice(STORAGE_PREFIX.length)] = value;
          }
        }
        resolve(playlists);
      });
    });
  },
};

// ══════════════════════════════════════════════════════════════════
// 3. VIDEO TRACKER
// ══════════════════════════════════════════════════════════════════

const VideoTracker = {
  videoEl: null,
  currentVideoId: null,
  currentPlaylistId: null,
  tickTimer: null,
  completed: false,
  settings: null,

  init(settings) {
    this.settings = settings;
  },

  /**
   * Called whenever the URL/video changes.
   */
  async attach(videoId, playlistId) {
    this.detach();

    if (!videoId || !playlistId) return;

    this.currentVideoId = videoId;
    this.currentPlaylistId = playlistId;
    this.completed = false;

    // Check if already completed
    const data = await StorageManager.getPlaylist(playlistId);
    this.completed = !!data.videos[videoId]?.watched;

    // Start watching the <video> element
    this._watchVideoElement();
  },

  detach() {
    clearInterval(this.tickTimer);
    this.tickTimer = null;
    this.videoEl = null;
    this.completed = false;
  },

  _watchVideoElement() {
    const tryFind = () => {
      const el = document.querySelector(SEL.video);
      if (el) {
        this.videoEl = el;
        this._startTick();
      } else {
        setTimeout(tryFind, 800);
      }
    };
    tryFind();
  },

  _startTick() {
    clearInterval(this.tickTimer);
    this.tickTimer = setInterval(() => this._tick(), TICK_INTERVAL_MS);
    this._tick(); // immediate first tick
  },

  async _tick() {
    const el = this.videoEl;
    if (!el || !el.duration || !this.currentVideoId) return;

    const ratio = el.currentTime / el.duration;
    const threshold =
      this.settings?.completionThreshold || COMPLETION_THRESHOLD;

    // Save progress
    const data = await StorageManager.getPlaylist(this.currentPlaylistId);
    if (!data.videos[this.currentVideoId])
      data.videos[this.currentVideoId] = {};
    data.videos[this.currentVideoId].progress = ratio;

    if (!this.completed && ratio >= threshold) {
      // First time crossing threshold → mark complete
      this.completed = true;
      data.videos[this.currentVideoId].watched = true;
      data.videos[this.currentVideoId].completedAt = Date.now();

      await StorageManager.savePlaylist(this.currentPlaylistId, data);

      // Notify background & UI
      const videoTitle =
        document.querySelector(SEL.videoTitle)?.textContent?.trim() || "";
      const playlistTitle = UIRenderer.currentPlaylistTitle || "";
      const completedCount = Object.values(data.videos).filter(
        (v) => v.watched,
      ).length;
      const totalCount = UIRenderer.totalVideoCount || completedCount;
      const progress = totalCount > 0 ? (completedCount / totalCount) * 100 : 0;

      chrome.runtime.sendMessage({
        type: "VIDEO_COMPLETED",
        data: {
          videoId: this.currentVideoId,
          videoTitle,
          playlistId: this.currentPlaylistId,
          playlistTitle,
          progress,
        },
      });

      UIRenderer.onVideoCompleted(this.currentVideoId);
    } else {
      await StorageManager.savePlaylist(this.currentPlaylistId, data);
    }
  },
};

// ══════════════════════════════════════════════════════════════════
// 4. UI RENDERER
// ══════════════════════════════════════════════════════════════════

const UIRenderer = {
  currentPlaylistId: null,
  currentPlaylistTitle: "",
  totalVideoCount: 0,
  showMarkers: true,
  progressBarEl: null,
  progressBarContainer: null,

  init(settings) {
    this.showMarkers = settings.showMarkers !== false;
  },

  // ── Progress Bar (top of playlist panel) ──────────────────────

  async renderProgressBar(playlistId) {
    if (!playlistId) return;
    this.currentPlaylistId = playlistId;

    const data = await StorageManager.getPlaylist(playlistId);
    const videos = Object.values(data.videos);
    const completed = videos.filter((v) => v.watched).length;

    // Count total items in DOM
    const items = document.querySelectorAll(
      SEL.playlistItems + ", " + SEL.browseItems,
    );
    this.totalVideoCount = items.length || Math.max(completed, 1);

    const pct = Math.round((completed / this.totalVideoCount) * 100);

    this._upsertProgressBar(completed, this.totalVideoCount, pct, playlistId);
  },

  _upsertProgressBar(completed, total, pct, playlistId) {
    // Find or create container
    let container = document.getElementById("ct-progress-container");

    if (!container) {
      container = document.createElement("div");
      container.id = "ct-progress-container";
      container.innerHTML = this._progressBarHTML();

      // Insert into playlist panel header
      const header =
        document.querySelector(SEL.playlistHeader) ||
        document.querySelector("#playlist-header-description") ||
        document.querySelector("ytd-playlist-panel-renderer #header");

      if (header) {
        header.insertAdjacentElement("afterend", container);
      } else {
        // Fallback: insert near top of sidebar
        const panel = document.querySelector(
          "ytd-playlist-panel-renderer, #secondary",
        );
        if (panel) panel.prepend(container);
      }

      this.progressBarContainer = container;

      // Wire up Reset button
      container
        .querySelector("#ct-reset-btn")
        ?.addEventListener("click", () => {
          this._confirmReset(playlistId);
        });

      // Wire up toggle button
      container
        .querySelector("#ct-toggle-btn")
        ?.addEventListener("click", () => {
          this.toggleMarkers();
        });

      // Wire up export button
      container
        .querySelector("#ct-export-btn")
        ?.addEventListener("click", () => {
          this._exportProgress();
        });
    }

    // Update values
    const fillEl = container.querySelector("#ct-bar-fill");
    const pctEl = container.querySelector("#ct-pct-text");
    const countEl = container.querySelector("#ct-count-text");

    if (fillEl) fillEl.style.width = pct + "%";
    if (pctEl) pctEl.textContent = pct + "%";
    if (countEl) countEl.textContent = `${completed} / ${total} videos`;

    // Color based on progress
    if (fillEl) {
      fillEl.className =
        "ct-bar-fill " +
        (pct === 100 ? "ct-bar-complete" : pct > 50 ? "ct-bar-mid" : "");
    }
  },

  _progressBarHTML() {
    return `
      <div class="ct-header">
        <span class="ct-logo">📚</span>
        <span class="ct-title">Course Progress</span>
        <div class="ct-actions">
          <button id="ct-toggle-btn" class="ct-action-btn" title="Toggle markers (Alt+H)">👁</button>
          <button id="ct-export-btn" class="ct-action-btn" title="Export progress">⬇️</button>
          <button id="ct-reset-btn"  class="ct-action-btn ct-reset" title="Reset progress (Alt+R)">↺</button>
        </div>
      </div>
      <div class="ct-stats">
        <span id="ct-count-text" class="ct-count">0 / 0 videos</span>
        <span id="ct-pct-text"   class="ct-pct">0%</span>
      </div>
      <div class="ct-bar-track">
        <div id="ct-bar-fill" class="ct-bar-fill"></div>
      </div>
    `;
  },

  // ── Video Completion Badges ────────────────────────────────────

  async renderBadges(playlistId) {
    if (!playlistId || !this.showMarkers) return;
    this.currentPlaylistId = playlistId;

    const data = await StorageManager.getPlaylist(playlistId);
    const items = document.querySelectorAll(
      SEL.playlistItems + ", " + SEL.browseItems,
    );

    items.forEach((item) => {
      const videoId = this._extractVideoIdFromItem(item);
      if (!videoId) return;

      const videoData = data.videos[videoId] || {};
      this._applyBadge(item, videoId, videoData, playlistId);
    });

    this.totalVideoCount = items.length;
  },

  _applyBadge(item, videoId, videoData, playlistId) {
    // Avoid duplicate badge
    if (item.querySelector(".ct-badge")) {
      // Just update state
      const badge = item.querySelector(".ct-badge");
      this._updateBadgeState(badge, videoData);
      return;
    }

    // Create badge element
    const badge = document.createElement("div");
    badge.className = "ct-badge";
    badge.dataset.videoId = videoId;
    this._updateBadgeState(badge, videoData);

    // Tooltip
    badge.title = videoData.watched
      ? `Completed ✓ — Click to unmark`
      : "Click to mark as completed";

    // Click: toggle completed
    badge.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const current = data_cache[videoId]?.watched || false;
      await StorageManager.markVideo(playlistId, videoId, !current);
      await this.renderBadges(playlistId);
      await this.renderProgressBar(playlistId);
    });

    // Right-click context menu: ignore
    badge.addEventListener("contextmenu", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const current = data_cache[videoId]?.ignored || false;
      await StorageManager.ignoreVideo(playlistId, videoId, !current);
      await this.renderBadges(playlistId);
    });

    // Inject into item
    item.style.position = "relative";
    item.appendChild(badge);
  },

  _updateBadgeState(badge, videoData) {
    badge.innerHTML = "";
    badge.className = "ct-badge";

    if (videoData.ignored) {
      badge.classList.add("ct-badge-ignored");
      badge.innerHTML = '<span class="ct-badge-icon">—</span>';
      badge.title = "Ignored (right-click to restore)";
    } else if (videoData.watched) {
      badge.classList.add("ct-badge-done");
      badge.innerHTML = `
        <span class="ct-badge-icon ct-check">✓</span>
        <span class="ct-badge-ripple"></span>
      `;
    } else if (videoData.progress > 0.1) {
      badge.classList.add("ct-badge-partial");
      const pct = Math.round((videoData.progress || 0) * 100);
      badge.innerHTML = `<span class="ct-badge-icon">${pct}%</span>`;
    } else {
      badge.classList.add("ct-badge-empty");
      badge.innerHTML = '<span class="ct-badge-icon">○</span>';
    }
  },

  // ── "Completed!" Flash on current video ───────────────────────

  onVideoCompleted(videoId) {
    // Flash animation on the current item
    const items = document.querySelectorAll(
      SEL.playlistItems + ", " + SEL.browseItems,
    );
    items.forEach((item) => {
      if (this._extractVideoIdFromItem(item) === videoId) {
        item.classList.add("ct-item-flash");
        setTimeout(() => item.classList.remove("ct-item-flash"), 1500);
      }
    });

    // Refresh UI
    setTimeout(() => {
      this.renderBadges(this.currentPlaylistId);
      this.renderProgressBar(this.currentPlaylistId);
    }, 300);
  },

  // ── Mark-as-Completed Button on video page ───────────────────

  renderMarkButton(videoId, playlistId) {
    if (document.getElementById("ct-mark-btn")) return;

    const btn = document.createElement("button");
    btn.id = "ct-mark-btn";
    btn.className = "ct-mark-btn";
    btn.textContent = "✓ Mark as Completed";

    btn.addEventListener("click", async () => {
      const data = await StorageManager.getPlaylist(playlistId);
      const already = data.videos[videoId]?.watched;
      await StorageManager.markVideo(playlistId, videoId, !already);
      btn.textContent = already ? "✓ Mark as Completed" : "✔ Completed!";
      btn.classList.toggle("ct-mark-btn-done", !already);
      await this.renderBadges(playlistId);
      await this.renderProgressBar(playlistId);
    });

    // Insert below video title
    const titleEl = document
      .querySelector(SEL.videoTitle)
      ?.closest("ytd-watch-metadata, #title");
    if (titleEl) {
      titleEl.insertAdjacentElement("afterend", btn);
    }
  },

  // ── Toggle markers visibility ─────────────────────────────────

  toggleMarkers() {
    this.showMarkers = !this.showMarkers;
    document.querySelectorAll(".ct-badge").forEach((b) => {
      b.style.display = this.showMarkers ? "" : "none";
    });
    const btn = document.getElementById("ct-toggle-btn");
    if (btn) btn.textContent = this.showMarkers ? "👁" : "👁‍🗨";
    StorageManager.saveSettings({ showMarkers: this.showMarkers });
  },

  // ── Reset confirm ─────────────────────────────────────────────

  async _confirmReset(playlistId) {
    // Inline confirm inside the bar
    const container = document.getElementById("ct-progress-container");
    if (!container) return;

    const original = container.innerHTML;
    container.innerHTML = `
      <div class="ct-confirm">
        <span>Reset all progress for this playlist?</span>
        <div class="ct-confirm-btns">
          <button id="ct-confirm-yes" class="ct-btn-danger">Yes, Reset</button>
          <button id="ct-confirm-no"  class="ct-btn-cancel">Cancel</button>
        </div>
      </div>
    `;

    container
      .querySelector("#ct-confirm-yes")
      ?.addEventListener("click", async () => {
        await StorageManager.resetPlaylist(playlistId);
        container.remove();
        this.progressBarContainer = null;
        await this.renderProgressBar(playlistId);
        await this.renderBadges(playlistId);
      });

    container.querySelector("#ct-confirm-no")?.addEventListener("click", () => {
      container.remove();
      this.progressBarContainer = null;
      this.renderProgressBar(playlistId);
    });
  },

  // ── Export ────────────────────────────────────────────────────

  async _exportProgress() {
    const response = await chrome.runtime.sendMessage({ type: "EXPORT_DATA" });
    const json = JSON.stringify(response.data, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `course-tracker-backup-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  },

  // ── Helpers ───────────────────────────────────────────────────

  _extractVideoIdFromItem(item) {
    // From href links inside item
    const link = item.querySelector('a[href*="watch"]');
    if (!link) return null;
    try {
      const url = new URL(link.href, location.origin);
      return url.searchParams.get("v");
    } catch {
      return null;
    }
  },
};

// Cache to avoid async in click handlers
let data_cache = {};

// ══════════════════════════════════════════════════════════════════
// 5. URL / PAGE PARSER
// ══════════════════════════════════════════════════════════════════

function parseCurrentPage() {
  const url = new URL(location.href);
  const videoId = url.searchParams.get("v") || null;
  const playlistId = url.searchParams.get("list") || null;
  const isWatch = url.pathname === "/watch";
  const isPlaylist = url.pathname === "/playlist";

  return { videoId, playlistId, isWatch, isPlaylist };
}

// ══════════════════════════════════════════════════════════════════
// 6. YOUTUBE OBSERVER — SPA navigation watcher
// ══════════════════════════════════════════════════════════════════

const YouTubeObserver = {
  observer: null,
  lastUrl: "",
  debounceTimer: null,

  start() {
    // yt-navigate-finish fires after SPA navigations
    document.addEventListener("yt-navigate-finish", () => this._onNavigation());

    // MutationObserver for DOM changes (playlist items loading)
    this.observer = new MutationObserver(() => {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => this._onMutation(), DEBOUNCE_MS);
    });

    this.observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: false,
    });

    // Initial run
    this._onNavigation();
  },

  _onNavigation() {
    const url = location.href;
    if (url === this.lastUrl) return;
    this.lastUrl = url;

    // Small delay to let YT render new page
    setTimeout(() => this._update(), 600);
  },

  _onMutation() {
    this._update();
  },

  async _update() {
    const { videoId, playlistId, isWatch, isPlaylist } = parseCurrentPage();

    if (!playlistId && !isPlaylist) {
      // Not on a playlist page at all
      return;
    }

    // Refresh data cache
    if (playlistId) {
      const d = await StorageManager.getPlaylist(playlistId);
      data_cache = d.videos || {};
      UIRenderer.currentPlaylistTitle = d.title || "";
    }

    if (isWatch && videoId && playlistId) {
      // Watch page with playlist
      VideoTracker.attach(videoId, playlistId);
      UIRenderer.renderProgressBar(playlistId);
      UIRenderer.renderBadges(playlistId);
      UIRenderer.renderMarkButton(videoId, playlistId);
    } else if (isPlaylist && playlistId) {
      // Browse playlist page
      UIRenderer.renderProgressBar(playlistId);
      UIRenderer.renderBadges(playlistId);
    }
  },
};

// ══════════════════════════════════════════════════════════════════
// 7. COMMAND HANDLER (from background.js keyboard shortcuts)
// ══════════════════════════════════════════════════════════════════

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type !== "COMMAND") return;
  const { videoId, playlistId } = parseCurrentPage();

  switch (message.command) {
    case "mark-completed":
      if (videoId && playlistId) {
        StorageManager.markVideo(playlistId, videoId, true).then(() => {
          UIRenderer.renderBadges(playlistId);
          UIRenderer.renderProgressBar(playlistId);
          showToast("✅ Marked as completed!");
        });
      }
      break;

    case "reset-progress":
      if (playlistId) {
        UIRenderer._confirmReset(playlistId);
      }
      break;

    case "toggle-markers":
      UIRenderer.toggleMarkers();
      break;
  }
  sendResponse({ ok: true });
});

// ══════════════════════════════════════════════════════════════════
// 8. TOAST NOTIFICATION
// ══════════════════════════════════════════════════════════════════

function showToast(message) {
  let toast = document.getElementById("ct-toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "ct-toast";
    toast.className = "ct-toast";
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.add("ct-toast-show");
  clearTimeout(toast._timer);
  toast._timer = setTimeout(
    () => toast.classList.remove("ct-toast-show"),
    2800,
  );
}

// ══════════════════════════════════════════════════════════════════
// 9. BOOTSTRAP
// ══════════════════════════════════════════════════════════════════

async function init() {
  const settings = await StorageManager.getSettings();
  VideoTracker.init(settings);
  UIRenderer.init(settings);
  YouTubeObserver.start();
  console.log("[CourseTracker] Initialized ✓");
}

// Wait for page to be somewhat ready
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
