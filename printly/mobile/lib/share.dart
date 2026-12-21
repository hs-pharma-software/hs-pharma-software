import 'dart:io';
import 'dart:math' as math;

import 'package:file_picker/file_picker.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:gal/gal.dart';
import 'package:image/image.dart' as img;
import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';
import 'package:printing/printing.dart';
import 'package:share_plus/share_plus.dart';

import 'api.dart';
import 'main.dart';
import 'pages.dart';
import 'pdftools.dart';
import 'shelf.dart';
import 'store.dart';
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
Future<List<Uint8List>> pdfPagesAsJpg(File pdf) => pdfPagesStream(pdf).toList();

/// The same, one page at a time as each is ready.
Stream<Uint8List> pdfPagesStream(File pdf) async* {
  await for (final page in Printing.raster(await pdf.readAsBytes(), dpi: 130)) {
    yield await compute(_toJpg, await page.toPng());
  }
}

/// The PrintLey wordmark centred at the bottom of a page, on a soft white strip so it reads on any picture.
/// Runs off the screen's thread: the job is the page and the logo, both as picture bytes.
Uint8List stampLogo((Uint8List, Uint8List) job) {
  final (page, logoBytes) = job;
  final photo = img.decodeImage(page)!.convert(format: img.Format.uint8, numChannels: 3);
  final logo = img.decodeImage(logoBytes)!;
  final width = math.max(90, (photo.width * 0.2).round());
  final mark = img.copyResize(logo, width: width, interpolation: img.Interpolation.average);
  final pad = math.max(4, (width * 0.08).round());
  final margin = math.max(6, (photo.height * 0.012).round());
  final x = (photo.width - mark.width) ~/ 2;
  final y = photo.height - mark.height - margin - pad;
  img.fillRect(photo, x1: x - pad, y1: y - pad ~/ 2, x2: x + mark.width + pad, y2: y + mark.height + pad ~/ 2, color: img.ColorRgba8(255, 255, 255, 215), radius: pad);
  img.compositeImage(photo, mark, dstX: x, dstY: y);
  return img.encodeJpg(photo, quality: 90);
}

String _base(File file) => fileName(file).replaceFirst(RegExp(r'\.[^.]+$'), '');

Future<List<Uint8List>> _stamped(List<Uint8List> pages) async {
  final logo = (await rootBundle.load('assets/wordmark.png')).buffer.asUint8List();
  return [for (final p in pages) await compute(stampLogo, (p, logo))];
}

/// Share a file as it is, or as pictures: a JPG for each page, or one long picture of them all.
/// It can also be kept on the phone: a PDF, or the pages as pictures in the gallery.
/// [pages] are the JPG pages of a scan, when the file came from one.
/// For a customer who has not paid yet, every PDF and picture that leaves the app carries a small PrintLey logo at the bottom of each page.
Future<void> shareAs(BuildContext context, Api api, Store store, File file, {List<Uint8List>? pages}) async {
  final isPdf = file.path.toLowerCase().endsWith('.pdf');
  if (!isPdf) {
    await SharePlus.instance.share(ShareParams(files: [XFile(file.path)]));
    return;
  }
  final choice = await showModalBottomSheet<String>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (sheet) => SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(t('Share as'), style: Theme.of(context).textTheme.titleLarge),
          Text(fileName(file)),
          const SizedBox(height: 8),
          for (final (value, icon, title, detail) in const [
            ('pdf', Icons.picture_as_pdf_rounded, 'PDF', 'One file, all pages'),
            ('jpg', Icons.photo_library_rounded, 'JPG pictures', 'One picture for each page'),
            ('long', Icons.view_day_rounded, 'Long image', 'All pages one under the other in one picture'),
            ('save-pdf', Icons.save_alt_rounded, 'Save as PDF', 'Keep a PDF on this phone'),
            ('save-image', Icons.download_rounded, 'Save as image', 'Put the pages in your gallery'),
          ])
            Card(
              child: ListTile(leading: IconChip(icon), title: Text(t(title)), subtitle: Text(t(detail)), onTap: () => Navigator.of(sheet).pop(value)),
            ),
        ]),
      ),
    ),
  );
  if (choice == null || !context.mounted) return;
  final messenger = ScaffoldMessenger.of(context);
  void say(String text, {int seconds = 4}) {
    messenger.hideCurrentSnackBar();
    messenger.showSnackBar(SnackBar(content: Text(t(text)), duration: Duration(seconds: seconds)));
  }

  say('Getting your pictures ready…', seconds: 60);
  try {
    final premium = await isPaidCustomer(api, store);
    final base = _base(file);

    // A paying customer's PDF goes as it is; otherwise the pages get the logo and go into a new PDF.
    Future<Uint8List> pdfBytes() async {
      if (premium) return file.readAsBytes();
      return scanPdf(await _stamped(pages ?? await pdfPagesAsJpg(file)), brand: false);
    }

    Future<List<Uint8List>> pictures() async {
      final jpgs = pages ?? await pdfPagesAsJpg(file);
      if (jpgs.isEmpty) throw StateError('no pages');
      return premium ? jpgs : await _stamped(jpgs);
    }

    if (choice == 'save-pdf') {
      final saved = await FilePicker.saveFile(fileName: '$base.pdf', bytes: await pdfBytes(), mimeType: 'application/pdf', dialogTitle: t('Save as PDF'));
      say(saved == null ? 'Not saved.' : 'Saved to your phone.');
      return;
    }
    if (choice == 'save-image') {
      final jpgs = await pictures();
      if (!await Gal.hasPermission()) await Gal.requestPermission();
      for (final (n, bytes) in jpgs.indexed) {
        await Gal.putImageBytes(bytes, name: '$base${jpgs.length > 1 ? ' ${n + 1}' : ''}');
      }
      say('Saved to your gallery.');
      return;
    }

    final dir = (await getTemporaryDirectory()).path;
    final files = <XFile>[];
    if (choice == 'pdf') {
      if (premium) {
        files.add(XFile(file.path));
      } else {
        final path = '$dir/$base.pdf';
        await File(path).writeAsBytes(await pdfBytes(), flush: true);
        files.add(XFile(path));
      }
    } else if (choice == 'long') {
      final jpgs = await pictures();
      final path = '$dir/$base long.jpg';
      await File(path).writeAsBytes(jpgs.length == 1 ? jpgs.first : await compute(stitchLong, jpgs), flush: true);
      files.add(XFile(path));
    } else {
      final jpgs = await pictures();
      for (final (n, bytes) in jpgs.indexed) {
        final path = '$dir/$base${jpgs.length > 1 ? ' ${n + 1}' : ''}.jpg';
        await File(path).writeAsBytes(bytes, flush: true);
        files.add(XFile(path));
      }
    }
    messenger.hideCurrentSnackBar();
    await SharePlus.instance.share(ShareParams(files: files));
  } catch (_) {
    say('That did not work. Please try again.');
  }
}
