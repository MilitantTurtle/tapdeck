/* TapDeck line icons, 24x24, stroke = currentColor. Hand-drawn for this project. */
(function () {
  var spk = '<path d="M3.5 9.5h3.5L11.5 5.5v13l-4.5-4H3.5z"/>';
  var mic = '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21M8.5 21h7"/>';
  var pin = '<path d="M9 3.5h6"/><path d="M10 3.5v5.5l-3.5 4h11L14 9V3.5"/><path d="M12 13v7.5"/>';
  var blade = '<path d="M12 10.3c-1.6-2.9-1.4-6.5 1.4-7.1 2.7-.5 3.3 3.5-1.4 7.1z"/>';
  var cogTeeth = '';
  for (var a = 0; a < 360; a += 45) {
    var r = a * Math.PI / 180, x1 = 12 + Math.cos(r) * 6.6, y1 = 12 + Math.sin(r) * 6.6, x2 = 12 + Math.cos(r) * 9, y2 = 12 + Math.sin(r) * 9;
    cogTeeth += 'M' + x1.toFixed(1) + ' ' + y1.toFixed(1) + 'L' + x2.toFixed(1) + ' ' + y2.toFixed(1);
  }
  window.TD_ICONS = {
    playpause: '<path d="M4 5.5v13l9-6.5z"/><path d="M16 5.5v13M20 5.5v13"/>',
    play: '<path d="M7 4.5v15l12-7.5z"/>',
    pause: '<path d="M8 5v14M16 5v14"/>',
    next: '<path d="M5 5.5v13l9.5-6.5z"/><path d="M18.5 5.5v13"/>',
    prev: '<path d="M19 5.5v13L9.5 12z"/><path d="M5.5 5.5v13"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
    speaker: spk + '<path d="M15 9a4 4 0 0 1 0 6"/><path d="M18 6.5a7.5 7.5 0 0 1 0 11"/>',
    speakeroff: spk + '<path d="M15.5 9.5l5 5M20.5 9.5l-5 5"/>',
    volup: spk + '<path d="M18 9v6M15 12h6"/>',
    voldown: spk + '<path d="M15 12h6"/>',
    mic: mic,
    micoff: mic + '<path d="M3.5 3.5l17 17"/>',
    pin: pin,
    unpin: pin + '<path d="M3.5 3.5l17 17"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
    sparkle: '<path d="M11 3.5l1.9 4.6 4.6 1.9-4.6 1.9L11 16.5l-1.9-4.6L4.5 10l4.6-1.9z"/><path d="M18.5 14.5l.8 1.7 1.7.8-1.7.8-.8 1.7-.8-1.7-1.7-.8 1.7-.8z"/>',
    restore: '<path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.5"/><path d="M20 4v4.5h-4.5"/><path d="M20 12a8 8 0 0 1-13.7 5.6L4 15.5"/><path d="M4 20v-4.5h4.5"/>',
    chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9.5 2.5V6M14.5 2.5V6M9.5 18v3.5M14.5 18v3.5M2.5 9.5H6M2.5 14.5H6M18 9.5h3.5M18 14.5h3.5"/>',
    crop: '<path d="M6 2.5V18h15.5"/><path d="M2.5 6H18v15.5"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
    monitor: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M8.5 20.5h7M12 16v4.5"/>',
    desktop: '<rect x="3" y="4" width="18" height="13" rx="1.5"/><path d="M3 13.5h18M9 20.5h6"/>',
    bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>',
    lamp: '<path d="M8 3.5h8l3 7H5z"/><path d="M12 10.5v8"/><path d="M7.5 20.5h9"/>',
    bed: '<path d="M3 18.5V6.5M3 14h18v4.5"/><path d="M21 14v-2.5a3 3 0 0 0-3-3h-7V14"/><circle cx="7" cy="10.8" r="1.8"/>',
    curtain: '<path d="M2.5 3.5h19"/><path d="M5 3.5v17c2.5-2.5 4-7 4-17"/><path d="M19 3.5v17c-2.5-2.5-4-7-4-17"/>',
    fan: '<circle cx="12" cy="12" r="1.7"/>' + blade + '<g transform="rotate(120 12 12)">' + blade + '</g><g transform="rotate(240 12 12)">' + blade + '</g>',
    power: '<path d="M12 3v8.5"/><path d="M17.7 6.5a8 8 0 1 1-11.4 0"/>',
    plug: '<path d="M9 3.5V8M15 3.5V8"/><path d="M6.5 8h11v3a5.5 5.5 0 0 1-11 0z"/><path d="M12 16.5v4"/>',
    home: '<path d="M3.5 11L12 4l8.5 7"/><path d="M5.5 9.5v10h13v-10"/><path d="M10 19.5v-5h4v5"/>',
    gear: '<circle cx="12" cy="12" r="2.6"/><circle cx="12" cy="12" r="6.6"/><path d="' + cogTeeth + '"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z"/>',
    terminal: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M7 9.5l3 2.5-3 2.5M12.5 15h4.5"/>',
    keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6 13.5h.01M18 13.5h.01M9 14h6"/>',
    touchpad: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M3 15h18M12 15v4.5"/>',
    clipboard: '<rect x="5" y="4.5" width="14" height="16" rx="2"/><path d="M9 4.5V3h6v1.5M9 10.5h6M9 14.5h6"/>',
    ocr: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M8 10h8M8 14h5"/>',
    window: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M3 9h18M6.5 6.8h.01M9 6.8h.01"/>',
    folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z"/>',
    game: '<path d="M7 8h10a4.5 4.5 0 0 1 4.4 5.4l-.7 3.4a2 2 0 0 1-3.4 1L15 15.5H9l-2.3 2.3a2 2 0 0 1-3.4-1l-.7-3.4A4.5 4.5 0 0 1 7 8z"/><path d="M8 10.5v3M6.5 12h3M15.5 11.5h.01M17.5 13h.01"/>',
    music: '<path d="M9 18V5.5l11-2V16"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
    wave: '<path d="M3.5 10.5v3M7.5 7.5v9M11.5 4v16M15.5 8.5v7M19.5 6v12"/>',
    horn: '<path d="M3.5 10v4h3l9 5V5l-9 5z"/><path d="M6.5 14l1.5 5h2.5l-1.2-4.2"/><path d="M18.5 9.5a3.5 3.5 0 0 1 0 5"/>',
    sliders: '<path d="M6 4v5M6 13v7M12 4v9M12 17v3M18 4v3M18 11v9"/><path d="M4 11h4M10 15h4M16 9h4"/>',
    chat: '<path d="M4 5.5h16v10H9l-5 4z"/>',
    camera: '<path d="M3.5 8h4l1.5-2.5h6L16.5 8h4v11h-17z"/><circle cx="12" cy="13.5" r="3.5"/>',
    bolt: '<path d="M13 2.5L5 13.5h6l-1 8 8-11h-6z"/>',
    star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"/>',
    heart: '<path d="M12 20s-7.5-4.5-7.5-10A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 7.5 3c0 5.5-7.5 10-7.5 10z"/>',
    pulse: '<path d="M3 12h4l2.5-6 4 12 2.5-6h5"/>',
    thermo: '<path d="M10 13.5V5a2 2 0 0 1 4 0v8.5a4 4 0 1 1-4 0z"/><path d="M12 9v7"/>',
    wifi: '<path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.5 16a5 5 0 0 1 7 0"/><path d="M12 19.5h.01"/>',
    download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5"/><path d="M4.5 19.5h15"/>',
    tv: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21l4-4 4 4"/>',
    film: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M7.5 3.5v17M16.5 3.5v17M3.5 8h4M3.5 12h17M3.5 16h4M16.5 8h4M16.5 16h4"/>',
    cloud: '<path d="M7 18.5a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.5A3.8 3.8 0 0 1 17.5 18.5z"/>',
    tree: '<path d="M12 3l-5 6.5h2.4L5.5 15h3L6 18.5h12L15.5 15h3l-3.9-5.5H17z"/><path d="M12 18.5V21"/>',
    cake: '<path d="M4 20.5v-7.5a1.5 1.5 0 0 1 1.5-1.5h13a1.5 1.5 0 0 1 1.5 1.5v7.5z"/><path d="M4 16c1.3 1.2 2.7 1.2 4 0s2.7-1.2 4 0 2.7 1.2 4 0 2.7-1.2 4 0"/><path d="M8 11.5V8M12 11.5V8M16 11.5V8M8 5v.01M12 5v.01M16 5v.01"/>',
    firework: '<path d="M12 9V3.5M12 15v5.5M9 12H3.5M15 12h5.5M9.9 9.9L6 6M14.1 9.9L18 6M9.9 14.1L6 18M14.1 14.1L18 18"/>',
    flame: '<path d="M12 3c.5 3.5 5.5 5.5 5.5 11a5.5 5.5 0 0 1-11 0c0-2.2 1-3.7 2-4.8.3 1.6 1 2.3 1.8 2.6C10 8.500 10.500 5.500 12 3z"/>',
    pumpkin: '<path d="M12 7.500c-1-.9-2.500-1-3.800-.7C5.300 7.400 3.500 10 3.500 13.200c0 4 2.500 7 5.500 7 1.200 0 2-.4 3-.4s1.800.4 3 .4c3 0 5.500-3 5.500-7 0-3.200-1.800-5.800-4.700-6.400-1.300-.3-2.800-.2-3.800.7z"/><path d="M12 7.500c0-1.800.6-3 2-4M8.300 12.500l1.200-1.700 1.200 1.700zM13.300 12.500l1.200-1.700 1.200 1.700zM8 15.500c2.500 2 5.500 2 8 0"/>',
    pancake: '<ellipse cx="10.500" cy="13" rx="7" ry="3.200"/><path d="M3.500 13v1.500c0 1.800 3.100 3.300 7 3.300s7-1.500 7-3.300V13M17.500 13.500l4-1.500"/><path d="M8 7.500c0-1.200 1-1.200 1-2.500M12 7.500c0-1.200 1-1.200 1-2.500"/>',
    egg: '<path d="M12 3.500c3.300 0 6 5.200 6 9.500a6 6 0 0 1-12 0c0-4.300 2.700-9.500 6-9.500z"/><path d="M6.300 11l2.200 1.700 2.300-1.700 2.300 1.700 2.300-1.700 2.200 1.500"/>',
    flower: '<circle cx="12" cy="8.500" r="1.900"/><path d="M12 6.600a2.200 2.200 0 1 1 1.800 1.300M13.800 7.900a2.200 2.200 0 1 1-.7 2.200M13.100 10.100a2.200 2.200 0 1 1-2.200 0M10.900 10.100a2.200 2.200 0 1 1-.7-2.200M10.200 7.900A2.200 2.200 0 1 1 12 6.600"/><path d="M12 13.500v7.500M12 19c-1-2-2.700-2.700-4.500-2.700M12 17.500c.8-1.500 2.200-2 3.800-2"/>',
    clover: '<path d="M12 11c-2.500-1.500-3.800-3-3.300-4.900C9.200 4.300 11.200 4.200 12 6c.8-1.800 2.800-1.700 3.300.1.500 1.900-.8 3.400-3.300 4.900z"/><path d="M12 11c0 2.900-.7 4.800-2.600 5.200-1.800.4-2.900-1.300-1.700-2.900-2 .2-2.900-1.500-1.600-2.900C7.500 9 9.500 9.600 12 11zM12 11c0 2.900.7 4.800 2.600 5.200 1.800.4 2.900-1.300 1.700-2.900 2 .2 2.900-1.500 1.600-2.900C16.500 9 14.500 9.600 12 11z"/><path d="M12 11c0 4 .5 7 2.500 9.500"/>',
    fish: '<path d="M3.500 12c3-4.500 8.500-6 13-1.500l4-3.500v10l-4-3.500c-4.500 4.500-10 3-13-1.500z"/><path d="M8 11.200h.01"/>',
    door: '<path d="M6 21V4h12v17"/><path d="M3.5 21h17M14.5 12.5h.01"/>',
    // UI glyphs
    pencil: '<path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.5z"/><path d="M14 6.5l3 3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    left: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
    right: '<path d="M9.5 5.5L16 12l-6.5 6.5"/>',
    up: '<path d="M5.5 14.5L12 8l6.5 6.5"/>',
    down: '<path d="M5.5 9.5L12 16l6.5-6.5"/>',
    trash: '<path d="M4 6.5h16M9.5 6.5V4h5v2.5M6.5 6.5l1 14h9l1-14"/>',
    move: '<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
    fullscreen: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    exitfullscreen: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>'
  };
  window.TD_UI_ONLY = ['pencil', 'plus', 'x', 'check', 'left', 'right', 'up', 'down', 'trash', 'move', 'fullscreen', 'exitfullscreen'];
  window.tdSvg = function (name, cls) {
    var inner = window.TD_ICONS[name] || window.TD_ICONS.star;
    return '<svg class="' + (cls || 'svg') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + inner + '</svg>';
  };
})();
