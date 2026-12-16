import 'dart:io';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:image/image.dart' as img;
import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';
import 'package:printing/printing.dart';
import 'package:share_plus/share_plus.dart';

import 'main.dart';
import 'shelf.dart';
import 'words.dart';

/// The tallest picture the phone can be trusted to open.
const _longImageMax = 16000;

Uint8List _toJpg(Uint8List png) => img.encodeJpg(img.decodeImage(png)!, quality: 88);

/// All the pages one under the other, on white, as a single JPG.
Uint8List stitchLong(List<Uint8List> pages) {
  final images = [for (final p in pages) img.decodeImage(p)!];
  var width = math.min(images.map((i) => i.width).reduce(math.max), 1600);
  double heightAt(int w) => images.fold<double>(0, (sum, i) => sum + i.height * w / i.width);
  while (heightAt(width) > _longImageMax && width > 600) {
    width -= 100;
  }
  final scaled = [for (final i in images) i.width == width ? i : img.copyResize(i, width: width, interpolation: img.Interpolation.average)];
  final canvas = img.Image(width: width, height: scaled.fold<int>(0, (sum, i) => sum + i.height));
  img.fill(canvas, color: img.ColorRgb8(255, 255, 255));
  var y = 0;
  for (final i in scaled) {
    img.compositeImage(canvas, i, dstY: y);
    y += i.height;
  }
  return img.encodeJpg(canvas, quality: 88);
}

/// A PDF's pages as JPG pictures.
Future<List<Uint8List>> pdfPagesAsJpg(File pdf) async {
  final out = <Uint8List>[];
  await for (final page in Printing.raster(await pdf.readAsBytes(), dpi: 130)) {
    out.add(await compute(_toJpg, await page.toPng()));
  }
  return out;
}

String _base(File file) => fileName(file).replaceFirst(RegExp(r'\.[^.]+$'), '');

/// Share a file as it is, or as pictures: a JPG for each page, or one long picture of them all.
/// [pages] are the JPG pages of a scan, when the file came from one.
Future<void> shareAs(BuildContext context, File file, {List<Uint8List>? pages}) async {
  if (!file.path.toLowerCase().endsWith('.pdf')) {
    await SharePlus.instance.share(ShareParams(files: [XFile(file.path)]));
    return;
  }
  final choice = await showModalBottomSheet<String>(
    context: context,
    showDragHandle: true,
    builder: (sheet) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(t('Share as'), style: Theme.of(context).textTheme.titleLarge),
          Text(fileName(file)),
          const SizedBox(height: 8),
          for (final (value, icon, title, detail) in const [
            ('pdf', Icons.picture_as_pdf_outlined, 'PDF', 'One file, all pages'),
            ('jpg', Icons.photo_library_outlined, 'JPG pictures', 'One picture for each page'),
            ('long', Icons.view_day_outlined, 'Long image', 'All pages one under the other in one picture'),
          ])
            Card(
              child: ListTile(leading: IconChip(icon), title: Text(t(title)), subtitle: Text(t(detail)), onTap: () => Navigator.of(sheet).pop(value)),
            ),
        ]),
      ),
    ),
  );
  if (choice == null || !context.mounted) return;
  if (choice == 'pdf') {
    await SharePlus.instance.share(ShareParams(files: [XFile(file.path)]));
    return;
  }
  final messenger = ScaffoldMessenger.of(context);
  messenger.showSnackBar(SnackBar(content: Text(t('Getting your pictures ready…')), duration: const Duration(seconds: 30)));
  try {
    final jpgs = pages ?? await pdfPagesAsJpg(file);
    if (jpgs.isEmpty) throw StateError('no pages');
    final dir = (await getTemporaryDirectory()).path;
    final base = _base(file);
    final files = <XFile>[];
    if (choice == 'long') {
      final path = '$dir/$base long.jpg';
      await File(path).writeAsBytes(jpgs.length == 1 ? jpgs.first : await compute(stitchLong, jpgs), flush: true);
      files.add(XFile(path));
    } else {
      for (final (n, bytes) in jpgs.indexed) {
        final path = '$dir/$base${jpgs.length > 1 ? ' ${n + 1}' : ''}.jpg';
        await File(path).writeAsBytes(bytes, flush: true);
        files.add(XFile(path));
      }
    }
    messenger.hideCurrentSnackBar();
    await SharePlus.instance.share(ShareParams(files: files));
  } catch (_) {
    messenger.hideCurrentSnackBar();
    messenger.showSnackBar(SnackBar(content: Text(t('That did not work. Please try again.'))));
  }
}
