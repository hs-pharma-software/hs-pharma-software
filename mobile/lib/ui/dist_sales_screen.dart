import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/api.dart';
import '../core/dist_sales.dart';
import '../core/format.dart';
import '../main.dart';
import 'dist_common.dart';
import 'dist_order_screen.dart';
import 'dist_pdf.dart';
import 'states.dart';
import 'theme.dart';

/// A distributor's sales invoices and credit notes.
class DistSalesScreen extends StatefulWidget {
  const DistSalesScreen({super.key, this.embedded = false});

  /// On a bottom tab: no top bar of its own.
  final bool embedded;

  @override
  State<DistSalesScreen> createState() => _DistSalesScreenState();
}

class _DistSalesScreenState extends State<DistSalesScreen> {
  String _type = 'sale';
  DateTimeRange? _range;
  final _search = TextEditingController();
  Timer? _typing;
  List<Map<String, dynamic>>? _rows;
  Object? _error;
  int _waiting = 0;
  int _asked = 0;
  late final _state = AppScope.read(context);

  @override
  void initState() {
    super.initState();
    _load();
    _flush();
  }

  @override
  void dispose() {
    _typing?.cancel();
    _search.dispose();
    super.dispose();
  }

  Future<void> _flush() async {
    final queue = _state.orderQueue;
    await queue.send();
    final n = (await queue.items()).where((q) => q.draft.kind == OrderKind.sale && q.state != SendState.synced).length;
    if (mounted) setState(() => _waiting = n);
  }

  static String _iso(DateTime d) => '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  Future<void> _load() async {
    final asked = ++_asked;
    try {
      final r = await _state.api.get('/api/app/dist/', {
        'what': 'docs',
        'type': _type,
        if (_search.text.trim().isNotEmpty) 'search': _search.text.trim(),
        if (_range != null) 'from': _iso(_range!.start),
        if (_range != null) 'to': _iso(_range!.end),
      });
      if (!mounted || asked != _asked) return;
      setState(() {
        _rows = (r['rows'] as List? ?? const []).cast<Map<String, dynamic>>();
        _error = null;
      });
    } on ApiException catch (e) {
      if (mounted && asked == _asked) setState(() => _error = e);
    }
  }

  void _reload() {
    setState(() => _rows = null);
    _load();
  }

  Future<void> _open(Widget page) async {
    await Navigator.push(context, MaterialPageRoute(builder: (_) => page));
    if (!mounted) return;
    await _flush();
    await _load();
  }

  Future<void> _dates() async {
    final now = DateTime.now();
    final r = await showDateRangePicker(context: context, firstDate: DateTime(now.year - 5), lastDate: DateTime(now.year, 12, 31), initialDateRange: _range);
    if (r == null) return;
    _range = r;
    _reload();
  }

  @override
  Widget build(BuildContext context) {
    final rows = _rows;
    return Scaffold(
      appBar: widget.embedded ? null : AppBar(title: const Text('Sales')),
      floatingActionButton: FloatingActionButton.extended(
        heroTag: null,
        onPressed: () => _open(const DistOrderScreen(kind: OrderKind.sale)),
        icon: const Icon(Icons.add_rounded),
        label: const Text('New invoice'),
      ),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 0),
          child: Column(children: [
            SizedBox(
              width: double.infinity,
              child: SegmentedButton<String>(
                showSelectedIcon: false,
                segments: const [ButtonSegment(value: 'sale', label: Text('Invoices')), ButtonSegment(value: 'sale_return', label: Text('Returns'))],
                selected: {_type},
                onSelectionChanged: (v) {
                  _type = v.first;
                  _reload();
                },
              ),
            ),
            const SizedBox(height: 8),
            Row(children: [
              Expanded(
                child: TextField(
                  controller: _search,
                  decoration: const InputDecoration(hintText: 'Number or customer', prefixIcon: Icon(Icons.search_rounded)),
                  onChanged: (_) {
                    _typing?.cancel();
                    _typing = Timer(const Duration(milliseconds: 400), _reload);
                  },
                ),
              ),
              IconButton(tooltip: 'Choose dates', onPressed: _dates, icon: const Icon(Icons.date_range_rounded)),
              if (_range != null)
                IconButton(
                  tooltip: 'All dates',
                  onPressed: () {
                    _range = null;
                    _reload();
                  },
                  icon: const Icon(Icons.event_busy_rounded),
                ),
            ]),
          ]),
        ),
        Expanded(
          child: rows == null
              ? (_error == null ? const LoadingRows() : StateMessage.error(_error!, onRetry: _reload))
              : RefreshIndicator(
                  onRefresh: () async {
                    await _flush();
                    await _load();
                  },
                  child: ListView(padding: const EdgeInsets.fromLTRB(12, 10, 12, 90), children: [
                    if (_waiting > 0)
                      DistBanner(Icons.cloud_upload_outlined, '$_waiting invoice(s) on this phone not yet saved.', action: 'Show', onAction: () => _open(const DistOrderScreen(kind: OrderKind.sale))),
                    if (_error != null) DistBanner(Icons.wifi_off_rounded, '$_error'),
                    if (rows.isEmpty) const Padding(padding: EdgeInsets.all(32), child: Center(child: Text('Nothing here yet.', style: TextStyle(color: muted)))),
                    for (final d in rows)
                      DocRow(
                        title: '${d['party']}',
                        detail: '#${d['no']} · ${dayMonthYear('${d['date']}')}',
                        amount: rs(d['total'] as num),
                        pill: _type == 'sale' ? ((d['balance'] as num) > 0 ? Pill('Due ${rs(d['balance'] as num)}', noStock) : const Pill('Paid', saleGreen)) : null,
                        onTap: () => _open(DistDocScreen(id: '${d['id']}')),
                      ),
                  ]),
                ),
        ),
      ]),
    );
  }
}

/// One invoice or credit note: print, share, receive money, take goods back.
class DistDocScreen extends StatefulWidget {
  const DistDocScreen({super.key, required this.id});
  final String id;
  @override
  State<DistDocScreen> createState() => _DistDocScreenState();
}

class _DistDocScreenState extends State<DistDocScreen> {
  Map<String, dynamic>? _data;
  Object? _error;
  late final _state = AppScope.read(context);

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final d = await _state.api.get('/api/app/dist/', {'what': 'doc', 'id': widget.id});
      if (mounted) {
        setState(() {
          _data = d;
          _error = null;
        });
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  Future<void> _pdf(Future<void> Function(String, Map<String, dynamic>, List<Map<String, dynamic>>) make) async {
    final data = _data!;
    try {
      await make(_state.boot!.businessName, data['doc'] as Map<String, dynamic>, (data['items'] as List).cast<Map<String, dynamic>>());
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('The PDF could not be made: $e')));
    }
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    if (data == null) {
      return Scaffold(
        appBar: AppBar(title: const Text('Invoice')),
        body: _error == null ? const Center(child: CircularProgressIndicator()) : StateMessage.error(_error!, onRetry: _load),
      );
    }
    final doc = data['doc'] as Map<String, dynamic>;
    final items = (data['items'] as List).cast<Map<String, dynamic>>();
    final can = data['can'] as Map<String, dynamic>;
    final sale = doc['type'] == 'sale';
    final balance = (doc['balance'] ?? 0) as num;
    num v(String k) => (doc[k] ?? 0) as num;
    final mobile = '${doc['mobile'] ?? ''}';
    return Scaffold(
      appBar: AppBar(title: Text('${sale ? 'Invoice' : 'Credit note'} #${doc['no']}'), actions: [
        IconButton(tooltip: 'Share PDF', onPressed: () => _pdf(shareDistDoc), icon: const Icon(Icons.share_rounded)),
        IconButton(tooltip: 'Print', onPressed: () => _pdf(printDistDoc), icon: const Icon(Icons.print_outlined)),
      ]),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.all(12), children: [
          WebCard(
            child: Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${doc['party']}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                  Text(dayMonthYear('${doc['date']}'), style: const TextStyle(color: muted, fontSize: 12.5)),
                  if (doc['address'] != null) Text('${doc['address']}', style: const TextStyle(color: muted, fontSize: 12.5)),
                ]),
              ),
              if (mobile.isNotEmpty) IconButton(tooltip: 'Call $mobile', onPressed: () => launchUrl(Uri.parse('tel:$mobile')), icon: const Icon(Icons.call_outlined)),
            ]),
          ),
          const SizedBox(height: 10),
          for (final i in items)
            DocRow(
              title: '${i['name']}',
              detail: [
                '${qty(i['qty'] as num)} ${i['unit'] ?? ''}${(i['bonus'] as num) > 0 ? ' +${qty(i['bonus'] as num)} free' : ''} @ ${plain(i['price'] as num)}',
                if ((i['discount'] as num) > 0) 'discount ${rs(i['discount'] as num)}',
                if (i['batch'] != null) 'batch ${i['batch']}',
              ].join(' · '),
              amount: rs(i['total'] as num),
            ),
          WebCard(
            child: Column(children: [
              FigureRow('Gross', rs(v('gross'))),
              FigureRow('Discount', rs(v('discount'))),
              if (v('tax') > 0) FigureRow('Sales tax', rs(v('tax'))),
              if (v('wht') > 0) FigureRow('Withholding (${plain(v('whtRate'))}%)', rs(v('wht'))),
              FigureRow(sale ? 'Payable' : 'Credit', rs(v('payable')), strong: true),
              if (sale) FigureRow('Paid', rs(v('paid'))),
              if (sale) FigureRow('Balance', rs(balance), strong: true),
            ]),
          ),
          if (sale) ...[
            const SizedBox(height: 12),
            if (can['pay'] == true && balance > 0)
              GradientButton(
                label: 'Receive payment',
                icon: Icons.payments_outlined,
                expand: true,
                onPressed: () async {
                  if (await takePayment(context, docId: widget.id, balance: balance.toDouble())) await _load();
                },
              ),
            if (can['return'] == true && items.any((i) => (i['returnable'] as num) > 0))
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: OutlinedButton.icon(
                  icon: const Icon(Icons.assignment_return_outlined),
                  label: const Text('Return items'),
                  onPressed: () async {
                    if (await makeReturn(context, docId: widget.id, items: items)) await _load();
                  },
                ),
              ),
          ],
        ]),
      ),
    );
  }
}
