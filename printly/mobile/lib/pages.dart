/// The two PDFs the app lays out itself: card copies and passport photo sheets.
library;

import 'dart:math' as math;
import 'dart:typed_data';

import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;

/// A CNIC is the ID-1 card size.
const cardWidthMm = 85.6;
const cardHeightMm = 53.98;
const mm = PdfPageFormat.mm;

/// One CNIC: its front, its back (optional when printing on one side), and how many copies of it.
class CardSet {
  CardSet(this.front, [this.back, this.copies = 1]);
  Uint8List front;
  Uint8List? back;
  int copies;
}

/// Most card copies on one sheet: one side of the paper, or both.
int cardCopyMax(bool doubleSided) => doubleSided ? 8 : 4;

/// CNIC copies at real size on one A4 sheet. Front and back side by side, one
/// row per copy; or [doubleSided], with the fronts on page 1 and their backs in
/// the same places on page 2. A sheet can hold several different CNICs.
/// A [purpose] is written across each card so the copy can't be used elsewhere.
Future<Uint8List> cardSheetPdf(List<CardSet> sets, {String purpose = '', bool doubleSided = false, DateTime? date}) {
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
  // Every page puts its cards in the same places, centred, so the two pages
  // line up back to back when printed double sided.
  void page(List<List<pw.ImageProvider>> rows) => doc.addPage(pw.Page(
        pageFormat: PdfPageFormat.a4,
        margin: pw.EdgeInsets.all(12 * mm),
        build: (_) => pw.Column(children: [
          pw.SizedBox(height: 10 * mm),
          for (final (r, cards) in rows.indexed) ...[
            if (r > 0) pw.SizedBox(height: 6 * mm),
            pw.Row(mainAxisAlignment: pw.MainAxisAlignment.center, children: [
              for (final (n, image) in cards.indexed) ...[if (n > 0) pw.SizedBox(width: 6 * mm), card(image)],
            ]),
          ],
        ]),
      ));

  // Each CNIC's pictures are made once and used for all its copies.
  final made = [for (final s in sets) (front: pw.MemoryImage(s.front), back: s.back == null ? null : pw.MemoryImage(s.back!), copies: s.copies.clamp(1, cardCopyMax(doubleSided)))];
  final limit = cardCopyMax(doubleSided);
  if (doubleSided) {
    final fronts = <pw.ImageProvider>[], backs = <pw.ImageProvider>[];
    for (final m in made) {
      for (var i = 0; i < m.copies && fronts.length < limit; i++) {
        fronts.add(m.front);
        backs.add(m.back ?? m.front);
      }
    }
    for (final side in [fronts, backs]) {
      page([for (var at = 0; at < side.length; at += 2) side.sublist(at, math.min(at + 2, side.length))]);
    }
  } else {
    final rows = <List<pw.ImageProvider>>[];
    for (final m in made) {
      for (var i = 0; i < m.copies && rows.length < limit; i++) {
        rows.add([m.front, if (m.back != null) m.back!]);
      }
    }
    page(rows);
  }
  return doc.save();
}

/// One CNIC, front and back, copied [copies] times.
Future<Uint8List> cardCopyPdf(Uint8List front, Uint8List? back, {String purpose = '', bool doubleSided = false, int copies = 1, DateTime? date}) =>
    cardSheetPdf([CardSet(front, back, copies)], purpose: purpose, doubleSided: doubleSided, date: date);

/// The copies offered on one sheet: one side of the paper, or both.
List<int> cardCopyCounts(bool doubleSided) => doubleSided ? const [2, 4, 6, 8] : const [1, 2, 3, 4];

/// The names the app gives the files it lays out. The shop's CNIC and photo
/// sheet prices are found by them, also when the file is printed another day.
const cardCopyName = 'CNIC copy';
const cardCopyTwoSidedName = 'CNIC 2-sided';
String photoSheetName(int count) => 'Photos x$count';
String cardCopyFileName(bool doubleSided, int copies) => '${doubleSided ? cardCopyTwoSidedName : cardCopyName}${copies > 1 ? ' x$copies' : ''}';

/// What to tell the server a file is: `cnic`, `cnic:4`, `photos:8`, or nothing.
String productTag(String name) {
  final card = RegExp('^(?:$cardCopyName|$cardCopyTwoSidedName)(?: x([1-8]))? ').firstMatch(name);
  if (card != null) return card.group(1) == null ? 'cnic' : 'cnic:${card.group(1)}';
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

/// Scanned pages: each on a whole A4 sheet, so a copy comes out the size of the original.
Future<Uint8List> scanPdf(List<Uint8List> pages) => _picturePages(pages, 0);

/// One picture to a page, as large as it fits, the page turned to suit it.
Future<Uint8List> picturesPdf(List<Uint8List> pictures) => _picturePages(pictures, _marginMm);

Future<Uint8List> _picturePages(List<Uint8List> pictures, double marginMm) {
  final doc = pw.Document();
  for (final bytes in pictures) {
    final image = pw.MemoryImage(bytes);
    final wide = (image.width ?? 0) > (image.height ?? 0);
    doc.addPage(pw.Page(
      pageFormat: wide ? PdfPageFormat.a4.landscape : PdfPageFormat.a4,
      margin: pw.EdgeInsets.all(marginMm * mm),
      build: (_) => pw.Center(child: pw.Image(image, fit: pw.BoxFit.contain)),
    ));
  }
  return doc.save();
}
