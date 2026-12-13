import 'dart:async';
import 'dart:math' as math;

import 'package:google_mlkit_text_recognition/google_mlkit_text_recognition.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';

import '../core/api.dart';
import '../core/bill_reader.dart';
import '../core/format.dart';
import '../core/models.dart';
import 'form_bits.dart';
import 'product_search.dart';
import 'theme.dart';

/// What the review hands back for each product the user kept.
class BillLineResult {
  BillLineResult(this.product, {this.qty, this.bonus, this.rate, this.batch = '', this.expiry = ''});
  final ProductRow product;
  final double? qty;
  final double? bonus;
  final double? rate;
  final String batch;
  final String expiry;
}

/// Asks for a photo of the bill, taken now or chosen from the phone. Null when the user gives up.
Future<String?> pickBillPhoto(BuildContext context) async {
  final src = await showModalBottomSheet<ImageSource>(
    context: context,
    showDragHandle: true,
    builder: (c) => SafeArea(
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        ListTile(leading: const Icon(Icons.photo_camera_outlined), title: const Text('Take a photo of the bill'), onTap: () => Navigator.pop(c, ImageSource.camera)),
        ListTile(leading: const Icon(Icons.photo_library_outlined), title: const Text('Choose a picture'), onTap: () => Navigator.pop(c, ImageSource.gallery)),
      ]),
    ),
  );
  if (src == null || !context.mounted) return null;
  try {
    return (await ImagePicker().pickImage(source: src, maxWidth: 2600, imageQuality: 90))?.path;
  } catch (_) {
    if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('The camera could not be opened.'), behavior: SnackBarBehavior.floating));
    return null;
  }
}

/// The text of a photo as rows: lines whose heights overlap are one row, read left to right.
List<String> rowsOf(List<({String text, Rect box})> lines) {
  final sorted = [...lines]..sort((a, b) => a.box.center.dy.compareTo(b.box.center.dy));
  final rows = <List<({String text, Rect box})>>[];
  for (final l in sorted) {
    List<({String text, Rect box})>? into;
    for (final r in rows) {
      final top = r.map((x) => x.box.top).reduce(math.min), bottom = r.map((x) => x.box.bottom).reduce(math.max);
      final overlap = math.min(bottom, l.box.bottom) - math.max(top, l.box.top);
      if (overlap > 0.5 * math.min(bottom - top, l.box.height)) {
        into = r;
        break;
      }
    }
    if (into == null) {
      rows.add([l]);
    } else {
      into.add(l);
    }
  }
  return [
    for (final r in rows) ([...r]..sort((a, b) => a.box.left.compareTo(b.box.left))).map((x) => x.text).join(' '),
  ];
}

/// Reads the picture on the phone (nothing is uploaded) and gives back its rows of text.
Future<List<String>> readPhotoRows(String path) async {
  final rec = TextRecognizer(script: TextRecognitionScript.latin);
  try {
    final r = await rec.processImage(InputImage.fromFilePath(path));
    return rowsOf([
      for (final b in r.blocks)
        for (final l in b.lines) (text: l.text, box: l.boundingBox),
    ]);
  } finally {
    await rec.close();
  }
}

/// A photographed supplier bill: its products are read and looked up on their own,
/// then shown for the user to check. Change what is wrong; "Add to purchase" hands the rest back.
class BillReviewScreen extends StatefulWidget {
  const BillReviewScreen({super.key, required this.api, required this.path, this.rows, this.local});
  final Api api;
  final String path;

  /// The products kept on the phone (a distributor's list): matched there, so it
  /// works without internet. Otherwise MAVIN.pk is searched.
  final List<ProductRow>? local;

  /// Rows already read (tests); otherwise the picture is read here.
  final List<String>? rows;

  @override
  State<BillReviewScreen> createState() => _BillReviewState();
}

class _Entry {
  _Entry(this.item) {
    final r = item.row;
    if (r.qty != null) qty.text = qty_(r.qty!);
    if (r.rate != null) rate.text = qty_(r.rate!);
    batch.text = r.batch;
    expiry.text = r.expiry;
  }
  BillItem item;
  final qty = TextEditingController();
  final bonus = TextEditingController();
  final rate = TextEditingController();
  final batch = TextEditingController();
  final expiry = TextEditingController();
  void dispose() {
    for (final c in [qty, bonus, rate, batch, expiry]) {
      c.dispose();
    }
  }
}

String qty_(double v) => qty(v);

class _BillReviewState extends State<BillReviewScreen> {
  bool _busy = true;
  String? _error;
  String _step = 'Reading the picture…';
  final List<_Entry> _e = [];

  @override
  void initState() {
    super.initState();
    _run();
  }

  @override
  void dispose() {
    for (final x in _e) {
      x.dispose();
    }
    super.dispose();
  }

  Future<void> _run() async {
    try {
      final rows = widget.rows ?? await readPhotoRows(widget.path);
      final parsed = [for (final r in rows) parseBillRow(r)].whereType<BillRow>().toList();
      if (!mounted) return;
      setState(() => _step = 'Finding ${parsed.length} product${parsed.length == 1 ? '' : 's'}…');
      for (final row in parsed) {
        final found = <String, ProductRow>{};
        for (final t in searchTerms(row.name)) {
          if (widget.local != null) {
            for (final p in widget.local!.where((p) => p.name.toLowerCase().contains(t))) {
              found[p.id] = p;
            }
            continue;
          }
          try {
            final page = ProductPage.fromJson(await widget.api.get('/api/app/products/', {'q': t, 'for': 'purchase'}));
            for (final p in page.rows) {
              found[p.id] = p;
            }
          } on ApiException {
            // The row is then shown as not found, to pick by hand.
          }
        }
        if (!mounted) return;
        _e.add(_Entry(rankMatches(row, found.values.toList())));
      }
      // Surest first, so the ones to check come together after.
      _e.sort((a, b) => b.item.score.compareTo(a.item.score));
      if (mounted) setState(() => _busy = false);
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = 'The picture could not be read. Try a clearer, well-lit photo.';
        });
      }
    }
  }

  Future<void> _change(_Entry x) async {
    final p = await showModalBottomSheet<ProductRow>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => _ChangeProduct(api: widget.api, local: widget.local, options: x.item.options),
    );
    if (p == null) return;
    setState(() {
      x.item.product = p;
      x.item.score = 1;
      if (!x.item.options.any((o) => o.id == p.id)) x.item.options = [p, ...x.item.options];
    });
  }

  List<_Entry> get _ready => _e.where((x) => x.item.product != null).toList();

  void _done() {
    Navigator.pop(context, [
      for (final x in _ready)
        BillLineResult(
          x.item.product!,
          qty: x.qty.text.trim().isEmpty ? null : double.tryParse(x.qty.text.trim()),
          bonus: x.bonus.text.trim().isEmpty ? null : double.tryParse(x.bonus.text.trim()),
          rate: x.rate.text.trim().isEmpty ? null : double.tryParse(x.rate.text.trim()),
          batch: x.batch.text.trim(),
          expiry: x.expiry.text.trim(),
        ),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final missing = _e.where((x) => x.item.product == null).length;
    return Scaffold(
      appBar: AppBar(title: const Text('Check the bill')),
      body: _busy
          ? Center(child: Column(mainAxisSize: MainAxisSize.min, children: [const CircularProgressIndicator(), const SizedBox(height: 14), Text(_step)]))
          : _error != null
              ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(_error!, textAlign: TextAlign.center)))
              : _e.isEmpty
                  ? const Center(child: Padding(padding: EdgeInsets.all(24), child: Text('No products were found in the picture. Take it again with the whole bill in view.', textAlign: TextAlign.center)))
                  : ListView(
                      padding: const EdgeInsets.fromLTRB(12, 12, 12, 24),
                      children: [
                        Padding(
                          padding: const EdgeInsets.fromLTRB(4, 0, 4, 10),
                          child: Text(
                            'Each product was matched by its name and strength. Check them and change what is wrong.${missing > 0 ? ' $missing not found: choose the product, or remove it.' : ''}',
                            style: const TextStyle(color: muted, fontSize: 13),
                          ),
                        ),
                        for (var i = 0; i < _e.length; i++) _card(i),
                      ],
                    ),
      bottomNavigationBar: _busy || _error != null || _e.isEmpty
          ? null
          : SafeArea(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 6, 12, 10),
                child: FilledButton(
                  onPressed: _ready.isEmpty ? null : _done,
                  child: Text('Add ${_ready.length} product${_ready.length == 1 ? '' : 's'} to purchase'),
                ),
              ),
            ),
    );
  }

  Widget _card(int i) {
    final x = _e[i];
    final it = x.item;
    final (label, color) = switch (it.match) {
      BillMatch.matched => ('Matched', const Color(0xFF1B7F4B)),
      BillMatch.check => ('Check', const Color(0xFFB26A00)),
      BillMatch.none => ('Not found', noStock),
    };
    Widget f(String l, TextEditingController c, {bool text = false, String? hint}) => Expanded(
          child: Padding(
            padding: const EdgeInsets.only(right: 8),
            child: LabeledField(
              label: l,
              child: TextField(
                controller: c,
                keyboardType: text ? TextInputType.text : const TextInputType.numberWithOptions(decimal: true),
                inputFormatters: text ? null : numberInput,
                decoration: InputDecoration(hintText: hint),
              ),
            ),
          ),
        );
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: WebCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
              decoration: BoxDecoration(color: color.withValues(alpha: .12), borderRadius: BorderRadius.circular(10)),
              child: Text(label, style: TextStyle(fontSize: 11.5, color: color, fontWeight: FontWeight.w600)),
            ),
            const SizedBox(width: 8),
            Expanded(child: Text('On the bill: ${it.row.name}', maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(color: muted, fontSize: 12.5))),
            IconButton(
              tooltip: 'Remove',
              icon: const Icon(Icons.close_rounded, size: 20),
              onPressed: () => setState(() {
                _e.removeAt(i).dispose();
              }),
            ),
          ]),
          InkWell(
            onTap: () => _change(x),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Row(children: [
                Expanded(
                  child: Text(it.product?.name ?? 'Choose the product', style: TextStyle(fontWeight: FontWeight.w600, color: it.product == null ? noStock : ink)),
                ),
                const Text('Change', style: TextStyle(color: brandLight, fontWeight: FontWeight.w600, fontSize: 13)),
              ]),
            ),
          ),
          Row(children: [f('Qty', x.qty), f('Bonus', x.bonus), f('Cost rate', x.rate)]),
          Row(children: [f('Batch', x.batch, text: true), f('Expiry (YYYY-MM-DD)', x.expiry, text: true)]),
        ]),
      ),
    );
  }
}

/// Pick another product for a bill row: the likely ones first, then a search.
class _ChangeProduct extends StatefulWidget {
  const _ChangeProduct({required this.api, required this.options, this.local});
  final Api api;
  final List<ProductRow>? local;
  final List<ProductRow> options;

  @override
  State<_ChangeProduct> createState() => _ChangeProductState();
}

class _ChangeProductState extends State<_ChangeProduct> {
  late final ProductSearch _s = ProductSearch(api: widget.api, sale: false);

  /// What the search shows: from the phone's list, or what MAVIN.pk answered.
  List<ProductRow> get _found {
    if (widget.local == null) return _s.results;
    final q = _s.query.toLowerCase();
    return widget.local!.where((p) => p.name.toLowerCase().contains(q) || (p.barcode ?? '').toLowerCase() == q).take(40).toList();
  }

  @override
  void dispose() {
    _s.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * .7,
        child: ListenableBuilder(
          listenable: _s,
          builder: (context, _) => Column(children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
              child: TextField(
                controller: _s.text,
                autofocus: false,
                onChanged: (_) => widget.local == null ? _s.changed() : setState(() {}),
                decoration: const InputDecoration(hintText: 'Search product name', prefixIcon: Icon(Icons.search_rounded)),
              ),
            ),
            Expanded(
              child: ListView(children: [
                for (final p in _s.open ? _found : widget.options)
                  ListTile(title: Text(p.name), subtitle: Text('In stock ${qty(p.qty)}'), onTap: () => Navigator.pop(context, p)),
                if (!_s.open && widget.options.isEmpty) const Padding(padding: EdgeInsets.all(20), child: Text('No likely product. Type a name to search.', style: TextStyle(color: muted))),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}
