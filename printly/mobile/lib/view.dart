import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';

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

  /// Edits the pages and keeps the result as a new file, so the first one is never lost.
  Future<void> _edit(int index) async {
    final pages = _pages;
    if (pages == null) return;
    final edited = await Navigator.push<List<Uint8List>>(context, MaterialPageRoute(builder: (_) => PageEditorScreen(pages: pages, start: index)));
    if (edited == null || !mounted) return;
    setState(() => _busy = true);
    try {
      final base = fileName(widget.file).replaceFirst(RegExp(r'\.[^.]+$'), '');
      final saved = await widget.shelf.add('$base (edited).pdf', await scanPdf(edited));
      if (!mounted) return;
      await Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => FileViewScreen(api: widget.api, store: widget.store, shelf: widget.shelf, file: saved)));
      return;
    } catch (_) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t('That did not work. Please try again.'))));
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final pages = _pages;
    return Scaffold(
      appBar: AppBar(title: Text(fileName(widget.file), overflow: TextOverflow.ellipsis)),
      body: Column(children: [
        Expanded(
          child: _loading && (pages == null || pages.isEmpty) && (_isPdf || _isPicture)
              ? const Center(child: CircularProgressIndicator())
              : pages == null || pages.isEmpty
                  ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(_failed ? t('That did not work. Please try again.') : t('This kind of file has no preview here. You can still print or share it.'), textAlign: TextAlign.center)))
                  : ListView.separated(
                      padding: const EdgeInsets.all(12),
                      itemCount: pages.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 12),
                      itemBuilder: (_, i) => Card(
                        clipBehavior: Clip.antiAlias,
                        child: InkWell(
                          onTap: _busy ? null : () => _edit(i),
                          child: Stack(children: [
                            Image.memory(pages[i], fit: BoxFit.fitWidth, width: double.infinity, semanticLabel: '${t('Page')} ${i + 1}'),
                            Positioned(left: 8, bottom: 8, child: CircleAvatar(radius: 12, child: Text('${i + 1}', style: const TextStyle(fontSize: 12)))),
                          ]),
                        ),
                      ),
                    ),
        ),
        SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Row(children: [
              if (pages != null && pages.isNotEmpty) ...[
                Expanded(child: OutlinedButton.icon(onPressed: _busy ? null : () => _edit(0), icon: const Icon(Icons.edit_outlined), label: Text(t('Edit')))),
                const SizedBox(width: 8),
              ],
              Expanded(child: FilledButton.icon(onPressed: _busy ? null : () => printSheet(context, widget.api, widget.store, widget.file), icon: const Icon(Icons.print_outlined), label: Text(t('Print again')))),
              const SizedBox(width: 8),
              IconButton(tooltip: t('Share'), onPressed: () => shareAs(context, widget.api, widget.store, widget.file), icon: const Icon(Icons.share_outlined)),
            ]),
          ),
        ),
      ]),
    );
  }
}
