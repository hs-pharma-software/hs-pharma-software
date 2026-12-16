import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';
import 'package:printing/printing.dart';

import 'shelf.dart';

bool isPicture(File file) {
  final p = file.path.toLowerCase();
  return p.endsWith('.jpg') || p.endsWith('.jpeg') || p.endsWith('.png');
}

bool isPdfFile(File file) => file.path.toLowerCase().endsWith('.pdf');

/// A small picture of a PDF's first page, drawn once and kept on this phone, so the next visit is instant.
Future<File?> pdfThumbnail(File pdf) async {
  try {
    final stat = await pdf.stat();
    final folder = await Directory('${(await getTemporaryDirectory()).path}/thumbs').create(recursive: true);
    final key = '${fileName(pdf).hashCode.toUnsigned(32)}-${stat.modified.millisecondsSinceEpoch}-${stat.size}.png';
    final cached = File('${folder.path}/$key');
    if (await cached.exists()) return cached;
    await for (final page in Printing.raster(await pdf.readAsBytes(), pages: [0], dpi: 48)) {
      return await cached.writeAsBytes(await page.toPng(), flush: true);
    }
  } catch (_) {}
  return null;
}

/// A square preview of one file. Pictures are read straight from the phone at thumbnail size; nothing is fetched online.
class FileThumb extends StatelessWidget {
  const FileThumb({super.key, required this.file});
  final File file;

  @override
  Widget build(BuildContext context) {
    final icon = Center(child: Icon(isPdfFile(file) ? Icons.picture_as_pdf_outlined : Icons.description_outlined, size: 40, color: Theme.of(context).colorScheme.primary));
    if (isPicture(file)) {
      return Image.file(file, fit: BoxFit.cover, cacheWidth: 360, gaplessPlayback: true, errorBuilder: (_, _, _) => icon);
    }
    if (isPdfFile(file)) {
      return FutureBuilder<File?>(
        future: pdfThumbnail(file),
        builder: (_, snap) {
          final thumb = snap.data;
          if (thumb != null) return Image.file(thumb, fit: BoxFit.cover, alignment: Alignment.topCenter, cacheWidth: 360, gaplessPlayback: true);
          return snap.connectionState == ConnectionState.done ? icon : const Center(child: SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2)));
        },
      );
    }
    return icon;
  }
}
