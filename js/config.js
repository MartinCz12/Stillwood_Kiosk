// Stillwood Mini Pantry – settings.
// The developer pastes the Supabase Project URL and anon (public) key below.
// The anon key is meant to be public: the database rules only let guests read
// the item list and place orders through place_order().
window.STILLWOOD_CONFIG = {
  supabaseUrl: 'https://dlcjvriyclfvlnptjysl.supabase.co',
  supabaseAnonKey: 'sb_publishable_W0FiTPu6CFo17VfDd0urAA_X7leI0-R',

  // Payment QR images shown after an order is placed (developer adds the files).
  paymentQrs: [
    { label: 'Payment QR 1', src: 'assets/qr/payment-qr-1.png' },
    { label: 'Payment QR 2', src: 'assets/qr/payment-qr-2.png' }
  ],

  // The pay screen goes back to the pantry on its own after this many minutes.
  resetAfterMinutes: 10
};
