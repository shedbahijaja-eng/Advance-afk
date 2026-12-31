"use strict";

const { addLog, getLogs } = require("./logger");
const { setupDialogAuth } = require("./dialogAuth");
const mineflayer = require("mineflayer");
const { Movements, pathfinder, goals } = require("mineflayer-pathfinder");
const { GoalBlock } = goals;
const fs = require("fs");
const path = require("path");
const SETTINGS_PATH = path.join(__dirname, "settings.json");
const config = require("./settings.json");
const express = require("express");
const http = require("http");
const https = require("https");

// ============================================================
// EXPRESS SERVER - Keep Render/Aternos alive
// ============================================================
const app = express();
app.use(express.json());
const PORT = process.env.PORT || 5000;
const processStartTime = Date.now();

function escapeHTMLServer(str) {
  return String(str ?? "").replace(
    /[&<>"']/g,
    (m) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[m],
  );
}

// Safely persist bot enabled/disabled toggles to settings.json
function saveSettingsEnabledState() {
  try {
    if (!Array.isArray(config.bots)) return;
    for (const mgr of botManagers) {
      const idx = mgr.id - 1;
      if (config.bots[idx]) {
        config.bots[idx].enabled = Boolean(mgr.enabled);
      }
    }
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(config, null, 2) + "\n", "utf8");
  } catch (err) {
    addLog(`[Config] Could not persist toggle to settings.json: ${err.message}`);
  }
}

// Multi-bot manager registry (populated below)
let botManagers = [];

// Health check endpoint for monitoring
app.get('/', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <title>${escapeHTMLServer(config.name)} Dashboard</title>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="stylesheet" media="print" onload="this.media='all'"
              href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
        <style>
          *, *::before, *::after { box-sizing: border-box; }

          body {
            font-family: 'Inter', -apple-system, sans-serif;
            background: #0d1117;
            color: #e6edf3;
            display: flex;
            justify-content: center;
            min-height: 100vh;
            margin: 0;
            padding: 24px 16px 40px;
          }

          main { width: 100%; max-width: 520px; }

          header { margin-bottom: 20px; }
          header h1 {
            font-size: 24px;
            font-weight: 700;
            color: #f0f6fc;
            margin: 0;
            line-height: 1.2;
          }
          header p {
            font-size: 13px;
            color: #8b949e;
            margin: 6px 0 0;
            line-height: 1.5;
          }

          .status-section {
            border-radius: 12px;
            padding: 16px 20px;
            margin-bottom: 14px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            transition: background 0.3s, border-color 0.3s;
          }
          .status-section.online  { background: #0d2218; border: 2px solid #238636; }
          .status-section.partial { background: #1e1a0c; border: 2px solid #9e6a03; }
          .status-section.offline { background: #200d0d; border: 2px solid #da3633; }

          .status-left { display: flex; align-items: center; gap: 14px; }
          .status-icon {
            width: 40px; height: 40px;
            border-radius: 50%;
            display: flex; align-items: center; justify-content: center;
            font-size: 18px; flex-shrink: 0;
            color: #fff;
            transition: background 0.3s;
          }
          .status-icon.online  { background: #238636; }
          .status-icon.partial { background: #9e6a03; }
          .status-icon.offline { background: #da3633; }

          .status-label { font-size: 17px; font-weight: 700; line-height: 1.2; }
          .status-label.online  { color: #3fb950; }
          .status-label.partial { color: #d29922; }
          .status-label.offline { color: #f85149; }
          .status-detail { font-size: 12px; color: #8b949e; margin-top: 3px; }

          .toast {
            display: none;
            padding: 10px 14px;
            border-radius: 8px;
            font-size: 12.5px;
            margin-bottom: 12px;
            background: #161b22;
            border: 1px solid #30363d;
            color: #e6edf3;
          }
          .toast.show { display: block; }
          .toast.ok   { border-color: #238636; color: #3fb950; background: #0d2218; }
          .toast.err  { border-color: #da3633; color: #f85149; background: #200d0d; }

          .summary-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 10px;
            margin-bottom: 14px;
          }
          .stat-card {
            background: #161b22;
            border: 1px solid #21262d;
            border-radius: 10px;
            padding: 12px 16px;
          }
          .stat-card dt { font-size: 11px; color: #8b949e; font-weight: 600; margin-bottom: 4px; text-transform: uppercase; letter-spacing: 0.4px; }
          .stat-card dd { margin: 0; font-size: 15px; font-weight: 600; color: #e6edf3; line-height: 1.3; word-break: break-all; }

          .section-title {
            font-size: 12px;
            font-weight: 600;
            color: #8b949e;
            text-transform: uppercase;
            letter-spacing: 0.6px;
            margin: 18px 0 10px;
          }

          .bots-list { display: flex; flex-direction: column; gap: 10px; margin-bottom: 16px; }

          .bot-card {
            background: #161b22;
            border: 1px solid #21262d;
            border-radius: 12px;
            padding: 14px 16px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            transition: border-color 0.2s;
          }
          .bot-card.connected    { border-color: #238636; }
          .bot-card.connecting   { border-color: #9e6a03; }
          .bot-card.reconnecting { border-color: #9e6a03; }
          .bot-card.stopped      { border-color: #21262d; opacity: 0.85; }

          .bot-info { min-width: 0; flex: 1; }
          .bot-head { display: flex; align-items: center; gap: 8px; }
          .bot-dot {
            width: 9px; height: 9px;
            border-radius: 50%;
            flex-shrink: 0;
            background: #484f58;
          }
          .bot-dot.connected    { background: #3fb950; box-shadow: 0 0 8px rgba(63,185,80,0.6); }
          .bot-dot.connecting,
          .bot-dot.reconnecting { background: #d29922; }
          .bot-dot.stopped      { background: #484f58; }

          .bot-name {
            font-size: 15px;
            font-weight: 700;
            color: #f0f6fc;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .bot-badge {
            font-size: 10.5px;
            font-weight: 600;
            padding: 2px 7px;
            border-radius: 12px;
            text-transform: uppercase;
            letter-spacing: 0.3px;
            flex-shrink: 0;
          }
          .bot-badge.connected    { background: #0d2218; color: #3fb950; border: 1px solid #238636; }
          .bot-badge.connecting,
          .bot-badge.reconnecting { background: #1e1a0c; color: #d29922; border: 1px solid #9e6a03; }
          .bot-badge.stopped      { background: #21262d; color: #8b949e; border: 1px solid #30363d; }

          .bot-meta {
            font-size: 12px;
            color: #8b949e;
            margin-top: 4px;
            font-family: 'SF Mono', 'Fira Code', monospace;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }

          .btn-actions {
            display: flex;
            align-items: center;
            gap: 8px;
            flex-shrink: 0;
          }
          .inv-link {
            min-height: 38px;
            padding: 6px 11px;
            border-radius: 8px;
            font-size: 12.5px;
            font-weight: 600;
            text-decoration: none;
            background: #21262d;
            border: 1px solid #30363d;
            color: #58a6ff;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            transition: background 0.15s, color 0.15s;
          }
          .inv-link:hover { background: #30363d; color: #79c0ff; }
          .toggle-btn {
            min-width: 76px;
            min-height: 38px;
            padding: 6px 14px;
            border-radius: 8px;
            font-size: 13px;
            font-weight: 700;
            cursor: pointer;
            font-family: inherit;
            flex-shrink: 0;
            transition: opacity 0.15s, filter 0.15s;
          }
          .toggle-btn:hover    { filter: brightness(1.12); }
          .toggle-btn:disabled { opacity: 0.5; cursor: wait; }
          .toggle-on  { background: #0d2218; border: 1.5px solid #238636; color: #3fb950; }
          .toggle-off { background: #200d0d; border: 1.5px solid #da3633; color: #f85149; }

          .controls { margin-top: 8px; }
          .btn-grid { display: grid; gap: 10px; margin-bottom: 10px; }
          .btn-grid-2 { grid-template-columns: 1fr 1fr; }
          .btn-grid-3 { grid-template-columns: 1fr 1fr 1fr; }

          .btn-primary {
            min-height: 46px; border-radius: 10px;
            font-size: 14px; font-weight: 700;
            cursor: pointer; letter-spacing: 0.2px;
            transition: opacity 0.2s, filter 0.2s;
            font-family: inherit;
          }
          .btn-primary:hover  { filter: brightness(1.1); }
          .btn-primary:active { opacity: 0.85; }
          .btn-start { border: 2px solid #238636; background: #0d2218; color: #3fb950; }
          .btn-stop  { border: 2px solid #da3633; background: #200d0d; color: #f85149; }

          .btn-secondary {
            min-height: 42px; border-radius: 10px;
            border: 1px solid #21262d; background: #161b22; color: #8b949e;
            font-size: 13px; font-weight: 500;
            text-decoration: none;
            display: flex; align-items: center; justify-content: center;
            font-family: inherit; cursor: pointer;
            transition: background 0.2s, color 0.2s;
          }
          .btn-secondary:hover { background: #21262d; color: #c9d1d9; }

          .server-form { display: grid; gap: 10px; margin-bottom: 18px; }
          .server-form label { display: grid; gap: 4px; font-size: 12px; color: #8b949e; }
          .server-form input {
            width: 100%; min-height: 42px; padding: 8px 12px; border-radius: 8px;
            border: 1px solid #30363d; background: #161b22; color: #e6edf3;
            font-size: 14px; font-family: inherit;
          }

          footer { margin-top: 18px; text-align: center; }
          footer p { font-size: 12px; color: #484f58; margin: 0; }
        </style>
      </head>
      <body>
        <main role="main" aria-label="AFK Bot Dashboard">
          <header>
            <h1>AFK Bot Dashboard</h1>
            <p>Multi-account Minecraft AFK bot &middot; Turn each account ON/OFF</p>
          </header>

          <section id="status-section" role="status" aria-live="polite" class="status-section offline">
            <div class="status-left">
              <div id="status-icon" aria-hidden="true" class="status-icon offline">&#x2717;</div>
              <div>
                <div id="status-label" class="status-label offline">Loading…</div>
                <div id="status-detail" class="status-detail">Checking bot status</div>
              </div>
            </div>
          </section>

          <div id="toast" class="toast" role="status" aria-live="polite"></div>

          <section class="summary-grid" aria-label="Summary statistics">
            <div class="stat-card">
              <dt>Uptime</dt>
              <dd id="uptime-text">—</dd>
            </div>
            <div class="stat-card">
              <dt>Server</dt>
              <dd id="server-text">${escapeHTMLServer(config.server.ip)}:${escapeHTMLServer(config.server.port)}</dd>
            </div>
          </section>

          <div class="section-title">Server</div>
          <form id="server-form" class="server-form" onsubmit="saveServer(event)">
            <label>IP / address<input name="ip" required value="${escapeHTMLServer(config.server.ip)}"></label>
            <label>Port<input name="port" type="number" min="1" max="65535" required value="${escapeHTMLServer(config.server.port)}"></label>
            <label>Version<input name="version" placeholder="auto" value="${escapeHTMLServer(config.server.version)}"></label>
            <label>Bot password<input name="password" type="password" required autocomplete="current-password"></label>
            <button type="submit" class="btn-primary btn-start">Save and reconnect</button>
          </form>

          <div class="section-title">Accounts (<span id="accounts-summary">0 / 0 online</span>)</div>
          <section id="bots-list" class="bots-list" aria-label="Bot accounts"></section>

          <section class="controls" aria-label="Global bot controls">
            <div class="btn-grid btn-grid-2">
              <button class="btn-primary btn-start" onclick="startAllBots()">Start All</button>
              <button class="btn-primary btn-stop" onclick="stopAllBots()">Stop All</button>
            </div>
            <div class="btn-grid btn-grid-3">
              <a href="/inventory" class="btn-secondary">Inventory</a>
              <a href="/logs" class="btn-secondary">View logs</a>
              <a href="/tutorial" class="btn-secondary">Setup guide</a>
            </div>
          </section>

          <footer>
            <p>Status updates every 3 seconds &middot; Edit usernames in settings.json</p>
          </footer>
        </main>

        <script>
          var toastTimer = null;
          function showToast(msg, ok) {
            var el = document.getElementById('toast');
            el.textContent = msg;
            el.className = 'toast show ' + (ok ? 'ok' : 'err');
            clearTimeout(toastTimer);
            toastTimer = setTimeout(function() { el.className = 'toast'; }, 3500);
          }

          function formatUptime(s) {
            var h = Math.floor(s / 3600);
            var m = Math.floor((s % 3600) / 60);
            var sec = s % 60;
            if (h > 0) return h + 'h ' + m + 'm ' + sec + 's';
            if (m > 0) return m + 'm ' + sec + 's';
            return sec + 's';
          }

          function esc(s) {
            return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
              return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
            });
          }

          function renderBots(bots) {
            var container = document.getElementById('bots-list');
            container.innerHTML = bots.map(function(b) {
              var st = b.status; // connected | connecting | reconnecting | stopped
              var badgeText = st === 'connected' ? 'Online' : st === 'connecting' ? 'Connecting' : st === 'reconnecting' ? 'Retrying' : 'OFF';
              var meta;
              if (b.coords) {
                meta = 'X ' + Math.floor(b.coords.x) + ', Y ' + Math.floor(b.coords.y) + ', Z ' + Math.floor(b.coords.z);
              } else if (st === 'stopped') {
                meta = 'Account disabled (click ON to join)';
              } else if (st === 'reconnecting') {
                meta = 'Reconnecting (attempt #' + b.reconnectAttempts + ')';
              } else {
                meta = 'Connecting to ' + b.server + '…';
              }
              var btnClass = b.running ? 'toggle-btn toggle-off' : 'toggle-btn toggle-on';
              var btnLabel = b.running ? 'Turn OFF' : 'Turn ON';
              var action = b.running ? 'stop' : 'start';
              return '<div class="bot-card ' + st + '">' +
                '<div class="bot-info">' +
                  '<div class="bot-head">' +
                    '<span class="bot-dot ' + st + '"></span>' +
                    '<span class="bot-name">#' + b.id + ' ' + esc(b.username) + '</span>' +
                    '<span class="bot-badge ' + st + '">' + badgeText + '</span>' +
                  '</div>' +
                  '<div class="bot-meta">' + esc(meta) + '</div>' +
                '</div>' +
                '<div class="btn-actions">' +
                  '<a class="inv-link" href="/inventory?bot=' + b.id + '">Inv</a>' +
                  '<button class="' + btnClass + '" onclick="toggleBot(' + b.id + ', \\'' + action + '\\', this)">' + btnLabel + '</button>' +
                '</div>' +
              '</div>';
            }).join('');
          }

          async function update() {
            try {
              var r = await fetch('/health');
              var data = await r.json();
              var bots = data.bots || [];
              var online = data.onlineCount || 0;
              var total = data.totalCount || bots.length;
              var running = bots.filter(function(b) { return b.running; }).length;

              var mode = online > 0 ? (online === running && running > 0 ? 'online' : 'partial') : (running > 0 ? 'partial' : 'offline');
              var section = document.getElementById('status-section');
              var icon    = document.getElementById('status-icon');
              var label   = document.getElementById('status-label');
              var detail  = document.getElementById('status-detail');

              section.className = 'status-section ' + mode;
              icon.className    = 'status-icon ' + mode;
              icon.textContent  = online > 0 ? '✓' : (running > 0 ? '…' : '✗');
              label.className   = 'status-label ' + mode;
              label.textContent = online + ' / ' + total + ' Bots Online';
              detail.textContent = running + ' account(s) turned ON · ' + (data.memoryUsage ? data.memoryUsage.toFixed(1) + ' MB RAM' : '');

              document.getElementById('uptime-text').textContent = formatUptime(data.uptime);
              document.getElementById('accounts-summary').textContent = online + ' / ' + total + ' online';
              renderBots(bots);
            } catch (e) {
              var label = document.getElementById('status-label');
              label.className = 'status-label offline';
              label.textContent = 'Unreachable';
            }
          }

          async function toggleBot(id, action, btn) {
            if (btn) btn.disabled = true;
            try {
              var r = await fetch('/bots/' + id + '/' + action, { method: 'POST' });
              var data = await r.json();
              showToast(data.msg || (action === 'start' ? 'Bot started!' : 'Bot stopped!'), data.success);
            } catch (e) {
              showToast('Request failed.', false);
            }
            update();
          }

          async function saveServer(event) {
            event.preventDefault();
            var form = event.target;
            var body = {};
            ['ip', 'port', 'version', 'password'].forEach(function(k) { body[k] = form.elements[k].value; });
            try {
              var r = await fetch('/server', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
              });
              var data = await r.json();
              showToast(data.msg, data.success);
              if (data.success) {
                form.elements.password.value = '';
                document.getElementById('server-text').textContent = data.server;
              }
            } catch (e) {
              showToast('Request failed.', false);
            }
            update();
          }

          async function startAllBots() {
            var r = await fetch('/start', { method: 'POST' });
            var data = await r.json();
            showToast(data.msg || 'Starting all bots!', data.success);
            update();
          }

          async function stopAllBots() {
            var r = await fetch('/stop', { method: 'POST' });
            var data = await r.json();
            showToast(data.msg || 'All bots stopped!', data.success);
            update();
          }

          setInterval(update, 3000);
          update();
        </script>
      </body>
    </html>
  `);
});
app.get("/tutorial", (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <title>${config.name} - Setup Guide</title>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="stylesheet" media="print" onload="this.media='all'"
              href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
        <style>
          *, *::before, *::after { box-sizing: border-box; }

          body {
            font-family: 'Inter', -apple-system, sans-serif;
            background: #0d1117;
            color: #e6edf3;
            margin: 0;
            padding: 40px 24px;
          }

          main {
            width: 100%;
            max-width: 560px;
            margin: 0 auto;
          }

          .back-btn {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            font-size: 13px;
            font-weight: 500;
            color: #8b949e;
            text-decoration: none;
            background: #161b22;
            border: 1px solid #21262d;
            border-radius: 8px;
            padding: 7px 14px;
            margin-bottom: 32px;
            transition: color 0.2s, background 0.2s;
          }
          .back-btn:hover { background: #21262d; color: #c9d1d9; }

          header { margin-bottom: 32px; }
          header h1 {
            font-size: 26px;
            font-weight: 700;
            color: #f0f6fc;
            margin: 0;
            line-height: 1.2;
          }
          header p {
            font-size: 14px;
            color: #8b949e;
            margin: 6px 0 0;
            line-height: 1.5;
          }

          .step-card {
            background: #161b22;
            border: 1px solid #21262d;
            border-radius: 12px;
            padding: 24px;
            margin-bottom: 16px;
          }

          .step-header {
            display: flex;
            align-items: center;
            gap: 14px;
            margin-bottom: 18px;
          }

          .step-number {
            width: 32px;
            height: 32px;
            border-radius: 50%;
            background: #0d2218;
            border: 2px solid #238636;
            color: #3fb950;
            font-size: 14px;
            font-weight: 700;
            display: flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
          }

          .step-title {
            font-size: 16px;
            font-weight: 700;
            color: #f0f6fc;
            margin: 0;
          }

          ol {
            margin: 0;
            padding: 0;
            list-style: none;
            display: flex;
            flex-direction: column;
            gap: 10px;
          }

          li {
            font-size: 14px;
            color: #8b949e;
            line-height: 1.6;
            padding-left: 20px;
            position: relative;
          }

          li::before {
            content: "·";
            position: absolute;
            left: 6px;
            color: #3fb950;
            font-weight: 700;
          }

          li strong { color: #e6edf3; font-weight: 600; }

          code {
            background: #21262d;
            border: 1px solid #30363d;
            padding: 2px 7px;
            border-radius: 5px;
            font-family: 'SF Mono', 'Fira Code', monospace;
            font-size: 12px;
            color: #e6edf3;
          }

          a { color: #58a6ff; text-decoration: none; }
          a:hover { text-decoration: underline; }

          footer {
            margin-top: 32px;
            text-align: center;
          }
          footer p { font-size: 12px; color: #484f58; margin: 0; }
        </style>
      </head>
      <body>
        <main>
          <a href="/" class="back-btn">&#8592; Back to Dashboard</a>

          <header>
            <h1>Setup Guide</h1>
            <p>Get your AFK bot running in under 15 minutes</p>
          </header>

          <div class="step-card">
            <div class="step-header">
              <div class="step-number">1</div>
              <h2 class="step-title">Configure Aternos</h2>
            </div>
            <ol>
              <li>Go to <strong>Aternos</strong> and open your server.</li>
              <li>Install <strong>Paper/Bukkit</strong> as your server software.</li>
              <li>Enable <strong>Cracked</strong> mode using the green switch.</li>
              <li>Install these plugins: <code>ViaVersion</code>, <code>ViaBackwards</code>, <code>ViaRewind</code></li>
            </ol>
          </div>

          <div class="step-card">
            <div class="step-header">
              <div class="step-number">2</div>
              <h2 class="step-title">GitHub Setup</h2>
            </div>
            <ol>
              <li>Download this project as a ZIP and extract it.</li>
              <li>Edit <code>settings.json</code> with your server IP and port.</li>
              <li>Upload all files to a new <strong>GitHub Repository</strong>.</li>
            </ol>
          </div>

          <div class="step-card">
            <div class="step-header">
              <div class="step-number">3</div>
              <h2 class="step-title">Deploy on Replit (Free 24/7)</h2>
            </div>
            <ol>
              <li>Import your GitHub repo into <strong>Replit</strong>.</li>
              <li>Set the run command to <code>npm start</code>.</li>
              <li>Hit <strong>Run</strong> — the bot connects automatically.</li>
              <li>The bot pings itself every 10 minutes to stay alive.</li>
            </ol>
          </div>

          <footer>
            <p>AFK Bot Dashboard &middot; ${config.name}</p>
          </footer>
        </main>
      </body>
    </html>
  `);
});

app.get("/health", (req, res) => {
  const bots = botManagers.map((m) => m.getSummary());
  const onlineBots = bots.filter((b) => b.connected);
  const firstOnline = botManagers.find((m) => m.state.connected) || botManagers[0];
  res.json({
    status: onlineBots.length > 0 ? "connected" : "disconnected",
    onlineCount: onlineBots.length,
    totalCount: bots.length,
    uptime: Math.floor((Date.now() - processStartTime) / 1000),
    coords:
      firstOnline && firstOnline.bot && firstOnline.bot.entity
        ? firstOnline.bot.entity.position
        : null,
    lastActivity: firstOnline ? firstOnline.state.lastActivity : processStartTime,
    reconnectAttempts: bots.reduce((sum, b) => sum + b.reconnectAttempts, 0),
    memoryUsage: process.memoryUsage().heapUsed / 1024 / 1024,
    bots,
  });
});

app.get("/ping", (req, res) => res.send("pong"));

app.get("/logs", (req, res) => {
  const logs = getLogs();

  const escapeHTML = (str) =>
    str.replace(
      /[&<>"']/g,
      (m) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[m],
    );

  const logCount = logs.length;

  res.send(`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <title>${config.name} - Logs</title>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="stylesheet" media="print" onload="this.media='all'"
              href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
        <style>
          *, *::before, *::after { box-sizing: border-box; }

          body {
            font-family: 'Inter', -apple-system, sans-serif;
            background: #0d1117;
            color: #e6edf3;
            margin: 0;
            padding: 40px 24px;
          }

          main {
            width: 100%;
            max-width: 760px;
            margin: 0 auto;
          }

          .back-btn {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            font-size: 13px;
            font-weight: 500;
            color: #8b949e;
            text-decoration: none;
            background: #161b22;
            border: 1px solid #21262d;
            border-radius: 8px;
            padding: 7px 14px;
            margin-bottom: 32px;
            transition: color 0.2s, background 0.2s;
          }
          .back-btn:hover { background: #21262d; color: #c9d1d9; }

          .page-header {
            display: flex;
            align-items: flex-end;
            justify-content: space-between;
            margin-bottom: 20px;
            gap: 12px;
            flex-wrap: wrap;
          }

          .page-header-left h1 {
            font-size: 26px;
            font-weight: 700;
            color: #f0f6fc;
            margin: 0;
            line-height: 1.2;
          }
          .page-header-left p {
            font-size: 14px;
            color: #8b949e;
            margin: 6px 0 0;
          }

          .badge {
            font-size: 12px;
            font-weight: 600;
            color: #8b949e;
            background: #161b22;
            border: 1px solid #21262d;
            border-radius: 20px;
            padding: 4px 12px;
            white-space: nowrap;
          }

          .log-card {
            background: #0d1117;
            border: 1px solid #21262d;
            border-radius: 12px;
            overflow: hidden;
          }

          .log-card-header {
            background: #161b22;
            border-bottom: 1px solid #21262d;
            padding: 12px 18px;
            display: flex;
            align-items: center;
            gap: 8px;
          }

          .dot { width: 10px; height: 10px; border-radius: 50%; }
          .dot-red   { background: #ff5f57; }
          .dot-yellow{ background: #ffbd2e; }
          .dot-green { background: #28c840; }

          .log-card-title {
            font-size: 12px;
            font-weight: 500;
            color: #484f58;
            margin-left: 4px;
          }

          .log-body {
            padding: 16px 18px;
            max-height: 560px;
            overflow-y: auto;
            font-family: 'SF Mono', 'Fira Code', 'Consolas', monospace;
            font-size: 12.5px;
            line-height: 1.7;
          }

          .log-entry { display: block; padding: 1px 0; white-space: pre-wrap; word-break: break-all; }
          .log-entry.error   { color: #ff7b72; }
          .log-entry.warn    { color: #e3b341; }
          .log-entry.success { color: #3fb950; }
          .log-entry.control { color: #58a6ff; }
          .log-entry.default { color: #8b949e; }

          .empty-state {
            text-align: center;
            padding: 40px 20px;
            color: #484f58;
            font-size: 13px;
          }

          .refresh-bar {
            display: flex;
            align-items: center;
            justify-content: flex-end;
            gap: 6px;
            margin-top: 12px;
            font-size: 12px;
            color: #484f58;
          }
          .refresh-dot {
            width: 7px; height: 7px;
            border-radius: 50%;
            background: #3fb950;
            animation: pulse 2s infinite;
          }
          @keyframes pulse {
            0%, 100% { opacity: 1; }
            50% { opacity: 0.3; }
          }

          .console-row {
            display: flex;
            align-items: center;
            border-top: 1px solid #21262d;
            background: #0d1117;
            padding: 10px 18px;
            gap: 10px;
          }

          .console-prompt {
            font-family: 'SF Mono', 'Fira Code', 'Consolas', monospace;
            font-size: 13px;
            color: #3fb950;
            font-weight: 700;
            flex-shrink: 0;
            user-select: none;
          }

          .console-input {
            flex: 1;
            background: transparent;
            border: none;
            outline: none;
            font-family: 'SF Mono', 'Fira Code', 'Consolas', monospace;
            font-size: 12.5px;
            color: #e6edf3;
            caret-color: #3fb950;
          }

          .console-input::placeholder { color: #484f58; }

          .console-send {
            background: #0d2218;
            border: 1px solid #238636;
            color: #3fb950;
            font-size: 12px;
            font-weight: 600;
            padding: 5px 14px;
            border-radius: 6px;
            cursor: pointer;
            font-family: inherit;
            transition: background 0.2s;
            flex-shrink: 0;
          }
          .console-send:hover { background: #122d1a; }
          .console-send:disabled { opacity: 0.5; cursor: default; }

          .console-wrap {
            position: relative;
          }

          .cmd-suggestions {
            display: none;
            position: absolute;
            bottom: calc(100% + 6px);
            left: 0; right: 0;
            background: #161b22;
            border: 1px solid #30363d;
            border-radius: 10px;
            overflow: hidden;
            box-shadow: 0 8px 24px rgba(0,0,0,0.5);
            z-index: 10;
          }

          .cmd-suggestions.visible { display: block; }

          .cmd-item {
            display: flex;
            align-items: baseline;
            gap: 12px;
            padding: 9px 16px;
            cursor: pointer;
            transition: background 0.12s;
            border-bottom: 1px solid #21262d;
          }
          .cmd-item:last-child { border-bottom: none; }
          .cmd-item:hover, .cmd-item.active {
            background: #21262d;
          }

          .cmd-name {
            font-family: 'SF Mono', 'Fira Code', 'Consolas', monospace;
            font-size: 12.5px;
            font-weight: 700;
            color: #3fb950;
            flex-shrink: 0;
            min-width: 90px;
          }

          .cmd-desc {
            font-size: 12px;
            color: #6e7681;
          }

          footer { margin-top: 32px; text-align: center; }
          footer p { font-size: 12px; color: #484f58; margin: 0; }
        </style>
      </head>
      <body>
        <main>
          <a href="/" class="back-btn">&#8592; Back to Dashboard</a>

          <div class="page-header">
            <div class="page-header-left">
              <h1>Bot Logs</h1>
              <p>Live output from the AFK bot</p>
            </div>
            <span class="badge">${logCount} ${logCount === 1 ? "entry" : "entries"}</span>
          </div>

          <div class="log-card">
            <div class="log-card-header">
              <span class="dot dot-red"></span>
              <span class="dot dot-yellow"></span>
              <span class="dot dot-green"></span>
              <span class="log-card-title">bot.log</span>
            </div>
            <div class="log-body" id="log-body">
              ${logCount === 0
                ? `<div class="empty-state">No log entries yet. Start the bot to see output.</div>`
                : logs.map((l) => {
                    const escaped = escapeHTML(l);
                    const lower = l.toLowerCase();
                    let cls = "default";
                    if (lower.includes("error") || lower.includes("fail")) cls = "error";
                    else if (lower.includes("warn")) cls = "warn";
                    else if (lower.includes("[control]")) cls = "control";
                    else if (lower.includes("connect") || lower.includes("join") || lower.includes("spawn")) cls = "success";
                    return `<span class="log-entry ${cls}">${escaped}</span>`;
                  }).join("")
              }
            </div>
            <div class="console-wrap">
              <div class="cmd-suggestions" id="cmd-suggestions"></div>
              <div class="console-row">
                <select id="bot-target" aria-label="Target bot" style="background:#161b22;border:1px solid #30363d;color:#e6edf3;border-radius:6px;padding:4px 8px;font-size:12px;font-family:inherit;max-width:130px;">
                  <option value="all">All online</option>
                  ${botManagers.map((m) => `<option value="${m.id}">#${m.id} ${escapeHTML(m.username)}</option>`).join("")}
                </select>
                <span class="console-prompt">&gt;</span>
                <input
                  id="console-input"
                  class="console-input"
                  type="text"
                  placeholder="Type / for commands, or any message…"
                  autocomplete="off"
                  spellcheck="false"
                >
                <button id="console-send" class="console-send">Send</button>
              </div>
            </div>
          </div>

          <div class="refresh-bar">
            <span class="refresh-dot"></span>
            <span id="refresh-label">Auto-refreshing every 5 seconds</span>
          </div>

          <footer>
            <p>AFK Bot Dashboard &middot; ${config.name}</p>
          </footer>
        </main>

        <script>
          (function() {
            var logBody  = document.getElementById('log-body');
            var input    = document.getElementById('console-input');
            var sendBtn  = document.getElementById('console-send');
            var label    = document.getElementById('refresh-label');
            var sugBox   = document.getElementById('cmd-suggestions');
            var refreshTimer = null;
            var typing = false;
            var activeIdx = -1;

            var COMMANDS = [
              { name: '/help',   desc: 'Show all available commands' },
              { name: '/pos',    desc: "Show bot's current coordinates" },
              { name: '/inv',    desc: "List bot's inventory items" },
              { name: '/status', desc: 'Show connection status & uptime' },
              { name: '/list',   desc: 'List players on the server' },
              { name: '/say',    desc: 'Send a chat message in-game' },
            ];

            function scrollBottom() {
              if (logBody) logBody.scrollTop = logBody.scrollHeight;
            }

            function scheduleRefresh() {
              clearTimeout(refreshTimer);
              if (!typing) {
                refreshTimer = setTimeout(function() { location.reload(); }, 5000);
              }
            }

            function appendLocalEntry(text, cls) {
              var span = document.createElement('span');
              span.className = 'log-entry ' + (cls || 'control');
              span.textContent = text;
              logBody.appendChild(span);
              scrollBottom();
            }

            function hideSuggestions() {
              sugBox.classList.remove('visible');
              sugBox.innerHTML = '';
              activeIdx = -1;
            }

            function setActive(idx) {
              var items = sugBox.querySelectorAll('.cmd-item');
              items.forEach(function(el, i) {
                el.classList.toggle('active', i === idx);
              });
              activeIdx = idx;
            }

            function showSuggestions(val) {
              var query = val.toLowerCase();
              var matches = COMMANDS.filter(function(c) {
                return c.name.startsWith(query);
              });

              if (!matches.length) { hideSuggestions(); return; }

              sugBox.innerHTML = matches.map(function(c, i) {
                return '<div class="cmd-item" data-cmd="' + c.name + '">' +
                  '<span class="cmd-name">' + c.name + '</span>' +
                  '<span class="cmd-desc">' + c.desc + '</span>' +
                '</div>';
              }).join('');

              sugBox.querySelectorAll('.cmd-item').forEach(function(el) {
                el.addEventListener('mousedown', function(e) {
                  e.preventDefault();
                  input.value = el.dataset.cmd + ' ';
                  hideSuggestions();
                  input.focus();
                });
              });

              activeIdx = -1;
              sugBox.classList.add('visible');
            }

            input.addEventListener('input', function() {
              var val = input.value;
              if (val.startsWith('/')) {
                showSuggestions(val);
              } else {
                hideSuggestions();
              }
            });

            input.addEventListener('keydown', function(e) {
              var items = sugBox.querySelectorAll('.cmd-item');
              if (sugBox.classList.contains('visible') && items.length) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActive(Math.min(activeIdx + 1, items.length - 1));
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActive(Math.max(activeIdx - 1, 0));
                  return;
                }
                if (e.key === 'Tab' || (e.key === 'Enter' && activeIdx >= 0)) {
                  e.preventDefault();
                  var chosen = items[activeIdx >= 0 ? activeIdx : 0];
                  input.value = chosen.dataset.cmd + ' ';
                  hideSuggestions();
                  return;
                }
                if (e.key === 'Escape') {
                  hideSuggestions();
                  return;
                }
              }
              if (e.key === 'Enter') sendCommand();
            });

            function sendCommand() {
              var cmd = input.value.trim();
              if (!cmd) return;
              var targetEl = document.getElementById('bot-target');
              var botId = targetEl ? targetEl.value : 'all';
              hideSuggestions();
              input.value = '';
              sendBtn.disabled = true;
              appendLocalEntry('> [' + (botId === 'all' ? 'ALL' : '#' + botId) + '] ' + cmd, 'control');

              fetch('/command', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ command: cmd, botId: botId })
              })
              .then(function(r) { return r.json(); })
              .then(function(data) {
                if (data.msg) {
                  data.msg.split('\\n').forEach(function(line) {
                    appendLocalEntry(line, data.success ? 'default' : 'error');
                  });
                }
              })
              .catch(function() {
                appendLocalEntry('Failed to send command.', 'error');
              })
              .finally(function() {
                sendBtn.disabled = false;
                input.focus();
                scheduleRefresh();
              });
            }

            sendBtn.addEventListener('click', sendCommand);

            input.addEventListener('focus', function() {
              typing = true;
              clearTimeout(refreshTimer);
              label.textContent = 'Auto-refresh paused while typing';
            });
            input.addEventListener('blur', function() {
              setTimeout(function() {
                hideSuggestions();
                typing = false;
                label.textContent = 'Auto-refreshing every 5 seconds';
                scheduleRefresh();
              }, 150);
            });

            scrollBottom();
            scheduleRefresh();
          })();
        </script>
      </body>
    </html>
  `);
});

function findBotManager(idOrName) {
  if (idOrName == null) return null;
  const raw = String(idOrName).trim();
  const byId = botManagers.find((m) => String(m.id) === raw);
  if (byId) return byId;
  return (
    botManagers.find((m) => m.username.toLowerCase() === raw.toLowerCase()) ||
    null
  );
}

app.get("/bots", (req, res) => {
  res.json({ bots: botManagers.map((m) => m.getSummary()) });
});

function serializeItem(item, slot) {
  if (!item) return null;
  let enchants = [];
  try {
    if (Array.isArray(item.enchants)) {
      enchants = item.enchants.map((e) => ({
        name: String(e.name || ""),
        lvl: Number(e.lvl || 1),
      }));
    }
  } catch (_) {}
  const maxDurability =
    typeof item.maxDurability === "number" ? item.maxDurability : null;
  const durabilityUsed =
    typeof item.durabilityUsed === "number" ? item.durabilityUsed : 0;
  return {
    slot,
    name: String(item.name || ""),
    displayName: String(item.displayName || item.name || ""),
    customName: item.customName ? String(item.customName) : null,
    count: Number(item.count || 1),
    stackSize: Number(item.stackSize || 64),
    foodPoints: typeof item.foodPoints === "number" ? item.foodPoints : 0,
    maxDurability,
    durabilityUsed,
    enchants,
  };
}

function getBotInventorySnapshot(mgr) {
  const b = mgr && mgr.bot;
  const online = Boolean(mgr && mgr.running && mgr.state.connected && b && b.inventory);
  if (!online) {
    return {
      success: true,
      id: mgr.id,
      username: mgr.username,
      online: false,
      status: mgr.getSummary().status,
      msg: `${mgr.username} is not spawned/online.`,
    };
  }
  const slots = [];
  for (let i = 0; i <= 45; i++) {
    slots.push(serializeItem(b.inventory.slots[i], i));
  }
  return {
    success: true,
    id: mgr.id,
    username: mgr.username,
    online: true,
    status: "connected",
    quickBarSlot: typeof b.quickBarSlot === "number" ? b.quickBarSlot : 0,
    health: typeof b.health === "number" ? b.health : null,
    food: typeof b.food === "number" ? b.food : null,
    saturation: typeof b.foodSaturation === "number" ? b.foodSaturation : null,
    level: b.experience && typeof b.experience.level === "number" ? b.experience.level : 0,
    progress: b.experience && typeof b.experience.progress === "number" ? b.experience.progress : 0,
    heldItem: serializeItem(b.heldItem, 36 + (typeof b.quickBarSlot === "number" ? b.quickBarSlot : 0)),
    slots,
  };
}

app.get("/bots/:id/inventory", (req, res) => {
  const mgr = findBotManager(req.params.id);
  if (!mgr) return res.status(404).json({ success: false, msg: "Bot not found." });
  res.json(getBotInventorySnapshot(mgr));
});

const VALID_EQUIP_DESTS = new Set(["hand", "off-hand", "head", "torso", "legs", "feet"]);

app.post("/bots/:id/inventory/action", async (req, res) => {
  const mgr = findBotManager(req.params.id);
  if (!mgr) return res.status(404).json({ success: false, msg: "Bot not found." });

  const b = mgr.bot;
  if (!mgr.running || !mgr.state.connected || !b || !b.inventory) {
    return res.json({ success: false, msg: `${mgr.username} is not online.` });
  }

  const body = req.body || {};
  const action = String(body.action || "").trim().toLowerCase();
  const slot = Number.isInteger(body.slot) ? body.slot : parseInt(body.slot, 10);

  try {
    if (action === "hold") {
      if (!Number.isInteger(slot) || slot < 0 || slot > 8) {
        return res.json({ success: false, msg: "Hotbar slot must be 0–8." });
      }
      b.setQuickBarSlot(slot);
      mgr.log(`[Inventory] Selected hotbar slot ${slot + 1}`);
      return res.json({ success: true, msg: `Held hotbar slot ${slot + 1}.`, inventory: getBotInventorySnapshot(mgr) });
    }

    if (action === "move") {
      const toSlot = Number.isInteger(body.toSlot) ? body.toSlot : parseInt(body.toSlot, 10);
      if (!Number.isInteger(slot) || slot < 5 || slot > 45 || !Number.isInteger(toSlot) || toSlot < 5 || toSlot > 45) {
        return res.json({ success: false, msg: "Slots must be between 5 and 45." });
      }
      if (slot === toSlot) {
        return res.json({ success: false, msg: "Source and target slot are the same." });
      }
      if (!b.inventory.slots[slot]) {
        return res.json({ success: false, msg: `Slot ${slot} is empty.` });
      }
      await b.moveSlotItem(slot, toSlot);
      mgr.log(`[Inventory] Moved slot ${slot} -> ${toSlot}`);
      return res.json({ success: true, msg: `Moved slot ${slot} → ${toSlot}.`, inventory: getBotInventorySnapshot(mgr) });
    }

    if (!Number.isInteger(slot) || slot < 5 || slot > 45) {
      return res.json({ success: false, msg: "Invalid slot number (5–45)." });
    }
    const item = b.inventory.slots[slot];
    if (!item) {
      return res.json({ success: false, msg: `Slot ${slot} is empty.` });
    }

    if (action === "drop" || action === "dropone") {
      if (action === "dropone") {
        await b.toss(item.type, item.metadata, 1);
        mgr.log(`[Inventory] Dropped 1x ${item.name} from slot ${slot}`);
        return res.json({ success: true, msg: `Dropped 1× ${item.displayName}.`, inventory: getBotInventorySnapshot(mgr) });
      }
      await b.tossStack(item);
      mgr.log(`[Inventory] Dropped stack (${item.count}x ${item.name}) from slot ${slot}`);
      return res.json({ success: true, msg: `Dropped ${item.count}× ${item.displayName}.`, inventory: getBotInventorySnapshot(mgr) });
    }

    if (action === "equip") {
      const dest = String(body.dest || "hand").trim().toLowerCase();
      if (!VALID_EQUIP_DESTS.has(dest)) {
        return res.json({ success: false, msg: "Invalid destination." });
      }
      await b.equip(item, dest);
      mgr.log(`[Inventory] Equipped ${item.name} to ${dest}`);
      return res.json({ success: true, msg: `Equipped ${item.displayName} → ${dest}.`, inventory: getBotInventorySnapshot(mgr) });
    }

    if (action === "use") {
      await b.equip(item, "hand");
      if (item.foodPoints > 0 || item.name === "potion" || item.name === "milk_bucket") {
        await b.consume();
        mgr.log(`[Inventory] Consumed ${item.name}`);
        return res.json({ success: true, msg: `Consumed ${item.displayName}.`, inventory: getBotInventorySnapshot(mgr) });
      }
      b.activateItem();
      mgr.log(`[Inventory] Used ${item.name}`);
      return res.json({ success: true, msg: `Used ${item.displayName}.`, inventory: getBotInventorySnapshot(mgr) });
    }

    return res.json({ success: false, msg: `Unknown action: ${action}` });
  } catch (err) {
    mgr.log(`[Inventory] Action "${action}" error: ${err.message}`);
    return res.json({ success: false, msg: err.message || "Inventory action failed." });
  }
});

app.get("/inventory", (req, res) => {
  const botOptions = botManagers
    .map(
      (m) =>
        `<option value="${m.id}">#${m.id} ${escapeHTMLServer(m.username)}</option>`,
    )
    .join("");

  res.send(`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <title>${escapeHTMLServer(config.name)} - Inventory</title>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="stylesheet" media="print" onload="this.media='all'"
              href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
        <style>
          *, *::before, *::after { box-sizing: border-box; }
          body {
            font-family: 'Inter', -apple-system, sans-serif;
            background: #0d1117;
            color: #e6edf3;
            margin: 0;
            padding: 20px 14px 48px;
          }
          main { width: 100%; max-width: 640px; margin: 0 auto; }
          .top-nav {
            display: flex; align-items: center; justify-content: space-between;
            gap: 10px; margin-bottom: 18px; flex-wrap: wrap;
          }
          .back-btn {
            display: inline-flex; align-items: center; gap: 6px;
            font-size: 13px; font-weight: 500; color: #8b949e;
            text-decoration: none; background: #161b22;
            border: 1px solid #21262d; border-radius: 8px;
            padding: 7px 12px;
          }
          .back-btn:hover { background: #21262d; color: #c9d1d9; }
          .bot-select {
            background: #161b22; color: #e6edf3;
            border: 1px solid #30363d; border-radius: 8px;
            padding: 7px 12px; font-size: 13px; font-weight: 600;
            font-family: inherit;
          }
          header h1 { font-size: 22px; margin: 0 0 4px; color: #f0f6fc; }
          header p { font-size: 13px; margin: 0 0 14px; color: #8b949e; }
          .toast {
            display: none; padding: 10px 12px; border-radius: 8px;
            font-size: 12.5px; margin-bottom: 12px;
            border: 1px solid #30363d; background: #161b22;
          }
          .toast.show { display: block; }
          .toast.ok   { border-color: #238636; background: #0d2218; color: #3fb950; }
          .toast.err  { border-color: #da3633; background: #200d0d; color: #f85149; }
          .move-banner {
            display: none; padding: 10px 12px; border-radius: 8px;
            font-size: 12.5px; margin-bottom: 12px;
            border: 1px solid #1f6feb; background: #0d1d33; color: #79c0ff;
            align-items: center; justify-content: space-between; gap: 10px;
          }
          .move-banner.show { display: flex; }
          .move-cancel {
            background: #21262d; border: 1px solid #30363d; color: #e6edf3;
            border-radius: 6px; padding: 4px 10px; font-size: 12px; cursor: pointer;
          }
          .stats {
            display: grid; grid-template-columns: repeat(4, 1fr);
            gap: 8px; margin-bottom: 14px;
          }
          .stat {
            background: #161b22; border: 1px solid #21262d;
            border-radius: 10px; padding: 10px; text-align: center;
          }
          .stat-label { font-size: 10.5px; color: #8b949e; text-transform: uppercase; font-weight: 600; }
          .stat-val { font-size: 15px; font-weight: 700; color: #f0f6fc; margin-top: 2px; }
          .card {
            background: #161b22; border: 1px solid #21262d;
            border-radius: 12px; padding: 14px; margin-bottom: 14px;
          }
          .card-title {
            font-size: 11.5px; font-weight: 700; color: #8b949e;
            text-transform: uppercase; letter-spacing: 0.5px;
            margin: 0 0 10px;
          }
          .grid-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }
          .inv-grid {
            display: grid;
            grid-template-columns: repeat(9, minmax(50px, 1fr));
            gap: 5px;
            min-width: 480px;
          }
          .equip-grid {
            display: grid;
            grid-template-columns: repeat(5, 1fr);
            gap: 6px;
          }
          .slot {
            position: relative;
            background: #0d1117;
            border: 1.5px solid #30363d;
            border-radius: 8px;
            min-height: 54px;
            padding: 5px 4px;
            display: flex; flex-direction: column;
            align-items: center; justify-content: center;
            text-align: center;
            cursor: pointer;
            transition: border-color 0.12s, background 0.12s;
            user-select: none;
          }
          .slot:hover { border-color: #58a6ff; }
          .slot.occupied { background: #131a24; border-color: #3d4754; }
          .slot.held { border-color: #3fb950; box-shadow: inset 0 0 0 1px #3fb950; }
          .slot.selected { border-color: #58a6ff; background: #10243d; box-shadow: inset 0 0 0 1px #58a6ff; }
          .slot.move-source { border-color: #d29922; background: #261e0c; }
          .slot-tag {
            position: absolute; top: 2px; left: 4px;
            font-size: 8.5px; color: #6e7681; font-weight: 600;
          }
          .slot-count {
            position: absolute; bottom: 2px; right: 4px;
            font-size: 10.5px; font-weight: 700; color: #f0f6fc;
            background: rgba(13,17,23,0.85); border-radius: 4px; padding: 0 3px;
          }
          .slot-name {
            font-size: 9.5px; line-height: 1.15; color: #e6edf3;
            word-break: break-word; overflow: hidden;
            display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
            max-width: 100%;
          }
          .slot-empty { font-size: 9px; color: #484f58; }
          .slot-dur {
            position: absolute; bottom: 2px; left: 4px; right: 4px;
            height: 2.5px; background: #21262d; border-radius: 2px; overflow: hidden;
          }
          .slot-dur-fill { height: 100%; background: #3fb950; }
          .offline-box {
            text-align: center; padding: 28px 16px;
            color: #8b949e; font-size: 14px;
          }
          .panel {
            background: #161b22; border: 1.5px solid #30363d;
            border-radius: 12px; padding: 14px; margin-bottom: 14px;
            display: none;
          }
          .panel.show { display: block; }
          .panel-head {
            display: flex; justify-content: space-between; align-items: flex-start;
            gap: 10px; margin-bottom: 10px;
          }
          .panel-title { font-size: 16px; font-weight: 700; color: #f0f6fc; margin: 0; }
          .panel-sub { font-size: 12px; color: #8b949e; margin-top: 2px; font-family: 'SF Mono', monospace; }
          .panel-close {
            background: #21262d; border: 1px solid #30363d; color: #8b949e;
            border-radius: 6px; padding: 4px 10px; font-size: 12px; cursor: pointer;
          }
          .enchants { font-size: 12px; color: #d2a8ff; margin-bottom: 10px; }
          .actions-grid {
            display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px;
          }
          .act-btn {
            padding: 9px 10px; border-radius: 8px; font-size: 12.5px; font-weight: 600;
            border: 1px solid #30363d; background: #21262d; color: #e6edf3;
            cursor: pointer; font-family: inherit;
          }
          .act-btn:hover { background: #30363d; }
          .act-btn.primary { border-color: #238636; background: #0d2218; color: #3fb950; }
          .act-btn.blue { border-color: #1f6feb; background: #0d1d33; color: #79c0ff; }
          .act-btn.danger { border-color: #da3633; background: #200d0d; color: #f85149; }
          .refresh-bar {
            display: flex; justify-content: center; align-items: center; gap: 6px;
            font-size: 12px; color: #484f58; margin-top: 10px;
          }
          .dot { width: 7px; height: 7px; border-radius: 50%; background: #3fb950; }
        </style>
      </head>
      <body>
        <main>
          <div class="top-nav">
            <a href="/" class="back-btn">&#8592; Dashboard</a>
            <select id="bot-select" class="bot-select" aria-label="Select bot">${botOptions}</select>
          </div>

          <header>
            <h1>Bot Inventory</h1>
            <p id="inv-subtitle">Loading inventory…</p>
          </header>

          <div id="toast" class="toast" role="status" aria-live="polite"></div>
          <div id="move-banner" class="move-banner">
            <span id="move-text">Tap a destination slot to move item</span>
            <button class="move-cancel" onclick="cancelMove()">Cancel</button>
          </div>

          <div id="panel" class="panel">
            <div class="panel-head">
              <div>
                <div id="panel-title" class="panel-title">Item</div>
                <div id="panel-sub" class="panel-sub">Slot —</div>
              </div>
              <button class="panel-close" onclick="closePanel()">Close</button>
            </div>
            <div id="panel-enchants" class="enchants"></div>
            <div id="panel-actions" class="actions-grid"></div>
          </div>

          <div id="inv-root"></div>

          <div class="refresh-bar">
            <span class="dot"></span>
            <span id="refresh-note">Auto-refreshing every 3 seconds</span>
          </div>
        </main>

        <script>
          (function() {
            var select = document.getElementById('bot-select');
            var params = new URLSearchParams(location.search);
            var initialBot = params.get('bot');
            if (initialBot) select.value = initialBot;

            var lastData = null;
            var selectedSlot = null;
            var moveSourceSlot = null;
            var toastTimer = null;

            function esc(s) {
              return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
                return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
              });
            }

            function showToast(msg, ok) {
              var el = document.getElementById('toast');
              el.textContent = msg;
              el.className = 'toast show ' + (ok ? 'ok' : 'err');
              clearTimeout(toastTimer);
              toastTimer = setTimeout(function() { el.className = 'toast'; }, 3200);
            }

            window.closePanel = function() {
              selectedSlot = null;
              document.getElementById('panel').className = 'panel';
              if (lastData) render(lastData);
            };

            window.cancelMove = function() {
              moveSourceSlot = null;
              document.getElementById('move-banner').className = 'move-banner';
              if (lastData) render(lastData);
            };

            window.startMove = function(slot) {
              moveSourceSlot = slot;
              selectedSlot = null;
              document.getElementById('panel').className = 'panel';
              document.getElementById('move-text').textContent = 'Moving from slot ' + slot + ' — tap destination slot';
              document.getElementById('move-banner').className = 'move-banner show';
              if (lastData) render(lastData);
            };

            window.doAction = async function(action, slot, extra) {
              var botId = select.value;
              var body = Object.assign({ action: action, slot: slot }, extra || {});
              try {
                var r = await fetch('/bots/' + botId + '/inventory/action', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(body)
                });
                var data = await r.json();
                showToast(data.msg || (data.success ? 'Done!' : 'Failed'), data.success);
                if (data.inventory) {
                  lastData = data.inventory;
                  if (action === 'drop' || action === 'move') {
                    selectedSlot = null;
                    document.getElementById('panel').className = 'panel';
                  }
                  render(lastData);
                  if (selectedSlot != null) openPanel(selectedSlot);
                } else {
                  loadInv();
                }
              } catch (e) {
                showToast('Request failed.', false);
              }
            };

            function slotHtml(item, slotIdx, tag, isHeld) {
              var cls = 'slot';
              if (item) cls += ' occupied';
              if (isHeld) cls += ' held';
              if (selectedSlot === slotIdx) cls += ' selected';
              if (moveSourceSlot === slotIdx) cls += ' move-source';
              var durHtml = '';
              if (item && item.maxDurability && item.durabilityUsed > 0) {
                var pct = Math.max(0, Math.min(100, Math.round(((item.maxDurability - item.durabilityUsed) / item.maxDurability) * 100)));
                var color = pct < 25 ? '#f85149' : pct < 55 ? '#d29922' : '#3fb950';
                durHtml = '<div class="slot-dur"><div class="slot-dur-fill" style="width:' + pct + '%;background:' + color + '"></div></div>';
              }
              return '<div class="' + cls + '" onclick="onSlotClick(' + slotIdx + ')" title="' + esc(item ? item.displayName + ' x' + item.count : 'Empty slot ' + slotIdx) + '">' +
                (tag ? '<span class="slot-tag">' + esc(tag) + '</span>' : '') +
                (item
                  ? '<span class="slot-name">' + esc(item.customName || item.displayName) + '</span>' +
                    (item.count > 1 ? '<span class="slot-count">' + item.count + '</span>' : '') +
                    durHtml
                  : '<span class="slot-empty">·</span>') +
              '</div>';
            }

            window.onSlotClick = function(slotIdx) {
              if (!lastData || !lastData.online) return;
              if (moveSourceSlot != null) {
                var src = moveSourceSlot;
                moveSourceSlot = null;
                document.getElementById('move-banner').className = 'move-banner';
                if (src !== slotIdx) {
                  window.doAction('move', src, { toSlot: slotIdx });
                } else {
                  render(lastData);
                }
                return;
              }
              var item = lastData.slots[slotIdx];
              if (!item) {
                if (slotIdx >= 36 && slotIdx <= 44) {
                  window.doAction('hold', slotIdx - 36);
                }
                return;
              }
              selectedSlot = slotIdx;
              render(lastData);
              openPanel(slotIdx);
            };

            function openPanel(slotIdx) {
              var item = lastData && lastData.slots ? lastData.slots[slotIdx] : null;
              if (!item) {
                document.getElementById('panel').className = 'panel';
                return;
              }
              document.getElementById('panel-title').textContent = (item.customName || item.displayName) + ' ×' + item.count;
              var sub = 'Slot ' + slotIdx + ' · ' + item.name;
              if (item.maxDurability) {
                sub += ' · Dur ' + Math.max(0, item.maxDurability - item.durabilityUsed) + '/' + item.maxDurability;
              }
              document.getElementById('panel-sub').textContent = sub;
              var enchEl = document.getElementById('panel-enchants');
              if (item.enchants && item.enchants.length) {
                enchEl.textContent = item.enchants.map(function(e) { return e.name + ' ' + e.lvl; }).join(' · ');
              } else {
                enchEl.textContent = '';
              }
              var btns = [];
              if (slotIdx >= 36 && slotIdx <= 44) {
                btns.push('<button class="act-btn primary" onclick="doAction(\\'hold\\',' + (slotIdx - 36) + ')">Select / Hold</button>');
              } else {
                btns.push('<button class="act-btn primary" onclick="doAction(\\'equip\\',' + slotIdx + ',{dest:\\'hand\\'})">Equip to Hand</button>');
              }
              btns.push('<button class="act-btn blue" onclick="doAction(\\'equip\\',' + slotIdx + ',{dest:\\'off-hand\\'})">Equip Offhand</button>');
              btns.push('<button class="act-btn blue" onclick="doAction(\\'use\\',' + slotIdx + ')">' + (item.foodPoints > 0 ? 'Eat / Consume' : 'Use / Activate') + '</button>');
              btns.push('<button class="act-btn" onclick="startMove(' + slotIdx + ')">Move to Slot…</button>');
              if (/helmet|cap|head|skull|pumpkin/.test(item.name)) {
                btns.push('<button class="act-btn" onclick="doAction(\\'equip\\',' + slotIdx + ',{dest:\\'head\\'})">Wear Helmet</button>');
              } else if (/chestplate|tunic|elytra/.test(item.name)) {
                btns.push('<button class="act-btn" onclick="doAction(\\'equip\\',' + slotIdx + ',{dest:\\'torso\\'})">Wear Chestplate</button>');
              } else if (/leggings|pants/.test(item.name)) {
                btns.push('<button class="act-btn" onclick="doAction(\\'equip\\',' + slotIdx + ',{dest:\\'legs\\'})">Wear Leggings</button>');
              } else if (/boots/.test(item.name)) {
                btns.push('<button class="act-btn" onclick="doAction(\\'equip\\',' + slotIdx + ',{dest:\\'feet\\'})">Wear Boots</button>');
              }
              btns.push('<button class="act-btn danger" onclick="doAction(\\'dropone\\',' + slotIdx + ')">Drop 1</button>');
              btns.push('<button class="act-btn danger" onclick="doAction(\\'drop\\',' + slotIdx + ')">Drop All (' + item.count + ')</button>');
              document.getElementById('panel-actions').innerHTML = btns.join('');
              document.getElementById('panel').className = 'panel show';
            }

            function render(data) {
              var sub = document.getElementById('inv-subtitle');
              var root = document.getElementById('inv-root');
              if (!data.online) {
                sub.textContent = '#' + data.id + ' ' + data.username + ' · Offline (' + data.status + ')';
                root.innerHTML = '<div class="card offline-box">' + esc(data.msg || 'Bot is offline.') + ' Turn it ON from the Dashboard to view inventory.</div>';
                return;
              }
              var totalItems = data.slots.filter(Boolean).length;
              sub.textContent = '#' + data.id + ' ' + data.username + ' · ' + totalItems + ' filled slot(s) · Tap any item for actions';

              var hp = data.health != null ? Math.round(data.health) + '/20' : '—';
              var fd = data.food != null ? Math.round(data.food) + '/20' : '—';
              var statsHtml = '<div class="stats">' +
                '<div class="stat"><div class="stat-label">Health</div><div class="stat-val">' + hp + '</div></div>' +
                '<div class="stat"><div class="stat-label">Food</div><div class="stat-val">' + fd + '</div></div>' +
                '<div class="stat"><div class="stat-label">Level</div><div class="stat-val">' + data.level + '</div></div>' +
                '<div class="stat"><div class="stat-label">Held</div><div class="stat-val">#' + (data.quickBarSlot + 1) + '</div></div>' +
              '</div>';

              var equipHtml = '<div class="card"><div class="card-title">Armor &amp; Offhand</div><div class="equip-grid">' +
                slotHtml(data.slots[5], 5, 'Head', false) +
                slotHtml(data.slots[6], 6, 'Body', false) +
                slotHtml(data.slots[7], 7, 'Legs', false) +
                slotHtml(data.slots[8], 8, 'Feet', false) +
                slotHtml(data.slots[45], 45, 'Off', false) +
              '</div></div>';

              var mainCells = [];
              for (var i = 9; i <= 35; i++) mainCells.push(slotHtml(data.slots[i], i, '', false));
              var mainHtml = '<div class="card"><div class="card-title">Main Inventory (9–35)</div><div class="grid-scroll"><div class="inv-grid">' + mainCells.join('') + '</div></div></div>';

              var hotbarCells = [];
              for (var j = 36; j <= 44; j++) hotbarCells.push(slotHtml(data.slots[j], j, String(j - 35), (j - 36) === data.quickBarSlot));
              var hotbarHtml = '<div class="card"><div class="card-title">Hotbar (1–9 · green = held)</div><div class="grid-scroll"><div class="inv-grid">' + hotbarCells.join('') + '</div></div></div>';

              root.innerHTML = statsHtml + equipHtml + mainHtml + hotbarHtml;
            }

            async function loadInv() {
              try {
                var r = await fetch('/bots/' + select.value + '/inventory');
                var data = await r.json();
                lastData = data;
                render(data);
                if (selectedSlot != null && data.online) openPanel(selectedSlot);
              } catch (e) {
                document.getElementById('inv-subtitle').textContent = 'Failed to fetch inventory';
              }
            }

            select.addEventListener('change', function() {
              selectedSlot = null;
              moveSourceSlot = null;
              document.getElementById('panel').className = 'panel';
              document.getElementById('move-banner').className = 'move-banner';
              history.replaceState(null, '', '/inventory?bot=' + encodeURIComponent(select.value));
              loadInv();
            });

            loadInv();
            setInterval(function() {
              if (moveSourceSlot == null) loadInv();
            }, 3000);
          })();
        </script>
      </body>
    </html>
  `);
});

app.post("/bots/:id/start", (req, res) => {
  const mgr = findBotManager(req.params.id);
  if (!mgr) return res.status(404).json({ success: false, msg: "Bot not found." });
  if (mgr.running) {
    return res.json({ success: false, msg: `${mgr.username} is already ON.` });
  }
  mgr.start(0);
  saveSettingsEnabledState();
  addLog(`[Control] Turned ON #${mgr.id} (${mgr.username})`);
  res.json({ success: true, msg: `${mgr.username} turned ON!`, bot: mgr.getSummary() });
});

app.post("/bots/:id/stop", (req, res) => {
  const mgr = findBotManager(req.params.id);
  if (!mgr) return res.status(404).json({ success: false, msg: "Bot not found." });
  if (!mgr.running) {
    return res.json({ success: false, msg: `${mgr.username} is already OFF.` });
  }
  mgr.stop();
  saveSettingsEnabledState();
  addLog(`[Control] Turned OFF #${mgr.id} (${mgr.username})`);
  res.json({ success: true, msg: `${mgr.username} turned OFF.`, bot: mgr.getSummary() });
});

app.post("/bots/:id/toggle", (req, res) => {
  const mgr = findBotManager(req.params.id);
  if (!mgr) return res.status(404).json({ success: false, msg: "Bot not found." });
  if (mgr.running) {
    mgr.stop();
    saveSettingsEnabledState();
    addLog(`[Control] Turned OFF #${mgr.id} (${mgr.username})`);
    return res.json({ success: true, msg: `${mgr.username} turned OFF.`, bot: mgr.getSummary() });
  }
  mgr.start(0);
  saveSettingsEnabledState();
  addLog(`[Control] Turned ON #${mgr.id} (${mgr.username})`);
  return res.json({ success: true, msg: `${mgr.username} turned ON!`, bot: mgr.getSummary() });
});

// Change the Minecraft server from the dashboard. The bot password is required:
// bots send it to whatever server they join, so visitors must not be able to redirect them.
let serverPasswordFailures = [];
app.post("/server", (req, res) => {
  const fail = (status, msg) => res.status(status).json({ success: false, msg });
  const body = req.body || {};
  const now = Date.now();
  serverPasswordFailures = serverPasswordFailures.filter((t) => now - t < 60000);
  if (serverPasswordFailures.length >= 5) return fail(429, "Too many wrong passwords. Wait a minute.");
  const expected = config.utils?.["auto-auth"]?.password;
  if (!expected || body.password !== expected) {
    serverPasswordFailures.push(now);
    return fail(403, "Wrong bot password.");
  }

  const ip = String(body.ip ?? "").trim();
  const port = Number(body.port);
  const version = String(body.version ?? "").trim();
  if (!/^[a-zA-Z0-9.-]{1,253}$/.test(ip)) return fail(400, "Enter the address without the port.");
  if (!Number.isInteger(port) || port < 1 || port > 65535) return fail(400, "Port must be 1 to 65535.");
  if (version && !mineflayer.testedVersions.includes(version)) {
    return fail(400, `Unsupported version. Newest supported: ${mineflayer.latestSupportedVersion}`);
  }

  Object.assign(config.server, { ip, port, version });
  const staggerMs = config["multi-bot"]?.["stagger-delay"] ?? 6000;
  let restarted = 0;
  botManagers.forEach((mgr) => {
    Object.assign(mgr.botConfig.server, { ip, port, version });
    if (mgr.running) {
      mgr.stop();
      mgr.start(restarted++ * staggerMs);
    }
  });
  saveSettingsEnabledState();
  addLog(`[Control] Server changed to ${ip}:${port} (${version || "auto"})`);
  res.json({ success: true, msg: "Server saved. Bots are reconnecting.", server: `${ip}:${port}` });
});

app.post("/start", (req, res) => {
  const staggerMs =
    config["multi-bot"] && typeof config["multi-bot"]["stagger-delay"] === "number"
      ? config["multi-bot"]["stagger-delay"]
      : 6000;
  let started = 0;
  botManagers.forEach((mgr) => {
    if (!mgr.running) {
      mgr.start(started * staggerMs);
      started++;
    }
  });
  saveSettingsEnabledState();
  if (started === 0) {
    return res.json({ success: false, msg: "All bots are already ON." });
  }
  addLog(`[Control] Started ${started} bot(s) (staggered ${staggerMs}ms)`);
  res.json({ success: true, msg: `Starting ${started} bot(s)!` });
});

app.post("/stop", (req, res) => {
  let stopped = 0;
  botManagers.forEach((mgr) => {
    if (mgr.running) {
      mgr.stop();
      stopped++;
    }
  });
  saveSettingsEnabledState();
  if (stopped === 0) {
    return res.json({ success: false, msg: "All bots are already OFF." });
  }
  addLog(`[Control] Stopped ${stopped} bot(s)`);
  res.json({ success: true, msg: `Stopped ${stopped} bot(s).` });
});

app.post("/command", express.json(), (req, res) => {
  const cmd = (req.body.command || "").trim();
  const botId = req.body.botId != null ? String(req.body.botId).trim() : "all";
  if (!cmd) return res.json({ success: false, msg: "Empty command." });

  addLog(`[Console] (${botId}) > ${cmd}`);

  if (cmd === "/help") {
    const lines = [
      "Available commands:",
      "  /help          - Show this help message",
      "  /pos           - Show coordinates for selected bot(s)",
      "  /inv           - Show inventory items for selected bot(s)",
      "  /status        - Show status for all bots",
      "  /list          - Ask server for player list",
      "  /say <message> - Send a chat message in-game",
      "  /<anything>    - Send any Minecraft command directly",
      "  <text>         - Send plain chat (no slash needed)",
    ];
    lines.forEach((l) => addLog(`[Console] ${l}`));
    return res.json({ success: true, msg: lines.join("\n") });
  }

  const targets =
    botId === "all" || botId === ""
      ? botManagers.filter((m) => m.running && m.bot)
      : [findBotManager(botId)].filter(Boolean);

  if (cmd === "/inv" || cmd === "/inventory") {
    if (targets.length === 0) {
      return res.json({ success: false, msg: "No active bots." });
    }
    const lines = targets.map((m) => {
      const snap = getBotInventorySnapshot(m);
      if (!snap.online) return `#${m.id} ${m.username}: offline`;
      const items = snap.slots.filter(Boolean);
      if (items.length === 0) return `#${m.id} ${m.username}: (empty)`;
      return `#${m.id} ${m.username}: ` + items.map((it) => `${it.displayName} x${it.count} [s${it.slot}]`).join(", ");
    });
    const msg = lines.join("\n");
    addLog(`[Console] ${msg}`);
    return res.json({ success: true, msg });
  }

  if (cmd === "/pos" || cmd === "/coords") {
    if (targets.length === 0) {
      return res.json({ success: false, msg: "No active bots." });
    }
    const lines = targets.map((m) => {
      const pos = m.bot && m.bot.entity ? m.bot.entity.position : null;
      return pos
        ? `#${m.id} ${m.username}: X=${Math.floor(pos.x)} Y=${Math.floor(pos.y)} Z=${Math.floor(pos.z)}`
        : `#${m.id} ${m.username}: unavailable (not spawned)`;
    });
    const msg = lines.join("\n");
    addLog(`[Console] ${msg}`);
    return res.json({ success: true, msg });
  }

  if (cmd === "/status") {
    const lines = botManagers.map((m) => {
      const s = m.getSummary();
      return `#${s.id} ${s.username}: ${s.status} | Uptime: ${s.uptime}s | Reconnects: ${s.reconnectAttempts}`;
    });
    const msg = lines.join("\n");
    addLog(`[Console] ${msg}`);
    return res.json({ success: true, msg });
  }

  const readyTargets = targets.filter(
    (m) => m.bot && typeof m.bot.chat === "function",
  );
  if (readyTargets.length === 0) {
    const msg =
      botId === "all"
        ? "No bots are currently online."
        : "Selected bot is not connected.";
    addLog(`[Console] ${msg}`);
    return res.json({ success: false, msg });
  }

  const results = [];
  let sentCount = 0;
  for (const m of readyTargets) {
    try {
      m.bot.chat(cmd);
      sentCount++;
      results.push(`[${m.username}] Sent: ${cmd}`);
    } catch (err) {
      results.push(`[${m.username}] Error: ${err.message}`);
    }
  }
  const msg = results.join("\n");
  addLog(`[Console] ${msg}`);
  return res.json({ success: sentCount > 0, msg });
});

// ============================================================
//                    END OF WEB TOOLS
//============================================================

// FIX: handle port conflict gracefully - try next port if taken
const server = app.listen(PORT, "0.0.0.0", () => {
  addLog(`[Server] HTTP server started on port ${server.address().port} `);
});
server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    const fallbackPort = PORT + 1;
    addLog(`[Server] Port ${PORT} in use - trying port ${fallbackPort} `);
    server.listen(fallbackPort, "0.0.0.0");
  } else {
    addLog(`[Server] HTTP server error: ${err.message} `);
  }
});

// FIX: only one definition of formatUptime
function formatUptime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `${h}h ${m}m ${s} s`;
}

// ============================================================
// SELF-PING - Prevent Render from sleeping
// FIX: only ping if RENDER_EXTERNAL_URL is set (skip useless localhost ping)
// ============================================================
const SELF_PING_INTERVAL = 10 * 60 * 1000;

function startSelfPing() {
  const renderUrl = process.env.RENDER_EXTERNAL_URL;
  if (!renderUrl) {
    addLog(
      "[KeepAlive] No RENDER_EXTERNAL_URL set - self-ping disabled (running locally)",
    );
    return;
  }
  setInterval(() => {
    const protocol = renderUrl.startsWith("https") ? https : http;
    protocol
      .get(`${renderUrl}/ping`, (res) => {
        // Silent success
      })
      .on("error", (err) => {
        addLog(`[KeepAlive] Self-ping failed: ${err.message}`);
      });
  }, SELF_PING_INTERVAL);
  addLog("[KeepAlive] Self-ping system started (every 10 min)");
}

startSelfPing();

// ============================================================
// MEMORY MONITORING
// ============================================================
setInterval(
  () => {
    const mem = process.memoryUsage();
    const heapMB = (mem.heapUsed / 1024 / 1024).toFixed(2);
    addLog(`[Memory] Heap: ${heapMB} MB`);
  },
  5 * 60 * 1000,
);

// ============================================================
// BOT CREATION WITH RECONNECTION LOGIC
// ============================================================
// ============================================================
// RECONNECTION & TIMEOUT MANAGEMENT
// ============================================================
// FIX: Discord rate limiting - track last send time
let lastDiscordSend = 0;
const DISCORD_RATE_LIMIT_MS = 5000; // min 5s between webhook calls

const FALLBACK_VALID_PACKETS = {
  configuration: new Set([
    "settings",
    "cookie_response",
    "custom_payload",
    "finish_configuration",
    "keep_alive",
    "pong",
    "resource_pack_receive",
    "select_known_packs",
    "custom_click_action",
    "accept_code_of_conduct",
  ]),
  login: new Set([
    "login_start",
    "encryption_begin",
    "login_plugin_response",
    "login_acknowledged",
    "cookie_response",
  ]),
  handshaking: new Set(["set_protocol", "legacy_server_list_ping"]),
};

const packetAllowlistCache = new Map();

function getAllowedPacketsForState(version, state) {
  const key = `${version || "default"}:${state}`;
  if (packetAllowlistCache.has(key)) return packetAllowlistCache.get(key);
  try {
    if (version) {
      const mcData = require("minecraft-data")(version);
      const mappings =
        mcData?.protocol?.[state]?.toServer?.types?.packet?.[1]?.[0]?.type?.[1]
          ?.mappings;
      if (mappings) {
        const set = new Set(Object.values(mappings));
        packetAllowlistCache.set(key, set);
        return set;
      }
    }
  } catch (_) {
    // use fallback below
  }
  const fallback = FALLBACK_VALID_PACKETS[state] || null;
  if (fallback) packetAllowlistCache.set(key, fallback);
  return fallback;
}

const MOVE_PACKET_NAMES = new Set([
  "position",
  "position_look",
  "look",
  "flying",
  "player_input",
]);

const TICK_END_TRIGGER_PACKETS = new Set([
  "position",
  "position_look",
  "look",
  "flying",
]);

function hasInvalidMoveValues(name, params) {
  if (!params || typeof params !== "object") return false;
  if (name === "position" || name === "position_look") {
    if (
      !Number.isFinite(params.x) ||
      !Number.isFinite(params.y) ||
      !Number.isFinite(params.z)
    ) {
      return true;
    }
  }
  if (name === "look" || name === "position_look") {
    if (!Number.isFinite(params.yaw) || !Number.isFinite(params.pitch)) {
      return true;
    }
  }
  return false;
}

/**
 * Workaround for protodef/mineflayer bugs during Velocity server switches
 * (`play -> configuration -> play` via `start_configuration`):
 * 1. mineflayer's physics/anti-afk loops keep calling `bot._client.write('position', ...)`
 *    etc. while `client.state === 'configuration'`. protodef silently encodes any
 *    unknown packet name as a single `0x00` byte (malformed `settings` packet),
 *    causing Velocity's ClientConfigSessionHandler to disconnect the bot.
 * 2. On re-entering `play` state (or `login`/`respawn`), mineflayer sends stale
 *    movement packets BEFORE receiving the server's initial `position` packet,
 *    which triggers "moved too quickly!" / "Invalid move player packet received".
 * 3. Any NaN/Infinity coordinate or rotation value is also dropped before sending.
 */
function guardProtocolStateWrites(bot, logFn = addLog) {
  const client = bot && bot._client;
  if (!client || typeof client.write !== "function") return;
  const origWrite = client.write.bind(client);
  let lastWarnAt = 0;
  let awaitingServerPosition = true;

  const addFirst = (ev, fn) => {
    if (typeof client.prependListener === "function") {
      client.prependListener(ev, fn);
    } else if (typeof client.on === "function") {
      client.on(ev, fn);
    }
  };

  addFirst("state", (newState) => {
    if (newState === "configuration" || newState === "login") {
      awaitingServerPosition = true;
    }
  });
  addFirst("login", () => {
    awaitingServerPosition = true;
  });
  addFirst("respawn", () => {
    awaitingServerPosition = true;
  });
  // Must run BEFORE mineflayer's physics.js `position` handler so its
  // immediate `teleport_confirm` + `position_look` response is allowed through.
  addFirst("position", () => {
    awaitingServerPosition = false;
  });

  const warnThrottled = (msg) => {
    const now = Date.now();
    if (now - lastWarnAt > 5000) {
      lastWarnAt = now;
      logFn(msg);
    }
  };

  client.write = function (name, params) {
    const state = client.protocolState || client.state;
    const allowed = getAllowedPacketsForState(client.version, state);
    if (allowed && !allowed.has(name)) {
      warnThrottled(
        `[Net] Blocked invalid packet "${name}" during "${state}" state`,
      );
      return;
    }
    if (state === "play" && MOVE_PACKET_NAMES.has(name)) {
      if (awaitingServerPosition) {
        warnThrottled(
          `[Net] Blocked premature "${name}" before server position sync`,
        );
        return;
      }
      if (hasInvalidMoveValues(name, params)) {
        warnThrottled(`[Net] Blocked "${name}" with NaN/Infinity values`);
        return;
      }
    }
    const result = origWrite(name, params);
    // Minecraft 1.21.2+ (incl. 1.21.11 / 26.x Purpur/Paper) requires `tick_end`
    // between movement packets ("at most 1 move packet per client tick"), or it
    // kicks with `Invalid move player packet received`.
    if (
      state === "play" &&
      TICK_END_TRIGGER_PACKETS.has(name) &&
      allowed &&
      allowed.has("tick_end")
    ) {
      origWrite("tick_end", {});
    }
    return result;
  };
}

function sanitizeInvalidSkinTextures(bot) {
  const client = bot && bot._client;
  if (!client || typeof client.emit !== "function") return;
  const origEmit = client.emit.bind(client);
  client.emit = function (eventName, ...args) {
    if (eventName === "player_info" && args[0] && args[0].action && args[0].action.add_player && Array.isArray(args[0].data)) {
      for (const item of args[0].data) {
        const props = item && item.player && item.player.properties;
        if (!Array.isArray(props)) continue;
        item.player.properties = props.filter((p) => {
          if (!p || p.name !== "textures" || !p.value) return true;
          try {
            JSON.parse(Buffer.from(p.value, "base64").toString("utf8"));
            return true;
          } catch (_) {
            return false;
          }
        });
      }
    }
    return origEmit(eventName, ...args);
  };
}

// ============================================================
// MULTI-BOT MANAGER (Per-account isolated state & ON/OFF control)
// ============================================================
function buildBotConfig(account) {
  const server = Object.assign({}, config.server, account.server || {});
  const utils = Object.assign({}, config.utils);
  if (config.utils && config.utils["auto-auth"]) {
    utils["auto-auth"] = Object.assign({}, config.utils["auto-auth"]);
    if (typeof account.authPassword === "string" && account.authPassword.length > 0) {
      utils["auto-auth"].password = account.authPassword;
    }
  }
  return Object.assign({}, config, {
    "bot-account": {
      username: account.username,
      password: account.password || "",
      type: account.type || "offline",
    },
    server,
    utils,
  });
}

function createBotManager(account, index) {
  const id = index + 1;
  const botConfig = buildBotConfig(account);
  const username = account.username || `Bot${id}`;

  const mgr = {
    id,
    username,
    enabled: Boolean(account.enabled),
    running: false,
    bot: null,
    activeIntervals: [],
    activeTimeouts: [],
    reconnectTimeoutId: null,
    connectionTimeoutId: null,
    startDelayTimeoutId: null,
    isReconnecting: false,
    spawnHandled: false,
    botConfig,
    state: {
      connected: false,
      lastActivity: Date.now(),
      reconnectAttempts: 0,
      startTime: Date.now(),
      errors: [],
      wasThrottled: false,
    },
    log(msg, extra) {
      if (extra !== undefined) {
        addLog(`[${username}] ${msg} ${extra}`);
      } else {
        addLog(`[${username}] ${msg}`);
      }
    },
    addInterval(callback, delay) {
      const tid = setInterval(callback, delay);
      mgr.activeIntervals.push(tid);
      return tid;
    },
    addTimeout(callback, delay) {
      const tid = setTimeout(() => {
        mgr.activeTimeouts = mgr.activeTimeouts.filter((t) => t !== tid);
        callback();
      }, delay);
      mgr.activeTimeouts.push(tid);
      return tid;
    },
    clearAllTimers() {
      if (mgr.activeIntervals.length > 0) {
        mgr.log(`[Cleanup] Clearing ${mgr.activeIntervals.length} intervals`);
      }
      mgr.activeIntervals.forEach((tid) => clearInterval(tid));
      mgr.activeIntervals = [];
      mgr.activeTimeouts.forEach((tid) => clearTimeout(tid));
      mgr.activeTimeouts = [];
    },
    clearBotTimeouts() {
      if (mgr.reconnectTimeoutId) {
        clearTimeout(mgr.reconnectTimeoutId);
        mgr.reconnectTimeoutId = null;
      }
      if (mgr.connectionTimeoutId) {
        clearTimeout(mgr.connectionTimeoutId);
        mgr.connectionTimeoutId = null;
      }
      if (mgr.startDelayTimeoutId) {
        clearTimeout(mgr.startDelayTimeoutId);
        mgr.startDelayTimeoutId = null;
      }
    },
    getReconnectDelay() {
      if (mgr.state.wasThrottled) {
        mgr.state.wasThrottled = false;
        const throttleDelay = 60000 + Math.floor(Math.random() * 60000);
        mgr.log(`[Bot] Throttle detected - extended delay: ${(throttleDelay / 1000).toFixed(1)}s`);
        return throttleDelay;
      }
      const baseDelay = botConfig.utils["auto-reconnect-delay"] || 3000;
      const maxDelay = botConfig.utils["max-reconnect-delay"] || 30000;
      const delay = Math.min(
        baseDelay * Math.pow(2, mgr.state.reconnectAttempts),
        maxDelay,
      );
      const jitter = Math.floor(Math.random() * 2000);
      return delay + jitter;
    },
    getSummary() {
      let status = "stopped";
      if (mgr.running) {
        if (mgr.state.connected) status = "connected";
        else if (mgr.isReconnecting) status = "reconnecting";
        else status = "connecting";
      }
      return {
        id: mgr.id,
        username: mgr.username,
        enabled: mgr.enabled,
        running: mgr.running,
        connected: mgr.state.connected,
        status,
        uptime: mgr.running
          ? Math.floor((Date.now() - mgr.state.startTime) / 1000)
          : 0,
        coords:
          mgr.bot && mgr.bot.entity ? mgr.bot.entity.position : null,
        reconnectAttempts: mgr.state.reconnectAttempts,
        server: `${botConfig.server.ip}:${botConfig.server.port}`,
      };
    },
    start(delayMs = 0) {
      mgr.enabled = true;
      mgr.running = true;
      mgr.isReconnecting = false;
      mgr.state.reconnectAttempts = 0;
      mgr.state.startTime = Date.now();
      mgr.clearBotTimeouts();
      if (delayMs > 0) {
        mgr.log(`[Bot] Scheduled to join in ${(delayMs / 1000).toFixed(1)}s...`);
        mgr.startDelayTimeoutId = setTimeout(() => {
          mgr.startDelayTimeoutId = null;
          if (!mgr.running) return;
          mgr.connect();
        }, delayMs);
      } else {
        mgr.connect();
      }
    },
    stop() {
      mgr.enabled = false;
      mgr.running = false;
      mgr.isReconnecting = false;
      mgr.spawnHandled = false;
      mgr.state.connected = false;
      mgr.clearBotTimeouts();
      mgr.clearAllTimers();
      if (mgr.bot) {
        const old = mgr.bot;
        mgr.bot = null;
        try {
          old.removeAllListeners();
          old.end("stopped");
        } catch (e) {
          mgr.log("[Cleanup] Error ending bot:", e.message);
        }
      }
    },
    scheduleReconnect() {
      if (!mgr.running) return;
      if (mgr.reconnectTimeoutId) {
        return;
      }
      mgr.isReconnecting = true;
      mgr.state.reconnectAttempts++;
      const delay = mgr.getReconnectDelay();
      mgr.log(`[Bot] Reconnecting in ${(delay / 1000).toFixed(1)}s (attempt #${mgr.state.reconnectAttempts})`);
      mgr.reconnectTimeoutId = setTimeout(() => {
        mgr.reconnectTimeoutId = null;
        mgr.isReconnecting = false;
        if (!mgr.running) return;
        mgr.connect();
      }, delay);
    },
    connect() {
      if (!mgr.running) return;
      if (mgr.bot) {
        const prev = mgr.bot;
        mgr.bot = null;
        mgr.clearAllTimers();
        try {
          prev.removeAllListeners();
          prev.end();
        } catch (e) {
          mgr.log("[Cleanup] Error ending previous bot:", e.message);
        }
      }

      mgr.spawnHandled = false;
      mgr.state.connected = false;
      mgr.log(`[Bot] Connecting to ${botConfig.server.ip}:${botConfig.server.port}...`);

      try {
        const botVersion =
          botConfig.server.version && botConfig.server.version.trim() !== ""
            ? botConfig.server.version
            : false;
        const multiBotCfg = botConfig["multi-bot"] || {};
        const configuredViewDist =
          typeof multiBotCfg["view-distance"] === "number"
            ? multiBotCfg["view-distance"]
            : botManagers.length > 1
              ? 2
              : "normal";
        const currentBot = mineflayer.createBot({
          username: botConfig["bot-account"].username,
          password: botConfig["bot-account"].password || undefined,
          auth: botConfig["bot-account"].type,
          host: botConfig.server.ip,
          port: botConfig.server.port,
          version: botVersion,
          viewDistance: configuredViewDist,
          hideErrors: false,
          checkTimeoutInterval: 600000,
        });
        mgr.bot = currentBot;

        // Protect Velocity configuration transitions, stale moves, NaN values, and 1.21.2+ tick_end.
        guardProtocolStateWrites(currentBot, (m) => mgr.log(m));

        // Prevent mineflayer 4.35.0 crash on non-JSON base64 skin textures.
        sanitizeInvalidSkinTextures(currentBot);

        // Handle 1.21.6+ native Dialog UI authentication BEFORE spawn.
        const dialogAuthState = setupDialogAuth(currentBot, botConfig, (m) => mgr.log(m));

        const lightMode =
          typeof multiBotCfg["light-mode"] === "boolean"
            ? multiBotCfg["light-mode"]
            : botManagers.length > 1;
        if (!lightMode) {
          currentBot.loadPlugin(pathfinder);
        }

        if (mgr.connectionTimeoutId) clearTimeout(mgr.connectionTimeoutId);
        mgr.connectionTimeoutId = setTimeout(() => {
          mgr.connectionTimeoutId = null;
          if (!mgr.running || mgr.bot !== currentBot || mgr.state.connected) return;
          mgr.log("[Bot] Connection timeout - no spawn received");
          mgr.bot = null;
          try {
            currentBot.removeAllListeners();
            currentBot.end();
          } catch (_) {}
          mgr.scheduleReconnect();
        }, 150000);

        currentBot._client.on("state", (newState, oldState) => {
          if (mgr.bot !== currentBot) return;
          if (newState === "configuration" && oldState === "play") {
            mgr.state.connected = false;
            mgr.log("[Bot] Server switching (play -> configuration), pausing actions...");
          } else if (newState === "play" && oldState === "configuration" && mgr.spawnHandled) {
            mgr.state.connected = true;
            mgr.state.lastActivity = Date.now();
            mgr.log("[Bot] Re-entered play state, resuming actions.");
          }
        });

        currentBot.once("spawn", () => {
          if (!mgr.running || mgr.bot !== currentBot || mgr.spawnHandled) return;
          mgr.spawnHandled = true;
          if (mgr.connectionTimeoutId) {
            clearTimeout(mgr.connectionTimeoutId);
            mgr.connectionTimeoutId = null;
          }
          mgr.state.connected = true;
          mgr.state.lastActivity = Date.now();
          mgr.state.reconnectAttempts = 0;
          mgr.state.startTime = Date.now();
          mgr.isReconnecting = false;

          mgr.log(`[Bot] [+] Successfully spawned! (Version: ${currentBot.version})`);
          if (config.discord && config.discord.events && config.discord.events.connect) {
            sendDiscordWebhook(`[+] **${username}** connected to \`${botConfig.server.ip}\``, 0x4ade80);
          }

          const mcData = require("minecraft-data")(currentBot.version);
          let defaultMove = null;
          if (!lightMode) {
            defaultMove = new Movements(currentBot, mcData);
            defaultMove.allowFreeMotion = false;
            defaultMove.canDig = false;
            defaultMove.liquidCost = 1000;
            defaultMove.fallDamageCost = 1000;
          }

          initializeModules(mgr, currentBot, mcData, defaultMove, dialogAuthState);

          mgr.addTimeout(() => {
            if (mgr.running && mgr.bot === currentBot && mgr.state.connected && botConfig.server["try-creative"]) {
              currentBot.chat("/gamemode creative");
              mgr.log("[INFO] Attempted to set creative mode (requires OP)");
            }
          }, 3000);

          currentBot.on("messagestr", (message) => {
            if (
              message.includes("commands.gamemode.success.self") ||
              message.includes("Set own game mode to Creative Mode")
            ) {
              mgr.log("[INFO] Bot is now in Creative Mode.");
            }
          });
        });

        currentBot.on("kicked", (reason) => {
          if (mgr.bot !== currentBot) return;
          const kickReason = typeof reason === "object" ? JSON.stringify(reason) : reason;
          mgr.log(`[Bot] Kicked: ${kickReason}`);
          mgr.state.connected = false;
          mgr.state.errors.push({ type: "kicked", reason: kickReason, time: Date.now() });
          if (mgr.state.errors.length > 50) mgr.state.errors = mgr.state.errors.slice(-25);
          mgr.clearAllTimers();

          const reasonStr = String(kickReason).toLowerCase();
          if (
            reasonStr.includes("throttl") ||
            reasonStr.includes("wait before reconnect") ||
            reasonStr.includes("too fast") ||
            reasonStr.includes("already connected")
          ) {
            mgr.log("[Bot] Throttle / duplicate session detected - extended reconnect delay");
            mgr.state.wasThrottled = true;
          }

          if (config.discord && config.discord.events && config.discord.events.disconnect) {
            sendDiscordWebhook(`[!] **${username}** kicked: ${kickReason}`, 0xff0000);
          }
        });

        currentBot.on("end", (reason) => {
          if (mgr.bot !== currentBot) return;
          mgr.log(`[Bot] Disconnected: ${reason || "Unknown reason"}`);
          mgr.state.connected = false;
          mgr.spawnHandled = false;
          mgr.bot = null;
          if (mgr.connectionTimeoutId) {
            clearTimeout(mgr.connectionTimeoutId);
            mgr.connectionTimeoutId = null;
          }
          mgr.clearAllTimers();

          if (config.discord && config.discord.events && config.discord.events.disconnect) {
            sendDiscordWebhook(`[-] **${username}** disconnected: ${reason || "Unknown"}`, 0xf87171);
          }

          if (mgr.running) {
            mgr.scheduleReconnect();
          }
        });

        currentBot.on("error", (err) => {
          if (mgr.bot !== currentBot) return;
          const msg = err.message || "";
          mgr.log(`[Bot] Error: ${msg}`);
          mgr.state.errors.push({ type: "error", message: msg, time: Date.now() });
          if (mgr.state.errors.length > 50) mgr.state.errors = mgr.state.errors.slice(-25);
        });
      } catch (err) {
        mgr.log(`[Bot] Failed to create bot: ${err.message}`);
        if (mgr.running) mgr.scheduleReconnect();
      }
    },
  };

  return mgr;
}

// ============================================================
// MODULE INITIALIZATION (per-bot)
// ============================================================
function initializeModules(mgr, bot, mcData, defaultMove, dialogAuthState = { handled: false }) {
  const botConfig = mgr.botConfig;
  const botState = mgr.state;
  const isAlive = () => mgr.running && mgr.bot === bot && botState.connected;

  // ---------- AUTO AUTH (REACTIVE) ----------
  if (botConfig.utils["auto-auth"] && botConfig.utils["auto-auth"].enabled) {
    const password = botConfig.utils["auto-auth"].password;
    let authHandled = Boolean(dialogAuthState.handled);

    const tryAuth = (type) => {
      if (authHandled || dialogAuthState.handled || !isAlive()) return;
      authHandled = true;
      if (type === "register") {
        bot.chat(`/register ${password} ${password}`);
        mgr.log("[Auth] Detected register prompt - sent /register");
      } else {
        bot.chat(`/login ${password}`);
        mgr.log("[Auth] Detected login prompt - sent /login");
      }
    };

    bot.on("messagestr", (message) => {
      if (authHandled || dialogAuthState.handled) return;
      const msg = message.toLowerCase();
      if (
        msg.includes("/register") ||
        msg.includes("register ") ||
        msg.includes("please register") ||
        msg.includes("지정된 비밀번호")
      ) {
        tryAuth("register");
      } else if (
        msg.includes("/login") ||
        msg.includes("login ") ||
        msg.includes("please login") ||
        msg.includes("enter your password") ||
        msg.includes("enter password") ||
        msg.includes("verification required") ||
        msg.includes("authenticate") ||
        msg.includes("로그인")
      ) {
        tryAuth("login");
      }
    });

    mgr.addTimeout(() => {
      if (!authHandled && !dialogAuthState.handled && isAlive()) {
        mgr.log("[Auth] No prompt detected after 10s, sending /login as failsafe");
        bot.chat(`/login ${password}`);
        authHandled = true;
      }
    }, 10000);
  }

  // ---------- CHAT MESSAGES ----------
  if (botConfig.utils["chat-messages"] && botConfig.utils["chat-messages"].enabled) {
    const messages = botConfig.utils["chat-messages"].messages;
    if (botConfig.utils["chat-messages"].repeat) {
      let i = 0;
      mgr.addInterval(() => {
        if (isAlive()) {
          bot.chat(messages[i]);
          botState.lastActivity = Date.now();
          i = (i + 1) % messages.length;
        }
      }, botConfig.utils["chat-messages"]["repeat-delay"] * 1000);
    } else {
      messages.forEach((msg, idx) => {
        mgr.addTimeout(() => {
          if (isAlive()) bot.chat(msg);
        }, idx * 1000);
      });
    }
  }

  const multiBotCfg = botConfig["multi-bot"] || {};
  const lightMode =
    typeof multiBotCfg["light-mode"] === "boolean"
      ? multiBotCfg["light-mode"]
      : botManagers.length > 1;
  if (lightMode) {
    mgr.log("[Modules] Light mode active (skipping heavy pathfinder/bed scans for low CPU/RAM)");
  }

  // ---------- MOVE TO POSITION ----------
  if (
    !lightMode &&
    botConfig.position &&
    botConfig.position.enabled &&
    !(
      botConfig.movement &&
      botConfig.movement["circle-walk"] &&
      botConfig.movement["circle-walk"].enabled
    )
  ) {
    bot.pathfinder.setMovements(defaultMove);
    bot.pathfinder.setGoal(
      new GoalBlock(botConfig.position.x, botConfig.position.y, botConfig.position.z),
    );
    mgr.log("[Position] Navigating to configured position...");
  }

  // ---------- ANTI-AFK ----------
  if (botConfig.utils["anti-afk"] && botConfig.utils["anti-afk"].enabled) {
    mgr.addInterval(() => {
      if (!isAlive()) return;
      try { bot.swingArm(); } catch (e) {}
    }, 10000 + Math.floor(Math.random() * 50000));

    mgr.addInterval(() => {
      if (!isAlive()) return;
      try { bot.setQuickBarSlot(Math.floor(Math.random() * 9)); } catch (e) {}
    }, 30000 + Math.floor(Math.random() * 90000));

    mgr.addInterval(() => {
      if (!isAlive() || typeof bot.setControlState !== "function") return;
      if (Math.random() > 0.9) {
        let count = 2 + Math.floor(Math.random() * 4);
        const doTeabag = () => {
          if (count <= 0 || !isAlive() || typeof bot.setControlState !== "function") return;
          try {
            bot.setControlState("sneak", true);
            mgr.addTimeout(() => {
              if (isAlive() && typeof bot.setControlState === "function") bot.setControlState("sneak", false);
              count--;
              mgr.addTimeout(doTeabag, 150);
            }, 150);
          } catch (e) {}
        };
        doTeabag();
      }
    }, 120000 + Math.floor(Math.random() * 180000));

    if (
      !(
        botConfig.movement &&
        botConfig.movement["circle-walk"] &&
        botConfig.movement["circle-walk"].enabled
      )
    ) {
      mgr.addInterval(() => {
        if (!isAlive() || typeof bot.setControlState !== "function") return;
        try {
          const yaw = Math.random() * Math.PI * 2;
          bot.look(yaw, 0, true);
          bot.setControlState("forward", true);
          mgr.addTimeout(() => {
            if (isAlive() && typeof bot.setControlState === "function") bot.setControlState("forward", false);
          }, 500 + Math.floor(Math.random() * 1500));
          botState.lastActivity = Date.now();
        } catch (e) {
          mgr.log("[AntiAFK] Walk error:", e.message);
        }
      }, 120000 + Math.floor(Math.random() * 360000));
    }

    if (botConfig.utils["anti-afk"].sneak) {
      try {
        if (typeof bot.setControlState === "function") bot.setControlState("sneak", true);
      } catch (e) {}
    }
  }

  // ---------- MOVEMENT MODULES ----------
  if (botConfig.movement && botConfig.movement.enabled !== false) {
    const useCircleWalk =
      !lightMode &&
      botConfig.movement["circle-walk"] &&
      botConfig.movement["circle-walk"].enabled;
    if (useCircleWalk) {
      startCircleWalk(mgr, bot, defaultMove);
    }
    if (
      botConfig.movement["random-jump"] &&
      botConfig.movement["random-jump"].enabled &&
      !useCircleWalk
    ) {
      startRandomJump(mgr, bot);
    }
    if (
      botConfig.movement["look-around"] &&
      botConfig.movement["look-around"].enabled
    ) {
      startLookAround(mgr, bot);
    }
  }

  // ---------- CUSTOM MODULES ----------
  if (botConfig.modules.avoidMobs && !botConfig.modules.combat) {
    avoidMobs(mgr, bot);
  }
  if (botConfig.modules.combat && !lightMode) {
    combatModule(mgr, bot, mcData);
  }
  if (botConfig.modules.beds && !lightMode) {
    bedModule(mgr, bot, mcData);
  }
  if (botConfig.modules.chat) {
    chatModule(mgr, bot);
  }

  mgr.log("[Modules] All modules initialized!");
}

// ============================================================
// MOVEMENT HELPERS (per-bot)
// ============================================================
function startCircleWalk(mgr, bot, defaultMove) {
  const radius = mgr.botConfig.movement["circle-walk"].radius;
  let angle = 0;
  let lastPathTime = 0;

  mgr.addInterval(() => {
    if (!mgr.running || mgr.bot !== bot || !mgr.state.connected || !bot.entity) return;
    const now = Date.now();
    if (now - lastPathTime < 2000) return;
    lastPathTime = now;
    try {
      const x = bot.entity.position.x + Math.cos(angle) * radius;
      const z = bot.entity.position.z + Math.sin(angle) * radius;
      bot.pathfinder.setMovements(defaultMove);
      bot.pathfinder.setGoal(
        new GoalBlock(Math.floor(x), Math.floor(bot.entity.position.y), Math.floor(z)),
      );
      angle += Math.PI / 4;
      mgr.state.lastActivity = Date.now();
    } catch (e) {
      mgr.log("[CircleWalk] Error:", e.message);
    }
  }, mgr.botConfig.movement["circle-walk"].speed);
}

function startRandomJump(mgr, bot) {
  mgr.addInterval(() => {
    if (!mgr.running || mgr.bot !== bot || !mgr.state.connected || typeof bot.setControlState !== "function") return;
    try {
      bot.setControlState("jump", true);
      mgr.addTimeout(() => {
        if (mgr.running && mgr.bot === bot && typeof bot.setControlState === "function") {
          bot.setControlState("jump", false);
        }
      }, 300);
      mgr.state.lastActivity = Date.now();
    } catch (e) {
      mgr.log("[RandomJump] Error:", e.message);
    }
  }, mgr.botConfig.movement["random-jump"].interval);
}

function startLookAround(mgr, bot) {
  mgr.addInterval(() => {
    if (!mgr.running || mgr.bot !== bot || !mgr.state.connected) return;
    try {
      const yaw = Math.random() * Math.PI * 2 - Math.PI;
      const pitch = (Math.random() * Math.PI) / 2 - Math.PI / 4;
      bot.look(yaw, pitch, false);
      mgr.state.lastActivity = Date.now();
    } catch (e) {
      mgr.log("[LookAround] Error:", e.message);
    }
  }, mgr.botConfig.movement["look-around"].interval);
}

// ============================================================
// CUSTOM MODULES (per-bot)
// ============================================================
function avoidMobs(mgr, bot) {
  const safeDistance = 5;
  mgr.addInterval(() => {
    if (!mgr.running || mgr.bot !== bot || !mgr.state.connected || !bot.entity || typeof bot.setControlState !== "function") return;
    try {
      const entities = Object.values(bot.entities).filter(
        (e) => e.type === "mob" || (e.type === "player" && e.username !== bot.username),
      );
      for (const e of entities) {
        if (!e.position) continue;
        if (bot.entity.position.distanceTo(e.position) < safeDistance) {
          bot.setControlState("back", true);
          mgr.addTimeout(() => {
            if (mgr.running && mgr.bot === bot && typeof bot.setControlState === "function") {
              bot.setControlState("back", false);
            }
          }, 500);
          break;
        }
      }
    } catch (e) {
      mgr.log("[AvoidMobs] Error:", e.message);
    }
  }, 2000);
}

function combatModule(mgr, bot) {
  let lastAttackTime = 0;
  let lockedTarget = null;
  let lockedTargetExpiry = 0;

  // Use a lightweight 1s interval instead of 20Hz physicsTick to avoid CPU starvation across multiple bots
  mgr.addInterval(() => {
    if (!mgr.running || mgr.bot !== bot || !mgr.state.connected || !bot.entity) return;
    if (!mgr.botConfig.combat["attack-mobs"]) return;

    const now = Date.now();
    if (now - lastAttackTime < 620) return;

    try {
      if (
        lockedTarget &&
        now < lockedTargetExpiry &&
        bot.entities[lockedTarget.id] &&
        lockedTarget.position
      ) {
        if (bot.entity.position.distanceTo(lockedTarget.position) < 4) {
          bot.attack(lockedTarget);
          lastAttackTime = now;
          return;
        }
        lockedTarget = null;
      }

      const mobs = Object.values(bot.entities).filter(
        (e) => e.type === "mob" && e.position && bot.entity.position.distanceTo(e.position) < 4,
      );
      if (mobs.length > 0) {
        lockedTarget = mobs[0];
        lockedTargetExpiry = now + 3000;
        bot.attack(lockedTarget);
        lastAttackTime = now;
      }
    } catch (e) {
      mgr.log("[Combat] Error:", e.message);
    }
  }, 1000);

  bot.on("health", () => {
    if (!mgr.running || mgr.bot !== bot || !mgr.botConfig.combat["auto-eat"]) return;
    try {
      if (bot.food < 14) {
        const food = bot.inventory.items().find((i) => i.foodPoints && i.foodPoints > 0);
        if (food) {
          bot.equip(food, "hand")
            .then(() => bot.consume())
            .catch((e) => mgr.log("[AutoEat] Error:", e.message));
        }
      }
    } catch (e) {
      mgr.log("[AutoEat] Error:", e.message);
    }
  });
}

function bedModule(mgr, bot) {
  let isTryingToSleep = false;

  mgr.addInterval(async () => {
    if (!mgr.running || mgr.bot !== bot || !mgr.state.connected) return;
    if (!mgr.botConfig.beds["place-night"]) return;

    try {
      const isNight = bot.time.timeOfDay >= 12500 && bot.time.timeOfDay <= 23500;
      if (isNight && !isTryingToSleep) {
        const bedBlock = bot.findBlock({
          matching: (block) => block.name.includes("bed"),
          maxDistance: 8,
        });
        if (bedBlock) {
          isTryingToSleep = true;
          try {
            await bot.sleep(bedBlock);
            mgr.log("[Bed] Sleeping...");
          } catch (_) {
          } finally {
            isTryingToSleep = false;
          }
        }
      }
    } catch (e) {
      isTryingToSleep = false;
      mgr.log("[Bed] Error:", e.message);
    }
  }, 10000);
}

function chatModule(mgr, bot) {
  bot.on("chat", (username, message) => {
    if (!mgr.running || mgr.bot !== bot || username === bot.username) return;
    // Ignore messages from sibling bot accounts to prevent reply loops
    if (botManagers.some((m) => m.username === username)) return;

    try {
      if (
        config.discord &&
        config.discord.enabled &&
        config.discord.events &&
        config.discord.events.chat
      ) {
        sendDiscordWebhook(`💬 **${username}**: ${message}`, 0x7289da);
      }

      if (mgr.botConfig.chat && mgr.botConfig.chat.respond) {
        const lowerMsg = message.toLowerCase();
        if (lowerMsg.includes("hello") || lowerMsg.includes("hi")) {
          bot.chat(`Hello, ${username}!`);
        }
        if (message.startsWith("!tp ")) {
          const target = message.split(" ")[1];
          if (target) bot.chat(`/tp ${target}`);
        }
      }
    } catch (e) {
      mgr.log("[Chat] Error:", e.message);
    }
  });
}

// ============================================================
// CONSOLE COMMANDS (stdin)
// ============================================================
const readline = require("readline");
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: false,
});

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  if (trimmed === "status") {
    botManagers.forEach((m) => {
      const s = m.getSummary();
      addLog(`[Status] #${s.id} ${s.username}: ${s.status} | Uptime: ${formatUptime(s.uptime)}`);
    });
    return;
  }

  const startMatch = trimmed.match(/^start\s+(\d+)$/i);
  if (startMatch) {
    const mgr = findBotManager(startMatch[1]);
    if (mgr && !mgr.running) { mgr.start(0); saveSettingsEnabledState(); }
    return;
  }

  const stopMatch = trimmed.match(/^stop\s+(\d+)$/i);
  if (stopMatch) {
    const mgr = findBotManager(stopMatch[1]);
    if (mgr && mgr.running) { mgr.stop(); saveSettingsEnabledState(); }
    return;
  }

  const online = botManagers.filter((m) => m.running && m.bot && m.state.connected);
  if (online.length === 0) {
    addLog("[Console] No bots connected");
    return;
  }

  const msg = trimmed.startsWith("say ")
    ? trimmed.slice(4)
    : trimmed.startsWith("cmd ")
      ? "/" + trimmed.slice(4)
      : trimmed;
  online.forEach((m) => {
    try { m.bot.chat(msg); } catch (_) {}
  });
});

// ============================================================
// DISCORD WEBHOOK INTEGRATION
// ============================================================
function sendDiscordWebhook(content, color = 0x0099ff) {
  if (
    !config.discord ||
    !config.discord.enabled ||
    !config.discord.webhookUrl ||
    config.discord.webhookUrl.includes("YOUR_DISCORD")
  )
    return;

  const now = Date.now();
  if (now - lastDiscordSend < DISCORD_RATE_LIMIT_MS) {
    addLog("[Discord] Rate limited - skipping webhook");
    return;
  }
  lastDiscordSend = now;

  const protocol = config.discord.webhookUrl.startsWith("https") ? https : http;
  const urlParts = new URL(config.discord.webhookUrl);

  const payload = JSON.stringify({
    username: config.name,
    embeds: [
      {
        description: content,
        color,
        timestamp: new Date().toISOString(),
        footer: { text: "Slobos AFK Bot" },
      },
    ],
  });

  const options = {
    hostname: urlParts.hostname,
    port: 443,
    path: urlParts.pathname + urlParts.search,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(payload, "utf8"),
    },
  };

  const req = protocol.request(options, () => {});
  req.on("error", (e) => {
    addLog(`[Discord] Error sending webhook: ${e.message}`);
  });
  req.write(payload);
  req.end();
}

// ============================================================
// CRASH RECOVERY - IMMORTAL MODE (multi-bot safe)
// ============================================================
process.on("uncaughtException", (err) => {
  const msg = err.message || "Unknown";
  addLog(`[FATAL] Uncaught Exception: ${msg}`);
  if (err && err.stack) {
    addLog(`[FATAL] Stack: ${err.stack.split("\n").slice(1, 5).map((s) => s.trim()).join(" | ")}`);
  }

  const isNetworkError =
    msg.includes("PartialReadError") ||
    msg.includes("ECONNRESET") ||
    msg.includes("EPIPE") ||
    msg.includes("ETIMEDOUT") ||
    msg.includes("timed out") ||
    msg.includes("write after end") ||
    msg.includes("This socket has been ended");

  if (isNetworkError) {
    addLog("[FATAL] Known network/protocol error - recovering disconnected bots...");
  }

  // Only recover bots that are turned ON and NOT currently connected
  botManagers.forEach((mgr) => {
    if (!mgr.running || mgr.state.connected) return;
    mgr.clearAllTimers();
    if (mgr.isReconnecting) {
      mgr.isReconnecting = false;
      if (mgr.reconnectTimeoutId) {
        clearTimeout(mgr.reconnectTimeoutId);
        mgr.reconnectTimeoutId = null;
      }
    }
    setTimeout(() => {
      if (mgr.running && !mgr.state.connected) mgr.scheduleReconnect();
    }, isNetworkError ? 5000 : 10000);
  });
});

process.on("unhandledRejection", (reason) => {
  const msg = String(reason);
  addLog(`[FATAL] Unhandled Rejection: ${reason}`);
  const isNetworkError =
    msg.includes("ETIMEDOUT") ||
    msg.includes("ECONNRESET") ||
    msg.includes("EPIPE") ||
    msg.includes("ENOTFOUND") ||
    msg.includes("timed out") ||
    msg.includes("PartialReadError");

  if (isNetworkError) {
    botManagers.forEach((mgr) => {
      if (mgr.running && !mgr.state.connected && !mgr.isReconnecting) {
        mgr.clearAllTimers();
        mgr.scheduleReconnect();
      }
    });
  }
});

process.on("SIGTERM", () => {
  addLog("[System] SIGTERM received — ignoring, bots will stay alive.");
});

process.on("SIGINT", () => {
  addLog("[System] SIGINT received — ignoring, bots will stay alive.");
});

// ============================================================
// EVENT LOOP LAG MONITOR (detects Railway CPU starvation)
// ============================================================
let lastLoopTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const lagMs = now - lastLoopTick - 5000;
  lastLoopTick = now;
  if (lagMs > 3000) {
    addLog(`[Perf] Event loop stalled for ${lagMs}ms (high CPU load)`);
  }
}, 5000);

// ============================================================
// INITIALIZE & START ALL ENABLED BOTS (staggered)
// ============================================================
const configuredBots =
  Array.isArray(config.bots) && config.bots.length > 0
    ? config.bots
    : [Object.assign({}, config["bot-account"], { enabled: true })];

botManagers = configuredBots.map((acc, idx) => createBotManager(acc, idx));

const staggerDelay =
  config["multi-bot"] && typeof config["multi-bot"]["stagger-delay"] === "number"
    ? config["multi-bot"]["stagger-delay"]
    : 6000;

addLog("=".repeat(50));
addLog("  Minecraft AFK Bot v3.0 - Multi-Bot Edition");
addLog("=".repeat(50));
addLog(`Server: ${config.server.ip}:${config.server.port}`);
addLog(`Version: ${config.server.version}`);
addLog(`Accounts configured: ${botManagers.length} (enabled: ${botManagers.filter((m) => m.enabled).length})`);
addLog(`Stagger delay: ${staggerDelay}ms`);
addLog("=".repeat(50));

let enabledIndex = 0;
botManagers.forEach((mgr) => {
  if (mgr.enabled) {
    mgr.start(enabledIndex * staggerDelay);
    enabledIndex++;
  } else {
    mgr.log("[Bot] Account is OFF (enable from dashboard or settings.json)");
  }
});
