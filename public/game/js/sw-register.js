// Offline support: register the service worker on secure contexts only
// (HTTPS, or localhost for development). Plain-HTTP LAN deployments cannot
// register a service worker; the game simply keeps working online as before.
(function () {
  if (!('serviceWorker' in navigator)) return;
  if (!window.isSecureContext) return;
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('/sw.js').catch(function () {});
  });
})();
