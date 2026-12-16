# WhatsApp inbox (Shop dashboard)

Uses the official WhatsApp Business Platform (Cloud API). Customers' messages arrive by webhook; staff read, reply and open attachments inside the Shop dashboard. Nothing is scraped and no personal WhatsApp account is automated.

## What must be set up with Meta (needs live credentials)

Server environment (never in the repository or the apps):

| Variable | Purpose |
|---|---|
| `WHATSAPP_APP_SECRET` | Verifies the `X-Hub-Signature-256` of every webhook. Without it webhooks are refused (403). |
| `WHATSAPP_VERIFY_TOKEN` | Answers Meta's webhook handshake. |
| `WHATSAPP_APP_ID`, `WHATSAPP_CONFIG_ID` | Enable the "Connect with WhatsApp" Embedded Signup (Coexistence, so the shop keeps using the WhatsApp Business app). |
| `WHATSAPP_GRAPH_VERSION` | Optional, default `v21.0`. |
| `WHATSAPP_FIXTURES=1` | Allows clearly labelled sample chats on a production server. Leave unset on the live server. |

In the Meta app: register the callback URL `https://printley.mavin.pk/api/webhooks/whatsapp`, subscribe to the `messages` field, and request `whatsapp_business_messaging` and `whatsapp_business_management`.

Without Embedded Signup a shop owner can paste the phone number ID, business account ID and access token under the inbox "Connect" form. The token is encrypted on the server (AES-256-GCM) and never shown again.

## Behaviour

- One WhatsApp number per shop; the receiving number maps a webhook to its shop. Repeated webhooks (same message id) change nothing.
- Anyone on the shop's staff can read and reply; only owner/manager can connect, disconnect or load samples.
- Attachments are never stored. Each open asks Meta for a fresh media link; the real file type is checked from the bytes (25 MB limit; macro-enabled Office files refused).
- PDF opens in Mavin PDF, Word in Mavin Docs, Excel/CSV in Mavin Sheets, pictures offer "Print a file" or "Passport photos"; anything else offers a download only.
- "Mark as printed" records who printed it; marking twice asks for confirmation.
- States: Not connected, Connecting, Connected, Temporarily unavailable (token rejected), Sample data.

## Not verified without live credentials or a printer

Embedded Signup/Coexistence onboarding, real Meta webhooks and media downloads, and physical output of passport sheets. Tests use a fake Meta (signature, routing, isolation, duplicates, delivery errors).
