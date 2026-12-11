# PrintLey by Mavin: architecture

## Why a separate application

PrintLey lives in `printly/` with its own package, database and deployment. It
is not a module of the MAVIN web app because it needs things MAVIN's Vercel +
Turso setup does not give: uploads of tens of MB, document conversion with a
real office engine, long-running workers, a durable job queue and private file
storage. Keeping it apart also means no live MAVIN screen or table changes.

Link to MAVIN: a "Print Shop" business type in MAVIN, so a print shop can also
bill stationery at the counter. The two have separate sign-ins for now.

## Parts

```
Customer phone ──┐
Shop portal ─────┼──► Web/API (Next.js) ──► PostgreSQL (data + job queue)
Super Admin ─────┤            │         └─► Private file storage (S3 / local)
Flutter app ─────┘            │
                              ▼
Windows agent ──outbound HTTPS only──► /api/agent/*
Worker process: conversion · retention/expiry · payment reconciliation · notifications
```

- **PostgreSQL is also the queue.** Jobs are claimed with
  `FOR UPDATE SKIP LOCKED` and a lease. One less service than Redis to run on a
  single UpCloud server; the queue can move out later without changing the API.
- **Development database:** PGlite (PostgreSQL compiled to WebAssembly), so the
  same SQL runs on a PC with no database server. Production uses `DATABASE_URL`.
- **Tenant isolation:** every business query takes the tenant from the signed-in
  session or the paired agent, never from the request body.

## State machines

Payment and printing are separate.

Order payment: `unpaid → awaiting_cash | verifying → paid → refund_required → refund_pending → refunded`
(`unpaid/awaiting_cash/verifying → expired | cancelled`).

Print job:
`held → queued → claimed → downloading → submitted → printing → completed`
with `needs_attention`, `failed`, `cancelled`, `expired`.

Rules:
- A job leaves `held` only when its order becomes `paid`, in the same transaction.
- A claim has a lease. A lease that ends **before** the agent reported
  `submitting` returns the job to the queue. After that point the paper may
  already be out, so the job becomes `needs_attention` and a person decides.
  We do not promise exactly-once physical printing.
- `submitted` means the Windows spooler accepted the job, nothing more.

## Data model

`migrations/001_init.sql`. Groups:

| Group | Tables |
|---|---|
| Tenancy | tenants, branches, users, memberships, sessions |
| Commercial | plans, subscriptions, subscription_invoices |
| Printing | agents, pairing_codes, printers, rate_cards, upload_sessions, documents, orders, print_jobs, print_attempts |
| Money | payments, webhook_events, refunds, ledger_entries |
| Operations | notifications, support_tickets, referrals, audit_events, settings |

Money is integer paisa. File bytes are never stored in the database.

## Routes

Web pages

| Path | Screen |
|---|---|
| `/` `/pricing` `/how-it-works` `/download` | Public site |
| `/signup` `/login` | Shop registration and sign-in |
| `/p/{shop}` | Customer kiosk |
| `/t/{token}` | Customer job tracking |
| `/portal/…` | Shop owner and staff |
| `/admin/…` | Platform management |

API (full list in `openapi.yaml`)

| Prefix | Who | Auth |
|---|---|---|
| `/api/public/*` | customers | upload session token, tracking token |
| `/api/auth/*` | shop and platform users | password, then HttpOnly session cookie |
| `/api/shop/*` | shop users | session + role permission |
| `/api/admin/*` | platform staff | session + platform role |
| `/api/agent/*` | print agent | device bearer token |
| `/api/webhooks/{provider}` | payment providers | provider signature |

## Screen map

**Customer:** shop page → add files → settings per file with live price → choose
payment → tracking (status, collection code, receipt).

**Shop:** overview · queue · printers and agent · rates · QR standee · reports ·
staff · plan · settings.

**Admin:** approvals · shops · plans · payments and refunds · agents · support ·
audit.

## Roles

| Permission | owner | manager | counter |
|---|---|---|---|
| See queue, confirm cash | yes | yes | yes |
| Verify transfers, refunds, resolve stuck jobs | yes | yes | no |
| Rates, printers, agent, kiosk pause | yes | yes | no |
| Staff, plan, payment settings | yes | no | no |

No role can open a customer's document. Platform roles: `admin`, `operations`,
`finance`, `support`.
