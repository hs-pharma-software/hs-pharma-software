import 'package:material_ui/material_ui.dart';

import '../core/api.dart';
import '../core/doc_id.dart';
import '../core/format.dart';
import '../core/rest.dart';
import '../main.dart';
import 'dist_common.dart';
import 'rest_common.dart';
import 'rest_menu_screen.dart';
import 'rest_pay_screen.dart';
import 'states.dart';
import 'theme.dart';

/// One order: what is on it, adding dishes, sending to the kitchen, the bill.
class RestOrderScreen extends StatefulWidget {
  const RestOrderScreen({super.key, required this.place});
  final OrderPlace place;
  @override
  State<RestOrderScreen> createState() => _RestOrderScreenState();
}

class _RestOrderScreenState extends State<RestOrderScreen> {
  late OrderPlace _place = widget.place;
  late final _state = AppScope.read(context);
  late Cart _cart = Cart(_state.localStore, _place.key);

  /// The order on MAVIN.pk; null for one that is not saved yet.
  Map<String, dynamic>? _view;
  ApiException? _failed;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _cart.load().then((_) {
      if (mounted) setState(() {});
    });
    _load();
  }

  Future<void> _load() async {
    final id = _place.orderId;
    if (id == null) return;
    try {
      final r = await restGet(_state.api, 'order', {'id': id});
      if (mounted) _take(r);
    } on ApiException catch (e) {
      if (mounted) setState(() => _failed = e);
    }
  }

  void _take(Map<String, dynamic> r) => setState(() {
        _view = r;
        _failed = null;
        _place = _place.at('${(r['order'] as Map)['id']}');
      });

  Map<String, dynamic> get _order => (_view?['order'] ?? const <String, dynamic>{}) as Map<String, dynamic>;
  List<Map<String, dynamic>> get _lines => maps(_view?['lines']);
  bool _can(String what) => (_view?['can'] as Map?)?[what] != false;

  /// New dishes can go on while the bill is open or asked for, and nothing is part paid.
  bool get _editable => _view == null ? _place.orderId == null : (_order['status'] == 'open' || _order['status'] == 'billed') && _order['paymentStatus'] != 'partial';
  bool get _closed => _view != null && _order['status'] != 'open' && _order['status'] != 'billed';
  int get _notSent => _lines.where((l) => l['status'] == 'new').length;

  /// Runs one change, showing what went wrong.
  Future<bool> _do(Future<void> Function() work) async {
    if (_busy) return false;
    setState(() => _busy = true);
    try {
      await work();
      return true;
    } on ApiException catch (e) {
      if (mounted) say(context, e.offline ? '${e.message} The dishes are kept: send again, nothing is added twice.' : e.message);
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _change(String action, [Map<String, dynamic> more = const {}]) async {
    await _do(() async => _take(await restPost(_state.api, action, {'orderId': _place.orderId, ...more})));
  }

  /// Puts the phone's dishes on the order, and sends the unsent ones to the kitchen if [kitchen].
  Future<bool> _send({required bool kitchen}) => _do(() async {
        final r = await _cart.send(_state.api, _place, kitchen: kitchen);
        if (!mounted) return;
        _take(r);
        // An order that had no id kept its dishes under another name; follow the order now.
        if (_cart.key != _place.key) _cart = await Cart(_state.localStore, _place.key).load();
        final tickets = (r['tickets'] ?? 0) as int;
        if (kitchen && tickets > 0 && mounted) say(context, 'Sent to the kitchen');
      });

  Future<void> _addDishes() async {
    await Navigator.push(context, MaterialPageRoute(builder: (_) => RestMenuScreen(cart: _cart, orderType: _place.type)));
    if (mounted) setState(() {});
  }

  Future<void> _bill() async {
    if (_cart.lines.isNotEmpty && !await _send(kitchen: true)) return;
    await _change('bill');
  }

  Future<void> _pay() async {
    if (_cart.lines.isNotEmpty && !await _send(kitchen: false)) return;
    if (_view == null || !mounted) return;
    await Navigator.push(context, MaterialPageRoute(builder: (_) => RestPayScreen(order: _order, canDiscount: _can('discount'))));
    await _load();
    if (mounted && _closed) Navigator.pop(context);
  }

  Future<void> _more(String what) async {
    if (what == 'cancel') {
      final reason = await confirmDo(context, 'Cancel order #${_order['no']}?', yes: 'Cancel order', reason: true);
      if (reason == null) return;
      await _change('cancel-order', {'reason': reason});
      if (mounted && _closed) Navigator.pop(context);
      return;
    }
    if (what == 'split') {
      final chosen = await showModalBottomSheet<List<String>>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        builder: (_) => _SplitSheet(lines: _lines.where((l) => l['status'] != 'cancelled').toList()),
      );
      if (chosen == null || chosen.isEmpty) return;
      await _do(() async {
        final r = await restPost(_state.api, 'split', {'orderId': _place.orderId, 'clientId': newDocId(), 'itemIds': chosen});
        if (!mounted) return;
        say(context, 'Moved to a new bill: order #${(r['order'] as Map)['no']}');
        await _load();
      });
      return;
    }
    Map<String, dynamic> floor;
    try {
      floor = await restGet(_state.api, 'floor');
    } on ApiException catch (e) {
      if (mounted) say(context, e.message);
      return;
    }
    if (!mounted) return;
    if (what == 'move') {
      final free = maps(floor['tables']).where((t) => t['orderId'] == null).toList();
      final t = await pickFrom<Map<String, dynamic>>(context, 'Free table', free, (t) => 'Table ${t['name']}', (t) => '${t['area']}');
      if (t == null) return;
      await _change('move', {'tableId': t['id']});
      if (mounted && _order['tableId'] == t['id']) {
        // Anything not yet sent stays with the old table's list, so leave the screen.
        Navigator.pop(context);
      }
    } else {
      final others = [
        for (final t in maps(floor['tables']))
          if (t['orderId'] != null && t['orderId'] != _place.orderId) {'id': t['orderId'], 'name': 'Table ${t['name']}', 'detail': 'Order #${t['orderNo']}'},
        for (final o in maps(floor['others']))
          if (o['id'] != _place.orderId) {'id': o['id'], 'name': 'Order #${o['no']}', 'detail': orderTypeLabel[o['type']] ?? ''},
      ];
      final into = await pickFrom<Map<String, dynamic>>(context, 'Merge into', others, (o) => '${o['name']}', (o) => '${o['detail']}');
      if (into == null) return;
      await _change('merge', {'into': into['id']});
      if (mounted && _order['id'] == into['id']) Navigator.pop(context);
    }
  }

  String get _title {
    final table = _order['table'] ?? _place.tableName;
    final name = table == null ? orderTypeLabel[_place.type] ?? 'Order' : 'Table $table';
    return _view == null ? name : '$name · #${_order['no']}';
  }

  @override
  Widget build(BuildContext context) {
    final waiting = _place.orderId != null && _view == null;
    return Scaffold(
      appBar: AppBar(title: Text(_title), actions: [
        if (_view != null && _editable)
          PopupMenuButton<String>(
            onSelected: _more,
            itemBuilder: (_) => [
              if (_place.type == 'dine_in') const PopupMenuItem(value: 'move', child: Text('Move table')),
              const PopupMenuItem(value: 'merge', child: Text('Merge into…')),
              const PopupMenuItem(value: 'split', child: Text('Split bill')),
              if (_can('void')) const PopupMenuItem(value: 'cancel', child: Text('Cancel order')),
            ],
          ),
      ]),
      body: waiting
          ? (_failed != null ? StateMessage.error(_failed!, onRetry: _load) : const LoadingRows())
          : RefreshIndicator(onRefresh: _load, child: _list()),
      bottomNavigationBar: waiting || _closed ? null : _bar(),
    );
  }

  Widget _list() {
    final fresh = _lines.where((l) => l['status'] == 'new').toList();
    final sent = _lines.where((l) => l['status'] != 'new').toList();
    return ListView(padding: const EdgeInsets.fromLTRB(14, 14, 14, 24), children: [
      if (_failed != null) DistBanner(Icons.wifi_off_rounded, 'Not up to date: ${_failed!.message}', action: 'Try again', onAction: _load),
      if (_view != null && _order['status'] == 'billed') const DistBanner(Icons.receipt_long_rounded, 'Bill requested. Adding a dish opens the order again.'),
      if (_view != null && _order['paymentStatus'] == 'partial') DistBanner(Icons.payments_outlined, '${rs(_order['paid'] as num)} received. Take the rest to finish.'),
      if (_closed) DistBanner(Icons.lock_outline_rounded, 'This order is ${_order['status']}.'),
      if (_cart.lines.isNotEmpty) ...[
        const SmallCaps('On this phone, not saved yet'),
        const SizedBox(height: 6),
        if (_cart.lines.any((l) => l.sent)) const DistBanner(Icons.help_outline_rounded, 'Some dishes may not have reached MAVIN.pk. Send again: nothing is added twice.'),
        for (final l in _cart.lines)
          _Line(
            name: l.name,
            detail: [if (l.modifiers.isNotEmpty) '+ ${l.modifiers.join(', ')}', if (l.notes.isNotEmpty) 'Note: ${l.notes}', '${l.qty} × ${rs(l.price)}'].join('\n'),
            total: l.total,
            qty: l.sent ? null : l.qty,
            onQty: (q) {
              setState(() => q < 1 ? _cart.lines.remove(l) : l.qty = q);
              _cart.save();
            },
          ),
        const SizedBox(height: 12),
      ],
      if (fresh.isNotEmpty) ...[
        const SmallCaps('Saved, not sent to the kitchen'),
        const SizedBox(height: 6),
        for (final l in fresh)
          _Line(
            name: '${l['name']}',
            detail: _detail(l),
            total: (l['total'] as num).toDouble(),
            qty: _editable ? (l['qty'] as num).toInt() : null,
            onQty: _busy ? null : (q) => q < 1 ? _change('cancel-item', {'itemId': l['id']}) : _change('qty', {'itemId': l['id'], 'qty': q}),
          ),
        const SizedBox(height: 12),
      ],
      if (sent.isNotEmpty) ...[
        const SmallCaps('Sent to the kitchen'),
        const SizedBox(height: 6),
        for (final l in sent)
          _Line(
            name: '${l['name']}',
            detail: _detail(l),
            total: (l['total'] as num).toDouble(),
            status: maps(l['parts']).isEmpty ? '${l['status']}' : null,
            onCancel: _editable && _can('void') && l['status'] != 'cancelled' && l['status'] != 'served'
                ? () async {
                    final reason = await confirmDo(context, 'Cancel ${l['name']}?', yes: 'Cancel dish', reason: true);
                    if (reason != null) await _change('cancel-item', {'itemId': l['id'], 'reason': reason});
                  }
                : null,
          ),
      ],
      if (_cart.lines.isEmpty && _lines.isEmpty)
        const Padding(padding: EdgeInsets.symmetric(vertical: 60), child: Text('No dishes yet.\nTap “Add dishes”.', textAlign: TextAlign.center, style: TextStyle(color: muted))),
    ]);
  }

  String _detail(Map<String, dynamic> l) {
    final mods = ((l['modifiers'] ?? const []) as List).join(', ');
    return [
      if (mods.isNotEmpty) '+ $mods',
      for (final p in maps(l['parts'])) '· ${qty(p['qty'] as num)} × ${p['name']} (${kitchenStates[p['status']]?.$1 ?? p['status']})',
      if (l['notes'] != null) 'Note: ${l['notes']}',
      if (l['cancelReason'] != null) '${l['cancelReason']}',
      '${qty(l['qty'] as num)} × ${rs(l['price'] as num)}${l['kotNo'] == null ? '' : ' · KOT ${l['kotNo']}'}',
    ].join('\n');
  }

  Widget _bar() {
    final total = ((_view?['running'] ?? 0) as num) + _cart.total;
    final toSend = _cart.lines.isNotEmpty || _notSent > 0;
    final hasDishes = _cart.lines.isNotEmpty || _lines.any((l) => l['status'] != 'cancelled');
    final canOrder = _can('order');
    return Material(
      color: Colors.white,
      elevation: 8,
      child: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            FigureRow('Total before discount and tax', rs(total), strong: true),
            const SizedBox(height: 8),
            Wrap(alignment: WrapAlignment.spaceBetween, spacing: 8, runSpacing: 8, children: [
              if (_editable && canOrder) OutlinedButton.icon(onPressed: _busy ? null : _addDishes, icon: const Icon(Icons.add_rounded), label: const Text('Add dishes')),
              if (_editable && canOrder && toSend) FilledButton.icon(onPressed: _busy ? null : () => _send(kitchen: true), icon: const Icon(Icons.soup_kitchen_outlined), label: const Text('Send to kitchen')),
              if (_editable && canOrder && !toSend && hasDishes && _view != null && _order['status'] == 'open')
                OutlinedButton.icon(onPressed: _busy ? null : _bill, icon: const Icon(Icons.receipt_long_outlined), label: const Text('Ask bill')),
              if (canOrder && hasDishes) FilledButton.tonalIcon(onPressed: _busy ? null : _pay, icon: const Icon(Icons.payments_outlined), label: const Text('Pay')),
            ]),
            if (_busy) const Padding(padding: EdgeInsets.only(top: 8), child: LinearProgressIndicator(minHeight: 2)),
          ]),
        ),
      ),
    );
  }
}

/// A dish on the order: with steppers while it can change, else its kitchen state.
class _Line extends StatelessWidget {
  const _Line({required this.name, required this.detail, required this.total, this.qty, this.onQty, this.status, this.onCancel});
  final String name, detail;
  final double total;
  final int? qty;
  final ValueChanged<int>? onQty;
  final String? status;
  final VoidCallback? onCancel;

  @override
  Widget build(BuildContext context) {
    final state = status == null ? null : kitchenStates[status];
    final gone = status == 'cancelled';
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: WebCard(
        padding: const EdgeInsets.fromLTRB(12, 10, 12, 8),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(child: Text(name, style: TextStyle(fontWeight: FontWeight.w700, color: gone ? muted : ink, decoration: gone ? TextDecoration.lineThrough : null))),
            const SizedBox(width: 8),
            Text(rs(total), style: const TextStyle(fontWeight: FontWeight.w700)),
          ]),
          Text(detail, style: const TextStyle(color: muted, fontSize: 12.5)),
          if (qty != null)
            Row(children: [
              IconButton(tooltip: qty == 1 ? 'Remove' : 'One less', onPressed: onQty == null ? null : () => onQty!(qty! - 1), icon: Icon(qty == 1 ? Icons.delete_outline_rounded : Icons.remove_circle_outline_rounded)),
              Text('$qty', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
              IconButton(tooltip: 'One more', onPressed: onQty == null ? null : () => onQty!(qty! + 1), icon: const Icon(Icons.add_circle_outline_rounded)),
            ])
          else if (state != null || onCancel != null)
            Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.center, spacing: 8, children: [
              if (state != null) Pill(state.$1, state.$2) else const SizedBox.shrink(),
              if (onCancel != null) TextButton(onPressed: onCancel, style: TextButton.styleFrom(foregroundColor: noStock), child: const Text('Cancel')),
            ]),
        ]),
      ),
    );
  }
}

class _SplitSheet extends StatefulWidget {
  const _SplitSheet({required this.lines});
  final List<Map<String, dynamic>> lines;
  @override
  State<_SplitSheet> createState() => _SplitSheetState();
}

class _SplitSheetState extends State<_SplitSheet> {
  final Set<String> _chosen = {};

  @override
  Widget build(BuildContext context) => ListView(shrinkWrap: true, padding: const EdgeInsets.fromLTRB(16, 0, 16, 16), children: [
        const Text('Dishes for the separate bill', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
        for (final l in widget.lines)
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            controlAffinity: ListTileControlAffinity.leading,
            title: Text('${qty(l['qty'] as num)} × ${l['name']}'),
            secondary: Text(rs(l['total'] as num)),
            value: _chosen.contains(l['id']),
            onChanged: (on) => setState(() => on == true ? _chosen.add('${l['id']}') : _chosen.remove(l['id'])),
          ),
        const SizedBox(height: 8),
        GradientButton(label: 'Move to a new bill', icon: Icons.call_split_rounded, expand: true, onPressed: _chosen.isEmpty || _chosen.length == widget.lines.length ? null : () => Navigator.pop(context, _chosen.toList())),
      ]);
}
