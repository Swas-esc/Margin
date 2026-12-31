const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function createFakeDom(urlStr = "https://www.youtube.com/watch?v=dQw4w9WgXcQ") {
  const elementsById = new Map();
  const listeners = new Map();
  const createdElements = [];

  function makeElement(tagName) {
    const classes = new Set();
    const attrs = new Map();
    const children = [];
    const el = {
      tagName: tagName.toUpperCase(),
      id: "",
      value: "",
      innerText: "",
      textContent: "",
      _innerHTML: "",
      style: {
        cssText: "",
        filter: "",
        display: "",
        setProperty(k, v) {
          this[k] = v;
        },
      },
      classList: {
        add: (...cls) => cls.forEach((c) => classes.add(c)),
        remove: (...cls) => cls.forEach((c) => classes.delete(c)),
        toggle: (c, force) => {
          if (force === undefined) {
            classes.has(c) ? classes.delete(c) : classes.add(c);
          } else if (force) {
            classes.add(c);
          } else {
            classes.delete(c);
          }
        },
        contains: (c) => classes.has(c),
      },
      children,
      parentNode: null,
      appendChild(child) {
        child.parentNode = el;
        children.push(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      remove() {
        if (el.id && elementsById.get(el.id) === el) elementsById.delete(el.id);
        if (el.parentNode) {
          const i = el.parentNode.children.indexOf(el);
          if (i >= 0) el.parentNode.children.splice(i, 1);
        }
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      addEventListener() {},
      removeEventListener() {},
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
      focus() {},
      click() {},
    };
    Object.defineProperty(el, "innerHTML", {
      get() {
        return el._innerHTML;
      },
      set(val) {
        el._innerHTML = String(val);
        children.length = 0;
        // Register nested elements by id so getElementById works after template injection
        for (const m of el._innerHTML.matchAll(/\bid="([^"]+)"/g)) {
          if (!elementsById.has(m[1])) {
            const nested = makeElement("div");
            nested.id = m[1];
            elementsById.set(m[1], nested);
          }
        }
      },
    });
    createdElements.push(el);
    return el;
  }

  const head = makeElement("head");
  const body = makeElement("body");
  const documentElement = makeElement("html");
  const parsed = new URL(urlStr);

  const document = {
    title: "Lesson 1: A/B Testing - YouTube",
    head,
    body,
    documentElement,
    activeElement: body,
    createElement: makeElement,
    getElementById(id) {
      return elementsById.get(id) || null;
    },
    querySelector(sel) {
      if (sel === "video") return null;
      return null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  const window = {
    location: {
      href: parsed.href,
      origin: parsed.origin,
      pathname: parsed.pathname,
      search: parsed.search,
    },
    confirm: () => true,
  };

  return { window, document, elementsById, createdElements, listeners };
}

function loadExtensionContext(urlStr, { withChrome = true } = {}) {
  const dom = createFakeDom(urlStr);
  const store = { sync: {}, local: {} };

  const chrome = withChrome
    ? {
        storage: {
          sync: {
            get(keys, cb) {
              cb({ ...store.sync });
            },
            set(obj) {
              Object.assign(store.sync, obj);
            },
          },
          local: {
            get(keys, cb) {
              cb({ ...store.local });
            },
            set(obj) {
              Object.assign(store.local, obj);
            },
            remove(key) {
              delete store.local[key];
            },
          },
          onChanged: {
            addListener() {},
          },
        },
      }
    : undefined;

  const sandbox = {
    window: dom.window,
    document: dom.document,
    chrome,
    URL,
    URLSearchParams,
    Blob,
    MutationObserver: class {
      observe() {}
    },
    navigator: {
      clipboard: { writeText: () => Promise.resolve() },
    },
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    console,
  };

  const ctx = vm.createContext(sandbox);
  const root = path.resolve(__dirname, "..");
  for (const file of ["themes.js", "content.js", "notes.js"]) {
    const src = fs.readFileSync(path.join(root, file), "utf8");
    vm.runInContext(src, ctx, { filename: file });
  }
  return { ctx, dom, store };
}

test("content.js and notes.js load cleanly together even without chrome.storage", () => {
  const { ctx } = loadExtensionContext("https://www.youtube.com/live/abc123", {
    withChrome: false,
  });
  assert.equal(ctx.isVideoPage(), true);
  assert.equal(ctx.getCurrentVideoId(), "abc123");
});

test("isVideoPage matches /watch, /shorts, and /live/ but rejects homefeed", () => {
  assert.equal(
    loadExtensionContext("https://www.youtube.com/watch?v=abc").ctx.isVideoPage(),
    true,
  );
  assert.equal(
    loadExtensionContext("https://www.youtube.com/shorts/abc").ctx.isVideoPage(),
    true,
  );
  assert.equal(
    loadExtensionContext("https://www.youtube.com/live/abc").ctx.isVideoPage(),
    true,
  );
  assert.equal(
    loadExtensionContext("https://www.youtube.com/").ctx.isVideoPage(),
    false,
  );
});

test("buildTimestampUrl preserves v= param and uses ?t= on /shorts and /live", () => {
  const { ctx } = loadExtensionContext("https://www.youtube.com/watch?v=abc");
  assert.equal(
    ctx.buildTimestampUrl("https://www.youtube.com/shorts/xyz99", 42),
    "https://www.youtube.com/shorts/xyz99?t=42s",
  );
  assert.equal(
    ctx.buildTimestampUrl("https://www.youtube.com/live/live77", 15),
    "https://www.youtube.com/live/live77?t=15s",
  );
  assert.equal(
    ctx.buildTimestampUrl("https://www.youtube.com/watch?list=PL1&v=vid123&t=5s#top", 90),
    "https://www.youtube.com/watch?list=PL1&v=vid123&t=90s",
  );
});

test("formatTime handles invalid inputs, MM:SS, and HH:MM:SS for long videos", () => {
  const { ctx } = loadExtensionContext("https://www.youtube.com/watch?v=abc");
  assert.equal(ctx.formatTime(NaN), "00:00");
  assert.equal(ctx.formatTime(-10), "00:00");
  assert.equal(ctx.formatTime(125), "02:05");
  assert.equal(ctx.formatTime(3665), "01:01:05");
  assert.equal(ctx.parseTimeToSeconds(ctx.formatTime(3665)), 3665);
});

test("escapeHtml and getSafeNoteUrl neutralize XSS payloads in note rendering", () => {
  const { ctx, dom } = loadExtensionContext("https://www.youtube.com/watch?v=abc");
  assert.equal(
    ctx.escapeHtml('<img src=x onerror="alert(1)"> & a < b'),
    "&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; a &lt; b",
  );
  assert.equal(ctx.getSafeNoteUrl("javascript:alert(1)"), "#");
  assert.equal(
    ctx.getSafeNoteUrl("https://www.youtube.com/watch?v=abc&t=10s"),
    "https://www.youtube.com/watch?v=abc&t=10s",
  );

  vm.runInContext(
    `videoNotes = [{
      title: '<script>alert(1)</script>',
      text: '</textarea><img src=x onerror=alert(2)>',
      time: '00:10',
      seconds: 10,
      url: 'javascript:alert(3)'
    }];
    renderNotesList();`,
    ctx,
  );
  const listContainer = dom.document.getElementById("notesListContainer");
  const cardHtml = listContainer.children[0].innerHTML;
  assert.ok(!cardHtml.includes("<script>"), "raw <script> must not appear in card HTML");
  assert.ok(!cardHtml.includes("<img "), "raw <img> must not appear in card HTML");
  assert.ok(!cardHtml.includes("javascript:"), "javascript: href must be blocked");
  assert.ok(cardHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
});

test("openEditNoteModal sets values via DOM properties and avoids duplicate modals", () => {
  const { ctx, dom } = loadExtensionContext("https://www.youtube.com/watch?v=abc");
  vm.runInContext(
    `videoNotes = [{
      title: 'A "quoted" <title>',
      text: '</textarea><script>bad()</script>',
      time: '01:02',
      seconds: 62,
      url: 'https://www.youtube.com/watch?v=abc&t=62s'
    }];
    openEditNoteModal(0);
    openEditNoteModal(0);`,
    ctx,
  );
  const scrims = dom.document.body.children.filter((el) => el.id === "m3EditScrim");
  assert.equal(scrims.length, 1);
  assert.equal(dom.document.getElementById("m3EditTitleInput").value, 'A "quoted" <title>');
  assert.equal(
    dom.document.getElementById("m3EditBodyInput").value,
    "</textarea><script>bad()</script>",
  );
});

test("formatAnkiField and sanitizeFilename protect Anki TSV and downloaded filenames", () => {
  const { ctx } = loadExtensionContext("https://www.youtube.com/watch?v=abc");
  assert.equal(ctx.formatAnkiField("simple text"), "simple text");
  assert.equal(ctx.formatAnkiField('line1\nline2\t"quoted"'), '"line1\nline2\t""quoted"""');
  assert.equal(ctx.sanitizeFilename('Lesson 1: A/B? "Test"*'), "Lesson 1_ A_B_ _Test__");
  assert.equal(ctx.getVideoTitle(), "Lesson 1: A/B Testing");
});

test("Alt+N hotkey does not toggle panel while typing inside contenteditable fields", () => {
  const { dom } = loadExtensionContext("https://www.youtube.com/watch?v=abc");
  const panel = dom.document.getElementById("yt-side-notes-panel");
  panel.style.display = "none";
  const commentBox = dom.document.createElement("div");
  commentBox.isContentEditable = true;
  dom.document.activeElement = commentBox;

  let prevented = false;
  for (const fn of dom.listeners.get("keydown") || []) {
    fn({
      altKey: true,
      shiftKey: false,
      key: "n",
      preventDefault() {
        prevented = true;
      },
    });
  }
  assert.equal(prevented, false);
  assert.equal(panel.style.display, "none");
});
