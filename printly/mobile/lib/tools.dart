import 'dart:io';

import 'package:flutter/services.dart';
import 'package:google_mlkit_document_scanner/google_mlkit_document_scanner.dart';
import 'package:google_mlkit_text_recognition/google_mlkit_text_recognition.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:share_plus/share_plus.dart';

import 'api.dart';
import 'files.dart';
import 'main.dart';
import 'pages.dart';
import 'shelf.dart';
import 'store.dart';
import 'words.dart';

/// Google's on-device scanner: finds the page edges, crops, filters, many pages.
Future<DocumentScanningResult?> _scanner(BuildContext context, DocumentFormat format, int pages) async {
  final scanner = DocumentScanner(options: DocumentScannerOptions(documentFormats: {format}, pageLimit: pages, isGalleryImport: true));
  try {
    return await scanner.scanDocument();
  } on PlatformException catch (e) {
    // Backing out of the scanner is not a fault.
    if (context.mounted && !'${e.message}'.toLowerCase().contains('cancel')) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t('The scanner could not open. It needs Google Play services.'))));
    }
    return null;
  } finally {
    await scanner.close();
  }
}

File _local(String uri) => uri.startsWith('file:') ? File.fromUri(Uri.parse(uri)) : File(uri);

/// Scan pages to a PDF, keep it on the phone, and offer to print it.
Future<void> scanDocument(BuildContext context, Api api, Store store, Shelf shelf) async {
  final result = await _scanner(context, DocumentFormat.pdf, 20);
  final pdf = result?.pdf;
  if (pdf == null || !context.mounted) return;
  final bytes = await _local(pdf.uri).readAsBytes();
  if (!context.mounted) return;
  await _finish(context, api, store, shelf, '${stamp('Scan')}.pdf', bytes);
}

Future<void> _finish(BuildContext context, Api api, Store store, Shelf shelf, String name, Uint8List bytes) async {
  final file = await shelf.add(name, bytes);
  if (!context.mounted) return;
  await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ReadyScreen(api: api, store: store, file: file)));
}

class ReadyScreen extends StatelessWidget {
  const ReadyScreen({super.key, required this.api, required this.store, required this.file});
  final Api api;
  final Store store;
  final File file;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(t('Ready'))),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          const SizedBox(height: 32),
          const Center(child: IconChip(Icons.picture_as_pdf_outlined, size: 84)),
          const SizedBox(height: 16),
          Text(fileName(file), textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleLarge),
          Text(t('Saved to your files'), textAlign: TextAlign.center),
          const SizedBox(height: 32),
          FilledButton.icon(onPressed: () => printSheet(context, api, store, file), icon: const Icon(Icons.print_outlined), label: Text(t('Print'))),
          const SizedBox(height: 12),
          OutlinedButton.icon(onPressed: () => shareFile(file), icon: const Icon(Icons.share_outlined), label: Text(t('Share'))),
        ]),
      );
}

/// Both sides of a CNIC on one page, at real size.
class CardCopyScreen extends StatefulWidget {
  const CardCopyScreen({super.key, required this.api, required this.store, required this.shelf});
  final Api api;
  final Store store;
  final Shelf shelf;

  @override
  State<CardCopyScreen> createState() => _CardCopyScreenState();
}

class _CardCopyScreenState extends State<CardCopyScreen> {
  Uint8List? _front;
  Uint8List? _back;
  final _purpose = TextEditingController();
  int _sets = 1;
  bool _busy = false;

  Future<void> _capture(bool front) async {
    final result = await _scanner(context, DocumentFormat.jpeg, 1);
    final path = result?.images?.firstOrNull;
    if (path == null) return;
    final bytes = await _local(path).readAsBytes();
    if (mounted) setState(() => front ? _front = bytes : _back = bytes);
  }

  Future<void> _make() async {
    setState(() => _busy = true);
    final bytes = await cardCopyPdf(_front!, _back, purpose: _purpose.text, sets: _sets);
    if (!mounted) return;
    setState(() => _busy = false);
    await _finish(context, widget.api, widget.store, widget.shelf, '${stamp('CNIC copy')}.pdf', bytes);
  }

  Widget _slot(String label, Uint8List? image, VoidCallback tap) => Card(
        child: InkWell(
          onTap: tap,
          child: AspectRatio(
            aspectRatio: cardWidthMm / cardHeightMm,
            child: image == null
                ? Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                    const IconChip(Icons.add_a_photo_outlined),
                    const SizedBox(height: 8),
                    Text(t(label), style: const TextStyle(fontWeight: FontWeight.w700)),
                    Text(t('Tap to scan'), style: Theme.of(context).textTheme.bodySmall),
                  ])
                : Image.memory(image, fit: BoxFit.cover, semanticLabel: t(label)),
          ),
        ),
      );

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(t('CNIC copy'))),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          _slot('Front of card', _front, () => _capture(true)),
          _slot('Back of card', _back, () => _capture(false)),
          const SizedBox(height: 8),
          TextField(
            controller: _purpose,
            maxLength: 40,
            textDirection: TextDirection.ltr,
            // The PDF can only draw English letters.
            inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[ -~]'))],
            decoration: InputDecoration(
              labelText: t('Purpose (in English)'),
              hintText: 'SIM, bank account, admission',
              helperText: t('It is printed across the card so the copy can’t be reused.'),
              helperMaxLines: 3,
              border: const OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 8),
          Text(t('Copies on one page')),
          Wrap(spacing: 8, children: [for (var n = 1; n <= 4; n++) ChoiceChip(label: Text('$n'), selected: _sets == n, onSelected: (_) => setState(() => _sets = n))]),
          const SizedBox(height: 12),
          FilledButton.icon(onPressed: _front == null || _busy ? null : _make, icon: const Icon(Icons.check), label: Text(t('Make PDF'))),
          const SizedBox(height: 8),
          Text(t('Prints at the real card size when the shop prints at 100%.'), textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodySmall),
        ]),
      );
}

class PassportScreen extends StatefulWidget {
  const PassportScreen({super.key, required this.api, required this.store, required this.shelf});
  final Api api;
  final Store store;
  final Shelf shelf;

  @override
  State<PassportScreen> createState() => _PassportScreenState();
}

class _PassportScreenState extends State<PassportScreen> {
  Uint8List? _photo;
  PhotoSize _size = PhotoSize.passport;
  int _count = 8;
  bool _busy = false;

  Future<void> _pick(ImageSource source) async {
    try {
      final picked = await ImagePicker().pickImage(source: source, maxWidth: 1600, maxHeight: 1600, imageQuality: 92);
      if (picked == null) return;
      final bytes = await picked.readAsBytes();
      if (mounted) setState(() => _photo = bytes);
    } catch (_) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t('That did not work. Please try again.'))));
    }
  }

  Future<void> _make() async {
    setState(() => _busy = true);
    final bytes = await passportPdf(_photo!, _size, _count);
    if (!mounted) return;
    setState(() => _busy = false);
    await _finish(context, widget.api, widget.store, widget.shelf, '${stamp('Photos')}.pdf', bytes);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(t('Passport photos'))),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          Center(
            child: Container(
              width: 180,
              height: 180 * _size.height / _size.width,
              clipBehavior: Clip.antiAlias,
              decoration: BoxDecoration(borderRadius: BorderRadius.circular(16), border: Border.all(color: Theme.of(context).colorScheme.primary, width: 2)),
              child: _photo == null ? const Center(child: IconChip(Icons.portrait_outlined, size: 72)) : Image.memory(_photo!, fit: BoxFit.cover),
            ),
          ),
          const SizedBox(height: 8),
          Text(t('Use a photo with a plain, light background.'), textAlign: TextAlign.center),
          const SizedBox(height: 12),
          Row(children: [
            Expanded(child: OutlinedButton.icon(onPressed: () => _pick(ImageSource.camera), icon: const Icon(Icons.photo_camera_outlined), label: Text(t('Take photo')))),
            const SizedBox(width: 8),
            Expanded(child: OutlinedButton.icon(onPressed: () => _pick(ImageSource.gallery), icon: const Icon(Icons.photo_library_outlined), label: Text(t('From gallery')))),
          ]),
          const SizedBox(height: 16),
          Text(t('Photo size')),
          Wrap(spacing: 8, children: [for (final s in PhotoSize.values) ChoiceChip(label: Text(s.label), selected: _size == s, onSelected: (_) => setState(() => _size = s))]),
          const SizedBox(height: 8),
          Text(t('Number of photos')),
          Wrap(spacing: 8, children: [
            for (final n in [...[4, 8, 16].where((n) => n < photosPerPage(_size)), photosPerPage(_size)])
              ChoiceChip(label: Text('$n'), selected: _count.clamp(1, photosPerPage(_size)) == n, onSelected: (_) => setState(() => _count = n)),
          ]),
          const SizedBox(height: 16),
          FilledButton.icon(onPressed: _photo == null || _busy ? null : _make, icon: const Icon(Icons.check), label: Text(t('Make PDF'))),
        ]),
      );
}

/// Reads the words in a photo, on the phone itself.
class ExtractTextScreen extends StatefulWidget {
  const ExtractTextScreen({super.key});

  @override
  State<ExtractTextScreen> createState() => _ExtractTextScreenState();
}

class _ExtractTextScreenState extends State<ExtractTextScreen> {
  String _text = '';
  String _message = '';
  bool _busy = false;

  Future<void> _read(ImageSource source) async {
    final reader = TextRecognizer(script: TextRecognitionScript.latin);
    try {
      final picked = await ImagePicker().pickImage(source: source);
      if (picked == null) return;
      setState(() => _busy = true);
      final found = (await reader.processImage(InputImage.fromFilePath(picked.path))).text;
      _text = found;
      _message = found.isEmpty ? t('No text found in that photo.') : '';
    } catch (_) {
      _message = t('That did not work. Please try again.');
    } finally {
      await reader.close();
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(t('Extract text'))),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          Text(t('Reads English and other Latin letters, on your phone. It cannot read Urdu yet.')),
          const SizedBox(height: 12),
          FilledButton.icon(onPressed: _busy ? null : () => _read(ImageSource.camera), icon: const Icon(Icons.photo_camera_outlined), label: Text(t('Take photo'))),
          const SizedBox(height: 8),
          OutlinedButton.icon(onPressed: _busy ? null : () => _read(ImageSource.gallery), icon: const Icon(Icons.photo_library_outlined), label: Text(t('From gallery'))),
          if (_busy) const Padding(padding: EdgeInsets.only(top: 12), child: LinearProgressIndicator()),
          if (_message.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 12), child: Text(_message)),
          if (_text.isNotEmpty) ...[
            Card(child: Padding(padding: const EdgeInsets.all(16), child: SelectableText(_text, textDirection: TextDirection.ltr))),
            Row(children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: () async {
                    await Clipboard.setData(ClipboardData(text: _text));
                    if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t('Copied'))));
                  },
                  icon: const Icon(Icons.copy),
                  label: Text(t('Copy')),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(child: OutlinedButton.icon(onPressed: () => SharePlus.instance.share(ShareParams(text: _text)), icon: const Icon(Icons.share_outlined), label: Text(t('Share')))),
            ]),
          ],
        ]),
      );
}
