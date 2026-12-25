import { execute } from "./db";
import { cleanIncoming } from "./incoming";

/**
 * Cleanup expired 2FA sessions (runs every 10 minutes)
 */
async function cleanup2faSessions() {
  const now = new Date().toISOString();
  await execute("DELETE FROM totp_sessions WHERE expires_at < ?", [now]);
}

const tidy = () => { cleanup2faSessions().catch(() => {}); cleanIncoming().catch(() => {}); };

// Run cleanup every 10 minutes
const cleanupInterval = setInterval(tidy, 10 * 60 * 1000);
cleanupInterval.unref();

// Run once on startup
tidy();

export { cleanup2faSessions };
