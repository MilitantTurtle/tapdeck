/* TapDeck Phone / Tablet as Microphone (ES2017 / iOS 12 Safari safe). */
(function () {
  'use strict';
  function $(s) { return document.querySelector(s); }

  var micBtn = $('#mic-btn'), micLbl = $('#mic-lbl'), micRing = $('#mic-ring');
  var stDot = $('#st-dot'), stTxt = $('#st-txt'), meterFill = $('#meter-fill');
  var acts = $('#acts'), btnMute = $('#btn-mute'), btnStop = $('#btn-stop');
  var optEc = $('#opt-ec'), optNs = $('#opt-ns'), optWake = $('#opt-wake');
  var httpWarn = $('#http-warn'), httpsLink = $('#https-link'), mainCard = $('#main-card');

  var running = false, muted = false, transport = 'ws';
  var stream = null, ctx = null, srcNode = null, workNode = null, procNode = null, muteGain = null;
  var ws = null, wsOpen = false, wakeLock = null;
  var pcmQueue = [], pcmLen = 0, postBusy = false, postTimer = null;
  var sampleRate = 48000;

  function setStatus(cls, text) {
    stDot.className = 'dot' + (cls ? ' ' + cls : '');
    stTxt.textContent = text;
  }

  function setMeter(db) {
    var pct = Math.max(0, Math.min(100, Math.round((db + 60) * (100 / 55))));
    meterFill.style.width = pct + '%';
    var sc = running && !muted ? (1 + pct * 0.0022) : 1;
    micRing.style.transform = 'scale(' + sc.toFixed(3) + ')';
    micRing.style.borderColor = !running ? 'rgba(56,189,248,.22)' : muted ? 'rgba(239,68,68,.5)' : 'rgba(34,197,94,' + (0.25 + pct * 0.007).toFixed(2) + ')';
  }

  function updateButtons() {
    if (!running) {
      micBtn.className = 'mic-btn';
      micLbl.textContent = 'Tap to Start';
      acts.className = 'acts hidden';
      setMeter(-90);
      return;
    }
    acts.className = 'acts';
    if (muted) {
      micBtn.className = 'mic-btn muted';
      micLbl.textContent = 'Muted';
      btnMute.textContent = 'Unmute';
    } else {
      micBtn.className = 'mic-btn live';
      micLbl.textContent = 'Live';
      btnMute.textContent = 'Mute';
    }
  }

  // Check secure context (HTTPS or localhost) required by browser getUserMedia
  var isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (location.protocol !== 'https:' && !isLocal) {
    httpWarn.className = 'warnbox';
    var p = +(location.port || 8686);
    httpsLink.href = 'https://' + location.hostname + ':' + (p + 1) + '/phonemic.html';
    setStatus('warn', 'Switch to HTTPS above to unlock the microphone');
  }
  // Ask PC for the real httpPort / httpsPort (in case port+1 was busy and TapDeck auto-picked another port)
  (function syncPorts() {
    var x = new XMLHttpRequest();
    x.open('GET', '/api/phonemic/status');
    x.timeout = 4000;
    if (window.TD_AUTH && TD_AUTH.token && TD_AUTH.token()) x.setRequestHeader('X-TapDeck-Auth', TD_AUTH.token());
    x.onload = function () {
      try {
        var r = JSON.parse(x.responseText);
        if (r && r.httpsPort && location.protocol !== 'https:' && !isLocal) {
          httpsLink.href = 'https://' + location.hostname + ':' + r.httpsPort + '/phonemic.html';
        }
        if (r && r.httpPort && location.protocol === 'https:') {
          $('#back-deck').href = 'http://' + location.hostname + ':' + r.httpPort + '/';
        }
      } catch (e) {}
    };
    x.send();
  })();

  function requestWake() {
    if (!optWake.checked || !navigator.wakeLock || !navigator.wakeLock.request) return;
    try {
      navigator.wakeLock.request('screen').then(function (wl) { wakeLock = wl; }, function () {});
    } catch (e) { /* ignore */ }
  }
  function releaseWake() {
    if (wakeLock) { try { wakeLock.release(); } catch (e) {} wakeLock = null; }
  }
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && running && optWake.checked) requestWake();
  });

  function floatToInt16(f32) {
    var out = new Int16Array(f32.length);
    for (var i = 0; i < f32.length; i++) {
      var s = f32[i];
      if (s > 1) s = 1; else if (s < -1) s = -1;
      out[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
    }
    return out;
  }

  function peakDb(f32) {
    var pk = 0;
    for (var i = 0; i < f32.length; i++) {
      var a = Math.abs(f32[i]);
      if (a > pk) pk = a;
    }
    return pk > 1e-6 ? 20 * Math.log(pk) / Math.LN10 : -90;
  }

  // --- Transport 1: Binary WebSocket (low latency ~40-60 ms) ---
  function openWs() {
    if (ws) { try { ws.close(); } catch (e) {} ws = null; }
    wsOpen = false;
    var proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
    var tok = (window.TD_AUTH && TD_AUTH.token && TD_AUTH.token()) ? ('?token=' + encodeURIComponent(TD_AUTH.token())) : '';
    try {
      ws = new WebSocket(proto + location.host + '/ws/phonemic' + tok);
      ws.binaryType = 'arraybuffer';
    } catch (e) {
      switchToPost();
      return;
    }
    var opened = false;
    var timer = setTimeout(function () {
      if (!opened && running) {
        try { ws.close(); } catch (e) {}
        switchToPost();
      }
    }, 3500);
    ws.onopen = function () {
      opened = true;
      wsOpen = true;
      transport = 'ws';
      clearTimeout(timer);
      setStatus('ok', muted ? 'Muted' : 'Live — sending to PC');
      try { ws.send(JSON.stringify({ muted: muted, sr: sampleRate })); } catch (e) {}
    };
    ws.onmessage = function (ev) {
      try {
        var r = JSON.parse(ev.data);
        if (r && r.ok) {
          if (muted) setStatus('bad', 'Muted');
          else if (!r.using) setStatus('warn', 'Connected — select "Phone / Tablet Mic" in TapDeck');
          else if (!r.micOn) setStatus('warn', 'Connected — turn TapDeck Mic on');
          else setStatus('ok', 'Live — sending to PC');
        }
      } catch (e) {}
    };
    ws.onerror = function () {
      if (!opened && running) {
        clearTimeout(timer);
        switchToPost();
      }
    };
    ws.onclose = function () {
      wsOpen = false;
      clearTimeout(timer);
      if (running && transport === 'ws') {
        if (!opened) switchToPost();
        else setTimeout(function () { if (running && transport === 'ws') openWs(); }, 1500);
      }
    };
  }

  // --- Transport 2: HTTPS binary POST fallback (works even on iOS 12 self-signed cert) ---
  function switchToPost() {
    if (!running) return;
    transport = 'post';
    wsOpen = false;
    if (ws) { try { ws.close(); } catch (e) {} ws = null; }
    setStatus('ok', muted ? 'Muted' : 'Live — sending to PC (HTTPS)');
    if (!postTimer) {
      postTimer = setInterval(flushPost, 65);
    }
  }

  function flushPost() {
    if (!running || transport !== 'post' || postBusy) return;
    var body;
    if (muted || pcmLen === 0) {
      body = new ArrayBuffer(0);
      pcmQueue = []; pcmLen = 0;
    } else {
      var merged = new Int16Array(pcmLen), off = 0;
      for (var i = 0; i < pcmQueue.length; i++) {
        merged.set(pcmQueue[i], off);
        off += pcmQueue[i].length;
      }
      pcmQueue = []; pcmLen = 0;
      body = merged.buffer;
    }
    postBusy = true;
    var x = new XMLHttpRequest();
    x.open('POST', '/api/phonemic/push?sr=' + sampleRate + '&muted=' + (muted ? '1' : '0'));
    x.timeout = 4000;
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.setRequestHeader('X-Sample-Rate', String(sampleRate));
    x.setRequestHeader('X-Muted', muted ? '1' : '0');
    if (window.TD_AUTH && TD_AUTH.token && TD_AUTH.token()) {
      x.setRequestHeader('X-TapDeck-Auth', TD_AUTH.token());
    }
    x.onload = function () {
      postBusy = false;
      try {
        var r = JSON.parse(x.responseText);
        if (r && r.ok) {
          if (muted) setStatus('bad', 'Muted');
          else if (!r.using) setStatus('warn', 'Connected — select "Phone / Tablet Mic" in TapDeck');
          else if (!r.micOn) setStatus('warn', 'Connected — turn TapDeck Mic on');
          else setStatus('ok', 'Live — sending to PC (HTTPS)');
        }
      } catch (e) {}
    };
    x.onerror = x.ontimeout = function () {
      postBusy = false;
      if (running) setStatus('bad', 'Connection hiccup — retrying…');
    };
    x.send(body);
  }

  function onSamples(f32) {
    if (!running) return;
    if (muted) { setMeter(-90); return; }
    setMeter(peakDb(f32));
    var i16 = floatToInt16(f32);
    if (transport === 'ws' && ws && wsOpen && ws.readyState === 1) {
      if (ws.bufferedAmount < 65536) {
        var buf = new ArrayBuffer(4 + i16.byteLength);
        new DataView(buf).setUint32(0, sampleRate, true);
        new Uint8Array(buf, 4).set(new Uint8Array(i16.buffer, i16.byteOffset, i16.byteLength));
        ws.send(buf);
      }
    } else if (transport === 'post') {
      pcmQueue.push(i16);
      pcmLen += i16.length;
      if (pcmLen > sampleRate) { pcmQueue = []; pcmLen = 0; }
    }
  }

  function startMic() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus('bad', 'Microphone needs HTTPS — tap "Open Secure Mic Page" above');
      return;
    }
    setStatus('warn', 'Asking for microphone permission…');
    var constraints = {
      audio: {
        channelCount: 1,
        echoCancellation: !!optEc.checked,
        noiseSuppression: !!optNs.checked,
        autoGainControl: true
      }
    };
    navigator.mediaDevices.getUserMedia(constraints).then(function (st) {
      stream = st;
      var AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
      sampleRate = ctx.sampleRate || 48000;
      if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
      srcNode = ctx.createMediaStreamSource(stream);
      muteGain = ctx.createGain();
      muteGain.gain.value = 0;
      muteGain.connect(ctx.destination);

      running = true;
      muted = false;
      pcmQueue = []; pcmLen = 0;
      updateButtons();
      requestWake();
      openWs();

      // Use AudioWorklet on modern browsers (~20 ms chunks), ScriptProcessorNode on older Safari / iOS 12
      if (ctx.audioWorklet && window.Blob && window.URL && URL.createObjectURL) {
        var code =
          'class TdMicProc extends AudioWorkletProcessor{' +
          'constructor(){super();this.b=new Float32Array(960);this.i=0;}' +
          'process(ins){var ch=ins[0]&&ins[0][0];if(!ch)return true;' +
          'for(var k=0;k<ch.length;k++){this.b[this.i++]=ch[k];' +
          'if(this.i>=this.b.length){this.port.postMessage(this.b.slice(0));this.i=0;}}return true;}}' +
          'registerProcessor("td-mic",TdMicProc);';
        var blobUrl = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
        ctx.audioWorklet.addModule(blobUrl).then(function () {
          URL.revokeObjectURL(blobUrl);
          if (!running || !ctx) return;
          workNode = new AudioWorkletNode(ctx, 'td-mic');
          workNode.port.onmessage = function (ev) { if (ev.data) onSamples(ev.data); };
          srcNode.connect(workNode);
          workNode.connect(muteGain);
        }, function () {
          URL.revokeObjectURL(blobUrl);
          attachScriptProcessor();
        });
      } else {
        attachScriptProcessor();
      }
    }, function (err) {
      var msg = (err && err.name === 'NotAllowedError')
        ? 'Microphone permission was blocked — allow it in browser settings and try again'
        : ('Could not open microphone: ' + ((err && err.message) || err));
      setStatus('bad', msg);
    });
  }

  function attachScriptProcessor() {
    if (!running || !ctx || !srcNode) return;
    procNode = ctx.createScriptProcessor(2048, 1, 1);
    procNode.onaudioprocess = function (ev) {
      var ch = ev.inputBuffer.getChannelData(0);
      if (ch) onSamples(ch);
    };
    srcNode.connect(procNode);
    procNode.connect(muteGain);
  }

  function stopMic() {
    running = false;
    muted = false;
    wsOpen = false;
    if (postTimer) { clearInterval(postTimer); postTimer = null; }
    if (ws) { try { ws.close(); } catch (e) {} ws = null; }
    if (workNode) { try { workNode.disconnect(); } catch (e) {} workNode = null; }
    if (procNode) { try { procNode.disconnect(); } catch (e) {} procNode = null; }
    if (srcNode) { try { srcNode.disconnect(); } catch (e) {} srcNode = null; }
    if (muteGain) { try { muteGain.disconnect(); } catch (e) {} muteGain = null; }
    if (ctx) { try { ctx.close(); } catch (e) {} ctx = null; }
    if (stream) {
      try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
      stream = null;
    }
    releaseWake();
    updateButtons();
    setStatus('', 'Disconnected — tap to start again');
  }

  function toggleMute() {
    if (!running) return;
    muted = !muted;
    updateButtons();
    setStatus(muted ? 'bad' : 'ok', muted ? 'Muted' : 'Live — sending to PC');
    if (transport === 'ws' && ws && wsOpen && ws.readyState === 1) {
      try { ws.send(JSON.stringify({ muted: muted, sr: sampleRate })); } catch (e) {}
    }
  }

  micBtn.addEventListener('click', function () {
    if (!running) startMic();
    else toggleMute();
  });
  btnMute.addEventListener('click', toggleMute);
  btnStop.addEventListener('click', stopMic);

  // Restart capture cleanly if echo/noise switches change while live
  function onOptChange() {
    if (!running) return;
    stopMic();
    setTimeout(startMic, 150);
  }
  optEc.addEventListener('change', onOptChange);
  optNs.addEventListener('change', onOptChange);
  optWake.addEventListener('change', function () {
    if (running) { if (optWake.checked) requestWake(); else releaseWake(); }
  });

  // Back link goes to HTTP TapDeck port if we are on HTTPS port+1
  if (location.protocol === 'https:' && location.port) {
    var p = +location.port;
    if (p > 1) $('#back-deck').href = 'http://' + location.hostname + ':' + (p - 1) + '/';
  }
})();
