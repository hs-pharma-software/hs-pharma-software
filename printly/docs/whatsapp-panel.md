# WhatsApp panel (PrintLey Shop for Windows)

The orders window can show the real WhatsApp Web on its right edge (the "WhatsApp" button next to the shop name). The shopkeeper scans the QR code with their own phone and the login stays on that computer (its own browser profile, separate from the portal).

- PrintLey does not read chats, send messages or change WhatsApp's page. No WhatsApp account is automated.
- Files the shopkeeper saves from a chat (download arrow) are caught into a private folder (`whatsapp-files` beside the app's settings, never Downloads), listed under "From WhatsApp" in the portal and deleted after two days. Over 100 MB is refused.
- Opening a file checks its real type from its bytes: PDF -> Mavin PDF, Word -> Mavin Docs, Excel/CSV -> Mavin Sheets, pictures -> "Print a file" or "Passport photos", anything else (and files with macros) -> "Save a copy" only. If a Mavin app is not switched on for the shop, a PDF opens in Print a file and the rest say so.
- "Mark as printed" asks for confirmation if the file was already marked.
- Window narrower than 900 px: the panel covers the page; Close returns to it. Wider: the portal makes room.
- Only WhatsApp's own addresses load in the panel; other links open in the computer's browser. Microphone, notifications and clipboard are allowed for WhatsApp only.
- Works only in the Windows app (the website cannot embed WhatsApp Web).
