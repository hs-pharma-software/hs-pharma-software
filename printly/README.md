# PrintLey by Mavin

QR self-service printing for print shops: the customer scans the counter QR,
uploads from their phone, pays, and the shop's computer prints.

| Folder | What it is |
|---|---|
| `src/app` | Website, customer kiosk, shop portal, Super Admin |
| `src/server` | API, rules, print queue, payments, retention |
| `migrations` | PostgreSQL schema |
| `agent` | Windows print agent |
| `mobile` | PrintLey Android/iOS app (Flutter) |
| `deploy` | Docker setup for a Linux server |
| `docs` | Feature matrix, architecture, status, operations |

## Run it on this computer

Needs Node 24. No database server needed.

```bash
npm install
# PowerShell: $env:PRINTLY_ADMIN_EMAIL="you@example.com"; $env:PRINTLY_ADMIN_PASSWORD="choose-one"
npm run dev            # http://localhost:3100
npm test               # journeys and print agent
npm run typecheck
```

Then: register a shop at `/signup`; sign in as the admin and approve it and
record its payment; sign in as the shop, set prices, and connect the agent.

## Print agent (on the shop's Windows computer)

1. Install SumatraPDF (free, https://www.sumatrapdfreader.org), which does the
   silent printing.
2. In the shop portal: Printers → Connect a computer.
3. ```
   node agent/src/cli.ts printers
   node agent/src/cli.ts pair https://your-domain XXXX-XXXX
   node agent/src/cli.ts run
   ```
4. In the portal, switch the printer on and print a test page.

There is no installer or tray window yet: see [docs/03-status.md](docs/03-status.md).

## PrintLey Shop (Windows desktop app)

For the shop's computer: connect with the code from the portal, choose the black
and white printer and the colour printer, open a printer's own settings, and
work the order queue. It keeps printing from the system tray. SumatraPDF must be
installed on that computer.

```
cd desktop
npm install
npm run dist        # release/PrintLey-Shop-Setup-<version>.exe
```

## Android app

```bash
cd mobile
flutter test
flutter build apk --release --target-platform android-arm,android-arm64 --dart-define=PRINTLY_URL=https://your-domain
```

Before publishing, give it its own release signing key (it currently signs with
the debug key). Do not use MAVIN Business's key.

## Deploy

See [docs/04-operations.md](docs/04-operations.md). Nothing is deployed yet.
