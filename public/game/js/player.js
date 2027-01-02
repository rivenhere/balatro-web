/*
 * player.js — page-side player identity (localStorage nickname + device cloud ID), online-board opt-in,
 * and detection of the shared local board service (/api/local/status).
 *
 * Online board (LB_API, default https://balatro.025060.xyz):
 *   GET/POST /api/leaderboard → {ok,top:[...]} / submit a score {ok,rank,...}
 *   GET/POST /api/progress    → {ok,players:[...]} / sync progress {ok}
 *   GET /api/name · POST /api/rename · POST /api/leave · POST /api/feedback
 * Local PK board: served by the self-hosted local server under /api/local/*; the two boards never
 * fall back to each other. The player name lives in browser localStorage and is uploaded with scores.
 * A self-hosted server can be started with --no-online-board, reported as online_board_enabled=false
 * in /api/local/status: the page then hides the online tab and never contacts the online board.
 */
export var LB_API = (function () {
  try { return localStorage.getItem('balatro_lb_api') || 'https://balatro.025060.xyz'; }
  catch (e) { return 'https://balatro.025060.xyz'; }
})();

// Local PK requires a shared local board service behind the page (/api/local/status returning {ok:true,local:true}),
// not just data sitting in each browser. The local API is deployed alongside the page, so derive the base path:
//   /app/Balatro/ → /app/Balatro/api/local/* (fnOS app)
//   /balatro/     → /balatro/api/local/* (subpath deployment)
//   /             → /api/local/* (LAN server at the root)
export var LB_LOCAL_BASE = (location.pathname || '').replace(/\/[^/]*$/, '').replace(/\/$/, '');

// Public online board switch reported by the local server (default on; only the server can turn it off).
// Remember the last reported value so an offline cold start still respects --no-online-board.
var ONLINE_ENABLED_KEY = 'balatro_online_board_enabled';
var onlineBoardEnabled = (function () {
  try {
    var v = localStorage.getItem(ONLINE_ENABLED_KEY);
    return v === null ? true : v === 'true';
  } catch (e) { return true; }
})();
export function isOnlineBoardEnabled() { return onlineBoardEnabled; }

// Probe whether the local board service is really available (do not guess from the URL); cache success, retry 10s after failure
var localBoardPromise = null;
var localBoardFailAt = 0;
export function getLocalBoardReady() {
  if (localBoardPromise) return localBoardPromise;
  if (Date.now() - localBoardFailAt < 10000) return Promise.resolve(false);
  localBoardPromise = fetch(LB_LOCAL_BASE + '/api/local/status', { cache: 'no-cache' })
    .then(function (r) {
      if (!r.ok) return false;
      return r.json().then(function (res) {
        // Dedicated status endpoint so other services' responses are not mistaken for ours
        var ok = !!(res && res.ok === true && res.local === true);
        if (ok) {
          onlineBoardEnabled = res.online_board_enabled !== false;
          try { localStorage.setItem(ONLINE_ENABLED_KEY, onlineBoardEnabled ? 'true' : 'false'); } catch (_) { }
        }
        return ok;
      });
    })
    .catch(function () { return false; })
    .then(function (ok) {
      if (!ok) { localBoardPromise = null; localBoardFailAt = Date.now(); }
      return ok;
    });
  return localBoardPromise;
}

var LB_NAME_KEY = 'balatro_lb_name';
var LB_ONLINE_KEY = 'balatro_lb_online'; // '1' = player opted in to the online board
export function isOnlineJoined() {
  try { return localStorage.getItem(LB_ONLINE_KEY) === '1'; } catch (e) { return false; }
}
export function setOnlineJoined(v) {
  try { localStorage.setItem(LB_ONLINE_KEY, v ? '1' : '0'); } catch (e) { }
}

// Random name: English adjective + noun + three digits (mirrors the 3D-Breakout lbRandomName word lists,
// 3D-Breakout/web/assets/records_v42.js:814-818), e.g. "LightningPenguin357"
var LB_ADJ = ['Lightning', 'Phantom', 'Blaze', 'Frost', 'Thunder', 'Star', 'Gale', 'Shadow', 'Rainbow', 'Mech', 'Pixel', 'Neon'];
var LB_NOUN = ['Penguin', 'Cheetah', 'Eagle', 'Shark', 'Rocket', 'Ninja', 'Knight', 'Ghost', 'Tiger', 'Panda', 'Phoenix', 'Wolf'];
function lbRandomName() {
  return LB_ADJ[(Math.random() * LB_ADJ.length) | 0] +
    LB_NOUN[(Math.random() * LB_NOUN.length) | 0] +
    (100 + ((Math.random() * 900) | 0));
}

// Device cloud ID (dzk format convention, prefix bal = web Balatro; same scheme as huarong hr-lb.js deviceCid):
// renaming keeps scores; the server migrates old entries by cid
export function deviceCid() {
  try {
    var cid = localStorage.getItem('balatro_cid');
    if (!cid) {
      var seg = function () { return Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0'); };
      cid = 'bal-' + seg() + '-' + seg() + '-' + seg();
      localStorage.setItem('balatro_cid', cid);
    }
    return cid;
  } catch (e) { return ''; }
}

export function getLbName() {
  try {
    var n = localStorage.getItem(LB_NAME_KEY);
    if (!n) {
      // First visit: assign a random default name and remember it
      n = lbRandomName();
      localStorage.setItem(LB_NAME_KEY, n);
    }
    return n;
  } catch (e) { return ''; }
}

export function setLbName(name) {
  try { localStorage.setItem(LB_NAME_KEY, name); } catch (e) { }
}

// Logged-in local account (null when no local server / not logged in). Set by account.js when the
// session status is fetched. When present, the account nickname is the board name and all online
// board requests go through the local server proxy (/api/local/online/*) with the bound cloud ID.
var localAccount = null;
export function setLocalAccount(account) {
  localAccount = account || null;
}
export function isLocalAccount() {
  return !!localAccount;
}

// URL prefix for online leaderboard API calls: same-origin local proxy in account mode, direct online server otherwise.
export function onlineUrl(path) {
  if (isLocalAccount()) return LB_LOCAL_BASE + '/api/local/online' + path;
  return LB_API + '/api' + path;
}
