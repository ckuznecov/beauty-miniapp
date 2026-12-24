/**
 * Okoshko TMA - Unified Linear SVG Icon Set (Lucide / SF Symbols style)
 * stroke-width="1.75", stroke="currentColor"
 */
(function () {
  var PATHS = {
    'calendar-check':
      '<rect x="3" y="4" width="18" height="18" rx="3"/>' +
      '<path d="M16 2v4M8 2v4M3 10h18"/>' +
      '<path d="m9 16 2 2 4-4"/>',
    'calendar-clock':
      '<path d="M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5"/>' +
      '<path d="M16 2v4M8 2v4M3 10h5"/>' +
      '<circle cx="16" cy="16" r="5"/>' +
      '<path d="M16 14v2.2l1.4 1.4"/>',
    'sparkles':
      '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>' +
      '<path d="M20 3v4M22 5h-4"/>',
    'user':
      '<circle cx="12" cy="8" r="4"/>' +
      '<path d="M4 20a8 8 0 0 1 16 0"/>',
    'plus':
      '<path d="M12 5v14M5 12h14"/>',
    'refresh':
      '<path d="M21 12a9 9 0 1 1-2.64-6.36"/>' +
      '<path d="M21 3v6h-6"/>',
    'copy':
      '<rect x="9" y="9" width="13" height="13" rx="2"/>' +
      '<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    'share':
      '<path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/>' +
      '<path d="M16 6l-4-4-4 4M12 2v13"/>',
    'clock':
      '<circle cx="12" cy="12" r="9"/>' +
      '<path d="M12 7v5l3 2"/>',
    'calendar':
      '<rect x="3" y="4" width="18" height="18" rx="3"/>' +
      '<path d="M16 2v4M8 2v4M3 10h18"/>',
    'map-pin':
      '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/>' +
      '<circle cx="12" cy="10" r="3"/>',
    'file-text':
      '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/>' +
      '<path d="M14 2v5h5M8 13h8M8 17h5"/>',
    'phone':
      '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92Z"/>',
    'check':
      '<path d="M20 6 9 17l-5-5"/>',
    'x':
      '<path d="M18 6 6 18M6 6l12 12"/>',
    'chevron-right':
      '<path d="m9 18 6-6-6-6"/>',
    'chevron-down':
      '<path d="m6 9 6 6 6-6"/>',
    'pause':
      '<rect x="6" y="4" width="4" height="16" rx="1"/>' +
      '<rect x="14" y="4" width="4" height="16" rx="1"/>',
    'rotate-ccw':
      '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/>' +
      '<path d="M3 3v5h5"/>',
    'bell':
      '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/>' +
      '<path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    'more-horizontal':
      '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/>' +
      '<circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>' +
      '<circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
    'message-circle':
      '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
    'search':
      '<circle cx="11" cy="11" r="7"/>' +
      '<path d="m20 20-3.5-3.5"/>',
    'external-link':
      '<path d="M15 3h6v6"/>' +
      '<path d="M10 14 21 3"/>' +
      '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    'calendar-plus':
      '<path d="M8 2v4M16 2v4M3 10h18"/>' +
      '<path d="M21 12V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7"/>' +
      '<path d="M16 19h6M19 16v6"/>',
    'eye':
      '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/>' +
      '<circle cx="12" cy="12" r="3"/>',
    'arrow-left':
      '<path d="m12 19-7-7 7-7"/>' +
      '<path d="M19 12H5"/>',
    'alert':
      '<circle cx="12" cy="12" r="9"/>' +
      '<path d="M12 8v4M12 16h.01"/>'
  };

  function get(name, size, extraClass) {
    var body = PATHS[name] || PATHS.alert;
    var s = size || 18;
    var cls = 'icon' + (extraClass ? ' ' + extraClass : '');
    return (
      '<svg class="' + cls + '" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" ' +
      'fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" ' +
      'stroke-linejoin="round" aria-hidden="true">' + body + '</svg>'
    );
  }

  window.Icons = {
    get: get
  };
})();
