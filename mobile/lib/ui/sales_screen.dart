import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../core/api.dart';
import '../core/fbr.dart';
import '../core/format.dart';
import '../core/models.dart';
import '../main.dart';
import 'invoice_actions.dart';
import 'shell.dart' show openNewInvoice;
import 'states.dart';
import 'theme.dart';

const _muted = Color(0xFF667085);

/// Sales: invoices newest first, search by invoice number, customer or phone,
/// All / Unpaid / Paid, pages of 50 as the list scrolls. Each invoice has its
/// actions behind ⋮, and an unpaid one a Mark paid button.
class SalesScreen extends StatefulWidget {
  const SalesScreen({super.key, this.embedded = false});

  /// A bottom tab (the frame shows the title): no top bar of its own.
  final bool embedded;

  @override
  State<SalesScreen> createState() => _SalesScreenState();
}

class _SalesScreenState extends State<SalesScreen> {
  final _search = TextEditingController();
  final _scroll = ScrollController();
  final List<InvoiceRow> _rows = [];
  int? _next = 0;
  bool _loading = false;
  Object? _error;
  Timer? _debounce;
  int _generation = 0;
  String _status = '';

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (_scroll.position.pixels > _scroll.position.maxScrollExtent - 400) _loadMore();
    });
    _reload();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _reload() async {
    _generation++;
    setState(() {
      _rows.clear();
      _next = 0;
      _error = null;
      _loading = false;
    });
    await _loadMore();
  }

  Future<void> _loadMore() async {
    if (_loading || _next == null) return;
    final gen = _generation;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final q = _search.text.trim();
      final page = InvoicePage.fromJson(await AppScope.read(context).api.get('/api/app/invoices/', {if (q.isNotEmpty) 'q': q, if (_status.isNotEmpty) 'status': _status, 'offset': '$_next'}));
      if (!mounted || gen != _generation) return;
      setState(() {
        _rows.addAll(page.rows);
        _next = page.nextOffset;
      });
    } on ApiException catch (e) {
      if (mounted && gen == _generation) setState(() => _error = e);
    } finally {
      if (mounted && gen == _generation) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final searching = _search.text.trim().isNotEmpty;
    Widget list;
    if (_rows.isEmpty && _loading) {
      list = const LoadingRows(height: 62);
    } else if (_rows.isEmpty && _error != null) {
      list = StateMessage.error(_error!, onRetry: _reload);
    } else if (_rows.isEmpty) {
      list = searching
          ? StateMessage(icon: Icons.search_off_rounded, title: 'No invoices match "${_search.text.trim()}"', detail: 'Search by invoice number, customer name or mobile.', action: 'Clear search', onAction: () {
              _search.clear();
              _reload();
            })
          : StateMessage(icon: Icons.receipt_long_outlined, title: switch (_status) { 'due' => 'No unpaid invoices', 'paid' => 'No paid invoices yet', _ => 'No invoices yet' });
    } else {
      list = RefreshIndicator(
        onRefresh: _reload,
        child: ListView.separated(
          controller: _scroll,
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(12, 12, 12, 12),
          itemCount: _rows.length + 1,
          separatorBuilder: (_, _) => const SizedBox(height: 8),
          itemBuilder: (context, i) {
            if (i == _rows.length) {
              if (_error != null) return TextButton(onPressed: _loadMore, child: const Text('Couldn\'t load more. Try again'));
              if (_next != null) return const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator()));
              return Padding(
                padding: const EdgeInsets.all(14),
                child: Text('${_rows.length} ${_rows.length == 1 ? 'invoice' : 'invoices'}', textAlign: TextAlign.center, style: const TextStyle(fontSize: 12, color: _muted)),
              );
            }
            return _InvoiceTile(row: _rows[i], onChanged: _reload);
          },
        ),
      );
    }
    final canNew = AppScope.of(context).boot?.section('invoices') != null;
    return Scaffold(
      appBar: widget.embedded ? null : AppBar(title: const Text('Invoices Details')),
      body: Column(children: [
        Container(
          color: Colors.white,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
            child: Row(children: [
              Expanded(child: TextField(
              controller: _search,
              onChanged: (_) {
                setState(() {});
                _debounce?.cancel();
                _debounce = Timer(const Duration(milliseconds: 300), _reload);
              },
              textInputAction: TextInputAction.search,
              decoration: InputDecoration(
                hintText: 'Invoice #, customer or mobile',
                prefixIcon: const Icon(Icons.search_rounded),
                suffixIcon: searching
                    ? IconButton(
                        tooltip: 'Clear search',
                        icon: const Icon(Icons.close_rounded),
                        onPressed: () {
                          _search.clear();
                          _reload();
                        },
                      )
                    : null,
              ),
            )),
              if (canNew) ...[
                const SizedBox(width: 10),
                GradientButton(label: MediaQuery.sizeOf(context).width < 380 ? 'New' : 'New Invoice', icon: Icons.add_rounded, height: 44, onPressed: () async {
                  await openNewInvoice(context);
                  if (mounted) _reload();
                }),
              ],
            ]),
          ),
        ),
        Container(
          color: Colors.white,
          alignment: Alignment.centerLeft,
          padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
          child: Wrap(spacing: 8, children: [
            for (final (value, label) in const [('', 'All'), ('due', 'Unpaid'), ('paid', 'Paid')])
              ChoiceChip(
                label: Text(label),
                selected: _status == value,
                onSelected: (_) {
                  if (_status == value) return;
                  _status = value;
                  _reload();
                },
              ),
          ]),
        ),
        const Divider(),
        Expanded(child: list),
      ]),
    );
  }
}

/// One invoice in the list: who, which, how much and whether it is paid.
class _InvoiceTile extends StatelessWidget {
  const _InvoiceTile({required this.row, required this.onChanged});
  final InvoiceRow row;
  final VoidCallback onChanged;

  Future<void> _view(BuildContext context) async {
    await Navigator.push(context, MaterialPageRoute(builder: (_) => InvoiceDetailScreen(id: row.id, no: row.no)));
    if (context.mounted) onChanged();
  }

  /// The invoice as MAVIN.pk has it now, with what this login may do with it.
  Future<InvoiceDetail?> _fetch(BuildContext context) async {
    final messenger = ScaffoldMessenger.of(context);
    try {
      return InvoiceDetail.fromJson(await AppScope.read(context).api.get('/api/app/invoices/', {'id': row.id}));
    } on ApiException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
      return null;
    }
  }

  Future<void> _pay(BuildContext context) async {
    final d = await _fetch(context);
    if (d == null || !context.mounted) return;
    if (!d.can.contains('markPaid')) {
      onChanged();
      return;
    }
    if (await markPaid(context, d) && context.mounted) onChanged();
  }

  Future<void> _menu(BuildContext context) async {
    final d = await _fetch(context);
    if (d == null || !context.mounted) return;
    final actions = [
      if (d.can.contains('markPaid'))
        InvoiceAction('Mark paid', Icons.check_circle_outline_rounded, saleGreen, (c) => markPaid(c, d)),
      ...invoiceActions(d),
      if (d.can.contains('delete'))
        InvoiceAction('Delete', Icons.delete_outline_rounded, noStock, (c) => deleteInvoice(c, d)),
    ];
    final chosen = await showModalBottomSheet<InvoiceAction>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('${row.no == null ? 'Invoice' : 'Invoice #${row.no}'} · ${row.customer}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
            const SizedBox(height: 12),
            ActionGrid(
              actions: [InvoiceAction('View', Icons.visibility_outlined, mavinNavy, (_) async => false), ...actions],
              onPressed: (a) => Navigator.pop(ctx, a),
            ),
          ]),
        ),
      ),
    );
    if (chosen == null || !context.mounted) return;
    if (chosen.label == 'View') return _view(context);
    if (await chosen.run(context) == true && context.mounted) onChanged();
  }

  @override
  Widget build(BuildContext context) {
    final due = row.balance > 0.004;
    final canPay = due && !(AppScope.of(context).boot?.deniedActions.contains('invoice.edit') ?? false);
    return WebCard(
      onTap: () => _view(context),
      padding: const EdgeInsets.fromLTRB(12, 12, 2, 12),
      child: Column(children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          ExcludeSemantics(
            child: Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(color: due ? amberHi : const Color(0xFFD1FAE5), borderRadius: BorderRadius.circular(12)),
              child: Icon(due ? Icons.schedule_rounded : Icons.check_rounded, size: 22, color: due ? const Color(0xFFB45309) : const Color(0xFF047857)),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(row.customer, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
              const SizedBox(height: 3),
              Wrap(spacing: 6, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
                Text('${row.no == null ? '' : '#${row.no} · '}${dayMonthYear(row.date)}', style: const TextStyle(fontSize: 12.5, color: _muted)),
                if (row.fbrNo != null) const _Badge('FBR', fg: Colors.white, bg: fbrGreen),
              ]),
            ]),
          ),
          const SizedBox(width: 8),
          ConstrainedBox(
            constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * .34),
            child: Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
              FittedBox(fit: BoxFit.scaleDown, child: Text(rs(row.payable), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15, fontFeatures: [FontFeature.tabularFigures()]))),
              const SizedBox(height: 4),
              FittedBox(fit: BoxFit.scaleDown, child: due ? _Badge('Due ${rs(row.balance)}', fg: const Color(0xFF92400E), bg: amberHi) : const _Badge('Paid', fg: Color(0xFF047857), bg: Color(0xFFD1FAE5))),
            ]),
          ),
          IconButton(tooltip: 'Actions', onPressed: () => _menu(context), icon: const Icon(Icons.more_vert_rounded, color: _muted)),
        ]),
        if (canPay)
          Align(
            alignment: Alignment.centerRight,
            child: Padding(
              padding: const EdgeInsets.only(top: 6, right: 10),
              child: OutlinedButton.icon(
                style: OutlinedButton.styleFrom(minimumSize: const Size(48, 40), foregroundColor: const Color(0xFF047857), side: const BorderSide(color: Color(0x33059669))),
                onPressed: () => _pay(context),
                icon: const Icon(Icons.check_circle_outline_rounded, size: 18),
                label: const Text('Mark paid'),
              ),
            ),
          ),
      ]),
    );
  }
}

class _Badge extends StatelessWidget {
  const _Badge(this.text, {required this.fg, required this.bg});
  final String text;
  final Color fg;
  final Color bg;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 1),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(20)),
        child: Text(text, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: fg)),
      );
}

/// One invoice: customer, items (loose sales shown as units) and the totals.
class InvoiceDetailScreen extends StatefulWidget {
  const InvoiceDetailScreen({super.key, required this.id, this.no});
  final String id;
  final int? no;

  @override
  State<InvoiceDetailScreen> createState() => _InvoiceDetailScreenState();
}

class _InvoiceDetailScreenState extends State<InvoiceDetailScreen> {
  InvoiceDetail? _d;
  Object? _error;
  bool _fbr = false;
  bool _fbrBusy = false;

  @override
  void initState() {
    super.initState();
    _load();
    fbrAvailable(AppScope.read(context).api).then((v) => mounted ? setState(() => _fbr = v) : null);
  }

  /// The website's "Submit to FBR" (InvoiceViewModal): once per invoice; the FBR number is saved on it.
  Future<void> _submitFbr() async {
    if (_fbrBusy) return;
    final no = _d?.head.no;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Submit invoice${no == null ? '' : ' #$no'} to FBR?'),
        content: const Text('MAVIN.pk sends this invoice to FBR Digital Invoicing. FBR keeps it; it cannot be taken back from here.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), style: FilledButton.styleFrom(backgroundColor: fbrGreen), child: const Text('Submit to FBR')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() => _fbrBusy = true);
    String title;
    String message;
    try {
      final r = await submitInvoiceToFbr(AppScope.read(context).api, widget.id);
      if (r.success) {
        title = 'Accepted by FBR';
        message = 'FBR invoice number: ${r.fbrInvoiceNo ?? '—'}';
      } else if (r.outcome == 'uncertain') {
        title = 'FBR\'s answer is not clear';
        message = r.error ?? 'Check in IRIS before sending it again.';
      } else {
        title = 'FBR did not accept it';
        message = r.error ?? 'FBR refused this invoice.';
      }
    } on ApiException catch (e) {
      title = 'Not sent to FBR';
      message = e.message;
    } finally {
      if (mounted) setState(() => _fbrBusy = false);
    }
    if (!mounted) return;
    await _load();
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(title: Text(title), content: Text(message), actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('OK'))]),
    );
  }

  /// Runs an action, then shows the invoice as it is now (or leaves, when it was deleted).
  Future<void> _run(Future<bool?> Function() action, {bool leaves = false}) async {
    final done = await action();
    if (!mounted || done != true) return;
    if (leaves) return Navigator.pop(context);
    await _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final d = InvoiceDetail.fromJson(await AppScope.read(context).api.get('/api/app/invoices/', {'id': widget.id}));
      if (mounted) setState(() => _d = d);
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = _d;
    final no = d?.head.no ?? widget.no;
    Widget body;
    if (d == null && _error != null) {
      body = StateMessage.error(_error!, onRetry: _load);
    } else if (d == null) {
      body = const Center(child: CircularProgressIndicator());
    } else {
      final h = d.head;
      final due = h.balance > 0.004;
      final facts = <(String, String)>[
        if (d.phone != null) ('Mobile', d.phone!),
        if (d.salesman != null) ('Salesman', d.salesman!),
        if (d.challanDate != null) ('Delivery challan', dayMonthYear(d.challanDate)),
        if (h.fbrNo != null) ('FBR invoice', h.fbrNo!),
      ];
      final totals = <(String, String, bool)>[
        ('Total', rs(d.total), false),
        if (d.discount > 0.004) ('Discount', '- ${rs(d.discount)}', false),
        if (d.charges > 0.004) ('Tax and charges', rs(d.charges), false),
        ('Payable', rs(h.payable), true),
        ('Paid', rs(h.paid), false),
        if (h.balance.abs() > 0.004) ('Balance', rs(h.balance), true),
      ];
      final actions = [
        ...invoiceActions(d),
        if (_fbr && h.fbrNo == null)
          InvoiceAction(_fbrBusy ? 'Submitting…' : 'Submit to FBR', Icons.verified_outlined, fbrGreen, (_) async {
            await _submitFbr();
            return false;
          }),
      ];
      body = RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: EdgeInsets.fromLTRB(16, 12, 16, 24 + MediaQuery.paddingOf(context).bottom), children: [
          _InvoiceHero(d: d),
          if (d.can.contains('markPaid')) ...[
            const SizedBox(height: 12),
            GradientButton(
              label: 'Mark paid · ${rs(h.balance)}',
              icon: Icons.check_circle_rounded,
              expand: true,
              height: 52,
              colors: const [Color(0xFF059669), Color(0xFF047857)],
              onPressed: () => _run(() => markPaid(context, d)),
            ),
          ],
          if (actions.isNotEmpty) ...[
            const SizedBox(height: 12),
            ActionGrid(actions: actions, onPressed: (a) => _run(() => a.run(context))),
          ],
          if (facts.isNotEmpty) ...[
            const SizedBox(height: 12),
            _card([for (final (k, v) in facts) _pair(k, v)]),
          ],
          _heading('ITEMS (${d.items.length})'),
          Card(
            clipBehavior: Clip.antiAlias,
            child: d.items.isEmpty
                ? const Padding(padding: EdgeInsets.all(16), child: Text('No items.', style: TextStyle(color: _muted)))
                : Column(
                    children: ListTile.divideTiles(context: context, tiles: [
                      for (final it in d.items)
                        Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Expanded(
                              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                Text(it.product, style: const TextStyle(fontWeight: FontWeight.w600)),
                                const SizedBox(height: 2),
                                Text(
                                  [
                                    '${soldQty(it.qty, it.packing)} × ${rs(it.price)}${it.packing > 1 ? '/pack' : ''}',
                                    if (it.bonus > 0) '+${qty(it.bonus)} bonus',
                                    if (it.discount > 0.004) 'disc ${rs(it.discount)}',
                                    if (it.batchNo != null) 'Batch ${it.batchNo}',
                                  ].join(' · '),
                                  style: const TextStyle(fontSize: 12.5, color: _muted),
                                ),
                              ]),
                            ),
                            const SizedBox(width: 12),
                            Text(rs(it.total), style: const TextStyle(fontWeight: FontWeight.w600, fontFeatures: [FontFeature.tabularFigures()])),
                          ]),
                        ),
                    ]).toList(),
                  ),
          ),
          const SizedBox(height: 12),
          _card([for (final (k, v, strong) in totals) _pair(k, v, strong: strong, warn: k == 'Balance' && due)]),
          // Apart from the others, so it is not pressed by mistake.
          if (d.can.contains('delete')) ...[
            const SizedBox(height: 28),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(foregroundColor: noStock, side: const BorderSide(color: Color(0x33E11D48)), minimumSize: const Size.fromHeight(48)),
              onPressed: () => _run(() => deleteInvoice(context, d), leaves: true),
              icon: const Icon(Icons.delete_outline_rounded, size: 20),
              label: const Text('Delete invoice'),
            ),
          ],
        ]),
      );
    }
    return Scaffold(
      appBar: AppBar(title: Text(no == null ? 'Invoice' : 'Invoice #$no')),
      body: body,
    );
  }

  Widget _heading(String t) => Padding(
        padding: const EdgeInsets.fromLTRB(4, 18, 4, 6),
        child: Text(t, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, letterSpacing: .6, color: _muted)),
      );

  Widget _card(List<Widget> rows) => Card(child: Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: Column(children: rows)));

  Widget _pair(String k, String v, {bool strong = false, bool warn = false}) => Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(k, style: const TextStyle(color: _muted)),
          const SizedBox(width: 16),
          Expanded(child: Text(v, textAlign: TextAlign.right, style: TextStyle(fontWeight: strong ? FontWeight.w700 : FontWeight.w500, color: warn ? noStock : null))),
        ]),
      );
}

/// The top of an invoice: customer, amount and whether it is paid.
class _InvoiceHero extends StatelessWidget {
  const _InvoiceHero({required this.d});
  final InvoiceDetail d;

  @override
  Widget build(BuildContext context) {
    final h = d.head;
    final due = h.balance > 0.004;
    const soft = Color(0xFFC7D7F5);
    Widget part(String label, String value) => Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(label, style: const TextStyle(color: soft, fontSize: 12)),
            const SizedBox(height: 2),
            FittedBox(fit: BoxFit.scaleDown, child: Text(value, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 15))),
          ]),
        );
    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [mavinNavy, mavinNavyDeep]),
        borderRadius: BorderRadius.circular(22),
        boxShadow: const [BoxShadow(color: Color(0x330B2A6B), blurRadius: 18, offset: Offset(0, 8))],
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(h.customer, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.w700)),
              const SizedBox(height: 2),
              Text(dayMonthYear(h.date), style: const TextStyle(color: soft, fontSize: 12.5)),
            ]),
          ),
          const SizedBox(width: 10),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
            decoration: BoxDecoration(color: due ? amberHi : const Color(0xFFD1FAE5), borderRadius: BorderRadius.circular(20)),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Icon(due ? Icons.schedule_rounded : Icons.check_circle_rounded, size: 15, color: due ? const Color(0xFF92400E) : const Color(0xFF047857)),
              const SizedBox(width: 4),
              Text(due ? 'Unpaid' : 'Paid', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: due ? const Color(0xFF92400E) : const Color(0xFF047857))),
            ]),
          ),
        ]),
        const SizedBox(height: 14),
        FittedBox(fit: BoxFit.scaleDown, child: Text(rs(h.payable), style: const TextStyle(color: Colors.white, fontSize: 34, fontWeight: FontWeight.w800, fontFeatures: [FontFeature.tabularFigures()]))),
        const SizedBox(height: 14),
        Row(children: [part('Paid', rs(h.paid)), const SizedBox(width: 12), part('Balance', rs(h.balance))]),
      ]),
    );
  }
}
