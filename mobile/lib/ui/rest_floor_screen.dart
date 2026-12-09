import 'package:material_ui/material_ui.dart';

import '../core/api.dart';
import '../core/rest.dart';
import '../main.dart';
import 'dist_common.dart';
import 'rest_common.dart';
import 'rest_order_screen.dart';
import 'states.dart';
import 'theme.dart';

/// Tables & Orders: the floor, and the takeaway / delivery orders.
class RestFloorScreen extends StatefulWidget {
  const RestFloorScreen({super.key, this.embedded = false});
  final bool embedded;
  @override
  State<RestFloorScreen> createState() => _RestFloorScreenState();
}

class _RestFloorScreenState extends State<RestFloorScreen> with LiveData {
  @override
  Duration? get every => const Duration(seconds: 15);

  @override
  Future<Map<String, dynamic>> fetch() => restGet(AppScope.read(context).api, 'floor');

  Future<void> _open(OrderPlace place) async {
    await Navigator.push(context, MaterialPageRoute(builder: (_) => RestOrderScreen(place: place)));
    await reload();
  }

  Future<void> _table(Map<String, dynamic> t) async {
    final place = OrderPlace(type: 'dine_in', tableId: '${t['id']}', tableName: '${t['name']}', orderId: t['orderId'] as String?);
    await _open(place);
  }

  /// Long press on a free table: keep it for a booking, or let it go.
  Future<void> _reserve(Map<String, dynamic> t) async {
    if (t['orderId'] != null) return;
    final reserved = t['status'] == 'reserved';
    final yes = await confirmDo(context, reserved ? 'Free table ${t['name']}?' : 'Reserve table ${t['name']}?', yes: reserved ? 'Free it' : 'Reserve');
    if (yes == null || !mounted) return;
    try {
      await restPost(AppScope.read(context).api, 'reserve', {'tableId': t['id'], 'reserved': !reserved});
    } on ApiException catch (e) {
      if (mounted) say(context, e.message);
    }
    await reload();
  }

  @override
  Widget build(BuildContext context) {
    final body = _body();
    if (widget.embedded) return body;
    return Scaffold(appBar: AppBar(title: const Text('Tables & Orders')), body: body);
  }

  Widget _body() {
    final d = data;
    if (d == null) return failed != null ? StateMessage.error(failed!, onRetry: reload) : const LoadingRows();
    final tables = maps(d['tables']);
    final others = maps(d['others']);
    final areas = <String, List<Map<String, dynamic>>>{};
    for (final t in tables) {
      areas.putIfAbsent('${t['area']}', () => []).add(t);
    }
    final canOrder = (d['can'] as Map)['order'] == true;
    return RefreshIndicator(
      onRefresh: reload,
      child: ListView(padding: const EdgeInsets.fromLTRB(14, 14, 14, 24), children: [
        if (failed != null) DistBanner(Icons.wifi_off_rounded, 'Not up to date: ${failed!.message}', action: 'Try again', onAction: reload),
        if (d['taxConfigured'] != true) const DistBanner(Icons.percent_rounded, 'Sales tax rates are not set yet. Set them in Billing & Tax before billing.'),
        if (canOrder)
          Row(children: [
            Expanded(child: GradientButton(label: 'Takeaway', icon: Icons.shopping_bag_outlined, expand: true, onPressed: () => _open(const OrderPlace(type: 'takeaway')))),
            const SizedBox(width: 10),
            Expanded(
              child: GradientButton(
                label: 'Delivery',
                icon: Icons.delivery_dining_rounded,
                expand: true,
                colors: const [Color(0xFF0B2A6B), Color(0xFF071640)],
                onPressed: () => _open(const OrderPlace(type: 'delivery')),
              ),
            ),
          ]),
        if (others.isNotEmpty) ...[
          const SizedBox(height: 18),
          const SmallCaps('Takeaway & delivery'),
          const SizedBox(height: 8),
          for (final o in others)
            DocRow(
              title: '#${o['no']} · ${orderTypeLabel[o['type']] ?? o['type']}${o['table'] == null ? '' : ' · Table ${o['table']}'}',
              detail: [if (o['customer'] != null) '${o['customer']}', '${minutesSince(o['openedAt'])} min'].join(' · '),
              amount: '',
              pill: Pill(o['status'] == 'billed' ? 'Bill requested' : 'Open', o['status'] == 'billed' ? noStock : lowStock),
              onTap: () => _open(OrderPlace(type: '${o['type']}', orderId: '${o['id']}')),
            ),
        ],
        if (tables.isEmpty) const Padding(padding: EdgeInsets.only(top: 40), child: Text('No tables yet. Add them in Table Setup, or use Takeaway / Delivery.', textAlign: TextAlign.center)),
        for (final area in areas.entries) ...[
          const SizedBox(height: 18),
          SmallCaps(area.key),
          const SizedBox(height: 8),
          LayoutBuilder(builder: (context, box) {
            final scale = MediaQuery.textScalerOf(context).scale(1);
            final columns = (box.maxWidth / (112 * scale)).floor().clamp(2, 8);
            final width = (box.maxWidth - (columns - 1) * 10) / columns;
            return Wrap(spacing: 10, runSpacing: 10, children: [
              for (final t in area.value) SizedBox(width: width, child: _TableCard(table: t, onTap: () => _table(t), onLongPress: () => _reserve(t))),
            ]);
          }),
        ],
      ]),
    );
  }
}

class _TableCard extends StatelessWidget {
  const _TableCard({required this.table, required this.onTap, required this.onLongPress});
  final Map<String, dynamic> table;
  final VoidCallback onTap, onLongPress;

  @override
  Widget build(BuildContext context) {
    final (label, color) = tableStates[table['status']] ?? ('${table['status']}', muted);
    final busy = table['orderId'] != null;
    return Semantics(
      button: true,
      label: 'Table ${table['name']}, $label',
      child: Material(
        color: color.withValues(alpha: .09),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: BorderSide(color: color.withValues(alpha: .5), width: 1.4)),
        child: InkWell(
          borderRadius: BorderRadius.circular(16),
          onTap: onTap,
          onLongPress: onLongPress,
          child: Container(
            constraints: const BoxConstraints(minHeight: 104),
            padding: const EdgeInsets.all(8),
            child: Column(mainAxisAlignment: MainAxisAlignment.center, mainAxisSize: MainAxisSize.min, children: [
              FittedBox(fit: BoxFit.scaleDown, child: Text('${table['name']}', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: color))),
              Text(label, textAlign: TextAlign.center, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: color)),
              Text(busy ? '#${table['orderNo']} · ${minutesSince(table['openedAt'])} min' : '${table['capacity']} seats', textAlign: TextAlign.center, style: const TextStyle(fontSize: 11, color: muted)),
            ]),
          ),
        ),
      ),
    );
  }
}
