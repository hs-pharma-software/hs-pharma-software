import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:printing/printing.dart';

import 'api.dart';
import 'words.dart';

const _most = 30;

/// The pages exactly as they will print. For a converted Office file the customer
/// answers: `false` print it like this, `true` let the shop print the original.
class PreviewScreen extends StatefulWidget {
  const PreviewScreen({super.key, required this.api, required this.path, required this.headers, required this.name, this.ask = false});
  final Api api;

  /// Where the PDF is, and the sign-in that may read it.
  final String path;
  final Map<String, String> headers;
  final String name;
  final bool ask;

  @override
  State<PreviewScreen> createState() => _PreviewScreenState();
}

class _PreviewScreenState extends State<PreviewScreen> {
  final List<Uint8List> _pages = [];
  bool _loading = true;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final pdf = await widget.api.download(widget.path, headers: widget.headers);
      await for (final page in Printing.raster(pdf, dpi: 90)) {
        final png = await page.toPng();
        if (!mounted) return;
        setState(() => _pages.add(png));
        if (_pages.length >= _most) break;
      }
    } catch (_) {
      _failed = true;
    }
    if (mounted) setState(() => _loading = false);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.name)),
        body: ListView(padding: const EdgeInsets.all(12), children: [
          for (final page in _pages) Padding(padding: const EdgeInsets.only(bottom: 12), child: Material(elevation: 2, color: Colors.white, child: Image.memory(page))),
          if (_loading) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
          if (_failed) Center(child: Text(t('The preview couldn’t be opened.'))),
        ]),
        bottomNavigationBar: !widget.ask
            ? null
            : SafeArea(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
                  child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    // Only a preview that opened can be accepted.
                    FilledButton(onPressed: _loading || _failed ? null : () => Navigator.of(context).pop(false), child: Text(t('Looks good, print it like this'))),
                    const SizedBox(height: 8),
                    OutlinedButton(onPressed: _loading ? null : () => Navigator.of(context).pop(true), child: Text(t('Doesn’t look right? Let the shop print it'))),
                    const SizedBox(height: 4),
                    Text(t('The shop will be able to open your original file and print it after you pay.'), textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodySmall),
                  ]),
                ),
              ),
      );
}
