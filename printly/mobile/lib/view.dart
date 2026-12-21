import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:gal/gal.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';

import 'api.dart';
import 'editor.dart';
import 'files.dart';
import 'pages.dart';
import 'share.dart';
import 'shelf.dart';
import 'store.dart';
import 'words.dart';

/// A file from the shelf, opened: every page as a picture, with edit, print again and share.
class FileViewScreen extends StatefulWidget {
  const FileViewScreen({super.key, required this.api, required this.store, required this.shelf, required this.file});
  final Api api;
  final Store store;
  final Shelf shelf;
  final File file;

  @override
  State<FileViewScreen> createState() => _FileViewScreenState();
}

class _FileViewScreenState extends State<FileViewScreen> {
  List<Uint8List>? _pages;
  bool _failed = false;
  bool _busy = false;
  bool _loading = true;

  /// Long press on a page lifts all the pages so they can be moved about; the original order is kept to go back to.
  bool _arranging = false;
  List<Uint8List>? _before;

  String get _path => widget.file.path.toLowerCase();
  bool get _isPdf => _path.endsWith('.pdf');
  bool get _isPicture => _path.endsWith('.jpg') || _path.endsWith('.jpeg') || _path.endsWith('.png');

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      if (_isPdf) {
        // Pages appear one by one as they are drawn, instead of all at the end.
        _pages = [];
        await for (final page in pdfPagesStream(widget.file)) {
          _pages!.add(page);
          if (mounted) setState(() {});
        }
      } else if (_isPicture) {
        _pages = [await widget.file.readAsBytes()];
      }
    } catch (_) {
      _failed = true;
    }
    _loading = false;
    if (mounted) setState(() {});
  }

  /// A page full size, with Edit, Save to gallery and Share.
  Future<void> _open(int index) async {
    final pages = _pages;
    if (pages == null) return;
    final edit = await Navigator.push<int>(context, MaterialPageRoute(builder: (_) => PageViewerScreen(pages: [...pages], start: index, name: fileName(widget.file).replaceFirst(RegExp(r'\.[^.]+$'), ''))));
    if (edit != null && mounted) await _edit(edit);
  }

  /// Edits the pages. Save writes the result over this file; Save as a new copy keeps this one and adds another.
  Future<void> _edit(int index) async {
    final pages = _pages;
    if (pages == null) return;
    final result = await Navigator.push<Object>(context, MaterialPageRoute(builder: (_) => PageEditorScreen(pages: pages, start: index, offerCopy: true)));
    if (result == null || !mounted) return;
    final copy = result is EditedCopy;
    final edited = copy ? result.pages : result as List<Uint8List>;
    await _keep(edited, copy: copy, copyName: '(edited)');
  }

  /// Keeps pages as this file again (the default) or as a new copy beside it.
  Future<void> _keep(List<Uint8List> pages, {required bool copy, required String copyName}) async {
    setState(() => _busy = true);
    try {
      final base = fileName(widget.file).replaceFirst(RegExp(r'\.[^.]+$'), '');
      // A photo stays a photo when one page was edited; anything else is a PDF.
      final stayPicture = _isPicture && pages.length == 1;
      final bytes = stayPicture ? pages.first : await scanPdf(pages, brand: false);
      final ext = stayPicture ? (pages.first.length > 3 && pages.first[0] == 0x89 && pages.first[1] == 0x50 ? '.png' : '.jpg') : '.pdf';
      final File saved;
      if (copy) {
        saved = await widget.shelf.add('$base $copyName$ext', bytes);
      } else {
        saved = await widget.shelf.replace(widget.file, bytes, ext: ext);
        // Thumbnails and pictures already drawn for this name would show the old version.
        PaintingBinding.instance.imageCache.clear();
        PaintingBinding.instance.imageCache.clearLiveImages();
      }
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t(copy ? 'Saved as a new copy' : 'Saved'))));
      await Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => FileViewScreen(api: widget.api, store: widget.store, shelf: widget.shelf, file: saved)));
      return;
    } catch (_) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t('That did not work. Please try again.'))));
    }
    if (mounted) setState(() => _busy = false);
  }

  void _arrange() {
    if (_arranging || _pages == null) return;
    setState(() {
      _arranging = true;
      _before = [..._pages!];
    });
  }

  void _move(int from, int to) {
    final pages = _pages;
    if (pages == null || from == to) return;
    setState(() => pages.insert(to, pages.removeAt(from)));
  }

  void _cancelArrange() => setState(() {
        _pages = _before;
        _before = null;
        _arranging = false;
      });

  /// Keeps the new order (and any removed pages) as this file (Save) or as a new copy (Save as).
  Future<void> _saveArranged({bool copy = false}) async {
    final pages = _pages;
    if (pages == null || pages.isEmpty) return;
    await _keep(pages, copy: copy, copyName: '(organized)');
  }

  Widget _tile(int i, Uint8List bytes) {
    final scheme = Theme.of(context).colorScheme;
    Widget card({bool over = false}) => AnimatedScale(
          scale: _arranging ? 1.04 : 1,
          duration: const Duration(milliseconds: 160),
          child: Container(
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: over ? scheme.primary : Colors.black12, width: over ? 3 : 1),
              boxShadow: [BoxShadow(color: Colors.black.withValues(alpha: _arranging ? 0.28 : 0.10), blurRadius: _arranging ? 12 : 4, offset: Offset(0, _arranging ? 6 : 2))],
            ),
            clipBehavior: Clip.antiAlias,
            child: Stack(fit: StackFit.expand, children: [
              Image.memory(bytes, fit: BoxFit.cover, alignment: Alignment.topCenter, cacheWidth: 360, gaplessPlayback: true, semanticLabel: '${t('Page')} ${i + 1}'),
              Positioned(left: 6, bottom: 6, child: CircleAvatar(radius: 12, backgroundColor: scheme.primary, foregroundColor: Colors.white, child: Text('${i + 1}', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)))),
              if (_arranging)
                Positioned(
                  right: 2,
                  top: 2,
                  child: IconButton.filledTonal(
                    visualDensity: VisualDensity.compact,
                    tooltip: t('Remove page'),
                    icon: const Icon(Icons.close_rounded, size: 16),
                    onPressed: (_pages?.length ?? 0) > 1 ? () => setState(() => _pages!.removeAt(i)) : null,
                  ),
                ),
            ]),
          ),
        );
    return DragTarget<int>(
      onWillAcceptWithDetails: (d) => d.data != i,
      onAcceptWithDetails: (d) => _move(d.data, i),
      builder: (context, candidates, _) => LongPressDraggable<int>(
        data: i,
        onDragStarted: _arrange,
        feedback: Material(color: Colors.transparent, child: SizedBox(width: 110, height: 150, child: Opacity(opacity: 0.92, child: card()))),
        childWhenDragging: Opacity(opacity: 0.3, child: card()),
        child: GestureDetector(onTap: _busy || _arranging ? null : () => _open(i), child: card(over: candidates.isNotEmpty)),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final pages = _pages;
    return Scaffold(
      appBar: AppBar(title: Text(fileName(widget.file), overflow: TextOverflow.ellipsis)),
      body: Column(children: [
        if (pages != null && pages.length > 1 && !_arranging) Padding(padding: const EdgeInsets.fromLTRB(16, 8, 16, 0), child: Text(t('Tap a page to open it. Hold a page to move pages.'), style: Theme.of(context).textTheme.bodySmall)),
        Expanded(
          child: _loading && (pages == null || pages.isEmpty) && (_isPdf || _isPicture)
              ? const Center(child: CircularProgressIndicator())
              : pages == null || pages.isEmpty
                  ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(_failed ? t('That did not work. Please try again.') : t('This kind of file has no preview here. You can still print or share it.'), textAlign: TextAlign.center)))
                  : GridView.builder(
                      padding: const EdgeInsets.all(12),
                      itemCount: pages.length,
                      // Three to a row, so at least six pages show at once.
                      gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount: 3, mainAxisSpacing: 10, crossAxisSpacing: 10, childAspectRatio: 0.7),
                      itemBuilder: (_, i) => _tile(i, pages[i]),
                    ),
        ),
        SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: _arranging
                ? Column(mainAxisSize: MainAxisSize.min, children: [
                    Row(children: [
                      Expanded(child: OutlinedButton(onPressed: _busy ? null : _cancelArrange, child: Text(t('Cancel')))),
                      const SizedBox(width: 8),
                      Expanded(child: FilledButton.icon(onPressed: _busy ? null : () => _saveArranged(), icon: const Icon(Icons.check_rounded), label: Text(t('Save this order')))),
                    ]),
                    TextButton(onPressed: _busy ? null : () => _saveArranged(copy: true), child: Text(t('Save as a new copy'))),
                  ])
                : Row(children: [
              if (pages != null && pages.isNotEmpty) ...[
                Expanded(child: OutlinedButton.icon(onPressed: _busy ? null : () => _edit(0), icon: const Icon(Icons.edit_rounded), label: Text(t('Edit')))),
                const SizedBox(width: 8),
              ],
              Expanded(child: FilledButton.icon(onPressed: _busy ? null : () => printSheet(context, widget.api, widget.store, widget.file), icon: const Icon(Icons.print_rounded), label: Text(t('Print again')))),
              const SizedBox(width: 8),
              IconButton(tooltip: t('Share'), onPressed: () => shareAs(context, widget.api, widget.store, widget.file), icon: const Icon(Icons.share_rounded)),
            ]),
          ),
        ),
      ]),
    );
  }
}

/// A page, a picture of it as big as the screen allows, with Edit, Save to gallery and Share. Pages can be swiped.
/// Pops with the number of the page when Edit is chosen.
class PageViewerScreen extends StatefulWidget {
  const PageViewerScreen({super.key, required this.pages, required this.start, required this.name});
  final List<Uint8List> pages;
  final int start;
  final String name;

  @override
  State<PageViewerScreen> createState() => _PageViewerScreenState();
}

class _PageViewerScreenState extends State<PageViewerScreen> {
  late final _controller = PageController(initialPage: widget.start);
  late int _at = widget.start;
  bool _busy = false;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  bool _png(Uint8List b) => b.length > 3 && b[0] == 0x89 && b[1] == 0x50;
  String get _label => '${widget.name}${widget.pages.length > 1 ? ' ${_at + 1}' : ''}';

  void _say(String text) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t(text))));
  }

  Future<void> _save() async {
    setState(() => _busy = true);
    try {
      if (!await Gal.hasPermission()) await Gal.requestPermission();
      await Gal.putImageBytes(widget.pages[_at], name: _label);
      _say('Saved to your gallery.');
    } catch (_) {
      _say('That did not work. Please try again.');
    }
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _share() async {
    setState(() => _busy = true);
    try {
      final bytes = widget.pages[_at];
      final path = '${(await getTemporaryDirectory()).path}/$_label${_png(bytes) ? '.png' : '.jpg'}';
      await File(path).writeAsBytes(bytes, flush: true);
      await SharePlus.instance.share(ShareParams(files: [XFile(path)]));
    } catch (_) {
      _say('That did not work. Please try again.');
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(
          backgroundColor: Colors.black,
          foregroundColor: Colors.white,
          iconTheme: const IconThemeData(color: Colors.white),
          titleTextStyle: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w700),
          title: widget.pages.length > 1 ? Text('${_at + 1} / ${widget.pages.length}', textDirection: TextDirection.ltr) : null,
        ),
        body: Column(children: [
          Expanded(
            child: PageView.builder(
              controller: _controller,
              itemCount: widget.pages.length,
              onPageChanged: (i) => setState(() => _at = i),
              itemBuilder: (_, i) => InteractiveViewer(maxScale: 6, child: Center(child: Image.memory(widget.pages[i], fit: BoxFit.contain, gaplessPlayback: true, semanticLabel: '${t('Page')} ${i + 1}'))),
            ),
          ),
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              child: Row(children: [
                for (final (icon, label, action) in [
                  (Icons.edit_rounded, 'Edit', () => Navigator.pop(context, _at)),
                  (Icons.download_rounded, 'Save to gallery', _save),
                  (Icons.share_rounded, 'Share', _share),
                ])
                  Expanded(
                    child: TextButton.icon(
                      style: TextButton.styleFrom(foregroundColor: Colors.white),
                      onPressed: _busy ? null : action,
                      icon: Icon(icon),
                      label: FittedBox(fit: BoxFit.scaleDown, child: Text(t(label))),
                    ),
                  ),
              ]),
            ),
          ),
        ]),
      );
}
