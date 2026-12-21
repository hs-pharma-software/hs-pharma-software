import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:google_mlkit_document_scanner/google_mlkit_document_scanner.dart';
import 'package:google_mlkit_text_recognition/google_mlkit_text_recognition.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:printing/printing.dart';
import 'package:share_plus/share_plus.dart';

import 'api.dart';
import 'editor.dart';
import 'files.dart';
import 'main.dart';
import 'pages.dart';
import 'photo.dart';
import 'share.dart';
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

/// One go with the camera: each page as a picture. Null if the person backed out.
Future<List<Uint8List>?> scanPages(BuildContext context) async {
  final paths = (await _scanner(context, DocumentFormat.jpeg, 20))?.images;
  if (paths == null || paths.isEmpty) return null;
  return [for (final path in paths) await _local(path).readAsBytes()];
}

/// Scan pages to a PDF, keep it on the phone, and offer to print it.
Future<void> scanDocument(BuildContext context, Api api, Store store, Shelf shelf, {bool shop = false}) async {
  var pages = await scanPages(context);
  if (pages == null || !context.mounted) return;
  // The intensity bar comes first. Backing out keeps the scan as the camera made it.
  pages = await Navigator.of(context).push<List<Uint8List>>(MaterialPageRoute(builder: (_) => PageEditorScreen(pages: pages!, enhance: true, retake: (c) async => (await scanPages(c))?.firstOrNull))) ?? pages;
  if (!context.mounted) return;
  final bytes = await scanPdf(pages);
  if (!context.mounted) return;
  await finishFile(context, api, store, shelf, '${stamp('Scan')}.pdf', bytes, shop: shop, pages: pages);
}

/// Keeps a file a tool has made and offers what to do with it.
Future<void> finishFile(BuildContext context, Api api, Store store, Shelf shelf, String name, Uint8List bytes, {bool shop = false, List<Uint8List>? pages}) async {
  final file = await shelf.add(name, bytes);
  if (!context.mounted) return;
  await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ReadyScreen(api: api, store: store, file: file, shop: shop, pages: pages)));
}

class ReadyScreen extends StatefulWidget {
  const ReadyScreen({super.key, required this.api, required this.store, required this.file, this.shop = false, this.pages, this.scan = scanPages});
  final Api api;
  final Store store;
  final File file;

  /// Opened by the shop: it prints on its own printer, not by scanning a shop.
  final bool shop;

  /// The pages of a scan. With these, more pages can be added to the file.
  final List<Uint8List>? pages;
  final Future<List<Uint8List>?> Function(BuildContext) scan;

  @override
  State<ReadyScreen> createState() => _ReadyScreenState();
}

class _ReadyScreenState extends State<ReadyScreen> {
  late List<Uint8List>? _pages = widget.pages;
  bool _busy = false;

  Api get api => widget.api;
  Store get store => widget.store;
  File get file => widget.file;
  bool get shop => widget.shop;

  /// Scans again and puts the new pages at the end of the same file.
  Future<void> _addPages() async {
    final more = await widget.scan(context);
    if (more == null || !mounted) return;
    setState(() => _busy = true);
    try {
      final all = [..._pages!, ...more];
      await file.writeAsBytes(await scanPdf(all), flush: true);
      if (mounted) setState(() => _pages = all);
    } catch (_) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t('That did not work. Please try again.'))));
    }
    if (mounted) setState(() => _busy = false);
  }

  /// Opens the full-view editor on a page and saves the file again with what comes back.
  Future<void> _edit(int index) async {
    final pages = _pages;
    if (pages == null || _busy) return;
    final edited = await Navigator.push<List<Uint8List>>(
      context,
      MaterialPageRoute(
        builder: (_) => PageEditorScreen(
          pages: pages,
          start: index,
          retake: (c) async => (await widget.scan(c))?.firstOrNull,
        ),
      ),
    );
    if (edited == null || !mounted) return;
    setState(() => _busy = true);
    try {
      await file.writeAsBytes(await scanPdf(edited), flush: true);
      if (mounted) setState(() => _pages = edited);
    } catch (_) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t('That did not work. Please try again.'))));
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(t('Ready'))),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          const SizedBox(height: 32),
          const Center(child: IconChip(Icons.picture_as_pdf_rounded, size: 84)),
          const SizedBox(height: 16),
          Text(fileName(file), textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleLarge),
          Text(t('Saved to your files'), textAlign: TextAlign.center),
          if (_pages case final pages?) ...[
            const SizedBox(height: 16),
            Text('${t('Pages')}: ${pages.length}', textAlign: TextAlign.center, style: const TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            SizedBox(
              height: 120,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                itemCount: pages.length,
                separatorBuilder: (_, _) => const SizedBox(width: 8),
                itemBuilder: (_, i) => InkWell(
                  onTap: () => _edit(i),
                  child: Stack(children: [
                    Image.memory(pages[i], height: 120, cacheHeight: 360, semanticLabel: '${t('Page')} ${i + 1}'),
                    Positioned(left: 4, bottom: 4, child: CircleAvatar(radius: 11, child: Text('${i + 1}', style: const TextStyle(fontSize: 12)))),
                  ]),
                ),
              ),
            ),
            const SizedBox(height: 4),
            Text(t('Tap a page to edit it'), textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodySmall),
            const SizedBox(height: 12),
            OutlinedButton.icon(
              onPressed: _busy ? null : _addPages,
              icon: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.add_a_photo_rounded),
              label: Text(t('Add more pages')),
            ),
          ],
          const SizedBox(height: 32),
          FilledButton.icon(
            onPressed: _busy ? null : () => shop ? Printing.layoutPdf(name: fileName(file), onLayout: (_) => file.readAsBytes()) : printSheet(context, api, store, file),
            icon: const Icon(Icons.print_rounded),
            label: Text(t('Print')),
          ),
          const SizedBox(height: 12),
          OutlinedButton.icon(onPressed: () => shareAs(context, api, store, file, pages: _pages), icon: const Icon(Icons.share_rounded), label: Text(t('Share'))),
        ]),
      );
}

/// Both sides of a CNIC at real size: on one side of the paper, or back to back.
class CardCopyScreen extends StatefulWidget {
  const CardCopyScreen({super.key, required this.api, required this.store, required this.shelf, this.shop = false, this.sendTo});
  final Api api;
  final Store store;
  final Shelf shelf;
  final bool shop;

  /// At a shop's counter: the finished sheet goes straight to that shop instead of the Ready screen.
  final Future<void> Function(String name, Uint8List bytes)? sendTo;

  @override
  State<CardCopyScreen> createState() => _CardCopyScreenState();
}

/// One CNIC being copied: its two pictures and how many copies of it.
class _Card {
  Uint8List? front;
  Uint8List? back;
  int copies = 1;
}

class _CardCopyScreenState extends State<CardCopyScreen> {
  final List<_Card> _cards = [_Card()];
  final _purpose = TextEditingController();
  bool _twoSided = false;
  bool _busy = false;

  int get _total => _cards.fold(0, (sum, c) => sum + c.copies);
  int get _max => cardCopyMax(_twoSided);
  bool get _complete => _cards.every((c) => c.front != null && (!_twoSided || c.back != null));

  Future<void> _capture(_Card card, bool front) async {
    final result = await _scanner(context, DocumentFormat.jpeg, 1);
    final path = result?.images?.firstOrNull;
    if (path == null) return;
    final bytes = await _local(path).readAsBytes();
    if (mounted) setState(() => front ? card.front = bytes : card.back = bytes);
  }

  Future<void> _make() async {
    setState(() => _busy = true);
    final bytes = await cardSheetPdf([for (final c in _cards) CardSet(c.front!, c.back, c.copies)], purpose: _purpose.text, doubleSided: _twoSided);
    if (!mounted) return;
    setState(() => _busy = false);
    final name = '${stamp(cardCopyFileName(_twoSided, _total))}.pdf';
    final send = widget.sendTo;
    if (send != null) {
      // A copy stays on this phone too.
      await widget.shelf.add(name, bytes);
      await send(name, bytes);
      if (mounted) Navigator.pop(context);
      return;
    }
    await finishFile(context, widget.api, widget.store, widget.shelf, name, bytes, shop: widget.shop);
  }

  /// One side of the paper holds fewer cards than both, so copies are taken off the last CNIC first.
  void _sides(bool both) => setState(() {
        _twoSided = both;
        var over = _total - _max;
        for (final c in _cards.reversed) {
          while (over > 0 && c.copies > 1) {
            c.copies--;
            over--;
          }
        }
        while (_total > _max && _cards.length > 1) {
          _cards.removeLast();
        }
      });

  Widget _slot(String label, Uint8List? image, VoidCallback tap) => Card(
        child: InkWell(
          onTap: tap,
          child: AspectRatio(
            aspectRatio: cardWidthMm / cardHeightMm,
            child: image == null
                ? Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                    const IconChip(Icons.add_a_photo_rounded),
                    const SizedBox(height: 8),
                    Text(t(label), style: const TextStyle(fontWeight: FontWeight.w700)),
                    Text(t('Tap to scan'), style: Theme.of(context).textTheme.bodySmall),
                  ])
                : Image.memory(image, fit: BoxFit.cover, semanticLabel: t(label)),
          ),
        ),
      );

  Widget _cardBlock(int n, _Card card) => Card(
        margin: const EdgeInsets.only(bottom: 12),
        child: Padding(
          padding: const EdgeInsets.all(8),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              Expanded(child: Text(_cards.length > 1 ? '${t('CNIC')} ${n + 1}' : t('CNIC'), style: const TextStyle(fontWeight: FontWeight.w800))),
              if (_cards.length > 1) IconButton(tooltip: t('Remove'), onPressed: () => setState(() => _cards.remove(card)), icon: const Icon(Icons.delete_outline_rounded)),
            ]),
            _slot('Front of card', card.front, () => _capture(card, true)),
            _slot('Back of card', card.back, () => _capture(card, false)),
            Row(children: [
              Expanded(child: Text(t('Copies of this CNIC'))),
              IconButton(tooltip: '-', onPressed: card.copies > 1 ? () => setState(() => card.copies--) : null, icon: const Icon(Icons.remove_circle_outline_rounded)),
              SizedBox(width: 28, child: Text('${card.copies}', textAlign: TextAlign.center)),
              IconButton(tooltip: '+', onPressed: _total < _max ? () => setState(() => card.copies++) : null, icon: const Icon(Icons.add_circle_outline_rounded)),
            ]),
          ]),
        ),
      );

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(t('CNIC copy'))),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          for (final (n, card) in _cards.indexed) _cardBlock(n, card),
          OutlinedButton.icon(
            onPressed: _total < _max ? () => setState(() => _cards.add(_Card())) : null,
            icon: const Icon(Icons.add_rounded),
            label: Text(t('Add another CNIC to this page')),
          ),
          const SizedBox(height: 4),
          Text('${t('Cards on this page')}: $_total / $_max', textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 12),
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
          Text(t('Front and back')),
          Wrap(spacing: 8, children: [
            ChoiceChip(label: Text(t('Both on one side')), selected: !_twoSided, onSelected: (_) => _sides(false)),
            ChoiceChip(label: Text(t('Double sided')), selected: _twoSided, onSelected: (_) => _sides(true)),
          ]),
          const SizedBox(height: 4),
          Text(t(_twoSided ? 'Front on one side of the paper, back on the other.' : 'Front and back next to each other on one side of the paper.'), style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 12),
          if (_twoSided && !_complete) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(t('Scan the back of every card too.'))),
          FilledButton.icon(onPressed: !_complete || _busy ? null : _make, icon: const Icon(Icons.check_rounded), label: Text(t('Make PDF'))),
          const SizedBox(height: 8),
          Text(t('Prints at the real card size when the shop prints at 100%.'), textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodySmall),
        ]),
      );
}

class PassportScreen extends StatefulWidget {
  const PassportScreen({super.key, required this.api, required this.store, required this.shelf, this.shop = false});
  final Api api;
  final Store store;
  final Shelf shelf;
  final bool shop;

  @override
  State<PassportScreen> createState() => _PassportScreenState();
}

/// The backgrounds photo studios offer.
const _backgrounds = [('White', 0xFFFFFF), ('Light blue', 0xBFDDF5), ('Blue', 0x2F6FC4), ('Grey', 0xD9D9D9), ('Red', 0xB22222)];

/// Greys, then six colours from pale to deep.
final paletteColours = <int>[
  0xFFFFFF, 0xEDEDED, 0xD0D0D0, 0xA8A8A8, 0x6E6E6E, 0x202020,
  for (final light in const [0.90, 0.78, 0.62, 0.46, 0.30])
    for (final hue in const [0.0, 35.0, 130.0, 190.0, 215.0, 280.0]) HSLColor.fromAHSL(1, hue, 0.65, light).toColor().toARGB32() & 0xFFFFFF,
];

class ColourPalette extends StatelessWidget {
  const ColourPalette({super.key, this.selected});
  final int? selected;

  @override
  Widget build(BuildContext context) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(t('Choose a background colour'), style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 12),
            GridView.count(
              crossAxisCount: 6,
              shrinkWrap: true,
              mainAxisSpacing: 8,
              crossAxisSpacing: 8,
              physics: const NeverScrollableScrollPhysics(),
              children: [
                for (final colour in paletteColours)
                  Semantics(
                    button: true,
                    selected: selected == colour,
                    label: '#${colour.toRadixString(16).padLeft(6, '0').toUpperCase()}',
                    child: InkWell(
                      onTap: () => Navigator.of(context).pop(colour),
                      borderRadius: BorderRadius.circular(12),
                      child: Ink(
                        decoration: BoxDecoration(color: Color(0xFF000000 | colour), borderRadius: BorderRadius.circular(12), border: Border.all(color: selected == colour ? Theme.of(context).colorScheme.primary : Colors.black26, width: selected == colour ? 3 : 1)),
                      ),
                    ),
                  ),
              ],
            ),
          ]),
        ),
      );
}

class _PassportScreenState extends State<PassportScreen> {
  /// The photo as taken, upright, and the one shown after editing.
  Uint8List? _original;
  Uint8List? _photo;
  PersonMask? _person;
  int? _background;
  bool _auto = false;
  bool _sharpen = false;
  double _brightness = 0;
  double _contrast = 0;
  PhotoSize _size = PhotoSize.passport;
  PhotoPaper _paper = PhotoPaper.a4;
  int _count = 8;
  bool _busy = false;
  bool _editing = false;
  int _editNo = 0;

  void _say(String message) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t(message))));
  }

  Future<void> _pick(ImageSource source) async {
    try {
      final picked = await ImagePicker().pickImage(source: source, maxWidth: 1600, maxHeight: 1600, imageQuality: 92);
      if (picked == null || !mounted) return;
      setState(() => _editing = true);
      final prepared = await compute(preparePhoto, await picked.readAsBytes());
      if (!mounted) return;
      setState(() {
        _original = prepared;
        _photo = prepared;
        _person = null;
      });
      await _apply();
    } catch (_) {
      if (mounted) setState(() => _editing = false);
      _say('That did not work. Please try again.');
    }
  }

  /// Redraws the photo from the original. A slower, older redraw is ignored.
  Future<void> _apply() async {
    final original = _original;
    if (original == null) return;
    final mine = ++_editNo;
    setState(() => _editing = true);
    try {
      if (_background != null && _person == null) {
        PersonMask? found;
        try {
          found = await findPerson(original);
        } catch (_) {
          found = null;
        }
        if (mine != _editNo || !mounted) return;
        if (found == null) {
          _background = null;
          _say('The background could not be removed from this photo. Try another one.');
        }
        _person = found;
      }
      final edited = await editPhoto(original, _person, PhotoEdit(background: _background, auto: _auto, sharpen: _sharpen, brightness: _brightness, contrast: _contrast));
      if (mine != _editNo || !mounted) return;
      setState(() => _photo = edited);
    } catch (_) {
      if (mine == _editNo) _say('That did not work. Please try again.');
    }
    if (mine == _editNo && mounted) setState(() => _editing = false);
  }

  void _edit(VoidCallback change) {
    setState(change);
    _apply();
  }

  Future<void> _make(int count) async {
    setState(() => _busy = true);
    final bytes = await passportPdf(_photo!, _size, count, paper: _paper);
    if (!mounted) return;
    setState(() => _busy = false);
    await finishFile(context, widget.api, widget.store, widget.shelf, '${stamp(photoSheetName(count, _paper))}.pdf', bytes, shop: widget.shop);
  }

  Widget _slider(String label, double value, ValueChanged<double> move) => Row(children: [
        SizedBox(width: 96, child: Text(t(label))),
        Expanded(child: Slider(value: value, min: -1, max: 1, divisions: 20, label: '${(value * 100).round()}', onChanged: (v) => setState(() => move(v)), onChangeEnd: (_) => _apply())),
      ]);

  /// A background chosen from the palette rather than the usual ones.
  bool get _ownColour => _background != null && !_backgrounds.any((b) => b.$2 == _background);

  Future<void> _pickColour() async {
    final colour = await showModalBottomSheet<int>(context: context, showDragHandle: true, isScrollControlled: true, builder: (_) => ColourPalette(selected: _background));
    if (colour != null && mounted) _edit(() => _background = colour);
  }

  List<Widget> _editor() => [
        const SizedBox(height: 16),
        Text(t('Background'), style: const TextStyle(fontWeight: FontWeight.w700)),
        Wrap(spacing: 8, children: [
          ChoiceChip(label: Text(t('Keep as it is')), selected: _background == null, onSelected: (_) => _edit(() => _background = null)),
          for (final (name, colour) in _backgrounds)
            ChoiceChip(
              avatar: CircleAvatar(backgroundColor: Color(0xFF000000 | colour), foregroundColor: Colors.grey, child: colour == 0xFFFFFF ? const Icon(Icons.circle_rounded, size: 20) : null),
              label: Text(t(name)),
              showCheckmark: false,
              selected: _background == colour,
              onSelected: (_) => _edit(() => _background = colour),
            ),
          ChoiceChip(
            avatar: _ownColour ? CircleAvatar(backgroundColor: Color(0xFF000000 | _background!)) : const Icon(Icons.palette_rounded, size: 18),
            label: Text(t('More colours')),
            showCheckmark: false,
            selected: _ownColour,
            onSelected: (_) => _pickColour(),
          ),
        ]),
        const SizedBox(height: 8),
        Text(t('Enhance'), style: const TextStyle(fontWeight: FontWeight.w700)),
        Wrap(spacing: 8, children: [
          FilterChip(avatar: const Icon(Icons.auto_fix_high_rounded, size: 18), label: Text(t('Auto light')), showCheckmark: false, selected: _auto, onSelected: (v) => _edit(() => _auto = v)),
          FilterChip(avatar: const Icon(Icons.deblur_rounded, size: 18), label: Text(t('Sharpen')), showCheckmark: false, selected: _sharpen, onSelected: (v) => _edit(() => _sharpen = v)),
        ]),
        _slider('Brightness', _brightness, (v) => _brightness = v),
        _slider('Contrast', _contrast, (v) => _contrast = v),
        Align(
          alignment: AlignmentDirectional.centerEnd,
          child: TextButton.icon(
            onPressed: () => _edit(() {
              _background = null;
              _auto = false;
              _sharpen = false;
              _brightness = 0;
              _contrast = 0;
            }),
            icon: const Icon(Icons.restart_alt_rounded),
            label: Text(t('Undo all changes')),
          ),
        ),
      ];

  @override
  Widget build(BuildContext context) {
    final counts = photoCounts(_size, _paper);
    final count = counts.contains(_count) ? _count : counts.last;
    return Scaffold(
      appBar: AppBar(title: Text(t('Passport photos'))),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Center(
          child: Container(
            width: 180,
            height: 180 * _size.height / _size.width,
            clipBehavior: Clip.antiAlias,
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(16), border: Border.all(color: Theme.of(context).colorScheme.primary, width: 2)),
            child: Stack(fit: StackFit.expand, children: [
              _photo == null ? const Center(child: IconChip(Icons.portrait_rounded, size: 72)) : Image.memory(_photo!, fit: BoxFit.cover, gaplessPlayback: true),
              if (_editing) const Center(child: CircularProgressIndicator()),
            ]),
          ),
        ),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(child: OutlinedButton.icon(onPressed: () => _pick(ImageSource.camera), icon: const Icon(Icons.photo_camera_rounded), label: Text(t('Take photo')))),
          const SizedBox(width: 8),
          Expanded(child: OutlinedButton.icon(onPressed: () => _pick(ImageSource.gallery), icon: const Icon(Icons.photo_library_rounded), label: Text(t('From gallery')))),
        ]),
        if (_original != null) ..._editor(),
        const SizedBox(height: 16),
        Text(t('Photo size')),
        Wrap(spacing: 8, children: [for (final s in PhotoSize.values) ChoiceChip(label: Text(s.label), selected: _size == s, onSelected: (_) => setState(() => _size = s))]),
        const SizedBox(height: 8),
        Text(t('Print on paper')),
        Wrap(spacing: 8, children: [for (final p in PhotoPaper.values) ChoiceChip(label: Text(p.label), selected: _paper == p, onSelected: (_) => setState(() => _paper = p))]),
        const SizedBox(height: 8),
        Text(t('Photos on one page')),
        Wrap(spacing: 8, children: [for (final n in counts) ChoiceChip(label: Text('$n'), selected: count == n, onSelected: (_) => setState(() => _count = n))]),
        const SizedBox(height: 12),
        SheetPreview(sheet: photoSheet(_paper, _size, count), photo: _photo),
        const SizedBox(height: 16),
        FilledButton.icon(onPressed: _photo == null || _busy || _editing ? null : () => _make(count), icon: const Icon(Icons.check_rounded), label: Text(t('Make PDF'))),
      ]),
    );
  }
}

/// How the sheet will come out: the paper, with the photos in their rows and columns.
class SheetPreview extends StatelessWidget {
  const SheetPreview({super.key, required this.sheet, this.photo});
  final PhotoSheet sheet;
  final Uint8List? photo;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Column(children: [
      Text(t('Preview of the printed page'), style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 8),
      LayoutBuilder(builder: (context, box) {
        // The paper is drawn to scale, as large as the screen allows (never taller than 300).
        final scale = [box.maxWidth / sheet.paperWidth, 300 / sheet.paperHeight].reduce((a, b) => a < b ? a : b);
        final w = sheet.paperWidth * scale, h = sheet.paperHeight * scale;
        final mm = scale;
        var placed = 0;
        return Semantics(
          label: '${sheet.paper.label}, ${sheet.rows} ${t('rows')}, ${sheet.cols} ${t('columns')}',
          child: Container(
            width: w,
            height: h,
            decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(4), border: Border.all(color: Colors.black26), boxShadow: const [BoxShadow(color: Color(0x33000000), blurRadius: 10, offset: Offset(0, 4))]),
            child: Center(
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                for (var r = 0; r < sheet.rows; r++) ...[
                  if (r > 0) SizedBox(height: sheet.paper.gapMm * mm),
                  Row(mainAxisSize: MainAxisSize.min, children: [
                    for (var c = 0; c < sheet.cols; c++) ...[
                      if (c > 0) SizedBox(width: sheet.paper.gapMm * mm),
                      () {
                        final filled = placed++ < sheet.count;
                        return Container(
                          width: sheet.size.width * mm,
                          height: sheet.size.height * mm,
                          clipBehavior: Clip.antiAlias,
                          decoration: BoxDecoration(color: filled ? scheme.primary.withValues(alpha: 0.10) : null, border: Border.all(color: filled ? Colors.black38 : Colors.transparent, width: 0.6)),
                          child: filled && photo != null ? Image.memory(photo!, fit: BoxFit.cover, gaplessPlayback: true, cacheWidth: 160) : (filled ? Icon(Icons.portrait_rounded, size: sheet.size.width * mm * 0.5, color: scheme.primary) : null),
                        );
                      }(),
                    ],
                  ]),
                ],
              ]),
            ),
          ),
        );
      }),
      const SizedBox(height: 8),
      Text('${sheet.paper.label} · ${sheet.rows} ${t(sheet.rows == 1 ? 'row' : 'rows')} × ${sheet.cols} ${t(sheet.cols == 1 ? 'column' : 'columns')} · ${sheet.count} ${t('photos')}', style: Theme.of(context).textTheme.bodySmall),
    ]);
  }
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
          FilledButton.icon(onPressed: _busy ? null : () => _read(ImageSource.camera), icon: const Icon(Icons.photo_camera_rounded), label: Text(t('Take photo'))),
          const SizedBox(height: 8),
          OutlinedButton.icon(onPressed: _busy ? null : () => _read(ImageSource.gallery), icon: const Icon(Icons.photo_library_rounded), label: Text(t('From gallery'))),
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
                  icon: const Icon(Icons.copy_rounded),
                  label: Text(t('Copy')),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(child: OutlinedButton.icon(onPressed: () => SharePlus.instance.share(ShareParams(text: _text)), icon: const Icon(Icons.share_rounded), label: Text(t('Share')))),
            ]),
          ],
        ]),
      );
}
