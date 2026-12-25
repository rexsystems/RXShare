<p align="center">
  <img src="https://img.shields.io/badge/status-beta-orange" alt="Beta" />
  <img src="https://img.shields.io/github/license/rexsystems/RXShare" alt="License" />
  <img src="https://img.shields.io/github/stars/rexsystems/RXShare?style=flat" alt="Stars" />
</p>

# RXShare

Self-hosted photo library and file sharing. Your camera roll on your own server, and a link for anything you want to share.

![Photo timeline](docs/photos.webp)

> ⚠️ **Beta** — This is still in active development. Things might break, data might vanish, dragons might appear. Don't run this in production unless you're okay with that. Back up your data.

## Photos

- **Timeline** of everything you uploaded, by the date it was taken. Tested with 30,000 photos; drag the years on the right edge to jump
- **Albums, favorites, archive** and a **trash** you can restore from
- **Share an album or a selection** with one link: optional password, expiry date, and view-only mode that hides location and camera details
- **People**: photos grouped by who is in them. You add the names ([optional](#people-and-smart-search))
- **Search** by place, date, camera, album, person or file name ("rome 2025", "iphone august"), and by what a photo shows ("dog in the snow", "birthday cake")
- **Map** of where photos were taken. City names are looked up offline, on your server
- **On this day** from earlier years, plus slideshows
- **Duplicates** found by how photos look, not only by identical files
- **iPhone HEIC** photos and videos work in every browser, with EXIF details and date editing
- **Phone backup** by itself in the background, with any app that speaks WebDAV ([how to](#phone-backup))
- **Large videos** upload in pieces, so a dropped connection or a proxy limit does not stop them
- **On your phone**: install it from the browser menu, then share photos to it straight from the Android gallery (needs HTTPS)
- Drop whole folders to import them. Photos added to the library are **private** until you share them

| Shared album | Phone |
|---|---|
| ![Shared album](docs/shared-album.webp) | ![Phone](docs/phone.webp) |

Files uploaded before this version join the library by themselves: on the first start the server reads their dates and places and makes new thumbnails in the background.

## Files and sharing

- **Drag & drop uploads** with auto-generated thumbnails and previews
- **Public/private sharing** with direct links and short URLs
- **Custom OG embeds** for Discord, Twitter, etc. (title, description, color per user)
- **Admin panel** — manage users, quotas, site settings, theming
- **API tokens** for programmatic uploads (ShareX compatible)
- **User profiles** with custom URL paths
- **2FA / TOTP** support for account security
- **Multiple layouts** — sidebar, header, floating dock
- **Color theming** and background patterns
- **Encryption at rest** — optional AES-256-GCM file encryption
- **SQLite** by default, **MySQL 8 or MariaDB** if you prefer
- **Local storage** by default, **S3-compatible** (AWS, R2, MinIO) if you want it

## Phone backup

1. In RXShare open **Settings, Phone backup**, name the phone and press **Add phone**. You get an address, a username and a password.
2. On the phone, install an app that syncs to WebDAV. [PhotoSync](https://www.photosync-app.com) runs on iPhone and Android, [FolderSync](https://foldersync.io) on Android. In PhotoSync, full-quality and automatic transfers are part of the paid version.
3. In the app, add a WebDAV server with those three details, pick the camera roll as the source, one-way sync, and turn on automatic transfer.

Photos arrive in the timeline as private. The app can only add: deleting a photo on the phone keeps it in RXShare, and a photo you delete in RXShare is not sent again. Away from home the phone needs to reach your server, over HTTPS or a VPN such as Tailscale.

## People and smart search

Off until an admin opens **People** and presses **Find people in my photos**. Everything runs on your server: no photo, face or search leaves it.

- Faces are grouped once somebody is in three photos. Each user turns this on for their own photos and is the only one who sees the result; turning it off deletes the face data and names.
- Mistakes are fixable: merge two groups, or select photos and choose **This is not them**.
- Search by content understands English and shows the closest matches, so expect a stray photo now and then.
- While it reads photos it needs about 500 MB of memory. A photo takes a fraction of a second on a desktop processor, longer on small boards.

The Docker image includes the models. Without Docker, copy them once into the data folder:

```bash
id=$(docker create ghcr.io/rexsystems/rxshare:models-1 -) && docker cp "$id":/ data/models && docker rm "$id"
```

or build them from their official sources with [`models/build.py`](models/build.py).

## One-Click Install

One command. Installs Docker if needed, sets everything up, and starts the app.

```bash
curl -fsSL https://raw.githubusercontent.com/rexsystems/RXShare/main/install.sh | sudo bash
```

The installer will ask you how to expose RXShare:

| Option | Description |
|--------|-------------|
| **Cloudflare Tunnel** | Zero exposed ports, automatic HTTPS. Needs a [tunnel token](https://one.dash.cloudflare.com). |
| **Local only** | Binds to `127.0.0.1:6910`. Nobody outside your machine can reach it. |
| **Open** | Binds to `0.0.0.0:6910`. Make sure you have a firewall. |

After install, open your browser and go to `/setup` to create your admin account and configure the instance.

## Docker

The image is published on GitHub Container Registry for `amd64` and `arm64`. One command, nothing to build:

```bash
docker run -d --name rxshare --restart unless-stopped \
  -p 6910:3000 -v rxshare-data:/app/data \
  -e JWT_SECRET="$(openssl rand -hex 32)" \
  ghcr.io/rexsystems/rxshare:latest
```

Open `http://localhost:6910/setup` to create the admin account. To update, pull the new image and recreate the container:

```bash
docker pull ghcr.io/rexsystems/rxshare:latest
docker rm -f rxshare   # data lives in the rxshare-data volume
# then run the command above again
```

Settings such as MySQL or S3 can be passed as environment variables instead of the wizard, see [`.env.example`](.env.example). What you pick in the wizard is kept in `data/config.env`, in the data volume, and wins over the environment.

Prefer Compose?

```bash
git clone https://github.com/rexsystems/RXShare.git
cd RXShare
cp .env.example .env        # edit .env with your secrets
docker compose pull && docker compose up -d
```

For local-only access, change the port binding in `docker-compose.yml` to `127.0.0.1:6910:3000`. To build from source instead of pulling, use `docker compose up -d --build`.

## Without Docker

Requires Node.js 22+.

```bash
git clone https://github.com/rexsystems/RXShare.git
cd RXShare
npm install
npm run build
npm start
```

Open `http://localhost:3000` — the setup wizard handles the rest. Install `ffmpeg` too if you want thumbnails for videos (the Docker image has it).

## Configuration

Set these in `.env` or as environment variables; [`.env.example`](.env.example) lists them all. The setup wizard stores its own choices in `data/config.env`.

Key settings:

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | Server port |
| `JWT_SECRET` | — | Random secret for auth tokens (auto-generated by installer) |
| `DB_TYPE` | `sqlite` | `sqlite` or `mysql` |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | `localhost`, `3306`, `root`, none, `rxshare` | For `mysql`. Create the empty database first; the tables follow by themselves |
| `DB_SSL` | automatic | `true`, `skip-verify` or `false`. Unset, databases outside your network need TLS |
| `STORAGE_TYPE` | `local` | `local` or `s3` |
| `ENCRYPTION_KEY` | — | 64-char hex string for AES-256-GCM encryption at rest |

Storage limits per account are under **Admin, Users**, and those for new accounts under **Admin, General**. `0` means unlimited, which is what the first account gets. Accounts from before this version keep the limit they had (1 GB in total and 100 MB per file, unless you changed it).

Switching an existing server from SQLite to MySQL does not move its data.

## Commands

| Command | Description |
|---------|-------------|
| `npm run build` | Build for production |
| `npm start` | Start the server |
| `npm run dev` | Dev mode with hot reload |
| `npm run create-admin` | Create an admin user from terminal |

## Stack

React Router 8 (SSR) · TypeScript · Tailwind CSS 4 · SQLite/MySQL · Sharp

## Security

- Sessions are signed JWTs in `HttpOnly` cookies, with CSRF protection on every state-changing request.
- If `JWT_SECRET` is not set, a random one is generated and stored in `data/.jwt_secret` - there is no built-in default.
- Uploaded files are served with `nosniff` and a locked-down `Content-Security-Policy`; private or password-protected files are never cached by shared caches.
- Found a vulnerability? See [SECURITY.md](SECURITY.md).

## Credits

People and smart search use OpenCLIP, YuNet and SFace, see [models/LICENSES.md](models/LICENSES.md). Place names come from [GeoNames](https://www.geonames.org) (CC BY 4.0). Maps use [OpenStreetMap](https://www.openstreetmap.org/copyright) tiles, loaded by the visitor's browser when the map is opened; turn off **Photo Map** under Admin, Features to stop that.

## License

[AGPL-3.0](LICENSE)
