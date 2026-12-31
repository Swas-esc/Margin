// SMART TIMESTAMP NOTES PANEL WITH M3 BOTTOM SHEET SLIDER

// Holds the notes for the currently open YouTube video
let videoNotes = [];

// Tracks which YT video ID is currently loaded in memory
let currentVideoId = null;

// ---------------------------------------------
// SEARCH, SORT & BULK MANAGEMENT HELPERS
// ---------------------------------------------

// Tracks the active search filter inside the Saved Notes bottom sheet
let notesSearchQuery = "";

// Returns a numeric second value for any note (handles older saved notes too)
function getNoteSeconds(note) {
  if (!note) return 0;
  return typeof note.seconds === "number" && Number.isFinite(note.seconds)
    ? note.seconds
    : parseTimeToSeconds(note.time);
}

// Sorts videoNotes in ascending video timeline order
function sortNotesChronologically() {
  videoNotes.sort((a, b) => getNoteSeconds(a) - getNoteSeconds(b));
}

// Safe storage checks in case an old tab runs after reloading the extension
function hasNotesStorageSync() {
  return typeof chrome !== "undefined" && Boolean(chrome.storage && chrome.storage.sync);
}

function hasNotesStorageLocal() {
  return typeof chrome !== "undefined" && Boolean(chrome.storage && chrome.storage.local);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getSafeNoteUrl(rawUrl) {
  if (typeof rawUrl !== "string") return "#";
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
  } catch {
    // Fall through to safe fallback
  }
  return "#";
}

function getVideoTitle() {
  return (document.title || "").replace(/\s*-\s*YouTube$/, "").trim() || "YouTube_Video";
}

function sanitizeFilename(name) {
  const cleaned = String(name || "")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "");
  return cleaned || "YouTube_Video";
}

function buildTimestampUrl(href, seconds) {
  const safeSeconds = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  try {
    const url = new URL(href);
    url.searchParams.set("t", `${safeSeconds}s`);
    url.hash = "";
    return url.toString();
  } catch {
    const sep = String(href).includes("?") ? "&" : "?";
    return `${href}${sep}t=${safeSeconds}s`;
  }
}

function formatAnkiField(value) {
  const str = String(value ?? "");
  if (/[\t\r\n"]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

// Shared MD generator used by both ".MD" download and "Copy All"
function buildMarkdownContent() {
  const videoTitle = getVideoTitle();
  let content = `# Video Notes: ${videoTitle}\n\n`;

  videoNotes.forEach((n) => {
    content += `### ${n.title || "Untitled Note"} ([${n.time}](${n.url}))\n${n.text || ""}\n\n`;
  });

  return { videoTitle, content };
}

// ------------------------------------------
// LIVE TIMESTAMP SYNC & PAUSE-ON-TYPE STATE
// ------------------------------------------

// Holds the active setInterval ID while the notes panel is open
let timestampIntervalId = null;

// Stores the locked second (number) once the user starts typing a note
let lockedTimestampSeconds = null;

// User preference for auto-pausing YT when focusing an input field
let pauseOnTypeEnabled = true;

// Tracks whether the extension paused the video so we never unpause manual pauses
let didAutoPause = false;

// Load saved Pause-on-Type preference from chrome.storage.sync on startup
if (hasNotesStorageSync()) {
  chrome.storage.sync.get(["pauseOnTypeEnabled"], (result) => {
    if (typeof result.pauseOnTypeEnabled === "boolean") {
      pauseOnTypeEnabled = result.pauseOnTypeEnabled;
      updatePauseOnTypeButtonUI();
    }
  });
}

// Update the visual state of the pause-on-type toggle chip inside the panel
function updatePauseOnTypeButtonUI() {
  const btn = document.getElementById("pauseOnTypeToggleBtn");
  if (!btn) return;

  if (pauseOnTypeEnabled) {
    btn.innerText = "⏸ Pause on type";
    btn.style.background = "var(--md-sys-color-primary-container)";
    btn.style.color = "var(--md-sys-color-primary)";
    btn.title = "Video auto-pauses when typing a note (click to disable)";
  } else {
    btn.innerText = "▶ Keep playing";
    btn.style.background = "var(--md-sys-color-surface-container-high)";
    btn.style.color = "var(--md-sys-color-on-surface-variant)";
    btn.title = "Video keeps playing when typing a note (click to enable)";
  }
}

// Starts live 500ms syncing of the timestamp badge while the panel is open
function startLiveTimestampSync() {
  stopLiveTimestampSync(); // Prevent duplicate intervals
  updateTimestampTag();

  timestampIntervalId = setInterval(() => {
    // Only update live when the user hasnt locked a timestamp by typing
    if (lockedTimestampSeconds === null) {
      updateTimestampTag();
    }
  }, 500);
}

// Stops the live timestamp interval when the panel closes
function stopLiveTimestampSync() {
  if (timestampIntervalId !== null) {
    clearInterval(timestampIntervalId);
    timestampIntervalId = null;
  }
}

// Runs whenever the user clicks into the Title or Details input
function handleEditorFocus() {
  const video = document.querySelector("video");
  if (!video) return;

  // 1. Lock the timestamp on the exact second the user began typing
  if (lockedTimestampSeconds === null) {
    lockedTimestampSeconds = Math.floor(video.currentTime);
    updateTimestampTag();
  }

  // 2. Auto-pause only if the preference is ON and the video is currently playing
  if (pauseOnTypeEnabled && !video.paused) {
    video.pause();
    didAutoPause = true;
  }
}

// Converts raw seconds (eg. 125 -> "02:05", 3665 -> "01:01:05")
function formatTime(seconds) {
  const safeSeconds =
    typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
      ? Math.floor(seconds)
      : 0;
  const h = Math.floor(safeSeconds / 3600);
  const m = Math.floor((safeSeconds % 3600) / 60)
    .toString()
    .padStart(2, "0");
  const s = (safeSeconds % 60).toString().padStart(2, "0");
  if (h > 0) {
    return `${h.toString().padStart(2, "0")}:${m}:${s}`;
  }
  return `${m}:${s}`;
}

// =================================
// IN-PAGE TIMESTAMP SEEKING HELPERS
// ================================

// Fallback parser: converts "MM:SS" or "HH:MM:SS" back into raw seconds.
// Useful for any older saved notes that dont have a numeric `note.seconds` fileld.
function parseTimeToSeconds(timeStr) {
  if (!timeStr || typeof timeStr !== "string") return 0;

  const parts = timeStr.split(":").map(Number);
  // Return 0 safely if any part is not a valid number
  if (parts.some((n) => Number.isNaN(n))) return 0;

  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];

  return 0;
}

// Jumps to active YouTube video directly to the clicked note's timestamp
function seekToNoteTimeStamp(noteIndex) {
  const note = videoNotes[noteIndex];
  if (!note) return;

  const video = document.querySelector("video");
  if (!video) return;

  // Use the numeric seconds saved in Upgrade 1 when available;
  // Otherwise parse the formatted "MM:SS" string as a fallback
  const targetSeconds =
    typeof note.seconds === "number" && Number.isFinite(note.seconds)
      ? note.seconds
      : parseTimeToSeconds(note.time);

  // Clamp to 0 or higher so invalid negative values never crash playback
  video.currentTime = Math.max(0, targetSeconds);

  // Resume playback if paused (safely catch browser autoplay rejections)
  const playPromise = video.play();
  if (playPromise && typeof playPromise.catch === "function") {
    playPromise.catch(() => {});
  }

  // Keep the editor's live timestamp badge synced to the new position
  updateTimestampTag();
}

// PER VIDEO PERSISTENCE HELPERS (chrome.storage.local)

// Extracts the unique ID from Watch, Shorts, or Live YT URLs
function getCurrentVideoId() {
  const urlParams = new URLSearchParams(window.location.search);
  const watchId = urlParams.get("v");
  if (watchId) return watchId;

  // Handle YT Shorts URLs: /shorts/VIDEO_ID
  const shortsMatch = window.location.pathname.match(/^\/shorts\/([^/?#]+)/);
  if (shortsMatch) return shortsMatch[1];

  // Handle YT Live URLs: /live/VIDEO_ID
  const liveMatch = window.location.pathname.match(/^\/live\/([^/?#]+)/);
  if (liveMatch) return liveMatch[1];

  // Return null on pages without a specific video (homefeed, search, etc)
  return null;
}

// Builds a namespaced storage key so notes dont collide with other data
function getStorageKey(videoId) {
  return `notes_${videoId}`;
}

// Saves the current videoNotes array to chrome.storage.local
function saveNotesForCurrentVideo() {
  if (!hasNotesStorageLocal()) return;
  const videoId = currentVideoId || getCurrentVideoId();
  if (!videoId) return; // Do nothing if not on a video page

  const storageKey = getStorageKey(videoId);

  // If the user deleted every note for this video, clean up the empty key
  if (videoNotes.length === 0) {
    chrome.storage.local.remove(storageKey);
    return;
  }

  chrome.storage.local.set({ [storageKey]: videoNotes });
}

// Loads saved notes for the active video ID and updates the panel UI
function loadNotesForCurrentVideo() {
  const requestedId = getCurrentVideoId();
  currentVideoId = requestedId;

  // Clear the list if we navigated to a non-video page (eg. home)
  if (!requestedId || !hasNotesStorageLocal()) {
    videoNotes = [];
    renderNotesList();
    updateTimestampTag();
    return;
  }

  const storageKey = getStorageKey(requestedId);

  chrome.storage.local.get([storageKey], (result) => {
    // Guard against stale async callbacks if the user switched the video quickly
    if (requestedId !== currentVideoId) return;

    const saved = result[storageKey];
    videoNotes = Array.isArray(saved) ? saved : [];

    sortNotesChronologically();

    renderNotesList();
    updateTimestampTag();
  });
}

// =======================================
// M3 COMPLIANT SQUARE NOTE EDITING MODAL
// =======================================

// Inject Modal KeyFrame Animations and styles
function injectEditModalStyles() {
  if (document.getElementById("m3-edit-modal-styles")) return;

  const styleTag = document.createElement("style");
  styleTag.id = "m3-edit-modal-styles";
  styleTag.innerHTML = `
    /* M3 Scrim Fade Motion */
    @keyframes m3ScrimIn {
      from {opacity: 0; }
      to { opacity: 1; }  
    }

    @keyframes m3ScrimOut {
      from { opacity: 1; }
      to { opacity: 0; }
    }

    /* M3 Emphasized Decelerate Entrance (400ms) */
    @keyframes m3ModalIn {
      from {
        transform: scale(0.8);
        opacity: 0;
      }
      to {
        transform: scale(1);
        opacity: 1;
      }
    }

    /* M3 Emphasized Accelerate Exit (200ms) */
    @keyframes m3ModalOut {
      from {
        transform: scale(1);
        opacity: 1;
      }
      to {
        transform: scale(0.85);
        opacity: 0;
      }
    }

    .m3-scrim-in { animation: m3ScrimIn 0.3s cubic-bezier(0.05, 0.7, 0.1, 1) forwards !important; }
    .m3-scrim-out { animation: m3ScrimOut 0.2s cubic-bezier(0.3, 0, 0.8, 0.15) forwards !important; }

    .m3-modal-in { animation: m3ModalIn 0.4s cubic-bezier(0.05, 0.7, 0.1, 1) forwards !important; }
    .m3-modal-out { animation: m3ModalOut 0.2s cubic-bezier(0.3, 0, 0.8, 0.15) forwards !important; }

    /* Borderless M3 Text Inputs */
    .m3-edit-input-title {
      width: 100%;
      background: transparent !important;
      border: none !important;
      outline: none !important;
      color: var(--md-sys-color-on-surface) !important;
      font-family: 'Plus Jakarta Sans', sans-serif !important;
      font-size: 16px !important;
      font-weight: 700 !important;
      padding: 0 !important;
      margin-bottom: 8px !important;
      box-sizing: border-box;
    }

    .m3-edit-input-body {
      width: 100%;
      flex: 1;
      background: transparent !important;
      border: none !important;
      outline: none !important;
      color: var(--md-sys-color-on-surface-variant) !important;
      font-family: 'Plus Jakarta Sans', sans-serif !important;
      font-size: 13px !important;
      line-height: 1.5 !important;
      resize: none !important;
      padding: 0 !important;
      box-sizing: border-box;
    }

    /* M3 Filled Save Button */
    .m3-edit-save-btn {
      background-color: var(--md-sys-color-primary) !important;
      color: var(--md-sys-color-on-primary) !important;
      font-family: 'Plus Jakarta Sans', sans-serif !important;
      font-weight: 700 !important;
      font-size: 12px !important;
      border: none !important;
      border-radius: 100px !important;
      padding: 8px 20px !important;
      cursor: pointer;
      outline: none;
      box-shadow: 0 2px 6px rgba(0,0,0,0.2);
      transition: filter 0.2s ease, transform 0.15s ease !important;
    }

    .m3-edit-save-btn:hover {
      filter: brightness(1.08);
    }

    .m3-edit-save-btn:active {
      transform: scale(0.95);
    }
  `;
  document.head.appendChild(styleTag);
}

// Open Modular M3 Square Edit Modal
function openEditNoteModal(noteIndex) {
  injectEditModalStyles();

  const note = videoNotes[noteIndex];
  if (!note) return;

  // Remove any already-open edit modal so duplicate IDs never accumulate
  const existingScrim = document.getElementById("m3EditScrim");
  if (existingScrim) existingScrim.remove();

  // create Scrim Backdrop
  const scrim = document.createElement("div");
  scrim.id = "m3EditScrim";
  scrim.className = "m3-scrim-in";
  scrim.style.cssText = `
    position: fixed;
    top: 0;
    left: 0;
    width: 100vw;
    height: 100vh;
    background-color: rgba(0, 0, 0, 0.6);
    backdrop-filter: blur(4px);
    z-index: 9999999;
    display: flex;
    align-items: center;
    justify-content: center;
  `;

  // Create Square Modal Card (320px x 320px, 28px corners per M3 standards)
  const modal = document.createElement("div");
  modal.id = "m3EditModalCard";
  modal.className = "m3-modal-in";
  modal.style.cssText = `
    width: 320px;
    height: 320px;
    background-color: var(--md-sys-color-surface-container, #201f25);
    color: var(--md-sys-color-on-surface, #e6e1e9);
    border: 1px solid var(--md-sys-color-surface-container-high, #2b2930);
    border-radius: 28px;
    box-shadow: 0 12px 36px rgba(0, 0, 0, 0.6);
    padding: 24px;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    position: relative;
  `;

  modal.innerHTML = `
    <!-- Pre-filled Borderless Form -->
    <div style="display: flex; flex-direction: column; flex: 1; min-height: 0;">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
        <span style="font-size: 11px; font-weight: 700; color: var(--md-sys-color-primary, #f8bd67); text-transform: uppercase; letter-spacing: 0.5px;">Edit Note</span>
        <span id="m3EditTimeBadge" style="font-size: 11px; font-weight: 700; background: var(--md-sys-color-primary-container, #5f3f00); color: var(--md-sys-color-primary, #f8bd67); padding: 2px 8px; border-radius: 100px;"></span>
      </div>

      <input type="text" id="m3EditTitleInput" class="m3-edit-input-title" placeholder="Title">
      <textarea id="m3EditBodyInput" class="m3-edit-input-body" placeholder="Enter details..."></textarea>
    </div>

    <!-- Bottom Action Bar (Save Button strictly bottom-right) -->
    <div style="display: flex; justify-content: flex-end; align-items: center; margin-top: 12px;">
      <button id="m3SaveEditBtn" class="m3-edit-save-btn">Save</button>
    </div>
  `;

  scrim.appendChild(modal);
  document.body.appendChild(scrim);

  // Assign user-controlled values safely via DOM properties (prevents HTML/XSS injection)
  const timeBadge = document.getElementById("m3EditTimeBadge");
  const titleInput = document.getElementById("m3EditTitleInput");
  const bodyInput = document.getElementById("m3EditBodyInput");
  if (timeBadge) timeBadge.textContent = note.time || "00:00";
  if (titleInput) titleInput.value = note.title || "";
  if (bodyInput) {
    bodyInput.value = note.text || "";
    bodyInput.focus();
  }

  // Dismiss with m3 Motion Curve
  function closeModal() {
    scrim.classList.remove("m3-scrim-in");
    scrim.classList.add("m3-scrim-out");

    modal.classList.remove("m3-modal-in");
    modal.classList.add("m3-modal-out");

    // Clean up Escape key listener so listeners dont pile up
    document.removeEventListener("keydown", handleKeydown);

    setTimeout(() => {
      scrim.remove();
    }, 200);
  }

  // Save changes and persist them to chrome.storage.local
  function saveModal() {
    const newTitle = document.getElementById("m3EditTitleInput").value.trim();
    const newBody = document.getElementById("m3EditBodyInput").value.trim();

    if (newBody) {
      videoNotes[noteIndex].title = newTitle || "Untitled Note";
      videoNotes[noteIndex].text = newBody;
      saveNotesForCurrentVideo(); // Persist the edited note
      renderNotesList();
    }

    closeModal();
  }

  // Event Listeners
  document.getElementById("m3SaveEditBtn").onclick = saveModal;

  // Click outside modal on scrim to close
  scrim.onclick = (e) => {
    if (e.target === scrim) {
      closeModal();
    }
  };

  // Esc key to dismiss
  const handleKeydown = (e) => {
    if (e.key === "Escape") {
      closeModal();
    }
  };

  document.addEventListener("keydown", handleKeydown);
}

// Dynamic Context-aware header based on time of the day
function getFunHeaderTitle() {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return "☕ Morning Scribbles";
  if (hour >= 12 && hour < 17) return "⚡ Midday Brain Dump";
  if (hour >= 17 && hour < 22) return "🍿 Evening Checkpoints";
  return "🌙 Midnight Quest Log";
}

// Inject Google Fonts, M3 Design Tokens, and Bottom Sheet Keyframe Animations
function injectAnimationStyles() {
  if (document.getElementById("yt-notes-m3-styles")) return;

  const styleTag = document.createElement("style");
  styleTag.id = "yt-notes-m3-styles";
  styleTag.innerHTML = `
    @import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap');

    /* Panel Motion Keyframes */
    @keyframes m3PanelIn {
      from { transform: translateY(20px) scale(0.96); opacity: 0; }
      to { transform: translateY(0) scale(1); opacity: 1; }
    }

    @keyframes m3PanelOut {
      from { transform: translateY(0) scale(1); opacity: 1; }
      to { transform: translateY(15px) scale(0.97); opacity: 0; }
    }

    .m3-panel-in { animation: m3PanelIn 0.35s cubic-bezier(0.05, 0.7, 0.1, 1) forwards !important; }
    .m3-panel-out { animation: m3PanelOut 0.25s cubic-bezier(0.3, 0, 0.8, 0.15) forwards !important; }

    /* Bottom Sheet Shutter Slide Animations */
    @keyframes m3SheetSlideUp {
      from { transform: translateY(100%); }
      to { transform: translateY(0%); }
    }

    @keyframes m3SheetSlideDown {
      from { transform: translateY(0%); }
      to { transform: translateY(100%); }
    }

    .m3-sheet-up { animation: m3SheetSlideUp 0.35s cubic-bezier(0.1, 0.9, 0.2, 1) forwards !important; }
    .m3-sheet-down { animation: m3SheetSlideDown 0.25s cubic-bezier(0.4, 0, 1, 1) forwards !important; }

    /* M3 Color Tokens */
    :root {
      --md-sys-color-surface: #141318;
      --md-sys-color-surface-container-low: #1c1b20;
      --md-sys-color-surface-container: #201f25;
      --md-sys-color-surface-container-high: #2b2930;
      --md-sys-color-on-surface: #e6e1e9;
      --md-sys-color-on-surface-variant: #cac4d0;
      --md-sys-color-primary: #f8bd67;
      --md-sys-color-on-primary: #422b00;
      --md-sys-color-primary-container: #5f3f00;
      --md-sys-color-secondary-container: #36343b;
      --md-sys-color-on-secondary-container: #e6e1e9;
      --md-sys-color-outline: #49454f;
      --md-sys-color-error-container: #8c1d18;
      --md-sys-color-on-error-container: #f2b8b5;
    }

    /* Input Styling */
    .m3-input-title {
      width: 100%;
      background-color: var(--md-sys-color-surface-container-low) !important;
      border: 1px solid var(--md-sys-color-outline) !important;
      border-radius: 12px !important;
      padding: 10px 14px !important;
      color: var(--md-sys-color-on-surface) !important;
      font-family: 'Plus Jakarta Sans', sans-serif !important;
      font-size: 15px !important;
      font-weight: 700 !important;
      box-sizing: border-box;
      outline: none;
      transition: border-color 0.2s ease, box-shadow 0.2s ease;
    }

    .m3-input-body {
      width: 100%;
      background-color: var(--md-sys-color-surface-container-low) !important;
      border: 1px solid var(--md-sys-color-outline) !important;
      border-radius: 12px !important;
      padding: 12px 14px !important;
      color: var(--md-sys-color-on-surface) !important;
      font-family: 'Plus Jakarta Sans', sans-serif !important;
      font-size: 13px !important;
      line-height: 1.5 !important;
      box-sizing: border-box;
      outline: none;
      transition: border-color 0.2s ease, box-shadow 0.2s ease;
    }

    .m3-input-title:focus, .m3-input-body:focus {
      border-color: var(--md-sys-color-primary) !important;
      box-shadow: 0 0 0 2px rgba(248, 189, 103, 0.2);
    }

    /* M3 Pill Button */
    #saveNoteBtn {
      background-color: var(--md-sys-color-primary) !important;
      color: var(--md-sys-color-on-primary) !important;
      font-family: 'Plus Jakarta Sans', sans-serif !important;
      font-weight: 700 !important;
      font-size: 13px !important;
      border: none !important;
      border-radius: 100px !important;
      padding: 12px 20px !important;
      cursor: pointer;
      width: 100%;
      position: relative;
      outline: none;
      overflow: visible !important;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2);
      transition: background-color 0.2s ease, box-shadow 0.2s ease, transform 0.15s ease !important;
    }

    #saveNoteBtn:hover {
      box-shadow: 0 4px 12px rgba(248, 189, 103, 0.35) !important;
      filter: brightness(1.05);
    }

    #saveNoteBtn:active { transform: scale(0.97); }

    /* Particle Scatter Styles */
    .scatter-particle {
      position: absolute;
      pointer-events: none;
      border-radius: 50%;
      z-index: 999999;
      animation: particleFly 0.95s cubic-bezier(0.16, 1, 0.3, 1) forwards;
    }

    @keyframes particleFly {
      0% { transform: translate(0, 0) scale(1); opacity: 1; }
      70% { opacity: 0.9; }
      100% { transform: translate(var(--dx), var(--dy)) scale(0.2); opacity: 0; }
    }

    /* M3 Accordion Disclosure Pattern */
    .note-card-accordion {
      display: grid;
      grid-template-rows: 0fr;
      transition: grid-template-rows 0.35s cubic-bezier(0.05, 0.7, 0.1, 1);
      overflow: hidden;
    }

    .note-card-accordion > div {
      min-height: 0;
      transition: opacity 0.25s ease, padding 0.35s ease;
      opacity: 0;
      padding-top: 0;
    }

    /* Expanded State */
    .note-card.expanded .note-card-accordion {
      grid-template-rows: 1fr;
    }

    .note-card.expanded .note-card-accordion > div {
      opacity: 1;
      padding-top: 6px;
    }

    /* Interactive Title Button Style */
    .note-title-btn {
      font-weight: 700;
      font-size: 13px;
      color: var(--md-sys-color-on-surface);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      flex: 1;
      cursor: pointer;
      user-select: none;
      transition: color 0.2s ease;
    }

    .note-title-btn:hover {
      color: var(--md-sys-color-primary);
    }
  `;
  document.head.appendChild(styleTag);
}

// Particle Scatter Animation
function createParticleScatter(button) {
  const particleCount = 20;
  const colors = [
    "#e09f3e",
    "#00e5ff",
    "#ff4081",
    "#00e676",
    "#ffd600",
    "#ab47bc",
  ];

  for (let i = 0; i < particleCount; i++) {
    const particle = document.createElement("div");
    particle.className = "scatter-particle";

    const size = Math.floor(Math.random() * 4) + 5;
    particle.style.width = `${size}px`;
    particle.style.height = `${size}px`;
    particle.style.backgroundColor =
      colors[Math.floor(Math.random() * colors.length)];

    const posX = Math.floor(Math.random() * 70) + 15;
    const posY = Math.floor(Math.random() * 70) + 15;
    particle.style.left = `${posX}%`;
    particle.style.top = `${posY}%`;

    const vectorX = posX - 50;
    const vectorY = posY - 50;
    const angle = Math.atan2(vectorY, vectorX);
    const distance = Math.floor(Math.random() * 35) + 40;

    particle.style.setProperty("--dx", `${Math.cos(angle) * distance}px`);
    particle.style.setProperty("--dy", `${Math.sin(angle) * distance}px`);

    button.appendChild(particle);

    setTimeout(() => particle.remove(), 950);
  }
}

// 1. Inject Side Panel UI
function injectNotesPanel() {
  if (document.getElementById("yt-side-notes-panel")) return;

  injectAnimationStyles();

  const panel = document.createElement("div");
  panel.id = "yt-side-notes-panel";

  panel.style.cssText = `
    position: fixed;
    top: 60px;
    right: 16px;
    width: 380px;
    height: calc(100vh - 80px);
    background-color: var(--md-sys-color-surface);
    color: var(--md-sys-color-on-surface);
    border: 1px solid var(--md-sys-color-surface-container-high);
    border-radius: 24px;
    z-index: 99999;
    font-family: 'Plus Jakarta Sans', sans-serif;
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
    display: none;
    flex-direction: column;
    padding: 18px;
    box-sizing: border-box;
    overflow: hidden;
  `;

  panel.innerHTML = `
    <!-- Header -->
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
      <h3 style="margin: 0; font-size: 16px; font-weight: 700; color: var(--md-sys-color-on-surface); letter-spacing: 0.3px;">
        ${getFunHeaderTitle()}
      </h3>
      <button id="closeSidePanelBtn" style="background: var(--md-sys-color-surface-container); border: none; color: var(--md-sys-color-on-surface-variant); font-size: 14px; cursor: pointer; width: 32px; height: 32px; border-radius: 50%; display: flex; align-items: center; justify-content: center;">✕</button>
    </div>

    <!-- Main Fixed Note Editor Form -->
    <div style="background: var(--md-sys-color-surface-container); padding: 16px; border-radius: 18px; border: 1px solid var(--md-sys-color-surface-container-high); display: flex; flex-direction: column; flex: 1; min-height: 0;">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; gap: 6px;">
        <button id="pauseOnTypeToggleBtn" type="button" style="border: none; border-radius: 100px; padding: 3px 9px; font-size: 10px; font-family: 'Plus Jakarta Sans', sans-serif; font-weight: 700; cursor: pointer; transition: background 0.2s, color 0.2s;">
          ⏸ Pause on type
        </button>

        <div style="display: flex; align-items: center; gap: 5px;">
          <span id="currentTimestampTag" style="font-size: 12px; font-weight: 700; background: var(--md-sys-color-primary-container); color: var(--md-sys-color-primary); padding: 3px 10px; border-radius: 100px;">00:00</span>
          <button id="refreshTimestampBtn" type="button" title="Re-sync to current video time" style="background: var(--md-sys-color-surface-container-high); border: none; color: var(--md-sys-color-on-surface-variant); width: 22px; height: 22px; border-radius: 50%; font-size: 12px; cursor: pointer; display: flex; align-items: center; justify-content: center; line-height: 1;">↻</button>
        </div>
      </div>

      <!-- Title Input -->
      <input type="text" id="noteTitleInput" class="m3-input-title" placeholder="Title (optional)" style="margin-bottom: 10px;">

      <!-- Large Details Area -->
      <textarea id="noteBodyInput" class="m3-input-body" placeholder="Enter details..." style="flex: 1; resize: none; margin-bottom: 12px;"></textarea>

      <button id="saveNoteBtn">
        Add Note
      </button>
    </div>

    <!-- Bottom Trigger Button (Opens Slide-up Sheet) -->
    <button id="openNotesSheetBtn" style="margin-top: 12px; background: var(--md-sys-color-surface-container); border: 1px solid var(--md-sys-color-surface-container-high); border-radius: 14px; padding: 12px 16px; display: flex; justify-content: space-between; align-items: center; color: var(--md-sys-color-on-surface); font-family: 'Plus Jakarta Sans', sans-serif; cursor: pointer; transition: background 0.2s;">
      <div style="display: flex; align-items: center; gap: 8px;">
        <span style="font-size: 14px;">📚</span>
        <span id="notesCountLabel" style="font-size: 13px; font-weight: 700;">All Notes (0)</span>
      </div>
      <span style="font-size: 12px; color: var(--md-sys-color-primary); font-weight: 700;">View Notes ▲</span>
    </button>

    <!-- Slide-Up Bottom Sheet Overlay -->
    <div id="notesBottomSheet" style="position: absolute; bottom: 0; left: 0; width: 100%; height: 85%; background: var(--md-sys-color-surface-container-low); border-top: 1px solid var(--md-sys-color-surface-container-high); border-radius: 24px 24px 0 0; z-index: 100; transform: translateY(100%); display: flex; flex-direction: column; padding: 16px; box-sizing: border-box; box-shadow: 0 -8px 24px rgba(0,0,0,0.5);">

      <!-- Top Pill Grab Bar & Dismiss Down Button -->
      <div style="display: flex; flex-direction: column; align-items: center; margin-bottom: 12px; position: relative;">
        <!-- Grab Handle Pill -->
        <div style="width: 36px; height: 4px; background: var(--md-sys-color-outline); border-radius: 100px; margin-bottom: 8px;"></div>

        <div style="width: 100%; display: flex; justify-content: space-between; align-items: center; gap: 6px;">
          <span style="font-size: 14px; font-weight: 700; color: var(--md-sys-color-on-surface); white-space: nowrap;">Saved Notes</span>

          <div style="display: flex; align-items: center; gap: 6px;">
            <button id="copyAllNotesBtn" type="button" title="Copy all notes as Markdown" style="background: var(--md-sys-color-secondary-container); color: var(--md-sys-color-on-secondary-container); border: none; border-radius: 8px; padding: 4px 8px; font-size: 11px; font-weight: 600; cursor: pointer;">Copy</button>
            <button id="exportMdBtn" type="button" title="Download as Markdown" style="background: var(--md-sys-color-secondary-container); color: var(--md-sys-color-on-secondary-container); border: none; border-radius: 8px; padding: 4px 8px; font-size: 11px; font-weight: 600; cursor: pointer;">.MD</button>
            <button id="exportAnkiBtn" type="button" title="Download for Anki" style="background: var(--md-sys-color-secondary-container); color: var(--md-sys-color-primary); border: none; border-radius: 8px; padding: 4px 8px; font-size: 11px; font-weight: 600; cursor: pointer;">Anki</button>
            <button id="clearAllNotesBtn" type="button" title="Delete all notes for this video" style="background: rgba(242, 184, 181, 0.15); color: #f2b8b5; border: none; border-radius: 8px; padding: 4px 8px; font-size: 11px; font-weight: 600; cursor: pointer;">Clear</button>

            <!-- Down Arrow Shutter Close Button -->
            <button id="closeSheetBtn" type="button" style="background: var(--md-sys-color-surface-container-high); border: none; color: var(--md-sys-color-primary); width: 28px; height: 28px; border-radius: 50%; font-size: 14px; cursor: pointer; display: flex; align-items: center; justify-content: center; font-weight: bold; flex-shrink: 0;">▼</button>
          </div>
        </div>
      </div>

      <!-- Slim Search Bar -->
      <div style="position: relative; margin-bottom: 10px;">
        <input
          type="text"
          id="notesSearchInput"
          placeholder="Search notes or timestamp..."
          style="width: 100%; background: var(--md-sys-color-surface-container); border: 1px solid var(--md-sys-color-outline); border-radius: 100px; padding: 7px 32px 7px 12px; color: var(--md-sys-color-on-surface); font-family: 'Plus Jakarta Sans', sans-serif; font-size: 12px; box-sizing: border-box; outline: none;"
        />
        <button
          id="clearSearchBtn"
          type="button"
          title="Clear search"
          style="display: none; position: absolute; right: 8px; top: 50%; transform: translateY(-50%); background: transparent; border: none; color: var(--md-sys-color-on-surface-variant); font-size: 12px; cursor: pointer; padding: 2px 4px; line-height: 1;"
        >✕</button>
      </div>

      <!-- Scrollable List inside Bottom Sheet -->
      <div id="notesListContainer" style="flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding-right: 2px;">
      </div>
    </div>
  `;

  document.body.appendChild(panel);

  // Event Listeners
  document.getElementById("closeSidePanelBtn").onclick = togglePanel;
  document.getElementById("saveNoteBtn").onclick = handleAddNoteClick;
  document.getElementById("openNotesSheetBtn").onclick = openBottomSheet;
  document.getElementById("closeSheetBtn").onclick = closeBottomSheet;
  document.getElementById("exportMdBtn").onclick = exportToMarkdown;
  document.getElementById("exportAnkiBtn").onclick = exportToAnki;

  // Bulk action listeners
  document.getElementById("copyAllNotesBtn").onclick = copyAllNotesToClipboard;
  document.getElementById("clearAllNotesBtn").onclick =
    clearAllNotesForCurrentVideo;

  // Search input live filter listener
  const searchInput = document.getElementById("notesSearchInput");
  const clearSearchBtn = document.getElementById("clearSearchBtn");

  searchInput.addEventListener("input", () => {
    notesSearchQuery = searchInput.value;
    clearSearchBtn.style.display = notesSearchQuery ? "block" : "none";
    renderNotesList();
  });

  clearSearchBtn.onclick = () => {
    searchInput.value = "";
    notesSearchQuery = "";
    clearSearchBtn.style.display = "none";
    renderNotesList();
    searchInput.focus();
  };

  // Toggle Pause-on-type preference and persist it to chrome.storage.sync
  updatePauseOnTypeButtonUI();
  document.getElementById("pauseOnTypeToggleBtn").onclick = () => {
    pauseOnTypeEnabled = !pauseOnTypeEnabled;
    if (hasNotesStorageSync()) {
      chrome.storage.sync.set({ pauseOnTypeEnabled: pauseOnTypeEnabled });
    }
    updatePauseOnTypeButtonUI();
  };

  // Manual re-sync button: unlocks the timestamp and snaps back to libe time
  document.getElementById("refreshTimestampBtn").onclick = () => {
    lockedTimestampSeconds = null;
    updateTimestampTag();
  };

  // Lock timestamp (and opetionally pause) wherever the user clicks into either field
  document
    .getElementById("noteTitleInput")
    .addEventListener("focus", handleEditorFocus);
  document
    .getElementById("noteBodyInput")
    .addEventListener("focus", handleEditorFocus);
}

// 2. Bottom Sheet Slide Up / Slide Down Functions
function openBottomSheet() {
  const sheet = document.getElementById("notesBottomSheet");
  if (!sheet) return;
  sheet.classList.remove("m3-sheet-down");
  sheet.classList.add("m3-sheet-up");
}

function closeBottomSheet() {
  const sheet = document.getElementById("notesBottomSheet");
  if (!sheet) return;
  sheet.classList.remove("m3-sheet-up");
  sheet.classList.add("m3-sheet-down");
}

// 3. panel Visibility Toggle
function togglePanel() {
  const panel = document.getElementById("yt-side-notes-panel");
  if (!panel) return;

  const isHidden = panel.style.display === "none" || panel.style.display === "";

  if (isHidden) {
    panel.style.display = "flex";
    panel.classList.remove("m3-panel-out");
    panel.classList.add("m3-panel-in");

    const headerTitle = panel.querySelector("h3");
    if (headerTitle) headerTitle.innerText = getFunHeaderTitle();

    startLiveTimestampSync();
  } else {
    panel.classList.remove("m3-panel-in");
    panel.classList.add("m3-panel-out");

    closeBottomSheet();

    stopLiveTimestampSync();
    lockedTimestampSeconds = null;
    didAutoPause = false;

    setTimeout(() => {
      panel.style.display = "none";
      panel.classList.remove("m3-panel-out");
    }, 240);
  }
}

function updateTimestampTag() {
  const video = document.querySelector("video");
  const tag = document.getElementById("currentTimestampTag");
  if (!video || !tag) return;

  // Show locked timestamp while typing: otherwise show live playback time
  if (lockedTimestampSeconds !== null) {
    tag.innerText = `🔒 ${formatTime(lockedTimestampSeconds)}`;
    tag.title = "Locked while typing (click ↻ to re-sync)";
  } else {
    tag.innerText = formatTime(video.currentTime);
    tag.title = "Live video timestamp";
  }
}

// 4. Handle Save Note
function handleAddNoteClick() {
  const btn = document.getElementById("saveNoteBtn");

  if (btn) {
    btn.classList.remove("btn-pop-anim");
    void btn.offsetWidth;
    btn.classList.add("btn-pop-anim");
    createParticleScatter(btn);
  }

  saveCurrentNote();
}

function saveCurrentNote() {
  const video = document.querySelector("video");
  if (!video) return;

  const titleInput = document.getElementById("noteTitleInput");
  const bodyInput = document.getElementById("noteBodyInput");

  const title = titleInput.value.trim() || "Untitled Note";
  const body = bodyInput.value.trim();

  if (!body) return;

  // Save the locked moment the user started typing, or live time as fallback
  const currentSeconds =
    lockedTimestampSeconds !== null
      ? lockedTimestampSeconds
      : Math.floor(video.currentTime);
  const timeFormatted = formatTime(currentSeconds);
  const timestampUrl = buildTimestampUrl(window.location.href, currentSeconds);

  // Make sure currentVideoId is Synced before saving
  currentVideoId = getCurrentVideoId();

  videoNotes.push({
    title: title,
    text: body,
    time: timeFormatted,
    seconds: currentSeconds, // Stored as a number for future seeking/sorting upgrades
    url: timestampUrl,
  });
  sortNotesChronologically();

  saveNotesForCurrentVideo(); // Persist to chrome.storage.local

  titleInput.value = "";
  bodyInput.value = "";

  // Unlock timestamp and resume playback only if the extension paused it
  lockedTimestampSeconds = null;
  if (didAutoPause) {
    didAutoPause = false;
    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(() => {});
    }
  }

  renderNotesList();
  updateTimestampTag();
}

// 5. Render Notes inside Bottom Sheet (Filtered, Sorted & Safe)
function renderNotesList() {
  const container = document.getElementById("notesListContainer");
  const countLabel = document.getElementById("notesCountLabel");
  if (!container || !countLabel) return;

  countLabel.innerText = `All Notes (${videoNotes.length})`;
  container.innerHTML = "";

  const normalizedQuery = notesSearchQuery.trim().toLowerCase();

  // Keep each note paired with its real index in videoNotes before filtering
  const filteredEntries = videoNotes
    .map((note, originalIndex) => ({ note, originalIndex }))
    .filter(({ note }) => {
      if (!normalizedQuery) return true;
      const haystack =
        `${note.title || ""} ${note.text || ""} ${note.time || ""}`.toLowerCase();
      return haystack.includes(normalizedQuery);
    });

  // Empty state when no notes exist or no notes match the search
  if (filteredEntries.length === 0) {
    const emptyMsg = document.createElement("div");
    emptyMsg.style.cssText = `
      text-align: center;
      color: var(--md-sys-color-on-surface-variant);
      font-size: 12px;
      padding: 24px 12px;
      opacity: 0.85;
    `;
    emptyMsg.innerText =
      videoNotes.length === 0
        ? "No notes saved for this video yet."
        : `No notes match "${notesSearchQuery.trim()}".`;
    container.appendChild(emptyMsg);
    return;
  }

  filteredEntries.forEach(({ note, originalIndex }) => {
    const card = document.createElement("div");
    card.className = "note-card";

    card.style.cssText = `
      background: var(--md-sys-color-surface-container);
      border: 1px solid var(--md-sys-color-surface-container-high);
      border-radius: 12px;
      padding: 8px 12px;
      display: flex;
      flex-direction: column;
      box-sizing: border-box;
      transition: background 0.2s ease;
    `;

    const safeTitle = escapeHtml(note.title || "Untitled Note");
    const safeTime = escapeHtml(note.time || "00:00");
    const safeUrl = escapeHtml(getSafeNoteUrl(note.url));
    const safeBody = escapeHtml((note.text || "").trim());

    card.innerHTML = `
      <!-- Static Header Row: Title & Action Stack -->
      <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px;">
        <!-- Clickable Title Trigger -->
        <span class="note-title-btn" data-index="${originalIndex}">${safeTitle}</span>

        <!-- Right Action Cluster (Fixed Anchors) -->
        <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 3px; flex-shrink: 0;">
          <!-- Timestamp Badge (clicks seek in-page; middle-click still opens new tab) -->
          <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" class="note-timestamp-link" data-index="${originalIndex}" title="Jump to ${safeTime}" style="font-size: 10px; background: var(--md-sys-color-primary-container); color: var(--md-sys-color-primary); text-decoration: none; padding: 1px 0; border-radius: 100px; font-weight: 700; text-align: center; width: 100%; display: block; box-sizing: border-box; cursor: pointer;">${safeTime}</a>

          <!-- Actions Row -->
          <div style="display: flex; align-items: center; gap: 4px;">
            <button data-index="${originalIndex}" class="editNoteBtn" style="background-color: #ABD2FA; color: #1B2CC1; border: none; border-radius: 100px; padding: 2px 7px; font-size: 10px; font-family: 'Plus Jakarta Sans', sans-serif; font-weight: 700; cursor: pointer; line-height: 1.1;">
              Edit
            </button>

            <button data-index="${originalIndex}" class="deleteNoteBtn" style="background: rgba(242, 184, 181, 0.15); border: none; color: #f2b8b5; width: 16px; height: 16px; border-radius: 50%; font-size: 9px; cursor: pointer; display: flex; align-items: center; justify-content: center; font-weight: bold; flex-shrink: 0;">
              ✕
            </button>
          </div>
        </div>
      </div>

      <!-- Accordion Expanding Container for Note Body -->
      <div class="note-card-accordion">
        <div>
          <p style="margin: 0; font-size: 11px; color: var(--md-sys-color-on-surface-variant); font-weight: 400; line-height: 1.4; white-space: pre-wrap; word-break: break-word; border-top: 1px dashed var(--md-sys-color-surface-container-high); padding-top: 6px; margin-top: 4px;">${safeBody}</p>
        </div>
      </div>
    `;

    container.appendChild(card);
  });

  // attach Title Click Accordion Toggle Events
  container.querySelectorAll(".note-title-btn").forEach((btn) => {
    btn.onclick = (e) => {
      const card = e.currentTarget.closest(".note-card");
      if (card) {
        card.classList.toggle("expanded");
      }
    };
  });

  // Attach Delete Events
  container.querySelectorAll(".deleteNoteBtn").forEach((btn) => {
    btn.onclick = (e) => {
      const idx = parseInt(e.currentTarget.getAttribute("data-index"), 10);
      videoNotes.splice(idx, 1);
      saveNotesForCurrentVideo();
      renderNotesList();
    };
  });

  // Attach Edit Events
  container.querySelectorAll(".editNoteBtn").forEach((btn) => {
    btn.onclick = (e) => {
      const idx = parseInt(e.currentTarget.getAttribute("data-index"), 10);
      openEditNoteModal(idx);
    };
  });

  // Attach In-Page timestamp seek events
  container.querySelectorAll(".note-timestamp-link").forEach((link) => {
    link.onclick = (e) => {
      e.preventDefault();
      const idx = parseInt(e.currentTarget.getAttribute("data-index"), 10);
      seekToNoteTimeStamp(idx);
    };
  });
}

// 6. Exporters & Bulk Actions
let copyFeedbackTimeoutId = null;

function exportToMarkdown() {
  if (videoNotes.length === 0) return;
  const { videoTitle, content } = buildMarkdownContent();
  downloadFile(content, `${sanitizeFilename(videoTitle)}_Notes.md`, "text/markdown");
}

function copyAllNotesToClipboard() {
  if (videoNotes.length === 0) return;

  const { content } = buildMarkdownContent();
  const copyBtn = document.getElementById("copyAllNotesBtn");

  const showCopyFeedback = (label) => {
    if (!copyBtn) return;
    if (copyFeedbackTimeoutId) clearTimeout(copyFeedbackTimeoutId);
    copyBtn.innerText = label;
    copyFeedbackTimeoutId = setTimeout(() => {
      copyBtn.innerText = "Copy";
      copyFeedbackTimeoutId = null;
    }, 1500);
  };

  navigator.clipboard
    .writeText(content)
    .then(() => showCopyFeedback("Copied!"))
    .catch(() => showCopyFeedback("Failed"));
}

function clearAllNotesForCurrentVideo() {
  if (videoNotes.length === 0) return;

  const confirmed = window.confirm(
    `Delete all ${videoNotes.length} note(s) for this video? This cannot be undone.`,
  );
  if (!confirmed) return;

  videoNotes = [];
  saveNotesForCurrentVideo(); // Remove the storage key cleanly;

  // Reset search bar after clearing
  notesSearchQuery = "";
  const searchInput = document.getElementById("notesSearchInput");
  const clearSearchBtn = document.getElementById("clearSearchBtn");
  if (searchInput) searchInput.value = "";
  if (clearSearchBtn) clearSearchBtn.style.display = "none";

  renderNotesList();
}

function exportToAnki() {
  if (videoNotes.length === 0) return;
  const videoTitle = getVideoTitle();
  let content = `#separator:tab\n#html:false\n`;

  videoNotes.forEach((n) => {
    const front = formatAnkiField(`${n.title || "Untitled Note"} (${n.time || "00:00"})`);
    const back = formatAnkiField(`${n.text || ""} - ${n.url || ""}`);
    content += `${front}\t${back}\n`;
  });

  downloadFile(content, `${sanitizeFilename(videoTitle)}_Anki.txt`, "text/plain");
}

function downloadFile(data, filename, type) {
  const blob = new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// =========================================================
// INITIALIZE PANEL, LOAD SAVED NOTES & HANDLE SPA NAVIAGTION
// =========================================================

injectNotesPanel();
loadNotesForCurrentVideo();

// YouTube navigates between videos without reloading the page.
// This event fires after every in-app navigation so notes stay per-video.
document.addEventListener("yt-navigate-finish", () => {
  lockedTimestampSeconds = null;
  didAutoPause = false;
  notesSearchQuery = "";

  const searchInput = document.getElementById("notesSearchInput");
  const clearSearchBtn = document.getElementById("clearSearchBtn");
  if (searchInput) searchInput.value = "";
  if (clearSearchBtn) clearSearchBtn.style.display = "none";

  loadNotesForCurrentVideo();
});

// Global Hotkey Listener: Alt + N (Toggle Panel)
document.addEventListener("keydown", (event) => {
  if (event.altKey && (event.key === "N" || event.key === "n")) {
    // Avoid toggling if typing in native inputs or contenteditable fields (e.g., YT comments/chat)
    const active = document.activeElement;
    const tag = active ? active.tagName.toLowerCase() : "";
    const activeId = active ? active.id : "";
    const isExtensionInput =
      activeId === "noteTitleInput" ||
      activeId === "noteBodyInput" ||
      activeId === "m3EditTitleInput" ||
      activeId === "m3EditBodyInput" ||
      activeId === "notesSearchInput";
    if (!isExtensionInput && (tag === "input" || tag === "textarea" || active?.isContentEditable)) {
      return;
    }
    event.preventDefault();
    togglePanel();
  }
});

// ------------------------------------------------
// SYNC THEME LIVE TO NOTES SIDEBAR & EDIT MODAL
// ------------------------------------------------

function syncSidebarTheme(themeKey) {
  if (typeof applyRfytThemeVars !== "function") return;
  const panel = document.getElementById("yt-side-notes-panel");
  if (panel) applyRfytThemeVars(themeKey, panel);
  applyRfytThemeVars(themeKey, document.documentElement);
}

if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.sync) {
  chrome.storage.sync.get(["selectedTheme"], (result) => {
    syncSidebarTheme(result.selectedTheme || "default");
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "sync" && changes.selectedTheme) {
      syncSidebarTheme(changes.selectedTheme.newValue || "default");
    }
  });
}
