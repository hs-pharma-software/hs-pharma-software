# MAVIN Business for Android: parity checklist

Generated from the menu code (`src/config/nav.ts` through `visibleNavFor`) and the app (`mobile/lib`), 2026-12-08. Actions table updated for app 3.8.0.

## How to read it

- **Native**: the app has its own screen. **Web view**: the app opens the MAVIN.pk page inside itself, signed in with the same login (needs internet).
- **Verified** stays empty until the page's actions (create, edit, print, share, export and so on) have been tried on a phone or emulator. Opening a page is not enough.
- Roles: the menu is built by the server for the signed-in login (`/api/app/bootstrap`). An owner sees every row below; a staff login (including a salesman login) sees only the rows its permissions allow; plans and Super Admin switches can remove rows. Super Admin logins are not served by the app (`bootstrap` refuses a login with no business).

## Totals

15 business types, 232 different menu pages: 49 native, 183 web view. No menu page has had all its actions verified. The workflows that were run are in the table below.

| Business type | Menu pages | Native | Web view |
|---|---|---|---|
| Retail Pharmacy | 73 | 46 | 27 |
| Medical Store | 73 | 46 | 27 |
| Hospital Pharmacy | 74 | 46 | 28 |
| General Store | 69 | 44 | 25 |
| Contractor — Simple POS for Digital Invoicing | 70 | 44 | 26 |
| Restaurant | 48 | 15 | 33 |
| Electric / Electronics / Solar Store | 43 | 9 | 34 |
| Wholesaler / Distributor (Pharma or General) | 47 | 12 | 35 |
| Hospital Management / Hospital POS | 102 | 17 | 85 |
| Clinic Management / Clinic POS | 48 | 23 | 25 |
| Mobile Shop | 70 | 44 | 26 |
| Cloth Store | 71 | 44 | 27 |
| Diagnostic Lab | 33 | 5 | 28 |
| Radiology Centre | 41 | 7 | 34 |
| Marquee / Banquet Hall | 33 | 7 | 26 |

## Update 2026-12-09: pages the server describes and the app draws

Not yet published. For these business types the app draws pages the server describes (`src/server/appScreens/`, `GET/POST /api/app/screen/`; the page list comes in `bootstrap.screens`). They are native screens (own list, search, forms, buttons) but need internet: nothing is kept for later. A page fix reaches the phone without a new app. The table counts menu pages (all menu rows of the type) that now have such a screen; the tables below were written before this and still show them as web view.

| Business type | Menu pages now drawn by the app | Pages (including detail pages) |
|---|---|---|
| Restaurant | 9 of 49 | 12, besides the native floor, order, kitchen, bill and invoice screens |
| Distributor | 14 of 48 | 21, besides the native sale, purchase, booking and delivery screens |
| Hospital | 85 of 103 | Nearly every daily and set-up page: patients and medical record, reception, Doctor Desk, OPD, episodes, IPD, emergency, admissions, surgery, lab, radiology (with set-up and technologist), blood bank, medicines, pharmacy brands and payments, quality, IPC, CSSD, records, facility, finance, purchase cell, e-procurement, stores, indents, HR, trainees, profile and linked pharmacy |
| Clinic | 8 of 49 | 9: dashboard, appointments, consultations (notes, tests, prescription, send to pharmacy, bill), patients, doctors, lab, radiology, services |
| Diagnostic Lab | 8 of 34 | 9: dashboard, reception, visit, samples and results, pathologist, reports, bills, patients, tests and rates |
| Radiology Centre | 5 of 42 | 6: patients, reception, reporting, reports, dashboard, studies |

Hospital, clinic, lab and radiology run the website's own data functions on the server (`src/lib/repo/*`) for each request, as the signed-in login, through the same policy check and business / branch rewrite as the website; each save carries an id so sending it again changes nothing.

Not in the app yet (hospital): the dashboard, user logins and e-procurement vendor logins (they set passwords, so they stay on the website); the radiology machine API key; printing of reports and prescriptions (the online report link opens in the browser); embedded maps (a list with an Open map button); manual map pin; CSV import and export; the automatic FBR NTN check; clinic and lab settings, users. Reminders, loyalty and reorder pages are held back with the unpublished web work. None of this has been tried on a phone or emulator: the server tests and a draw of every page and form at 320 px width with 1.6 text size passed.

## Actions that are not menu pages

"Emulator" means an Android 17 emulator against a local test server running the real distributor code over a test database. No physical phone and no live server were used.

| Action | Android today | Offline in app | Offline on Windows desktop | Verified |
|---|---|---|---|---|
| Sign in | Native | Opens again offline after one online sign-in | Yes (PIN) | Emulator |
| Branch switch, sign out | Native | No | Yes | |
| Distributor: add purchase (barcode, batch, expiry, discount, tax) | Native | Yes: cached catalogue, saved and sent later once | No | Emulator: typed barcode, offline save, restart, reconnect, stock updated once |
| Camera barcode scanning (distributor purchase) | Native | Yes | Camera (unpublished web work) | Not verified: needs a real phone |
| Salesman duty and location sharing | Native, continues with the screen off | Readings kept and sent later | No | Emulator: screen off, network off and on, moving away |
| Stationary-salesman alert (list in the app and on the web map) | Native | Judged on the server | No | Emulator: owner opened the alert in Google Maps. Tests |
| Push notification for an alert | Not built | | | |
| Create invoice (other business types) | Native | No | Yes (cash, credit, edit) | |
| Add purchase (other business types) | Native | No | No | |
| Invoice view, PDF, WhatsApp share | Native | No | Print | |
| Submit to FBR | Native | No | No (needs internet) | |
| Add product / customer / supplier / salesman from a form | Native | No | No | |
| Distributor: new sales invoice (scheme, discount, batch, withholding, money received) | Native | Yes: cached customers and products, saved and sent later once; dated the day it reaches the server | Yes | Emulator: customer, product search, server total, save. Offline, scheme, batch: tests only |
| Distributor: invoice view, PDF share and print | Native | No | Print | Emulator: view, Android print preview (A4), share sheet. Latin letters only |
| Distributor: payment and sale return on an invoice | Native | No; one with an unknown outcome is resent under the same id | Yes | Emulator: payment. Return and resend: tests only |
| Distributor: new booking, submit, proceed, reject, cancel, make invoice | Native | New booking only | Yes | Emulator: owner submitted, proceeded, invoiced. Salesman location rule, reject, cancel: tests only |
| Distributor: deliveries (collect, delivered, came back, payment, close) | Native | No | Yes | Emulator: collect, delivered, payment closes it. Came back: tests only |
| Electronics: sale, quotation, payment, return | Web view | No | Yes | |
| Radiology: registration to report signing | Web view | No | Yes | |
| Receipt printing on a thermal printer | Not available | No | Yes | |

## Pages by business type

### Retail Pharmacy (`retail_pharmacy`)

| Section | Page | Path | Android | Verified |
|---|---|---|---|---|
| Dashboard | Dashboard | `/dashboard` | Native | |
| Invoices | Invoices Details | `/invoices` | Native | |
| Invoices | Invoice Return Details | `/invoices/returns` | Native | |
| Invoices | Sale Item Return | `/invoices/item-return` | Web view | |
| Invoices | Memorized Invoice Detail | `/invoices/memorized` | Native | |
| Invoices | Pre Invoices | `/invoices/pre` | Web view | |
| Quotation | Quotation | `/quotations` | Native | |
| Order | Order | `/orders` | Native | |
| Purchase | Purchase Details | `/purchases` | Native | |
| Purchase | Purchase Return Details | `/purchases/returns` | Native | |
| Purchase | Purchase Item Return | `/purchases/item-return` | Web view | |
| Purchase | Smart Reorder | `/purchases/reorder` | Web view | |
| Products | Product Detail | `/products` | Native | |
| Products | Price List | `/products/price-list` | Native | |
| Products | UOM Details | `/products/uom` | Native | |
| Products | Categories Details | `/products/categories` | Native | |
| Products | Companies | `/products/companies` | Native | |
| Products | Assign To Supplier | `/products/assign-supplier` | Web view | |
| Products | Flat Discounts | `/products/flat-discounts` | Web view | |
| Stock | Stock | `/stock` | Native | |
| Customers | Customer Detail | `/customers` | Native | |
| Customers | Accounts Receivable | `/customers/receivable` | Native | |
| Customers | Payment Reminders | `/customers/reminders` | Web view | |
| Customers | Loyalty Points | `/customers/loyalty` | Web view | |
| Customers | Outstanding | `/customers/outstanding` | Native | |
| Customers | Narcotics | `/customers/narcotics` | Native | |
| Customers | Insured | `/customers/insured` | Web view | |
| Suppliers | Supplier Details | `/suppliers` | Native | |
| Suppliers | Accounts Payable | `/suppliers/payable` | Native | |
| Suppliers | Outstanding | `/suppliers/outstanding` | Native | |
| Staff | Staff Details | `/staff` | Native | |
| Staff | Employee Ledger | `/staff/ledger` | Web view | |
| Staff | Attendance Detail | `/staff/attendance` | Web view | |
| Cash Register | Cash Register | `/cash-register` | Native | |
| Banks | Bank Details | `/banks` | Native | |
| Banks | Bank Statement | `/banks/statement` | Web view | |
| Banks | Bank Summary | `/banks/summary` | Web view | |
| Expenses | Expenses Details | `/expenses` | Native | |
| Expenses | Expense Category Details | `/expenses/categories` | Native | |
| Expenses | Salary Details | `/expenses/salary` | Web view | |
| Other Revenue | Revenue Details | `/other-revenue` | Native | |
| Other Revenue | Revenue Category Details | `/other-revenue/categories` | Native | |
| Tasks | Tasks | `/tasks` | Native | |
| Salesman | Salesman | `/salesman` | Native | |
| Reports | Business Wise Profit/Loss | `/reports/business-profit-loss` | Native | |
| Reports | Product Wise Profit/Loss | `/reports/product-profit-loss` | Native | |
| Reports | Company Wise Profit/Loss | `/reports/company-profit-loss` | Native | |
| Reports | Category Wise Profit/Loss | `/reports/category-profit-loss` | Native | |
| Reports | Sub Category Wise Profit/Loss | `/reports/sub-category-profit-loss` | Native | |
| Reports | Customer Wise Profit/Loss | `/reports/customer-profit-loss` | Native | |
| Reports | Tax Reports | `/reports/tax` | Native | |
| Reports | Bonus Claim And Discount Report | `/reports/bonus-discount` | Native | |
| Reports | Product Wise Sales Report | `/reports/product-sales` | Native | |
| Reports | Category Wise Sales | `/reports/category-sales` | Native | |
| Reports | Stock in Hand | `/reports/stock-in-hand` | Native | |
| Reports | Stock Register | `/reports/stock-register` | Native | |
| Reports | Dead Stock | `/reports/dead-stock` | Native | |
| Reports | Insurance | `/reports/insurance` | Native | |
| Reports | Trial Balance Report | `/reports/trial-balance` | Native | |
| Reports | Balance Sheet | `/reports/balance-sheet` | Native | |
| Utilities | Delete History | `/utilities/delete-history` | Web view | |
| Utilities | System Shortcuts | `/utilities/shortcuts` | Web view | |
| Utilities | Generate Barcode | `/utilities/barcode` | Web view | |
| Utilities | Financial Closing | `/utilities/financial-closing` | Web view | |
| Utilities | View Financial Closing | `/utilities/financial-closing/history` | Web view | |
| Utilities | Audit Detail | `/utilities/audit` | Web view | |
| Settings | General Settings | `/settings` | Web view | |
| Settings | Website | `/settings/website` | Web view | |
| Settings | Online Payments | `/settings/payments` | Web view | |
| Settings | Offline Desktop | `/settings/offline-desktop` | Web view | |
| Settings | Backup | `/settings/backup` | Web view | |
| Settings | Restore | `/settings/restore` | Web view | |
| Settings | User Logins | `/settings/logins` | Web view | |

### Medical Store (`medical_store`)

| Section | Page | Path | Android | Verified |
|---|---|---|---|---|
| Dashboard | Dashboard | `/dashboard` | Native | |
| Invoices | Invoices Details | `/invoices` | Native | |
| Invoices | Invoice Return Details | `/invoices/returns` | Native | |
| Invoices | Sale Item Return | `/invoices/item-return` | Web view | |
| Invoices | Memorized Invoice Detail | `/invoices/memorized` | Native | |
| Invoices | Pre Invoices | `/invoices/pre` | Web view | |
| Quotation | Quotation | `/quotations` | Native | |
| Order | Order | `/orders` | Native | |
| Purchase | Purchase Details | `/purchases` | Native | |
| Purchase | Purchase Return Details | `/purchases/returns` | Native | |
| Purchase | Purchase Item Return | `/purchases/item-return` | Web view | |
| Purchase | Smart Reorder | `/purchases/reorder` | Web view | |
| Products | Product Detail | `/products` | Native | |
| Products | Price List | `/products/price-list` | Native | |
| Products | UOM Details | `/products/uom` | Native | |
| Products | Categories Details | `/products/categories` | Native | |
| Products | Companies | `/products/companies` | Native | |
| Products | Assign To Supplier | `/products/assign-supplier` | Web view | |
| Products | Flat Discounts | `/products/flat-discounts` | Web view | |
| Stock | Stock | `/stock` | Native | |
| Customers | Customer Detail | `/customers` | Native | |
| Customers | Accounts Receivable | `/customers/receivable` | Native | |
| Customers | Payment Reminders | `/customers/reminders` | Web view | |
| Customers | Loyalty Points | `/customers/loyalty` | Web view | |
| Customers | Outstanding | `/customers/outstanding` | Native | |
| Customers | Narcotics | `/customers/narcotics` | Native | |
| Customers | Insured | `/customers/insured` | Web view | |
| Suppliers | Supplier Details | `/suppliers` | Native | |
| Suppliers | Accounts Payable | `/suppliers/payable` | Native | |
| Suppliers | Outstanding | `/suppliers/outstanding` | Native | |
| Staff | Staff Details | `/staff` | Native | |
| Staff | Employee Ledger | `/staff/ledger` | Web view | |
| Staff | Attendance Detail | `/staff/attendance` | Web view | |
| Cash Register | Cash Register | `/cash-register` | Native | |
| Banks | Bank Details | `/banks` | Native | |
| Banks | Bank Statement | `/banks/statement` | Web view | |
| Banks | Bank Summary | `/banks/summary` | Web view | |
| Expenses | Expenses Details | `/expenses` | Native | |
| Expenses | Expense Category Details | `/expenses/categories` | Native | |
| Expenses | Salary Details | `/expenses/salary` | Web view | |
| Other Revenue | Revenue Details | `/other-revenue` | Native | |
| Other Revenue | Revenue Category Details | `/other-revenue/categories` | Native | |
| Tasks | Tasks | `/tasks` | Native | |
| Salesman | Salesman | `/salesman` | Native | |
| Reports | Business Wise Profit/Loss | `/reports/business-profit-loss` | Native | |
| Reports | Product Wise Profit/Loss | `/reports/product-profit-loss` | Native | |
| Reports | Company Wise Profit/Loss | `/reports/company-profit-loss` | Native | |
| Reports | Category Wise Profit/Loss | `/reports/category-profit-loss` | Native | |
| Reports | Sub Category Wise Profit/Loss | `/reports/sub-category-profit-loss` | Native | |
| Reports | Customer Wise Profit/Loss | `/reports/customer-profit-loss` | Native | |
| Reports | Tax Reports | `/reports/tax` | Native | |
| Reports | Bonus Claim And Discount Report | `/reports/bonus-discount` | Native | |
| Reports | Product Wise Sales Report | `/reports/product-sales` | Native | |
| Reports | Category Wise Sales | `/reports/category-sales` | Native | |
| Reports | Stock in Hand | `/reports/stock-in-hand` | Native | |
| Reports | Stock Register | `/reports/stock-register` | Native | |
| Reports | Dead Stock | `/reports/dead-stock` | Native | |
| Reports | Insurance | `/reports/insurance` | Native | |
| Reports | Trial Balance Report | `/reports/trial-balance` | Native | |
| Reports | Balance Sheet | `/reports/balance-sheet` | Native | |
| Utilities | Delete History | `/utilities/delete-history` | Web view | |
| Utilities | System Shortcuts | `/utilities/shortcuts` | Web view | |
| Utilities | Generate Barcode | `/utilities/barcode` | Web view | |
| Utilities | Financial Closing | `/utilities/financial-closing` | Web view | |
| Utilities | View Financial Closing | `/utilities/financial-closing/history` | Web view | |
| Utilities | Audit Detail | `/utilities/audit` | Web view | |
| Settings | General Settings | `/settings` | Web view | |
| Settings | Website | `/settings/website` | Web view | |
| Settings | Online Payments | `/settings/payments` | Web view | |
| Settings | Offline Desktop | `/settings/offline-desktop` | Web view | |
| Settings | Backup | `/settings/backup` | Web view | |
| Settings | Restore | `/settings/restore` | Web view | |
| Settings | User Logins | `/settings/logins` | Web view | |

### Hospital Pharmacy (`hospital_pharmacy`)

| Section | Page | Path | Android | Verified |
|---|---|---|---|---|
| Dashboard | Dashboard | `/dashboard` | Native | |
| Invoices | Invoices Details | `/invoices` | Native | |
| Invoices | Invoice Return Details | `/invoices/returns` | Native | |
| Invoices | Sale Item Return | `/invoices/item-return` | Web view | |
| Invoices | Memorized Invoice Detail | `/invoices/memorized` | Native | |
| Invoices | Pre Invoices | `/invoices/pre` | Web view | |
| Quotation | Quotation | `/quotations` | Native | |
| Order | Order | `/orders` | Native | |
| Purchase | Purchase Details | `/purchases` | Native | |
| Purchase | Purchase Return Details | `/purchases/returns` | Native | |
| Purchase | Purchase Item Return | `/purchases/item-return` | Web view | |
| Purchase | Smart Reorder | `/purchases/reorder` | Web view | |
| Products | Product Detail | `/products` | Native | |
| Products | Price List | `/products/price-list` | Native | |
| Products | UOM Details | `/products/uom` | Native | |
| Products | Categories Details | `/products/categories` | Native | |
| Products | Companies | `/products/companies` | Native | |
| Products | Assign To Supplier | `/products/assign-supplier` | Web view | |
| Products | Flat Discounts | `/products/flat-discounts` | Web view | |
| Stock | Stock | `/stock` | Native | |
| Customers | Customer Detail | `/customers` | Native | |
| Customers | Accounts Receivable | `/customers/receivable` | Native | |
| Customers | Payment Reminders | `/customers/reminders` | Web view | |
| Customers | Loyalty Points | `/customers/loyalty` | Web view | |
| Customers | Outstanding | `/customers/outstanding` | Native | |
| Customers | Narcotics | `/customers/narcotics` | Native | |
| Customers | Insured | `/customers/insured` | Web view | |
| Suppliers | Supplier Details | `/suppliers` | Native | |
| Suppliers | Accounts Payable | `/suppliers/payable` | Native | |
| Suppliers | Outstanding | `/suppliers/outstanding` | Native | |
| Staff | Staff Details | `/staff` | Native | |
| Staff | Employee Ledger | `/staff/ledger` | Web view | |
| Staff | Attendance Detail | `/staff/attendance` | Web view | |
| Cash Register | Cash Register | `/cash-register` | Native | |
| Banks | Bank Details | `/banks` | Native | |
| Banks | Bank Statement | `/banks/statement` | Web view | |
| Banks | Bank Summary | `/banks/summary` | Web view | |
| Expenses | Expenses Details | `/expenses` | Native | |
| Expenses | Expense Category Details | `/expenses/categories` | Native | |
| Expenses | Salary Details | `/expenses/salary` | Web view | |
| Other Revenue | Revenue Details | `/other-revenue` | Native | |
| Other Revenue | Revenue Category Details | `/other-revenue/categories` | Native | |
| Tasks | Tasks | `/tasks` | Native | |
| Salesman | Salesman | `/salesman` | Native | |
| Reports | Business Wise Profit/Loss | `/reports/business-profit-loss` | Native | |
| Reports | Product Wise Profit/Loss | `/reports/product-profit-loss` | Native | |
| Reports | Company Wise Profit/Loss | `/reports/company-profit-loss` | Native | |
| Reports | Category Wise Profit/Loss | `/reports/category-profit-loss` | Native | |
| Reports | Sub Category Wise Profit/Loss | `/reports/sub-category-profit-loss` | Native | |
| Reports | Customer Wise Profit/Loss | `/reports/customer-profit-loss` | Native | |
| Reports | Tax Reports | `/reports/tax` | Native | |
| Reports | Bonus Claim And Discount Report | `/reports/bonus-discount` | Native | |
| Reports | Product Wise Sales Report | `/reports/product-sales` | Native | |
| Reports | Category Wise Sales | `/reports/category-sales` | Native | |
| Reports | Stock in Hand | `/reports/stock-in-hand` | Native | |
| Reports | Stock Register | `/reports/stock-register` | Native | |
| Reports | Dead Stock | `/reports/dead-stock` | Native | |
| Reports | Insurance | `/reports/insurance` | Native | |
| Reports | Trial Balance Report | `/reports/trial-balance` | Native | |
| Reports | Balance Sheet | `/reports/balance-sheet` | Native | |
| Utilities | Delete History | `/utilities/delete-history` | Web view | |
| Utilities | System Shortcuts | `/utilities/shortcuts` | Web view | |
| Utilities | Generate Barcode | `/utilities/barcode` | Web view | |
| Utilities | Financial Closing | `/utilities/financial-closing` | Web view | |
| Utilities | View Financial Closing | `/utilities/financial-closing/history` | Web view | |
| Utilities | Audit Detail | `/utilities/audit` | Web view | |
| Rx Inbox | Rx Inbox | `/clinic/rx-inbox` | Web view | |
| Settings | General Settings | `/settings` | Web view | |
| Settings | Website | `/settings/website` | Web view | |
| Settings | Online Payments | `/settings/payments` | Web view | |
| Settings | Offline Desktop | `/settings/offline-desktop` | Web view | |
| Settings | Backup | `/settings/backup` | Web view | |
| Settings | Restore | `/settings/restore` | Web view | |
| Settings | User Logins | `/settings/logins` | Web view | |

### General Store (`general_store`)

| Section | Page | Path | Android | Verified |
|---|---|---|---|---|
| Dashboard | Dashboard | `/dashboard` | Native | |
| Invoices | Invoices Details | `/invoices` | Native | |
| Invoices | Invoice Return Details | `/invoices/returns` | Native | |
| Invoices | Sale Item Return | `/invoices/item-return` | Web view | |
| Invoices | Memorized Invoice Detail | `/invoices/memorized` | Native | |
| Quotation | Quotation | `/quotations` | Native | |
| Order | Order | `/orders` | Native | |
| Purchase | Purchase Details | `/purchases` | Native | |
| Purchase | Purchase Return Details | `/purchases/returns` | Native | |
| Purchase | Purchase Item Return | `/purchases/item-return` | Web view | |
| Purchase | Smart Reorder | `/purchases/reorder` | Web view | |
| Products | Product Detail | `/products` | Native | |
| Products | Price List | `/products/price-list` | Native | |
| Products | UOM Details | `/products/uom` | Native | |
| Products | Categories Details | `/products/categories` | Native | |
| Products | Companies | `/products/companies` | Native | |
| Products | Assign To Supplier | `/products/assign-supplier` | Web view | |
| Products | Flat Discounts | `/products/flat-discounts` | Web view | |
| Stock | Stock | `/stock` | Native | |
| Customers | Customer Detail | `/customers` | Native | |
| Customers | Accounts Receivable | `/customers/receivable` | Native | |
| Customers | Payment Reminders | `/customers/reminders` | Web view | |
| Customers | Loyalty Points | `/customers/loyalty` | Web view | |
| Customers | Outstanding | `/customers/outstanding` | Native | |
| Suppliers | Supplier Details | `/suppliers` | Native | |
| Suppliers | Accounts Payable | `/suppliers/payable` | Native | |
| Suppliers | Outstanding | `/suppliers/outstanding` | Native | |
| Staff | Staff Details | `/staff` | Native | |
| Staff | Employee Ledger | `/staff/ledger` | Web view | |
| Staff | Attendance Detail | `/staff/attendance` | Web view | |
| Cash Register | Cash Register | `/cash-register` | Native | |
| Banks | Bank Details | `/banks` | Native | |
| Banks | Bank Statement | `/banks/statement` | Web view | |
| Banks | Bank Summary | `/banks/summary` | Web view | |
| Expenses | Expenses Details | `/expenses` | Native | |
| Expenses | Expense Category Details | `/expenses/categories` | Native | |
| Expenses | Salary Details | `/expenses/salary` | Web view | |
| Other Revenue | Revenue Details | `/other-revenue` | Native | |
| Other Revenue | Revenue Category Details | `/other-revenue/categories` | Native | |
| Tasks | Tasks | `/tasks` | Native | |
| Salesman | Salesman | `/salesman` | Native | |
| Reports | Business Wise Profit/Loss | `/reports/business-profit-loss` | Native | |
| Reports | Product Wise Profit/Loss | `/reports/product-profit-loss` | Native | |
| Reports | Company Wise Profit/Loss | `/reports/company-profit-loss` | Native | |
| Reports | Category Wise Profit/Loss | `/reports/category-profit-loss` | Native | |
| Reports | Sub Category Wise Profit/Loss | `/reports/sub-category-profit-loss` | Native | |
| Reports | Customer Wise Profit/Loss | `/reports/customer-profit-loss` | Native | |
| Reports | Tax Reports | `/reports/tax` | Native | |
| Reports | Bonus Claim And Discount Report | `/reports/bonus-discount` | Native | |
| Reports | Product Wise Sales Report | `/reports/product-sales` | Native | |
| Reports | Category Wise Sales | `/reports/category-sales` | Native | |
| Reports | Stock in Hand | `/reports/stock-in-hand` | Native | |
| Reports | Stock Register | `/reports/stock-register` | Native | |
| Reports | Dead Stock | `/reports/dead-stock` | Native | |
| Reports | Trial Balance Report | `/reports/trial-balance` | Native | |
| Reports | Balance Sheet | `/reports/balance-sheet` | Native | |
| Utilities | Delete History | `/utilities/delete-history` | Web view | |
| Utilities | System Shortcuts | `/utilities/shortcuts` | Web view | |
| Utilities | Generate Barcode | `/utilities/barcode` | Web view | |
| Utilities | Financial Closing | `/utilities/financial-closing` | Web view | |
| Utilities | View Financial Closing | `/utilities/financial-closing/history` | Web view | |
| Utilities | Audit Detail | `/utilities/audit` | Web view | |
| Settings | General Settings | `/settings` | Web view | |
| Settings | Website | `/settings/website` | Web view | |
| Settings | Online Payments | `/settings/payments` | Web view | |
| Settings | Offline Desktop | `/settings/offline-desktop` | Web view | |
| Settings | Backup | `/settings/backup` | Web view | |
| Settings | Restore | `/settings/restore` | Web view | |
| Settings | User Logins | `/settings/logins` | Web view | |

### Contractor — Simple POS for Digital Invoicing (`contractor`)

| Section | Page | Path | Android | Verified |
|---|---|---|---|---|
| Dashboard | Dashboard | `/dashboard` | Native | |
| Invoices | Invoices Details | `/invoices` | Native | |
| Invoices | Invoice Return Details | `/invoices/returns` | Native | |
| Invoices | Sale Item Return | `/invoices/item-return` | Web view | |
| Invoices | Memorized Invoice Detail | `/invoices/memorized` | Native | |
| Quotation | Quotation | `/quotations` | Native | |
| Order | Order | `/orders` | Native | |
| Purchase | Purchase Details | `/purchases` | Native | |
| Purchase | Purchase Return Details | `/purchases/returns` | Native | |
| Purchase | Purchase Item Return | `/purchases/item-return` | Web view | |
| Purchase | Smart Reorder | `/purchases/reorder` | Web view | |
| Products | Product Detail | `/products` | Native | |
| Products | Services | `/products/services` | Web view | |
| Products | Price List | `/products/price-list` | Native | |
| Products | UOM Details | `/products/uom` | Native | |
| Products | Categories Details | `/products/categories` | Native | |
| Products | Companies | `/products/companies` | Native | |
| Products | Assign To Supplier | `/products/assign-supplier` | Web view | |
| Products | Flat Discounts | `/products/flat-discounts` | Web view | |
| Stock | Stock | `/stock` | Native | |
| PRA e-Invoicing | PRA e-Invoicing | `/pra` | Web view | |
| Customers | Customer Detail | `/customers` | Native | |
| Customers | Accounts Receivable | `/customers/receivable` | Native | |
| Customers | Payment Reminders | `/customers/reminders` | Web view | |
| Customers | Outstanding | `/customers/outstanding` | Native | |
| Suppliers | Supplier Details | `/suppliers` | Native | |
| Suppliers | Accounts Payable | `/suppliers/payable` | Native | |
| Suppliers | Outstanding | `/suppliers/outstanding` | Native | |
| Staff | Staff Details | `/staff` | Native | |
| Staff | Employee Ledger | `/staff/ledger` | Web view | |
| Staff | Attendance Detail | `/staff/attendance` | Web view | |
| Cash Register | Cash Register | `/cash-register` | Native | |
| Banks | Bank Details | `/banks` | Native | |
| Banks | Bank Statement | `/banks/statement` | Web view | |
| Banks | Bank Summary | `/banks/summary` | Web view | |
| Expenses | Expenses Details | `/expenses` | Native | |
| Expenses | Expense Category Details | `/expenses/categories` | Native | |
| Expenses | Salary Details | `/expenses/salary` | Web view | |
| Other Revenue | Revenue Details | `/other-revenue` | Native | |
| Other Revenue | Revenue Category Details | `/other-revenue/categories` | Native | |
| Tasks | Tasks | `/tasks` | Native | |
| Salesman | Salesman | `/salesman` | Native | |
| Reports | Business Wise Profit/Loss | `/reports/business-profit-loss` | Native | |
| Reports | Product Wise Profit/Loss | `/reports/product-profit-loss` | Native | |
| Reports | Company Wise Profit/Loss | `/reports/company-profit-loss` | Native | |
| Reports | Category Wise Profit/Loss | `/reports/category-profit-loss` | Native | |
| Reports | Sub Category Wise Profit/Loss | `/reports/sub-category-profit-loss` | Native | |
| Reports | Customer Wise Profit/Loss | `/reports/customer-profit-loss` | Native | |
| Reports | Tax Reports | `/reports/tax` | Native | |
| Reports | Bonus Claim And Discount Report | `/reports/bonus-discount` | Native | |
| Reports | Product Wise Sales Report | `/reports/product-sales` | Native | |
| Reports | Category Wise Sales | `/reports/category-sales` | Native | |
| Reports | Stock in Hand | `/reports/stock-in-hand` | Native | |
| Reports | Stock Register | `/reports/stock-register` | Native | |
| Reports | Dead Stock | `/reports/dead-stock` | Native | |
| Reports | Trial Balance Report | `/reports/trial-balance` | Native | |
| Reports | Balance Sheet | `/reports/balance-sheet` | Native | |
| Utilities | Delete History | `/utilities/delete-history` | Web view | |
| Utilities | System Shortcuts | `/utilities/shortcuts` | Web view | |
| Utilities | Generate Barcode | `/utilities/barcode` | Web view | |
| Utilities | Financial Closing | `/utilities/financial-closing` | Web view | |
| Utilities | View Financial Closing | `/utilities/financial-closing/history` | Web view | |
| Utilities | Audit Detail | `/utilities/audit` | Web view | |
| Settings | General Settings | `/settings` | Web view | |
| Settings | Website | `/settings/website` | Web view | |
| Settings | Online Payments | `/settings/payments` | Web view | |
| Settings | Offline Desktop | `/settings/offline-desktop` | Web view | |
| Settings | Backup | `/settings/backup` | Web view | |
| Settings | Restore | `/settings/restore` | Web view | |
| Settings | User Logins | `/settings/logins` | Web view | |

### Restaurant (`restaurant`)

| Section | Page | Path | Android | Verified |
|---|---|---|---|---|
| Dashboard | Dashboard | `/dashboard` | Native | |
| Customers | Customer Detail | `/customers` | Native | |
| Customers | Accounts Receivable | `/customers/receivable` | Native | |
| Customers | Outstanding | `/customers/outstanding` | Native | |
| Suppliers | Supplier Details | `/suppliers` | Native | |
| Suppliers | Accounts Payable | `/suppliers/payable` | Native | |
| Suppliers | Outstanding | `/suppliers/outstanding` | Native | |
| Staff | Staff Details | `/staff` | Native | |
| Staff | Employee Ledger | `/staff/ledger` | Web view | |
| Staff | Attendance Detail | `/staff/attendance` | Web view | |
| Cash Register | Cash Register | `/cash-register` | Native | |
| Banks | Bank Details | `/banks` | Native | |
| Banks | Bank Statement | `/banks/statement` | Web view | |
| Banks | Bank Summary | `/banks/summary` | Web view | |
| Expenses | Expenses Details | `/expenses` | Native | |
| Expenses | Expense Category Details | `/expenses/categories` | Native | |
| Expenses | Salary Details | `/expenses/salary` | Web view | |
| Other Revenue | Revenue Details | `/other-revenue` | Native | |
| Other Revenue | Revenue Category Details | `/other-revenue/categories` | Native | |
| Tasks | Tasks | `/tasks` | Native | |
| Utilities | Delete History | `/utilities/delete-history` | Web view | |
| Utilities | System Shortcuts | `/utilities/shortcuts` | Web view | |
| Utilities | Generate Barcode | `/utilities/barcode` | Web view | |
| Utilities | Financial Closing | `/utilities/financial-closing` | Web view | |
| Utilities | View Financial Closing | `/utilities/financial-closing/history` | Web view | |
| Utilities | Audit Detail | `/utilities/audit` | Web view | |
| Restaurant POS | Tables & Orders | `/restaurant` | Web view | |
| Restaurant POS | Invoices & Refunds | `/restaurant/orders` | Web view | |
| Restaurant POS | Payment Reminders | `/restaurant/reminders` | Web view | |
| Restaurant POS | Loyalty Points | `/restaurant/loyalty` | Web view | |
| Restaurant POS | Table Setup | `/restaurant/tables` | Web view | |
| Kitchen | Kitchen | `/restaurant/kitchen` | Web view | |
| Menu | Categories & Dishes | `/restaurant/menu` | Web view | |
| Menu | Deals & Combos | `/restaurant/deals` | Web view | |
| Menu | Offers & Promotions | `/restaurant/offers` | Web view | |
| Ingredients | Ingredients | `/restaurant/inventory` | Web view | |
| Ingredients | Smart Reorder | `/restaurant/reorder` | Web view | |
| Restaurant Reports | Sales Reports | `/restaurant/reports` | Web view | |
| Restaurant Reports | Audit Log | `/restaurant/audit` | Web view | |
| Restaurant Settings | Billing & Tax | `/restaurant/settings` | Web view | |
| Restaurant Settings | PRA e-Invoicing | `/restaurant/pra` | Web view | |
| Settings | General Settings | `/settings` | Web view | |
| Settings | Website | `/settings/website` | Web view | |
| Settings | Online Payments | `/settings/payments` | Web view | |
| Settings | Offline Desktop | `/settings/offline-desktop` | Web view | |
| Settings | Backup | `/settings/backup` | Web view | |
| Settings | Restore | `/settings/restore` | Web view | |
| Settings | User Logins | `/settings/logins` | Web view | |

### Electric / Electronics / Solar Store (`electronics_solar`)

| Section | Page | Path | Android | Verified |
|---|---|---|---|---|
| Dashboard | Dashboard | `/dashboard` | Native | |
| Staff | Staff Details | `/staff` | Native | |
| Staff | Employee Ledger | `/staff/ledger` | Web view | |
| Staff | Attendance Detail | `/staff/attendance` | Web view | |
| Cash Register | Cash Register | `/cash-register` | Native | |
| Banks | Bank Details | `/banks` | Native | |
| Banks | Bank Statement | `/banks/statement` | Web view | |
| Banks | Bank Summary | `/banks/summary` | Web view | |
| Expenses | Expenses Details | `/expenses` | Native | |
| Expenses | Expense Category Details | `/expenses/categories` | Native | |
| Expenses | Salary Details | `/expenses/salary` | Web view | |
| Other Revenue | Revenue Details | `/other-revenue` | Native | |
| Other Revenue | Revenue Category Details | `/other-revenue/categories` | Native | |
| Tasks | Tasks | `/tasks` | Native | |
| Utilities | Delete History | `/utilities/delete-history` | Web view | |
| Utilities | System Shortcuts | `/utilities/shortcuts` | Web view | |
| Utilities | Generate Barcode | `/utilities/barcode` | Web view | |
| Utilities | Financial Closing | `/utilities/financial-closing` | Web view | |
| Utilities | View Financial Closing | `/utilities/financial-closing/history` | Web view | |
| Utilities | Audit Detail | `/utilities/audit` | Web view | |
| Products | Product List | `/electric/products` | Web view | |
| Products | Product Categories | `/electric/categories` | Web view | |
| Sales | New Sales Invoice | `/electric/sales/new` | Web view | |
| Sales | Sales Invoices | `/electric/sales` | Web view | |
| Sales | Quotations | `/electric/quotations` | Web view | |
| Sales | Returns | `/electric/returns` | Web view | |
| Purchases | New Purchase | `/electric/purchases/new` | Web view | |
| Purchases | Purchase Invoices | `/electric/purchases` | Web view | |
| Purchases | Smart Reorder | `/electric/reorder` | Web view | |
| Inventory | Stock & Movements | `/electric/stock` | Web view | |
| Inventory | Serial Numbers & Warranty | `/electric/warranty` | Web view | |
| Customers & Suppliers | Customers & Suppliers | `/electric/parties` | Web view | |
| Customers & Suppliers | Payment Reminders | `/electric/reminders` | Web view | |
| Customers & Suppliers | Loyalty Points | `/electric/loyalty` | Web view | |
| Reports | Reports | `/electric/reports` | Web view | |
| Store Settings | Store Settings | `/electric/settings` | Web view | |
| Settings | General Settings | `/settings` | Web view | |
| Settings | Website | `/settings/website` | Web view | |
| Settings | Online Payments | `/settings/payments` | Web view | |
| Settings | Offline Desktop | `/settings/offline-desktop` | Web view | |
| Settings | Backup | `/settings/backup` | Web view | |
| Settings | Restore | `/settings/restore` | Web view | |
| Settings | User Logins | `/settings/logins` | Web view | |

### Wholesaler / Distributor (Pharma or General) (`distributor`)

| Section | Page | Path | Android | Verified |
|---|---|---|---|---|
| Dashboard | Dashboard | `/dashboard` | Native | |
| Sales | Invoices & Returns | `/dist/invoices` | Native | |
| Sales | Receivables & Payables | `/dist/ledger` | Web view | |
| Bookings | Bookings | `/dist/bookings` | Native | |
| Customers | Customers | `/dist/customers` | Web view | |
| Customers | Customer Map | `/dist/customer-map` | Web view | |
| Customers | Payment Reminders | `/dist/reminders` | Web view | |
| Customers | Loyalty Points | `/dist/loyalty` | Web view | |
| Products | Products | `/dist/catalog` | Web view | |
| Products | Categories | `/dist/categories` | Web view | |
| Purchases | Purchases | `/dist/purchases` | Web view | |
| Purchases | Smart Reorder | `/dist/reorder` | Web view | |
| Companies | Companies | `/dist/companies` | Web view | |
| Salesmen | Salesmen & Targets | `/dist/salesmen` | Web view | |
| Salesmen | Salaries | `/dist/salaries` | Web view | |
| Salesmen | Live Salesman Map | `/dist/live-map` | Web view | |
| Field Panel | Field Panel | `/dist/field` | Native | |
| Reports | Reports | `/dist/reports` | Web view | |
| Cash Register | Cash Register | `/cash-register` | Native | |
| Banks | Bank Details | `/banks` | Native | |
| Banks | Bank Statement | `/banks/statement` | Web view | |
| Banks | Bank Summary | `/banks/summary` | Web view | |
| Expenses | Expenses Details | `/expenses` | Native | |
| Expenses | Expense Category Details | `/expenses/categories` | Native | |
| Expenses | Salary Details | `/expenses/salary` | Web view | |
| Other Revenue | Revenue Details | `/other-revenue` | Native | |
| Other Revenue | Revenue Category Details | `/other-revenue/categories` | Native | |
| Staff | Staff Details | `/staff` | Native | |
| Staff | Employee Ledger | `/staff/ledger` | Web view | |
| Staff | Attendance Detail | `/staff/attendance` | Web view | |
| Tasks | Tasks | `/tasks` | Native | |
| Distributor Settings | Type, Tax & Rules | `/dist/settings` | Web view | |
| Distributor Settings | User Permissions | `/dist/permissions` | Web view | |
| Distributor Settings | Audit Log | `/dist/audit` | Web view | |
| Utilities | Delete History | `/utilities/delete-history` | Web view | |
| Utilities | System Shortcuts | `/utilities/shortcuts` | Web view | |
| Utilities | Generate Barcode | `/utilities/barcode` | Web view | |
| Utilities | Financial Closing | `/utilities/financial-closing` | Web view | |
| Utilities | View Financial Closing | `/utilities/financial-closing/history` | Web view | |
| Utilities | Audit Detail | `/utilities/audit` | Web view | |
| Settings | General Settings | `/settings` | Web view | |
| Settings | Website | `/settings/website` | Web view | |
| Settings | Online Payments | `/settings/payments` | Web view | |
| Settings | Offline Desktop | `/settings/offline-desktop` | Web view | |
| Settings | Backup | `/settings/backup` | Web view | |
| Settings | Restore | `/settings/restore` | Web view | |
| Settings | User Logins | `/settings/logins` | Web view | |

### Hospital Management / Hospital POS (`hospital`)

| Section | Page | Path | Android | Verified |
|---|---|---|---|---|
| Dashboard | Dashboard | `/hospital` | Web view | |
| Reception | Reception | `/hospital/reception` | Native | |
| My Cash | My Cash | `/hospital/my-cash` | Native | |
| Doctor Desk | Doctor Desk | `/hospital/doctor` | Native | |
| Hospital | Hospital Profile | `/hospital/profile` | Native | |
| Hospital | OPD Queue | `/hospital/opd` | Native | |
| Hospital | Inpatients (IPD) | `/hospital/ipd` | Native | |
| Hospital | Emergency | `/hospital/emergency` | Native | |
| Hospital | ER Board | `/hospital/emergency/board` | Native | |
| Hospital | MLC Register | `/hospital/emergency/mlc` | Native | |
| Hospital | Admission Requests | `/hospital/admissions` | Native | |
| Patient | Patient | `/hospital/patients` | Native | |
| Episodes | Episodes | `/hospital/episodes` | Native | |
| Billing | Episode Bills | `/hospital/billing` | Native | |
| Billing | Invoices | `/invoices` | Native | |
| Departments | Departments | `/hospital/departments` | Native | |
| Labs | Lab Orders | `/hospital/lab` | Native | |
| Labs | Lab Reports | `/hospital/lab/reports` | Native | |
| Labs | Performing Tests | `/hospital/lab/tests` | Native | |
| Labs | Collection Centers | `/hospital/lab/centers` | Native | |
| Labs | Critical Results | `/hospital/lab/critical` | Native | |
| Blood Bank | Blood Bank | `/hospital/blood-bank` | Native | |
| Radiology | Dashboard | `/hospital/radiology/dashboard` | Native | |
| Radiology | Reception | `/hospital/radiology` | Native | |
| Radiology | Technologist | `/hospital/radiology/technologist` | Native | |
| Radiology | Reporting | `/hospital/radiology/reporting` | Native | |
| Radiology | Radiology Reports | `/hospital/radiology/reports` | Native | |
| Radiology | Radiology Setup > Performing Images (Tests) | `/hospital/radiology/studies` | Native | |
| Radiology | Radiology Setup > Templates | `/hospital/radiology/templates` | Native | |
| Radiology | Radiology Setup > Modalities | `/hospital/radiology/modalities` | Native | |
| Radiology | Radiology Setup > Machines | `/hospital/radiology/machines` | Native | |
| Radiology | Radiology Setup > PACS / Orthanc | `/hospital/radiology/pacs` | Native | |
| Surgery | Surgery | `/hospital/surgery` | Native | |
| Medicines | Medicines | `/hospital/medicines` | Native | |
| Pharmacy Department | Linked Pharmacy | `/hospital/pharmacy` | Native | |
| Pharmacy Department | Selected Brands | `/hospital/pharmacy/brands` | Native | |
| Infection Control | Hand Hygiene | `/hospital/ipc` | Native | |
| Infection Control | IPC Registers | `/hospital/ipc/registers` | Native | |
| Infection Control | Sterilization (CSSD) | `/hospital/cssd` | Native | |
| Quality & Safety | Incidents & Complaints | `/hospital/quality` | Native | |
| Quality & Safety | Documents | `/hospital/quality/documents` | Native | |
| Quality & Safety | Medical Records | `/hospital/records` | Native | |
| Quality & Safety | MSDS Self-assessment | `/hospital/quality/compliance` | Native | |
| Facility | Facility | `/hospital/facility` | Native | |
| Service Master | Service Master | `/hospital/services` | Native | |
| Finance | Overview | `/hospital/finance` | Native | |
| Finance | Reports | `/hospital/finance/reports` | Native | |
| Finance | Collections | `/hospital/finance/collections` | Native | |
| Finance | Payment Reminders | `/hospital/finance/reminders` | Web view | |
| Finance | Day Closings | `/hospital/finance/closings` | Native | |
| Finance | Salaries (Estimate) | `/hospital/finance/salaries` | Native | |
| Finance | Doctors Payments (Estimate) | `/hospital/finance/doctors-payments` | Native | |
| Finance | Vendor Payments | `/hospital/finance/vendor-payments` | Native | |
| Finance | Pharmacy Payments | `/hospital/finance/pharmacy-payments` | Native | |
| Finance | Insurance Payments | `/hospital/finance/insurance` | Native | |
| Purchase Cell | Dashboard | `/hospital/purchase-cell` | Native | |
| Purchase Cell | Purchase | `/hospital/purchase-cell/purchases` | Native | |
| Purchase Cell | Indent Books | `/hospital/purchase-cell/indent-books` | Native | |
| Purchase Cell | Products > Product Detail | `/products` | Native | |
| Purchase Cell | Products > Price List | `/products/price-list` | Native | |
| Purchase Cell | Products > UOM Details | `/products/uom` | Native | |
| Purchase Cell | Products > Categories Details | `/products/categories` | Native | |
| Purchase Cell | Products > Companies | `/products/companies` | Native | |
| Purchase Cell | Products > Assign To Supplier | `/products/assign-supplier` | Web view | |
| Purchase Cell | Products > Flat Discounts | `/products/flat-discounts` | Web view | |
| Purchase Cell | Supplier & Vendors > Supplier Details | `/suppliers` | Native | |
| Purchase Cell | Supplier & Vendors > Accounts Payable | `/suppliers/payable` | Native | |
| Purchase Cell | Supplier & Vendors > Outstanding | `/suppliers/outstanding` | Native | |
| Purchase Cell | Vendor Services > Service Bills | `/hospital/purchase-cell/services` | Native | |
| Purchase Cell | Vendor Services > Types | `/hospital/purchase-cell/service-types` | Native | |
| Purchase Cell | Cash Register | `/cash-register` | Native | |
| Purchase Cell | Banks > Bank Details | `/banks` | Native | |
| Purchase Cell | Banks > Bank Statement | `/banks/statement` | Web view | |
| Purchase Cell | Banks > Bank Summary | `/banks/summary` | Web view | |
| Purchase Cell | Expenses > Expenses Details | `/expenses` | Native | |
| Purchase Cell | Expenses > Expense Category Details | `/expenses/categories` | Native | |
| Purchase Cell | Expenses > Salary Details | `/expenses/salary` | Web view | |
| Purchase Cell | Other Revenue > Revenue Details | `/other-revenue` | Native | |
| Purchase Cell | Other Revenue > Revenue Category Details | `/other-revenue/categories` | Native | |
| Purchase Cell | Tasks | `/tasks` | Native | |
| Purchase Cell | Utilities > Delete History | `/utilities/delete-history` | Web view | |
| Purchase Cell | Utilities > System Shortcuts | `/utilities/shortcuts` | Web view | |
| Purchase Cell | Utilities > Generate Barcode | `/utilities/barcode` | Web view | |
| Purchase Cell | Utilities > Financial Closing | `/utilities/financial-closing` | Web view | |
| Purchase Cell | Utilities > View Financial Closing | `/utilities/financial-closing/history` | Web view | |
| Purchase Cell | Utilities > Audit Detail | `/utilities/audit` | Web view | |
| Store | Stationery & Printing Store | `/hospital/store/stationery` | Native | |
| Store | General Store | `/hospital/store/general` | Native | |
| Store | Lab Store | `/hospital/store/lab` | Native | |
| Store | Radiology Store | `/hospital/store/radiology` | Native | |
| Store | Medicine Store | `/hospital/store/medicine` | Native | |
| Store | Smart Reorder | `/hospital/reorder` | Web view | |
| Indent Book | Indent Book | `/hospital/indent` | Native | |
| HR Department | Staff > Staff Details | `/staff` | Native | |
| HR Department | Staff > Employee Ledger | `/staff/ledger` | Web view | |
| HR Department | Staff > Attendance Detail | `/staff/attendance` | Web view | |
| HR Department | Staff Records | `/hospital/hr` | Native | |
| HR Department | Salaries (Estimate) | `/hospital/hr/salaries` | Native | |
| HR Department | Doctors Payments (Estimate) | `/hospital/hr/doctors-payments` | Native | |
| HR Department | Duty Roster | `/hospital/hr/roster` | Native | |
| HR Department | Trainees | `/hospital/hr/trainees` | Native | |
| User Logins | User Logins | `/hospital/logins` | Web view | |

### Clinic Management / Clinic POS (`clinic`)

| Section | Page | Path | Android | Verified |
|---|---|---|---|---|
| Clinic | Clinic Dashboard | `/clinic` | Native | |
| Clinic | Today's Queue | `/clinic/appointments` | Native | |
| Clinic | Payment Reminders | `/clinic/reminders` | Web view | |
| Patients | Patients | `/clinic/patients` | Native | |
| Doctors | Doctors | `/clinic/doctors` | Native | |
| Appointments | Appointments | `/clinic/appointments` | Native | |
| Consultation | Consultation List | `/clinic/consultations` | Native | |
| Consultation | New Consultation | `/clinic/consultations/new` | Web view | |
| Lab | Lab | `/clinic/lab` | Native | |
| Radiology | Radiology | `/clinic/radiology` | Native | |
| Services | Services | `/clinic/services` | Native | |
| Invoices | Invoices Details | `/invoices` | Native | |
| Invoices | Invoice Return Details | `/invoices/returns` | Native | |
| Invoices | Sale Item Return | `/invoices/item-return` | Web view | |
| Invoices | Memorized Invoice Detail | `/invoices/memorized` | Native | |
| Staff | Staff Details | `/staff` | Native | |
| Staff | Employee Ledger | `/staff/ledger` | Web view | |
| Staff | Attendance Detail | `/staff/attendance` | Web view | |
| Cash Register | Cash Register | `/cash-register` | Native | |
| Banks | Bank Details | `/banks` | Native | |
| Banks | Bank Statement | `/banks/statement` | Web view | |
| Banks | Bank Summary | `/banks/summary` | Web view | |
| Expenses | Expenses Details | `/expenses` | Native | |
| Expenses | Expense Category Details | `/expenses/categories` | Native | |
| Expenses | Salary Details | `/expenses/salary` | Web view | |
| Reports | Business Wise Profit/Loss | `/reports/business-profit-loss` | Native | |
| Reports | Product Wise Profit/Loss | `/reports/product-profit-loss` | Native | |
| Reports | Company Wise Profit/Loss | `/reports/company-profit-loss` | Native | |
| Reports | Category Wise Profit/Loss | `/reports/category-profit-loss` | Native | |
| Reports | Sub Category Wise Profit/Loss | `/reports/sub-category-profit-loss` | Native | |
| Reports | Customer Wise Profit/Loss | `/reports/customer-profit-loss` | Native | |
| Reports | Tax Reports | `/reports/tax` | Native | |
| Reports | Bonus Claim And Discount Report | `/reports/bonus-discount` | Native | |
| Reports | Product Wise Sales Report | `/reports/product-sales` | Native | |
| Reports | Category Wise Sales | `/reports/category-sales` | Native | |
| Reports | Stock in Hand | `/reports/stock-in-hand` | Native | |
| Reports | Stock Register | `/reports/stock-register` | Native | |
| Reports | Dead Stock | `/reports/dead-stock` | Native | |
| Reports | Trial Balance Report | `/reports/trial-balance` | Native | |
| Reports | Balance Sheet | `/reports/balance-sheet` | Native | |
| Utilities | Delete History | `/utilities/delete-history` | Web view | |
| Utilities | System Shortcuts | `/utilities/shortcuts` | Web view | |
| Utilities | Generate Barcode | `/utilities/barcode` | Web view | |
| Utilities | Financial Closing | `/utilities/financial-closing` | Web view | |
| Utilities | View Financial Closing | `/utilities/financial-closing/history` | Web view | |
| Utilities | Audit Detail | `/utilities/audit` | Web view | |
| Settings | Clinic Profile | `/clinic/settings/profile` | Native | |
| Settings | Users | `/clinic/settings/users` | Web view | |

### Mobile Shop (`mobile_shop`)

| Section | Page | Path | Android | Verified |
|---|---|---|---|---|
| Dashboard | Dashboard | `/dashboard` | Native | |
| Invoices | Invoices Details | `/invoices` | Native | |
| Invoices | Invoice Return Details | `/invoices/returns` | Native | |
| Invoices | Sale Item Return | `/invoices/item-return` | Web view | |
| Invoices | Memorized Invoice Detail | `/invoices/memorized` | Native | |
| Quotation | Quotation | `/quotations` | Native | |
| Order | Order | `/orders` | Native | |
| Purchase | Purchase Details | `/purchases` | Native | |
| Purchase | Purchase Return Details | `/purchases/returns` | Native | |
| Purchase | Purchase Item Return | `/purchases/item-return` | Web view | |
| Purchase | Smart Reorder | `/purchases/reorder` | Web view | |
| Products | Product Detail | `/products` | Native | |
| Products | Price List | `/products/price-list` | Native | |
| Products | UOM Details | `/products/uom` | Native | |
| Products | Categories Details | `/products/categories` | Native | |
| Products | Companies | `/products/companies` | Native | |
| Products | Assign To Supplier | `/products/assign-supplier` | Web view | |
| Products | Flat Discounts | `/products/flat-discounts` | Web view | |
| Stock | Stock | `/stock` | Native | |
| Customers | Customer Detail | `/customers` | Native | |
| Customers | Accounts Receivable | `/customers/receivable` | Native | |
| Customers | Payment Reminders | `/customers/reminders` | Web view | |
| Customers | Loyalty Points | `/customers/loyalty` | Web view | |
| Customers | Outstanding | `/customers/outstanding` | Native | |
| Suppliers | Supplier Details | `/suppliers` | Native | |
| Suppliers | Accounts Payable | `/suppliers/payable` | Native | |
| Suppliers | Outstanding | `/suppliers/outstanding` | Native | |
| Staff | Staff Details | `/staff` | Native | |
| Staff | Employee Ledger | `/staff/ledger` | Web view | |
| Staff | Attendance Detail | `/staff/attendance` | Web view | |
| Cash Register | Cash Register | `/cash-register` | Native | |
| Banks | Bank Details | `/banks` | Native | |
| Banks | Bank Statement | `/banks/statement` | Web view | |
| Banks | Bank Summary | `/banks/summary` | Web view | |
| Expenses | Expenses Details | `/expenses` | Native | |
| Expenses | Expense Category Details | `/expenses/categories` | Native | |
| Expenses | Salary Details | `/expenses/salary` | Web view | |
| Other Revenue | Revenue Details | `/other-revenue` | Native | |
| Other Revenue | Revenue Category Details | `/other-revenue/categories` | Native | |
| Tasks | Tasks | `/tasks` | Native | |
| Salesman | Salesman | `/salesman` | Native | |
| Reports | Business Wise Profit/Loss | `/reports/business-profit-loss` | Native | |
| Reports | Product Wise Profit/Loss | `/reports/product-profit-loss` | Native | |
| Reports | Company Wise Profit/Loss | `/reports/company-profit-loss` | Native | |
| Reports | Category Wise Profit/Loss | `/reports/category-profit-loss` | Native | |
| Reports | Sub Category Wise Profit/Loss | `/reports/sub-category-profit-loss` | Native | |
| Reports | Customer Wise Profit/Loss | `/reports/customer-profit-loss` | Native | |
| Reports | Tax Reports | `/reports/tax` | Native | |
| Reports | Bonus Claim And Discount Report | `/reports/bonus-discount` | Native | |
| Reports | Product Wise Sales Report | `/reports/product-sales` | Native | |
| Reports | Category Wise Sales | `/reports/category-sales` | Native | |
| Reports | Stock in Hand | `/reports/stock-in-hand` | Native | |
| Reports | Stock Register | `/reports/stock-register` | Native | |
| Reports | Dead Stock | `/reports/dead-stock` | Native | |
| Reports | Trial Balance Report | `/reports/trial-balance` | Native | |
| Reports | Balance Sheet | `/reports/balance-sheet` | Native | |
| Utilities | Delete History | `/utilities/delete-history` | Web view | |
| Utilities | System Shortcuts | `/utilities/shortcuts` | Web view | |
| Utilities | Generate Barcode | `/utilities/barcode` | Web view | |
| Utilities | Financial Closing | `/utilities/financial-closing` | Web view | |
| Utilities | View Financial Closing | `/utilities/financial-closing/history` | Web view | |
| Utilities | Audit Detail | `/utilities/audit` | Web view | |
| IMEI Register | IMEI Register | `/mobile/imei` | Web view | |
| Settings | General Settings | `/settings` | Web view | |
| Settings | Website | `/settings/website` | Web view | |
| Settings | Online Payments | `/settings/payments` | Web view | |
| Settings | Offline Desktop | `/settings/offline-desktop` | Web view | |
| Settings | Backup | `/settings/backup` | Web view | |
| Settings | Restore | `/settings/restore` | Web view | |
| Settings | User Logins | `/settings/logins` | Web view | |

### Cloth Store (`cloth_store`)

| Section | Page | Path | Android | Verified |
|---|---|---|---|---|
| Dashboard | Dashboard | `/dashboard` | Native | |
| Invoices | Invoices Details | `/invoices` | Native | |
| Invoices | Invoice Return Details | `/invoices/returns` | Native | |
| Invoices | Sale Item Return | `/invoices/item-return` | Web view | |
| Invoices | Memorized Invoice Detail | `/invoices/memorized` | Native | |
| Quotation | Quotation | `/quotations` | Native | |
| Order | Order | `/orders` | Native | |
| Purchase | Purchase Details | `/purchases` | Native | |
| Purchase | Purchase Return Details | `/purchases/returns` | Native | |
| Purchase | Purchase Item Return | `/purchases/item-return` | Web view | |
| Purchase | Smart Reorder | `/purchases/reorder` | Web view | |
| Products | Product Detail | `/products` | Native | |
| Products | Price List | `/products/price-list` | Native | |
| Products | UOM Details | `/products/uom` | Native | |
| Products | Categories Details | `/products/categories` | Native | |
| Products | Product Types | `/products/types` | Web view | |
| Products | Companies | `/products/companies` | Native | |
| Products | Assign To Supplier | `/products/assign-supplier` | Web view | |
| Products | Flat Discounts | `/products/flat-discounts` | Web view | |
| Stock | Stock | `/stock` | Native | |
| Customers | Customer Detail | `/customers` | Native | |
| Customers | Accounts Receivable | `/customers/receivable` | Native | |
| Customers | Payment Reminders | `/customers/reminders` | Web view | |
| Customers | Loyalty Points | `/customers/loyalty` | Web view | |
| Customers | Outstanding | `/customers/outstanding` | Native | |
| Suppliers | Supplier Details | `/suppliers` | Native | |
| Suppliers | Accounts Payable | `/suppliers/payable` | Native | |
| Suppliers | Outstanding | `/suppliers/outstanding` | Native | |
| Staff | Staff Details | `/staff` | Native | |
| Staff | Employee Ledger | `/staff/ledger` | Web view | |
| Staff | Attendance Detail | `/staff/attendance` | Web view | |
| Cash Register | Cash Register | `/cash-register` | Native | |
| Banks | Bank Details | `/banks` | Native | |
| Banks | Bank Statement | `/banks/statement` | Web view | |
| Banks | Bank Summary | `/banks/summary` | Web view | |
| Expenses | Expenses Details | `/expenses` | Native | |
| Expenses | Expense Category Details | `/expenses/categories` | Native | |
| Expenses | Salary Details | `/expenses/salary` | Web view | |
| Other Revenue | Revenue Details | `/other-revenue` | Native | |
| Other Revenue | Revenue Category Details | `/other-revenue/categories` | Native | |
| Tasks | Tasks | `/tasks` | Native | |
| Salesman | Salesman | `/salesman` | Native | |
| Reports | Business Wise Profit/Loss | `/reports/business-profit-loss` | Native | |
| Reports | Product Wise Profit/Loss | `/reports/product-profit-loss` | Native | |
| Reports | Company Wise Profit/Loss | `/reports/company-profit-loss` | Native | |
| Reports | Category Wise Profit/Loss | `/reports/category-profit-loss` | Native | |
| Reports | Sub Category Wise Profit/Loss | `/reports/sub-category-profit-loss` | Native | |
| Reports | Customer Wise Profit/Loss | `/reports/customer-profit-loss` | Native | |
| Reports | Tax Reports | `/reports/tax` | Native | |
| Reports | Bonus Claim And Discount Report | `/reports/bonus-discount` | Native | |
| Reports | Product Wise Sales Report | `/reports/product-sales` | Native | |
| Reports | Category Wise Sales | `/reports/category-sales` | Native | |
| Reports | Stock in Hand | `/reports/stock-in-hand` | Native | |
| Reports | Stock Register | `/reports/stock-register` | Native | |
| Reports | Dead Stock | `/reports/dead-stock` | Native | |
| Reports | Trial Balance Report | `/reports/trial-balance` | Native | |
| Reports | Balance Sheet | `/reports/balance-sheet` | Native | |
| Utilities | Delete History | `/utilities/delete-history` | Web view | |
| Utilities | System Shortcuts | `/utilities/shortcuts` | Web view | |
| Utilities | Generate Barcode | `/utilities/barcode` | Web view | |
| Utilities | Financial Closing | `/utilities/financial-closing` | Web view | |
| Utilities | View Financial Closing | `/utilities/financial-closing/history` | Web view | |
| Utilities | Audit Detail | `/utilities/audit` | Web view | |
| Measurements | Measurements | `/cloth/measurements` | Web view | |
| Settings | General Settings | `/settings` | Web view | |
| Settings | Website | `/settings/website` | Web view | |
| Settings | Online Payments | `/settings/payments` | Web view | |
| Settings | Offline Desktop | `/settings/offline-desktop` | Web view | |
| Settings | Backup | `/settings/backup` | Web view | |
| Settings | Restore | `/settings/restore` | Web view | |
| Settings | User Logins | `/settings/logins` | Web view | |

### Diagnostic Lab (`lab`)

| Section | Page | Path | Android | Verified |
|---|---|---|---|---|
| Lab Dashboard | Lab Dashboard | `/lab` | Native | |
| Reception | Reception | `/lab/reception` | Native | |
| Patients | Patients | `/lab/patients` | Native | |
| Samples & Results | Samples & Results | `/lab/samples` | Native | |
| Pathologist | Pathologist | `/lab/verify` | Native | |
| Reports | Reports | `/lab/reports` | Native | |
| Bills | Bills | `/lab/bills` | Native | |
| Bills | Payment Reminders | `/lab/reminders` | Web view | |
| Tests & Rates | Tests & Rates | `/lab/tests` | Native | |
| Lab Profile | Lab Profile | `/lab/profile` | Native | |
| Staff | Staff Details | `/staff` | Native | |
| Staff | Employee Ledger | `/staff/ledger` | Web view | |
| Staff | Attendance Detail | `/staff/attendance` | Web view | |
| Cash Register | Cash Register | `/cash-register` | Native | |
| Banks | Bank Details | `/banks` | Native | |
| Banks | Bank Statement | `/banks/statement` | Web view | |
| Banks | Bank Summary | `/banks/summary` | Web view | |
| Expenses | Expenses Details | `/expenses` | Native | |
| Expenses | Expense Category Details | `/expenses/categories` | Native | |
| Expenses | Salary Details | `/expenses/salary` | Web view | |
| Utilities | Delete History | `/utilities/delete-history` | Web view | |
| Utilities | System Shortcuts | `/utilities/shortcuts` | Web view | |
| Utilities | Generate Barcode | `/utilities/barcode` | Web view | |
| Utilities | Financial Closing | `/utilities/financial-closing` | Web view | |
| Utilities | View Financial Closing | `/utilities/financial-closing/history` | Web view | |
| Utilities | Audit Detail | `/utilities/audit` | Web view | |
| Settings | General Settings | `/settings` | Web view | |
| Settings | Website | `/settings/website` | Web view | |
| Settings | Online Payments | `/settings/payments` | Web view | |
| Settings | Offline Desktop | `/settings/offline-desktop` | Web view | |
| Settings | Backup | `/settings/backup` | Web view | |
| Settings | Restore | `/settings/restore` | Web view | |
| Settings | User Logins | `/settings/logins` | Web view | |

### Radiology Centre (`radiology_center`)

| Section | Page | Path | Android | Verified |
|---|---|---|---|---|
| Reception | Reception | `/hospital/radiology` | Native | |
| Technologist | Technologist | `/hospital/radiology/technologist` | Native | |
| Reporting | Reporting | `/hospital/radiology/reporting` | Native | |
| Radiology Reports | Radiology Reports | `/hospital/radiology/reports` | Native | |
| Patient | Patient | `/hospital/patients` | Native | |
| Finance | Overview | `/hospital/finance` | Native | |
| Finance | Reports | `/hospital/finance/reports` | Native | |
| Finance | Collections | `/hospital/finance/collections` | Native | |
| Finance | Payment Reminders | `/hospital/finance/reminders` | Web view | |
| Finance | Day Closings | `/hospital/finance/closings` | Native | |
| Radiology Setup | Performing Images (Tests) | `/hospital/radiology/studies` | Native | |
| Radiology Setup | Templates | `/hospital/radiology/templates` | Native | |
| Radiology Setup | Modalities | `/hospital/radiology/modalities` | Native | |
| Radiology Setup | Machines | `/hospital/radiology/machines` | Native | |
| Radiology Setup | PACS / Orthanc | `/hospital/radiology/pacs` | Native | |
| Radiology Setup | Centre Profile | `/hospital/profile` | Native | |
| Staff | Staff Details | `/staff` | Native | |
| Staff | Employee Ledger | `/staff/ledger` | Web view | |
| Staff | Attendance Detail | `/staff/attendance` | Web view | |
| Cash Register | Cash Register | `/cash-register` | Native | |
| Banks | Bank Details | `/banks` | Native | |
| Banks | Bank Statement | `/banks/statement` | Web view | |
| Banks | Bank Summary | `/banks/summary` | Web view | |
| Expenses | Expenses Details | `/expenses` | Native | |
| Expenses | Expense Category Details | `/expenses/categories` | Native | |
| Expenses | Salary Details | `/expenses/salary` | Web view | |
| Other Revenue | Revenue Details | `/other-revenue` | Native | |
| Other Revenue | Revenue Category Details | `/other-revenue/categories` | Native | |
| Utilities | Delete History | `/utilities/delete-history` | Web view | |
| Utilities | System Shortcuts | `/utilities/shortcuts` | Web view | |
| Utilities | Generate Barcode | `/utilities/barcode` | Web view | |
| Utilities | Financial Closing | `/utilities/financial-closing` | Web view | |
| Utilities | View Financial Closing | `/utilities/financial-closing/history` | Web view | |
| Utilities | Audit Detail | `/utilities/audit` | Web view | |
| Settings | General Settings | `/settings` | Web view | |
| Settings | Website | `/settings/website` | Web view | |
| Settings | Online Payments | `/settings/payments` | Web view | |
| Settings | Offline Desktop | `/settings/offline-desktop` | Web view | |
| Settings | Backup | `/settings/backup` | Web view | |
| Settings | Restore | `/settings/restore` | Web view | |
| Settings | User Logins | `/settings/logins` | Web view | |

### Marquee / Banquet Hall (`banquet_hall`)

| Section | Page | Path | Android | Verified |
|---|---|---|---|---|
| Banquet Dashboard | Banquet Dashboard | `/banquet` | Web view | |
| Bookings | Booking List | `/banquet/bookings` | Web view | |
| Bookings | New Booking | `/banquet/bookings/new` | Web view | |
| Bookings | Payment Reminders | `/banquet/reminders` | Web view | |
| Calendar | Calendar | `/banquet/calendar` | Web view | |
| Menu & Packages | Menu & Packages | `/banquet/menu` | Web view | |
| Halls | Halls | `/banquet/halls` | Web view | |
| Banquet Reports | Banquet Reports | `/banquet/reports` | Web view | |
| Staff | Staff Details | `/staff` | Native | |
| Staff | Employee Ledger | `/staff/ledger` | Web view | |
| Staff | Attendance Detail | `/staff/attendance` | Web view | |
| Cash Register | Cash Register | `/cash-register` | Native | |
| Banks | Bank Details | `/banks` | Native | |
| Banks | Bank Statement | `/banks/statement` | Web view | |
| Banks | Bank Summary | `/banks/summary` | Web view | |
| Expenses | Expenses Details | `/expenses` | Native | |
| Expenses | Expense Category Details | `/expenses/categories` | Native | |
| Expenses | Salary Details | `/expenses/salary` | Web view | |
| Other Revenue | Revenue Details | `/other-revenue` | Native | |
| Other Revenue | Revenue Category Details | `/other-revenue/categories` | Native | |
| Utilities | Delete History | `/utilities/delete-history` | Web view | |
| Utilities | System Shortcuts | `/utilities/shortcuts` | Web view | |
| Utilities | Generate Barcode | `/utilities/barcode` | Web view | |
| Utilities | Financial Closing | `/utilities/financial-closing` | Web view | |
| Utilities | View Financial Closing | `/utilities/financial-closing/history` | Web view | |
| Utilities | Audit Detail | `/utilities/audit` | Web view | |
| Settings | General Settings | `/settings` | Web view | |
| Settings | Website | `/settings/website` | Web view | |
| Settings | Online Payments | `/settings/payments` | Web view | |
| Settings | Offline Desktop | `/settings/offline-desktop` | Web view | |
| Settings | Backup | `/settings/backup` | Web view | |
| Settings | Restore | `/settings/restore` | Web view | |
| Settings | User Logins | `/settings/logins` | Web view | |
