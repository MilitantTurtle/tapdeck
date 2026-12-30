/* TapDeck optional password unlock (loaded on app/mixer/launcher/setup). Plain ES5 for iOS 12 Safari.
   Uses an HttpOnly cookie (td_auth) set by the server, plus a localStorage/sessionStorage token sent in
   X-TapDeck-Auth so cross-origin iframes (Home Assistant PC-off shell on iOS Safari) work even when
   third-party cookies are blocked. Localhost (this PC) never requires a password. */
(function () {
  'use strict';
  var HA_MODE = /[?&]mode=ha\b/.test(location.search || '');
  var KEY = 'td-auth';
  var IN_FRAME = window.parent !== window;
  var SHELL_M = /[?&]shell=([^&]+)/.exec(location.search || '');
  var SHELL_ORIG = SHELL_M ? decodeURIComponent(SHELL_M[1]).replace(/\/+$/, '') : '';
  var REMOTE_SHELL = IN_FRAME && !!SHELL_ORIG && SHELL_ORIG.toLowerCase() !== (location.protocol + '//' + location.host).toLowerCase();
  var memTok = '';

  function toShell(m) {
    if (!IN_FRAME) return;
    var orig = SHELL_ORIG || (location.protocol + '//' + location.host);
    try { window.parent.postMessage(JSON.stringify(m), orig); } catch (e) { /* ignore */ }
  }

  // Pick up a token handed down by a cross-origin shell (e.g. Home Assistant on iOS 12, where
  // third-party iframe cookies and localStorage don't survive closing the home-screen app).
  if (!HA_MODE) {
    var hm = /(?:^#|&)td-auth=([^&]+)/.exec(location.hash || '');
    if (hm) {
      try { memTok = decodeURIComponent(hm[1]); } catch (e) { memTok = ''; }
      if (memTok) {
        try { localStorage.setItem(KEY, memTok); } catch (e) { /* private mode */ }
      }
      try {
        var rest = (location.hash || '').replace(/(^#|&)td-auth=[^&]*/g, function (_, p) { return p === '#' ? '#' : ''; }).replace(/^#&/, '#');
        if (rest === '#') rest = '';
        if (window.history && history.replaceState) history.replaceState(null, '', location.pathname + location.search + rest);
      } catch (e) { /* ignore */ }
    }
  }

  function readTok() {
    if (memTok) return memTok;
    try { return sessionStorage.getItem(KEY) || localStorage.getItem(KEY) || ''; } catch (e) { return ''; }
  }
  function saveTok(tok, remember) {
    memTok = tok || '';
    try { localStorage.removeItem(KEY); sessionStorage.removeItem(KEY); } catch (e) { /* private mode */ }
    if (REMOTE_SHELL) toShell({ td: 'auth', token: (tok && remember !== false) ? tok : '' });
    if (!tok) return;
    try {
      if (remember === false) sessionStorage.setItem(KEY, tok);
      else localStorage.setItem(KEY, tok);
    } catch (e) { /* private mode */ }
  }
  function clearTok() { saveTok('', false); }
  function t(s) { return window.TD_LANG ? window.TD_LANG.t(s) : s; }
  function isApiUrl(url) {
    var s = String(url || '');
    return s.indexOf('/api/') === 0 || s.indexOf(location.origin + '/api/') === 0;
  }
  function isLoginUrl(url) {
    var s = String(url || '');
    return s.indexOf('/api/auth/login') >= 0;
  }

  var modal = null, shown = false;
  function notifyShellReady() {
    toShell({ td: 'ready' });
  }
  function injectStyle() {
    if (document.getElementById('td-auth-css')) return;
    var st = document.createElement('style');
    st.id = 'td-auth-css';
    st.textContent =
      '#td-auth{position:fixed;left:0;top:0;right:0;bottom:0;z-index:200;background:rgba(10,14,20,.88);' +
      'display:flex;align-items:center;justify-content:center;padding:18px;font-family:-apple-system,"SF Pro Text","Segoe UI",Roboto,sans-serif}' +
      '#td-auth.hidden{display:none}' +
      '#td-auth-card{width:360px;max-width:100%;background:#1b222c;color:#eef2f6;border:1px solid rgba(255,255,255,.14);' +
      'border-radius:18px;padding:24px 22px 20px;box-shadow:0 22px 60px rgba(0,0,0,.55);text-align:center}' +
      '#td-auth-ic{width:44px;height:44px;margin:0 auto 10px;color:#38bdf8}' +
      '#td-auth-ic svg{width:100%;height:100%;display:block}' +
      '#td-auth-card h2{margin:0 0 6px;font-size:20px;font-weight:700}' +
      '#td-auth-card p{margin:0 0 16px;font-size:13.5px;color:rgba(238,242,246,.68);line-height:1.4}' +
      '#td-auth-pw{width:100%;height:46px;padding:0 14px;border-radius:12px;border:1px solid rgba(255,255,255,.18);' +
      'background:#11161d;color:#fff;font-size:16px;font-family:inherit;box-sizing:border-box;-webkit-appearance:none}' +
      '#td-auth-pw:focus{outline:none;border-color:#38bdf8;box-shadow:0 0 0 2px rgba(56,189,248,.3)}' +
      '#td-auth-rem{display:flex;align-items:center;justify-content:center;margin:12px 0 14px;font-size:14px;color:rgba(238,242,246,.82);cursor:pointer}' +
      '#td-auth-rem input{width:18px;height:18px;margin:0 8px 0 0}' +
      '#td-auth-go{width:100%;height:46px;border-radius:12px;border:0;background:#22a6c9;color:#fff;font-size:16px;font-weight:700;' +
      'font-family:inherit;cursor:pointer}' +
      '#td-auth-go[disabled]{opacity:.55}' +
      '#td-auth-err{min-height:18px;margin-top:10px;font-size:13.5px;color:#f87171}';
    (document.head || document.documentElement).appendChild(st);
  }
  function showPrompt(msg) {
    if (HA_MODE) return;
    notifyShellReady();
    if (shown && modal) {
      var err = document.getElementById('td-auth-err');
      if (err && msg) err.textContent = msg;
      return;
    }
    shown = true;
    injectStyle();
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'td-auth';
      modal.innerHTML =
        '<form id="td-auth-card" autocomplete="on">' +
        '<div id="td-auth-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
        '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg></div>' +
        '<h2>' + t('TapDeck is locked') + '</h2>' +
        '<p>' + t('Enter the TapDeck password to unlock this device.') + '</p>' +
        '<input id="td-auth-pw" type="password" placeholder="' + t('Password') + '" autocomplete="current-password" required>' +
        '<label id="td-auth-rem"><input id="td-auth-chk" type="checkbox" checked>' + t('Remember on this device') + '</label>' +
        '<button id="td-auth-go" type="submit">' + t('Unlock') + '</button>' +
        '<div id="td-auth-err"></div>' +
        '</form>';
      (document.body || document.documentElement).appendChild(modal);
      var form = document.getElementById('td-auth-card');
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var pw = document.getElementById('td-auth-pw');
        var chk = document.getElementById('td-auth-chk');
        var btn = document.getElementById('td-auth-go');
        var err = document.getElementById('td-auth-err');
        if (!pw.value) { err.textContent = t('Enter the password'); pw.focus(); return; }
        btn.disabled = true;
        err.textContent = '';
        var x = new XMLHttpRequest();
        x.open('POST', '/api/auth/login');
        x.timeout = 15000;
        x.setRequestHeader('Content-Type', 'application/json');
        x.onload = function () {
          btn.disabled = false;
          var d = null;
          try { d = JSON.parse(x.responseText); } catch (ex) { d = null; }
          if (x.status === 200 && d && d.ok) {
            // iOS 12 leaves the keyboard up for good if the box goes away while it is still selected,
            // so let go of it first and give the keyboard time to slide down.
            btn.disabled = true;
            pw.blur();
            setTimeout(function () {
              var tok = d.token || '';
              var rem = !!(chk && chk.checked);
              saveTok(tok, rem);
              shown = false;
              modal.className = 'hidden';
              if (REMOTE_SHELL && tok) {
                try { location.hash = 'td-auth=' + encodeURIComponent(tok); } catch (e) { /* ignore */ }
              }
              location.reload();
            }, 400);
          } else {
            err.textContent = (d && d.error) ? t(d.error) : t('Wrong password');
            pw.value = '';
            pw.focus();
          }
        };
        x.onerror = x.ontimeout = function () {
          btn.disabled = false;
          err.textContent = t("Can't reach the PC");
        };
        x.send(JSON.stringify({ password: pw.value, remember: !!(chk && chk.checked) }));
      });
    }
    modal.className = '';
    var errEl = document.getElementById('td-auth-err');
    if (errEl) errEl.textContent = msg ? t(msg) : '';
    var pwEl = document.getElementById('td-auth-pw');
    if (pwEl) setTimeout(function () { try { pwEl.focus(); } catch (e) { /* ignore */ } }, 60);
  }

  window.TD_AUTH = {
    token: readTok,
    save: saveTok,
    clear: clearTok,
    show: showPrompt,
    isShown: function () { return shown; }
  };

  if (HA_MODE) return;

  // Automatically attach X-TapDeck-Auth and catch 401 on all XHR / fetch calls to /api/*
  var origOpen = XMLHttpRequest.prototype.open;
  var origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this._tdUrl = url;
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    if (isApiUrl(this._tdUrl)) {
      var tok = readTok();
      if (tok) {
        try { this.setRequestHeader('X-TapDeck-Auth', tok); } catch (e) { /* ignore */ }
      }
      if (!isLoginUrl(this._tdUrl)) {
        this.addEventListener('load', function () {
          if (this.status === 401) {
            var d = null;
            try { d = JSON.parse(this.responseText); } catch (e) { d = null; }
            if (!d || d.auth) { clearTok(); showPrompt(''); }
          }
        });
      }
    }
    return origSend.apply(this, arguments);
  };

  if (window.fetch) {
    var origFetch = window.fetch;
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url);
      if (isApiUrl(url)) {
        init = init ? Object.assign({}, init) : {};
        if (!init.credentials) init.credentials = 'same-origin';
        var tok = readTok();
        if (tok) {
          var hdrs = new Headers(init.headers || (typeof input !== 'string' && input && input.headers) || undefined);
          if (!hdrs.has('X-TapDeck-Auth')) hdrs.set('X-TapDeck-Auth', tok);
          init.headers = hdrs;
        }
        return origFetch.call(window, input, init).then(function (res) {
          if (res.status === 401 && !isLoginUrl(url)) { clearTok(); showPrompt(''); }
          return res;
        });
      }
      return origFetch.apply(window, arguments);
    };
  }
})();
