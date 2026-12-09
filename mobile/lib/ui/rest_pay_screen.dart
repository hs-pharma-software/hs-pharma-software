import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../core/api.dart';
import '../core/dist.dart' show plain;
import '../core/format.dart';
import '../core/rest.dart';
import '../main.dart';
import 'dist_common.dart';
import 'form_bits.dart';
import 'rest_common.dart';
import 'rest_receipt_screen.dart';
import 'states.dart';
import 'theme.dart';

/// The bill and the money. Every figure comes from MAVIN.pk.
class RestPayScreen extends StatefulWidget {
  const RestPayScreen({super.key, required this.order, this.canDiscount = true});
  final Map<String, dynamic> order;
  final bool canDiscount;
  @override
  State<RestPayScreen> createState() => _RestPayScreenState();
}

class _Payment {
  _Payment([this.method = 'cash']);
  String method;
  final amount = TextEditingController();
  double get value => double.tryParse(amount.text.trim()) ?? 0;
}

class _RestPayScreenState extends State<RestPayScreen> {
  late final _state = AppScope.read(context);
  late final _name = TextEditingController(text: '${widget.order['customerName'] ?? ''}');
  late final _phone = TextEditingController(text: '${widget.order['customerPhone'] ?? ''}');
  final _code = TextEditingController();
  final _discount = TextEditingController();
  final List<String> _codes = [];
  final List<_Payment> _pays = [_Payment()];

  /// Until the cashier types an amount it follows the amount due.
  bool _typed = false;
  Map<String, dynamic>? _bill;
  ApiException? _failed;
  Timer? _later;
  int _asked = 0;
  bool _busy = false;

  String get _id => '${widget.order['id']}';
  double get _tendered => _pays.fold(0.0, (s, p) => s + p.value);

  @override
  void initState() {
    super.initState();
    _preview();
  }

  @override
  void dispose() {
    _later?.cancel();
    for (final c in [_name, _phone, _code, _discount, for (final p in _pays) p.amount]) {
      c.dispose();
    }
    super.dispose();
  }

  Map<String, dynamic> get _terms => {
        'orderId': _id,
        'offerCodes': _codes,
        'coupon': _codes.isEmpty ? null : _codes.first,
        'discount': double.tryParse(_discount.text.trim()) ?? 0,
      };

  Future<void> _preview() async {
    final ask = ++_asked;
    setState(() => _bill = null);
    try {
      final r = await restPost(_state.api, 'bill-preview', {
        'input': {..._terms, 'methods': {for (final p in _pays) p.method}.toList()},
      });
      if (!mounted || ask != _asked) return;
      setState(() {
        _bill = r;
        _failed = null;
        if (!_typed && _pays.length == 1) _pays.first.amount.text = plain(r['due'] as num);
      });
    } on ApiException catch (e) {
      if (mounted && ask == _asked) setState(() => _failed = e);
    }
  }

  void _soon() {
    _later?.cancel();
    _later = Timer(const Duration(milliseconds: 600), _preview);
  }

  Future<void> _take() async {
    final bill = _bill;
    if (bill == null || _busy) return;
    if (_tendered <= 0) return say(context, 'Enter the amount received.');
    setState(() => _busy = true);
    try {
      final r = await restPost(_state.api, 'pay', {
        'input': {
          ..._terms,
          'paidBefore': bill['paid'],
          'payments': [for (final p in _pays) if (p.value > 0) {'method': p.method, 'amount': p.value}],
          'customerName': _name.text.trim(),
          'customerPhone': _phone.text.trim(),
        },
      });
      if (!mounted) return;
      if (r['finalized'] == true) {
        await Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => RestReceiptScreen(orderId: _id, change: (r['change'] as num).toDouble())));
      } else {
        say(context, 'Part payment saved.');
        Navigator.pop(context);
      }
    } on ApiException catch (e) {
      if (!mounted) return;
      say(context, e.offline ? '${e.message} Tap again: the money cannot be recorded twice.' : e.message);
      setState(() => _busy = false);
      // Something may have changed on MAVIN.pk: show the bill as it is now.
      if (e.status == 409) await _preview();
    }
  }

  @override
  Widget build(BuildContext context) {
    final bill = _bill;
    final due = ((bill?['due'] ?? 0) as num).toDouble();
    final left = due - _tendered;
    return Scaffold(
      appBar: AppBar(title: Text('Payment · order #${widget.order['no']}')),
      body: ListView(padding: const EdgeInsets.all(14), children: [
        if (_failed != null) DistBanner(Icons.error_outline_rounded, _failed!.message, action: 'Try again', onAction: _preview),
        if (bill != null && bill['taxConfigured'] != true) const DistBanner(Icons.percent_rounded, 'Tax rates are not set: tax is 0. Set them in Billing & Tax.'),
        WebCard(
          child: bill == null
              ? const SizedBox(height: 120, child: LoadingRows(count: 2, height: 40))
              : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  FigureRow('Total', rs(bill['gross'] as num)),
                  for (final o in maps(bill['offers'])) FigureRow('Offer ${o['code']} – ${o['name']}', '-${rs(o['discount'] as num)}'),
                  for (final r in (bill['rejected'] as List)) Text('$r', style: const TextStyle(color: noStock, fontSize: 12.5)),
                  if ((bill['discount'] as num) > 0) FigureRow('Discount', '-${rs(bill['discount'] as num)}'),
                  if ((bill['service'] as num) > 0) FigureRow('Service charge', rs(bill['service'] as num)),
                  FigureRow('Sales tax (${plain(bill['taxRate'] as num)}%)', rs(bill['tax'] as num)),
                  const Divider(),
                  FigureRow('Grand total', rs(bill['total'] as num), strong: true),
                  if ((bill['paid'] as num) > 0) FigureRow('Already received', rs(bill['paid'] as num)),
                  if ((bill['paid'] as num) > 0) FigureRow('Due now', rs(due), strong: true),
                ]),
        ),
        const SizedBox(height: 14),
        const SmallCaps('Money received'),
        const SizedBox(height: 8),
        for (var i = 0; i < _pays.length; i++)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Row(children: [
              Expanded(
                flex: 3,
                child: DropdownButtonFormField<String>(
                  initialValue: _pays[i].method,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Paid by'),
                  items: [for (final m in restMethods.entries) DropdownMenuItem(value: m.key, child: Text(m.value, overflow: TextOverflow.ellipsis))],
                  onChanged: _busy
                      ? null
                      : (v) {
                          setState(() => _pays[i].method = v!);
                          _preview();
                        },
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                flex: 2,
                child: TextField(
                  controller: _pays[i].amount,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  inputFormatters: numberInput,
                  decoration: const InputDecoration(labelText: 'Amount'),
                  onChanged: (_) => setState(() => _typed = true),
                ),
              ),
              if (_pays.length > 1)
                IconButton(
                  tooltip: 'Remove payment',
                  onPressed: () {
                    setState(() => _pays.removeAt(i));
                    _preview();
                  },
                  icon: const Icon(Icons.close_rounded),
                ),
            ]),
          ),
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            onPressed: () {
              setState(() {
                _typed = true;
                _pays.add(_Payment('card'));
              });
              _preview();
            },
            icon: const Icon(Icons.add_rounded),
            label: const Text('Split payment'),
          ),
        ),
        const SizedBox(height: 4),
        Row(children: [
          Expanded(child: TextField(controller: _code, textCapitalization: TextCapitalization.characters, decoration: const InputDecoration(labelText: 'Offer / coupon code'))),
          const SizedBox(width: 10),
          OutlinedButton(
            onPressed: () {
              final c = _code.text.trim().toUpperCase();
              if (c.isEmpty) return;
              _codes.add(c);
              _code.clear();
              _preview();
            },
            child: const Text('Apply'),
          ),
        ]),
        if (_codes.isNotEmpty)
          Wrap(spacing: 8, children: [
            for (final c in _codes)
              InputChip(
                label: Text(c),
                onDeleted: () {
                  _codes.remove(c);
                  _preview();
                },
              ),
          ]),
        if (widget.canDiscount) ...[
          const SizedBox(height: 10),
          TextField(controller: _discount, keyboardType: const TextInputType.numberWithOptions(decimal: true), inputFormatters: numberInput, decoration: const InputDecoration(labelText: 'Discount (Rs)'), onChanged: (_) => _soon()),
        ],
        const SizedBox(height: 10),
        TextField(controller: _name, textCapitalization: TextCapitalization.words, decoration: const InputDecoration(labelText: 'Customer name (optional)')),
        const SizedBox(height: 10),
        TextField(controller: _phone, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'Mobile (optional)')),
      ]),
      bottomNavigationBar: Material(
        color: Colors.white,
        elevation: 8,
        child: SafeArea(
          child: Padding(
            padding: EdgeInsets.fromLTRB(14, 10, 14, 10 + MediaQuery.viewInsetsOf(context).bottom),
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              if (bill != null) FigureRow(left > 0.004 ? 'Still due' : 'Change', rs(left.abs()), strong: true),
              const SizedBox(height: 8),
              GradientButton(
                label: bill != null && left > 0.004 ? 'Take part payment' : 'Take payment',
                icon: Icons.check_rounded,
                busy: _busy,
                expand: true,
                onPressed: bill == null ? null : _take,
              ),
            ]),
          ),
        ),
      ),
    );
  }
}
