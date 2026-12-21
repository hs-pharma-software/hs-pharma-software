import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:share_plus/share_plus.dart';

import 'api.dart';
import 'customer.dart';
import 'main.dart';
import 'share.dart';
import 'shelf.dart';
import 'shops.dart';
import 'store.dart';
import 'thumbs.dart';
import 'tools.dart';
import 'view.dart';
import 'words.dart';

/// "Where do you want to print?" for a file that is already chosen.
Future<void> printSheet(BuildContext context, Api api, Store store, File file) async {
  final choice = await showModalBottomSheet<String>(
    context: context,
    showDragHandle: true,
    builder: (sheet) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(t('Where do you want to print?'), style: Theme.of(context).textTheme.titleLarge),
          Text(fileName(file)),
          const SizedBox(height: 8),
          for (final (value, icon, title, detail) in const [
            ('scan', Icons.qr_code_scanner_rounded, "Scan the shop's QR code", 'You are at the counter already'),
            ('find', Icons.storefront_rounded, 'Find shops', 'See shops in your city'),
          ])
            Card(
              child: ListTile(
                leading: IconChip(icon),
                title: Text(t(title)),
                subtitle: Text(t(detail)),
                trailing: const Icon(Icons.chevron_right_rounded),
                onTap: () => Navigator.of(sheet).pop(value),
              ),
            ),
        ]),
      ),
    ),
  );
  if (!context.mounted) return;
  if (choice == 'scan') {
    await startPrint(context, api, store, files: [file]);
  } else if (choice == 'find') {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ShopsScreen(api: api, store: store, files: [file])));
  }
}

Future<bool> confirm(BuildContext context, String title, String action) async =>
    await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: Text(title),
        content: Text(t('This cannot be undone.')),
        actions: [
          TextButton(onPressed: () => Navigator.of(dialog).pop(false), child: Text(t('Cancel'))),
          TextButton(onPressed: () => Navigator.of(dialog).pop(true), child: Text(action)),
        ],
      ),
    ) ==
    true;

Future<void> shareFile(File file) => SharePlus.instance.share(ShareParams(files: [XFile(file.path)]));

class FilesTab extends StatefulWidget {
  const FilesTab({super.key, required this.api, required this.store, required this.shelf});
  final Api api;
  final Store store;
  final Shelf shelf;

  @override
  State<FilesTab> createState() => _FilesTabState();
}

class _FilesTabState extends State<FilesTab> {
  List<File>? _files;
  List<Map<String, dynamic>> _prints = const [];
  String _error = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final files = await widget.shelf.list();
    final prints = await widget.store.orders();
    if (mounted) {
      setState(() {
        _files = files;
        _prints = prints;
      });
    }
  }

  Future<void> _add() async {
    try {
      final picked = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: ['pdf', 'docx', 'xlsx', 'pptx', 'jpg', 'jpeg', 'png']);
      for (final file in picked) {
        await widget.shelf.add(file.name, await file.readAsBytes());
      }
      _error = '';
    } catch (_) {
      _error = t('That did not work. Please try again.');
    }
    await _load();
  }

  Future<void> _delete(File file) async {
    if (!await confirm(context, t('Delete this file?'), t('Delete'))) return;
    await widget.shelf.delete(file);
    await _load();
  }

  String _when(String iso) {
    final d = DateTime.tryParse(iso)?.toLocal();
    if (d == null) return '';
    String two(int n) => n.toString().padLeft(2, '0');
    return '${two(d.day)}-${two(d.month)} ${two(d.hour)}:${two(d.minute)}';
  }

  @override
  Widget build(BuildContext context) {
    final files = _files;
    final white = OutlinedButton.styleFrom(foregroundColor: Colors.white, side: const BorderSide(color: Colors.white54));
    return ListView(padding: const EdgeInsets.all(16), children: [
      Text(t('My files'), style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800)),
      const SizedBox(height: 12),
      Container(
        padding: const EdgeInsets.all(18),
        decoration: BoxDecoration(gradient: brandGradient, borderRadius: BorderRadius.circular(20)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            const Icon(Icons.lock_outline_rounded, color: Colors.white),
            const SizedBox(width: 8),
            Expanded(child: Text(t('Your private shelf'), style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w800))),
          ]),
          const SizedBox(height: 4),
          Text(t('These stay on this phone. Nothing is uploaded until you print.'), style: const TextStyle(color: Colors.white)),
          const SizedBox(height: 14),
          Row(children: [
            Expanded(child: OutlinedButton.icon(style: white, onPressed: _add, icon: const Icon(Icons.add_rounded), label: FittedBox(fit: BoxFit.scaleDown, child: Text(t('Add files'))))),
            const SizedBox(width: 8),
            Expanded(
              child: OutlinedButton.icon(
                style: white,
                onPressed: () async {
                  await scanDocument(context, widget.api, widget.store, widget.shelf);
                  await _load();
                },
                icon: const Icon(Icons.document_scanner_rounded),
                label: FittedBox(fit: BoxFit.scaleDown, child: Text(t('Scan'))),
              ),
            ),
          ]),
        ]),
      ),
      const SizedBox(height: 8),
      Problem(_error),
      if (files != null && files.isEmpty) Nothing(Icons.folder_open_rounded, t('No files yet'), t('Scan a page or add a file to keep it here.')),
      if (files != null && files.isNotEmpty)
        GridView.builder(
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          itemCount: files.length,
          gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(maxCrossAxisExtent: 190, mainAxisSpacing: 10, crossAxisSpacing: 10, childAspectRatio: 0.78),
          itemBuilder: (_, i) {
            final file = files[i];
            return Card(
              key: ValueKey(file.path),
              clipBehavior: Clip.antiAlias,
              margin: EdgeInsets.zero,
              child: InkWell(
                onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => FileViewScreen(api: widget.api, store: widget.store, shelf: widget.shelf, file: file))).then((_) => _load()),
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Expanded(child: FileThumb(file: file)),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(10, 6, 0, 2),
                    child: Row(children: [
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(fileName(file), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w600)),
                          Text(fileSize(file.lengthSync()), style: Theme.of(context).textTheme.bodySmall),
                        ]),
                      ),
                      PopupMenuButton<String>(
                        tooltip: t('More'),
                        onSelected: (what) {
                          if (what == 'print') printSheet(context, widget.api, widget.store, file);
                          if (what == 'share') shareAs(context, widget.api, widget.store, file);
                          if (what == 'delete') _delete(file);
                        },
                        itemBuilder: (_) => [
                          PopupMenuItem(value: 'print', child: Text(t('Print'))),
                          PopupMenuItem(value: 'share', child: Text(t('Share'))),
                          PopupMenuItem(value: 'delete', child: Text(t('Delete'))),
                        ],
                      ),
                    ]),
                  ),
                ]),
              ),
            );
          },
        ),
      if (_prints.isNotEmpty) ...[
        const SizedBox(height: 16),
        Text(t('Recent prints'), style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
        for (final p in _prints)
          Card(
            child: ListTile(
              leading: const IconChip(Icons.receipt_long_rounded),
              title: Text('${p['shop']}'),
              subtitle: Text('${t('Code')} ${p['code']} · ${_when('${p['at']}')}'),
              trailing: const Icon(Icons.chevron_right_rounded),
              onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => TrackScreen(api: widget.api, token: '${p['token']}'))),
            ),
          ),
      ],
    ]);
  }
}
