/** Customer-facing words. Urdu should be checked by a native reader before launch. */
export const WORDS = {
  en: {
    switch: "اردو", stepFiles: "Add files", stepSettings: "Set up", stepPay: "Pay & print", addMore: "Add more files", paid: "Paid", inQueue: "In queue", printing: "Printing", ready: "Collect", scanPay: "Scan, Pay, Print", cashHint: "Pay when you collect", transferHint: "The shop checks it first", add: "Choose files to print", types: "PDF, Word, Excel, PowerPoint, JPG or PNG", uploading: "Uploading…", shrinking: "Making the file smaller…", preparing: "Preparing…",
    preview: "Preview", remove: "Remove", pages: "pages", page: "page", which: "Pages", all: "All", range: "e.g. 1-3,5", copies: "Copies",
    bw: "Black & white", colour: "Colour", oneSide: "Single side", bothLong: "Double sided", bothShort: "Double (flip short edge)",
    colourChoice: "Colour", sides: "Sides", paperType: "Paper type", plainPaper: "Plain paper", photoPaper: "Photo paper", quality: "Print quality", normal: "Normal", high: "High", shopCanView: "The shop can view your file to check it before printing.", appTitle: "PrintLey for Android", appAbout: "Scan shop codes, send files and follow your prints from your phone.", appGet: "Download for Android",
    paper: "Paper", size: "Size on paper", fit: "Fit to page", actual: "Actual size", total: "Total", howPay: "How will you pay?",
    cash: "Cash at the counter", transfer: "Bank / wallet transfer", place: "Place order", wordNote: "This file was converted to PDF. Fonts or layout can differ, so check the preview before ordering.", checkPreview: "Check the preview", looksGood: "Looks good, print it like this", letShop: "Doesn't look right? Let the shop print it", letShopNote: "The shop will be able to open your original file and print it after you pay.", shopPrints: "The shop will print this file for you.", usePreview: "Print the preview instead", checked: "Preview checked", mustCheck: "Check the preview of your files before ordering.", close: "Close", opening: "Opening the preview…", openFailed: "The preview couldn't be opened.", morePages: "more pages not shown",
    code: "Your collection code", showCode: "Tell this code at the counter.", cancel: "Cancel order", sentRef: "Transaction reference", sent: "I have sent it",
    sendTo: "Send the exact amount to", newOrder: "Print something else", keep: "Keep this page open, or bookmark it, to follow your print.",
    saveQr: "Save QR to phone", contact: "Contact the shop", whatsapp: "WhatsApp", call: "Call", report: "Something went wrong?", reportWhat: "What went wrong? The shop will see this.", reportSend: "Send to the shop", reportWaiting: "The shop has your message:", reportDone: "The shop marked this as sorted out:",
    status: {
      awaiting_payment: "Waiting for payment", verifying_payment: "The shop is checking your payment", awaiting_cash_approval: "Pay cash at the counter",
      queued: "In the print queue", downloading: "Sending to the printer", submitted_to_printer: "Sent to the printer", printing: "Printing",
      completed: "Printed. Collect your pages.", needs_attention: "The shop needs to check the printer", failed: "Printing failed. Please ask at the counter.",
      cancelled: "Cancelled", expired: "This order timed out", refund_due: "Not printed. The shop owes you a refund.", refunded: "Refunded",
    } as Record<string, string>,
  },
  ur: {
    switch: "English", stepFiles: "فائل", stepSettings: "ترتیب", stepPay: "ادائیگی", addMore: "مزید فائل شامل کریں", paid: "ادائیگی", inQueue: "قطار میں", printing: "پرنٹنگ", ready: "وصول کریں", scanPay: "اسکین کریں، ادا کریں، پرنٹ لیں", cashHint: "پرنٹ لیتے وقت ادا کریں", transferHint: "دکان پہلے چیک کرے گی", add: "پرنٹ کے لیے فائل منتخب کریں", types: "PDF، Word، Excel، PowerPoint، JPG یا PNG", uploading: "اپلوڈ ہو رہی ہے…", shrinking: "فائل چھوٹی کی جا رہی ہے…", preparing: "تیار ہو رہی ہے…",
    preview: "دیکھیں", remove: "ہٹائیں", pages: "صفحات", page: "صفحہ", which: "کون سے صفحات", all: "تمام", range: "مثلاً 1-3,5", copies: "کاپیاں",
    bw: "بلیک اینڈ وائٹ", colour: "رنگین", oneSide: "ایک طرف", bothLong: "دونوں طرف", bothShort: "دونوں طرف (چھوٹے کنارے سے)",
    colourChoice: "رنگ", sides: "طرف", paperType: "کاغذ کی قسم", plainPaper: "سادہ کاغذ", photoPaper: "فوٹو پیپر", quality: "پرنٹ کوالٹی", normal: "عام", high: "اعلیٰ", shopCanView: "پرنٹ سے پہلے دکاندار آپ کی فائل دیکھ سکتا ہے۔", appTitle: "اینڈرائیڈ کے لیے PrintLey", appAbout: "دکان کا کوڈ اسکین کریں، فائل بھیجیں اور اپنے پرنٹ فون پر دیکھیں۔", appGet: "اینڈرائیڈ ایپ ڈاؤن لوڈ کریں",
    paper: "کاغذ", size: "کاغذ پر سائز", fit: "صفحے کے مطابق", actual: "اصل سائز", total: "کل رقم", howPay: "ادائیگی کیسے کریں گے؟",
    cash: "کاؤنٹر پر نقد", transfer: "بینک / والٹ ٹرانسفر", place: "آرڈر دیں", wordNote: "یہ فائل PDF میں تبدیل ہوئی ہے۔ فونٹ یا ترتیب بدل سکتی ہے، آرڈر سے پہلے پریویو دیکھیں۔", checkPreview: "پریویو دیکھیں", looksGood: "ٹھیک ہے، ایسے ہی پرنٹ کریں", letShop: "ٹھیک نہیں؟ دکاندار سے پرنٹ کروائیں", letShopNote: "ادائیگی کے بعد دکاندار آپ کی اصل فائل کھول کر پرنٹ کر سکے گا۔", shopPrints: "یہ فائل دکاندار خود پرنٹ کرے گا۔", usePreview: "پریویو والی فائل پرنٹ کریں", checked: "پریویو دیکھ لیا", mustCheck: "آرڈر سے پہلے اپنی فائلوں کا پریویو دیکھیں۔", close: "بند کریں", opening: "پریویو کھل رہا ہے…", openFailed: "پریویو نہیں کھل سکا۔", morePages: "مزید صفحات",
    code: "آپ کا کلیکشن کوڈ", showCode: "یہ کوڈ کاؤنٹر پر بتائیں۔", cancel: "آرڈر منسوخ کریں", sentRef: "ٹرانزیکشن نمبر", sent: "میں نے رقم بھیج دی ہے",
    sendTo: "پوری رقم یہاں بھیجیں", newOrder: "کچھ اور پرنٹ کریں", keep: "اپنا پرنٹ دیکھنے کے لیے یہ صفحہ کھلا رکھیں یا محفوظ کر لیں۔",
    saveQr: "کیو آر فون میں محفوظ کریں", contact: "دکان سے رابطہ", whatsapp: "واٹس ایپ", call: "کال کریں", report: "کوئی مسئلہ ہوا؟", reportWhat: "کیا مسئلہ ہوا؟ دکان یہ پیغام دیکھے گی۔", reportSend: "دکان کو بھیجیں", reportWaiting: "آپ کا پیغام دکان کو مل گیا ہے:", reportDone: "دکان نے اسے حل شدہ لکھا ہے:",
    status: {
      awaiting_payment: "ادائیگی کا انتظار", verifying_payment: "دکان آپ کی ادائیگی چیک کر رہی ہے", awaiting_cash_approval: "کاؤنٹر پر نقد ادا کریں",
      queued: "پرنٹ کی قطار میں", downloading: "پرنٹر کو بھیجا جا رہا ہے", submitted_to_printer: "پرنٹر کو بھیج دیا گیا", printing: "پرنٹ ہو رہا ہے",
      completed: "پرنٹ ہو گیا۔ اپنے صفحات لے لیں۔", needs_attention: "دکان کو پرنٹر چیک کرنا ہے", failed: "پرنٹ نہیں ہو سکا۔ کاؤنٹر پر پوچھیں۔",
      cancelled: "منسوخ", expired: "آرڈر کا وقت ختم ہو گیا", refund_due: "پرنٹ نہیں ہوا۔ دکان آپ کی رقم واپس کرے گی۔", refunded: "رقم واپس ہو گئی",
    } as Record<string, string>,
  },
};
export type Lang = keyof typeof WORDS;
