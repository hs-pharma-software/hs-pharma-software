# Operations

## Deploy to a Linux server (UpCloud)

1. Point a domain at the server and install Docker.
2. Copy this folder up. Create `deploy/.env`:
   ```
   PRINTLY_DOMAIN=print.example.pk
   POSTGRES_PASSWORD=<long random value>
   PRINTLY_ADMIN_EMAIL=<you>
   PRINTLY_ADMIN_PASSWORD=<long password>
   ```
3. Copy the Android APK and the Windows installer into `deploy/downloads/`, with
   the file names in `src/ui/downloads.ts`. The website's buttons point there.
4. `cd deploy && docker compose up -d --build`
5. Sign in, then remove the two `PRINTLY_ADMIN_*` lines and run `docker compose up -d` again.

The Docker setup has **not been built or run yet** (no Docker on the
development PC). Treat the first deployment as a test.

The proxy must set `X-Forwarded-For` (Caddy does): rate limits use it. Do not
expose the web container directly.

## Backup and restore

Back up the database. Do **not** back up the uploaded files: they are meant to
disappear, and a backup would keep them.

```
docker compose exec db pg_dump -U printly -Fc printly > printly-$(date +%F).dump
docker compose exec -T db pg_restore -U printly -d printly --clean < printly-2027-01-01.dump
```

Practise a restore before relying on it.

## Document retention

| When | What happens |
|---|---|
| Job printed | File deleted straight away |
| Upload or unpaid order abandoned | Deleted after 30 minutes (`PRINTLY_UNPAID_MINUTES`) |
| Paid but not printed | Kept 24 hours (`PRINTLY_PAID_HOURS`), then the order is marked refund due and the file deleted |
| Cancelled | Deleted at the next sweep (every minute) |

The database keeps pages, price and payment records, and no file contents; the
file name is blanked when the file is deleted.

Limits: deletion removes the file. It is not a forensic erase of the disk or of
any server snapshot your hosting provider takes. The agent deletes its temporary
copy after printing, but the Windows spooler and the printer's own memory are
outside our control. No malware scanner is wired in yet.

## Payment onboarding checklist

Cash and manual transfer work now. For automatic online payment, each provider needs:

- [ ] A merchant account in the shop's name (default: money goes to the shop)
- [ ] Sandbox credentials and the provider's current integration document
- [ ] The callback URL registered with them
- [ ] Their signature method, status-query and refund calls implemented from that document
- [ ] Sandbox tests: success, failure, wrong amount, repeated callback, late callback, refund
- [ ] Live credentials, entered as server secrets only

Providers to approach: JazzCash, Easypaisa, a Pakistani card gateway for
Visa/Mastercard, and a bank offering a Raast API. Do not accept platform-wide
collection unless the provider's contract allows paying shops out.

## Updating the agent

Not automated yet. A signed installer and update channel are planned; until
then replace the `agent` folder and restart it.

## The live server (installed 2026-12-11)

PrintLey shares the small UpCloud server 95.111.192.41 (1 CPU, 843 MB) with
MAVIN's FBR gateway and Windows downloads, so it does **not** use Docker there.

| What | Where |
|---|---|
| App | `/opt/printley` (built on the development PC, `node_modules` for Linux) |
| Services | `printley-web` (127.0.0.1:3100, 300 MB cap), `printley-worker` (160 MB cap) |
| Settings and secret key | `/etc/printley.env` |
| Database | PostgreSQL 18, database `printley`, local socket only |
| Uploaded files | `/var/lib/printley/files` |
| Website downloads | `/srv/downloads/printley` |
| Web server | the `printley.mavin.pk` block in `/etc/caddy/Caddyfile` (the file before it: `/root/Caddyfile.before-printley`) |

To update: `npm run build` here; copy `.next` (without `cache`), `src`,
`migrations`, `public/brand` and `public/tools` to `/opt/printley` (`public/tools` is the
scan and PDF tools, made by `npm run build` in `desktop`, which must run first); compile the worker with
`esbuild src/worker.ts --bundle --platform=node --format=esm --target=node22
--external:pg --external:@electric-sql/pglite --external:pdf-lib` to
`/opt/printley/worker.mjs` (the server's Node 22 can't run TypeScript); restart
both services. The server's `next.config.mjs` is a plain-JavaScript copy of
`next.config.ts`.

LibreOffice (writer, calc, impress, no GUI) converts Word, Excel and
PowerPoint; the worker is capped at 450 MB for it, with `HOME=/var/lib/printley`.
About 300 MB of disk was free after installing it.
