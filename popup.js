

'use strict';

const STORAGE_PREFIX = 'pl_';

// ─── Init ─────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  await loadCurrentPlaylist();
  await loadAllPlaylists();
  await loadSettings();
  wireActions();
  wireTabs();
});

// ─── Current Playlist Display ─────────────────────────────────────
async function loadCurrentPlaylist() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab?.url || '';

  if (!url.includes('youtube.com')) {
    showNoPlaylist(); return;
  }

  const params = new URL(url).searchParams;
  const playlistId = params.get('list');

  if (!playlistId) {
    showNoPlaylist(); return;
  }

  const data = await getPlaylist(playlistId);
  const videos   = Object.values(data.videos || {});
  const completed = videos.filter(v => v.watched).length;
  const ignored   = videos.filter(v => v.ignored).length;
  const total     = Math.max(videos.length, completed, 1);
  const effective = total - ignored;
  const pct       = effective > 0 ? Math.round((completed / effective) * 100) : 0;

  document.getElementById('current-card').style.display  = 'block';
  document.getElementById('no-playlist').style.display   = 'none';

  document.getElementById('current-title').textContent    = data.title || `Playlist ${playlistId.slice(0, 12)}…`;
  document.getElementById('current-pct').textContent      = pct + '%';
  document.getElementById('current-fraction').textContent = `${completed} / ${effective}`;
  document.getElementById('current-bar').style.width      = pct + '%';

  // Store for button handlers
  window._currentPlaylistId = playlistId;
}

function showNoPlaylist() {
  document.getElementById('current-card').style.display = 'none';
  document.getElementById('no-playlist').style.display  = 'block';
}

// ─── All Playlists ─────────────────────────────────────────────────
async function loadAllPlaylists() {
  const all   = await getAllPlaylists();
  const list  = document.getElementById('playlist-list');
  const entries = Object.entries(all);

  if (entries.length === 0) {
    list.innerHTML = '<div class="empty-state">No tracked playlists yet.<br>Open a YouTube playlist to begin.</div>';
    return;
  }

  list.innerHTML = '';

  entries.sort(([, a], [, b]) => {
    const aComplete = countCompleted(a);
    const bComplete = countCompleted(b);
    return bComplete - aComplete; // most progress first
  });

  for (const [plId, data] of entries) {
    const videos    = Object.values(data.videos || {});
    const completed = videos.filter(v => v.watched).length;
    const ignored   = videos.filter(v => v.ignored).length;
    const effective = Math.max(videos.length - ignored, 1);
    const pct       = Math.round((completed / effective) * 100);

    const item = document.createElement('div');
    item.className = 'playlist-item';
    item.innerHTML = `
      ${ringHTML(pct)}
      <div class="pl-info">
        <div class="pl-title">${escapeHtml(data.title || plId.slice(0, 18) + '…')}</div>
        <div class="pl-stats">${completed} / ${effective} · ${pct}%</div>
      </div>
      <button class="pl-del" data-id="${plId}" title="Delete progress">✕</button>
    `;

    // Open playlist on click
    item.addEventListener('click', (e) => {
      if (e.target.classList.contains('pl-del')) return;
      chrome.tabs.create({ url: `https://www.youtube.com/playlist?list=${plId}` });
    });

    // Delete
    item.querySelector('.pl-del').addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!confirm('Delete progress for this playlist?')) return;
      await chrome.storage.local.remove(STORAGE_PREFIX + plId);
      item.remove();
      if (list.children.length === 0) {
        list.innerHTML = '<div class="empty-state">No tracked playlists yet.</div>';
      }
    });

    list.appendChild(item);
  }
}

function ringHTML(pct) {
  const r   = 14;
  const c   = 2 * Math.PI * r;
  const dash = (pct / 100) * c;
  const color = pct === 100 ? '#22c55e' : pct > 50 ? '#0ea5e9' : '#f59e0b';
  return `
    <div class="pl-ring">
      <svg width="34" height="34" viewBox="0 0 34 34">
        <circle cx="17" cy="17" r="${r}" fill="none" stroke="rgba(255,255,255,0.07)" stroke-width="3"/>
        <circle cx="17" cy="17" r="${r}" fill="none" stroke="${color}" stroke-width="3"
          stroke-dasharray="${dash.toFixed(1)} ${c.toFixed(1)}"
          stroke-linecap="round"/>
        <text x="17" y="21" text-anchor="middle" font-size="7.5" fill="${color}" font-weight="700"
          font-family="sans-serif">${pct}%</text>
      </svg>
    </div>
  `;
}

function countCompleted(data) {
  return Object.values(data.videos || {}).filter(v => v.watched).length;
}

// ─── Settings ──────────────────────────────────────────────────────
async function loadSettings() {
  const s = await getSettings();
  document.getElementById('s-show-markers').checked  = s.showMarkers !== false;
  document.getElementById('s-notifications').checked = s.showNotifications !== false;
  document.getElementById('s-sync').checked           = s.syncEnabled !== false;

  // Save on change
  ['s-show-markers', 's-notifications', 's-sync'].forEach(id => {
    document.getElementById(id).addEventListener('change', saveSettingsFromUI);
  });
}

async function saveSettingsFromUI() {
  const settings = {
    showMarkers:       document.getElementById('s-show-markers').checked,
    showNotifications: document.getElementById('s-notifications').checked,
    syncEnabled:       document.getElementById('s-sync').checked,
  };
  await chrome.storage.local.set({ ct_settings: settings });

  // Tell the active content script
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.url?.includes('youtube.com')) {
    chrome.tabs.sendMessage(tab.id, { type: 'COMMAND', command: 'toggle-markers' }).catch(() => {});
  }
}

// ─── Quick Actions ─────────────────────────────────────────────────
function wireActions() {
  const sendCommand = async (command) => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url?.includes('youtube.com')) {
      try {
        await chrome.tabs.sendMessage(tab.id, { type: 'COMMAND', command });
      } catch {}
    }
    window.close();
  };

  document.getElementById('btn-mark')?.addEventListener('click', () => sendCommand('mark-completed'));
  document.getElementById('btn-toggle')?.addEventListener('click', () => sendCommand('toggle-markers'));
  document.getElementById('btn-reset')?.addEventListener('click', () => sendCommand('reset-progress'));

  document.getElementById('btn-export')?.addEventListener('click', async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url?.includes('youtube.com')) {
      chrome.tabs.sendMessage(tab.id, { type: 'COMMAND', command: 'export' }).catch(() => {});
    }
    const res = await chrome.runtime.sendMessage({ type: 'EXPORT_DATA' });
    downloadJSON(res.data, `course-tracker-${Date.now()}.json`);
  });

  document.getElementById('btn-export-settings')?.addEventListener('click', async () => {
    const res = await chrome.runtime.sendMessage({ type: 'EXPORT_DATA' });
    downloadJSON(res.data, `course-tracker-${Date.now()}.json`);
  });

  document.getElementById('btn-import-settings')?.addEventListener('click', () => {
    document.getElementById('import-file').click();
  });

  document.getElementById('import-file')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const text    = await file.text();
    const payload = JSON.parse(text);
    const res     = await chrome.runtime.sendMessage({ type: 'IMPORT_DATA', data: payload });
    alert(res.ok ? `✅ Imported ${res.count} entries.` : `❌ Error: ${res.error}`);
    if (res.ok) location.reload();
  });

  document.getElementById('sync-now')?.addEventListener('click', async (e) => {
    e.preventDefault();
    const res = await chrome.runtime.sendMessage({ type: 'FORCE_SYNC' });
    if (res.ok) showStatus('Synced ✓');
  });
}

// ─── Tabs ──────────────────────────────────────────────────────────
function wireTabs() {
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === target));
      document.querySelectorAll('.tab-panel').forEach(p => {
        p.classList.toggle('active', p.id === `tab-${target}`);
      });
    });
  });
}

// ─── Storage Helpers ───────────────────────────────────────────────
function getPlaylist(playlistId) {
  const key = STORAGE_PREFIX + playlistId;
  return new Promise(resolve => {
    chrome.storage.local.get(key, r => resolve(r[key] || { videos: {}, title: '' }));
  });
}

function getAllPlaylists() {
  return new Promise(resolve => {
    chrome.storage.local.get(null, items => {
      const out = {};
      for (const [k, v] of Object.entries(items)) {
        if (k.startsWith(STORAGE_PREFIX)) out[k.slice(STORAGE_PREFIX.length)] = v;
      }
      resolve(out);
    });
  });
}

function getSettings() {
  return new Promise(resolve => {
    chrome.storage.local.get('ct_settings', r => resolve(r.ct_settings || {}));
  });
}

// ─── Utils ─────────────────────────────────────────────────────────
function downloadJSON(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url  = URL.createObjectURL(blob);
  const a    = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}

function escapeHtml(str) {
  return str.replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
}

function showStatus(msg) {
  const footer = document.querySelector('.footer');
  if (!footer) return;
  const original = footer.innerHTML;
  footer.textContent = msg;
  setTimeout(() => { footer.innerHTML = original; wireActions(); }, 2000);
}
