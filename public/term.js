/* GhostLine BBS terminal client.
 *
 * Wire protocol (mirrors src/session/protocol.ts — that file is the
 * source of truth; this side must never invent fields):
 *   client -> server : {mode:'line', text:string}
 *                     {mode:'key',  key:string}   (single char)
 *                     {mode:'auth', handle:string, password:string}
 *   server -> client : {mode:'out',   text:string}
 *                     {mode:'close', reason:string}
 *
 * The server tells us nothing about screen state, so the client infers
 * the current prompt from the tail of what the server just wrote:
 *   - "single key, or a word + Enter"  -> main menu, hotkeys live
 *   - "Password" prompts               -> mask local echo
 * Everything else is line entry with plain local echo.
 */
(function () {
  'use strict';

  var HOTKEYS = { m: 1, c: 1, d: 1, f: 1, h: 1, l: 1, g: 1, b: 1 };
  var HOTKEY_DELAY_MS = 350; // single key vs. first letter of a word
  var BACKOFF_MIN_MS = 1000;
  var BACKOFF_MAX_MS = 15000;
  var MASK = '*';

  var term = new window.Terminal({
    cols: 80,
    rows: 30,
    scrollback: 4000,
    cursorBlink: true,
    fontFamily: '"IBM VGA", "IBM Plex Mono", "DejaVu Sans Mono", "Courier New", monospace',
    fontSize: 15,
    // OSC 8 links from the server are relative (/files/NAME); xterm's
    // default handler wants absolute URLs.
    linkHandler: {
      activate: function (event, uri) {
        try {
          var url = new URL(uri, window.location.href);
          if (url.origin !== window.location.origin) return;
          window.open(url.href, '_blank');
        } catch (e) {
          // Not a link we can follow.
        }
      }
    },
    theme: {
      background: '#000004',
      foreground: '#b4b4b4',
      brightBlack: '#6a6a6a',
      cyan: '#22cccc',
      cursor: '#22cccc',
      selectionBackground: '#223333',
    },
  });

  term.open(document.getElementById('term'));
  fitRows();
  window.addEventListener('resize', fitRows);

  // ------------------------------------------------------------------
  // State
  // ------------------------------------------------------------------
  var ws = null;
  var wasAuthed = false; // saw the main menu (post-auth) at least once
  var retries = 0;
  var reconnectTimer = null;
  var closedByLogoff = false;

  // Local line editor state
  var buffer = '';
  var pendingHotkey = null; // char awaiting the single-key timeout
  var pendingTimer = null;
  var reauthStage = 0; // 0 none; 1 collecting handle; 2 collecting password
  var reauthHandle = '';

  // Tail of recent server output, ANSI stripped, for prompt detection.
  var tail = '';

  var MENU_PROMPT = 'single key, or a word + Enter): ';
  var PASSWORD_PROMPTS = [
    'Password: ',
    '(it travels these wires quietly): ',
    'the chalk matches): ',
  ];

  function stripAnsi(s) {
    return s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
  }

  function endsNear(str) {
    var at = tail.lastIndexOf(str);
    return at !== -1 && tail.length - at <= str.length + 2;
  }

  function looksLikeMenu() {
    return endsNear(MENU_PROMPT);
  }

  function looksLikePassword() {
    for (var i = 0; i < PASSWORD_PROMPTS.length; i++) {
      if (endsNear(PASSWORD_PROMPTS[i])) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------
  // Terminal sizing: 80 columns fixed (BBS width), rows from viewport.
  // ------------------------------------------------------------------
  function fitRows() {
    if (!term.element) return;
    var rowH = term.element.getBoundingClientRect().height / term.rows || 16.8;
    var avail = window.innerHeight - 24;
    var rows = Math.max(24, Math.min(55, Math.floor(avail / rowH)));
    if (rows !== term.rows) term.resize(80, rows);
  }

  // ------------------------------------------------------------------
  // Connection
  // ------------------------------------------------------------------
  function wsUrl() {
    var proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return proto + '//' + window.location.host + '/term';
  }

  function connect() {
    clearReconnect();
    try {
      ws = new WebSocket(wsUrl());
    } catch (e) {
      scheduleReconnect();
      return;
    }
    ws.onopen = function () {
      retries = 0;
      if (wasAuthed) {
        // The line came back. Show the in-terminal re-auth prompt; the
        // server's resume path (or a fresh login) takes it from here.
        term.write('\r\n\x1b[36mThe line dropped and found itself again. Re-authenticate, caller.\x1b[0m\r\n');
        term.write('\x1b[2mHandle:\x1b[0m ');
        reauthStage = 1;
        buffer = '';
      }
    };
    ws.onmessage = function (event) {
      handleServerFrame(String(event.data));
    };
    ws.onclose = function () {
      reauthStage = 0;
      if (closedByLogoff) return;
      term.write('\r\n\x1b[2mCarrier lost. Redialing, the old-fashioned way...\x1b[0m\r\n');
      scheduleReconnect();
    };
    ws.onerror = function () {
      // onclose follows; nothing extra to say in-world yet.
    };
  }

  function scheduleReconnect() {
    if (reconnectTimer !== null) return;
    var delay = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * Math.pow(2, retries));
    retries += 1;
    reconnectTimer = setTimeout(function () {
      reconnectTimer = null;
      connect();
    }, delay);
  }

  function clearReconnect() {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  // ------------------------------------------------------------------
  // Server frames
  // ------------------------------------------------------------------
  function handleServerFrame(raw) {
    var frame;
    try {
      frame = JSON.parse(raw);
    } catch (e) {
      return; // noise on the line; ignore, never crash
    }
    if (typeof frame !== 'object' || frame === null) return;

    if (frame.mode === 'out' && typeof frame.text === 'string') {
      // A re-auth answer arrived; back to the normal flow whatever it says.
      if (reauthStage !== 0) reauthStage = 0;
      var t = frame.text;
      term.write(t);
      tail = (tail + stripAnsi(t)).slice(-400);
      if (tail.indexOf(MENU_PROMPT) !== -1) wasAuthed = true;
      return;
    }

    if (frame.mode === 'close' && typeof frame.reason === 'string') {
      term.write('\r\n' + frame.reason + '\r\n');
      if (frame.reason === 'Requested logoff.') {
        closedByLogoff = true;
        clearReconnect();
        term.write(
          '\x1b[2mThe carrier is gone by request. Reload the page to call again.\x1b[0m\r\n',
        );
      } else {
        term.write('\x1b[2mThe carrier dropped. Redialing...\x1b[0m\r\n');
        scheduleReconnect();
      }
      return;
    }
    // Anything else: noise, ignored. The line survives.
  }

  function send(frame) {
    if (ws !== null && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(frame));
      } catch (e) {
        // Socket went mid-write; onclose will handle the redial.
      }
    }
  }

  // ------------------------------------------------------------------
  // Keyboard: local echo, line assembly, single-key menu hotkeys
  // ------------------------------------------------------------------
  function flushPending() {
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    if (pendingHotkey !== null) {
      buffer += pendingHotkey;
      term.write(pendingHotkey);
      pendingHotkey = null;
    }
  }

  function fireHotkey(ch) {
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    pendingHotkey = null;
    term.write(ch);
    send({ mode: 'key', key: ch });
  }

  term.onData(function (data) {
    for (var i = 0; i < data.length; i++) {
      var ch = data[i];

      if (ch === '\r' || ch === '\n') {
        if (pendingHotkey !== null) {
          // A single key, then Enter: treat it as the hotkey.
          fireHotkey(pendingHotkey);
          return;
        }
        var line = buffer;
        buffer = '';
        term.write('\r\n');
        submitLine(line);
        return;
      }

      if (ch === '\x7f') {
        if (pendingHotkey !== null) {
          // Backspace before the hotkey settled: swallow the pending char.
          if (pendingTimer !== null) {
            clearTimeout(pendingTimer);
            pendingTimer = null;
          }
          pendingHotkey = null;
          return;
        }
        if (buffer.length > 0) {
          buffer = buffer.slice(0, -1);
          term.write('\b \b');
        }
        return;
      }

      if (ch < ' ' || ch === '\x7f') return; // other controls: not ours

      // Menu hotkey: first printable char on an empty line, menu screen.
      if (
        buffer.length === 0 &&
        pendingHotkey === null &&
        looksLikeMenu() &&
        reauthStage === 0 &&
        HOTKEYS[ch.toLowerCase()]
      ) {
        pendingHotkey = ch;
        pendingTimer = setTimeout(function () {
          fireHotkey(pendingHotkey);
        }, HOTKEY_DELAY_MS);
        return;
      }

      if (pendingHotkey !== null) {
        flushPending(); // it was a word after all
      }

      buffer += ch;
      term.write(looksLikePassword() || reauthStage === 2 ? MASK : ch);
    }
  });

  function submitLine(line) {
    if (reauthStage === 1) {
      if (line.trim() === '') {
        term.write('\x1b[2mHandle:\x1b[0m ');
        return;
      }
      reauthHandle = line.trim();
      reauthStage = 2;
      term.write('\x1b[2mPassword:\x1b[0m ');
      return;
    }
    if (reauthStage === 2) {
      reauthStage = 0;
      send({ mode: 'auth', handle: reauthHandle, password: line });
      term.write('\x1b[2mChecking the ledger...\x1b[0m\r\n');
      return;
    }
    send({ mode: 'line', text: line });
  }

  // ------------------------------------------------------------------
  // Boot
  // ------------------------------------------------------------------
  term.write('\x1b[2mDialing GhostLine BBS...\x1b[0m\r\n');
  connect();
})();
