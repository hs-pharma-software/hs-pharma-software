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

/// The PrintLey wordmark picture put at the foot of every sheet the app lays out.
/// Null for a premium or paying customer (and when it could not be loaded).
Uint8List? printLogo;

/// The logo as a small strip at the bottom centre of a page, or nothing.
/// [room] is the free height (mm) below the content, when the content is centred.
pw.Widget printFooter({double? room, bool brand = true}) {
  final bytes = printLogo;
  if (!brand || bytes == null) return pw.SizedBox();
  final high = room == null ? 5.0 : math.min(5.0, room - 1.5);
  if (high < 2.5) return pw.SizedBox();
  final image = pw.MemoryImage(bytes);
  return pw.Align(
    alignment: pw.Alignment.bottomCenter,
    child: pw.Padding(
      padding: const pw.EdgeInsets.only(bottom: 1.5 * mm),
      child: pw.Container(
        color: const PdfColor(1, 1, 1, 0.85),
        padding: const pw.EdgeInsets.symmetric(horizontal: 1.5 * mm, vertical: 0.5 * mm),
        child: pw.Image(image, height: high * mm),
      ),
    ),
  );
}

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
        pageTheme: pw.PageTheme(pageFormat: PdfPageFormat.a4, margin: pw.EdgeInsets.all(12 * mm), buildForeground: (_) => printFooter()),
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
String photoSheetName(int count, [PhotoPaper paper = PhotoPaper.a4]) => paper == PhotoPaper.a4 ? 'Photos x$count' : 'Photos x$count ${paper.label.replaceAll(' ', '').replaceAll('×', 'x').replaceAll('inch', 'in')}';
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

const _marginMm = 8.0;

/// The paper a sheet of photos is printed on.
enum PhotoPaper {
  a4('A4', 210, 297, 8, 3),
  p4x6('4 × 6 inch', 101.6, 152.4, 3, 2),
  p5x7('5 × 7 inch', 127, 177.8, 4, 2);

  const PhotoPaper(this.label, this.width, this.height, this.marginMm, this.gapMm);
  final String label;

  /// Upright, in millimetres.
  final double width;
  final double height;
  final double marginMm;
  final double gapMm;
}

/// How [count] photos sit on a sheet: the paper turned or not, in rows and columns.
class PhotoSheet {
  const PhotoSheet(this.paper, this.size, this.landscape, this.cols, this.rows, this.count);
  final PhotoPaper paper;
  final PhotoSize size;
  final bool landscape;
  final int cols;
  final int rows;

  /// Photos actually placed (never more than fit).
  final int count;

  double get paperWidth => landscape ? paper.height : paper.width;
  double get paperHeight => landscape ? paper.width : paper.height;
}

int _fit(double room, double piece, PhotoPaper paper) => ((room - 2 * paper.marginMm + paper.gapMm) / (piece + paper.gapMm)).floor();

/// The most photos of this size one sheet of this paper holds, whichever way round it is held.
int photosPerPage(PhotoSize size, [PhotoPaper paper = PhotoPaper.a4]) {
  final upright = _fit(paper.width, size.width, paper) * _fit(paper.height, size.height, paper);
  // A4 stays upright, as shops price it; the small papers may be turned to fit more.
  if (paper == PhotoPaper.a4) return upright;
  final turned = _fit(paper.height, size.width, paper) * _fit(paper.width, size.height, paper);
  return upright > turned ? upright : turned;
}

/// Rows and columns for [count] photos: the fewest empty places, then the squarest block.
PhotoSheet photoSheet(PhotoPaper paper, PhotoSize size, int count) {
  final most = photosPerPage(size, paper);
  final wanted = count.clamp(1, most < 1 ? 1 : most);
  PhotoSheet? best;
  for (final landscape in paper == PhotoPaper.a4 ? const [false] : const [false, true]) {
    final w = landscape ? paper.height : paper.width, h = landscape ? paper.width : paper.height;
    final across = _fit(w, size.width, paper), down = _fit(h, size.height, paper);
    for (var rows = 1; rows <= down; rows++) {
      final cols = (wanted / rows).ceil();
      if (cols > across) continue;
      final candidate = PhotoSheet(paper, size, landscape, cols, rows, wanted);
      if (best == null) {
        best = candidate;
        continue;
      }
      final slots = cols * rows, bestSlots = best.cols * best.rows;
      if (slots < bestSlots || (slots == bestSlots && (cols - rows).abs() < (best.cols - best.rows).abs())) best = candidate;
    }
  }
  return best ?? PhotoSheet(paper, size, false, 1, 1, 1);
}

/// The sheet sizes shops usually price, plus a full page of this size.
List<int> photoCounts(PhotoSize size, [PhotoPaper paper = PhotoPaper.a4]) {
  final full = photosPerPage(size, paper);
  return [...const [2, 4, 6, 8, 12, 16, 25].where((n) => n < full && (paper != PhotoPaper.a4 || const [4, 8, 16, 25].contains(n))), full];
}

/// One photo repeated at real size, with a thin line to cut along, laid out in rows and columns.
Future<Uint8List> passportPdf(Uint8List photo, PhotoSize size, int count, {PhotoPaper paper = PhotoPaper.a4}) {
  final image = pw.MemoryImage(photo);
  final sheet = photoSheet(paper, size, count);
  final doc = pw.Document();
  final format = PdfPageFormat(sheet.paperWidth * mm, sheet.paperHeight * mm);
  var placed = 0;
  final used = sheet.rows * size.height + (sheet.rows - 1) * paper.gapMm;
  final room = paper == PhotoPaper.a4 ? sheet.paperHeight - paper.marginMm - used : (sheet.paperHeight - used) / 2;
  doc.addPage(pw.Page(
    pageTheme: pw.PageTheme(pageFormat: format, margin: pw.EdgeInsets.all(paper.marginMm * mm), buildForeground: (_) => printFooter(room: room)),
    build: (_) => pw.Align(
      alignment: paper == PhotoPaper.a4 ? pw.Alignment.topLeft : pw.Alignment.center,
      child: pw.Column(mainAxisSize: pw.MainAxisSize.min, children: [
        for (var r = 0; r < sheet.rows; r++) ...[
          if (r > 0) pw.SizedBox(height: paper.gapMm * mm),
          pw.Row(mainAxisSize: pw.MainAxisSize.min, children: [
            for (var c = 0; c < sheet.cols && placed < sheet.count; c++) ...[
              if (c > 0) pw.SizedBox(width: paper.gapMm * mm),
              () {
                placed++;
                return pw.Container(
                  width: size.width * mm,
                  height: size.height * mm,
                  foregroundDecoration: pw.BoxDecoration(border: pw.Border.all(color: PdfColors.grey500, width: 0.4)),
                  child: pw.ClipRect(child: pw.Image(image, fit: pw.BoxFit.cover, width: size.width * mm, height: size.height * mm)),
                );
              }(),
            ],
          ]),
        ],
      ]),
    ),
  ));
  return doc.save();
}

/// Scanned pages: each on a whole A4 sheet, so a copy comes out the size of the original.
Future<Uint8List> scanPdf(List<Uint8List> pages, {bool brand = true}) => _picturePages(pages, 0, brand);

/// One picture to a page, as large as it fits, the page turned to suit it.
Future<Uint8List> picturesPdf(List<Uint8List> pictures) => _picturePages(pictures, _marginMm, true);

Future<Uint8List> _picturePages(List<Uint8List> pictures, double marginMm, bool brand) {
  final doc = pw.Document();
  for (final bytes in pictures) {
    final image = pw.MemoryImage(bytes);
    final wide = (image.width ?? 0) > (image.height ?? 0);
    doc.addPage(pw.Page(
      pageTheme: pw.PageTheme(pageFormat: wide ? PdfPageFormat.a4.landscape : PdfPageFormat.a4, margin: pw.EdgeInsets.all(marginMm * mm), buildForeground: (_) => printFooter(brand: brand)),
      build: (_) => pw.Center(child: pw.Image(image, fit: pw.BoxFit.contain)),
    ));
  }
  return doc.save();
}
