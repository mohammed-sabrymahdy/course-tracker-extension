"use strict";

// ─── Constants ────────────────────────────────────────────────────────────────
const SYNC_ALARM_NAME = "ct-periodic-sync";
const SYNC_INTERVAL_MIN = 30; // minutes

// ─── Install / Startup ────────────────────────────────────────────────────────
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") {
    console.log("[CourseTracker] Extension installed.");
    chrome.alarms.create(SYNC_ALARM_NAME, {
      periodInMinutes: SYNC_INTERVAL_MIN,
    });
  }
  if (reason === "update") {
    console.log("[CourseTracker] Extension updated.");
  }
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(SYNC_ALARM_NAME, { periodInMinutes: SYNC_INTERVAL_MIN });
});

// ─── Alarm Handler (Periodic Sync) ───────────────────────────────────────────
chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === SYNC_ALARM_NAME) {
    performSync();
  }
});

/**
 * Sync local storage → chrome.storage.sync (fallback: just log).
 * chrome.storage.sync has a 100KB quota; we store only essential data.
 */
async function performSync() {
  try {
    const local = await chrome.storage.local.get(null);
    // Only sync progress data (not settings) to stay within quota
    const toSync = {};
    for (const [key, value] of Object.entries(local)) {
      if (key.startsWith("pl_")) toSync[key] = value;
    }
    await chrome.storage.sync.set(toSync);
    console.log("[CourseTracker] Synced to chrome.storage.sync");
  } catch (err) {
    console.warn("[CourseTracker] Sync failed:", err.message);
  }
}

// ─── Keyboard Commands ────────────────────────────────────────────────────────
chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url?.includes("youtube.com")) return;

  // Forward command to content script
  chrome.tabs.sendMessage(tab.id, { type: "COMMAND", command });
});

// ─── Message Handlers ─────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case "VIDEO_COMPLETED":
      handleVideoCompleted(message.data, sender.tab);
      sendResponse({ ok: true });
      break;

    case "GET_SYNC_DATA":
      chrome.storage.sync.get(null).then((data) => sendResponse({ data }));
      return true; // async

    case "FORCE_SYNC":
      performSync().then(() => sendResponse({ ok: true }));
      return true;

    case "IMPORT_DATA":
      importData(message.data).then((result) => sendResponse(result));
      return true;

    case "EXPORT_DATA":
      exportData().then((data) => sendResponse({ data }));
      return true;
  }
});

// ─── Video Completed Handler ──────────────────────────────────────────────────
function handleVideoCompleted(
  { videoId, videoTitle, playlistId, playlistTitle, progress },
  tab,
) {
  // Show a subtle notification
  chrome.notifications.create(`ct-${videoId}`, {
    type: "basic",
    iconUrl: "icons/icon48.png",
    title: "✅ Video Completed!",
    message: `"${truncate(videoTitle, 60)}" — ${Math.round(progress)}% of ${playlistTitle || "playlist"} done`,
    priority: 0,
    silent: true,
  });

  // Auto-clear after 4 seconds
  setTimeout(() => chrome.notifications.clear(`ct-${videoId}`), 4000);
}

// ─── Export / Import ──────────────────────────────────────────────────────────
async function exportData() {
  const local = await chrome.storage.local.get(null);
  return {
    version: "1.0",
    exportedAt: new Date().toISOString(),
    data: local,
  };
}

async function importData(payload) {
  try {
    if (!payload?.data) return { ok: false, error: "Invalid data format" };
    await chrome.storage.local.set(payload.data);
    await performSync();
    return { ok: true, count: Object.keys(payload.data).length };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function truncate(str, max) {
  return str?.length > max ? str.slice(0, max) + "…" : str || "";
}
