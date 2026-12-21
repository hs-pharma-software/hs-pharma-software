import 'package:material_ui/material_ui.dart';

import 'account.dart';
import 'api.dart';
import 'enhance.dart';
import 'main.dart';
import 'pdftools.dart';
import 'shelf.dart';
import 'store.dart';
import 'tools.dart';
import 'words.dart';

/// The Tools tab: the scanning and picture tools, and every PDF tool, in one place.
class ToolsTab extends StatefulWidget {
  const ToolsTab({super.key, required this.api, required this.store, required this.shelf});
  final Api api;
  final Store store;
  final Shelf shelf;

  @override
  State<ToolsTab> createState() => _ToolsTabState();
}

class _ToolsTabState extends State<ToolsTab> {
  /// Null: every PDF tool is open. A list: only those a campaign level has opened. Empty and [locked]: none.
  List<String>? _unlocked;
  bool _locked = false;

  @override
  void initState() {
    super.initState();
    _check();
  }

  Future<void> _check() async {
    if (pdfToolsFree) return;
    final paid = await isPaidCustomer(widget.api, widget.store);
    if (paid) return;
    final unlocked = ((await loadMe(widget.api, widget.store))?['unlocked'] as List?)?.map((e) => '$e').toList() ?? const <String>[];
    if (!mounted) return;
    setState(() {
      _unlocked = unlocked;
      _locked = !unlocked.any(pdfTools.map((tool) => tool.$1).contains);
    });
  }

  Future<void> _open(Widget screen) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));

  @override
  Widget build(BuildContext context) {
    final api = widget.api, store = widget.store, shelf = widget.shelf;
    final heading = Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800);
    final scan = <(IconData, String, VoidCallback)>[
      (Icons.document_scanner_rounded, 'Scan document', () => scanDocument(context, api, store, shelf)),
      (Icons.badge_rounded, 'CNIC copy', () => _open(CardCopyScreen(api: api, store: store, shelf: shelf))),
      (Icons.portrait_rounded, 'Passport photos', () => _open(PassportScreen(api: api, store: store, shelf: shelf))),
      (Icons.auto_fix_high_rounded, 'Enhance picture', () => _open(EnhanceScreen(api: api, store: store, shelf: shelf))),
      (Icons.text_snippet_rounded, 'Extract text', () => _open(const ExtractTextScreen())),
    ];
    return ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 24), children: [
      Text(t('Tools'), style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800)),
      const SizedBox(height: 12),
      Text(t('Scan & photos'), style: heading),
      const SizedBox(height: 4),
      LayoutBuilder(builder: (context, box) {
        final width = (box.maxWidth - 16) / 3;
        return Wrap(spacing: 8, children: [
          for (final (icon, label, action) in scan)
            SizedBox(
              width: width,
              child: Card(
                child: InkWell(
                  onTap: action,
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 108),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 14),
                      child: Column(children: [
                        IconChip(icon),
                        const SizedBox(height: 8),
                        Text(t(label), textAlign: TextAlign.center, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                      ]),
                    ),
                  ),
                ),
              ),
            ),
        ]);
      }),
      const SizedBox(height: 12),
      Text(t('PDF tools'), style: heading),
      const SizedBox(height: 4),
      if (_locked)
        Card(
          child: ListTile(
            leading: const IconChip(Icons.lock_outline_rounded),
            title: Text(t('PDF tools')),
            trailing: const Icon(Icons.chevron_right_rounded),
            onTap: () async {
              await openPdfTools(context, api, store, shelf);
              await _check();
            },
          ),
        )
      else
        PdfToolTiles(tools: pdfTools, unlocked: _unlocked, shelf: shelf, api: api, store: store),
      Padding(padding: const EdgeInsets.all(12), child: Text(t('Finished files are saved in My files. Everything happens on this phone.'), style: Theme.of(context).textTheme.bodySmall)),
    ]);
  }
}
