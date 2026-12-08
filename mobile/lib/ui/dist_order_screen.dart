import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../core/api.dart';
import '../core/dist_sales.dart';
import '../core/format.dart';
import '../main.dart';
import 'dist_common.dart';
import 'dist_sales_screen.dart';
import 'duty_screen.dart';
import 'form_bits.dart';
import 'scanner_page.dart';
import 'theme.dart';

/// A distributor's new sales invoice or booking: customer, products by search
/// or camera, quantities, then Save. What is typed is kept on the phone as it is
/// typed; Save puts it in the phone's queue and sends it, so without internet it
/// waits there and is sent once later.
class DistOrderScreen extends StatefulWidget {
  const DistOrderScreen({super.key, required this.kind, this.camera});
  final OrderKind kind;

  /// Replaces the camera in tests.
  final Widget Function(void Function(String code) detected)? camera;

  @override
  State<DistOrderScreen> createState() => _DistOrderScreenState();
}

class _DistOrderScreenState extends State<DistOrderScreen> {
  SellCatalog? _catalog;
  late OrderDraft _draft = OrderDraft(kind: widget.kind);
  List<QueuedOrder> _queue = const [];
  Object? _error;
  bool _restored = false;
  bool _offline = false;
  bool _saving = false;
  OrderLine? _open;
  Map<String, dynamic>? _totals;
  String? _totalsError;
  Map<String, dynamic>? _check;
  Timer? _previewTimer;
  int _previewAsked = 0;

  /// Bumped when a value changes from outside its field (a scan, a new draft).
  int _rev = 0;
  final _search = TextEditingController();

  late final _state = AppScope.read(context);
  late final _store = _state.localStore;
  late final _orders = _state.orderQueue;

  bool get _sale => widget.kind == OrderKind.sale;
  String get _what => _sale ? 'invoice' : 'booking';
  String get _draftName => '${_what}_draft';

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
    final kept = await _store.read(_draftName);
    if (kept != null) {
      final d = OrderDraft.fromJson(kept);
      if (!d.isEmpty && d.kind == widget.kind) {
        _draft = d;
        _restored = true;
      }
    }
    final cached = await _store.read('sell_catalog');
    if (cached != null) _catalog = SellCatalog.fromJson(cached);
    _queue = await _mine();
    if (!mounted) return;
    setState(() {});
    await _refresh();
    await _send();
  }

  Future<List<QueuedOrder>> _mine() async => (await _orders.items()).where((q) => q.draft.kind == widget.kind).toList();

  Future<void> _refresh() async {
    try {
      final answer = await _state.api.get('/api/app/dist/', {'what': 'sales'});
      await _store.write('sell_catalog', answer);
      if (!mounted) return;
      setState(() {
        _catalog = SellCatalog.fromJson(answer);
        _offline = false;
        _error = null;
      });
      _askTotals();
      await _checkPlace();
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _offline = e.offline;
        if (_catalog == null || !e.offline) _error = e;
      });
    }
  }

  Future<void> _send() async {
    await _orders.send();
    final all = await _mine();
    if (!mounted) return;
    // Something got through while the screen said "No internet": read the products again.
    final back = _offline && all.any((q) => q.state != SendState.pending);
    setState(() => _queue = all);
    if (back) await _refresh();
  }

  /// A booking taken by a salesman may need him to be at the shop.
  Future<void> _checkPlace() async {
    final id = _draft.customerId;
    if (_sale || id.isEmpty || _catalog?.salesmanId == null) return;
    try {
      final r = await _state.api.get('/api/app/dist/', {'what': 'check', 'id': id});
      if (mounted && id == _draft.customerId) setState(() => _check = r);
    } on ApiException {
      // Offline or refused: Submit says why.
    }
  }

  /// Every change is kept at once, then the server works out the totals.
  void _changed() {
    setState(() {
      _totals = null;
      _totalsError = null;
    });
    unawaited(_store.write(_draftName, _draft.toJson()));
    _askTotals();
  }

  void _askTotals() {
    _previewTimer?.cancel();
    final asked = ++_previewAsked;
    final c = _catalog;
    if (c == null || !c.allows(_sale ? 'invoices.create' : 'bookings.create') || _draft.problem != null) return;
    _previewTimer = Timer(const Duration(milliseconds: 500), () async {
      try {
        final t = await _state.api.post('/api/app/dist/', {'action': '${_sale ? 'sale' : 'booking'}-preview', 'input': _draft.toInput()});
        if (mounted && asked == _previewAsked) setState(() => _totals = t);
      } on ApiException catch (e) {
        // Why it would be refused is worth seeing before Save; no internet is already said.
        if (mounted && asked == _previewAsked && !e.offline) setState(() => _totalsError = e.message);
      }
    });
  }

  void _say(String text) => ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));

  void _add(SellProduct p) {
    final line = OrderLine.of(p);
    _draft.lines.add(line);
    _search.clear();
    _open = line;
    _rev++;
    _changed();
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
    await Navigator.push(context, MaterialPageRoute(builder: (_) => ScannerPage(camera: widget.camera, onCode: _scanned)));
  }

  Future<void> _pickCustomer() async {
    final c = await pickFrom<SellCustomer>(context, 'Customer', _catalog!.customers, (c) => c.name, (c) => [c.code, c.mobile, c.address].where((x) => x.isNotEmpty).join(' · '));
    if (c == null) return;
    _draft.customerId = c.id;
    _draft.customerName = c.name;
    _check = null;
    _changed();
    await _checkPlace();
  }

  Future<void> _pickBatch(OrderLine l) async {
    final List<Map<String, dynamic>> batches;
    try {
      final r = await _state.api.get('/api/app/dist/', {'what': 'stock', 'id': l.productId});
      batches = (r['batches'] as List? ?? const []).cast<Map<String, dynamic>>();
    } on ApiException catch (e) {
      if (mounted) _say(e.message);
      return;
    }
    if (!mounted) return;
    final auto = <String, dynamic>{};
    final b = await pickFrom<Map<String, dynamic>>(
      context,
      'Batch',
      [auto, ...batches],
      (b) => identical(b, auto) ? 'Automatic (earliest expiry first)' : 'Batch ${b['batchNo'] ?? '-'}',
      (b) => identical(b, auto) ? '' : 'In stock ${qty(b['qty'] as num)}${b['expiry'] == null ? '' : ' · expires ${b['expiry']}'}',
    );
    if (b == null) return;
    l.batch = '${b['batchNo'] ?? ''}';
    l.expiry = '${b['expiry'] ?? ''}';
    _changed();
  }

  Future<void> _save({bool submit = false}) async {
    _draft.submit = submit;
    final problem = _draft.problem;
    if (problem != null) return _say(problem);
    setState(() => _saving = true);
    // In the queue first, then the draft is dropped: a stop in between loses nothing.
    final queued = await _orders.add(_draft);
    await _store.delete(_draftName);
    _draft = OrderDraft(kind: widget.kind);
    _open = null;
    _totals = null;
    _check = null;
    _restored = false;
    _rev++;
    await _send();
    if (!mounted) return;
    setState(() => _saving = false);
    _say(switch (queued.state) {
      SendState.synced when queued.note != null => 'Booking #${queued.docNo} saved as a draft, not submitted: ${queued.note}',
      SendState.synced => _sale ? 'Saved as invoice #${queued.docNo}.' : 'Booking #${queued.docNo} ${submit ? 'submitted' : 'saved'}.',
      SendState.pending => 'Kept on this phone. It is sent when MAVIN.pk can be reached.',
      _ => 'Not saved: ${queued.error}',
    });
  }

  Future<void> _discard() async {
    if (!await confirmDiscard(context, _what)) return;
    await _store.delete(_draftName);
    if (!mounted) return;
    setState(() {
      _draft = OrderDraft(kind: widget.kind);
      _open = null;
      _totals = null;
      _check = null;
      _restored = false;
      _rev++;
    });
  }

  @override
  Widget build(BuildContext context) {
    final catalog = _catalog;
    final refused = catalog != null && !catalog.allows(_sale ? 'invoices.create' : 'bookings.create');
    return Scaffold(
      appBar: AppBar(title: Text('New $_what'), actions: [
        if (!_draft.isEmpty) IconButton(tooltip: 'Discard this $_what', icon: const Icon(Icons.delete_outline_rounded), onPressed: _discard),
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
          : refused
              ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text('This login is not allowed to make ${_sale ? 'invoices' : 'bookings'}.', textAlign: TextAlign.center)))
              : _form(catalog),
      bottomNavigationBar: catalog == null || refused ? null : _bar(catalog),
    );
  }

  Widget _form(SellCatalog catalog) {
    final matches = catalog.search(_search.text);
    final offDuty = !_sale && catalog.salesmanId != null && catalog.locationRequired && !_state.duty.onDuty;
    final place = _check;
    return ListView(padding: const EdgeInsets.fromLTRB(12, 12, 12, 24), keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag, children: [
      if (_offline) const DistBanner(Icons.wifi_off_rounded, 'No internet. Using the products and customers kept on this phone.'),
      if (_restored) DistBanner(Icons.restore_rounded, 'Your unfinished $_what is back.'),
      if (_error != null) DistBanner(Icons.error_outline_rounded, '$_error'),
      if (offDuty)
        DistBanner(Icons.location_off_outlined, 'Go on duty to submit bookings.', action: 'Duty', onAction: () async {
          await Navigator.push(context, MaterialPageRoute(builder: (_) => const DutyScreen()));
          if (!mounted) return;
          setState(() {});
          await _checkPlace();
        }),
      if (!offDuty && place != null && place['required'] == true && place['ok'] != true)
        DistBanner(Icons.wrong_location_outlined, '${place['reason'] ?? 'You are not at this shop.'}', action: 'Check again', onAction: _checkPlace),
      for (final q in _queue.reversed)
        if (q.state != SendState.synced) _queued(q),
      WebCard(
        child: OutlinedButton.icon(
          onPressed: _pickCustomer,
          icon: const Icon(Icons.storefront_rounded),
          label: Text(_draft.customerName.isEmpty ? 'Choose customer' : _draft.customerName, maxLines: 2, overflow: TextOverflow.ellipsis),
        ),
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
      for (final p in matches)
        Material(
          color: Colors.white,
          child: ListTile(
            title: Text(p.name),
            subtitle: Text(['${p.code} · ${rs(p.price)} · in stock ${qty(p.stock)}', ?catalog.offer(p.id)].join('\n')),
            trailing: const Icon(Icons.add_circle_outline_rounded, color: mavinAccent),
            onTap: () => _add(p),
          ),
        ),
      if (_search.text.trim().isNotEmpty && matches.isEmpty) const Padding(padding: EdgeInsets.all(12), child: Text('No product matches.', style: TextStyle(color: muted))),
      const SizedBox(height: 10),
      for (var i = 0; i < _draft.lines.length; i++) Padding(padding: const EdgeInsets.only(bottom: 10), child: _line(catalog, i)),
      if (_draft.lines.isNotEmpty) _footer(catalog),
      const SizedBox(height: 10),
      for (final q in _queue.reversed)
        if (q.state == SendState.synced) _queued(q),
    ]);
  }

  Widget _footer(SellCatalog catalog) {
    final t = _totals;
    num v(String k) => (t?[k] ?? 0) as num;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      WebCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          _text('notes', _sale ? 'Description (optional)' : 'Notes (optional)', _draft.notes, (v) => _draft.notes = v),
          if (_sale && catalog.allows('invoices.discount'))
            Padding(padding: const EdgeInsets.only(top: 10), child: _text('billDisc', 'Bill discount Rs', _draft.billDiscount, (v) => _draft.billDiscount = v, number: true)),
          if (_sale && catalog.allows('invoices.edit_wht_rate')) ...[
            Padding(padding: const EdgeInsets.only(top: 10), child: _text('wht', 'Withholding % (blank: automatic)', _draft.whtRate, (v) => _draft.whtRate = v, number: true)),
            if (_draft.whtRate.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 10), child: _text('whtWhy', 'Reason for the rate', _draft.whtReason, (v) => _draft.whtReason = v)),
          ],
          if (_sale && catalog.allows('payments.receive'))
            Padding(
              padding: const EdgeInsets.only(top: 10),
              child: Row(children: [
                Expanded(child: _text('paid', 'Received now', _draft.paid, (v) => _draft.paid = v, number: true)),
                const SizedBox(width: 10),
                MethodPicker(
                  value: _draft.method,
                  onChanged: (v) {
                    _draft.method = v;
                    _changed();
                  },
                ),
              ]),
            ),
        ]),
      ),
      if (_totalsError != null) Padding(padding: const EdgeInsets.only(top: 10), child: DistBanner(Icons.error_outline_rounded, _totalsError!)),
      if (t != null) ...[
        const SizedBox(height: 10),
        WebCard(
          child: Column(children: [
            FigureRow('Gross', rs(v('gross'))),
            FigureRow('Discount', rs(v('discount'))),
            if (v('tax') > 0) FigureRow('Sales tax', rs(v('tax'))),
            if (v('wht') > 0) FigureRow('Withholding (${plain(v('rate'))}%)', rs(v('wht'))),
            FigureRow(_sale ? 'Payable' : 'Total', rs(v('payable')), strong: true),
          ]),
        ),
      ],
    ]);
  }

  Widget _text(String id, String label, String value, void Function(String) set, {bool number = false, bool enabled = true, String? hint}) => TextFormField(
        key: ValueKey('$id.$_rev'),
        initialValue: value,
        enabled: enabled,
        keyboardType: number ? const TextInputType.numberWithOptions(decimal: true) : TextInputType.text,
        inputFormatters: number ? numberInput : null,
        textInputAction: TextInputAction.next,
        decoration: InputDecoration(labelText: label, hintText: hint, floatingLabelBehavior: hint == null ? null : FloatingLabelBehavior.always),
        onChanged: (v) {
          set(v);
          _changed();
        },
      );

  Widget _line(SellCatalog catalog, int index) {
    final l = _draft.lines[index];
    final open = identical(l, _open);
    final k = identityHashCode(l);
    final product = catalog.product(l.productId);
    // The preview answers line by line, in the order sent.
    final priced = (_totals?['lines'] as List?)?.elementAtOrNull(index) as Map<String, dynamic>?;
    final bonus = priced == null ? double.tryParse(l.bonus) ?? 0 : (priced['bonus'] as num);
    final price = l.price.isNotEmpty ? l.price : plain(product?.price ?? 0);
    final summary = [
      '${l.qty.isEmpty ? '0' : l.qty} ${l.unit}',
      if (bonus > 0) '+${plain(bonus)} free',
      '@ $price',
      if (priced != null) '= ${rs(priced['total'] as num)}',
      if (l.batch.isNotEmpty) '· batch ${l.batch}',
    ].join(' ');
    Widget pair(Widget a, Widget b) => Padding(
          padding: const EdgeInsets.only(top: 10),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Expanded(child: a), const SizedBox(width: 10), Expanded(child: b)]),
        );
    final offer = catalog.offer(l.productId);
    return WebCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        InkWell(
          onTap: () => setState(() => _open = open ? null : l),
          child: Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(l.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                Text(summary, style: const TextStyle(color: muted, fontSize: 12.5)),
                if (priced?['short'] == true) Text('Only ${qty(priced!['stock'] as num)} in stock', style: const TextStyle(color: noStock, fontSize: 12.5)),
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
          if (offer != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text('Scheme: $offer', style: const TextStyle(color: saleGreen, fontSize: 12.5, fontWeight: FontWeight.w600))),
          pair(
            _text('$k.qty', 'Quantity', l.qty, (v) => l.qty = v, number: true),
            _text('$k.bonus', 'Bonus', l.bonus, (v) => l.bonus = v, number: true, hint: 'scheme'),
          ),
          pair(
            _text('$k.price', 'Rate', l.price, (v) => l.price = v, number: true, enabled: catalog.allows('invoices.edit_price'), hint: plain(product?.price ?? 0)),
            _text('$k.rs', 'Discount Rs', l.discount, (v) => l.discount = v, number: true, enabled: catalog.allows('invoices.discount')),
          ),
          if (catalog.allows('invoices.discount'))
            pair(
              _text('$k.disc', 'Discount %', l.discPct, (v) => l.discPct = v, number: true),
              _text('$k.extra', 'Extra disc %', l.extraPct, (v) => l.extraPct = v, number: true, hint: 'scheme'),
            ),
          const SizedBox(height: 6),
          Wrap(alignment: WrapAlignment.end, children: [
            if (_sale) TextButton.icon(onPressed: () => _pickBatch(l), icon: const Icon(Icons.layers_outlined), label: Text(l.batch.isEmpty ? 'Batch: automatic' : 'Batch ${l.batch}')),
            TextButton.icon(onPressed: _scan, icon: const Icon(Icons.qr_code_scanner_rounded), label: const Text('Scan next')),
          ]),
        ],
      ]),
    );
  }

  Widget _queued(QueuedOrder q) => QueuedCard(
        state: q.state,
        done: '${_sale ? 'Invoice' : 'Booking'} #${q.docNo} saved',
        detail: '${q.draft.customerName} · ${q.draft.lines.length} line(s)${q.total == null ? '' : ' · ${rs(q.total!)}'}',
        error: q.error,
        note: q.note == null ? null : 'Not submitted: ${q.note}',
        onOpen: _sale && q.docId != null ? () => Navigator.push(context, MaterialPageRoute(builder: (_) => DistDocScreen(id: q.docId!))) : null,
        onCorrect: () async {
          if (!_draft.isEmpty && !await confirmDiscard(context, '$_what now on screen')) return;
          await _orders.remove(q);
          final all = await _mine();
          if (!mounted) return;
          _draft = q.draft;
          _open = null;
          _rev++;
          _queue = all;
          _changed();
          await _checkPlace();
        },
        onRetry: () async {
          await _orders.retry(q);
          await _send();
        },
      );

  Widget _bar(SellCatalog catalog) {
    final payable = _totals?['payable'] as num?;
    final empty = _draft.lines.isEmpty;
    return Material(
      color: Colors.white,
      child: SafeArea(
        top: false,
        child: Padding(
          padding: EdgeInsets.fromLTRB(12, 8, 12, 8 + MediaQuery.viewInsetsOf(context).bottom),
          // On a narrow phone or with large text the buttons move under the total.
          child: SizedBox(
            width: double.infinity,
            child: Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.center, spacing: 10, runSpacing: 6, children: [
              Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${_draft.lines.length} line(s)', style: const TextStyle(color: muted, fontSize: 12.5)),
                Text(payable == null ? 'Total on save' : rs(payable), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 17)),
              ]),
              Wrap(spacing: 8, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
                if (_sale)
                  GradientButton(label: 'Save invoice', icon: Icons.check_rounded, busy: _saving, onPressed: empty ? null : _save)
                else if (!catalog.allows('bookings.submit'))
                  GradientButton(label: 'Save booking', icon: Icons.check_rounded, busy: _saving, onPressed: empty ? null : _save)
                else ...[
                  OutlinedButton(onPressed: empty || _saving ? null : _save, child: const Text('Draft')),
                  GradientButton(label: 'Submit', icon: Icons.send_rounded, busy: _saving, onPressed: empty ? null : () => _save(submit: true)),
                ],
              ]),
            ]),
          ),
        ),
      ),
    );
  }
}
