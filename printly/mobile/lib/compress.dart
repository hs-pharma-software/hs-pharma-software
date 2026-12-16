import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:image/image.dart' as img;
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

/// A PDF up to the server's big-PDF limit is sent as it is; only a bigger one is made smaller.
const compressAbove = 120 * 1024 * 1024;

/// How hard to squeeze, gentlest first: picture sharpness in dots per inch and JPG quality.
/// 200 dpi is still crisp on an A4 sheet; the later steps only run when the file is still too big.
const _steps = [(200, 80), (150, 70), (110, 60)];

Uint8List _jpg((Uint8List, int) job) => img.encodeJpg(img.decodeImage(job.$1)!, quality: job.$2);

/// The same pages as pictures at a lower sharpness, each kept at its own paper size, so what the shop prints keeps its shape.
/// Stops at the first step whose result fits [target]; otherwise gives back the smallest one it made.
/// Returns null when nothing smaller could be made (the original is then sent as it is).
Future<Uint8List?> compressPdf(Uint8List original, {required int target, void Function(int page)? onPage}) async {
  Uint8List? best;
  for (final (dpi, quality) in _steps) {
    final doc = pw.Document(compress: true);
    var pageNo = 0;
    await for (final page in Printing.raster(original, dpi: dpi.toDouble())) {
      final jpg = await compute(_jpg, (await page.toPng(), quality));
      final width = page.width * 72 / dpi, height = page.height * 72 / dpi;
      final image = pw.MemoryImage(jpg);
      doc.addPage(pw.Page(pageFormat: PdfPageFormat(width, height), margin: pw.EdgeInsets.zero, build: (_) => pw.Image(image, fit: pw.BoxFit.fill)));
      onPage?.call(++pageNo);
    }
    if (pageNo == 0) return null;
    final made = await doc.save();
    if (best == null || made.length < best.length) best = made;
    if (made.length <= target) break;
  }
  return best != null && best.length < original.length ? best : null;
}

int megabytes(int bytes) => math.max(1, (bytes / 1048576).round());
