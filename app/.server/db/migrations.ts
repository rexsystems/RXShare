import type { DbType } from "./adapter";

export function getMigrationSQL(dbType: DbType): string[] {
  const autoTs = dbType === "sqlite"
    ? "TEXT NOT NULL DEFAULT (datetime('now'))"
    : "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP";
  const autoTsNullable = dbType === "sqlite" ? "TEXT" : "DATETIME NULL";
  const intBool = "INTEGER";
  const textType = "TEXT";
  const intType = "INTEGER";

  return [
    `CREATE TABLE IF NOT EXISTS users (
      id ${textType} PRIMARY KEY,
      email ${textType} NOT NULL UNIQUE,
      username ${textType} UNIQUE,
      password_hash ${textType} NOT NULL,
      created_at ${autoTs},
      last_sign_in_at ${autoTsNullable}
    )`,
    `CREATE TABLE IF NOT EXISTS uploads (
      id ${textType} PRIMARY KEY,
      user_id ${textType} NOT NULL,
      file_name ${textType} NOT NULL,
      original_name ${textType} NOT NULL,
      mime_type ${textType} NOT NULL,
      file_size ${intType} NOT NULL,
      file_path ${textType} NOT NULL,
      thumbnail_path ${textType},
      preview_path ${textType},
      is_public ${intBool} NOT NULL DEFAULT 1,
      views ${intType} NOT NULL DEFAULT 0,
      created_at ${autoTs},
      updated_at ${autoTs},
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS tags (
      id ${textType} PRIMARY KEY,
      name ${textType} NOT NULL,
      user_id ${textType} NOT NULL,
      created_at ${autoTs},
      UNIQUE(name, user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS upload_tags (
      upload_id ${textType} NOT NULL,
      tag_id ${textType} NOT NULL,
      PRIMARY KEY (upload_id, tag_id),
      FOREIGN KEY (upload_id) REFERENCES uploads(id) ON DELETE CASCADE,
      FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS api_tokens (
      id ${textType} PRIMARY KEY,
      user_id ${textType} NOT NULL,
      token ${textType} NOT NULL UNIQUE,
      name ${textType} NOT NULL,
      last_used_at ${autoTsNullable},
      created_at ${autoTs},
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS user_settings (
      id ${textType} PRIMARY KEY,
      user_id ${textType} NOT NULL UNIQUE,
      disk_quota ${intType} NOT NULL DEFAULT 1073741824,
      disk_used ${intType} NOT NULL DEFAULT 0,
      default_public ${intBool} NOT NULL DEFAULT 1,
      embed_title ${textType} NOT NULL DEFAULT 'File Upload',
      embed_description ${textType},
      embed_color ${textType} NOT NULL DEFAULT '#f97316',
      is_admin ${intBool} NOT NULL DEFAULT 0,
      is_active ${intBool} NOT NULL DEFAULT 1,
      custom_css ${textType},
      max_upload_size ${intType} NOT NULL DEFAULT 104857600,
      custom_path ${textType},
      created_at ${autoTs},
      updated_at ${autoTs},
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS system_settings (
      id ${textType} PRIMARY KEY,
      site_name ${textType} NOT NULL DEFAULT 'RXShare',
      site_description ${textType} NOT NULL DEFAULT 'Simple file sharing',
      allow_registration ${intBool} NOT NULL DEFAULT 1,
      allow_login ${intBool} NOT NULL DEFAULT 1,
      allow_email ${intBool} NOT NULL DEFAULT 1,
      default_quota ${intType} NOT NULL DEFAULT 1073741824,
      max_upload_size ${intType} NOT NULL DEFAULT 104857600,
      primary_color ${textType} NOT NULL DEFAULT '#f97316',
      accent_color ${textType} NOT NULL DEFAULT '#ea580c',
      base_url ${textType},
      dashboard_layout ${textType} NOT NULL DEFAULT 'header',
      logo_url ${textType},
      created_at ${autoTs},
      updated_at ${autoTs}
    )`,
  ];
}

export function getIndexSQL(): string[] {
  return [
    "CREATE INDEX IF NOT EXISTS idx_uploads_user_id ON uploads(user_id)",
    "CREATE INDEX IF NOT EXISTS idx_uploads_created_at ON uploads(created_at)",
    "CREATE INDEX IF NOT EXISTS idx_uploads_is_public ON uploads(is_public)",
    "CREATE INDEX IF NOT EXISTS idx_uploads_file_name ON uploads(file_name)",
    "CREATE INDEX IF NOT EXISTS idx_tags_user_id ON tags(user_id)",
    "CREATE INDEX IF NOT EXISTS idx_api_tokens_token ON api_tokens(token)",
    "CREATE INDEX IF NOT EXISTS idx_api_tokens_user_id ON api_tokens(user_id)",
    "CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)",
    "CREATE INDEX IF NOT EXISTS idx_users_username ON users(username)",
    "CREATE INDEX IF NOT EXISTS idx_uploads_file_hash ON uploads(file_hash)",
  ];
}

export function getMigrationUpdates(): string[] {
  return [
    "ALTER TABLE uploads ADD COLUMN preview_path TEXT",
    "ALTER TABLE system_settings ADD COLUMN dashboard_layout TEXT NOT NULL DEFAULT 'header'",
    "ALTER TABLE system_settings ADD COLUMN logo_url TEXT",
    "ALTER TABLE system_settings ADD COLUMN background_pattern TEXT NOT NULL DEFAULT 'none'",
    "ALTER TABLE uploads ADD COLUMN downloads INTEGER NOT NULL DEFAULT 0",
    // File expiration & password protection
    "ALTER TABLE uploads ADD COLUMN expires_at TEXT",
    "ALTER TABLE uploads ADD COLUMN password_hash TEXT",
    // Folder support
    "ALTER TABLE uploads ADD COLUMN folder_id TEXT",
    // Soft delete (trash)
    "ALTER TABLE uploads ADD COLUMN deleted_at TEXT",
    // Duplicate file detection (SHA-256)
    "ALTER TABLE uploads ADD COLUMN file_hash TEXT",
    // File notes/description
    "ALTER TABLE uploads ADD COLUMN description TEXT",
    // ShareX auto-folder name
    "ALTER TABLE user_settings ADD COLUMN sharex_folder_name TEXT DEFAULT 'ShareX'",
    // External URL support for short links
    "ALTER TABLE short_links ADD COLUMN external_url TEXT",
    // Extended embed customization
    "ALTER TABLE user_settings ADD COLUMN embed_author TEXT",
    "ALTER TABLE user_settings ADD COLUMN embed_site_name TEXT",
    "ALTER TABLE user_settings ADD COLUMN embed_logo_url TEXT",
    // ShareX URL mode preference (raw or viewer)
    "ALTER TABLE user_settings ADD COLUMN sharex_url_mode TEXT DEFAULT 'raw'",
    // Custom avatar
    "ALTER TABLE user_settings ADD COLUMN avatar_url TEXT",
    // Duplicate file handling: reject (409), reuse (return existing), allow (upload anyway)
    "ALTER TABLE user_settings ADD COLUMN duplicate_handling TEXT DEFAULT 'reject'",
    // 2FA/MFA support
    "ALTER TABLE users ADD COLUMN totp_secret TEXT",
    "ALTER TABLE users ADD COLUMN totp_enabled INTEGER DEFAULT 0",
    "ALTER TABLE users ADD COLUMN backup_codes TEXT",
    // CAPTCHA configuration
    "ALTER TABLE system_settings ADD COLUMN captcha_provider TEXT DEFAULT 'none'",
    "ALTER TABLE system_settings ADD COLUMN captcha_site_key TEXT",
    "ALTER TABLE system_settings ADD COLUMN captcha_secret_key TEXT",
    "ALTER TABLE system_settings ADD COLUMN captcha_on_login INTEGER DEFAULT 0",
    "ALTER TABLE system_settings ADD COLUMN captcha_on_signup INTEGER DEFAULT 0",
    "ALTER TABLE system_settings ADD COLUMN captcha_on_upload INTEGER DEFAULT 0",
    // Powered by badge
    "ALTER TABLE system_settings ADD COLUMN show_powered_by INTEGER DEFAULT 1",
    // User-controlled dashboard layout
    "ALTER TABLE system_settings ADD COLUMN user_controlled_layout INTEGER DEFAULT 0",
    "ALTER TABLE user_settings ADD COLUMN dashboard_layout TEXT DEFAULT 'sidebar'",
    // User invite quotas
    "ALTER TABLE user_settings ADD COLUMN invite_quota INTEGER DEFAULT 0",
    "ALTER TABLE user_settings ADD COLUMN invites_used INTEGER DEFAULT 0",
    // Default invite quota for new registrations
    "ALTER TABLE system_settings ADD COLUMN default_invite_quota INTEGER DEFAULT 0",
    // Email / Resend config
    "ALTER TABLE system_settings ADD COLUMN resend_api_key TEXT",
    "ALTER TABLE system_settings ADD COLUMN email_from TEXT",
    // Email verified flag
    "ALTER TABLE users ADD COLUMN email_verified INTEGER DEFAULT 0",
    // Photo library. taken_at is wall-clock time at the camera, without a zone (see media/dates.ts)
    "ALTER TABLE uploads ADD COLUMN media_version INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE uploads ADD COLUMN media_kind TEXT",
    "ALTER TABLE uploads ADD COLUMN taken_at TEXT",
    "ALTER TABLE uploads ADD COLUMN taken_at_manual INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE uploads ADD COLUMN display_path TEXT",
    "ALTER TABLE uploads ADD COLUMN width INTEGER",
    "ALTER TABLE uploads ADD COLUMN height INTEGER",
    "ALTER TABLE uploads ADD COLUMN duration REAL",
    "ALTER TABLE uploads ADD COLUMN animated INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE uploads ADD COLUMN thumbhash TEXT",
    "ALTER TABLE uploads ADD COLUMN phash TEXT",
    "ALTER TABLE uploads ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE uploads ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE uploads ADD COLUMN latitude REAL",
    "ALTER TABLE uploads ADD COLUMN longitude REAL",
    "ALTER TABLE uploads ADD COLUMN city TEXT",
    "ALTER TABLE uploads ADD COLUMN country TEXT",
    "ALTER TABLE uploads ADD COLUMN camera TEXT",
    "ALTER TABLE uploads ADD COLUMN lens TEXT",
    "ALTER TABLE uploads ADD COLUMN f_number REAL",
    "ALTER TABLE uploads ADD COLUMN exposure REAL",
    "ALTER TABLE uploads ADD COLUMN iso REAL",
    "ALTER TABLE uploads ADD COLUMN focal_length REAL",
    // Every row needs a date to sort by; the background job replaces it with the capture date where there is one
    "UPDATE uploads SET taken_at = REPLACE(SUBSTR(created_at, 1, 19), ' ', 'T') WHERE taken_at IS NULL",
    "UPDATE uploads SET media_kind = SUBSTR(mime_type, 1, 5) WHERE media_kind IS NULL AND SUBSTR(mime_type, 1, 6) IN ('image/', 'video/')",
  ];
}

export function getNewTablesSQL(dbType: DbType): string[] {
  const autoTs = dbType === "sqlite"
    ? "TEXT NOT NULL DEFAULT (datetime('now'))"
    : "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP";
  const autoTsNullable = dbType === "sqlite" ? "TEXT" : "DATETIME NULL";
  const textType = "TEXT";
  const intType = "INTEGER";
  const intBool = "INTEGER";

  return [
    // Folders
    `CREATE TABLE IF NOT EXISTS folders (
      id ${textType} PRIMARY KEY,
      user_id ${textType} NOT NULL,
      name ${textType} NOT NULL,
      is_public ${intBool} NOT NULL DEFAULT 1,
      created_at ${autoTs},
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`,
    // Audit log
    `CREATE TABLE IF NOT EXISTS audit_logs (
      id ${textType} PRIMARY KEY,
      user_id ${textType},
      action ${textType} NOT NULL,
      target_type ${textType},
      target_id ${textType},
      details ${textType},
      ip_address ${textType},
      created_at ${autoTs}
    )`,
    // Webhooks
    `CREATE TABLE IF NOT EXISTS webhooks (
      id ${textType} PRIMARY KEY,
      name ${textType} NOT NULL,
      url ${textType} NOT NULL,
      events ${textType} NOT NULL DEFAULT 'upload,delete',
      is_active ${intBool} NOT NULL DEFAULT 1,
      secret ${textType},
      created_at ${autoTs}
    )`,
    // Invites
    `CREATE TABLE IF NOT EXISTS invites (
      id ${textType} PRIMARY KEY,
      code ${textType} NOT NULL UNIQUE,
      created_by ${textType} NOT NULL,
      used_by ${textType},
      max_uses ${intType} NOT NULL DEFAULT 1,
      uses ${intType} NOT NULL DEFAULT 0,
      expires_at ${autoTsNullable},
      created_at ${autoTs},
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
    )`,
    // Indexes for new tables
    "CREATE INDEX IF NOT EXISTS idx_folders_user_id ON folders(user_id)",
    "CREATE INDEX IF NOT EXISTS idx_uploads_folder_id ON uploads(folder_id)",
    "CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at)",
    "CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id ON audit_logs(user_id)",
    "CREATE INDEX IF NOT EXISTS idx_invites_code ON invites(code)",
    // Short links
    `CREATE TABLE IF NOT EXISTS short_links (
      id ${textType} PRIMARY KEY,
      code ${textType} NOT NULL UNIQUE,
      upload_id ${textType},
      user_id ${textType} NOT NULL,
      external_url ${textType},
      clicks ${intType} NOT NULL DEFAULT 0,
      created_at ${autoTs},
      FOREIGN KEY (upload_id) REFERENCES uploads(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`,
    "CREATE INDEX IF NOT EXISTS idx_short_links_code ON short_links(code)",
    // Feature flags
    `CREATE TABLE IF NOT EXISTS feature_flags (
      key ${textType} PRIMARY KEY,
      label ${textType} NOT NULL,
      description ${textType},
      enabled ${intBool} NOT NULL DEFAULT 1,
      members_enabled ${intBool} NOT NULL DEFAULT 1
    )`,
    // 2FA verification sessions (temporary codes during login)
    `CREATE TABLE IF NOT EXISTS totp_sessions (
      id ${textType} PRIMARY KEY,
      user_id ${textType} NOT NULL,
      expires_at ${autoTs},
      created_at ${autoTs},
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`,
    "CREATE INDEX IF NOT EXISTS idx_totp_sessions_user_id ON totp_sessions(user_id)",
    "CREATE INDEX IF NOT EXISTS idx_totp_sessions_expires_at ON totp_sessions(expires_at)",
    // Password reset tokens
    `CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id ${textType} PRIMARY KEY,
      user_id ${textType} NOT NULL,
      token ${textType} NOT NULL UNIQUE,
      expires_at ${autoTs},
      used ${intBool} NOT NULL DEFAULT 0,
      created_at ${autoTs},
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`,
    "CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_token ON password_reset_tokens(token)",
    // Albums: a file can be in many, unlike folders
    `CREATE TABLE IF NOT EXISTS albums (
      id ${textType} PRIMARY KEY,
      user_id ${textType} NOT NULL,
      name ${textType} NOT NULL,
      description ${textType},
      cover_id ${textType},
      created_at ${autoTs},
      updated_at ${autoTs},
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS album_uploads (
      album_id ${textType} NOT NULL,
      upload_id ${textType} NOT NULL,
      added_at ${autoTs},
      PRIMARY KEY (album_id, upload_id),
      FOREIGN KEY (album_id) REFERENCES albums(id) ON DELETE CASCADE,
      FOREIGN KEY (upload_id) REFERENCES uploads(id) ON DELETE CASCADE
    )`,
    // Share links open either one album (album_id) or a fixed selection (share_link_uploads)
    `CREATE TABLE IF NOT EXISTS share_links (
      id ${textType} PRIMARY KEY,
      code ${textType} NOT NULL UNIQUE,
      user_id ${textType} NOT NULL,
      album_id ${textType},
      title ${textType},
      password_hash ${textType},
      expires_at ${textType},
      allow_download ${intBool} NOT NULL DEFAULT 1,
      views ${intType} NOT NULL DEFAULT 0,
      created_at ${autoTs},
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (album_id) REFERENCES albums(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS share_link_uploads (
      share_link_id ${textType} NOT NULL,
      upload_id ${textType} NOT NULL,
      PRIMARY KEY (share_link_id, upload_id),
      FOREIGN KEY (share_link_id) REFERENCES share_links(id) ON DELETE CASCADE,
      FOREIGN KEY (upload_id) REFERENCES uploads(id) ON DELETE CASCADE
    )`,
    // Groups the owner looked at on the Duplicates page and chose to keep
    `CREATE TABLE IF NOT EXISTS kept_duplicates (
      user_id ${textType} NOT NULL,
      group_key ${textType} NOT NULL,
      PRIMARY KEY (user_id, group_key),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`,
    "CREATE INDEX IF NOT EXISTS idx_uploads_timeline ON uploads(user_id, media_kind, taken_at)",
    "CREATE INDEX IF NOT EXISTS idx_uploads_media_version ON uploads(media_version)",
    // /api/files looks a stored file up by any of its paths to decide who may see it
    "CREATE INDEX IF NOT EXISTS idx_uploads_file_path ON uploads(file_path)",
    "CREATE INDEX IF NOT EXISTS idx_uploads_thumbnail_path ON uploads(thumbnail_path)",
    "CREATE INDEX IF NOT EXISTS idx_uploads_preview_path ON uploads(preview_path)",
    "CREATE INDEX IF NOT EXISTS idx_uploads_display_path ON uploads(display_path)",
    "CREATE INDEX IF NOT EXISTS idx_album_uploads_upload ON album_uploads(upload_id)",
    "CREATE INDEX IF NOT EXISTS idx_share_link_uploads_upload ON share_link_uploads(upload_id)",
    "CREATE INDEX IF NOT EXISTS idx_albums_user_id ON albums(user_id)",
    "CREATE INDEX IF NOT EXISTS idx_share_links_user_id ON share_links(user_id)",
  ];
}
