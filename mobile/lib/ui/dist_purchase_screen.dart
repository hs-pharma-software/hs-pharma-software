import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../core/api.dart';
import '../core/dist.dart';
import '../core/format.dart';
import '../core/models.dart';
import '../main.dart';
import 'bill_photo.dart';
import 'dist_common.dart';
import 'form_bits.dart';
import 'scanner_page.dart';
import 'more_screen.dart' show nativePageFor;
import 'theme.dart';
import 'web_section.dart';

/// A distributor's New purchase (the website's form): company, products by
/// search or camera, quantities, then Save. What is typed is kept on the phone
/// as it is typed; Save puts the purchase in the phone's queue and sends it, so
/// without internet it waits there and is sent once later.
class DistPurchaseScreen extends StatefulWidget {
  const DistPurchaseScreen({super.key, this.camera, this.billRows});

  /// Replaces the camera in tests.
  final Widget Function(void Function(String code) detected)? camera;

  /// Replaces the photo and its reading in tests.
  final List<String>? billRows;

  @override
  State<DistPurchaseScreen> createState() => _DistPurchaseScreenState();
}

class _DistPurchaseScreenState extends State<DistPurchaseScreen> {
  DistCatalog? _catalog;
  PurchaseDraft _draft = PurchaseDraft();
  List<QueuedPurchase> _queue = const [];
  Object? _error;
  bool _restored = false;
  bool _offline = false;
  bool _saving = false;
  DraftLine? _open;
  Map<String, dynamic>? _totals;
  Timer? _previewTimer;
  int _previewAsked = 0;

  /// Bumped when a value changes from outside its field (a scan, a new draft).
  int _rev = 0;
  final _search = TextEditingController();

  late final _state = AppScope.read(context);
  late final _store = _state.localStore;
  late final _purchases = _state.purchaseQueue;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _previewTimer?.cancel();
    _search.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final kept = await _store.read('purchase_draft');
    if (kept != null) {
      final d = PurchaseDraft.fromJson(kept);
      if (!d.isEmpty) {
        _draft = d;
        _restored = true;
      }
    }
    final cached = await _store.read('dist_catalog');
    if (cached != null) _catalog = DistCatalog.fromJson(cached);
    _queue = [...await _purchases.items()];
    if (!mounted) return;
    setState(() {});
    await _refresh();
    await _send();
  }

  Future<void> _refresh() async {
    try {
      final answer = await _state.api.get('/api/app/dist/');
      await _store.write('dist_catalog', answer);
      if (!mounted) return;
      setState(() {
        _catalog = DistCatalog.fromJson(answer);
        _offline = false;
        _error = null;
      });
      _askTotals();
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _offline = e.offline;
        if (_catalog == null || !e.offline) _error = e;
      });
    }
  }

  Future<void> _send() async {
    await _purchases.send();
    final all = [...await _purchases.items()];
    if (!mounted) return;
    // Something got through while the screen said "No internet": read the products again.
    final back = _offline && all.any((q) => q.state != SendState.pending);
    setState(() => _queue = all);
    if (back) await _refresh();
  }

  /// Every change is kept at once, then the server works out the totals.
  void _changed() {
    setState(() => _totals = null);
    unawaited(_store.write('purchase_draft', _draft.toJson()));
    _askTotals();
  }

  void _askTotals() {
    _previewTimer?.cancel();
    final asked = ++_previewAsked;
    if (_draft.problem != null) return;
    _previewTimer = Timer(const Duration(milliseconds: 500), () async {
      try {
        final t = await _state.api.post('/api/app/dist/', {'action': 'preview', 'input': _draft.toInput()});
        if (mounted && asked == _previewAsked) setState(() => _totals = t);
      } on ApiException {
        // Offline or refused: Save says why.
      }
    });
  }

  void _say(String text) => ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));

  void _add(DistProduct p) {
    final line = DraftLine.of(p);
    _draft.lines.add(line);
    _search.clear();
    _open = line;
    _rev++;
    _changed();
  }

  /// A photo of the company's bill: its products are matched against the list on
  /// the phone, the user checks them, and they join the lines.
  Future<void> _photo() async {
    FocusScope.of(context).unfocus();
    final catalog = _catalog!;
    final path = widget.billRows != null ? '' : await pickBillPhoto(context);
    if (path == null || !mounted) return;
    final got = await Navigator.push<List<BillLineResult>>(
      context,
      MaterialPageRoute(
        builder: (_) => BillReviewScreen(
          api: _state.api,
          path: path,
          rows: widget.billRows,
          local: [for (final p in catalog.products) ProductRow(id: p.id, name: p.name, qty: p.stock, salePrice: 0, unit: p.unit, barcode: p.barcode)],
        ),
      ),
    );
    if (got == null || got.isEmpty || !mounted) return;
    var kept = 0;
    String text(double? v) => v == null ? '' : plain(v);
    for (final g in got) {
      final p = catalog.products.firstWhere((p) => p.id == g.product.id);
      final line = DraftLine.of(p)
        ..qty = text(g.qty)
        ..bonus = text(g.bonus)
        ..batch = g.batch
        ..expiry = g.expiry;
      if (g.rate != null) {
        // The bill's rate is used only by someone who may change purchase prices.
        if (p.cost <= 0 || catalog.allows('purchases.edit_price')) {
          line.cost = plain(g.rate!);
        } else if (g.rate != p.cost) {
          kept++;
        }
      }
      _draft.lines.add(line);
    }
    _open = null;
    _rev++;
    _changed();
    if (kept > 0) _say('The catalog purchase rate was kept for $kept product${kept == 1 ? '' : 's'}: you cannot change purchase prices.');
  }

  Future<ScanResult> _scanned(String code) async {
    final p = _catalog?.byCode(code);
    if (p == null) return (message: 'No product has the barcode $code.', found: false);
    final line = _draft.scanned(p);
    _open = line;
    _rev++;
    _changed();
    return (message: '${p.name}: ${line.qty} ${p.unit}', found: true);
  }

  Future<void> _scan() async {
    FocusScope.of(context).unfocus();
    String? unknown;
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ScannerPage(
          camera: widget.camera,
          onCode: (code) async {
            final r = await _scanned(code);
            unknown = r.found ? null : code;
            return r;
          },
        ),
      ),
    );
    if (unknown != null && mounted) await _unknown(unknown!);
  }

  /// The last scan found nothing: link the code to a product, or add the product on the Catalog page.
  Future<void> _unknown(String code) async {
    final may = _catalog?.allows('catalog.manage') == true && !_offline;
    final choice = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Unknown barcode'),
        content: Text(may
            ? 'No product has the barcode $code. Link it to a product you already have, or add a new product in the Catalog.'
            : 'No product has the barcode $code. Search the product by name instead.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close')),
          if (may) TextButton(onPressed: () => Navigator.pop(ctx, 'new'), child: const Text('New product')),
          if (may) FilledButton(onPressed: () => Navigator.pop(ctx, 'link'), child: const Text('Link to product')),
        ],
      ),
    );
    if (!mounted) return;
    if (choice == 'new') {
      await Navigator.push(context, MaterialPageRoute(builder: (_) => nativePageFor('Products', '/dist/catalog', _state.boot?.screens ?? const []) ?? const WebSectionPage(title: 'Products', path: '/dist/catalog')));
      await _refresh();
    } else if (choice == 'link') {
      final p = await _pick<DistProduct>('Which product is it?', _catalog!.products.where((p) => p.barcode == null).toList(), (p) => p.name, (p) => '${p.code} · ${p.company}');
      if (p == null) return;
      try {
        await _state.api.post('/api/app/dist/', {'action': 'barcode', 'productId': p.id, 'barcode': code});
        await _refresh();
        await _scanned(code);
        if (mounted) _say('Barcode saved on ${p.name}.');
      } on ApiException catch (e) {
        if (mounted) _say(e.message);
      }
    }
  }

  Future<T?> _pick<T>(String title, List<T> all, String Function(T) name, String Function(T) detail) => pickFrom<T>(context, title, all, name, detail);

  Future<void> _pickCompany() async {
    final c = await _pick<DistCompany>('Company (supplier)', _catalog!.companies, (c) => c.name, (_) => '');
    if (c == null) return;
    _draft.supplierId = c.id;
    _draft.supplierName = c.name;
    _changed();
  }

  Future<void> _save() async {
    final problem = _draft.problem;
    if (problem != null) return _say(problem);
    setState(() => _saving = true);
    // In the queue first, then the draft is dropped: a stop in between loses nothing.
    final queued = await _purchases.add(_draft);
    await _store.delete('purchase_draft');
    _draft = PurchaseDraft();
    _open = null;
    _totals = null;
    _restored = false;
    _rev++;
    await _send();
    if (!mounted) return;
    setState(() => _saving = false);
    _say(switch (queued.state) {
      SendState.synced => 'Saved as purchase #${queued.docNo}.',
      SendState.pending => 'Kept on this phone. It is sent when MAVIN.pk can be reached.',
      _ => 'Not saved: ${queued.error}',
    });
  }

  Future<void> _discard() async {
    if (!await confirmDiscard(context, 'purchase')) return;
    await _store.delete('purchase_draft');
    if (!mounted) return;
    setState(() {
      _draft = PurchaseDraft();
      _open = null;
      _totals = null;
      _restored = false;
      _rev++;
    });
  }

  @override
  Widget build(BuildContext context) {
    final catalog = _catalog;
    return Scaffold(
      appBar: AppBar(title: const Text('New purchase'), actions: [
        if (!_draft.isEmpty) IconButton(tooltip: 'Discard this purchase', icon: const Icon(Icons.delete_outline_rounded), onPressed: _discard),
      ]),
      body: catalog == null
          ? Center(
              child: _error == null
                  ? const CircularProgressIndicator()
                  : Padding(
                      padding: const EdgeInsets.all(24),
                      child: Column(mainAxisSize: MainAxisSize.min, children: [
                        Text('$_error', textAlign: TextAlign.center),
                        const SizedBox(height: 12),
                        FilledButton(onPressed: _refresh, child: const Text('Try again')),
                      ]),
                    ),
            )
          : _form(catalog),
      bottomNavigationBar: catalog == null ? null : _bar(),
    );
  }

  Widget _form(DistCatalog catalog) {
    final matches = catalog.search(_search.text);
    return ListView(padding: const EdgeInsets.fromLTRB(12, 12, 12, 24), keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag, children: [
      if (_offline) const DistBanner(Icons.wifi_off_rounded, 'No internet. Using the products kept on this phone.'),
      if (_restored) const DistBanner(Icons.restore_rounded, 'Your unfinished purchase is back.'),
      for (final q in _queue.reversed)
        if (q.state != SendState.synced) _queued(q),
      WebCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          OutlinedButton.icon(
            onPressed: _pickCompany,
            icon: const Icon(Icons.business_rounded),
            label: Text(_draft.supplierName.isEmpty ? 'Choose company (supplier)' : _draft.supplierName, maxLines: 2, overflow: TextOverflow.ellipsis),
          ),
          const SizedBox(height: 10),
          _text('invoice', 'Supplier invoice #', _draft.invoiceNo, (v) => _draft.invoiceNo = v),
        ]),
      ),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(
          child: TextField(
            controller: _search,
            onChanged: (_) => setState(() {}),
            decoration: const InputDecoration(hintText: 'Product name, code or barcode', prefixIcon: Icon(Icons.search_rounded)),
            textInputAction: TextInputAction.search,
            onSubmitted: (v) {
              final p = catalog.byCode(v);
              if (p != null) _add(p);
            },
          ),
        ),
        const SizedBox(width: 8),
        FilledButton.icon(onPressed: _scan, icon: const Icon(Icons.qr_code_scanner_rounded), label: const Text('Scan')),
      ]),
      const SizedBox(height: 8),
      OutlinedButton.icon(onPressed: _photo, icon: const Icon(Icons.document_scanner_outlined, size: 20), label: const Text("Add from a photo of the supplier's bill")),
      for (final p in matches)
        Material(
          color: Colors.white,
          child: ListTile(
            title: Text(p.name),
            subtitle: Text('${p.code} · ${p.company} · in stock ${qty(p.stock)}'),
            trailing: const Icon(Icons.add_circle_outline_rounded, color: mavinAccent),
            onTap: () => _add(p),
          ),
        ),
      if (_search.text.trim().isNotEmpty && matches.isEmpty) const Padding(padding: EdgeInsets.all(12), child: Text('No product matches.', style: TextStyle(color: muted))),
      const SizedBox(height: 10),
      for (final l in _draft.lines) Padding(padding: const EdgeInsets.only(bottom: 10), child: _line(catalog, l)),
      if (_draft.lines.isNotEmpty && catalog.allows('payments.receive'))
        WebCard(
          child: Row(children: [
            Expanded(child: _text('paid', 'Paid now', _draft.paid, (v) => _draft.paid = v, number: true)),
            const SizedBox(width: 10),
            DropdownButton<String>(
              value: _draft.method,
              items: const [
                DropdownMenuItem(value: 'cash', child: Text('Cash')),
                DropdownMenuItem(value: 'bank', child: Text('Bank')),
                DropdownMenuItem(value: 'cheque', child: Text('Cheque')),
                DropdownMenuItem(value: 'digital', child: Text('Digital')),
              ],
              onChanged: (v) {
                _draft.method = v!;
                _changed();
              },
            ),
          ]),
        ),
      const SizedBox(height: 10),
      for (final q in _queue.reversed)
        if (q.state == SendState.synced) _queued(q),
    ]);
  }

  Widget _text(String id, String label, String value, void Function(String) set, {bool number = false, bool enabled = true}) => TextFormField(
        key: ValueKey('$id.$_rev'),
        initialValue: value,
        enabled: enabled,
        keyboardType: number ? const TextInputType.numberWithOptions(decimal: true) : TextInputType.text,
        inputFormatters: number ? numberInput : null,
        textInputAction: TextInputAction.next,
        decoration: InputDecoration(labelText: label),
        onChanged: (v) {
          set(v);
          _changed();
        },
      );

  Widget _line(DistCatalog catalog, DraftLine l) {
    final open = identical(l, _open);
    final k = identityHashCode(l);
    final product = catalog.products.where((p) => p.id == l.productId).firstOrNull;
    final mayPrice = (product?.cost ?? 0) <= 0 || catalog.allows('purchases.edit_price');
    final summary = [
      '${l.qty.isEmpty ? '0' : l.qty} ${l.unit}',
      if (l.bonus.isNotEmpty) '+${l.bonus} bonus',
      '@ ${l.cost.isEmpty ? '-' : l.cost}',
      if (l.batch.isNotEmpty) 'batch ${l.batch}',
    ].join(' ');
    Widget pair(Widget a, Widget b) => Padding(
          padding: const EdgeInsets.only(top: 10),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Expanded(child: a), const SizedBox(width: 10), Expanded(child: b)]),
        );
    return WebCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        InkWell(
          onTap: () => setState(() => _open = open ? null : l),
          child: Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(l.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                Text(summary, style: const TextStyle(color: muted, fontSize: 12.5)),
              ]),
            ),
            IconButton(
              tooltip: 'Remove ${l.name}',
              icon: const Icon(Icons.close_rounded, color: muted),
              onPressed: () {
                _draft.lines.remove(l);
                _changed();
              },
            ),
          ]),
        ),
        if (open) ...[
          pair(_text('$k.qty', 'Quantity', l.qty, (v) => l.qty = v, number: true), _text('$k.bonus', 'Bonus', l.bonus, (v) => l.bonus = v, number: true)),
          pair(_text('$k.cost', 'Purchase rate', l.cost, (v) => l.cost = v, number: true, enabled: mayPrice), _text('$k.batch', 'Batch', l.batch, (v) => l.batch = v)),
          const SizedBox(height: 10),
          OutlinedButton.icon(
            icon: const Icon(Icons.event_rounded),
            label: Text(l.expiry.isEmpty ? 'Expiry date' : 'Expiry ${l.expiry}'),
            onPressed: () async {
              final now = DateTime.now();
              final d = await showDatePicker(context: context, initialDate: DateTime.tryParse(l.expiry) ?? now, firstDate: DateTime(now.year - 2), lastDate: DateTime(now.year + 15));
              if (d == null || !mounted) return;
              l.expiry = '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
              _changed();
            },
          ),
          if (catalog.allows('purchases.discount')) ...[
            pair(_text('$k.disc', 'Discount %', l.discPct, (v) => l.discPct = v, number: true), _text('$k.extra', 'Extra disc %', l.extraPct, (v) => l.extraPct = v, number: true)),
            Padding(padding: const EdgeInsets.only(top: 10), child: _text('$k.rs', 'Discount Rs', l.discount, (v) => l.discount = v, number: true)),
          ],
          if (catalog.allows('purchases.edit_tax')) Padding(padding: const EdgeInsets.only(top: 10), child: _text('$k.tax', 'Sales tax %', l.tax, (v) => l.tax = v, number: true)),
          Align(alignment: Alignment.centerRight, child: TextButton.icon(onPressed: _scan, icon: const Icon(Icons.qr_code_scanner_rounded), label: const Text('Scan next'))),
        ],
      ]),
    );
  }

  Widget _queued(QueuedPurchase q) => QueuedCard(
        state: q.state,
        done: 'Purchase #${q.docNo} saved',
        detail: '${q.draft.supplierName} · ${q.draft.lines.length} line(s)${q.total == null ? '' : ' · ${rs(q.total!)}'}',
        error: q.error,
        onCorrect: () async {
          if (!_draft.isEmpty && !await confirmDiscard(context, 'purchase now on screen')) return;
          await _purchases.remove(q);
          final all = [...await _purchases.items()];
          if (!mounted) return;
          _draft = q.draft;
          _open = null;
          _rev++;
          _queue = all;
          _changed();
        },
        onRetry: () async {
          await _purchases.retry(q);
          await _send();
        },
      );

  Widget _bar() {
    final owed = _totals?['owed'] as num?;
    return Material(
      color: Colors.white,
      child: SafeArea(
        top: false,
        child: Padding(
          padding: EdgeInsets.fromLTRB(12, 8, 12, 8 + MediaQuery.viewInsetsOf(context).bottom),
          child: Row(children: [
            Expanded(
              child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${_draft.lines.length} line(s)', style: const TextStyle(color: muted, fontSize: 12.5)),
                Text(owed == null ? 'Total on save' : rs(owed.toDouble()), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 18)),
              ]),
            ),
            GradientButton(label: 'Save purchase', icon: Icons.check_rounded, busy: _saving, onPressed: _draft.lines.isEmpty ? null : _save),
          ]),
        ),
      ),
    );
  }
}
