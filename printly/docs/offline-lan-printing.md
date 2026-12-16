# Offline LAN printing

A phone running PrintLey sends a PDF straight to a Windows computer running PrintLey Shop over the shop's own Wi-Fi. No internet and no PrintLey server are involved. The computer prints it on one of its Windows printers (USB or network).

## Setting up a shop computer

1. Open PrintLey Shop → **Offline LAN printing** → tick **Accept prints from nearby phones**.
2. Choose the printer for nearby jobs.
3. Choose how jobs are handled:
   - **Wait for me to press Release to print** (default): the operator records the cash received and presses *Release to print*.
   - **Print straight away**: prints whatever a paired phone sends. Use it only on a watched computer.
4. If a yellow note says Windows may block phones, press **Allow on my shop network**. Windows asks an administrator once; the rule covers TCP port 47650, private networks only, and the local subnet only. No router port forwarding is needed or wanted.
5. Press **Pair a phone** and scan the code with PrintLey → Home → **Send to nearby PrintLey** (or the Print tab → *No internet? Send to nearby PrintLey*). The code works once and expires after 5 minutes.

Phones can be removed under **Paired phones**; they are refused at once.

## How it stays safe

- The receiver accepts connections only from private network addresses (10.x, 172.16–31.x, 192.168.x, 169.254.x).
- Transport is HTTPS. The computer makes its own certificate; the pairing QR carries the certificate's SHA-256 fingerprint, and the phone trusts that certificate and no other. The private key is stored encrypted with Windows' own protection (DPAPI).
- Each paired phone gets its own random secret (the computer keeps only a hash).
- Files are checked before they are accepted: size (30 MB), a real PDF with at least one page, and the checksum the phone sent. The file and its record are saved to disk before the computer says "received".
- A job number can be used once. Sending it again (after a lost reply or a dropped Wi-Fi) returns what the computer already holds and never queues or prints a second copy.
- A job that was on its way to the printer when the program stopped is marked **Needs attention**; the operator decides whether to print it again.
- "Printed" is shown only when Windows' print queue reported the job finished; otherwise the job stays "Sent to printer".
- A customer who chose online payment is held. It can't print while the internet is away; the operator can record "Customer paid cash" instead.

## What was not built / needs something else

- **Syncing offline records to the shop's online account** is not built: the receiver keeps every job record locally (flagged "not synced") and `unsynced()` / `markSynced()` are ready, but there is no server endpoint yet. Nothing will be printed twice when that is added, because the online side never receives the file.
- **Online payment confirmation** after the internet returns is not connected (`verifyOnline` is a hook that currently answers no).
- **Local discovery** uses a UDP broadcast on port 47651. Some routers block broadcasts between devices; the phone then uses the saved address, or *Type its address* on the computer's entry.

## Checks that need a real phone, PC and printer

Automated tests cover the receiver (pairing, expiry, idempotence, size/PDF validation, restart, approval, auto mode, revocation, online hold, cut uploads) and a Dart client against the Node receiver. These still need hardware:

- router with no internet but Wi-Fi up, mobile data on (Wi-Fi binding in `MainActivity.kt`)
- the computer's IP changing (discovery)
- the Windows Firewall rule (needs an administrator prompt)
- an actual printer: paper out, printer offline, spooler job reaching "done"
- Android's local-network permission prompt on the newest Android versions
