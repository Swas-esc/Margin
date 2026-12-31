// ========================================
// VIDEO FILTER ENGINE & M3 SNACKBAR TOAST
// ========================================

// Default filter settings (matches the "study warm" preset)
const DEFAULT_FILTER_SETTINGS = {
  filterEnabled: false,
  warmth: 40,
  brightness: 90,
  contrast: 95,
  saturation: 90,
};

// Local copy of active settings for instant hotkey toggles
let currentSettings = { ...DEFAULT_FILTER_SETTINGS };

// Safe check in case of old tab runs after reloading the extension
function hasChromeStorageSync() {
  return typeof chrome !== "undefined" && chrome.storage && chrome.storage.sync;
}

// Returns true only on the YT video pages (/watch, /shorts, or /live)
function isVideoPage() {
  const path = window.location.pathname;
  return (
    path.startsWith("/watch") ||
    path.startsWith("/shorts") ||
    path.startsWith("/live/")
  );
}

// Builds the CSS filter string from the current settings object
function buildFilterString(settings) {
  return `sepia(${settings.warmth}%) hue-rotate(-15deg) brightness(${settings.brightness}%) contrast(${settings.contrast}%) saturate(${settings.saturation}%)`;
}

// Applies or removes the CSS filter on YT <video> elements
function applyFilterToVideos() {
  const videos = document.querySelectorAll("video");
  if (!videos.length) return;

  const filterValue =
    currentSettings.filterEnabled && isVideoPage()
      ? buildFilterString(currentSettings)
      : "";

  videos.forEach((video) => {
    video.style.filter = filterValue;
  });
}

// =============================
// SNACKBAR TOAST NOTIFICATION
// ============================

function injectToastStyles() {
  if (document.getElementById('rfyt-toast-styles')) return;

  const style = document.createElement('style');
  style.id = 'rfyt-toast-styles';
  style.textContent = `
  @keyframes rfytToastIn {
      from { transform: translate(-50%, -20px) scale(0.95); opacity: 0; }
      to   { transform: translate(-50%, 0) scale(1); opacity: 1; }
    }
    @keyframes rfytToastOut {
      from { transform: translate(-50%, 0) scale(1); opacity: 1; }
      to   { transform: translate(-50%, -16px) scale(0.96); opacity: 0; }
    }
    .rfyt-toast {
      position: fixed;
      top: 20px;
      left: 50%;
      transform: translateX(-50%);
      background: #201f25;
      color: #f8bd67;
      border: 1px solid #49454f;
      border-radius: 28px;
      padding: 10px 20px;
      font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
      font-size: 13px;
      font-weight: 600;
      box-shadow: 0 6px 24px rgba(0, 0, 0, 0.45);
      z-index: 2147483647;
      pointer-events: none;
      white-space: nowrap;
      animation: rfytToastIn 0.28s cubic-bezier(0.05, 0.7, 0.1, 1) forwards;
    }
    .rfyt-toast.hide {
      animation: rfytToastOut 0.22s cubic-bezier(0.3, 0, 0.8, 0.15) forwards;
    }
  `;
  document.head.appendChild(style);
}

let toastTimeoutId = null;

function showFilterToast(enabled) {
  injectToastStyles();

  // Remove any existing toast so rapid toggles dont stack
  const existing = document.getElementById('rfyt-snackbar-toast');
  if (existing) existing.remove();
  if (toastTimeoutId) clearTimeout(toastTimeoutId);

  const toast = document.createElement('div');
  toast.id = "rfyt-snackbar-toast";
  toast.className = 'rfyt-toast';
  toast.innerText = enabled
    ? 'Yellow Light Filter Has Been Enabled!'
    : 'Yellow Light Filter Disabled';

  document.body.appendChild(toast);

  toastTimeoutId = setTimeout(() => {
    toast.classList.add('hide');
    setTimeout(() => toast.remove(), 240);
  }, 1800);
}

// ==============================
// LOAD SYNC & LISTEN FOR CHANGES
// =============================

function loadAndApplySettings() {
  if (!hasChromeStorageSync()) return;

  chrome.storage.sync.get(Object.keys(DEFAULT_FILTER_SETTINGS), (result) => {
    currentSettings = {
      filterEnabled:
        typeof result.filterEnabled === 'boolean'
          ? result.filterEnabled
          : DEFAULT_FILTER_SETTINGS.filterEnabled,
      warmth:
        typeof result.warmth === 'number'
          ? result.warmth
          : DEFAULT_FILTER_SETTINGS.warmth,
      brightness:
        typeof result.brightness === 'number'
          ? result.brightness
          : DEFAULT_FILTER_SETTINGS.brightness,
      contrast:
        typeof result.contrast === 'number'
          ? result.contrast
          : DEFAULT_FILTER_SETTINGS.contrast,
      saturation:
        typeof result.saturation === 'number'
          ? result.saturation
          : DEFAULT_FILTER_SETTINGS.saturation
    };

    applyFilterToVideos();
  });
}

// Listen for live updates from popup slider, presets or another tab
if (hasChromeStorageSync()) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'sync') return;

    let shouldUpdate = false;
    Object.keys(DEFAULT_FILTER_SETTINGS).forEach((key) => {
      if (changes[key]) {
        currentSettings[key] = changes[key].newValue;
        shouldUpdate = true;
      }
    });

    if (shouldUpdate) {
      applyFilterToVideos();
    }
  });
}

// Global Hotkey: Alt + Shift + Y (only triggers on /watch and /shorts with active <video> element)
document.addEventListener('keydown', (event) => {
  if (
    event.altKey && 
    event.shiftKey &&
    (event.key === 'Y' || event.key === 'y')
  ) {
    if (!isVideoPage()) return;
    if (!document.querySelector('video')) return;

    event.preventDefault();

    const nextState = !currentSettings.filterEnabled;
    currentSettings.filterEnabled = nextState;
    applyFilterToVideos();
    showFilterToast(nextState);

    if (hasChromeStorageSync()) {
      chrome.storage.sync.set({ filterEnabled: nextState });
    }
  }
});

// Reapply when navigating between YT pages without a full reload 
document.addEventListener('yt-navigate-finish', () => {
  applyFilterToVideos();
});

// Catch dynaically inserted <video> elements (eg. player lazy-load or Shorts)
const videoObserver = new MutationObserver(() => {
  if (currentSettings.filterEnabled && isVideoPage()) {
    applyFilterToVideos();
  }
});
videoObserver.observe(document.documentElement, {
  childList: true,
  subtree: true
});

// Initial run
loadAndApplySettings();