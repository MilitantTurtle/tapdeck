/* TapDeck front-end. Plain ES2017 for iOS 12 Safari (no ?. ?? flat fromEntries spread). */
(function () {
  'use strict';

  // ------------------------------------------------------------------ data
  var BUILTINS = [
    ['play_pause', 'Play / pause', 'playpause'], ['next', 'Next track', 'next'], ['prev', 'Previous track', 'prev'],
    ['stop_media', 'Stop media', 'stop'], ['vol_up', 'Volume up', 'volup'], ['vol_down', 'Volume down', 'voldown'],
    ['mute', 'Mute speakers (toggle)', 'speaker'], ['mic', 'Mute microphone (toggle)', 'mic'],
    ['topmost', 'Keep front app on top (toggle)', 'pin'], ['unpin_all', 'Unpin all windows', 'unpin'],
    ['vram_auto', 'VRAM Cleaner: free VRAM (auto mode)', 'sparkle'], ['vram_restore', 'VRAM Cleaner: restore apps', 'restore'],
    ['vram_open', 'VRAM Cleaner: open window', 'chip'], ['lock', 'Lock PC', 'lock'], ['monitors_off', 'Monitors off', 'moon'],
    ['show_desktop', 'Show desktop', 'desktop'], ['task_manager', 'Task Manager', 'pulse'],
    ['taskdeck_manager', 'TaskDeck Manager', 'window'],
    ['app_mixer', 'Per-app volume mixer', 'sliders'],
    ['clipboard_sharer', 'Clipboard sharer', 'clipboard'],
    ['screen_ocr', 'Screen OCR (grab text)', 'ocr'],
    ['phone_mic', 'Use this device as PC mic', 'mic'],
    ['stop_sounds', 'Stop all sounds', 'stop'], ['mic_on', 'TapDeck Mic on/off (toggle)', 'wave'],
    ['mic_fx', 'Mic effects on/off (toggle)', 'sparkle']
  ];
  var ACTION_TYPES = [
    ['builtin', 'PC action'], ['macro', 'Macro (multiple actions)'], ['sound', 'Play a sound (soundboard)'], ['voice', 'Voice changer'], ['micpreset', 'Mic preset'], ['dictate', 'Voice typing (dictation)'], ['ha', 'Home Assistant'], ['launch', 'Open an app or file'], ['hotkey', 'Keyboard shortcut'],
    ['url', 'Open a website on the PC'], ['command', 'PowerShell command'], ['stream', 'Camera (RTSP stream)'], ['screensaver', 'Christmas screensaver'], ['page', 'Go to a page'], ['none', 'Nothing (label only)']
  ];
  var LIVE = [
    ['auto', 'Automatic'], ['none', 'Nothing'], ['vram', 'VRAM used'], ['ram', 'RAM used'], ['cpu', 'CPU load'], ['gpu', 'GPU load'],
    ['gpuTemp', 'GPU temperature'], ['cpuTemp', 'CPU temperature'], ['vol', 'Speaker volume'], ['mic', 'Microphone'],
    ['fg', 'App in front'], ['ha', 'Home Assistant state']
  ];
  var PRESETS = {
    silver:   { name: 'Silver',   bg: 'linear-gradient(160deg,#f4f6f8 0%,#d5dae0 38%,#a9b0b9 72%,#7d858f 100%)', ka: '#fbfcfd', kb: '#c6ccd3', kt: '#24303b', dark: false, accent: '#22a6c9' },
    titanium: { name: 'Titanium', bg: 'linear-gradient(160deg,#c9cdd2 0%,#8f969e 45%,#5b626a 100%)', ka: '#eef0f2', kb: '#a9b0b8', kt: '#1f272f', dark: false, accent: '#2f9fe0' },
    graphite: { name: 'Graphite', bg: 'linear-gradient(160deg,#4f565e 0%,#2b3036 55%,#16191c 100%)', ka: '#5d646c', kb: '#30353b', kt: '#eef2f6', dark: true, accent: '#38bdf8' },
    ocean:    { name: 'Ocean',    bg: 'linear-gradient(160deg,#1f8a9e 0%,#0f4f6e 50%,#082536 100%)', ka: '#3a8fac', kb: '#175069', kt: '#f1fbff', dark: true, accent: '#5eead4' },
    forest:   { name: 'Forest',   bg: 'linear-gradient(160deg,#4d8a5a 0%,#25502f 55%,#0d2413 100%)', ka: '#5f9a69', kb: '#2a5a34', kt: '#f0fff3', dark: true, accent: '#a3e635' },
    ember:    { name: 'Ember',    bg: 'linear-gradient(160deg,#b85a2e 0%,#5e2712 55%,#1c0e08 100%)', ka: '#c46a3c', kb: '#6b2d14', kt: '#fff5ee', dark: true, accent: '#fbbf24' },
    sunrise:  { name: 'Sunrise',  bg: 'linear-gradient(160deg,#ffe3b0 0%,#ffab7a 50%,#e8566c 100%)', ka: '#fff6ea', kb: '#f8c9a6', kt: '#4a2318', dark: false, accent: '#e8566c' },
    midnight: { name: 'Midnight', bg: 'linear-gradient(160deg,#25406b 0%,#111f3a 55%,#060a14 100%)', ka: '#34507d', kb: '#16264a', kt: '#eef4ff', dark: true, accent: '#60a5fa' },
    custom:   { name: 'Custom' }
  };
  var KEY_COLORS = [
    ['Silver', '#fdfdfe', '#c3c9d0'], ['Steel', '#8d99a6', '#4b5561'], ['Charcoal', '#4a4f57', '#1f2227'], ['Teal', '#3fc1d9', '#1d6f9c'],
    ['Blue', '#5b9cf6', '#2456b8'], ['Sky', '#8fd3ff', '#3a8fd6'], ['Mint', '#6ee7c8', '#14967a'], ['Green', '#58d68d', '#1e8a4c'],
    ['Lime', '#c3ef5b', '#6a9b14'], ['Gold', '#f5e3a3', '#b8913a'], ['Amber', '#ffcf5c', '#d98b12'], ['Orange', '#ff9f5a', '#d9531e'],
    ['Red', '#ff6b6b', '#c0262d'], ['Pink', '#ff8fb8', '#d63a74'], ['Rose gold', '#f6d0c4', '#c98b7b']
  ];
  var ACCENTS = ['#22a6c9', '#2f9fe0', '#60a5fa', '#5eead4', '#22c55e', '#a3e635', '#fbbf24', '#f97316', '#ef4444', '#ec4899', '#ffffff', '#1f2933'];
  var GLOWS = ['', '#ffb547', '#ffe08a', '#5ad1e6', '#22c55e', '#60a5fa', '#ff6b6b', '#ffffff'];

  // version of the front-end this page loaded (index.html adds ?v=<newest web file time>)
  var WEB_V = (/[?&]v=(\d+)/.exec(($('script[src*="app.js"]') || {}).src || '') || [])[1];
  var cfg = null, cfgRev = 0, saving = 0, haReady = false, vramReady = false, live = {}, page = 0, editing = false, moving = null, online = true, pendingRender = false;
  var deck = document.getElementById('deck'), track = document.getElementById('track');
  var W = 0;

  // The shell (index.html + shell.js) hosts the deck in a frame; they talk with postMessage, which also
  // works when the shell is hosted on Home Assistant and the deck comes from the PC.
  var Q = {};
  location.search.slice(1).split('&').forEach(function (kv) {
    var i = kv.indexOf('=');
    if (kv) Q[decodeURIComponent(i < 0 ? kv : kv.slice(0, i))] = i < 0 ? '' : decodeURIComponent(kv.slice(i + 1));
  });
  var SELF = location.protocol + '//' + location.host;
  var IN_FRAME = window.parent !== window;
  var SHELL_ORIGIN = (Q.shell || SELF).toLowerCase();
  var REMOTE_SHELL = IN_FRAME && SHELL_ORIGIN !== SELF.toLowerCase(); // PC deck inside a shell hosted on Home Assistant
  // 'ha' = the Home Assistant-only deck the shell shows while the PC is off (talks to HA directly)
  var MODE = Q.mode === 'ha' ? 'ha' : 'pc';
  var STANDALONE = !!(window.navigator.standalone || Q.sa === '1');
  var ANDROID = /\bAndroid\b/i.test(navigator.userAgent || '');
  var PWA_APP = !!(Q.pwa === '1' || (window.matchMedia &&
    (window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches)));
  var IN_LAUNCHER = false;
  if (IN_FRAME && !REMOTE_SHELL) {
    try { IN_LAUNCHER = /launcher\.html/i.test(window.parent.location.pathname || ''); } catch (e) { IN_LAUNCHER = false; }
  }
  // Lighter look: plain shadows, no glows, for tablets too slow to draw soft ones. Saved per device;
  // 'auto' turns it on for iOS 12 and older (iPadOS 13+ says it is a Mac, so newer iPads stay off).
  var OLD_IOS = (function () { var m = / OS (\d+)_/.exec(navigator.userAgent); return /iP(ad|hone|od)/.test(navigator.userAgent) && !!m && +m[1] < 13; })();
  function litePref() { try { return localStorage.getItem('td-lite') || 'auto'; } catch (e) { return 'auto'; } }
  function liteOn() { var p = litePref(); return p === 'on' || (p === 'auto' && OLD_IOS); }

  // Full-screen helper for Android tablets (Firefox/Chrome over plain HTTP open in a browser tab;
  // Fullscreen API hides the tab/address/system bars on a single tap without needing HTTPS).
  var fsDismissed = false, wasFs = false;
  function fsDoc() {
    if (IN_FRAME && !REMOTE_SHELL && !IN_LAUNCHER) {
      try { if (window.parent && window.parent.document) return window.parent.document; } catch (e) { /* cross-origin */ }
    }
    return document;
  }
  function fsReqFn(el) {
    return el && (el.requestFullscreen || el.webkitRequestFullscreen || el.mozRequestFullScreen || el.msRequestFullscreen);
  }
  function canFullscreen() {
    if (IN_LAUNCHER || OLD_IOS) return false;
    var d = fsDoc();
    var ok = !!(d.fullscreenEnabled || d.webkitFullscreenEnabled || d.mozFullScreenEnabled);
    if (!ok && d !== document) ok = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled || document.mozFullScreenEnabled);
    return ok && !!(fsReqFn(d.documentElement) || fsReqFn(document.documentElement));
  }
  function isFullscreen() {
    var d = fsDoc();
    return !!(d.fullscreenElement || d.webkitFullscreenElement || d.mozFullScreenElement ||
      document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement);
  }
  function autoFsPref() { try { return localStorage.getItem('td-autofs') || 'auto'; } catch (e) { return 'auto'; } }
  function autoFsOn() {
    if (!canFullscreen()) return false;
    var p = autoFsPref();
    return p === 'on' || (p === 'auto' && ANDROID && !PWA_APP);
  }
  function tryLockLandscape() {
    if (!ANDROID) return;
    try {
      if (screen.orientation && screen.orientation.lock) {
        var r = screen.orientation.lock('landscape');
        if (r && r.then) r.then(null, function () {});
      }
    } catch (e) { /* unsupported */ }
  }
  function enterFullscreen() {
    if (!canFullscreen() || isFullscreen()) return;
    fsDismissed = false;
    var el = fsDoc().documentElement;
    var fn = fsReqFn(el);
    if (!fn) { el = document.documentElement; fn = fsReqFn(el); }
    if (!fn) return;
    try {
      var res = fn === el.requestFullscreen ? fn.call(el, { navigationUI: 'hide' }) : fn.call(el);
      if (res && res.then) {
        res.then(tryLockLandscape, function () {
          try { fn.call(el); } catch (e2) { /* ignored */ }
        });
      } else {
        tryLockLandscape();
      }
    } catch (e) {
      try { fn.call(el); } catch (e2) { /* ignored */ }
    }
  }
  function exitFullscreen() {
    fsDismissed = true;
    var d = (fsDoc().fullscreenElement || fsDoc().webkitFullscreenElement || fsDoc().mozFullScreenElement) ? fsDoc() : document;
    var fn = d.exitFullscreen || d.webkitExitFullscreen || d.mozCancelFullScreen;
    if (fn) { try { var r = fn.call(d); if (r && r.then) r.then(null, function () {}); } catch (e) { /* ignored */ } }
  }
  function maybeAutoFs() {
    if (autoFsOn() && !fsDismissed && !isFullscreen()) enterFullscreen();
  }
  function syncFsBtn() {
    var b = $('#btn-fs');
    if (!b) return;
    if (!canFullscreen()) { b.className = 'hbtn hidden'; return; }
    var on = isFullscreen();
    if (wasFs && !on) fsDismissed = true;
    wasFs = on;
    b.className = 'hbtn' + (on ? ' active' : '');
    b.innerHTML = tdSvg(on ? 'exitfullscreen' : 'fullscreen');
    b.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
    b.title = on ? 'Exit full screen' : 'Full screen';
  }
  var SLEEP_OPTS = [
    ['0', 'Off'], ['30', '30 seconds'], ['60', '1 minute'], ['120', '2 minutes'],
    ['300', '5 minutes'], ['600', '10 minutes'], ['900', '15 minutes'], ['1800', '30 minutes'], ['3600', '1 hour']
  ];
  function sleepSec() {
    var v = (cfg && cfg.theme && cfg.theme.sleepSec) ? parseInt(cfg.theme.sleepSec, 10) : 0;
    return v > 0 ? v : 0;
  }
  function sleepWithMonitors() {
    return !!(cfg && cfg.theme && cfg.theme.sleepWithMonitors);
  }
  function setSleepSec(s) {
    s = Math.max(0, parseInt(s, 10) || 0);
    if (cfg && cfg.theme) {
      cfg.theme.sleepSec = s;
      save();
    }
    resetSleepTimer(true);
  }
  if (STANDALONE) document.documentElement.className += ' standalone';
  function toShell(m) { if (IN_FRAME) { try { window.parent.postMessage(JSON.stringify(m), SHELL_ORIGIN); } catch (e) { /* no shell */ } } }
  var shellReplies = {};
  window.addEventListener('message', function (e) {
    var orig = String(e.origin).toLowerCase();
    if (orig !== SHELL_ORIGIN && orig !== SELF.toLowerCase()) return;
    var d;
    try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch (x) { return; }
    if (!d || !d.td) return;
    if (d.td === 'shown') { ensureSizedRender(); return; }
    if (orig === SHELL_ORIGIN && shellReplies[d.td]) shellReplies[d.td](d);
  });

  // ------------------------------------------------------------------ helpers
  function $(s, r) { return (r || document).querySelector(s); }
  function h(tag, props) {
    var el = document.createElement(tag);
    if (props) for (var k in props) {
      var v = props[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(el, x); }); return; }
    el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function uid() { return 'k' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36); }
  function api(method, path, body, timeout) {
    if (MODE === 'ha') return Promise.reject(new Error('The PC is off'));
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open(method, '/api/' + path);
      x.timeout = timeout || 20000;
      x.setRequestHeader('Content-Type', 'application/json');
      x.onload = function () {
        var d;
        try { d = JSON.parse(x.responseText); } catch (e) { return reject(new Error('Bad reply from the PC')); }
        if (x.status >= 400) return reject(new Error(d.error || ('HTTP ' + x.status)));
        resolve(d);
      };
      x.onerror = function () { reject(new Error("Can't reach the PC")); };
      x.ontimeout = function () { reject(new Error('The PC took too long to answer')); };
      x.send(body ? JSON.stringify(body) : null);
    });
  }
  var toastT;
  function toast(msg, bad) {
    var t = $('#toast');
    t.textContent = msg;
    t.className = 'show' + (bad ? ' bad' : '');
    clearTimeout(toastT);
    toastT = setTimeout(function () { t.className = bad ? 'bad' : ''; }, bad ? 3600 : 2000);
  }
  function copyToTablet(text) {
    text = String(text || '');
    if (!text) { toast('Nothing to copy', true); return; }
    function fallback() {
      var ta = h('textarea', { style: 'position:fixed;left:-9999px;top:0;font-size:16px' });
      ta.value = text;
      document.body.appendChild(ta);
      ta.focus(); ta.select();
      try { ta.setSelectionRange(0, text.length); } catch (e) { /* ignore */ }
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.blur();  // or iOS 12 can leave the keyboard up
      document.body.removeChild(ta);
      toast(ok ? 'Copied to this device' : 'Select the text and copy it manually', !ok);
    }
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { toast('Copied to this device'); }, fallback);
    } else {
      fallback();
    }
  }
  function lum(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return 0.5;
    var n = parseInt(m[1], 16);
    return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  }
  function shade(hex, f) { // f<0 darker, f>0 lighter
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return hex;
    var n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    function c(v) { return Math.max(0, Math.min(255, Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f))); }
    return '#' + ((1 << 24) + (c(r) << 16) + (c(g) << 8) + c(b)).toString(16).slice(1);
  }
  function validHex(s) { return /^#[0-9a-f]{6}$/i.test(s || ''); }
  function fmtGB(v) { return v === null || v === undefined ? '?' : (v >= 10 ? v.toFixed(0) : v.toFixed(1)); }
  // A page can have its own grid (page.cols/page.rows); otherwise it uses the one in Settings > Layout.
  function grid(p) { var t = cfg.theme; return { c: (p && p.cols) || t.cols, r: (p && p.rows) || t.rows }; }
  function slots(p) { var g = grid(p); return g.c * g.r; }
  function dims(p) {
    var g = grid(p), c = g.c, r = g.r;
    if (window.innerHeight > window.innerWidth && c > r) { var t = c; c = r; r = t; }
    return { c: c, r: r };
  }
  function isPadPage(p) { return !!(p && p.kind === 'pad'); }
  function padPages() {
    cfg.pages.forEach(function (p) {
      if (isPadPage(p)) { if (!Array.isArray(p.buttons)) p.buttons = []; return; }
      var n = slots(p);
      while (p.buttons.length < n) p.buttons.push(null);
    });
  }
  // One save at a time. It also sends the layout this one was changed from (base), so when another device saved
  // meanwhile, the PC adds these changes to that one's instead of replacing them.
  var base = null, sending = null, saveAgain = false;
  function save() {
    if (sending) { saveAgain = true; return sending; }
    saving++;
    var sent = JSON.stringify(cfg);
    sending = api('PUT', 'config', { config: JSON.parse(sent), base: base && JSON.parse(base), rev: cfgRev }).then(function (r) {
      base = sent;
      if (!r.merged) cfgRev = r.rev; // else the old number stays, so poll() fetches the combined layout
      shareLayout();
    }, function (e) { toast('Not saved: ' + e.message, true); }).then(function () {
      saving--; sending = null;
      if (saveAgain) { saveAgain = false; return save(); }
    });
    return sending;
  }
  // Another device saved: pick up its changes, unless this one is in the middle of editing.
  function reloadConfig() {
    return api('GET', 'config').then(function (r) {
      if (busyEditing()) return; // someone started editing meanwhile: later
      cfg = r.config; cfgRev = r.rev; base = JSON.stringify(cfg); haReady = r.ha; vramReady = !!r.vram; haBlock = r.haBlocklist || haBlock;
      render();
      resetSleepTimer(true);
      shareLayout();
      syncDays(true);
    });
  }
  // A shell hosted on Home Assistant keeps a copy of the layout for when the PC is off.
  var haBlock = [];
  function shareLayout() {
    if (!REMOTE_SHELL || MODE !== 'pc' || !cfg) return;
    var c = clone(cfg); // camera addresses can hold a login, and cameras need the PC anyway
    c.pages.forEach(function (p) { p.buttons.forEach(function (b) { if (b && b.action && b.action.type === 'stream') { delete b.action.url; delete b.action.folder; } }); });
    toShell({ td: 'layout', cfg: c, blocklist: haBlock });
  }
  function busyEditing() {
    return saving > 0 || editing || moving || $('#sheet-wrap').className.indexOf('hidden') < 0;
  }

  // ------------------------------------------------------------------ theme
  function applyTheme() {
    var t = cfg.theme, p = PRESETS[t.preset] || PRESETS.silver, root = document.documentElement.style;
    var bg, ka, kb, kt, dark;
    if (t.preset === 'custom') {
      var c = t.custom || {};
      bg = 'linear-gradient(' + (c.angle || 160) + 'deg,' + c.c1 + ' 0%,' + c.c2 + ' 50%,' + c.c3 + ' 100%)';
      var mid = (lum(c.c1) + lum(c.c2) + lum(c.c3)) / 3;
      dark = mid < 0.5;
      ka = dark ? shade(c.c2, 0.18) : shade(c.c1, 0.6);
      kb = dark ? shade(c.c3, 0.1) : shade(c.c2, 0.35);
      kt = dark ? '#f3f6f9' : '#1f2933';
    } else {
      bg = p.bg; ka = p.ka; kb = p.kb; kt = p.kt; dark = p.dark;
    }
    root.setProperty('--bg', bg);
    // page colour under the gradient: the gradient's last colour, so any uncovered strip blends in
    var hexes = String(bg).match(/#[0-9a-f]{6}/gi);
    if (!saverOpen && !cam && !asleep) { // those cover the deck and set their own
      root.setProperty('--bgend', hexes ? hexes[hexes.length - 1] : '#7d858f');
      toShell({ td: 'bg', color: hexes ? hexes[hexes.length - 1] : '#7d858f' });
    }
    root.setProperty('--ka', ka);
    root.setProperty('--kb', kb);
    root.setProperty('--kt', kt);
    root.setProperty('--ks2', dark ? 'rgba(240,245,250,.66)' : 'rgba(36,48,59,.62)');
    root.setProperty('--ht', dark ? '#f1f5f9' : '#1f2a34');
    root.setProperty('--hs', dark ? 'rgba(241,245,249,.62)' : 'rgba(31,42,52,.6)');
    root.setProperty('--accent', t.accent || p.accent || '#22a6c9');
    var cls = document.body.className.replace(/\b(metal|glass|solid|dark|nolabels|editing|lite)\b/g, '').trim();
    document.body.className = cls + ' ' + (t.buttonStyle || 'metal') + (dark ? ' dark' : '') + (t.showLabels === false ? ' nolabels' : '') +
      (editing ? ' editing' : '') + (liteOn() ? ' lite' : '');
    $('#statsbar').style.display = t.showStats === false ? 'none' : '';
    $('#statsbar').style.justifyContent = { left: 'flex-start', right: 'flex-end' }[t.statsAlign] || 'center';
  }

  // ------------------------------------------------------------------ rendering
  function iconHtml(icon, fallback) {
    if (!icon || icon.type === 'none') return fallback ? tdSvg(fallback) : '';
    if (icon.type === 'svg') return tdSvg(icon.value);
    if (icon.type === 'emoji') return '<span>' + escapeHtml(icon.value || '') + '</span>';
    if (icon.type === 'img') return '<img src="' + escapeHtml(icon.value) + '" alt="" onerror="this.style.display=\'none\'">';
    return '';
  }
  function escapeHtml(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function keyEl(b, pi, i) {
    var el = h('div', { class: 'key' + (b ? '' : ' empty'), 'data-p': pi, 'data-i': i });
    var face = h('div', { class: 'face' });
    el.appendChild(face);
    if (!b) {
      face.innerHTML = '<div class="ic" style="opacity:.6">' + (editing ? tdSvg('plus') : '') + '</div>';
      return el;
    }
    face.innerHTML = '<div class="led"></div><div class="ic">' + iconHtml(b.icon) + '</div><div class="lbl"></div><div class="sub"></div>';
    $('.lbl', face).textContent = b.label || '';
    styleKey(el, b);
    if (isInfo(b)) el.className += ' info';
    if (isToggle(b)) el.className += ' toggle';
    return el;
  }
  function styleKey(el, b) {
    if (b.color && validHex(b.color.a) && validHex(b.color.b)) {
      el.className += ' tint';
      el.style.setProperty('--ka', b.color.a);
      el.style.setProperty('--kb', b.color.b);
      el.style.setProperty('--kt', lum(b.color.a) * 0.4 + lum(b.color.b) * 0.6 < 0.58 ? '#ffffff' : '#1f2933');
      el.style.setProperty('--ks2', lum(b.color.a) * 0.4 + lum(b.color.b) * 0.6 < 0.58 ? 'rgba(255,255,255,.78)' : 'rgba(31,41,51,.65)');
    }
    if (b.glow) el.style.setProperty('--glow', b.glow);
  }
  function isToggle(b) {
    var a = b.action || {};
    if (a.type === 'builtin') return ['mute', 'mic', 'topmost', 'mic_on', 'mic_fx'].indexOf(a.name) >= 0;
    if (a.type === 'ha') { var d = (a.entity || '').split('.')[0]; return ['button', 'input_button', 'scene', 'script'].indexOf(d) < 0 && (a.service || 'toggle') === 'toggle'; }
    return false;
  }

  function ensureSizedRender() {
    if (cfg && deck.clientWidth > 0 && (pendingRender || deck.clientWidth !== W)) render();
  }
  function render() {
    padPages();
    applyTheme();
    if (page >= cfg.pages.length) page = cfg.pages.length - 1;
    // Never lay out keys at W=0 while hidden inside an inactive tab/iframe (display: none)
    if (!deck.clientWidth) { pendingRender = true; return; }
    pendingRender = false;
    padLockers = [];
    track.innerHTML = '';
    renderHeader(); // first, so the edit bar's height is known
    // Everything below is laid out in pixels: iOS 12 WebKit shrinks 1fr grid rows to slivers.
    var bar = $('#editbar'), above = editing ? bar : $('#hdr');
    deck.style.top = (above.offsetTop + above.offsetHeight) + 'px';
    W = deck.clientWidth;
    var H = deck.clientHeight || Math.max(200, window.innerHeight - deck.getBoundingClientRect().top);
    var PT = 6, PB = 22, phone = Math.min(screen.width, screen.height) < 500;
    track.style.width = (W * cfg.pages.length) + 'px';
    track.style.height = H + 'px';
    cfg.pages.forEach(function (p, pi) {
      var pg = h('div', { class: 'page', style: 'left:' + (pi * W) + 'px;width:' + W + 'px;height:' + H + 'px' });
      if (isPadPage(p)) {
        renderPadPage(pg, p, pi, W, H);
        track.appendChild(pg);
        return;
      }
      var d = dims(p), n = slots(p), PX = 18, GAP = 16, kw, kh;
      function keySize() {
        kw = Math.max(30, Math.floor((W - 2 * PX - GAP * (d.c - 1)) / d.c));
        kh = Math.max(30, Math.floor((H - PT - PB - GAP * (d.r - 1)) / d.r));
      }
      keySize();
      // Below about 90px the icon and status line leave no room for the name (phones, small windows):
      // keys go closer together with smaller text. iPad keys are bigger than this.
      var small = Math.min(kw, kh) < (phone ? 100 : 90);
      if (small) { PX = 10; GAP = 8; keySize(); }
      pg.style.setProperty('--ksz', Math.min(kh, kw * 1.05) + 'px'); // icon size follows the key size
      for (var i = 0; i < n; i++) {
        var k = keyEl(p.buttons[i], pi, i);
        if (small) k.className += kh < 70 ? ' small short' : ' small';
        k.style.left = (PX + (i % d.c) * (kw + GAP)) + 'px';
        k.style.top = (PT + Math.floor(i / d.c) * (kh + GAP)) + 'px';
        k.style.width = kw + 'px';
        k.style.height = kh + 'px';
        pg.appendChild(k);
      }
      track.appendChild(pg);
    });
    setTrack(0, false);
    showNear(page, -1);
    updateLive();
  }
  // Swiping speed on old iPads: only this page and its two neighbours are drawn (each on its own GPU
  // layer), and nothing on them changes while a page is sliding. Six pages drawn as one strip six
  // screens wide was too big for an iPad Air's memory, so parts of it were redrawn mid-swipe.
  var SLIDE_MS = 280, slideEnd = 0, slideT = null, liveDue = false;
  function sliding() { return Date.now() < slideEnd || !!(tStart && tStart.drag); }
  function showNear(p, prev) { // prev: the page being left (-1 for none); the pages in between show too
    var pages = track.children, lo = Math.min(p, prev < 0 ? p : prev) - 1, hi = Math.max(p, prev) + 1;
    for (var i = 0; i < pages.length; i++) {
      var cls = i >= lo && i <= hi ? 'page' : 'page off';
      if (pages[i].className !== cls) pages[i].className = cls;
    }
  }
  function afterSlide() {
    slideT = null;
    showNear(page, -1); // drop the pages that are now two away
    if (liveDue) { liveDue = false; updateLive(); renderStats(); }
  }
  function setTrack(dx, anim) {
    track.className = anim ? 'anim' : '';
    if (anim) {
      slideEnd = Date.now() + SLIDE_MS + 30;
      clearTimeout(slideT);
      slideT = setTimeout(afterSlide, SLIDE_MS + 40);
    }
    var x = -page * W + dx;
    track.style.webkitTransform = 'translate3d(' + x + 'px,0,0)';
    track.style.transform = 'translate3d(' + x + 'px,0,0)';
  }
  function renderHeader() {
    $('#pagename').textContent = cfg.pages[page] ? cfg.pages[page].name : '';
    var dots = $('#dots');
    dots.innerHTML = '';
    cfg.pages.forEach(function (p, i) {
      dots.appendChild(h('i', { class: i === page ? 'on' : '', title: p.name || '', onclick: function () { goPage(i); } }));
    });
    $('#btn-edit').className = 'hbtn' + (editing ? ' active' : '');
    renderEditBar();
  }
  function goPage(i, anim) {
    if (i < 0 || i >= cfg.pages.length) { setTrack(0, true); return; }
    if (i !== page) padLockAll();
    var prev = page;
    page = i;
    try { localStorage.setItem('td-page', String(i)); } catch (e) { /* private mode */ }
    showNear(i, prev); // the next page along is drawn now, in case of another swipe straight away
    setTrack(0, anim !== false);
    renderHeader();
    // the page arriving was already kept up to date as a neighbour; refresh once it has stopped
    liveDue = true;
    if (anim === false) afterSlide();
    pollSoon(SLIDE_MS + 60);
  }

  // ------------------------------------------------------------------ live state
  function liveText(kind, b) {
    var s = live.stats || {}, au = live.audio || {}, fg = live.fg || {}, a = b.action || {};
    switch (kind) {
      case 'vram': return s.vram ? fmtGB(s.vram.used) + ' / ' + fmtGB(s.vram.total) + ' GB' : '';
      case 'ram': return s.ram ? fmtGB(s.ram.used) + ' / ' + fmtGB(s.ram.total) + ' GB' : '';
      case 'cpu': return s.cpu !== undefined ? Math.round(s.cpu) + '% CPU' : '';
      case 'gpu': return s.gpu !== undefined ? Math.round(s.gpu) + '% GPU' : '';
      case 'gpuTemp': return s.gpuTemp !== undefined ? Math.round(s.gpuTemp) + '°C GPU' : '';
      case 'cpuTemp': return s.cpuTemp !== undefined ? Math.round(s.cpuTemp) + '°C CPU' : '';
      case 'vol': return au.spk ? (au.spk.muted ? 'Muted' : au.spk.vol + '%') : '';
      case 'mic': return au.mic ? (au.mic.muted ? 'Muted' : 'Live') : '';
      case 'fg': return fg.app ? (fg.topmost ? 'On top: ' : '') + fg.app : '—';
      case 'tdmic': var tm = live.mic || {}; return tm.on ? 'On' : tm.enabled ? 'Not running' : 'Off';
      case 'dictate':
        var dc = live.dictate || {};
        if (a.do === 'load' && a.both && !dc.unloading && (dc.model === 'ready' || dc.model === 'off')) return dc.model === 'ready' ? 'Tap to unload' : 'Tap to load';
        if (a.do === 'load') return dc.unloading ? 'Unloading…' : ({ ready: 'Loaded', loading: 'Loading…', off: 'Not loaded', error: 'Didn\'t load' })[dc.model] || '';
        if (a.do === 'unload') return dc.unloading ? 'Unloading…' : '';
        if (dc.state === 'recording') return 'Listening ' + Math.round(dc.secs || 0) + 's';
        if (dc.state === 'transcribing') return dc.model === 'loading' ? 'Loading model…' : 'Writing…';
        if (dc.model === 'loading') return dc.unloading ? 'Unloading…' : 'Loading model…';
        return a.do === 'listen' && dc.model ? (dc.model === 'ready' ? 'Ready' : 'Not loaded') : '';
      case 'ha':
        var st = (live.ha || {})[a.entity];
        if (!st) return haReady ? '' : 'Set up HA';
        return isInfo(b) ? haValue(a.entity, st) : prettyState(st.state);
    }
    return '';
  }
  function prettyState(s) {
    var m = { on: 'On', off: 'Off', open: 'Open', closed: 'Closed', opening: 'Opening…', closing: 'Closing…', playing: 'Playing',
      paused: 'Paused', idle: 'Idle', unavailable: 'Unavailable', unknown: '—', locked: 'Locked', unlocked: 'Unlocked' };
    return m[s] || (s && s.length < 20 ? s : '');
  }
  // ---- Home Assistant "Show info" keys (sensors, bin calendars, energy, weather…)
  var INFO_DOMAINS = ['sensor', 'binary_sensor', 'calendar', 'weather', 'input_number', 'input_text', 'input_select',
    'input_datetime', 'number', 'select', 'counter', 'sun', 'person', 'device_tracker', 'todo'];
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MON3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MONEY = { GBP: '£', EUR: '€', USD: '$' };
  function isInfo(b) { var a = b.action || {}; return a.type === 'ha' && a.service === 'info'; }
  function parseWhen(s) { // "2026-12-08", "2026-12-08 00:00:00", ISO with a time zone
    var m = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d))?/.exec(s || '');
    if (!m) return null;
    if (/(Z|[+-]\d\d:?\d\d)$/.test(s) && m[4] !== undefined) {
      var d = new Date(s.replace(' ', 'T'));
      if (!isNaN(d.getTime())) return d;
    }
    return new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
  }
  function daysAway(d) {
    var n = new Date(), t0 = new Date(n.getFullYear(), n.getMonth(), n.getDate());
    return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - t0) / 864e5);
  }
  function dayText(d) {
    var n = daysAway(d), t;
    if (n === 0) t = 'Today'; else if (n === 1) t = 'Tomorrow'; else if (n === -1) t = 'Yesterday';
    else if (n > 1 && n < 7) t = DAYS[d.getDay()];
    else t = DAYS[d.getDay()].slice(0, 3) + ' ' + d.getDate() + ' ' + MON3[d.getMonth()];
    if (d.getHours() || d.getMinutes()) t += ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    return t;
  }
  function fmtNum(v) {
    var x = Math.abs(v);
    return x >= 100 ? v.toFixed(0) : x >= 10 ? v.toFixed(1) : String(+v.toFixed(2));
  }
  function niceText(s) {
    s = String(s).replace(/_/g, ' ');
    s = s.charAt(0).toUpperCase() + s.slice(1);
    return s.length > 40 ? s.slice(0, 39) + '…' : s;
  }
  function haValue(entity, st) {
    var dom = entity.split('.')[0], s = st.state;
    if (s === 'unavailable' || s === 'unknown' || s === '') return s === 'unavailable' ? 'Unavailable' : '—';
    if (dom === 'calendar') { // e.g. a bin collection: when is the next one
      if (s === 'on') return 'Today';
      var c = parseWhen(st.start);
      return c ? dayText(c) : 'Nothing coming up';
    }
    if (dom === 'weather') return niceText(s.replace('partlycloudy', 'partly cloudy')) + (st.temp !== undefined ? ' · ' + Math.round(st.temp) + '°' : '');
    if (st.dc === 'timestamp' || st.dc === 'date' || dom === 'input_datetime') {
      var d = parseWhen(s);
      if (d) return dayText(d);
    }
    if (dom === 'binary_sensor' || dom === 'person' || dom === 'device_tracker') return prettyState(s) || niceText(s);
    if (/^-?\d+(\.\d+)?$/.test(s)) {
      var v = parseFloat(s), u = st.unit || '';
      if (MONEY[u] || st.dc === 'monetary') return (MONEY[u] || '') + v.toFixed(2) + (MONEY[u] ? '' : ' ' + u);
      return fmtNum(v) + (u ? (u === '%' || u.charAt(0) === '°' ? '' : ' ') + u : '');
    }
    return niceText(s) + (st.unit ? ' ' + st.unit : '');
  }
  function autoLive(b) {
    var a = b.action || {};
    if (a.type === 'dictate') return 'dictate';
    if (a.type === 'builtin') {
      if (a.name === 'mute' || a.name === 'vol_up' || a.name === 'vol_down') return 'vol';
      if (a.name === 'mic') return 'mic';
      if (a.name === 'topmost') return 'fg';
      if (a.name === 'vram_auto') return 'vram';
      if (a.name === 'mic_on') return 'tdmic';
    }
    if (a.type === 'ha' && (isToggle(b) || isInfo(b))) return 'ha';
    return 'none';
  }
  function keyState(b) {
    var a = b.action || {}, au = live.audio || {};
    if (MODE === 'ha' && a.type !== 'ha' && a.type !== 'page' && a.type !== 'screensaver') return 'na'; // needs the PC
    if (a.type === 'builtin') {
      if (a.name === 'mute') return au.spk && au.spk.muted ? 'alert' : '';
      if (a.name === 'mic') return au.mic && au.mic.muted ? 'alert' : '';
      if (a.name === 'topmost') return live.fg && live.fg.topmost ? 'on' : '';
      var tm = live.mic || {};
      if (a.name === 'mic_on') return tm.on ? 'on' : tm.enabled ? 'alert' : '';
      if (a.name === 'mic_fx') return tm.fx ? 'on' : '';
    }
    if (a.type === 'sound') return ((live.mic || {}).playing || []).indexOf(a.file) >= 0 ? 'on' : '';
    if (a.type === 'micpreset') return (live.mic || {}).micPreset === a.preset ? 'on' : '';
    if (a.type === 'dictate' && a.do === 'load') { var dm = live.dictate || {}; return dm.model === 'ready' ? 'on' : dm.model === 'error' ? 'alert' : ''; }
    if (a.type === 'dictate' && a.do === 'unload') return '';
    if (a.type === 'dictate') { var ds = (live.dictate || {}).state; return ds === 'recording' ? 'alert' : ds === 'transcribing' ? 'on' : ''; }
    if (a.type === 'voice') { var vc = (live.mic || {}).voice || ''; return vc === a.preset || (a.preset === 'off' && live.mic && !vc) ? 'on' : ''; }
    if (a.type === 'ha') {
      var st = (live.ha || {})[a.entity];
      if (!st) return '';
      if (st.state === 'unavailable') return 'na';
      if (isInfo(b)) { // light up a bin calendar on the day before and the day of; binary sensors when on
        var dom = a.entity.split('.')[0];
        if (dom === 'calendar') { var w = parseWhen(st.start); return st.state === 'on' || (w && daysAway(w) >= 0 && daysAway(w) <= 1) ? 'on' : ''; }
        return dom === 'binary_sensor' && st.state === 'on' ? 'on' : '';
      }
      if (isToggle(b) && ['on', 'open', 'opening', 'playing', 'unlocked', 'heat', 'cool'].indexOf(st.state) >= 0) return 'on';
    }
    return '';
  }
  function updateLive() {
    if (!cfg) return;
    if (sliding()) { liveDue = true; return; } // a repaint mid-swipe makes it stutter
    // the neighbours too, so a page is already up to date when it slides in
    for (var p = page - 1; p <= page + 1; p++) if (cfg.pages[p]) updatePage(p);
  }
  // Only what actually changed is written: any write makes an iPad redraw the whole page of keys.
  function updatePage(pi) {
    var pg = track.children[pi];
    if (!pg || isPadPage(cfg.pages[pi])) return;
    var keys = pg.children;
    cfg.pages[pi].buttons.slice(0, slots(cfg.pages[pi])).forEach(function (b, i) {
      var el = keys[i];
      if (!b || !el || el.className.indexOf('busy') >= 0) return;
      var kind = b.live && b.live !== 'auto' ? b.live : autoLive(b);
      var sub = $('.sub', el);
      var txt = kind === 'none' ? '' : liveText(kind, b);
      if (window.TD_LANG) txt = TD_LANG.t(txt, 'key'); // here, not by its watcher, which would make every poll write it again
      if (sub && sub.textContent !== txt) sub.textContent = txt;
      var st = keyState(b);
      var on = st === 'on' || st === 'alert', na = st === 'na';
      if (el.classList.contains('on') !== on) el.classList.toggle('on', on);
      if (el.classList.contains('na') !== na) el.classList.toggle('na', na);
      var glow = st === 'alert' ? '#ff4d4f' : b.glow || '';
      if (el.getAttribute('data-glow') !== glow) {
        el.setAttribute('data-glow', glow);
        if (glow) el.style.setProperty('--glow', glow); else el.style.removeProperty('--glow');
      }
      // swap speaker / mic icons when muted (only for the stock icons)
      var a = b.action || {};
      if (a.type === 'builtin' && b.icon && b.icon.type === 'svg' && (b.icon.value === 'speaker' || b.icon.value === 'mic')) {
        var want = b.icon.value + (st === 'alert' ? 'off' : '');
        var ic = $('.ic', el);
        if (ic.getAttribute('data-ic') !== want) { ic.innerHTML = tdSvg(want); ic.setAttribute('data-ic', want); }
      }
    });
  }
  // Stats bar items in the user's order; theme.stats = [{id, on}]
  var STAT_DEFS = [['cpu', 'CPU load and temperature'], ['ram', 'RAM used'], ['vram', 'VRAM used'], ['gpu', 'GPU load and temperature']];
  function statList(t) {
    var out = [], seen = {};
    (Array.isArray(t.stats) ? t.stats : []).forEach(function (x) {
      if (x && !seen[x.id] && STAT_DEFS.some(function (d) { return d[0] === x.id; })) { seen[x.id] = 1; out.push({ id: x.id, on: x.on !== false }); }
    });
    STAT_DEFS.forEach(function (d) { if (!seen[d[0]]) out.push({ id: d[0], on: true }); });
    return out;
  }
  function renderStats() {
    var s = live.stats, bar = $('#statsbar');
    var fixed = MODE === 'ha' ? '<div class="stat"><b>PC OFF</b><span class="v">Home Assistant keys only</span></div>'
      : !s || cfg.theme.showStats === false ? '' : null;
    if (fixed !== null) { bar.innerHTML = fixed; bar.removeAttribute('data-html'); return; }
    function item(name, pct, text) {
      var cls = pct >= 90 ? 'crit' : pct >= 75 ? 'hot' : '';
      return '<div class="stat"><b>' + name + '</b>' + (pct !== null ? '<div class="bar"><span class="' + cls + '" style="width:' +
        Math.max(2, Math.min(100, pct)) + '%"></span></div>' : '') + '<span class="v">' + text + '</span></div>';
    }
    var html = '';
    statList(cfg.theme).forEach(function (x) {
      if (!x.on) return;
      if (x.id === 'cpu' && s.cpu !== undefined) html += item('CPU', s.cpu, Math.round(s.cpu) + '%' + (s.cpuTemp !== undefined ? ' · ' + Math.round(s.cpuTemp) + '°' : ''));
      if (x.id === 'ram' && s.ram) html += item('RAM', s.ram.total ? s.ram.used / s.ram.total * 100 : null, fmtGB(s.ram.used) + '/' + fmtGB(s.ram.total) + ' GB');
      if (x.id === 'vram' && s.vram) html += item('VRAM', s.vram.total ? s.vram.used / s.vram.total * 100 : null, fmtGB(s.vram.used) + '/' + fmtGB(s.vram.total) + ' GB');
      if (x.id === 'gpu' && s.gpu !== undefined) html += item('GPU', s.gpu, Math.round(s.gpu) + '%' + (s.gpuTemp !== undefined ? ' · ' + Math.round(s.gpuTemp) + '°' : ''));
    });
    if (bar.getAttribute('data-html') !== html) { bar.innerHTML = html; bar.setAttribute('data-html', html); }
  }
  function haOnPage() { // this page and its neighbours
    var out = [];
    for (var p = page - 1; p <= page + 1; p++) {
      if (!cfg.pages[p]) continue;
      (cfg.pages[p].buttons || []).forEach(function (b) {
        if (b && b.action && b.action.type === 'ha' && b.action.entity && out.indexOf(b.action.entity) < 0) out.push(b.action.entity);
      });
    }
    return out;
  }
  function showLive() { // after a poll: wait for a swipe to finish before touching the page
    if (saverOpen || cam) return; // redrawing the hidden deck makes the screensaver hitch; closeSaver catches up
    if (pendingRender && deck.clientWidth > 0) { render(); return; }
    if (sliding()) { liveDue = true; return; }
    updateLive();
    renderStats();
  }
  var pollT = null, polling = false;
  var pollFails = 0;
  function poll() {
    pollT = null;
    if (document.hidden || polling || (window.TD_AUTH && TD_AUTH.isShown())) { pollSoon(2000); return; }
    if (MODE === 'ha') { pollHa(); return; }
    polling = true;
    var ents = haOnPage();
    api('GET', 'state' + (ents.length ? '?ha=' + encodeURIComponent(ents.join(',')) : ''), null, 6000).then(function (s) {
      live = s;
      pollFails = 0;
      setOnline(true);
      // TapDeck itself was updated: load the new code (an iPad home-screen app never reloads by itself)
      if (s.web && WEB_V && s.web !== WEB_V && !busyEditing()) offerUpdate(s.web);
      if (s.lang && window.TD_LANG && !busyEditing() && !saverOpen && !cam) TD_LANG.follow(s.lang);
      if (s.rev && cfgRev && s.rev !== cfgRev && !busyEditing() && !sliding()) return reloadConfig();
      dictateNews(s.dictate);
      syncMonitorSleep(s.monitorsOn);
      checkAutoSwitch(s.fg);
      showLive();
    }, function () {
      if (window.TD_AUTH && TD_AUTH.isShown()) return;
      setOnline(false);
      if (++pollFails >= 3) toShell({ td: 'offline' }); // a shell on Home Assistant switches to the HA-only deck
    }).then(null, function () { /* the new layout didn't load: the next round tries again */ }).then(function () {
      polling = false; pollSoon(!online ? 4000 : dictateBusy() ? 600 : 2000);
    });
  }
  var dictSeq = null;
  function dictateBusy() { var d = live.dictate; return !!d && (d.state !== 'idle' || d.model === 'loading'); }
  function dictateNews(d) {
    if (!d) return;
    if (dictSeq !== null && d.seq !== dictSeq && (d.error || d.msg)) toast(d.error || d.msg, !!d.error);
    dictSeq = d.seq;
  }
  // Loading new code. Inside the shell, only the frame reloads, so it's safe to do by itself. Without the
  // shell, an iOS 12 home-screen app can end up on a blank page after a reload, so there it waits for a
  // tap. Each version is tried once by itself; after that, the update button is offered instead.
  var shownAt = Date.now();
  document.addEventListener('visibilitychange', function () { if (!document.hidden) shownAt = Date.now(); });
  function loadVersion(v) {
    toShell({ td: 'reloading' });
    var q = location.search.replace(/([?&])u=[^&]*&?/, '$1').replace(/[?&]$/, '');
    location.replace(location.pathname + q + (q ? '&' : '?') + 'u=' + v);
  }
  function offerUpdate(v) {
    var tried = null;
    try { tried = localStorage.getItem('td-update'); } catch (e) { /* private mode */ }
    if ((IN_FRAME || !STANDALONE) && tried !== v && Date.now() - shownAt > 3000) {
      try { localStorage.setItem('td-update', v); } catch (e) { /* private mode */ }
      loadVersion(v);
      return;
    }
    var btn = $('#btn-update');
    if ((tried === v || (STANDALONE && !IN_FRAME)) && btn.className.indexOf('hidden') >= 0) {
      btn.innerHTML = tdSvg('download');
      btn.className = 'hbtn active';
      btn.onclick = function () { loadVersion(v); };
    }
  }
  function pollSoon(ms) { clearTimeout(pollT); pollT = setTimeout(poll, ms); }
  function setOnline(v) { online = v; $('#conn').className = v ? '' : 'off'; }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { ensureSizedRender(); pollSoon(10); } });

  // ------------------------------------------------------------------ pressing keys
  function press(el) {
    var pi = +el.getAttribute('data-p'), i = +el.getAttribute('data-i');
    var b = cfg.pages[pi].buttons[i];
    if (moving) { finishMove(pi, i); return; }
    if (editing) { openEditor(pi, i); return; }
    if (!b) return;
    var a = b.action || {};
    if (a.type === 'page') {
      var idx = -1;
      cfg.pages.forEach(function (p, k) { if (p.id === a.page) idx = k; });
      if (idx >= 0) goPage(idx);
      else toast('The page this key goes to isn\'t on the deck any more', true);
      return;
    }
    if (a.type === 'screensaver') { openSaver(a.scene || ''); return; }
    if (a.type === 'builtin' && a.name === 'taskdeck_manager') {
      if (MODE === 'ha') toast('TaskDeck Manager needs the PC on', true);
      else openTaskDeck();
      return;
    }
    if (a.type === 'builtin' && a.name === 'app_mixer') {
      if (MODE === 'ha') toast('Volume Mixer needs the PC on', true);
      else openAppMixer();
      return;
    }
    if (a.type === 'builtin' && a.name === 'clipboard_sharer') {
      if (MODE === 'ha') toast('Clipboard sharer needs the PC on', true);
      else openClipboard();
      return;
    }
    if (a.type === 'builtin' && a.name === 'screen_ocr') {
      if (MODE === 'ha') toast('Screen OCR needs the PC on', true);
      else openOcr();
      return;
    }
    if (a.type === 'builtin' && a.name === 'phone_mic') {
      if (MODE === 'ha') { toast('Phone Mic needs the PC on', true); return; }
      api('GET', 'phonemic/status', null, 5000).then(function (r) {
        var hp = (r && r.httpsPort) ? r.httpsPort : ((+(location.port || 8686)) + 1);
        window.open('https://' + location.hostname + ':' + hp + '/phonemic.html', '_blank');
      }, function () {
        var hp = (location.protocol === 'https:') ? (location.port || '8687') : String((+(location.port || 8686)) + 1);
        window.open('https://' + location.hostname + ':' + hp + '/phonemic.html', '_blank');
      });
      return;
    }
    if (a.type === 'stream') {
      if (MODE === 'ha') toast('The camera needs the PC on', true);
      else openCam(b);
      return;
    }
    if (a.type === 'none' || !a.type) return;
    if (isInfo(b)) {
      var ist = (live.ha || {})[a.entity];
      toast((b.label || a.entity) + ': ' + (ist ? haValue(a.entity, ist) : 'no data yet'));
      pollSoon(10);
      return;
    }
    if (el.className.indexOf('busy') >= 0) return;
    el.classList.add('busy');
    // optimistic flip for toggles
    if (isToggle(b)) el.classList.toggle('on');
    runAction(a).then(function (r) {
      el.classList.remove('busy');
      flash(el, r.ok);
      if (!r.ok) { toast(r.error || 'Failed', true); updateLive(); }
      else {
        if (r.msg) toast(r.msg);
        if (a.type === 'macro' && Array.isArray(a.steps)) {
          var jump = null;
          a.steps.forEach(function (st) { if (st && st.type === 'page' && st.page) jump = st.page; });
          if (jump) {
            var jIdx = -1;
            cfg.pages.forEach(function (p, k) { if (p.id === jump) jIdx = k; });
            if (jIdx >= 0) goPage(jIdx);
          }
        }
      }
      pollSoon(250);
      if (a.type === 'ha') setTimeout(function () { pollSoon(10); }, 1500);
    }, function (e) {
      el.classList.remove('busy');
      flash(el, false);
      toast(e.message, true);
      updateLive();
    });
  }
  function flash(el, ok) {
    var c = ok ? 'flash-ok' : 'flash-bad';
    el.classList.add(c);
    setTimeout(function () { el.classList.remove(c); }, 160);
  }

  // ------------------------------------------------------------------ touch: swipe + tap + long-press
  var tStart = null;
  function pt(e) { var t = e.touches ? (e.touches[0] || e.changedTouches[0]) : e; return { x: t.clientX, y: t.clientY }; }
  function onDown(e) {
    if (e.touches && e.touches.length > 1) return;
    if (e.target && e.target.closest && e.target.closest('.pad-root.pad-live')) return;
    var p = pt(e), key = e.target.closest ? e.target.closest('.key') : null;
    var padEnable = e.target && e.target.closest ? e.target.closest('.pad-guard-btn') : null;
    tStart = { x: p.x, y: p.y, t: Date.now(), key: key, padEnable: padEnable, drag: false, moved: false, long: false };
    if (key) {
      // The pressed look waits a moment: most swipes start on a key, and shrinking it (then letting
      // it spring back) redraws the whole page on an iPad just as the swipe begins.
      var s0 = tStart;
      s0.dt = setTimeout(function () { if (tStart === s0 && !s0.drag && !s0.moved) key.classList.add('down'); }, 70);
      tStart.lt = setTimeout(function () {
        if (!tStart || tStart.drag || tStart.moved) return;
        tStart.long = true;
        key.classList.remove('down');
        openEditor(+key.getAttribute('data-p'), +key.getAttribute('data-i'));
      }, 650);
    }
  }
  function onMove(e) {
    if (!tStart) return;
    var p = pt(e), dx = p.x - tStart.x, dy = p.y - tStart.y;
    if (!tStart.drag && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) {
      tStart.drag = true;
      cancelKey();
    } else if (!tStart.drag && (Math.abs(dy) > 14 || Math.abs(dx) > 14)) {
      tStart.moved = true;
      cancelKey();
    }
    if (tStart.drag) {
      var edge = (page === 0 && dx > 0) || (page === cfg.pages.length - 1 && dx < 0);
      setTrack(edge ? dx / 3.5 : dx, false);
    }
    if (e.cancelable) e.preventDefault();
  }
  function cancelKey() {
    clearTimeout(tStart.dt);
    clearTimeout(tStart.lt);
    var k = tStart.key;
    if (k && k.classList.contains('down')) { // snap back without animating
      var f = k.firstChild;
      f.style.webkitTransition = f.style.transition = 'none';
      k.classList.remove('down');
      setTimeout(function () { f.style.webkitTransition = f.style.transition = ''; }, 30);
    }
  }
  function onUp(e) {
    if (!tStart) return;
    var s = tStart;
    tStart = null;
    clearTimeout(s.lt);
    clearTimeout(s.dt);
    if (s.key && !s.drag && !s.moved && !s.long && !s.key.classList.contains('down')) {
      // a quick tap: still show the press
      var qk = s.key;
      qk.classList.add('down');
      setTimeout(function () { qk.classList.remove('down'); }, 90);
    } else if (s.key) s.key.classList.remove('down');
    var p = pt(e), dx = p.x - s.x, dt = Math.max(1, Date.now() - s.t);
    if (s.drag) {
      var v = Math.abs(dx) / dt;
      if (dx < 0 && (dx < -W * 0.15 || v > 0.35)) goPage(page + 1);
      else if (dx > 0 && (dx > W * 0.15 || v > 0.35)) goPage(page - 1);
      else setTrack(0, true);
    } else if (!s.moved && !s.long) {
      maybeAutoFs();
      if (s.padEnable && s.padEnable._padEnable) s.padEnable._padEnable();
      else if (s.key) press(s.key);
    }
    if (e.cancelable) e.preventDefault();
  }
  var lastTouch = 0;
  deck.addEventListener('touchstart', function (e) { lastTouch = Date.now(); onDown(e); }, { passive: true });
  deck.addEventListener('touchmove', onMove, { passive: false });
  deck.addEventListener('touchend', function (e) { lastTouch = Date.now(); onUp(e); }, { passive: false });
  deck.addEventListener('touchcancel', function () { lastTouch = Date.now(); if (tStart) { cancelKey(); tStart = null; setTrack(0, true); } });
  var mouseDown = false; // desktop testing (ignore Android/mobile synthetic mouse events after touch)
  deck.addEventListener('mousedown', function (e) { if (e.button === 0 && Date.now() - lastTouch > 700) { mouseDown = true; onDown(e); } });
  window.addEventListener('mousemove', function (e) { if (mouseDown) onMove(e); });
  window.addEventListener('mouseup', function (e) { if (mouseDown) { mouseDown = false; onUp(e); } });
  document.addEventListener('keydown', function (e) {
    if ($('#sheet-wrap').className.indexOf('hidden') < 0) { if (e.key === 'Escape') closeSheet(); return; }
    if (!cfg || saverOpen || cam || sleepEl.className !== 'hidden') return; // the deck isn't what's on screen
    var tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'ArrowRight') goPage(page + 1);
    if (e.key === 'ArrowLeft') goPage(page - 1);
  });
  // Swiping horizontally across the header also flips pages (handy for leaving a Mouse & Keyboard page)
  (function () {
    var hdr = $('#hdr'), hs = null;
    if (!hdr) return;
    hdr.addEventListener('touchstart', function (e) {
      if (e.touches && e.touches.length === 1) hs = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }, { passive: true });
    hdr.addEventListener('touchend', function (e) {
      if (!hs || !cfg) return;
      var t = e.changedTouches && e.changedTouches[0];
      var dx = t ? t.clientX - hs.x : 0, dy = t ? t.clientY - hs.y : 0;
      hs = null;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) goPage(page + (dx < 0 ? 1 : -1));
    }, { passive: true });
  })();
  document.addEventListener('gesturestart', function (e) { e.preventDefault(); });
  window.addEventListener('resize', function () { if (cfg) render(); });
  // iOS reports the old size for a moment after rotating
  window.addEventListener('orientationchange', function () { setTimeout(function () { if (cfg) render(); }, 350); });

  // ------------------------------------------------------------------ edit mode
  function setEditing(v) {
    if (MODE === 'ha' && v) { toast('Editing needs the PC', true); return; }
    editing = v;
    moving = null;
    render();
  }
  function renderEditBar() {
    var bar = $('#editbar');
    bar.innerHTML = '';
    bar.classList.toggle('hidden', !editing);
    if (!editing) return;
    if (moving) {
      add(bar, [h('span', { class: 'hint', text: 'Tap the slot to move it to (swipe for other pages)' }),
        h('button', { class: 'pill', onclick: function () { moving = null; render(); } }, 'Cancel move')]);
      return;
    }
    var curPad = isPadPage(cfg.pages[page]);
    add(bar, [
      h('span', { class: 'hint', text: curPad ? 'Mouse & Keyboard page · tap dots or swipe top bar for pages' : 'Tap a key to edit · swipe for pages' }),
      h('button', { class: 'pill', html: tdSvg('pencil') + 'Rename page', onclick: renamePage }),
      curPad ? null : h('button', { class: 'pill', html: tdSvg('move') + 'Grid', onclick: pageGrid }),
      h('button', { class: 'pill', html: tdSvg('plus') + 'New page', onclick: newPage }),
      h('button', { class: 'pill', html: tdSvg('left') + 'Move page', onclick: function () { movePage(-1); } }),
      h('button', { class: 'pill', html: tdSvg('right'), onclick: function () { movePage(1); } }),
      h('button', { class: 'pill danger', html: tdSvg('trash') + 'Delete page', onclick: deletePage }),
      h('button', { class: 'pill primary', html: tdSvg('check') + 'Done', onclick: function () { setEditing(false); } })
    ]);
  }
  function renamePage() {
    var n = prompt('Page name', cfg.pages[page].name);
    if (n === null) return;
    cfg.pages[page].name = n.trim() || cfg.pages[page].name;
    save(); renderHeader();
  }
  function pageGrid() {
    var p = cfg.pages[page], t = cfg.theme, box = h('div');
    if (isPadPage(p)) return;
    function set(c, r) {
      if (c) { p.cols = c; p.rows = r; } else { delete p.cols; delete p.rows; }
      padPages(); save(); render(); draw();
    }
    function draw() {
      box.innerHTML = '';
      var own = !!(p.cols || p.rows), g = grid(p);
      add(box, [
        sec('Grid for "' + p.name + '"', seg([['deck', 'Same as Settings (' + t.cols + '×' + t.rows + ')'], ['own', 'Own size']], own ? 'own' : 'deck',
          function (v) { if (v === 'own') set(g.c, g.r); else set(0, 0); })),
        own ? sec('Size',
          row('Columns', select([3, 4, 5, 6, 7, 8].map(function (n) { return [String(n), String(n)]; }), String(g.c), function (v) { set(+v, g.r); })),
          row('Rows', select([1, 2, 3, 4, 5].map(function (n) { return [String(n), String(n)]; }), String(g.r), function (v) { set(g.c, +v); }))) : null,
        h('div', { class: 'note', text: 'Making a page smaller hides the keys past the end; they come back if you make it bigger again. In portrait the grid turns on its side.' })
      ]);
    }
    draw();
    openSheet('Page grid', [box], null);
  }
  function newPage() {
    if (cfg.pages.length >= 50) { toast('The deck can have 50 pages. Delete one first', true); return; }
    var kind = 'keys', defKeys = 'Page ' + (cfg.pages.length + 1), defPad = 'Mouse & Keyboard';
    var nameIn = h('input', { type: 'text', value: defKeys, placeholder: 'Page name', maxlength: 40 });
    var note = h('div', { class: 'note', text: 'A regular grid of TapDeck keys.' });
    var kindSeg = seg([['keys', 'Keys grid'], ['pad', 'Mouse & Keyboard']], kind, function (v) {
      var prevDef = kind === 'pad' ? defPad : defKeys;
      kind = v;
      if (!nameIn.value.trim() || nameIn.value.trim() === prevDef) nameIn.value = kind === 'pad' ? defPad : defKeys;
      note.textContent = kind === 'pad'
        ? 'A trackpad for moving the PC mouse and scrolling, with live tablet typing and a toggleable built-in PC keyboard.'
        : 'A regular grid of TapDeck keys.';
    });
    var foot = [
      h('span', { class: 'sp' }),
      h('button', { class: 'btn', text: 'Cancel', onclick: closeSheet }),
      h('button', { class: 'btn primary', html: tdSvg('plus') + 'Add page', onclick: function () {
        var nm = nameIn.value.trim() || (kind === 'pad' ? defPad : 'New page');
        var pgObj;
        if (kind === 'pad') {
          pgObj = { id: uid(), name: nm, kind: 'pad', buttons: [] };
        } else {
          var arr = [];
          for (var i = 0; i < slots(); i++) arr.push(null);
          pgObj = { id: uid(), name: nm, buttons: arr };
        }
        cfg.pages.splice(page + 1, 0, pgObj);
        save(); page = page + 1; closeSheet(); render();
      } })
    ];
    openSheet('New page', [sec('Page type', kindSeg, note), sec('Name', nameIn)], foot);
  }
  function movePage(d) {
    var j = page + d;
    if (j < 0 || j >= cfg.pages.length) return;
    var p = cfg.pages.splice(page, 1)[0];
    cfg.pages.splice(j, 0, p);
    page = j; save(); render();
  }
  function deletePage() {
    if (cfg.pages.length < 2) { toast('Keep at least one page', true); return; }
    var p = cfg.pages[page], used = p.buttons.filter(function (b) { return b; }).length;
    if (!confirm('Delete page "' + p.name + '"' + (used ? ' and its ' + used + ' key' + (used > 1 ? 's' : '') : '') + '?')) return;
    cfg.pages.splice(page, 1);
    page = Math.max(0, page - 1); save(); render();
  }
  function startMove(pi, i) { moving = { pi: pi, i: i }; closeSheet(); if (!editing) editing = true; render(); markMoving(); }
  function markMoving() {
    if (!moving) return;
    var el = track.children[moving.pi] && track.children[moving.pi].children[moving.i];
    if (el) el.classList.add('moving');
  }
  function finishMove(pi, i) {
    var a = cfg.pages[moving.pi].buttons, b = cfg.pages[pi].buttons, tmp = a[moving.i];
    a[moving.i] = b[i]; b[i] = tmp;
    moving = null; save(); render();
  }

  // ------------------------------------------------------------------ sheets
  function openSheet(title, body, foot) {
    var sh = $('#sheet');
    sh.innerHTML = '';
    add(sh, [
      h('div', { class: 'sh-head' }, h('h2', { text: title }), h('button', { class: 'btn icon', html: tdSvg('x'), onclick: closeSheet })),
      h('div', { class: 'sh-body' }, body),
      foot ? h('div', { class: 'sh-foot' }, foot) : null
    ]);
    $('#sheet-wrap').className = '';
    resetSleepTimer(true);
  }
  function closeSheet() { $('#sheet-wrap').className = 'hidden'; $('#sheet').innerHTML = ''; resetSleepTimer(true); }
  $('#sheet-wrap').addEventListener('click', function (e) { if (e.target.id === 'sheet-wrap') closeSheet(); });
  function seg(options, value, onchange) {
    var wrap = h('div', { class: 'seg' });
    options.forEach(function (o) {
      var bt = h('button', { class: o[0] === value ? 'on' : '', text: o[1], onclick: function () {
        Array.prototype.forEach.call(wrap.children, function (c) { c.className = ''; });
        bt.className = 'on'; onchange(o[0]);
      } });
      wrap.appendChild(bt);
    });
    return wrap;
  }
  function select(options, value, onchange) {
    var s = h('select', { onchange: function () { onchange(s.value); } });
    options.forEach(function (o) { s.appendChild(h('option', { value: o[0], text: o[1] })); });
    s.value = value;
    return s;
  }
  function named(el) { el.setAttribute('translate', 'no'); return el; } // holds names people chose: lang.js leaves them alone
  function row(label, ctl) { return h('div', { class: 'row' }, h('label', { text: label }), h('div', { class: 'grow' }, ctl)); }
  function sec(title) { var s = h('div', { class: 'sec' }, h('h3', { text: title })); for (var i = 1; i < arguments.length; i++) add(s, arguments[i]); return s; }

  // ------------------------------------------------------------------ key editor
  var appsCache = null, haCache = null;
  function openEditor(pi, i) {
    if (MODE === 'ha') { toast('Editing needs the PC', true); return; }
    var orig = cfg.pages[pi].buttons[i];
    var b = orig ? clone(orig) : { id: uid(), label: '', icon: { type: 'svg', value: 'star' }, action: { type: 'builtin', name: 'play_pause' } };
    var isNew = !orig;
    var prevWrap = h('div', { class: 'preview-wrap' }, h('div', { class: 'pbg' }));
    var actionBox = h('div');
    var iconBox = h('div');

    function refreshPreview() {
      var old = $('.key', prevWrap);
      if (old) prevWrap.removeChild(old);
      var k = keyEl(b, -1, -1);
      k.className = k.className.replace(' empty', '');
      var kind = b.live && b.live !== 'auto' ? b.live : autoLive(b);
      var sub = $('.sub', k);
      if (sub) sub.textContent = kind === 'none' ? '' : liveText(kind, b);
      prevWrap.appendChild(k);
    }
    var labelIn = h('input', { type: 'text', value: b.label || '', placeholder: 'Label', oninput: function () { b.label = labelIn.value; refreshPreview(); } });
    function setLabelIfEmpty(t) { if (!labelIn.value) { labelIn.value = t; b.label = t; } }
    function setIcon(ic) { b.icon = ic; refreshPreview(); buildIcon(); }

    // ---- action
    function buildAction() {
      actionBox.innerHTML = '';
      var a = b.action;
      var typeSel = select(ACTION_TYPES, a.type || 'none', function (v) {
        b.action = { type: v };
        if (v === 'builtin') b.action.name = 'play_pause';
        if (v === 'macro') {
          b.action.steps = [];
          if (!b.icon || b.icon.type === 'svg') b.icon = { type: 'svg', value: 'bolt' };
          if (!labelIn.value || isNew) { labelIn.value = 'Macro'; b.label = 'Macro'; }
        }
        if (v === 'ha') b.action.service = 'toggle';
        if (v === 'page') b.action.page = cfg.pages[0].id;
        if (v === 'voice') { b.action.preset = 'deep'; }
        if (v === 'micpreset') { b.action.preset = ''; }
        if (v === 'dictate') {
          if (!b.icon || b.icon.type === 'svg') b.icon = { type: 'svg', value: 'mic' };
          if (!labelIn.value || isNew) { labelIn.value = 'Dictate'; b.label = 'Dictate'; }
        }
        if (v === 'sound') { b.action.file = ''; if (!b.icon || b.icon.type === 'svg') b.icon = { type: 'svg', value: 'wave' }; }
        if (v === 'stream') {
          b.action.url = '';
          if (!b.icon || b.icon.type === 'svg') b.icon = { type: 'svg', value: 'camera' };
          if (!labelIn.value || isNew) { labelIn.value = 'Camera'; b.label = 'Camera'; }
        }
        if (v === 'screensaver') {
          b.action.scene = 'fireplace';
          if (!b.icon || b.icon.type === 'svg') b.icon = { type: 'svg', value: 'tree' };
          if (!labelIn.value || isNew) { labelIn.value = 'Christmas'; b.label = 'Christmas'; }
        }
        buildAction(); refreshPreview();
      });
      add(actionBox, row('Does', typeSel));
      if (a.type === 'builtin') {
        var builtins = BUILTINS.filter(function (x) { return vramReady || x[0].indexOf('vram_') !== 0 || x[0] === a.name; });
        add(actionBox, row('Action', select(builtins.map(function (x) { return [x[0], x[1]]; }), a.name, function (v) {
          a.name = v;
          var def = BUILTINS.filter(function (x) { return x[0] === v; })[0];
          if (def && (!b.icon || b.icon.type === 'svg')) b.icon = { type: 'svg', value: def[2] };
          if (def && (!labelIn.value || isNew)) { labelIn.value = def[1].replace(/ \(toggle\)|VRAM Cleaner: /g, ''); b.label = labelIn.value; }
          refreshPreview(); buildIcon();
        })));
      } else if (a.type === 'macro') {
        buildMacro(a);
      } else if (a.type === 'sound') {
        buildSound(a);
      } else if (a.type === 'voice') {
        buildVoice(a);
      } else if (a.type === 'micpreset') {
        buildMicPreset(a);
      } else if (a.type === 'dictate') {
        buildDictate(a);
      } else if (a.type === 'ha') {
        buildHa(a);
      } else if (a.type === 'launch') {
        buildLaunch(a);
      } else if (a.type === 'hotkey') {
        var kIn = h('input', { type: 'text', value: a.keys || '', placeholder: 'e.g. ctrl+shift+m', autocapitalize: 'off', autocorrect: 'off',
          oninput: function () { a.keys = kIn.value; } });
        add(actionBox, row('Keys', kIn));
        var chips = h('div', { class: 'chips' });
        ['ctrl', 'shift', 'alt', 'win', 'tab', 'enter', 'esc', 'space', 'f13', 'f14', 'f15', 'up', 'down', 'left', 'right'].forEach(function (k) {
          chips.appendChild(h('button', { class: 'btn small', text: k, onclick: function () {
            var v = kIn.value.trim();
            kIn.value = v && v.slice(-1) !== '+' && v.slice(-1) !== ',' ? v + '+' + k : v + k;
            a.keys = kIn.value;
          } }));
        });
        add(actionBox, [chips, h('div', { class: 'note', text: 'Joined with +, several in a row with commas (ctrl+k, ctrl+s). Letters, digits, f1-f24, media keys (playpause, volup…) all work. F13-F24 make great hotkeys for other apps since no keyboard has them.' })]);
      } else if (a.type === 'url') {
        var uIn = h('input', { type: 'url', value: a.url || '', placeholder: 'https://…', autocapitalize: 'off', oninput: function () { a.url = uIn.value; } });
        add(actionBox, [row('Address', uIn), h('div', { class: 'note', text: 'Opens in the PC\'s default browser.' })]);
      } else if (a.type === 'command') {
        var cIn = h('textarea', { placeholder: 'Get-Process discord | Stop-Process', oninput: function () { a.cmd = cIn.value; } });
        cIn.value = a.cmd || '';
        add(actionBox, [cIn, h('div', { class: 'row', style: 'margin-top:10px' }, h('label', { text: 'Wait & show result' }),
          seg([['no', 'No'], ['yes', 'Yes']], a.wait ? 'yes' : 'no', function (v) { a.wait = v === 'yes'; })),
          h('div', { class: 'note', text: 'Runs hidden on the PC as you, in Windows PowerShell 5.1.' })]);
      } else if (a.type === 'stream') {
        var sIn = h('input', { type: 'url', value: a.url || '', placeholder: 'rtsp://user:password@camera/stream', autocapitalize: 'off', autocorrect: 'off',
          oninput: function () { a.url = sIn.value.trim(); } });
        var recIn = h('input', { type: 'text', value: a.folder || '', placeholder: 'Videos\\TapDeck, or a folder: D:\\Recordings', autocapitalize: 'off', autocorrect: 'off',
          oninput: function () { a.folder = recIn.value.trim().replace(/^"|"$/g, ''); if (!a.folder) delete a.folder; } });
        add(actionBox, [row('Address', sIn),
          row('Picture', select([['small', 'Smaller (smoother on old tablets)'], ['standard', 'Standard (1280 wide)'], ['large', 'Large (1920 wide)'], ['max', 'Largest (all the camera sends)']], a.size || 'standard', function (v) { a.size = v; })),
          row('Save recordings to', recIn),
          row('Left and right arrows', select([['', 'Normal'], ['swap', 'Swapped (if the camera turns the wrong way)']], a.swapX ? 'swap' : '', function (v) { if (v) a.swapX = true; else delete a.swapX; })),
          h('div', { class: 'note', text: 'Shows the stream full screen on this tablet, without sound. The picture size here is where every device starts; the Size button on the camera screen changes it for just that device. The PC converts it, only while someone is watching, so it needs the PC on. The first time, Windows may ask on the PC to let ffmpeg through the firewall.' })]);
      } else if (a.type === 'screensaver') {
        add(actionBox, [
          row('Starts with', select([
            ['', 'Last used scene'], ['fireplace', 'Cozy fireplace'], ['village', 'Snowy village'], ['tree', 'Festive tree'], ['globe', 'Snow globe']
          ], a.scene || '', function (v) { if (v) a.scene = v; else delete a.scene; })),
          h('div', { class: 'note', text: 'Opens the offline Christmas screensaver right inside TapDeck (works on iPad iOS 12, Fire tablets, and even when the PC is off). Tap the screensaver and press ← Back to return.' })
        ]);
      } else if (a.type === 'page') {
        add(actionBox, row('Page', named(select(cfg.pages.map(function (p) { return [p.id, p.name]; }), a.page, function (v) { a.page = v; }))));
      }
    }
    function buildLaunch(a) {
      var search = h('input', { type: 'text', placeholder: 'Search installed apps…', autocapitalize: 'off', autocorrect: 'off' });
      var list = h('div', { class: 'list' }, h('div', { class: 'empty', text: 'Loading apps from the PC…' }));
      var path = h('input', { type: 'text', value: a.target || '', placeholder: 'or a path: C:\\Games\\thing.exe', autocapitalize: 'off', autocorrect: 'off',
        oninput: function () { a.target = path.value; } });
      var args = h('input', { type: 'text', value: a.args || '', placeholder: 'Arguments (optional)', autocapitalize: 'off', autocorrect: 'off',
        oninput: function () { a.args = args.value; } });
      function fill() {
        var q = search.value.toLowerCase(), n = 0;
        list.innerHTML = '';
        (appsCache || []).forEach(function (ap) {
          if (n >= 80 || (q && ap.name.toLowerCase().indexOf(q) < 0)) return;
          n++;
          list.appendChild(h('div', { translate: 'no', class: 'it' + (a.target === ap.target ? ' on' : ''), text: ap.name, onclick: function () {
            a.target = ap.target; path.value = ap.target;
            labelIn.value = ap.name; b.label = ap.name;
            fill(); refreshPreview(); grabAppIcon(a.target);
          } }));
        });
        if (!n) list.appendChild(h('div', { class: 'empty', text: appsCache ? 'No match' : 'Loading…' }));
      }
      search.addEventListener('input', fill);
      add(actionBox, [search, h('div', { style: 'height:8px' }), list, h('div', { style: 'height:10px' }), path, h('div', { style: 'height:8px' }), args,
        h('div', { class: 'chips', style: 'margin-top:8px' }, h('button', { class: 'btn small', text: 'Use this app\'s icon', onclick: function () { grabAppIcon(a.target); } }))]);
      if (appsCache) fill();
      else api('GET', 'apps', null, 40000).then(function (r) { appsCache = r.apps; fill(); }, function (e) { list.innerHTML = ''; list.appendChild(h('div', { class: 'empty', text: e.message })); });
    }
    function buildSound(a) {
      var list = h('div', { class: 'list' }, h('div', { class: 'empty', text: 'Loading sounds from the PC…' }));
      function fill(snds) {
        list.innerHTML = '';
        snds.forEach(function (sd) {
          list.appendChild(h('div', { translate: 'no', class: 'it' + (a.file === sd.file ? ' on' : ''), onclick: function () {
            a.file = sd.file;
            if (!labelIn.value || isNew) { labelIn.value = sd.name; b.label = sd.name; }
            fill(snds); refreshPreview();
            api('POST', 'sounds/play', { file: sd.file }).then(null, function (e) { toast(e.message, true); });
          } }, h('span', { text: sd.name }), h('span', { class: 'meta', text: sd.file })));
        });
        if (!snds.length) list.appendChild(h('div', { class: 'empty', text: 'No sounds yet: add some in the mixer.' }));
      }
      add(actionBox, [list, h('div', { class: 'chips', style: 'margin-top:8px' },
        h('button', { class: 'btn small', html: tdSvg('sliders') + 'Mixer & sounds', onclick: openMixer })),
        h('div', { class: 'note', text: 'Tapping a sound here plays it. Sounds go to your speakers and, while TapDeck Mic is on, to Discord too.' })]);
      api('GET', 'mic').then(function (r) { fill(r.sounds || []); }, function (e) { list.innerHTML = ''; list.appendChild(h('div', { class: 'empty', text: e.message })); });
    }
    function buildMicPreset(a) {
      var holder = h('div', null, h('div', { class: 'empty', text: 'Loading mic presets…' }));
      add(actionBox, [holder, h('div', { class: 'note', text: 'Switches your mic\'s clean-up and effects to a preset saved in the mixer (My mic presets).' })]);
      api('GET', 'mic').then(function (r) {
        var ps = r.micPresets || [];
        holder.innerHTML = '';
        if (!ps.length) { add(holder, h('div', { class: 'empty', text: 'No mic presets yet: save one in the mixer first.' })); return; }
        function pick(id) {
          a.preset = id;
          var p = ps.filter(function (x) { return x.id === id; })[0];
          if (p && (!labelIn.value || isNew)) { labelIn.value = p.name; b.label = p.name; }
          if (p && p.emoji && (!b.icon || b.icon.type !== 'img')) b.icon = { type: 'emoji', value: p.emoji };
          refreshPreview(); buildIcon();
        }
        add(holder, row('Preset', named(select(ps.map(function (p) { return [p.id, (p.emoji ? p.emoji + '  ' : '') + p.name]; }), a.preset || ps[0].id, pick))));
        if (isNew || !a.preset) pick(a.preset || ps[0].id);
      }, function (e) { holder.innerHTML = ''; add(holder, h('div', { class: 'empty', text: e.message })); });
    }
    function buildDictate(a) {
      var holder = h('div', null, h('div', { class: 'empty', text: 'Loading voice typing…' }));
      var ABOUT = {
        toggle: null,
        listen: 'Click into a text box on the PC, tap this key and talk. It only stops when you tap it again (or at the longest time). It doesn\'t load the speech model: press a Load key first.',
        both: 'Loads the speech model, and unloads it when it\'s loaded. The key is lit while it\'s loaded, using the graphics card\'s memory. While you\'re dictating it does nothing, so no words are lost.',
        load: 'Loads the speech model so a Dictate key starts at once. It stays loaded, using the graphics card\'s memory, until you press an Unload key.',
        unload: 'Unloads the speech model and gives the graphics card its memory back. While you\'re dictating it does nothing, so no words are lost.'
      };
      var LOOK = { toggle: ['Dictate', 'mic'], listen: ['Dictate', 'mic'], load: ['Load voice', 'download'], unload: ['Unload voice', 'x'], both: ['Voice typing', 'download'] };
      function setDo(v) {
        var old = LOOK[a.both ? 'both' : a.do || 'toggle'], now = LOOK[v];
        delete a.both;
        if (v === 'toggle') delete a.do; else a.do = v;
        if (v === 'both') { a.do = 'load'; a.both = true; }
        if (v === 'listen') { a.live = true; a.maxSec = 600; }
        // the label and icon follow, unless they were changed by hand
        if (!labelIn.value || labelIn.value === old[0]) { labelIn.value = now[0]; b.label = now[0]; }
        if (!b.icon || (b.icon.type === 'svg' && b.icon.value === old[1])) b.icon = { type: 'svg', value: now[1] };
        buildAction(); refreshPreview(); buildIcon();
      }
      add(actionBox, row('This key', select([['toggle', 'Dictates (loads by itself)'], ['listen', 'Only listens: tap to start, tap to stop'],
        ['both', 'Loads and unloads the speech model'], ['load', 'Only loads the speech model'], ['unload', 'Only unloads the speech model']], a.both ? 'both' : a.do || 'toggle', setDo)));
      var speaks = a.do !== 'load' && a.do !== 'unload'; // the other two have no settings of their own
      add(actionBox, [holder, h('div', { class: 'note', text: ABOUT[a.both ? 'both' : a.do] || 'Click into a text box on the PC, tap this key and talk. Tap again when you\'re done (or just stop talking) and the words are typed where the cursor is. It listens with the PC\'s mic and runs Whisper on the PC itself: nothing goes online. "As I talk" types words a second or two behind you, but they can\'t be corrected once typed, so it\'s a little less accurate.' })]);
      var KEYS = ['live', 'autoStop', 'maxSec', 'after', 'language', 'prompt'];
      function saveShared(patch) {
        api('PUT', 'dictate', patch).then(function (r) { draw(r); }, function (e) { toast(e.message, true); });
      }
      function draw(r) {
        var st = r.settings, stat = r.status || {};
        // this key's own settings (saved with the key); a key made before they existed starts from the shared ones
        if (speaks) KEYS.forEach(function (k) { if (a[k] === undefined) a[k] = st[k]; });
        holder.innerHTML = '';
        if (!r.available) add(holder, h('div', { class: 'note', html: '<b>Voice typing isn\'t installed on the PC.</b> ' + (r.why || '') }));
        var size = '';
        r.models.forEach(function (m) { if (m.id === st.model) size = m.size; });
        var pIn = h('input', { type: 'text', value: a.prompt || '', placeholder: 'Names or words it should know (optional)', autocapitalize: 'off',
          oninput: function () { a.prompt = pIn.value; } });
        if (speaks) add(holder, [
          h('div', { class: 'note', html: '<b>This key</b> (saved with the key)' }),
          row('Typing', select([['end', 'When I stop (most accurate)'], ['live', 'As I talk (test)']], a.live ? 'live' : 'end',
            function (v) { a.live = v === 'live'; })),
          a.do === 'listen' ? null : row('Stops', select([['0', 'When I tap again'], ['1.5', 'After 1.5 s of quiet'], ['2', 'After 2 s of quiet'], ['3', 'After 3 s of quiet'],
            ['5', 'After 5 s of quiet'], ['8', 'After 8 s of quiet'], ['10', 'After 10 s of quiet'], ['15', 'After 15 s of quiet'], ['20', 'After 20 s of quiet'], ['30', 'After 30 s of quiet'], ['60', 'After 1 minute of quiet']], String(+a.autoStop), function (v) { a.autoStop = parseFloat(v); })),
          row('Longest', select([['120', '2 minutes'], ['300', '5 minutes'], ['600', '10 minutes'], ['1200', '20 minutes'], ['1800', '30 minutes']],
            String(+a.maxSec), function (v) { a.maxSec = parseFloat(v); })),
          row('Then type', select([['space', 'A space'], ['none', 'Nothing'], ['enter', 'Enter (sends a chat message)']], a.after, function (v) { a.after = v; })),
          row('Language', select([['en', 'English'], ['', 'Detect it'], ['de', 'German'], ['fr', 'French'], ['es', 'Spanish'], ['it', 'Italian'],
            ['nl', 'Dutch'], ['pl', 'Polish'], ['pt', 'Portuguese'], ['ja', 'Japanese']], a.language, function (v) { a.language = v; })),
          row('Expect', pIn)
        ]);
        add(holder, [
          h('div', { class: 'note', html: '<b>All voice typing</b> (keys and the Discord button share one model)' }),
          row('Model', select(r.models.map(function (m) { return [m.id, m.name]; }), st.model, function (v) { saveShared({ model: v }); })),
          row('Free memory', select([['0', 'Never (stays loaded)'], ['5', 'After 5 idle minutes'], ['10', 'After 10 idle minutes'], ['30', 'After 30 idle minutes'],
            ['60', 'After an hour idle']], String(+st.unloadMin), function (v) { saveShared({ unloadMin: parseFloat(v) }); })),
          h('div', { class: 'note', text: 'Once a Load key has loaded it, it stays until you unload it, whatever this says.' })
        ]);
        var eng = r.engine && r.engine.device ? ' on the ' + (r.engine.device === 'cuda' ? 'GPU' : 'CPU') : '';
        var what = stat.model === 'ready' ? 'Model loaded' + eng + '.' : stat.model === 'loading' ? (r.downloaded ? 'Loading the model…' : 'Downloading the model (' + size + ')…')
          : r.downloaded ? 'Model downloaded, loads on first use.' : 'Model not downloaded yet (' + size + ').';
        var line = h('div', { class: 'note', text: what + (stat.error ? ' ' + stat.error : '') });
        var btns = h('div', { class: 'chips', style: 'margin-top:8px' });
        if (r.available && stat.model !== 'ready' && stat.model !== 'loading') {
          btns.appendChild(h('button', { class: 'btn small', text: r.downloaded ? 'Load it now' : 'Download it now', onclick: function () {
            api('POST', 'dictate/prepare').then(function (x) { draw(x); poll2(); }, function (e) { toast(e.message, true); });
          } }));
        }
        if (stat.model === 'ready') {
          btns.appendChild(h('button', { class: 'btn small', text: 'Free its memory now', onclick: function () {
            api('POST', 'dictate/unload').then(draw, function (e) { toast(e.message, true); });
          } }));
        }
        add(holder, [line, btns]);
      }
      var p2 = null;
      function poll2() { // follow a download / load while the editor is open
        clearTimeout(p2);
        p2 = setTimeout(function () {
          if (!holder.parentNode || !document.body.contains(holder)) return;
          api('GET', 'dictate').then(function (r) { draw(r); if ((r.status || {}).model === 'loading') poll2(); });
        }, 1500);
      }
      api('GET', 'dictate').then(function (r) { draw(r); if ((r.status || {}).model === 'loading') poll2(); },
        function (e) { holder.innerHTML = ''; add(holder, h('div', { class: 'empty', text: e.message })); });
    }
    function buildVoice(a) {
      var holder = h('div', null, h('div', { class: 'empty', text: 'Loading voices…' }));
      add(actionBox, [holder, h('div', { class: 'note', text: 'Tapping the key switches to that voice; tapping it again goes back to your own voice. Tweak the voices in the mixer.' })]);
      api('GET', 'mic').then(function (r) {
        var vs = r.voices || [];
        function pick(id) {
          a.preset = id;
          var v = vs.filter(function (x) { return x.id === id; })[0];
          if (v && (!labelIn.value || isNew)) { labelIn.value = v.name; b.label = v.name; }
          if (v && (!b.icon || b.icon.type !== 'img')) b.icon = { type: 'emoji', value: v.emoji };
          refreshPreview(); buildIcon();
        }
        holder.innerHTML = '';
        add(holder, row('Voice', select(vs.map(function (v) { return [v.id, v.emoji + '  ' + v.name]; }), a.preset || 'deep', pick)));
        if (isNew) pick(a.preset || 'deep');
      }, function (e) { holder.innerHTML = ''; add(holder, h('div', { class: 'empty', text: e.message })); });
    }
    function grabAppIcon(target) {
      if (!target) return;
      api('POST', 'appicon', { target: target }, 20000).then(function (r) { setIcon({ type: 'img', value: r.url }); },
        function () { toast('No icon found for that', true); });
    }
    function buildMacro(a) {
      if (!Array.isArray(a.steps)) a.steps = [];
      var listEl = h('div'), addBox = h('div');
      var STEP_TYPES = [
        ['builtin', 'PC action'], ['hotkey', 'Keyboard shortcut'], ['delay', 'Wait (delay)'],
        ['launch', 'Open app / file'], ['url', 'Open website'], ['ha', 'Home Assistant'],
        ['command', 'PowerShell'], ['sound', 'Play sound'], ['voice', 'Voice preset'],
        ['micpreset', 'Mic preset'], ['page', 'Go to page']
      ];
      function stepLabel(st) {
        if (!st) return '';
        if (st.type === 'delay') return 'Wait ' + (st.ms || 0) + ' ms';
        if (st.type === 'builtin') {
          var d = BUILTINS.filter(function (x) { return x[0] === st.name; })[0];
          return 'PC: ' + (d ? d[1] : st.name);
        }
        if (st.type === 'hotkey') return 'Hotkey: ' + (st.keys || '');
        if (st.type === 'launch') return 'Open: ' + (st.target || '');
        if (st.type === 'url') return 'URL: ' + (st.url || '');
        if (st.type === 'ha') return 'HA: ' + (st.entity || '') + ' (' + (st.service || 'toggle') + ')';
        if (st.type === 'command') return 'PS: ' + String(st.cmd || '').slice(0, 42);
        if (st.type === 'sound') return 'Sound: ' + (st.file || '');
        if (st.type === 'voice') return 'Voice: ' + (st.preset || 'off');
        if (st.type === 'micpreset') return 'Mic preset: ' + (st.preset || '');
        if (st.type === 'page') {
          var pg = cfg.pages.filter(function (p) { return p.id === st.page; })[0];
          return 'Go to page: ' + (pg ? pg.name : st.page);
        }
        return st.type;
      }
      function drawSteps() {
        listEl.innerHTML = '';
        if (!a.steps.length) {
          listEl.appendChild(h('div', { class: 'note', text: 'No steps yet. Add actions below — they run in order on one tap.' }));
          return;
        }
        a.steps.forEach(function (st, idx) {
          function mv(d) {
            var j = idx + d;
            if (j < 0 || j >= a.steps.length) return;
            var tmp = a.steps[idx]; a.steps[idx] = a.steps[j]; a.steps[j] = tmp;
            drawSteps();
          }
          add(listEl, h('div', { class: 'mac-step' },
            h('span', { class: 'grow', translate: 'no', text: (idx + 1) + '. ' + stepLabel(st) }),
            h('button', { class: 'btn', text: '↑', disabled: idx === 0, onclick: function () { mv(-1); } }),
            h('button', { class: 'btn', text: '↓', disabled: idx === a.steps.length - 1, onclick: function () { mv(1); } }),
            h('button', { class: 'btn danger', text: '×', onclick: function () { a.steps.splice(idx, 1); drawSteps(); } })));
        });
      }
      var curType = 'builtin', curStep = { type: 'builtin', name: 'play_pause' };
      function drawAdder() {
        addBox.innerHTML = '';
        var fields = h('div', { style: 'margin-top:8px' });
        var sel = select(STEP_TYPES, curType, function (v) {
          curType = v;
          if (v === 'builtin') curStep = { type: 'builtin', name: 'play_pause' };
          else if (v === 'delay') curStep = { type: 'delay', ms: 500 };
          else if (v === 'hotkey') curStep = { type: 'hotkey', keys: '' };
          else if (v === 'launch') curStep = { type: 'launch', target: '' };
          else if (v === 'url') curStep = { type: 'url', url: '' };
          else if (v === 'ha') curStep = { type: 'ha', entity: '', service: 'toggle' };
          else if (v === 'command') curStep = { type: 'command', cmd: '' };
          else if (v === 'sound') curStep = { type: 'sound', file: '' };
          else if (v === 'voice') curStep = { type: 'voice', preset: 'off' };
          else if (v === 'micpreset') curStep = { type: 'micpreset', preset: '' };
          else if (v === 'page') curStep = { type: 'page', page: cfg.pages[0].id };
          drawAdder();
        });
        if (curType === 'builtin') {
          var bl = BUILTINS.filter(function (x) {
            return (vramReady || x[0].indexOf('vram_') !== 0) &&
              ['taskdeck_manager', 'app_mixer', 'clipboard_sharer', 'screen_ocr'].indexOf(x[0]) < 0;
          });
          add(fields, select(bl.map(function (x) { return [x[0], x[1]]; }), curStep.name, function (v) { curStep.name = v; }));
        } else if (curType === 'delay') {
          add(fields, select([['200', '0.2 seconds'], ['500', '0.5 seconds'], ['1000', '1 second'], ['2000', '2 seconds'], ['3000', '3 seconds'], ['5000', '5 seconds']],
            String(curStep.ms || 500), function (v) { curStep.ms = +v; }));
        } else if (curType === 'hotkey') {
          var ki = h('input', { type: 'text', placeholder: 'e.g. ctrl+shift+m', autocapitalize: 'off', oninput: function () { curStep.keys = ki.value.trim(); } });
          add(fields, ki);
        } else if (curType === 'launch') {
          var li = h('input', { type: 'text', placeholder: 'App path or shell:AppsFolder\\…', oninput: function () { curStep.target = li.value.trim(); } });
          add(fields, li);
        } else if (curType === 'url') {
          var ui = h('input', { type: 'url', placeholder: 'https://…', autocapitalize: 'off', oninput: function () { curStep.url = ui.value.trim(); } });
          add(fields, ui);
        } else if (curType === 'ha') {
          var ei = h('input', { type: 'text', placeholder: 'Entity ID (e.g. light.desk_lamp)', autocapitalize: 'off', oninput: function () { curStep.entity = ei.value.trim(); } });
          var si = select([['toggle', 'Toggle'], ['turn_on', 'Turn on'], ['turn_off', 'Turn off'], ['press', 'Press']], curStep.service, function (v) { curStep.service = v; });
          add(fields, [ei, h('div', { style: 'height:6px' }), si]);
        } else if (curType === 'command') {
          var ci = h('input', { type: 'text', placeholder: 'PowerShell command', oninput: function () { curStep.cmd = ci.value; } });
          add(fields, ci);
        } else if (curType === 'sound') {
          var sBox = h('div', { class: 'note', text: 'Loading sounds…' });
          add(fields, sBox);
          api('GET', 'mic').then(function (r) {
            sBox.innerHTML = '';
            var list = (r && r.sounds) || [];
            if (!list.length) { sBox.textContent = 'No sounds in mixer yet'; return; }
            if (!curStep.file) curStep.file = list[0].file;
            add(sBox, select(list.map(function (s) { return [s.file, s.name]; }), curStep.file, function (v) { curStep.file = v; }));
          }, function () { sBox.textContent = 'Could not load sounds'; });
        } else if (curType === 'voice') {
          var vBox = h('div', { class: 'note', text: 'Loading voices…' });
          add(fields, vBox);
          api('GET', 'mic').then(function (r) {
            vBox.innerHTML = '';
            var opts = [['off', 'Normal voice']].concat(((r && r.voices) || []).map(function (v) { return [v.id, v.name]; }));
            add(vBox, select(opts, curStep.preset || 'off', function (v) { curStep.preset = v; }));
          }, function () { vBox.textContent = 'Could not load voices'; });
        } else if (curType === 'micpreset') {
          var mBox = h('div', { class: 'note', text: 'Loading mic presets…' });
          add(fields, mBox);
          api('GET', 'mic').then(function (r) {
            mBox.innerHTML = '';
            var list = (r && r.micPresets) || [];
            if (!list.length) { mBox.textContent = 'No mic presets saved yet'; return; }
            if (!curStep.preset) curStep.preset = list[0].id;
            add(mBox, select(list.map(function (x) { return [x.id, x.name]; }), curStep.preset, function (v) { curStep.preset = v; }));
          }, function () { mBox.textContent = 'Could not load presets'; });
        } else if (curType === 'page') {
          add(fields, select(cfg.pages.map(function (p) { return [p.id, p.name]; }), curStep.page, function (v) { curStep.page = v; }));
        }
        add(addBox, [
          row('Add step', sel),
          fields,
          h('div', { style: 'margin-top:8px' }, h('button', { class: 'btn small primary', style: 'margin-left:0', html: tdSvg('plus') + 'Add to macro', onclick: function () {
            if (a.steps.length >= 20) { toast('Macros can have at most 20 steps', true); return; }
            if (curStep.type === 'hotkey' && !curStep.keys) { toast('Enter hotkey first', true); return; }
            if (curStep.type === 'launch' && !curStep.target) { toast('Enter app or path first', true); return; }
            if (curStep.type === 'url' && !curStep.url) { toast('Enter address first', true); return; }
            if (curStep.type === 'ha' && !curStep.entity) { toast('Enter entity ID first', true); return; }
            if (curStep.type === 'command' && !curStep.cmd) { toast('Enter command first', true); return; }
            if (curStep.type === 'sound' && !curStep.file) { toast('Pick a sound first', true); return; }
            if (curStep.type === 'micpreset' && !curStep.preset) { toast('Pick a mic preset first', true); return; }
            a.steps.push(clone(curStep));
            drawSteps();
          } }))
        ]);
      }
      drawSteps(); drawAdder();
      add(actionBox, [listEl, h('div', { style: 'height:10px;border-top:1px solid rgba(20,30,45,.08);margin-top:8px' }), addBox]);
    }

    function buildHa(a) {
      var svcSel = select([['toggle', 'Toggle'], ['turn_on', 'Turn on'], ['turn_off', 'Turn off'], ['press', 'Press (buttons)'],
        ['open_cover', 'Open (covers)'], ['close_cover', 'Close (covers)'], ['info', 'Show info (sensors, bins, energy…)']], a.service || 'toggle', function (v) { a.service = v; refreshPreview(); });
      if (!haReady) {
        add(actionBox, h('div', { class: 'note', html: '<b>Home Assistant isn\'t connected yet.</b> Add the address and a long-lived token in Settings first.' }));
      }
      var search = h('input', { type: 'text', placeholder: 'Search entities…', autocapitalize: 'off', autocorrect: 'off' });
      var list = h('div', { class: 'list' }, h('div', { class: 'empty', text: 'Loading entities…' }));
      var cur = h('div', { class: 'note', text: a.entity ? 'Selected: ' + a.entity : 'Pick an entity below.' });
      function fill() {
        var q = search.value.toLowerCase(), n = 0;
        list.innerHTML = '';
        (haCache || []).forEach(function (e) {
          if (n >= 120 || (q && (e.name + ' ' + e.id).toLowerCase().indexOf(q) < 0)) return;
          n++;
          list.appendChild(h('div', { translate: 'no', class: 'it' + (a.entity === e.id ? ' on' : ''), onclick: function () {
            a.entity = e.id; cur.textContent = 'Selected: ' + e.id;
            var dom = e.id.split('.')[0];
            var info = INFO_DOMAINS.indexOf(dom) >= 0;
            if (dom === 'button' || dom === 'input_button') { a.service = 'press'; svcSel.value = 'press'; }
            else if (info) { a.service = 'info'; svcSel.value = 'info'; }
            else if (a.service === 'press' || a.service === 'info') { a.service = 'toggle'; svcSel.value = 'toggle'; }
            labelIn.value = dom === 'calendar' && e.msg ? e.msg : e.name; b.label = labelIn.value;
            var ic = { light: 'bulb', switch: 'power', fan: 'fan', cover: 'curtain', button: 'power', input_boolean: 'power', script: 'bolt',
              scene: 'star', media_player: 'tv', lock: 'lock', climate: 'thermo', vacuum: 'home', weather: 'cloud', sun: 'sun',
              person: 'home', device_tracker: 'home', calendar: 'star', todo: 'check' }[dom] || (info ? 'pulse' : '');
            var txt = e.id.split('.')[1] + ' ' + e.name;
            if (/(^|[^a-z])bins?([^a-z]|$)|waste|recycl|refuse|rubbish|garbage/i.test(txt)) ic = 'trash';
            else if (info && (/energy|power|monetary/.test(e.dc || '') || /kwh|wh$|^w$/i.test(e.unit || '') || /energy|tariff|electric/i.test(txt))) ic = 'bolt';
            else if (info && (e.dc === 'temperature' || /°/.test(e.unit || ''))) ic = 'thermo';
            if (ic && (!b.icon || b.icon.type === 'svg')) b.icon = { type: 'svg', value: /light|lamp/i.test(e.name) && dom === 'switch' ? 'bulb' : ic };
            if (dom === 'light' || /light|lamp/i.test(e.name)) b.glow = b.glow || '#ffb547';
            fill(); refreshPreview(); buildIcon();
          } }, h('span', { text: e.name }), h('span', { class: 'meta', text: e.id + ' · ' + e.state + (e.unit ? ' ' + e.unit : '') })));
        });
        if (!n) list.appendChild(h('div', { class: 'empty', text: haCache ? 'No match' : 'Loading…' }));
      }
      search.addEventListener('input', fill);
      add(actionBox, [row('Service', svcSel), cur, search, h('div', { style: 'height:8px' }), list]);
      if (haCache) fill();
      else api('GET', 'ha/entities', null, 15000).then(function (r) {
        if (!r.ok) { list.innerHTML = ''; list.appendChild(h('div', { class: 'empty', text: r.error })); return; }
        haCache = r.entities; fill();
      }, function (e) { list.innerHTML = ''; list.appendChild(h('div', { class: 'empty', text: e.message })); });
    }

    // ---- icon
    function buildIcon() {
      iconBox.innerHTML = '';
      var ic = b.icon || { type: 'none' };
      var tab = ic.type === 'img' ? 'img' : ic.type === 'emoji' ? 'emoji' : ic.type === 'none' ? 'none' : 'svg';
      var area = h('div', { style: 'margin-top:10px' });
      add(iconBox, [seg([['svg', 'Symbols'], ['emoji', 'Emoji'], ['img', 'Picture'], ['none', 'None']], tab, function (v) { tab = v; fillArea(); }), area]);
      function fillArea() {
        area.innerHTML = '';
        if (tab === 'svg') {
          var g = h('div', { class: 'icongrid' });
          Object.keys(TD_ICONS).forEach(function (name) {
            if (TD_UI_ONLY.indexOf(name) >= 0) return;
            g.appendChild(h('div', { class: 'ig' + (ic.type === 'svg' && ic.value === name ? ' on' : ''), html: tdSvg(name), onclick: function () { setIcon({ type: 'svg', value: name }); } }));
          });
          add(area, g);
        } else if (tab === 'emoji') {
          var e = h('input', { type: 'text', value: ic.type === 'emoji' ? ic.value : '', placeholder: 'Tap here, then the 🌐/😀 key', oninput: function () {
            var v = e.value.trim();
            if (v) { b.icon = { type: 'emoji', value: wholeEmoji(v) }; refreshPreview(); }
          } });
          add(area, e);
        } else if (tab === 'img') {
          var file = h('input', { type: 'file', accept: 'image/*', onchange: function () { if (file.files[0]) uploadPicture(file.files[0], setIcon); } });
          add(area, [h('div', { class: 'chips' },
            h('label', { class: 'btn small upload', style: 'margin-left:0' }, 'Choose a photo…', file),
            b.action.type === 'launch' ? h('button', { class: 'btn small', text: 'App icon', onclick: function () { grabAppIcon(b.action.target); } }) : null),
          h('div', { class: 'note', text: 'Square images look best. They\'re resized to 192 px and stored on the PC.' })]);
        } else {
          b.icon = { type: 'none' }; refreshPreview();
        }
      }
      fillArea();
    }

    // ---- colour
    function buildColor() {
      var box = h('div');
      var sw = h('div', { class: 'swatches' });
      var aIn = h('input', { type: 'color', value: b.color ? b.color.a : '#cccccc' });
      var bIn = h('input', { type: 'color', value: b.color ? b.color.b : '#888888' });
      function pick(c) { b.color = c; refreshPreview(); draw(); }
      function draw() {
        sw.innerHTML = '';
        sw.appendChild(h('div', { class: 'sw' + (!b.color ? ' on' : ''), text: 'Theme', onclick: function () { pick(null); } }));
        KEY_COLORS.forEach(function (k) {
          var on = b.color && b.color.a === k[1] && b.color.b === k[2];
          sw.appendChild(h('div', { class: 'sw' + (on ? ' on' : ''), title: k[0], style: 'background:linear-gradient(180deg,' + k[1] + ',' + k[2] + ')',
            onclick: function () { aIn.value = k[1]; bIn.value = k[2]; pick({ a: k[1], b: k[2] }); } }));
        });
      }
      function custom() { if (validHex(aIn.value) && validHex(bIn.value)) pick({ a: aIn.value, b: bIn.value }); }
      aIn.addEventListener('change', custom); aIn.addEventListener('input', custom);
      bIn.addEventListener('change', custom); bIn.addEventListener('input', custom);
      draw();
      var gl = h('div', { class: 'swatches' });
      function drawGlow() {
        gl.innerHTML = '';
        GLOWS.forEach(function (g) {
          gl.appendChild(h('div', { class: 'sw' + ((b.glow || '') === g ? ' on' : ''), text: g ? '' : 'Accent', style: g ? 'background:' + g : '',
            onclick: function () { b.glow = g || undefined; drawGlow(); refreshPreview(); } }));
        });
      }
      drawGlow();
      add(box, [sw, h('div', { class: 'row' }, h('label', { text: 'Custom (top/bottom)' }),
        h('div', { class: 'grow', style: 'display:flex' }, aIn, h('span', { style: 'width:10px' }), bIn)),
        h('div', { class: 'note', text: 'Custom takes #rrggbb.' }), h('h3', { text: 'Glow when on', style: 'font-size:12px;text-transform:uppercase;letter-spacing:.8px;color:rgba(30,40,50,.55);margin:14px 0 8px' }), gl]);
      return box;
    }

    buildAction(); buildIcon(); refreshPreview();
    var body = [
      prevWrap,
      sec('Label', labelIn),
      sec('What it does', actionBox),
      sec('Icon', iconBox),
      sec('Colour', buildColor()),
      sec('Small text under the label', select(LIVE, b.live || 'auto', function (v) { b.live = v; refreshPreview(); }))
    ];
    var foot = [
      !isNew ? h('button', { class: 'btn danger', style: 'margin-left:0', html: tdSvg('trash') + 'Delete', onclick: function () {
        cfg.pages[pi].buttons[i] = null; save(); closeSheet(); render();
      } }) : null,
      !isNew ? h('button', { class: 'btn', html: tdSvg('move') + 'Move', onclick: function () { startMove(pi, i); } }) : null,
      h('span', { class: 'sp' }),
      h('button', { class: 'btn', text: 'Test', onclick: function () {
        if (b.action.type === 'screensaver') { closeSheet(); openSaver(b.action.scene || ''); return; }
        if (b.action.type === 'builtin' && b.action.name === 'taskdeck_manager') { closeSheet(); openTaskDeck(); return; }
        if (b.action.type === 'builtin' && b.action.name === 'app_mixer') { closeSheet(); openAppMixer(); return; }
        if (b.action.type === 'builtin' && b.action.name === 'clipboard_sharer') { closeSheet(); openClipboard(); return; }
        if (b.action.type === 'builtin' && b.action.name === 'screen_ocr') { closeSheet(); openOcr(); return; }
        if (b.action.type === 'stream') { toast('Save the key, then tap it to see the camera'); return; }
        if (b.action.type === 'page' || b.action.type === 'none') return;
        api('POST', 'run', { action: dictAct(b.action) }, 200000).then(function (r) { toast(r.ok ? (r.msg || 'Done') : r.error, !r.ok); }, function (e) { toast(e.message, true); });
      } }),
      h('button', { class: 'btn primary', html: tdSvg('check') + 'Save', onclick: function () {
        if (b.action.type === 'ha' && !b.action.entity) { toast('Pick an entity first', true); return; }
        if (b.action.type === 'launch' && !b.action.target) { toast('Pick an app or enter a path', true); return; }
        if (b.action.type === 'stream' && !/^rtsps?:\/\/[^\s\/]+/i.test(b.action.url || '')) { toast('Enter an address that starts with rtsp://', true); return; }
        if (b.action.type === 'stream' && b.action.folder && !/^([a-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/i.test(b.action.folder)) { toast('The recording folder needs a full path, such as D:\\Recordings', true); return; }
        if (b.action.type === 'stream' && !b.id) b.id = uid();
        if (b.action.type === 'macro' && (!Array.isArray(b.action.steps) || !b.action.steps.length)) { toast('Add at least one step to the macro', true); return; }
        cfg.pages[pi].buttons[i] = b; save(); closeSheet(); render();
      } })
    ];
    openSheet(isNew ? 'New key' : 'Edit key', body, foot);
  }
  // About four emoji (or eight letters). One emoji can be many characters joined up, such as a family or a flag,
  // and cutting in the middle changes it.
  function wholeEmoji(s) {
    var parts = [], joined = false, flag = false;
    for (var i = 0; i < s.length; i++) {
      var cp = s.codePointAt(i), ch = String.fromCodePoint(cp), reg = cp >= 0x1F1E6 && cp <= 0x1F1FF;
      var more = joined || cp === 0x200D || cp === 0xFE0F || cp === 0x20E3 || (cp >= 0x1F3FB && cp <= 0x1F3FF) || (cp >= 0xE0020 && cp <= 0xE007F) || (reg && flag);
      if (more && parts.length) parts[parts.length - 1] += ch; else parts.push(ch);
      flag = reg && !flag; joined = cp === 0x200D;
      i += ch.length - 1;
    }
    var out = '', room = 8;
    for (var k = 0; k < parts.length; k++) {
      room -= Math.min(2, parts[k].length);
      if (room < 0) break;
      out += parts[k];
    }
    return out;
  }
  function uploadPicture(file, done) {
    var rd = new FileReader();
    rd.onload = function () {
      var img = new Image();
      img.onload = function () {
        var S = 192, cv = document.createElement('canvas');
        cv.width = S; cv.height = S;
        var ctx = cv.getContext('2d'), s = Math.min(img.width, img.height);
        ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, S, S);
        api('POST', 'icon', { data: cv.toDataURL('image/png') }, 30000).then(function (r) { done({ type: 'img', value: r.url }); },
          function (e) { toast(e.message, true); });
      };
      img.onerror = function () { toast("Couldn't read that picture", true); };
      img.src = rd.result;
    };
    rd.readAsDataURL(file);
  }

  // ------------------------------------------------------------------ settings
  function openSettings() {
    if (MODE === 'ha') { toast('Settings need the PC', true); return; }
    var t = cfg.theme;
    t.custom = t.custom || { c1: '#dfe3e8', c2: '#9aa3ad', c3: '#5d6670', angle: 160 };
    function changed() { applyTheme(); save(); }
    var themes = h('div', { class: 'themes' });
    function drawThemes() {
      themes.innerHTML = '';
      Object.keys(PRESETS).forEach(function (k) {
        var p = PRESETS[k], c = t.custom;
        var bg = k === 'custom' ? 'linear-gradient(' + c.angle + 'deg,' + c.c1 + ',' + c.c2 + ',' + c.c3 + ')' : p.bg;
        var dark = k === 'custom' ? (lum(c.c1) + lum(c.c2) + lum(c.c3)) / 3 < 0.5 : p.dark;
        themes.appendChild(h('div', { class: 'th' + (t.preset === k ? ' on' : ''), style: 'background:' + bg, onclick: function () {
          t.preset = k;
          if (p.accent && k !== 'custom') t.accent = p.accent;
          drawThemes(); drawAccents(); changed(); customBox.style.display = k === 'custom' ? '' : 'none';
        } }, h('i', { style: 'left:10px;background:linear-gradient(180deg,' + (p.ka || '#fff') + ',' + (p.kb || '#ccc') + ')' }),
          h('i', { style: 'left:38px;background:linear-gradient(180deg,' + (p.ka || '#fff') + ',' + (p.kb || '#ccc') + ')' }),
          h('span', { text: p.name, style: 'color:' + (dark ? '#fff' : '#1f2933') })));
      });
    }
    drawThemes();
    function colorIn(key) {
      var i = h('input', { type: 'color', value: t.custom[key] });
      function ch() { if (validHex(i.value)) { t.custom[key] = i.value; drawThemes(); changed(); } }
      i.addEventListener('change', ch); i.addEventListener('input', ch);
      return i;
    }
    var angle = h('input', { type: 'range', min: 0, max: 360, step: 5, value: t.custom.angle, oninput: function () { t.custom.angle = +angle.value; drawThemes(); applyTheme(); }, onchange: function () { save(); } });
    var customBox = h('div', { style: t.preset === 'custom' ? '' : 'display:none' },
      h('div', { class: 'row' }, h('label', { text: 'Colours' }), h('div', { class: 'grow', style: 'display:flex' }, colorIn('c1'), h('span', { style: 'width:10px' }), colorIn('c2'), h('span', { style: 'width:10px' }), colorIn('c3'))),
      row('Angle', angle), h('div', { class: 'note', text: 'Top-left, middle and bottom-right of the background, as #rrggbb.' }));
    var accents = h('div', { class: 'swatches' });
    function drawAccents() {
      accents.innerHTML = '';
      ACCENTS.forEach(function (c) {
        accents.appendChild(h('div', { class: 'sw' + (t.accent === c ? ' on' : ''), style: 'background:' + c, onclick: function () { t.accent = c; drawAccents(); changed(); } }));
      });
    }
    drawAccents();
    function num(opts, key) { return select(opts.map(function (n) { return [String(n), String(n)]; }), String(t[key]), function (v) { t[key] = +v; save(); render(); }); }

    // home assistant
    var haUrl = h('input', { type: 'url', placeholder: 'http://homeassistant.local:8123', autocapitalize: 'off', autocorrect: 'off' });
    var haTok = h('input', { type: 'password', placeholder: 'Paste a long-lived access token', autocapitalize: 'off', autocorrect: 'off' });
    var haNote = h('div', { class: 'note', text: '' });
    var statsSel = h('div');
    var aidaNote = h('div', { class: 'note' });
    var srvInfo = h('div', { class: 'kv' });
    var pwBox = h('div');
    var pwState = { on: false, local: false };
    function drawPwBox() {
      pwBox.innerHTML = '';
      if (MODE === 'ha') {
        add(pwBox, h('div', { class: 'note', text: 'Password settings need the PC on.' }));
        return;
      }
      var curIn = h('input', { type: 'password', placeholder: 'Current password', autocomplete: 'current-password' });
      var newIn = h('input', { type: 'password', placeholder: 'New password', autocomplete: 'new-password' });
      var repIn = h('input', { type: 'password', placeholder: 'Confirm new password', autocomplete: 'new-password' });
      function savePw() {
        var pw = newIn.value;
        if (!pw) { toast('Enter a password', true); newIn.focus(); return; }
        if (pw !== repIn.value) { toast('Passwords don\'t match', true); repIn.focus(); return; }
        api('POST', 'auth/password', { password: pw, current: curIn.value }).then(function (r) {
          if (!r.ok) { toast(r.error || 'Failed', true); return; }
          if (window.TD_AUTH && r.token) TD_AUTH.save(r.token, true);
          pwState.on = !!r.hasPassword;
          toast(r.msg || 'Password saved');
          drawPwBox();
        }, function (e) { toast(e.message, true); });
      }
      function removePw() {
        if (!confirm('Remove the TapDeck password? Any device on your allowed networks will be able to connect without one.')) return;
        api('POST', 'auth/password', { password: '', current: curIn.value }).then(function (r) {
          if (!r.ok) { toast(r.error || 'Failed', true); return; }
          if (window.TD_AUTH) TD_AUTH.clear();
          pwState.on = false;
          toast(r.msg || 'Password removed');
          drawPwBox();
        }, function (e) { toast(e.message, true); });
      }
      add(pwBox, [
        h('div', { class: 'note', style: 'margin-top:0', text: pwState.on
          ? 'Password lock is on. Devices remember it in a cookie once unlocked; this PC (localhost) never needs it.'
          : 'No password set. Add one so other devices on your network need a password to open TapDeck.' }),
        (pwState.on && !pwState.local) ? row('Current', curIn) : null,
        row(pwState.on ? 'New password' : 'Password', newIn),
        row('Confirm', repIn),
        h('div', { class: 'chips', style: 'margin-top:8px' },
          h('button', { class: 'btn primary', style: 'margin-left:0', text: pwState.on ? 'Change password' : 'Set password', onclick: savePw }),
          pwState.on ? h('button', { class: 'btn danger', text: 'Remove password', onclick: removePw }) : null,
          pwState.on ? h('button', { class: 'btn', text: 'Sign out all devices', onclick: function () {
            api('POST', 'auth/signout-all').then(function (r) {
              if (window.TD_AUTH && r.token) TD_AUTH.save(r.token, true);
              toast(r.msg || 'Signed out all devices', !r.ok);
            }, function (e) { toast(e.message, true); });
          } }) : null,
          (pwState.on && !pwState.local) ? h('button', { class: 'btn', text: 'Lock this device', onclick: function () {
            api('POST', 'auth/logout').then(function () {
              if (window.TD_AUTH) TD_AUTH.clear();
              location.reload();
            }, function () {
              if (window.TD_AUTH) TD_AUTH.clear();
              location.reload();
            });
          } }) : null)
      ]);
    }
    drawPwBox();
    api('GET', 'settings').then(function (s) {
      haUrl.value = s.haUrl || '';
      haNote.textContent = s.haToken ? 'A token is saved on the PC. Paste a new one only to replace it.' : 'No token yet. In Home Assistant: your profile > Security > Long-lived access tokens > Create token.';
      add(statsSel, seg([['auto', 'AIDA64 if on, else built-in'], ['builtin', 'Built-in only']], s.statsSource, function (v) {
        api('PUT', 'settings', { statsSource: v }).then(function () { toast('Saved'); });
      }));
      aidaNote.textContent = s.aida.source ? 'AIDA64 is sharing ' + s.aida.items + ' sensor values (' + s.aida.source + ').' :
        'AIDA64 isn\'t sharing values yet, so the deck reads the PC directly (only while it\'s open). To use AIDA: Preferences > Hardware Monitoring > External Applications > Enable shared memory, and tick the CPU, memory and GPU utilisation items.';
      srvInfo.innerHTML = 'Address: <b>' + location.host + '</b> · Port ' + s.port + '<br>Allowed networks: ' + s.allow.join(', ');
      pwState = { on: !!s.hasPassword, local: !!s.isLocal };
      drawPwBox();
    }, function (e) { haNote.textContent = e.message; });
    function saveHa() {
      var body = { haUrl: haUrl.value.trim() };
      if (haTok.value.trim()) body.haToken = haTok.value.trim();
      api('PUT', 'settings', body, 15000).then(function (r) {
        toast(r.msg || (r.ok ? 'Saved' : r.error), !r.ok);
        if (r.ok) { haCache = null; haTok.value = ''; pollSoon(10); }
        haReady = !!r.ha;
        if (r.ha) haNote.textContent = 'A token is saved on the PC.';
      }, function (e) { toast(e.message, true); });
    }

    // stats bar: order, which items, where
    var statsBox = h('div');
    function drawStatsBox() {
      statsBox.innerHTML = '';
      var list = statList(t);
      list.forEach(function (x, i) {
        var name = STAT_DEFS.filter(function (d) { return d[0] === x.id; })[0][1];
        function move(dir) {
          var j = i + dir;
          if (j < 0 || j >= list.length) return;
          var tmp = list[i]; list[i] = list[j]; list[j] = tmp;
          t.stats = list; changed(); renderStats(); drawStatsBox();
        }
        add(statsBox, h('div', { class: 'pagerow' },
          h('span', { style: 'flex:1;font-size:15px', text: name }),
          h('div', { style: 'width:150px' }, seg([['1', 'Show'], ['0', 'Hide']], x.on ? '1' : '0', function (v) {
            x.on = v === '1'; t.stats = list; changed(); renderStats();
          })),
          h('button', { class: 'btn icon', html: tdSvg('up'), 'aria-label': 'Move up', disabled: i === 0, onclick: function () { move(-1); } }),
          h('button', { class: 'btn icon', html: tdSvg('down'), 'aria-label': 'Move down', disabled: i === list.length - 1, onclick: function () { move(1); } })));
      });
    }
    drawStatsBox();

    // Special days: pick the ones that open by themselves, show one now, and the list of birthdays
    var dayBox = h('div'), bdayBox = h('div'), bdayShow = h('div', { class: 'chips' });
    function dayPrefs() {
      if (!cfg.days || typeof cfg.days !== 'object') cfg.days = {};
      if (!Array.isArray(cfg.days.on)) cfg.days.on = [];
      if (!cfg.days.names) cfg.days.names = {};
      if (cfg.days.country === undefined) cfg.days.country = TD_DAYS.guess();
      return cfg.days;
    }
    function drawDays() {
      var now = new Date(), P = cfg.days || {}, place = P.country === undefined ? TD_DAYS.guess() : P.country;
      dayBox.innerHTML = '';
      function show(id) { return h('button', { class: 'btn small', text: 'Show', onclick: function () { closeSheet(); maybeAutoFs(); if (id) openDay(id); else openSaver(''); } }); }
      add(dayBox, h('div', { class: 'dayrow' }, h('div', { class: 'grow' }, h('b', { text: 'Christmas' }), h('span', { text: 'A tree button in the top bar, 1 to 26 December' })), show('')));
      TD_DAYS.list.forEach(function (d) {
        var on = TD_DAYS.chosen(P, d.id), w = TD_DAYS.next(d.id, now, place), nm;
        add(dayBox, h('div', { class: 'dayrow' },
          h('div', { class: 'grow' }, h('b', { text: d.name }), h('span', { text: w.getDate() + ' ' + MONTHS[w.getMonth()] + ' ' + w.getFullYear() + (d.note ? '. ' + d.note : '') })),
          h('div', { class: 'onoff' }, seg([['1', 'On'], ['0', 'Off']], on ? '1' : '0', function (v) {
            var p = dayPrefs();
            p.on = p.on.filter(function (x) { return x !== d.id; });
            if (v === '1') p.on.push(d.id);
            save(); syncDays(true); drawDays();
          })), show(d.id)));
        if (!on || !d.card) return;
        nm = h('input', { type: 'text', value: (P.names || {})[d.id] || '', placeholder: 'Name on the card, such as ' + d.card, maxlength: 40, onchange: function () {
          dayPrefs().names[d.id] = nm.value.trim(); save();
        } });
        add(dayBox, h('div', { class: 'daymore' }, nm));
      });
      if (TD_DAYS.chosen(P, 'mother') || TD_DAYS.chosen(P, 'father')) add(dayBox, row('Country', select(TD_DAYS.countries, place, function (v) { dayPrefs().country = v; save(); syncDays(true); drawDays(); })),
        h('div', { class: 'note', style: 'margin-top:0', text: 'Mother\'s Day and Father\'s Day fall on different dates around the world.' }));
    }
    drawDays();
    function setBirthdays(list) { cfg.birthdays = list; save(); syncDays(true); }
    function drawBdayShow() {
      bdayShow.innerHTML = '';
      birthdays().forEach(function (b) {
        var bt = h('button', { class: 'btn', html: tdSvg('cake'), onclick: function () { closeSheet(); maybeAutoFs(); openBirthday([b.name]); } });
        add(bt, (b.name || 'Birthday') + (b.name ? '\'s birthday' : ''));
        add(bdayShow, bt);
      });
    }
    function drawBdays() {
      bdayBox.innerHTML = '';
      drawBdayShow();
      birthdays().forEach(function (b, i) {
        var md = /^(\d\d)-(\d\d)$/.exec(b.date || '') || [0, '01', '01'], days = [], nm;
        function change(m, d) {
          var most = new Date(2024, +m, 0).getDate(); // a leap year, so 29 February can be picked
          b.date = m + '-' + two(Math.min(+d, most));
          setBirthdays(birthdays()); drawBdays();
        }
        for (var n = 1; n <= new Date(2024, +md[1], 0).getDate(); n++) days.push([two(n), String(n)]);
        nm = h('input', { type: 'text', value: b.name || '', placeholder: 'Name', maxlength: 40, onchange: function () {
          b.name = nm.value.trim(); setBirthdays(birthdays()); drawBdayShow();
        } });
        add(bdayBox, h('div', { class: 'pagerow' }, nm,
          h('div', { style: 'width:72px;margin-right:6px' }, select(days, md[2], function (v) { change(md[1], v); })),
          h('div', { style: 'width:130px' }, select(MONTHS.map(function (x, k) { return [two(k + 1), x]; }), md[1], function (v) { change(v, md[2]); })),
          h('button', { class: 'btn icon', html: tdSvg('trash'), 'aria-label': 'Remove ' + (b.name || 'birthday'), onclick: function () {
            setBirthdays(birthdays().filter(function (x) { return x !== b; })); drawBdays();
          } })));
      });
      if (birthdays().length < 30) add(bdayBox, h('button', { class: 'btn small', style: 'margin-left:0', html: tdSvg('plus') + 'Add a birthday', onclick: function () {
        setBirthdays(birthdays().concat([{ name: '', date: '01-01' }])); drawBdays();
      } }));
    }
    drawBdays();

    // PC-off mode: only when this deck runs inside a shell hosted on Home Assistant
    var fbNote = h('div', { class: 'note' }), fbButtons = h('div');
    if (!REMOTE_SHELL) {
      fbNote.textContent = 'To keep the Home Assistant keys working while the PC is off, open TapDeck from Home Assistant\'s address instead (see "PC-off mode" in the README).';
    } else {
      shellReplies['ha-status'] = function (d) {
        fbNote.textContent = d.saved ? 'Set up on this tablet: if the PC is off, TapDeck switches to your Home Assistant keys by itself.'
          : 'Not set up on this tablet yet. This copies the Home Assistant token from the PC to this tablet, so it can talk to Home Assistant directly.';
      };
      shellReplies['ha-saved'] = function () { toast('Saved on this tablet'); toShell({ td: 'ha-status' }); };
      toShell({ td: 'ha-status' });
      var haShellAllowed = function (haUrl) {
        var o = (/^(https?:\/\/[^\/]+)/i.exec(haUrl || '') || [])[1];
        if (!o) return false;
        if (o.toLowerCase() === SHELL_ORIGIN) return true;
        // Also allow the same Home Assistant reached over a VPN (e.g. ZeroTier/Tailscale):
        // same scheme and port, PC accessed off HA's LAN subnet, and shell IP on the same private/VPN subnet as the PC.
        var hm = /^(https?:)\/\/([^:\/]+)(?::(\d+))?/i.exec(o);
        var sm = /^(https?:)\/\/([^:\/]+)(?::(\d+))?/i.exec(SHELL_ORIGIN);
        if (!hm || !sm) return false;
        var hProto = hm[1].toLowerCase(), sProto = sm[1].toLowerCase();
        var hPort = hm[3] || (hProto === 'https:' ? '443' : '80');
        var sPort = sm[3] || (sProto === 'https:' ? '443' : '80');
        if (hProto !== sProto || hPort !== sPort) return false;
        var v4 = function (ip) {
          var p = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip || '');
          if (!p) return null;
          var n = [+p[1], +p[2], +p[3], +p[4]];
          return n.every(function (x) { return x >= 0 && x <= 255; }) ? n : null;
        };
        var isPriv = function (n) {
          return !!n && (n[0] === 10 || (n[0] === 192 && n[1] === 168) ||
            (n[0] === 172 && n[1] >= 16 && n[1] <= 31) ||
            (n[0] === 100 && n[1] >= 64 && n[1] <= 127));
        };
        var same24 = function (a, b) { return !!a && !!b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2]; };
        var hi = v4(hm[2]), si = v4(sm[2]), pi = v4(location.hostname);
        if (!isPriv(si) || !isPriv(pi)) return false;
        if (hi && same24(hi, pi)) return false;
        if (same24(si, pi)) return true;
        return si[0] === 100 && si[1] >= 64 && si[1] <= 127 && pi[0] === 100 && pi[1] >= 64 && pi[1] <= 127;
      };
      add(fbButtons, [
        h('button', { class: 'btn primary', style: 'margin-left:0', text: 'Set up on this tablet', onclick: function () {
          api('GET', 'ha/handoff').then(function (r) {
            if (!r.ok) { toast(r.error, true); return; }
            var o = (/^(https?:\/\/[^\/]+)/i.exec(r.url || '') || [])[1];
            if (!haShellAllowed(r.url)) { toast('Open TapDeck from ' + (o || 'Home Assistant') + '/local/tapdeck/index.html to use this', true); return; }
            toShell({ td: 'ha', token: r.token, blocklist: r.blocklist });
          }, function (e) { toast(e.message, true); });
        } }),
        h('button', { class: 'btn', text: 'Forget', onclick: function () { toShell({ td: 'ha-forget' }); toast('Removed from this tablet'); } })
      ]);
    }

    // Auto-switch pages by active app (cfg.autoSwitch = { on, rules: [{ app, page }] })
    var asBox = h('div');
    function asPrefs() {
      if (!cfg.autoSwitch || typeof cfg.autoSwitch !== 'object') cfg.autoSwitch = { on: false, rules: [] };
      if (!Array.isArray(cfg.autoSwitch.rules)) cfg.autoSwitch.rules = [];
      return cfg.autoSwitch;
    }
    var asLiveApps = [];
    function drawAsBox() {
      asBox.innerHTML = '';
      var as = asPrefs();
      var onRow = row('Auto-switch', seg([['0', 'Off'], ['1', 'On']], as.on ? '1' : '0', function (v) {
        as.on = v === '1'; save();
        toast(as.on ? 'Auto-switch pages on' : 'Auto-switch pages off');
      }));
      var rulesEl = h('div', { style: 'margin-top:8px' });
      if (!as.rules.length) {
        rulesEl.appendChild(h('div', { class: 'note', text: 'No rules yet. Pick an app below to jump to a page automatically when it comes to the front.' }));
      } else {
        as.rules.forEach(function (r, idx) {
          var pgOpts = cfg.pages.map(function (p) { return [p.id, p.name]; });
          var appIn = h('input', { type: 'text', value: r.app || '', placeholder: 'App name (e.g. Discord)', onchange: function () {
            r.app = appIn.value.trim(); save();
          } });
          add(rulesEl, h('div', { class: 'pagerow' },
            appIn,
            h('div', { style: 'width:150px' }, select(pgOpts, r.page || cfg.pages[0].id, function (v) { r.page = v; save(); })),
            h('button', { class: 'btn icon', html: tdSvg('trash'), 'aria-label': 'Remove rule', onclick: function () {
              as.rules.splice(idx, 1); save(); drawAsBox();
            } })));
        });
      }
      var newApp = h('input', { type: 'text', placeholder: 'App name (e.g. Discord, Firefox, VS Code)' });
      var newPgId = cfg.pages[0].id;
      var newPgSel = select(cfg.pages.map(function (p) { return [p.id, p.name]; }), newPgId, function (v) { newPgId = v; });
      var quickChips = h('div', { class: 'chips', style: 'margin-top:6px' });
      asLiveApps.forEach(function (name) {
        quickChips.appendChild(h('button', { class: 'btn small', translate: 'no', text: '+ ' + name, onclick: function () { newApp.value = name; } }));
      });
      add(asBox, [
        onRow,
        rulesEl,
        h('div', { class: 'pagerow', style: 'margin-top:10px' },
          newApp,
          h('div', { style: 'width:150px' }, newPgSel),
          h('button', { class: 'btn primary', text: 'Add', onclick: function () {
            var a = newApp.value.trim();
            if (!a) { toast('Enter an app name first', true); return; }
            as.rules.push({ app: a, page: newPgId });
            as.on = true;
            save(); drawAsBox();
          } })),
        asLiveApps.length ? quickChips : null,
        h('div', { class: 'note', text: 'Only flips when the active PC app changes, so you can still swipe to other pages manually without it fighting you.' })
      ]);
    }
    drawAsBox();
    if (MODE !== 'ha') {
      api('GET', 'windows', null, 6000).then(function (r) {
        var seen = {}, list = [];
        ((r && r.windows) || []).forEach(function (w) {
          if (w.app && !seen[w.app.toLowerCase()]) { seen[w.app.toLowerCase()] = 1; list.push(w.app); }
        });
        asLiveApps = list.slice(0, 10);
        drawAsBox();
      }, function () {});
    }

    // Collapsible section helper (remembers open sections in localStorage; compact by default on tablets)
    var openMap = {};
    try { openMap = JSON.parse(localStorage.getItem('td-set-open') || '{}') || {}; } catch (e) { openMap = {}; }
    var foldEls = [];
    function saveOpenMap() { try { localStorage.setItem('td-set-open', JSON.stringify(openMap)); } catch (e) { /* private mode */ } }
    function csec(id, title, sub) {
      var isOpen = !!openMap[id];
      var ch = h('span', { class: 'fold-ch', text: isOpen ? '▾' : '▸' });
      var bd = h('div', { class: 'fold-bd' });
      for (var i = 3; i < arguments.length; i++) add(bd, arguments[i]);
      var wrap = h('div', { class: 'sec fold' + (isOpen ? '' : ' closed') },
        h('div', { class: 'fold-hd', onclick: function () {
          var closed = wrap.classList.toggle('closed');
          ch.textContent = closed ? '▸' : '▾';
          openMap[id] = !closed;
          saveOpenMap();
        } }, h('b', { text: title }), sub ? h('span', { class: 'fold-sub', text: sub }) : null, ch),
        bd);
      foldEls.push({ id: id, wrap: wrap, ch: ch });
      return wrap;
    }
    var topFoldBar = h('div', { class: 'set-top' },
      h('button', { class: 'btn small', text: 'Expand all', onclick: function () {
        foldEls.forEach(function (f) { f.wrap.classList.remove('closed'); f.ch.textContent = '▾'; openMap[f.id] = true; });
        saveOpenMap();
      } }),
      h('button', { class: 'btn small', text: 'Collapse all', onclick: function () {
        foldEls.forEach(function (f) { f.wrap.classList.add('closed'); f.ch.textContent = '▸'; openMap[f.id] = false; });
        saveOpenMap();
      } }));

    var body = [
      topFoldBar,
      window.TD_LANG ? csec('lang', 'Language', '', TD_LANG.switcher(), h('div', { class: 'note', text: 'TapDeck\'s language, on every device that uses it. Names you chose yourself stay as they are.' })) : null,
      csec('bg', 'Background', (PRESETS[t.preset] && PRESETS[t.preset].name) || 'Custom', themes, customBox),
      csec('accent', 'Accent colour', '', accents),
      csec('style', 'Key style', (t.buttonStyle || 'metal'), seg([['metal', 'Metal'], ['glass', 'Glass'], ['solid', 'Solid']], t.buttonStyle || 'metal', function (v) { t.buttonStyle = v; changed(); })),
      csec('lite', 'Lighter look', litePref(),
        seg([['auto', 'Auto'], ['on', 'On'], ['off', 'Off']], litePref(), function (v) {
          try { localStorage.setItem('td-lite', v); } catch (e) { /* private mode */ }
          applyTheme();
        }),
        h('div', { class: 'note', text: 'Plainer shadows and no soft glows, so swiping and pressing keys are smoother on older tablets. ' +
          'Saved on this device only. Auto turns it on for iPads on iOS 12 or older' + (OLD_IOS ? ' (like this one).' : '.') })),
      canFullscreen() ? csec('fs', 'Full screen (Android / browser)', autoFsPref(),
        row('On first tap', seg([['auto', 'Auto (Android)'], ['on', 'On'], ['off', 'Off']], autoFsPref(), function (v) {
          try { localStorage.setItem('td-autofs', v); } catch (e) { /* private mode */ }
          fsDismissed = false;
        })),
        h('div', { class: 'chips' },
          h('button', { class: 'btn small', text: isFullscreen() ? 'Exit full screen' : 'Enter full screen now', onclick: function () {
            closeSheet();
            if (isFullscreen()) exitFullscreen(); else enterFullscreen();
          } })),
        h('div', { class: 'note', text: 'Hides the browser tabs, address bar and Android bars on tap (saved on this device only). You can also toggle it anytime with the full-screen icon in the top-right bar.' })) : null,
      csec('sleep', 'Black screen (idle sleep)', sleepSec() ? (sleepSec() + 's') : 'Off',
        row('Go black after', select(SLEEP_OPTS, String(sleepSec()), function (v) {
          setSleepSec(v);
          toast(v === '0' ? 'Black screen off' : 'Screen will go black after ' + SLEEP_OPTS.filter(function (o) { return o[0] === v; })[0][1]);
        })),
        row('Follow PC monitors', seg([['0', 'Off'], ['1', 'On']], sleepWithMonitors() ? '1' : '0', function (v) {
          if (cfg && cfg.theme) { cfg.theme.sleepWithMonitors = v === '1'; save(); }
          toast(v === '1' ? 'Deck will sleep and wake with PC monitors' : 'Monitor sleep sync off');
        })),
        h('div', { class: 'chips' },
          h('button', { class: 'btn small', text: 'Test black screen now', onclick: function () { closeSheet(); enterSleep(); } })),
        h('div', { class: 'note', text: 'Turns the deck pure black when idle or when your PC monitors sleep (and wakes with them). Tap the tablet anytime to wake TapDeck without waking the monitors.' })),
      csec('autoswitch', 'Auto-switch pages', (cfg.autoSwitch && cfg.autoSwitch.on) ? ((cfg.autoSwitch.rules || []).length + ' rules') : 'Off', asBox),
      csec('days', 'Special days', '',
        h('div', { class: 'note', style: 'margin:0 0 8px', text: 'The days that are on open by themselves on each tablet, once, and leave a button in the top bar until the day is over. Show opens one now.' }), dayBox,
        h('h3', { text: 'Birthdays', style: 'font-size:12px;text-transform:uppercase;letter-spacing:.8px;color:rgba(30,40,50,.55);margin:18px 0 8px' }), bdayShow, bdayBox,
        h('div', { class: 'note', text: 'Birthdays open by themselves in the same way.' })),
      csec('layout', 'Layout', t.cols + '×' + t.rows, row('Columns', num([3, 4, 5, 6, 7, 8], 'cols')), row('Rows', num([2, 3, 4, 5], 'rows')),
        row('Stats bar', seg([['1', 'Show'], ['0', 'Hide']], t.showStats === false ? '0' : '1', function (v) { t.showStats = v === '1'; changed(); renderStats(); })),
        row('Labels', seg([['1', 'Show'], ['0', 'Icons only']], t.showLabels === false ? '0' : '1', function (v) { t.showLabels = v === '1'; changed(); })),
        h('div', { class: 'note', text: 'This grid is used by every page without its own (pencil > Grid). In portrait the grid turns on its side. Making the grid smaller hides keys past the end; they come back if you make it bigger again.' })),
      csec('mic', 'Mic & soundboard', '',
        h('div', { class: 'note', text: 'TapDeck Mic sends your microphone (with boost, noise gate and compressor) plus soundboard sounds to Discord. Pick "TapDeck Mic" as the input device there.' }),
        h('div', { class: 'chips' },
          h('button', { class: 'btn primary', style: 'margin-left:0', html: tdSvg('sliders') + 'Open the mixer', onclick: openMixer }),
          h('button', { class: 'btn', text: 'Sync Soundboard page', onclick: function () {
            api('POST', 'sounds/todeck').then(function (r) {
              toast(r.msg);
              closeSheet();
              reloadConfig();
            }, function (e) { toast(e.message, true); });
          } }))),
      csec('ha', 'Home Assistant', haReady ? 'Connected' : 'Not set up', row('Address', haUrl), row('Token', haTok), haNote,
        h('button', { class: 'btn primary', style: 'margin-left:0', text: 'Save & test', onclick: saveHa })),
      csec('pcoff', 'Home Assistant when the PC is off', '', fbNote, fbButtons),
      csec('stats', 'Stats bar', '', row('Position', seg([['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], t.statsAlign || 'center',
        function (v) { t.statsAlign = v; changed(); })), statsBox,
        h('div', { class: 'note', text: 'Use the arrows to change the order. Turn the whole bar off under Layout.' })),
      csec('pcstats', 'PC stats', '', statsSel, aidaNote),
      csec('pw', 'Password', '', pwBox),
      csec('deck', 'This deck', '', srvInfo, h('div', { class: 'note', text: 'Add to the iPad home screen from Safari\'s share button for a full-screen app. Long-press any key to edit it; tap the pencil to edit pages.' }),
        h('div', { class: 'chips' },
          h('button', { class: 'btn', style: 'margin-left:0', text: 'Reload', onclick: function () { location.reload(); } }),
          h('button', { class: 'btn', text: 'Quick guide', onclick: function () { closeSheet(); startTour(0); } }),
          MODE === 'ha' ? null : (function () {
            var ub = h('button', { class: 'btn', text: 'Check for updates' }), uState = null, iv = null;
            function isBusy(u) {
              return !!(u && (u.state === 'downloading' || u.state === 'verifying' || u.state === 'installing'));
            }
            function applyU(u) {
              uState = u;
              if (u && u.state === 'available' && u.latest) {
                ub.className = 'btn primary';
                ub.disabled = false;
                ub.textContent = 'Update to v' + u.latest;
              } else if (isBusy(u)) {
                ub.className = 'btn primary';
                ub.disabled = true;
                ub.textContent = u.state === 'downloading' && u.progress ? ('Downloading ' + u.progress + '%…') : (u.state === 'installing' ? 'Restarting…' : (u.msg || 'Updating…'));
              } else {
                ub.className = 'btn';
                ub.disabled = false;
                ub.textContent = 'Check for updates' + (u && u.current ? ' (v' + u.current + ')' : '');
              }
            }
            function watchU(startVer) {
              if (iv) return;
              var lastMsg = '', downSince = 0, downToasted = false;
              iv = setInterval(function () {
                if (!$('#sheet-wrap') || $('#sheet-wrap').className.indexOf('hidden') >= 0) { clearInterval(iv); iv = null; return; }
                api('GET', 'update', null, 5000).then(function (x) {
                  downSince = 0; downToasted = false;
                  if (startVer && x.current && x.current !== startVer) {
                    clearInterval(iv); iv = null;
                    toast('Updated to TapDeck v' + x.current + '!');
                    setTimeout(function () { location.reload(); }, 1000);
                    return;
                  }
                  applyU(x);
                  if (x.msg && x.msg !== lastMsg && (x.state === 'error' || x.state === 'uptodate' || x.state === 'verifying' || x.state === 'installing')) {
                    lastMsg = x.msg;
                    toast(x.msg, x.state === 'error');
                  }
                  if (x.state === 'error' || x.state === 'uptodate' || x.state === 'available') { clearInterval(iv); iv = null; }
                }, function () {
                  if (!downSince) downSince = Date.now();
                  if (!downToasted) { downToasted = true; toast('TapDeck is restarting with the update…'); }
                  if (Date.now() - downSince > 120000) {
                    clearInterval(iv); iv = null;
                    ub.disabled = false;
                    ub.textContent = 'Check for updates';
                    toast('Update timed out waiting for TapDeck to restart', true);
                  }
                });
              }, 900);
            }
            api('GET', 'update').then(function (u) { applyU(u); if (isBusy(u)) watchU(u.current); }, function () {});
            ub.addEventListener('click', function () {
              if (uState && uState.state === 'available') {
                if (!uState.frozen) { window.open(uState.url, '_blank'); return; }
                if (!confirm('Update TapDeck to v' + uState.latest + ' now? TapDeck will restart automatically and keep all your settings and sounds.')) return;
                var startVer = uState.current;
                ub.disabled = true;
                api('POST', 'update/install').then(function (u) {
                  applyU(u);
                  toast('Downloading TapDeck v' + uState.latest + '…');
                  watchU(startVer);
                }, function (e) { ub.disabled = false; toast(e.message, true); });
                return;
              }
              ub.disabled = true; ub.textContent = 'Checking…';
              api('POST', 'update/check').then(function (u) {
                applyU(u);
                toast(u.msg || 'Checked', u.state === 'error');
              }, function (e) { ub.disabled = false; ub.textContent = 'Check for updates'; toast(e.message, true); });
            });
            return ub;
          })()))
    ];
    openSheet('Settings', body, null);
  }

  // ------------------------------------------------------------------ Mouse & Keyboard page (kind: 'pad')
  var padDragHeld = false, padMoveQ = { dx: 0, dy: 0 }, padMoveBusy = false, padMoveT = null;
  var padScrollQ = { dx: 0, dy: 0 }, padScrollBusy = false, padScrollT = null, padErrAt = 0;
  var padWinDrag = null; // single shared window drag target for desktop trackpad/scroll testing
  window.addEventListener('mousemove', function (e) { if (padWinDrag && padWinDrag.move) padWinDrag.move(e); });
  window.addEventListener('mouseup', function (e) { if (padWinDrag) { var d = padWinDrag; padWinDrag = null; if (d.up) d.up(e); } });
  var PAD_SENS = [1, 1.5, 2, 3];
  function padModePref() { try { return localStorage.getItem('td-pad-mode') === 'kbd' ? 'kbd' : 'pad'; } catch (e) { return 'pad'; } }
  function padSensPref() {
    var v = 1.5;
    try { v = parseFloat(localStorage.getItem('td-pad-sens') || '1.5'); } catch (e) { v = 1.5; }
    return PAD_SENS.indexOf(v) >= 0 ? v : 1.5;
  }
  function padWarn(msg) {
    if (!msg) return;
    var now = Date.now();
    if (now - padErrAt > 3000) { padErrAt = now; toast(msg, true); }
  }
  function padPost(ep, body, done) {
    if (MODE === 'ha') { if (done) done(); return; }
    var x = new XMLHttpRequest();
    x.open('POST', '/api/' + ep);
    x.timeout = 4000;
    x.setRequestHeader('Content-Type', 'application/json');
    x.onload = function () {
      try { var d = JSON.parse(x.responseText); if (d && d.ok === false && d.error) padWarn(d.error); } catch (e) { /* ignore */ }
      if (done) done();
    };
    x.onerror = x.ontimeout = function () { if (done) done(); };
    x.send(JSON.stringify(body));
  }
  function padFlushMove() {
    clearTimeout(padMoveT); padMoveT = null;
    if (padMoveBusy) return;
    var dx = Math.round(padMoveQ.dx), dy = Math.round(padMoveQ.dy);
    if (!dx && !dy) return;
    padMoveQ.dx -= dx; padMoveQ.dy -= dy;
    padMoveBusy = true;
    padPost('input/mouse', { op: 'move', dx: dx, dy: dy }, function () {
      padMoveBusy = false;
      if (Math.abs(padMoveQ.dx) >= 1 || Math.abs(padMoveQ.dy) >= 1) padFlushMove();
    });
  }
  function padQueueMove(dx, dy) {
    padMoveQ.dx += dx; padMoveQ.dy += dy;
    if (!padMoveBusy && !padMoveT) padMoveT = setTimeout(padFlushMove, 22);
  }
  function padFlushScroll() {
    clearTimeout(padScrollT); padScrollT = null;
    if (padScrollBusy) return;
    var dx = Math.round(padScrollQ.dx), dy = Math.round(padScrollQ.dy);
    if (!dx && !dy) return;
    padScrollQ.dx -= dx; padScrollQ.dy -= dy;
    padScrollBusy = true;
    padPost('input/mouse', { op: 'scroll', dx: dx, dy: dy }, function () {
      padScrollBusy = false;
      if (Math.abs(padScrollQ.dx) >= 8 || Math.abs(padScrollQ.dy) >= 8) padFlushScroll();
    });
  }
  function padQueueScroll(dx, dy) {
    padScrollQ.dx += dx; padScrollQ.dy += dy;
    if (!padScrollBusy && !padScrollT) padScrollT = setTimeout(padFlushScroll, 30);
  }
  function padMouseBtn(op, button) {
    padFlushMove();
    padPost('input/mouse', { op: op, button: button || 'left' });
  }
  function padReleaseDrag() {
    if (!padDragHeld) return;
    padDragHeld = false;
    padMouseBtn('up', 'left');
    Array.prototype.forEach.call(document.querySelectorAll('.pad-drag.on'), function (el) { el.classList.remove('on'); });
    Array.prototype.forEach.call(document.querySelectorAll('.pad-area.dragging'), function (el) { el.classList.remove('dragging'); });
  }
  var padLockers = [];
  function padLockAll() {
    padReleaseDrag();
    padLockers.forEach(function (fn) { fn(); });
  }
  document.addEventListener('visibilitychange', function () { if (document.hidden) padLockAll(); });

  function renderPadPage(pg, p, pi, W, H) {
    var root = h('div', { class: 'pad-root' });
    pg.appendChild(root);
    if (MODE === 'ha') {
      add(root, h('div', { class: 'pad-off' },
        h('p', { text: 'Mouse & Keyboard needs the PC on' }),
        h('div', { class: 'chips', style: 'justify-content:center' },
          pi > 0 ? h('button', { class: 'btn', style: 'margin-left:0', html: tdSvg('left') + 'Previous page', onclick: function () { goPage(pi - 1); } }) : null,
          pi < cfg.pages.length - 1 ? h('button', { class: 'btn', html: 'Next page' + tdSvg('right'), onclick: function () { goPage(pi + 1); } }) : null)));
      return;
    }

    var mode = padModePref(), sens = padSensPref(), enabled = false;
    var mods = { ctrl: 0, alt: 0, shift: 0, win: 0 }, caps = false;
    var modEls = [], charEls = [], dragBtn = null, areaEl = null, echoEl = null, echoT = null, guardEl = null, typeIn = null;

    function setEnabled(v) {
      v = !!v;
      if (v === enabled) return;
      enabled = v;
      if (!v) {
        padReleaseDrag();
        if (typeIn && document.activeElement === typeIn) typeIn.blur();
      }
      root.classList.toggle('pad-live', enabled);
      if (guardEl) guardEl.classList.toggle('hidden', enabled);
    }
    padLockers.push(function () { if (document.body.contains(root)) setEnabled(false); });

    function activeMods() {
      var out = [];
      ['ctrl', 'alt', 'shift', 'win'].forEach(function (m) { if (mods[m]) out.push(m); });
      return out;
    }
    function syncModUI() {
      modEls.forEach(function (it) {
        var st = it.m === 'caps' ? (caps ? 2 : 0) : mods[it.m];
        it.el.classList.toggle('armed', st === 1);
        it.el.classList.toggle('locked', st === 2);
      });
      var up = !!mods.shift;
      charEls.forEach(function (it) {
        if (it.letter) it.el.textContent = (up !== caps) ? it.sh : it.lo;
        else it.el.textContent = up ? it.sh : it.lo;
      });
    }
    function clearOneShotMods() {
      var changed = false;
      ['ctrl', 'alt', 'shift', 'win'].forEach(function (m) { if (mods[m] === 1) { mods[m] = 0; changed = true; } });
      if (changed) syncModUI();
    }
    function toggleMod(m) {
      if (m === 'caps') { caps = !caps; padPost('input/key', { key: 'capslock' }); syncModUI(); return; }
      mods[m] = (mods[m] + 1) % 3;
      syncModUI();
    }
    function showEcho(txt) {
      if (!echoEl) return;
      echoEl.textContent = txt;
      clearTimeout(echoT);
      echoT = setTimeout(function () { if (echoEl) echoEl.textContent = ''; }, 1400);
    }
    function sendSpecialKey(key) {
      padPost('input/key', { key: key, mods: activeMods() });
      clearOneShotMods();
    }
    function sendComboKey(combo) {
      padPost('input/key', { combo: combo });
      clearOneShotMods();
    }
    function sendCharKey(k) {
      var m = activeMods(), hasCmd = m.indexOf('ctrl') >= 0 || m.indexOf('alt') >= 0 || m.indexOf('win') >= 0;
      if (hasCmd) {
        padPost('input/key', { key: k.vk, mods: m });
      } else {
        var ch = k.letter ? ((!!mods.shift !== caps) ? k.sh : k.lo) : (mods.shift ? k.sh : k.lo);
        padPost('input/key', { text: ch });
      }
      clearOneShotMods();
    }
    function setDragLock(on) {
      on = !!on;
      if (on === padDragHeld) return;
      padDragHeld = on;
      padMouseBtn(on ? 'down' : 'up', 'left');
      if (dragBtn) dragBtn.classList.toggle('on', on);
      if (areaEl) areaEl.classList.toggle('dragging', on);
    }

    // Bind crisp tap + optional auto-repeat (touchstart for zero 300ms delay on iPad, mousedown for desktop)
    function bindKey(el, fn, repeat) {
      var repT = null, repI = null;
      function stop() { clearTimeout(repT); clearInterval(repI); repT = repI = null; el.classList.remove('down'); }
      function start(e) {
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
        el.classList.add('down');
        fn();
        if (repeat) {
          clearTimeout(repT); clearInterval(repI);
          repT = setTimeout(function () { repI = setInterval(fn, 75); }, 420);
        }
      }
      el.addEventListener('touchstart', function (e) { lastTouch = Date.now(); start(e); }, { passive: false });
      el.addEventListener('touchend', stop, { passive: true });
      el.addEventListener('touchcancel', stop, { passive: true });
      el.addEventListener('mousedown', function (e) { if (e.button === 0 && Date.now() - lastTouch > 700) start(e); });
      el.addEventListener('mouseup', stop);
      el.addEventListener('mouseleave', stop);
    }

    // Attach trackpad gestures (1-finger move/tap/double-tap-drag, 2-finger tap=right-click, 2-finger scroll)
    function bindTrackpad(area) {
      var st = null, lastTap = 0, tapDrag = false;
      function moveDelta(dx, dy, dt) {
        var dist = Math.sqrt(dx * dx + dy * dy);
        var spd = dist / Math.max(8, dt);
        var mult = sens * (1 + Math.min(1.6, spd * 0.55));
        padQueueMove(dx * mult, dy * mult);
      }
      area.addEventListener('touchstart', function (e) {
        lastTouch = Date.now();
        if (e.cancelable) e.preventDefault();
        maybeAutoFs();
        var ts = e.touches;
        if (ts.length === 1) {
          var t = ts[0], now = Date.now();
          st = { n: 1, x: t.clientX, y: t.clientY, x0: t.clientX, y0: t.clientY, t0: now, tLast: now, travel: 0, maxN: 1 };
          tapDrag = (now - lastTap < 280) && !padDragHeld;
        } else if (ts.length === 2) {
          if (tapDrag && padDragHeld) setDragLock(false);
          tapDrag = false;
          var cx = (ts[0].clientX + ts[1].clientX) / 2, cy = (ts[0].clientY + ts[1].clientY) / 2;
          st = { n: 2, x: cx, y: cy, x0: cx, y0: cy, t0: Date.now(), tLast: Date.now(), travel: 0, maxN: 2 };
        }
      }, { passive: false });
      area.addEventListener('touchmove', function (e) {
        if (!st) return;
        if (e.cancelable) e.preventDefault();
        var ts = e.touches, now = Date.now(), dt = now - st.tLast;
        if (ts.length === 1 && st.maxN === 1) {
          var dx = ts[0].clientX - st.x, dy = ts[0].clientY - st.y;
          st.x = ts[0].clientX; st.y = ts[0].clientY; st.tLast = now;
          st.travel += Math.abs(dx) + Math.abs(dy);
          if (tapDrag && st.travel > 8 && !padDragHeld) { setDragLock(true); }
          moveDelta(dx, dy, dt);
        } else if (ts.length >= 2) {
          var cx = (ts[0].clientX + ts[1].clientX) / 2, cy = (ts[0].clientY + ts[1].clientY) / 2;
          if (st.n !== 2) { st.n = 2; st.maxN = 2; st.x = cx; st.y = cy; st.tLast = now; return; }
          var sdx = cx - st.x, sdy = cy - st.y;
          st.x = cx; st.y = cy; st.tLast = now;
          st.travel += Math.abs(sdx) + Math.abs(sdy);
          padQueueScroll(-sdx * 3.5, sdy * 4.5);
        }
      }, { passive: false });
      function onTouchEnd(e) {
        if (e.cancelable) e.preventDefault();
        if (!st) return;
        if (e.touches.length > 0) return;
        var dt = Date.now() - st.t0, s = st;
        st = null;
        if (tapDrag && padDragHeld) { tapDrag = false; setDragLock(false); return; }
        tapDrag = false;
        if (s.maxN === 2 && dt < 280 && s.travel < 16) {
          padMouseBtn('click', 'right');
        } else if (s.maxN === 1 && dt < 240 && s.travel < 10) {
          if (padDragHeld) { setDragLock(false); }
          else {
            padMouseBtn('click', 'left');
            lastTap = Date.now();
          }
        }
      }
      area.addEventListener('touchend', onTouchEnd, { passive: false });
      area.addEventListener('touchcancel', function () { st = null; if (tapDrag) { tapDrag = false; setDragLock(false); } });

      // Desktop mouse testing on the trackpad
      area.addEventListener('mousedown', function (e) {
        if (e.button !== 0 || Date.now() - lastTouch <= 700) return;
        e.preventDefault();
        var mPrev = { x: e.clientX, y: e.clientY, t0: Date.now(), tLast: Date.now(), travel: 0 };
        padWinDrag = {
          move: function (ev) {
            var now = Date.now(), dt = now - mPrev.tLast, dx = ev.clientX - mPrev.x, dy = ev.clientY - mPrev.y;
            mPrev.x = ev.clientX; mPrev.y = ev.clientY; mPrev.tLast = now;
            mPrev.travel += Math.abs(dx) + Math.abs(dy);
            moveDelta(dx, dy, dt);
          },
          up: function () {
            var dt = Date.now() - mPrev.t0, tr = mPrev.travel;
            if (dt < 240 && tr < 6) {
              if (padDragHeld) setDragLock(false);
              else padMouseBtn('click', 'left');
            }
          }
        };
      });
      area.addEventListener('wheel', function (e) {
        e.preventDefault();
        padQueueScroll(e.deltaX ? (e.deltaX > 0 ? 120 : -120) : 0, e.deltaY ? (e.deltaY > 0 ? -120 : 120) : 0);
      }, { passive: false });
    }

    function bindScrollStrip(el) {
      var sy = null;
      el.addEventListener('touchstart', function (e) {
        lastTouch = Date.now();
        if (e.cancelable) e.preventDefault();
        if (e.touches.length) sy = e.touches[0].clientY;
      }, { passive: false });
      el.addEventListener('touchmove', function (e) {
        if (sy === null || !e.touches.length) return;
        if (e.cancelable) e.preventDefault();
        var dy = e.touches[0].clientY - sy;
        sy = e.touches[0].clientY;
        padQueueScroll(0, -dy * 6);
      }, { passive: false });
      el.addEventListener('touchend', function () { sy = null; }, { passive: true });
      el.addEventListener('mousedown', function (e) {
        if (e.button !== 0 || Date.now() - lastTouch <= 700) return;
        e.preventDefault();
        var prevY = e.clientY;
        padWinDrag = {
          move: function (ev) {
            var dy = ev.clientY - prevY; prevY = ev.clientY;
            padQueueScroll(0, -dy * 6);
          }
        };
      });
    }

    // Built-in 6-row PC keyboard (dedicated Function row on top + full numbers/QWERTY/navigation)
    var KBD_ROWS = [
      [{ l: 'Esc', k: 'esc', w: 1.2, fn: 1 },
        { l: 'F1', k: 'f1', fn: 1 }, { l: 'F2', k: 'f2', fn: 1 }, { l: 'F3', k: 'f3', fn: 1 }, { l: 'F4', k: 'f4', fn: 1 },
        { l: 'F5', k: 'f5', fn: 1 }, { l: 'F6', k: 'f6', fn: 1 }, { l: 'F7', k: 'f7', fn: 1 }, { l: 'F8', k: 'f8', fn: 1 },
        { l: 'F9', k: 'f9', fn: 1 }, { l: 'F10', k: 'f10', fn: 1 }, { l: 'F11', k: 'f11', fn: 1 }, { l: 'F12', k: 'f12', fn: 1 },
        { l: 'PrtSc', k: 'prtsc', w: 1.15, fn: 1 }, { l: 'Ins', k: 'ins', fn: 1 }, { l: 'Del', k: 'del', w: 1.15, fn: 1, rep: 1 }],
      [{ lo: '`', sh: '~', vk: '`' }, { lo: '1', sh: '!', vk: '1' }, { lo: '2', sh: '@', vk: '2' }, { lo: '3', sh: '#', vk: '3' },
        { lo: '4', sh: '$', vk: '4' }, { lo: '5', sh: '%', vk: '5' }, { lo: '6', sh: '^', vk: '6' }, { lo: '7', sh: '&', vk: '7' },
        { lo: '8', sh: '*', vk: '8' }, { lo: '9', sh: '(', vk: '9' }, { lo: '0', sh: ')', vk: '0' },
        { lo: '-', sh: '_', vk: '-' }, { lo: '=', sh: '+', vk: '=' }, { l: '⌫', k: 'backspace', w: 2.0, fn: 1, rep: 1 }],
      [{ l: 'Tab', k: 'tab', w: 1.5, fn: 1 },
        { lo: 'q', sh: 'Q', vk: 'q', letter: 1 }, { lo: 'w', sh: 'W', vk: 'w', letter: 1 }, { lo: 'e', sh: 'E', vk: 'e', letter: 1 },
        { lo: 'r', sh: 'R', vk: 'r', letter: 1 }, { lo: 't', sh: 'T', vk: 't', letter: 1 }, { lo: 'y', sh: 'Y', vk: 'y', letter: 1 },
        { lo: 'u', sh: 'U', vk: 'u', letter: 1 }, { lo: 'i', sh: 'I', vk: 'i', letter: 1 }, { lo: 'o', sh: 'O', vk: 'o', letter: 1 },
        { lo: 'p', sh: 'P', vk: 'p', letter: 1 }, { lo: '[', sh: '{', vk: '[' }, { lo: ']', sh: '}', vk: ']' }, { lo: '\\', sh: '|', vk: '\\', w: 1.5 }],
      [{ l: 'Caps', mod: 'caps', w: 1.75, fn: 1 },
        { lo: 'a', sh: 'A', vk: 'a', letter: 1 }, { lo: 's', sh: 'S', vk: 's', letter: 1 }, { lo: 'd', sh: 'D', vk: 'd', letter: 1 },
        { lo: 'f', sh: 'F', vk: 'f', letter: 1 }, { lo: 'g', sh: 'G', vk: 'g', letter: 1 }, { lo: 'h', sh: 'H', vk: 'h', letter: 1 },
        { lo: 'j', sh: 'J', vk: 'j', letter: 1 }, { lo: 'k', sh: 'K', vk: 'k', letter: 1 }, { lo: 'l', sh: 'L', vk: 'l', letter: 1 },
        { lo: ';', sh: ':', vk: ';' }, { lo: "'", sh: '"', vk: "'" }, { l: 'Enter', k: 'enter', w: 2.25, fn: 1 }],
      [{ l: 'Shift', mod: 'shift', w: 2.2, fn: 1 },
        { lo: 'z', sh: 'Z', vk: 'z', letter: 1 }, { lo: 'x', sh: 'X', vk: 'x', letter: 1 }, { lo: 'c', sh: 'C', vk: 'c', letter: 1 },
        { lo: 'v', sh: 'V', vk: 'v', letter: 1 }, { lo: 'b', sh: 'B', vk: 'b', letter: 1 }, { lo: 'n', sh: 'N', vk: 'n', letter: 1 },
        { lo: 'm', sh: 'M', vk: 'm', letter: 1 }, { lo: ',', sh: '<', vk: ',' }, { lo: '.', sh: '>', vk: '.' },
        { lo: '/', sh: '?', vk: '/' }, { l: '↑', k: 'up', w: 1.2, fn: 1, rep: 1 }, { l: 'PgUp', k: 'pgup', w: 1.3, fn: 1 }],
      [{ l: 'Ctrl', mod: 'ctrl', w: 1.3, fn: 1 }, { l: 'Win', mod: 'win', w: 1.15, fn: 1 }, { l: 'Alt', mod: 'alt', w: 1.15, fn: 1 },
        { l: 'Space', k: 'space', w: 4.4, fn: 1, rep: 1 },
        { l: 'Home', k: 'home', w: 1.15, fn: 1 }, { l: 'End', k: 'end', w: 1.1, fn: 1 }, { l: 'PgDn', k: 'pgdn', w: 1.15, fn: 1 },
        { l: '←', k: 'left', w: 1.1, fn: 1, rep: 1 }, { l: '↓', k: 'down', w: 1.1, fn: 1, rep: 1 }, { l: '→', k: 'right', w: 1.1, fn: 1, rep: 1 }]
    ];

    var body = h('div', { style: 'flex:1 1 auto;min-height:0;display:flex;flex-direction:column' });

    function buildTopBar() {
      var lockBtn = h('button', { class: 'pad-btn lock', html: tdSvg('lock') + 'Lock', title: 'Lock pad so you can swipe pages' });
      bindKey(lockBtn, function () { setEnabled(false); }, false);
      var modeBtn = h('button', { class: 'pad-btn' + (mode === 'kbd' ? ' on' : ''), html: tdSvg(mode === 'kbd' ? 'touchpad' : 'keyboard') + (mode === 'kbd' ? 'Trackpad' : 'PC Keyboard'), onclick: function () {
        mode = mode === 'kbd' ? 'pad' : 'kbd';
        try { localStorage.setItem('td-pad-mode', mode); } catch (e) { /* private mode */ }
        drawBody();
      } });
      var sensBtn = h('button', { class: 'pad-btn', text: sens + '×', title: 'Mouse speed', onclick: function () {
        sens = PAD_SENS[(PAD_SENS.indexOf(sens) + 1) % PAD_SENS.length];
        try { localStorage.setItem('td-pad-sens', String(sens)); } catch (e) { /* private mode */ }
        sensBtn.textContent = sens + '×';
      } });

      // Live tablet typing input (uses a single space sentinel so iOS/Android Backspace always triggers input)
      var typeWrap = null;
      typeIn = null;
      if (mode === 'pad') {
        var SENT = ' ', composing = false;
        var inp = typeIn = h('input', { type: 'text', class: 'pad-type', placeholder: 'Tap to type on PC…',
          autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false' });
        echoEl = h('span', { class: 'pad-echo', translate: 'no' });
        function resetSent() {
          inp.value = SENT;
          try { inp.setSelectionRange(SENT.length, SENT.length); } catch (e) { /* ignore */ }
        }
        inp.addEventListener('focus', function () { resetSent(); });
        inp.addEventListener('blur', function () { inp.value = ''; });
        inp.addEventListener('compositionstart', function () { composing = true; });
        inp.addEventListener('compositionend', function () {
          composing = false;
          flushTyped();
        });
        function flushTyped() {
          var v = inp.value;
          if (v === '') {
            sendSpecialKey('backspace');
            showEcho('⌫');
            resetSent();
            return;
          }
          if (v === SENT) return;
          var text = v.charAt(0) === SENT ? v.slice(1) : (v.charAt(v.length - 1) === SENT ? v.slice(0, -1) : v);
          if (text) {
            padPost('input/key', { text: text, mods: activeMods() });
            clearOneShotMods();
            showEcho(text.length > 14 ? text.slice(-14) : text);
          }
          resetSent();
        }
        inp.addEventListener('input', function () { if (!composing) flushTyped(); });
        inp.addEventListener('keydown', function (e) {
          if (e.key === 'Enter' || e.keyCode === 13) { e.preventDefault(); sendSpecialKey('enter'); showEcho('↵'); resetSent(); }
          else if (e.key === 'Tab' || e.keyCode === 9) { e.preventDefault(); sendSpecialKey('tab'); showEcho('Tab'); }
          else if (e.key === 'Escape' || e.keyCode === 27) { e.preventDefault(); sendSpecialKey('esc'); showEcho('Esc'); }
          else if (e.key === 'ArrowLeft') { e.preventDefault(); sendSpecialKey('left'); }
          else if (e.key === 'ArrowRight') { e.preventDefault(); sendSpecialKey('right'); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); sendSpecialKey('up'); }
          else if (e.key === 'ArrowDown') { e.preventDefault(); sendSpecialKey('down'); }
        });
        typeWrap = h('div', { class: 'pad-type-wrap' }, inp, echoEl);
      } else {
        echoEl = null;
        typeWrap = h('div', { style: 'flex:1 1 auto' });
      }
      return h('div', { class: 'pad-bar' }, lockBtn, typeWrap, modeBtn, mode === 'pad' ? sensBtn : null);
    }

    function buildGuard() {
      var enBtn = h('button', { class: 'pad-guard-btn', html: tdSvg('touchpad') + 'Enable', onclick: function () { setEnabled(true); } });
      enBtn._padEnable = function () { setEnabled(true); };
      guardEl = h('div', { class: 'pad-guard' + (enabled ? ' hidden' : '') },
        h('div', { class: 'pad-guard-ic', html: tdSvg('touchpad') }),
        enBtn,
        h('div', { class: 'pad-guard-hint', text: 'Swipe to switch pages · Tap Enable to control the PC (tap Lock when done)' }));
      return guardEl;
    }

    function drawBody() {
      root.innerHTML = '';
      root.classList.toggle('pad-live', enabled);
      modEls = []; charEls = []; dragBtn = null; areaEl = null;
      root.appendChild(buildTopBar());
      root.appendChild(body);
      root.appendChild(buildGuard());
      body.innerHTML = '';

      if (mode === 'pad') {
        // PC shortcut & sticky modifier strip
        var strip = h('div', { class: 'pad-keys' });
        [['Ctrl', 'ctrl'], ['Alt', 'alt'], ['Shift', 'shift'], ['Win', 'win']].forEach(function (m) {
          var bt = h('button', { class: 'pad-key mod', text: m[0], translate: 'no' });
          bindKey(bt, function () { toggleMod(m[1]); }, false);
          modEls.push({ m: m[1], el: bt });
          strip.appendChild(bt);
        });
        [['Esc', 'esc', 0], ['Tab', 'tab', 0], ['←', 'left', 1], ['↑', 'up', 1], ['↓', 'down', 1], ['→', 'right', 1],
          ['Bksp', 'backspace', 1], ['Del', 'del', 1], ['Enter', 'enter', 0]].forEach(function (k) {
          var bt = h('button', { class: 'pad-key', text: k[0], translate: 'no' });
          bindKey(bt, function () { sendSpecialKey(k[1]); }, !!k[2]);
          strip.appendChild(bt);
        });
        [['Copy', 'ctrl+c'], ['Paste', 'ctrl+v'], ['Undo', 'ctrl+z'], ['Alt+Tab', 'alt+tab']].forEach(function (c) {
          var bt = h('button', { class: 'pad-key', text: c[0] });
          bindKey(bt, function () { sendComboKey(c[1]); }, false);
          strip.appendChild(bt);
        });
        body.appendChild(strip);

        // Large trackpad + right scroll strip
        areaEl = h('div', { class: 'pad-area' + (padDragHeld ? ' dragging' : '') },
          h('div', { class: 'pad-hint', text: 'Slide to move · Tap to click · Two-finger tap to right-click · Two-finger slide to scroll' }));
        bindTrackpad(areaEl);
        var scr = h('div', { class: 'pad-scroll', title: 'Scroll' }, h('span', { text: '▲' }), h('span', { text: '↕' }), h('span', { text: '▼' }));
        bindScrollStrip(scr);
        body.appendChild(h('div', { class: 'pad-main' }, areaEl, scr));

        // Mouse buttons row
        var lBtn = h('button', { class: 'pad-mbtn', style: 'flex:3', text: 'Left' });
        var mBtn = h('button', { class: 'pad-mbtn', style: 'flex:1.2', text: 'Mid' });
        var rBtn = h('button', { class: 'pad-mbtn', style: 'flex:3', text: 'Right' });
        dragBtn = h('button', { class: 'pad-mbtn pad-drag' + (padDragHeld ? ' on' : ''), style: 'flex:1.5', text: 'Drag' });
        bindKey(lBtn, function () { if (padDragHeld) setDragLock(false); else padMouseBtn('click', 'left'); }, false);
        bindKey(mBtn, function () { padMouseBtn('click', 'middle'); }, false);
        bindKey(rBtn, function () { padMouseBtn('click', 'right'); }, false);
        bindKey(dragBtn, function () { setDragLock(!padDragHeld); }, false);
        body.appendChild(h('div', { class: 'pad-mbtns' }, lBtn, mBtn, rBtn, dragBtn));
      } else {
        // Full 6-row built-in PC keyboard (dedicated F1-F12 row on top, no compact trackpad)
        var kbd = h('div', { class: 'pad-kbd', translate: 'no' });
        KBD_ROWS.forEach(function (r) {
          var rowEl = h('div', { class: 'pad-krow' });
          r.forEach(function (k) {
            var bt = h('button', { class: 'pk' + (k.fn ? ' fn' : ''), style: k.w ? 'flex:' + k.w + ' 1 0' : '', text: k.l || k.lo });
            if (k.mod) {
              modEls.push({ m: k.mod, el: bt });
              bindKey(bt, function () { toggleMod(k.mod); }, false);
            } else if (k.k) {
              bindKey(bt, function () { sendSpecialKey(k.k); }, !!k.rep);
            } else {
              charEls.push({ el: bt, lo: k.lo, sh: k.sh, letter: !!k.letter });
              bindKey(bt, function () { sendCharKey(k); }, false);
            }
            rowEl.appendChild(bt);
          });
          kbd.appendChild(rowEl);
        });
        body.appendChild(kbd);
      }
      syncModUI();
    }

    drawBody();
  }

  // ------------------------------------------------------------------ TaskDeck Manager popup (running windows + taskkill)
  function openTaskDeck() {
    if (MODE === 'ha') { toast('TaskDeck Manager needs the PC on', true); return; }
    var wins = null, q = '', sort = 'order', confirmPid = null, confirmT = null, busy = false;
    var searchIn = h('input', { type: 'text', placeholder: 'Filter windows or apps…', autocapitalize: 'off', autocorrect: 'off',
      oninput: function () { q = searchIn.value.trim().toLowerCase(); draw(); } });
    var metaEl = h('div', { class: 'tm-meta' });
    var listEl = h('div', { class: 'list', style: 'max-height:none' });

    function clearConfirm() { clearTimeout(confirmT); confirmT = null; confirmPid = null; }
    function load() {
      metaEl.textContent = 'Loading running windows…';
      api('GET', 'windows', null, 10000).then(function (r) {
        wins = (r && r.windows) || [];
        draw();
      }, function (e) {
        wins = [];
        metaEl.textContent = e.message;
        draw();
      });
    }
    function doAct(payload) {
      if (busy) return;
      busy = true;
      clearConfirm();
      api('POST', 'windows/action', payload, 12000).then(function (r) {
        busy = false;
        if (r && r.windows) wins = r.windows;
        toast((r && (r.msg || r.error)) || 'Done', !r || !r.ok);
        draw();
      }, function (e) {
        busy = false;
        toast(e.message, true);
        draw();
      });
    }
    function draw() {
      listEl.innerHTML = '';
      if (!wins) { listEl.appendChild(h('div', { class: 'empty', text: 'Loading…' })); return; }
      var rows = wins.filter(function (w) {
        if (!q) return true;
        return ((w.title || '') + ' ' + (w.app || '') + ' ' + (w.exe || '') + ' ' + w.pid).toLowerCase().indexOf(q) >= 0;
      });
      if (sort === 'ram') rows.sort(function (a, b) { return (b.memMb || 0) - (a.memMb || 0); });
      else if (sort === 'name') rows.sort(function (a, b) { return (a.app || '').localeCompare(b.app || ''); });
      metaEl.textContent = rows.length + (rows.length === 1 ? ' window' : ' windows') + (q ? ' matching "' + searchIn.value.trim() + '"' : '');
      if (!rows.length) {
        listEl.appendChild(h('div', { class: 'empty', text: q ? 'No matching windows' : 'No open windows found' }));
        return;
      }
      rows.forEach(function (w) {
        var tags = [];
        if (w.fg) tags.push(h('span', { class: 'tm-tag', text: 'Front' }));
        if (w.minimized) tags.push(h('span', { class: 'tm-tag min', text: 'Min' }));
        if (w.topmost) tags.push(h('span', { class: 'tm-tag', text: 'Pinned' }));
        if (w.self) tags.push(h('span', { class: 'tm-tag self', text: 'TapDeck' }));
        var subParts = [w.app];
        if (w.exe && w.exe.toLowerCase() !== (w.app || '').toLowerCase() + '.exe') subParts.push(w.exe);
        subParts.push('PID ' + w.pid);
        if (w.memMb !== null && w.memMb !== undefined) subParts.push(w.memMb + ' MB');

        var confirming = confirmPid === w.pid;
        var killBtn = h('button', {
          class: 'btn danger' + (confirming ? ' confirm' : ''),
          text: confirming ? 'Confirm kill' : 'Kill',
          disabled: !!w.protected,
          title: w.protected ? 'Protected process' : 'Force end process (taskkill /F)',
          onclick: function () {
            if (confirmPid === w.pid) {
              doAct({ op: 'kill', pid: w.pid });
            } else {
              clearConfirm();
              confirmPid = w.pid;
              draw();
              confirmT = setTimeout(function () { confirmPid = null; if (document.body.contains(listEl)) draw(); }, 4000);
            }
          }
        });
        var acts = h('div', { class: 'tm-acts' },
          h('button', { class: 'btn', text: 'Focus', onclick: function () { doAct({ op: 'focus', hwnd: w.hwnd }); } }),
          h('button', { class: 'btn', text: 'Close', disabled: !!w.self, title: 'Ask window to close cleanly', onclick: function () { doAct({ op: 'close', hwnd: w.hwnd }); } }),
          killBtn);

        listEl.appendChild(h('div', { class: 'tm-row' },
          h('div', { class: 'tm-info' },
            h('div', { class: 'tm-title' }, h('span', { translate: 'no', text: w.title }), tags),
            h('div', { class: 'tm-sub', translate: 'no', text: subParts.join(' · ') })),
          acts));
      });
    }

    var sortSeg = seg([['order', 'Open order'], ['ram', 'Memory'], ['name', 'Name']], sort, function (v) { sort = v; draw(); });
    var body = [
      h('div', { class: 'sec' },
        h('div', { class: 'tm-bar' }, searchIn),
        row('Sort by', sortSeg),
        metaEl,
        listEl,
        h('div', { class: 'note', text: 'Close asks the window to close cleanly so it can save. Kill runs taskkill /F on its process (tap twice to confirm). TapDeck and Windows system processes are protected.' }))
    ];
    var foot = [
      h('button', { class: 'btn', style: 'margin-left:0', html: tdSvg('restore') + 'Refresh', onclick: load }),
      h('button', { class: 'btn', text: 'Windows Task Manager', onclick: function () {
        api('POST', 'run', { action: { type: 'builtin', name: 'task_manager' } }).then(function (r) { toast(r.msg || r.error || 'Opened', !r.ok); }, function (e) { toast(e.message, true); });
      } }),
      h('span', { class: 'sp' }),
      h('button', { class: 'btn primary', text: 'Done', onclick: function () { clearConfirm(); closeSheet(); } })
    ];
    openSheet('TaskDeck Manager', body, foot);
    load();
  }

  // ------------------------------------------------------------------ Auto-switch page by active PC app
  var lastFgApp = '';
  function checkAutoSwitch(fg) {
    var app = fg && fg.app ? String(fg.app).trim() : '';
    if (!app || app === lastFgApp) return;
    lastFgApp = app;
    if (!cfg || !cfg.autoSwitch || !cfg.autoSwitch.on || !Array.isArray(cfg.autoSwitch.rules)) return;
    if (busyEditing() || sliding() || saverOpen || cam || asleep) return;
    if (document.querySelector('.pad-root.pad-live')) return; // never yank away while using trackpad/keyboard
    var low = app.toLowerCase();
    for (var i = 0; i < cfg.autoSwitch.rules.length; i++) {
      var r = cfg.autoSwitch.rules[i];
      if (!r || !r.app || !r.page) continue;
      if (low === String(r.app).trim().toLowerCase()) {
        for (var k = 0; k < cfg.pages.length; k++) {
          if (cfg.pages[k].id === r.page) {
            if (k !== page) goPage(k);
            return;
          }
        }
      }
    }
  }

  // ------------------------------------------------------------------ Per-App Volume Mixer popup
  function openAppMixer() {
    if (MODE === 'ha') { toast('Volume Mixer needs the PC on', true); return; }
    var box = h('div'), timers = {};
    function sendVol(key, vol, mute) {
      var body = { key: key };
      if (vol !== undefined && vol !== null) body.vol = vol;
      if (mute !== undefined && mute !== null) body.mute = mute;
      api('POST', 'audio/session', body, 8000).then(function (r) {
        if (r && r.ok) renderList(r);
        else if (r && r.error) toast(r.error, true);
      }, function (e) { toast(e.message, true); });
    }
    function makeRow(key, name, sub, vol, muted) {
      var pct = h('span', { class: 'am-pct', text: (vol || 0) + '%' });
      var rng = h('input', { type: 'range', min: '0', max: '100', value: String(vol || 0), oninput: function () {
        pct.textContent = rng.value + '%';
        clearTimeout(timers[key]);
        timers[key] = setTimeout(function () { sendVol(key, +rng.value, null); }, 80);
      } });
      var mBtn = h('button', { class: 'btn' + (muted ? ' muted' : ''), text: muted ? 'Muted' : 'Mute', onclick: function () {
        sendVol(key, null, !muted);
      } });
      return h('div', { class: 'am-row' },
        h('div', { class: 'am-name', translate: 'no' }, name, sub ? h('small', { text: sub }) : null),
        rng, pct, mBtn);
    }
    function renderList(data) {
      box.innerHTML = '';
      var masterSec = h('div', { class: 'sec' }, h('h3', { text: 'Master' }));
      var m = (data && data.master) || {};
      if (m.spk && !m.spk.error) masterSec.appendChild(makeRow('__spk__', 'Speakers', 'Default output', m.spk.vol, m.spk.muted));
      if (m.mic && !m.mic.error) masterSec.appendChild(makeRow('__mic__', 'Microphone', 'Default input', m.mic.vol, m.mic.muted));
      var appsSec = h('div', { class: 'sec' }, h('h3', { text: 'Apps' }));
      var apps = (data && data.apps) || [];
      if (!apps.length) {
        appsSec.appendChild(h('div', { class: 'note', text: 'No apps are using Windows audio right now.' }));
      } else {
        apps.forEach(function (a) {
          appsSec.appendChild(makeRow(a.key, a.name, a.active ? 'Playing' : 'Idle', a.vol, a.muted));
        });
      }
      add(box, [masterSec, appsSec]);
    }
    function load() {
      box.innerHTML = '';
      box.appendChild(h('div', { class: 'sec' }, h('div', { class: 'note', text: 'Loading audio apps…' })));
      api('GET', 'audio/sessions', null, 8000).then(renderList, function (e) {
        box.innerHTML = '';
        box.appendChild(h('div', { class: 'sec' }, h('div', { class: 'note', text: e.message })));
      });
    }
    openSheet('Volume Mixer', [box], [
      h('button', { class: 'btn', style: 'margin-left:0', html: tdSvg('restore') + 'Refresh', onclick: load }),
      h('span', { class: 'sp' }),
      h('button', { class: 'btn primary', text: 'Done', onclick: closeSheet })
    ]);
    load();
  }

  // ------------------------------------------------------------------ Clipboard Sharer popup (PC <-> Tablet)
  function openClipboard() {
    if (MODE === 'ha') { toast('Clipboard sharer needs the PC on', true); return; }
    var pcBox = h('textarea', { class: 'clip-box', readonly: true, placeholder: '(PC clipboard is empty or not text)' });
    var sendBox = h('textarea', { class: 'clip-box', placeholder: 'Paste or type text here to send to the PC…' });
    var histEl = h('div', { class: 'list' });

    function drawData(r) {
      pcBox.value = (r && r.text) || '';
      histEl.innerHTML = '';
      var hist = (r && r.history) || [];
      if (!hist.length) {
        histEl.appendChild(h('div', { class: 'empty', text: 'No recent text copied on the PC yet' }));
        return;
      }
      hist.forEach(function (it) {
        var preview = String(it.text || '').replace(/\s+/g, ' ').trim();
        histEl.appendChild(h('div', { class: 'clip-item' },
          h('div', { class: 'clip-txt', translate: 'no', text: preview }),
          h('button', { class: 'btn', text: 'To tablet', onclick: function () { copyToTablet(it.text); } }),
          h('button', { class: 'btn', text: 'To PC', onclick: function () { sendToPc(it.text, false); } }),
          h('button', { class: 'btn primary', text: 'Paste PC', onclick: function () { sendToPc(it.text, true); } })));
      });
    }
    function load() {
      api('GET', 'clipboard', null, 8000).then(drawData, function (e) { toast(e.message, true); });
    }
    function sendToPc(text, paste) {
      if (!text) { toast('Enter or paste text first', true); return; }
      api('POST', 'clipboard', { text: text, paste: !!paste }, 8000).then(function (r) {
        if (!r.ok) { toast(r.error || 'Failed', true); return; }
        drawData(r);
        toast(r.msg || 'Done');
      }, function (e) { toast(e.message, true); });
    }

    var body = [
      sec('PC clipboard', pcBox,
        h('div', { class: 'chips', style: 'margin-top:8px' },
          h('button', { class: 'btn primary', style: 'margin-left:0', text: 'Copy to this device', onclick: function () { copyToTablet(pcBox.value); } }),
          h('button', { class: 'btn', html: tdSvg('restore') + 'Refresh', onclick: load }))),
      sec('Send to PC', sendBox,
        h('div', { class: 'chips', style: 'margin-top:8px' },
          h('button', { class: 'btn primary', style: 'margin-left:0', text: 'Copy to PC clipboard', onclick: function () { sendToPc(sendBox.value, false); } }),
          h('button', { class: 'btn', text: 'Paste into active window', onclick: function () { sendToPc(sendBox.value, true); } }),
          h('button', { class: 'btn', text: 'Clear', onclick: function () { sendBox.value = ''; } }))),
      sec('Recent PC clipboard history', histEl)
    ];
    openSheet('Clipboard sharer', body, [
      h('span', { class: 'sp' }),
      h('button', { class: 'btn primary', text: 'Done', onclick: closeSheet })
    ]);
    load();
  }

  // ------------------------------------------------------------------ Screen OCR popup (Windows built-in OCR)
  function openOcr() {
    if (MODE === 'ha') { toast('Screen OCR needs the PC on', true); return; }
    var mode = 'area', run = 0;
    var WAIT = { area: 'On the PC, drag over the text you want. Esc cancels.', window: 'Scanning active window…', screen: 'Scanning full screen…' };
    var statusEl = h('div', { class: 'note', style: 'margin-top:0' });
    var outBox = h('textarea', { class: 'clip-box', style: 'min-height:190px', placeholder: 'Recognised text appears here…' });
    var scanBtn = h('button', { class: 'btn primary', style: 'margin-left:0', html: tdSvg('ocr') + 'Scan again', onclick: function () { runScan(); } });

    function runScan() {
      var me = ++run;  // picking another area type starts a new scan; the old one's answer no longer counts
      scanBtn.disabled = true;
      statusEl.textContent = WAIT[mode];
      api('POST', 'ocr', { mode: mode, copy: true }, mode === 'area' ? 70000 : 25000).then(function (r) {
        if (me !== run) return;
        scanBtn.disabled = false;
        if (r.cancelled) { statusEl.textContent = 'Nothing selected.'; return; }
        if (!r.ok) { statusEl.textContent = r.error || 'OCR failed'; toast(r.error || 'OCR failed', true); return; }
        outBox.value = r.text || '';
        statusEl.textContent = r.text
          ? ('Found ' + r.text.length + ' characters' + (r.copied ? ' · copied to PC clipboard' : ''))
          : (mode === 'area' ? 'No readable text found there.' : 'No readable text found on screen.');
      }, function (e) {
        if (me !== run) return;
        scanBtn.disabled = false;
        statusEl.textContent = e.message;
        toast(e.message, true);
      });
    }

    var body = [
      sec('Capture',
        row('Area', seg([['area', 'Select area'], ['window', 'Active window'], ['screen', 'Full screen']], mode, function (v) { mode = v; runScan(); })),
        h('div', { class: 'chips', style: 'margin-top:8px' }, scanBtn)),
      sec('Recognised text', statusEl, outBox,
        h('div', { class: 'chips', style: 'margin-top:8px' },
          h('button', { class: 'btn primary', style: 'margin-left:0', text: 'Copy to this device', onclick: function () { copyToTablet(outBox.value); } }),
          h('button', { class: 'btn', text: 'Copy to PC clipboard', onclick: function () {
            if (!outBox.value) { toast('Nothing to copy', true); return; }
            api('POST', 'clipboard', { text: outBox.value, paste: false }).then(function (r) { toast(r.msg || 'Copied to PC', !r.ok); }, function (e) { toast(e.message, true); });
          } })))
    ];
    openSheet('Screen OCR', body, [
      h('span', { class: 'sp' }),
      h('button', { class: 'btn primary', text: 'Done', onclick: closeSheet })
    ]);
    runScan();
  }

  function openMixer() {
    if (IN_LAUNCHER) { // it has a tab for it; the page around the deck on a tablet doesn't
      try { window.parent.postMessage(JSON.stringify({ td: 'open-mixer' }), location.origin); return; } catch (e) { /* fallback */ }
    }
    if (!window.open('/mixer.html', '_blank')) toast('Open ' + location.origin + '/mixer.html in a browser');
  }

  // ------------------------------------------------------------------ embedded screensaver (works in PC-on & HA mode)
  var saverEl = $('#saver-frame'), saverOpen = false;
  function openSaver(scene) {
    showSaver('christmas.html', scene ? '&scene=' + encodeURIComponent(scene) : '', '#0b0809');
  }
  function showSaver(file, extra, color) {
    if (!saverEl) return;
    saverOpen = true;
    saverDay = ''; saverKey = ''; saverAuto = false;
    var verM = /[?&]v=([^&]+)/.exec(location.search || '');
    saverEl.src = file + '?embed=1' + (verM ? '&v=' + verM[1] : '') + extra;
    saverEl.className = '';
    saverEl.style.background = color ? '' : 'transparent'; // April Fools' cracks show over the deck
    if (color) {
      document.documentElement.style.setProperty('--bgend', color);
      toShell({ td: 'bg', color: color });
    }
    clearTimeout(sleepT); sleepT = null;
  }
  function closeSaver() {
    if (!saverEl || !saverOpen) return;
    saverOpen = false;
    saverDay = ''; saverKey = ''; saverAuto = false;
    saverEl.className = 'hidden';
    saverEl.src = 'about:blank';
    if (cfg) { applyTheme(); showLive(); }
    resetSleepTimer(true);
  }
  function dismissSaver() { // closed by a person: today's screen won't open by itself here again
    if (saverKey) markSeen(saverKey);
    if (saverDay) { try { localStorage.setItem('td-bday-seen', saverDay); } catch (e) { bdaySeen = saverDay; } }
    closeSaver();
  }
  window.addEventListener('message', function (e) {
    if (!e.data || !saverEl || e.source !== saverEl.contentWindow) return;
    if (e.data.td === 'saver-close') dismissSaver();
    else if (e.data.td === 'saver-touch') { lastUse = Date.now(); if (saverAuto) resetSleepTimer(true); }
  });
  document.addEventListener('keydown', function (e) {
    if (saverOpen && e.key === 'Escape') dismissSaver();
  });

  // ------------------------------------------------------------------ birthdays (Settings > Special days)
  // cfg.birthdays = [{ name, date: 'MM-DD' }]. On the day the birthday screen opens by itself, once per device,
  // and a cake button stays in the top bar; both are gone the next day.
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var saverDay = '', saverKey = '', saverAuto = false, bdaySeen = '', lastUse = 0; // lastUse: any touch, mouse or key (lastTouch, further up, is fingers only)
  function birthdays() { return cfg && Array.isArray(cfg.birthdays) ? cfg.birthdays : []; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function dayKey(d) { return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); }
  function birthdayNames(d) {
    var md = dayKey(d).slice(5), leap = new Date(d.getFullYear(), 1, 29).getMonth() === 1;
    return birthdays().filter(function (b) {
      return b && (b.date === md || (b.date === '02-29' && !leap && md === '02-28')); // 29 February in other years
    }).map(function (b) { return String(b.name || '').trim(); });
  }
  function openBirthday(names, day, auto) {
    showSaver('birthday.html', '#name=' + encodeURIComponent(names.filter(Boolean).join(' & ')), '#160d24');
    saverDay = day || ''; saverAuto = !!auto;
    if (saverAuto) resetSleepTimer(true);
  }
  function syncBirthday(quiet) {
    var now = new Date(), day = dayKey(now), names = birthdayNames(now), b = $('#btn-bday');
    if (b) {
      if (names.length && !b.innerHTML) b.innerHTML = tdSvg('cake');
      b.className = 'hbtn' + (names.length ? '' : ' hidden');
    }
    if (saverOpen && saverDay && (saverDay !== day || !names.length)) closeSaver();
    if (!names.length || IN_LAUNCHER || asleep || saverOpen || !canSleepNow()) return; // opening it again would restart the black-screen timer
    if (quiet && Date.now() - lastUse < 20000) return; // not while someone is pressing keys
    var seen = bdaySeen;
    try { seen = localStorage.getItem('td-bday-seen') || seen; } catch (e) { /* private mode */ }
    if (seen !== day) openBirthday(names, day, true);
  }

  // ------------------------------------------------------------------ other special days (specialdays.js has the dates, days.html the screens)
  // cfg.days = { on: [ids], country, names }. Same idea as birthdays: a day that's on opens by itself once per device and
  // keeps a button in the top bar. New Year's Eve may open once more just before midnight.
  var daysSeen = '', dayBtns = '';
  function seenDays() { try { return localStorage.getItem('td-days-seen') || daysSeen; } catch (e) { return daysSeen; } }
  function wasSeen(key) { return (',' + seenDays() + ',').indexOf(',' + key + ',') >= 0; }
  function markSeen(key) {
    if (wasSeen(key)) return;
    daysSeen = seenDays().split(',').filter(Boolean).slice(-15).concat([key]).join(',');
    try { localStorage.setItem('td-days-seen', daysSeen); } catch (e) { /* private mode: until it's reopened */ }
    syncDays(true);
  }
  function dayStamp(a, now) { return a.day.id + a.year + (a.day.id === 'newyear' && now >= new Date(a.year, 11, 31, 23, 50) ? '-midnight' : ''); }
  function openDay(id, key, auto) {
    var d = TD_DAYS.get(id), who = d.card && cfg.days && cfg.days.names ? cfg.days.names[id] : '';
    showSaver('days.html', '&day=' + id + (who ? '#name=' + encodeURIComponent(who) : ''), d.color);
    saverKey = key || ''; saverAuto = !!auto;
    if (saverAuto) resetSleepTimer(true);
  }
  function syncSpecial(quiet) {
    var now = new Date(), act = TD_DAYS.active(now, cfg && cfg.days), box = $('#btn-days'), i;
    // no button gives April Fools' away before it has been seen
    var shown = act.filter(function (a) { return a.day.id !== 'fools' || wasSeen(dayStamp(a, now)); });
    var ids = shown.map(function (a) { return a.day.id; }).join();
    if (box && ids !== dayBtns) {
      dayBtns = ids;
      box.innerHTML = '';
      shown.forEach(function (a) {
        add(box, h('button', { class: 'hbtn day', html: tdSvg(a.day.icon), title: a.day.name, 'aria-label': a.day.name, onclick: function () { maybeAutoFs(); openDay(a.day.id, dayStamp(a, new Date()), false); } }));
      });
    }
    if (saverOpen && saverKey && !act.some(function (a) { return saverKey.indexOf(a.day.id + a.year) === 0; })) closeSaver();
    if (IN_LAUNCHER || asleep || saverOpen || !canSleepNow()) return;
    if (quiet && Date.now() - lastUse < 20000) return; // not while someone is pressing keys
    for (i = 0; i < act.length; i++) if (!wasSeen(dayStamp(act[i], now))) { openDay(act[i].day.id, dayStamp(act[i], now), true); return; }
  }
  function syncDays(quiet) { syncBirthday(quiet); syncSpecial(quiet); }
  function countingDown() { // the idle black screen waits for midnight on New Year's Eve
    var d = new Date(), m = d.getHours() * 60 + d.getMinutes();
    return saverOpen && saverKey.indexOf('newyear') === 0 && (d.getMonth() === 11 && d.getDate() === 31 && m >= 1430 || d.getMonth() === 0 && d.getDate() === 1 && m < 10);
  }

  // ------------------------------------------------------------------ camera (RTSP) full screen
  // The PC turns the stream into JPEGs (stream.py). Each picture is asked for once the last one is on screen,
  // so a slow tablet skips pictures instead of falling behind.
  var camEl = $('#cam'), cam = null;
  function openCam(b) {
    closeCam();
    var me = { url: null, x: null, t: null, seq: 0 };
    var img = h('img', { alt: '' }), msg = h('div', { class: 'cmsg', text: 'Connecting to the camera…' });
    cam = me;
    camEl.innerHTML = '';
    // recording runs on the PC, so it carries on when the camera is closed here, until Stop
    var recT = h('span', { class: 'crt', translate: 'no' }), recL = h('span', { text: 'Record' }), recBusy = false;
    var recB = h('button', { class: 'crec', onclick: record }, h('i'), recL, recT);
    var pad = h('div', { class: 'cpad hidden' });
    // each tablet or PC keeps its own picture size, for all cameras; until it picks one, the key's
    var SIZES = [['small', 'Small', 'for old tablets'], ['standard', 'Normal', '1280 wide'], ['large', 'Large', '1920 wide'], ['max', 'Largest', 'all the camera sends']];
    var size = '';
    try { size = localStorage.getItem('td-cam-size') || ''; } catch (e) { /* private mode */ }
    if (!SIZES.some(function (o) { return o[0] === size; })) size = SIZES.some(function (o) { return o[0] === b.action.size; }) ? b.action.size : 'standard';
    var sizes = h('div', { class: 'csizes hidden' });
    var sizeB = h('button', { class: 'csize', text: 'Size', onclick: function () { drawSizes(); sizes.className = 'csizes' + (sizes.className === 'csizes' ? ' hidden' : ''); } });
    [['up', '▲', 'Move the camera up'], ['left', '◀', 'Move the camera left'], ['right', '▶', 'Move the camera right'], ['down', '▼', 'Move the camera down']].forEach(function (w) {
      add(pad, h('button', { class: 'c' + w[0], text: w[1] + '\uFE0E', 'aria-label': w[2], onclick: function () { move(w[0]); } }));
    });
    add(camEl, [img, msg, h('div', { class: 'cbar' }, h('button', { text: '← Back', onclick: closeCam }), h('span', { class: 'cname', translate: 'no', text: b.label || '' }), sizeB, recB), pad, sizes]);
    function drawSizes() {
      sizes.innerHTML = '';
      SIZES.forEach(function (o) {
        add(sizes, h('button', { class: o[0] === size ? 'on' : '', onclick: function () { pick(o[0]); } }, h('b', { text: o[1] }), h('span', { text: o[2] })));
      });
    }
    function pick(s) {
      sizes.className = 'csizes hidden';
      if (s === size) return;
      size = s;
      try { localStorage.setItem('td-cam-size', s); } catch (e) { /* private mode: until the camera is closed */ }
      me.seq = 0;
      if (me.x && me.x.readyState !== 4) { me.x.abort(); later(0); } // else the picture being shown asks for the next one
    }
    var recAt = 0; // when the recording started by this device's clock, 0 = not recording
    function showRec() {
      var on = !!recAt, s = on ? Math.max(0, Math.floor((Date.now() - recAt) / 1000)) : 0;
      recB.className = 'crec' + (on ? ' on' : '') + (recBusy ? ' busy' : '');
      recL.textContent = recBusy ? (on ? 'Saving…' : 'Starting…') : on ? 'Stop' : 'Record';
      recT.textContent = on ? Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + s % 60 : '';
    }
    function record() {
      if (recBusy) return;
      var on = !recAt;
      recBusy = true;
      showRec();
      api('POST', 'stream/record', { key: b.id, on: on }, 30000).then(function (d) {
        if (!d.ok) throw new Error(d.error);
        recBusy = false;
        recAt = on ? Date.now() : 0;
        if (on) toast(d.before > 1 ? 'Recording on the PC, with the last ' + d.before + ' seconds' : 'Recording on the PC');
        else if (d.file) toast('Saved on the PC in ' + d.folder);
        showRec();
      }).catch(function (e) { recBusy = false; showRec(); toast(e.message, true); info(); });
    }
    var moving1 = false;
    function move(way) {
      if (moving1) return;
      moving1 = true;
      api('POST', 'stream/move', { key: b.id, way: way }).then(function (d) {
        moving1 = false;
        if (!d.ok) toast(d.error, true);
      }, function (e) { moving1 = false; toast(e.message, true); });
    }
    function info(first) { // whether it's recording (perhaps started on another device), and once: whether it can be moved
      if (cam !== me) return;
      api('GET', 'stream/info?key=' + encodeURIComponent(b.id) + (first ? '&move=1' : '')).then(function (d) {
        if (cam !== me) return;
        if (d.move) pad.className = 'cpad';
        if (recBusy) return;
        if (d.ended && recAt) { api('POST', 'stream/record', { key: b.id, on: false }).then(function (r) { toast('The recording ended. What it got is on the PC in ' + r.folder, true); }, function () { /* nothing to tell */ }); }
        if (typeof d.rec !== 'number') recAt = 0;
        else if (!recAt || Math.abs(Date.now() - recAt - d.rec * 1000) > 3000) recAt = Date.now() - d.rec * 1000;
        showRec();
      }, function () { /* the picture says so too */ });
    }
    var ticks = 0;
    me.tick = setInterval(function () { if (document.hidden) return; if (recAt) showRec(); if (++ticks % 4 === 0) info(); }, 1000);
    info(true);
    camEl.className = '';
    document.documentElement.style.setProperty('--bgend', '#000000');
    toShell({ td: 'bg', color: '#000000' });
    function later(ms) { clearTimeout(me.t); me.t = setTimeout(next, ms); }
    function problem(text) { if (cam !== me) return; msg.textContent = text + ' Trying again…'; later(3000); }
    function next() {
      if (cam !== me) return;
      if (document.hidden) { later(500); return; }
      var x = me.x = new XMLHttpRequest();
      x.open('GET', '/api/stream/frame?key=' + encodeURIComponent(b.id) + '&after=' + me.seq + '&size=' + size);
      x.responseType = 'blob';
      x.timeout = 12000;
      x.onload = function () {
        if (cam !== me) return;
        if (x.status === 204) { later(0); return; }
        if (x.status !== 200) {
          var rd = new FileReader();
          rd.onload = function () {
            var d = null;
            try { d = JSON.parse(rd.result); } catch (e) { d = null; }
            me.seq = 0;
            problem(((d && d.error) || 'The camera isn\'t working') + '.');
          };
          rd.readAsText(x.response);
          return;
        }
        me.seq = +x.getResponseHeader('X-Seq') || 0;
        var old = me.url;
        me.url = URL.createObjectURL(x.response);
        img.onload = function () { if (old) URL.revokeObjectURL(old); old = null; if (msg.textContent) msg.textContent = ''; later(0); };
        img.onerror = function () { if (old) URL.revokeObjectURL(old); old = null; later(200); };
        img.src = me.url;
      };
      x.onerror = function () { problem('Can\'t reach the PC.'); };
      x.ontimeout = function () { problem('The PC took too long to answer.'); };
      x.send();
    }
    next();
  }
  function closeCam() {
    var c = cam;
    if (!c) return;
    cam = null;
    clearTimeout(c.t);
    clearInterval(c.tick);
    if (c.x) c.x.abort();
    camEl.className = 'hidden';
    camEl.innerHTML = '';
    if (c.url) URL.revokeObjectURL(c.url);
    if (cfg) { applyTheme(); showLive(); }
    resetSleepTimer(true);
  }
  document.addEventListener('keydown', function (e) { if (cam && e.key === 'Escape') closeCam(); });

  // ------------------------------------------------------------------ idle black screen (per-device, off by default)
  var sleepEl = $('#sleep'), sleepT = null, sleepHideT = null, asleep = false, lastAct = 0, lastMonitorsOn = null, sleepDue = false;
  function syncMonitorSleep(monOn) {
    if (typeof monOn !== 'boolean' || IN_LAUNCHER || MODE !== 'pc') return;
    var prev = lastMonitorsOn;
    lastMonitorsOn = monOn;
    if (!sleepWithMonitors()) return;
    if (monOn) sleepDue = false;
    if (monOn === false && prev !== false) {
      if (!asleep && canSleepNow()) enterSleep(); else sleepDue = !asleep;
    } else if (sleepDue && !asleep && canSleepNow() && Date.now() - lastUse > 20000) { // a camera or Settings was open: now it can
      sleepDue = false;
      enterSleep();
    } else if (monOn === true && prev === false) {
      if (asleep) wakeSleep();
    }
  }
  function canSleepNow() {
    if (editing || moving || (saverOpen && !saverAuto) || cam || document.hidden) return false;
    var sw = $('#sheet-wrap'), tr = $('#tour');
    if (sw && sw.className.indexOf('hidden') < 0) return false;
    if (tr && tr.className.indexOf('hidden') < 0) return false;
    return true;
  }
  function enterSleep() {
    if (!sleepEl || asleep) return;
    clearTimeout(sleepT); sleepT = null;
    clearTimeout(sleepHideT); sleepHideT = null;
    if (saverOpen) closeSaver(); // a birthday screen nobody closed: it's back after waking
    asleep = true;
    sleepEl.className = '';
    document.documentElement.style.setProperty('--bgend', '#000000');
    toShell({ td: 'bg', color: '#000000' });
    setTimeout(function () { if (asleep) sleepEl.className = 'on'; }, 20);
  }
  function wakeSleep(e) {
    if (e) {
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
    }
    if (!asleep) return;
    asleep = false;
    sleepEl.className = '';
    if (cfg) applyTheme();
    clearTimeout(sleepHideT);
    // Keep overlay swallowing any trailing click/tap for 350 ms so waking never triggers a key underneath
    sleepHideT = setTimeout(function () { if (!asleep) { sleepEl.className = 'hidden'; syncDays(); } }, 350);
    resetSleepTimer(true);
  }
  function resetSleepTimer(force) {
    if (asleep) { clearTimeout(sleepT); sleepT = null; return; }
    var sec = sleepSec();
    if (!sec) { clearTimeout(sleepT); sleepT = null; return; }
    var now = Date.now();
    if (!force && sleepT && now - lastAct < 1000) return;
    lastAct = now;
    clearTimeout(sleepT);
    sleepT = setTimeout(function () {
      sleepT = null;
      if (canSleepNow() && !countingDown()) enterSleep();
      else resetSleepTimer(true);
    }, sec * 1000);
  }
  if (sleepEl) {
    sleepEl.addEventListener('touchstart', wakeSleep, false);
    sleepEl.addEventListener('mousedown', wakeSleep, false);
    sleepEl.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); }, false);
  }
  ['touchstart', 'mousedown', 'keydown', 'mousemove'].forEach(function (ev) {
    document.addEventListener(ev, function () {
      lastUse = Date.now();
      if (asleep && ev === 'keydown') { wakeSleep(); return; }
      resetSleepTimer(false);
    }, true);
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && !asleep) resetSleepTimer(true);
    if (!document.hidden) { syncXmasBtn(); syncDays(); }
  });

  function isChristmasSeason() {
    var d = new Date();
    return d.getMonth() === 11 && d.getDate() <= 26;
  }
  function syncXmasBtn() {
    var b = $('#btn-xmas');
    if (!b) return;
    if (isChristmasSeason()) {
      if (!b.innerHTML) b.innerHTML = tdSvg('tree');
      b.className = 'hbtn';
    } else {
      b.className = 'hbtn hidden';
    }
  }

  // ------------------------------------------------------------------ boot
  $('#btn-edit').innerHTML = tdSvg('pencil');
  $('#btn-settings').innerHTML = tdSvg('gear');
  $('#btn-edit').addEventListener('click', function () { setEditing(!editing); });
  $('#btn-settings').addEventListener('click', openSettings);
  if ($('#btn-xmas')) {
    syncXmasBtn();
    $('#btn-xmas').addEventListener('click', function () { maybeAutoFs(); openSaver(''); });
    setInterval(syncXmasBtn, 3600000);
  }
  if ($('#btn-bday')) {
    $('#btn-bday').addEventListener('click', function () {
      var now = new Date();
      maybeAutoFs();
      openBirthday(birthdayNames(now), dayKey(now), false);
    });
    setInterval(function () { syncDays(true); }, 20000);
  }
  if ($('#btn-fs')) {
    syncFsBtn();
    $('#btn-fs').addEventListener('click', function () {
      if (isFullscreen()) exitFullscreen(); else enterFullscreen();
    });
    var onFsChange = function () {
      syncFsBtn();
      setTimeout(function () { if (cfg) render(); }, 60);
    };
    var fsDocs = [document];
    if (fsDoc() !== document) fsDocs.push(fsDoc());
    fsDocs.forEach(function (d) {
      ['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange'].forEach(function (ev) {
        try { d.addEventListener(ev, onFsChange); } catch (e) { /* ignored */ }
      });
    });
  }

  // ------------------------------------------------------------------ Home Assistant-only mode (PC off)
  // The shell (hosted on Home Assistant) shows this deck while the PC doesn't answer. It runs from HA's own
  // address, so it calls HA's API directly with the token the PC deck handed over (Settings > Home Assistant
  // when the PC is off). Entities on the blocklist are never read or called.
  var HA = null; // { token, blocklist }
  // a voice typing key that loads and unloads does what it says it will: unload only when it's loaded
  function dictAct(a) {
    return a.type === 'dictate' && a.both ? { type: 'dictate', do: (live.dictate || {}).model === 'ready' ? 'unload' : 'load' } : a;
  }
  function runAction(a) {
    if (MODE !== 'ha') return api('POST', 'run', { action: dictAct(a) }, 200000);
    if (a.type === 'ha') {
      return haCall(a.entity || '', a.service || 'toggle').then(function () { return { ok: true }; },
        function (e) { return { ok: false, error: e.message }; });
    }
    return Promise.resolve({ ok: false, error: 'The PC is off: only Home Assistant keys work right now' });
  }
  function haBlocked(entity) { return ((HA && HA.blocklist) || []).concat(haBlock).indexOf(entity) >= 0; }
  function haReq(method, path, body) {
    return new Promise(function (resolve, reject) {
      if (!HA || !HA.token) return reject(new Error('Home Assistant isn\'t set up on this tablet'));
      var x = new XMLHttpRequest();
      x.open(method, '/api/' + path); // same address as Home Assistant
      x.timeout = 8000;
      x.setRequestHeader('Authorization', 'Bearer ' + HA.token);
      x.setRequestHeader('Content-Type', 'application/json');
      x.onload = function () {
        if (x.status === 401) return reject(new Error('Home Assistant refused the token: set it up again from Settings while the PC is on'));
        if (x.status >= 400) return reject(new Error('Home Assistant said ' + x.status));
        var d = null;
        try { d = JSON.parse(x.responseText); } catch (e) { d = null; }
        resolve(d);
      };
      x.onerror = function () { reject(new Error('Can\'t reach Home Assistant')); };
      x.ontimeout = function () { reject(new Error('Home Assistant took too long to answer')); };
      x.send(body ? JSON.stringify(body) : null);
    });
  }
  // same mapping as the server's HA.call
  function haCall(entity, service) {
    if (!/^[a-z_]+\.[a-z0-9_]+$/.test(entity)) return Promise.reject(new Error('Bad entity'));
    if (haBlocked(entity)) return Promise.reject(new Error(entity + ' is blocked on this deck'));
    if (service === 'info') return Promise.resolve(null);
    var domain = entity.split('.')[0], sd = domain, sn = service;
    if (service.indexOf('.') >= 0) { sd = service.split('.')[0]; sn = service.split('.')[1]; }
    else if (service === 'toggle' && (domain === 'button' || domain === 'input_button')) sn = 'press';
    else if (service === 'toggle' && domain === 'scene') sn = 'turn_on';
    return haReq('POST', 'services/' + sd + '/' + sn, { entity_id: entity }).then(function () { pollSoon(400); });
  }
  // the bits of a state a key shows (same as the server's ha_brief)
  function haBrief(s) {
    var a = s.attributes || {}, d = { state: s.state, name: a.friendly_name || s.entity_id };
    [['unit_of_measurement', 'unit'], ['device_class', 'dc'], ['start_time', 'start'], ['message', 'msg'],
      ['temperature', 'temp'], ['temperature_unit', 'tunit']].forEach(function (p) { if (a[p[0]] !== undefined && a[p[0]] !== null) d[p[1]] = a[p[0]]; });
    return d;
  }
  function bootHa() {
    var raw = null;
    try {
      raw = localStorage.getItem('td-layout');
      HA = JSON.parse(localStorage.getItem('td-ha') || 'null');
      haBlock = JSON.parse(localStorage.getItem('td-block') || '[]');
    } catch (e) { raw = null; }
    if (!raw) { $('#pagename').textContent = 'Open TapDeck while the PC is on first'; toShell({ td: 'ready' }); return; }
    cfg = JSON.parse(raw);
    haReady = !!(HA && HA.token);
    var p = 0;
    try { p = +(localStorage.getItem('td-page') || 0); } catch (e) { p = 0; }
    page = Math.min(Math.max(0, p || 0), cfg.pages.length - 1);
    render();
    $('#conn').className = 'ha';
    toShell({ td: 'ready' });
    resetSleepTimer(true);
    poll();
    syncDays();
  }
  function pollHa() {
    polling = true;
    var ents = haOnPage().filter(function (e) { return !haBlocked(e); });
    var done = function (m) { live = { ha: m }; showLive(); polling = false; pollSoon(3000); };
    if (!HA || !ents.length) { done({}); return; }
    Promise.all(ents.map(function (e) {
      return haReq('GET', 'states/' + e).then(function (s) { return s ? [e, haBrief(s)] : null; }, function () { return null; });
    })).then(function (rows) {
      var m = {};
      rows.forEach(function (r) { if (r) m[r[0]] = r[1]; });
      done(m);
    });
  }

  function boot() {
    if (MODE === 'ha') { bootHa(); return; }
    api('GET', 'config').then(function (r) {
      cfg = r.config; cfgRev = r.rev; base = JSON.stringify(cfg); haReady = r.ha; vramReady = !!r.vram; haBlock = r.haBlocklist || [];
      var p = 0;
      try { p = +(localStorage.getItem('td-page') || 0); } catch (e) { p = 0; }
      page = Math.min(Math.max(0, p || 0), cfg.pages.length - 1);
      render();
      setOnline(true);
      toShell({ td: 'ready' });
      shareLayout();
      resetSleepTimer(true);
      poll();
      if (/[?&]tour=1\b/.test(location.search)) startTour(0);
      syncDays();
    }, function (e) {
      if (window.TD_AUTH && TD_AUTH.isShown()) return;
      setOnline(false);
      $('#pagename').textContent = 'Waiting for the PC…';
      toast(e.message, true);
      setTimeout(boot, 4000);
    });
  }
  // ------------------------------------------------------------------ guided tour (?tour=1 or Settings > Quick guide)
  var DECK_TOUR = [
    { el: '#hdr-left', title: '1. Switch pages', text: 'Swipe left or right anywhere on the deck (or tap these dots at top-left) to flip between pages like PC, Apps, Soundboard and Home.' },
    { el: '#deck', title: '2. Tap & long-press keys', text: 'Tap any key to trigger it. Long-press any key (or an empty slot) to change its label, icon, colour, or action.' },
    { el: '#btn-edit', title: '3. Edit mode & adding keys', text: 'Tap this pencil icon to enter Edit mode. Tap any + slot to add a new key, tap a key to edit or Move it onto another page, or use the top bar to Rename, resize Grid, add a New page, reorder or delete pages.' },
    { el: '#btn-settings', title: '4. Themes, grid & settings', text: 'Tap this cog icon to pick a theme, set the default grid size, choose which PC stats show in the top bar, or configure Home Assistant.' }
  ];
  var tourIdx = -1;
  function clearTourHi() {
    Array.prototype.forEach.call(document.querySelectorAll('.tour-hi'), function (el) { el.classList.remove('tour-hi'); });
  }
  function closeTour() {
    tourIdx = -1;
    clearTourHi();
    var box = $('#tour');
    if (box) box.className = 'hidden';
  }
  function startTour(i) {
    tourIdx = Math.max(0, Math.min(DECK_TOUR.length - 1, i));
    clearTourHi();
    var step = DECK_TOUR[tourIdx], target = $(step.el), box = $('#tour');
    if (target) target.classList.add('tour-hi');
    box.className = '';
    box.innerHTML = '';
    var last = tourIdx === DECK_TOUR.length - 1;
    add(box, [
      h('div', { class: 'th' }, h('b', { text: step.title }), h('span', { text: (tourIdx + 1) + ' of ' + DECK_TOUR.length })),
      h('p', { text: step.text }),
      h('div', { class: 'ta' },
        h('div', { class: 'left' }, h('button', { style: 'margin:0', text: 'Skip', onclick: closeTour })),
        tourIdx > 0 ? h('button', { text: 'Back', onclick: function () { startTour(tourIdx - 1); } }) : null,
        h('button', { class: 'primary', text: last ? 'Done' : 'Next', onclick: function () { if (last) closeTour(); else startTour(tourIdx + 1); } }))
    ]);
  }

  // ------------------------------------------------------------------ Drag & drop Windows shortcuts (.lnk / .url) or links onto deck
  (function initShortcutDrop() {
    var dragDepth = 0, hiKey = null;
    function clearDropUi() {
      dragDepth = 0;
      deck.classList.remove('drop-on');
      if (hiKey) { hiKey.classList.remove('drop-hi'); hiKey = null; }
    }
    function canDropNow() {
      if (MODE === 'ha' || !cfg || !cfg.pages[page]) return false;
      if (isPadPage(cfg.pages[page])) return false;
      var sw = $('#sheet-wrap');
      if (sw && sw.className.indexOf('hidden') < 0) return false;
      return true;
    }
    function hasPayload(e) {
      var dt = e.dataTransfer;
      if (!dt || !dt.types) return false;
      for (var i = 0; i < dt.types.length; i++) {
        var t = dt.types[i];
        if (t === 'Files' || t === 'text/uri-list' || t === 'text/plain') return true;
      }
      return false;
    }
    function readFileB64(file) {
      return new Promise(function (resolve, reject) {
        var fr = new FileReader();
        fr.onload = function () { resolve(String(fr.result || '')); };
        fr.onerror = function () { reject(new Error('Could not read ' + file.name)); };
        fr.readAsDataURL(file);
      });
    }
    function addButtonToPage(spec, preferredSlot) {
      var p = cfg.pages[page];
      if (!p || isPadPage(p)) return -1;
      var n = slots(p);
      while (p.buttons.length < n) p.buttons.push(null);
      var idx = -1;
      if (preferredSlot >= 0 && preferredSlot < n && !p.buttons[preferredSlot]) {
        idx = preferredSlot;
      } else {
        for (var k = 0; k < n; k++) { if (!p.buttons[k]) { idx = k; break; } }
      }
      if (idx < 0) return -1;
      p.buttons[idx] = {
        id: uid(),
        label: spec.label || 'App',
        icon: spec.icon || { type: 'svg', value: 'app' },
        action: spec.action
      };
      return idx;
    }
    function getWebView2() {
      try {
        if (window.chrome && window.chrome.webview && window.chrome.webview.postMessageWithAdditionalObjects) return window.chrome.webview;
        if (window.parent && window.parent !== window && window.parent.chrome && window.parent.chrome.webview && window.parent.chrome.webview.postMessageWithAdditionalObjects) {
          return window.parent.chrome.webview;
        }
      } catch (e) { /* cross-origin */ }
      return null;
    }
    function getLauncherApi() {
      try {
        if (window.pywebview && window.pywebview.api && window.pywebview.api.take_dropped_paths) return window.pywebview.api;
        if (window.parent && window.parent !== window && window.parent.pywebview && window.parent.pywebview.api && window.parent.pywebview.api.take_dropped_paths) {
          return window.parent.pywebview.api;
        }
      } catch (e) { /* cross-origin */ }
      return null;
    }
    function takeNativePaths(files) {
      var wv = getWebView2(), lapi = getLauncherApi();
      if (!wv || !lapi || !files.length) return Promise.resolve([]);
      try {
        wv.postMessageWithAdditionalObjects('FilesDropped', files);
      } catch (e) {
        return Promise.resolve([]);
      }
      return new Promise(function (resolve) {
        setTimeout(function () {
          try {
            Promise.resolve(lapi.take_dropped_paths()).then(function (list) {
              resolve(Array.isArray(list) ? list : []);
            }, function () { resolve([]); });
          } catch (e) { resolve([]); }
        }, 40);
      });
    }
    function resolveOneFile(file, nativePath) {
      if (nativePath) {
        return api('POST', 'shortcut/resolve', { name: file.name || '', path: nativePath }, 20000);
      }
      var ext = (file.name || '').toLowerCase();
      var wantBytes = /\.(lnk|url)$/.test(ext) && file.size > 0 && file.size <= 512 * 1024;
      var p = wantBytes ? readFileB64(file) : Promise.resolve('');
      return p.then(function (data) {
        var body = { name: file.name || '', data: data };
        if (file.path) body.path = file.path;
        return api('POST', 'shortcut/resolve', body, 20000);
      });
    }

    // Always block browser/WebView2 default file-open navigation on dragover/drop
    document.addEventListener('dragover', function (e) { e.preventDefault(); }, true);
    document.addEventListener('drop', function (e) { e.preventDefault(); }, true);

    window.addEventListener('dragenter', function (e) {
      if (!canDropNow() || !hasPayload(e)) return;
      e.preventDefault();
      dragDepth++;
      deck.classList.add('drop-on');
    }, false);
    window.addEventListener('dragover', function (e) {
      if (!canDropNow() || !hasPayload(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      deck.classList.add('drop-on');
      var k = e.target && e.target.closest ? e.target.closest('.key.empty') : null;
      if (k !== hiKey) {
        if (hiKey) hiKey.classList.remove('drop-hi');
        hiKey = k;
        if (hiKey) hiKey.classList.add('drop-hi');
      }
    }, false);
    window.addEventListener('dragleave', function (e) {
      if (!dragDepth) return;
      dragDepth--;
      if (dragDepth <= 0) clearDropUi();
    }, false);
    window.addEventListener('drop', function (e) {
      if (!canDropNow() || !hasPayload(e)) { clearDropUi(); return; }
      e.preventDefault();
      var targetEl = e.target && e.target.closest ? e.target.closest('.key.empty') : null;
      var preferredSlot = (targetEl && +targetEl.getAttribute('data-p') === page) ? +targetEl.getAttribute('data-i') : -1;
      clearDropUi();

      var dt = e.dataTransfer;
      var files = dt && dt.files && dt.files.length ? Array.prototype.slice.call(dt.files) : [];
      var startJobs;
      if (files.length) {
        startJobs = takeNativePaths(files).then(function (npaths) {
          return files.map(function (f, idx) { return resolveOneFile(f, npaths[idx] || ''); });
        });
      } else if (dt) {
        var uri = (dt.getData('text/uri-list') || dt.getData('text/plain') || '').trim().split(/\r?\n/)[0];
        if (uri && /^[a-z][a-z0-9+.-]*:\/\//i.test(uri)) {
          startJobs = Promise.resolve([api('POST', 'shortcut/resolve', { url: uri }, 15000)]);
        } else {
          return;
        }
      } else {
        return;
      }

      startJobs.then(function (jobs) {
        if (!jobs || !jobs.length) return;
        var added = [], firstErr = '';
        var chain = Promise.resolve();
        jobs.forEach(function (jobP, ji) {
          chain = chain.then(function () { return jobP; }).then(function (r) {
            if (!r || !r.ok) { if (!firstErr) firstErr = (r && r.error) || 'Could not add shortcut'; return; }
            var slot = addButtonToPage(r, ji === 0 ? preferredSlot : -1);
            if (slot < 0) { if (!firstErr) firstErr = 'No empty slots left on this page'; return; }
            added.push(r.label);
          }, function (err) {
            if (!firstErr) firstErr = err.message || 'Could not add shortcut';
          });
        });
        chain.then(function () {
          if (added.length) {
            save();
            render();
            toast(added.length === 1 ? ('Added ' + added[0]) : ('Added ' + added.length + ' shortcuts'));
          } else if (firstErr) {
            toast(firstErr, true);
          }
        });
      });
    }, false);
  })();

  boot();
})();
