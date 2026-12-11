/// The two PDFs the app lays out itself: card copies and passport photo sheets.
library;

import 'dart:typed_data';

import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;

/// A CNIC is the ID-1 card size.
const cardWidthMm = 85.6;
const cardHeightMm = 53.98;
const mm = PdfPageFormat.mm;

/// One CNIC copy at real size on A4: front and back side by side on one side of
/// the paper, or [doubleSided] with the front on page 1 and the back on page 2.
/// A [purpose] is written across each card so the copy can't be used elsewhere.
Future<Uint8List> cardCopyPdf(Uint8List front, Uint8List? back, {String purpose = '', bool doubleSided = false, DateTime? date}) {
  final images = [pw.MemoryImage(front), if (back != null) pw.MemoryImage(back)];
  final d = date ?? DateTime.now();
  // The PDF's built-in font has Latin letters only.
  final clean = purpose.replaceAll(RegExp(r'[^\x20-\x7E]'), '').trim();
  final mark = clean.isEmpty ? '' : 'Only for $clean - ${d.day}/${d.month}/${d.year}';

  pw.Widget card(pw.ImageProvider image) => pw.SizedBox(
        width: cardWidthMm * mm,
        height: cardHeightMm * mm,
        child: pw.Stack(fit: pw.StackFit.expand, children: [
          pw.Image(image, fit: pw.BoxFit.cover),
          if (mark.isNotEmpty)
            pw.Center(
              child: pw.Transform.rotate(
                angle: 0.45,
                child: pw.Opacity(
                  opacity: 0.55,
                  child: pw.Container(
                    color: PdfColors.white,
                    padding: const pw.EdgeInsets.symmetric(horizontal: 4, vertical: 2),
                    child: pw.Text(mark, textAlign: pw.TextAlign.center, style: pw.TextStyle(fontSize: 9, fontWeight: pw.FontWeight.bold)),
                  ),
                ),
              ),
            ),
        ]),
      );

  final doc = pw.Document();
  // Both layouts put the cards in the same place, centred, so the two pages
  // line up back to back when printed double sided.
  void page(List<pw.ImageProvider> cards) => doc.addPage(pw.Page(
        pageFormat: PdfPageFormat.a4,
        margin: pw.EdgeInsets.all(12 * mm),
        build: (_) => pw.Column(children: [
          pw.SizedBox(height: 10 * mm),
          pw.Row(mainAxisAlignment: pw.MainAxisAlignment.center, children: [
            for (final (n, image) in cards.indexed) ...[if (n > 0) pw.SizedBox(width: 6 * mm), card(image)],
          ]),
        ]),
      ));

  if (doubleSided) {
    for (final image in images) {
      page([image]);
    }
  } else {
    page(images);
  }
  return doc.save();
}

/// The names the app gives the files it lays out. The shop's CNIC and photo
/// sheet prices are found by them, also when the file is printed another day.
const cardCopyName = 'CNIC copy';
const cardCopyTwoSidedName = 'CNIC 2-sided';
String photoSheetName(int count) => 'Photos x$count';

/// What to tell the server a file is: `cnic`, `photos:8`, or nothing.
String productTag(String name) {
  if (name.startsWith('$cardCopyName ') || name.startsWith('$cardCopyTwoSidedName ')) return 'cnic';
  final photos = RegExp(r'^Photos x(\d{1,3}) ').firstMatch(name);
  return photos == null ? '' : 'photos:${photos.group(1)}';
}

enum PhotoSize {
  passport('35 × 45 mm', 35, 45),
  twoInch('2 × 2 inch', 50.8, 50.8),
  stamp('25 × 30 mm', 25, 30);

  const PhotoSize(this.label, this.width, this.height);
  final String label;
  final double width;
  final double height;
}

const _gapMm = 3.0;
const _marginMm = 8.0;

/// The sheet sizes shops usually price, plus a full page of this size.
List<int> photoCounts(PhotoSize size) {
  final full = photosPerPage(size);
  return [...const [4, 8, 16, 25].where((n) => n < full), full];
}

/// How many of this size fit on one A4 page.
int photosPerPage(PhotoSize size) {
  final across = ((210 - 2 * _marginMm + _gapMm) / (size.width + _gapMm)).floor();
  final down = ((297 - 2 * _marginMm + _gapMm) / (size.height + _gapMm)).floor();
  return across * down;
}

/// One photo repeated at real size, with a thin line to cut along.
Future<Uint8List> passportPdf(Uint8List photo, PhotoSize size, int count) {
  final image = pw.MemoryImage(photo);
  final doc = pw.Document();
  doc.addPage(pw.Page(
    pageFormat: PdfPageFormat.a4,
    margin: pw.EdgeInsets.all(_marginMm * mm),
    build: (_) => pw.Wrap(spacing: _gapMm * mm, runSpacing: _gapMm * mm, children: [
      for (var i = 0; i < count.clamp(1, photosPerPage(size)); i++)
        pw.Container(
          width: size.width * mm,
          height: size.height * mm,
          foregroundDecoration: pw.BoxDecoration(border: pw.Border.all(color: PdfColors.grey500, width: 0.4)),
          child: pw.ClipRect(child: pw.Image(image, fit: pw.BoxFit.cover, width: size.width * mm, height: size.height * mm)),
        ),
    ]),
  ));
  return doc.save();
}
