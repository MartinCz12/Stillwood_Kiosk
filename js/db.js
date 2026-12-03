// Stillwood Mini Pantry – shared Supabase client and small helpers.
// Used by the guest kiosk now and the owner screen in Phase 3.
(function () {
  const cfg = window.STILLWOOD_CONFIG || {};
  const ready = Boolean(
    cfg.supabaseUrl && cfg.supabaseAnonKey &&
    !cfg.supabaseUrl.startsWith('PASTE') && !cfg.supabaseAnonKey.startsWith('PASTE')
  );

  window.sw = {
    config: cfg,
    ready: ready,
    db: ready ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey) : null,

    // ₱1,234 (keeps centavos only when there are any)
    peso: function (n) {
      return '₱' + Number(n).toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    },

    // Escape text before it goes into an HTML string
    esc: function (s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }
  };
})();
