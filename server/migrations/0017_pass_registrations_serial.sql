-- The roster's Wallet column looks up each member's Apple Wallet registrations by pass serial.

CREATE INDEX IF NOT EXISTS pass_registrations_serial
  ON pass_registrations (serial);
