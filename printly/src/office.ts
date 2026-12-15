/** The Mavin Office apps. Super Admin switches each on for a shop. */
export const OFFICE_APPS: { id: "docs" | "sheets" | "slides" | "pdf"; title: string; about: string; stands: string }[] = [
  { id: "docs", title: "Mavin Docs", about: "Write letters, forms and reports", stands: "Word" },
  { id: "sheets", title: "Mavin Sheets", about: "Tables, sums and charts", stands: "Excel" },
  { id: "slides", title: "Mavin Slides", about: "Presentations", stands: "PowerPoint" },
  { id: "pdf", title: "Mavin PDF", about: "Read, mark up and fill in PDF files", stands: "Acrobat" },
];

/** The apps that are built. An app switched on for a shop but not built yet shows as coming soon. */
export const OFFICE_READY: string[] = ["sheets", "docs", "slides", "pdf"];
