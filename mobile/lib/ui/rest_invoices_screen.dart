import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../core/format.dart';
import '../core/rest.dart';
import '../main.dart';
import 'dist_common.dart';
import 'rest_common.dart';
import 'rest_order_screen.dart';
import 'rest_receipt_screen.dart';
import 'states.dart';
import 'theme.dart';

/// Invoices & Refunds.
class RestInvoicesScreen extends StatefulWidget {
  const RestInvoicesScreen({super.key});
  @override
  State<RestInvoicesScreen> createState() => _RestInvoicesScreenState();
}

const _statuses = {
  'open': ('Open', Color(0xFF0369A1)),
  'billed': ('Bill requested', Color(0xFFB45309)),
  'paid': ('Paid', Color(0xFF047857)),
  'cancelled': ('Cancelled', Color(0xFF525252)),
  'refunded': ('Refunded', Color(0xFF6D28D9)),
};

class _RestInvoicesScreenState extends State<RestInvoicesScreen> with LiveData {
  String _range = 'today';
  DateTimeRange? _custom;

  (String, String) get _days {
    final f = DateFormat('yyyy-MM-dd', 'en_US');
    final now = DateTime.now();
    final (from, to) = switch (_range) {
      'yesterday' => (now.subtract(const Duration(days: 1)), now.subtract(const Duration(days: 1))),
      'week' => (now.subtract(const Duration(days: 6)), now),
      'custom' => (_custom!.start, _custom!.end),
      _ => (now, now),
    };
    return (f.format(from), f.format(to));
  }

  @override
  Future<Map<String, dynamic>> fetch() async {
    final (from, to) = _days;
    return restGet(AppScope.read(context).api, 'invoices', {'from': from, 'to': to});
  }

  Future<void> _pick(String range) async {
    if (range == 'custom') {
      final now = DateTime.now();
      final picked = await showDateRangePicker(context: context, firstDate: DateTime(2020), lastDate: now, initialDateRange: _custom);
      if (picked == null) return;
      _custom = picked;
    }
    setState(() {
      _range = range;
      data = null;
    });
    await reload();
  }

  Future<void> _open(Map<String, dynamic> o) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => o['invoiceNo'] != null
            ? RestReceiptScreen(orderId: '${o['id']}', canRefund: (data!['can'] as Map)['refund'] == true && o['status'] == 'paid' && o['refundOf'] == null)
            : RestOrderScreen(place: OrderPlace(type: '${o['type']}', orderId: '${o['id']}')),
      ),
    );
    await reload();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Invoices & Refunds')),
      body: Column(children: [
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.fromLTRB(14, 10, 14, 2),
          child: Row(children: [
            for (final r in {'today': 'Today', 'yesterday': 'Yesterday', 'week': '7 days', 'custom': 'Choose dates'}.entries)
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: ChoiceChip(label: Text(r.value), selected: _range == r.key, onSelected: (_) => _pick(r.key)),
              ),
          ]),
        ),
        Expanded(child: _list()),
      ]),
    );
  }

  Widget _list() {
    final d = data;
    if (d == null) return failed != null ? StateMessage.error(failed!, onRetry: reload) : const LoadingRows();
    final rows = maps(d['rows']);
    final sales = rows.where((o) => o['invoiceNo'] != null).fold(0.0, (s, o) => s + (o['refundOf'] == null ? 1 : -1) * (o['total'] as num));
    return RefreshIndicator(
      onRefresh: reload,
      child: ListView(padding: const EdgeInsets.all(14), children: [
        if (failed != null) DistBanner(Icons.wifi_off_rounded, 'Not up to date: ${failed!.message}', action: 'Try again', onAction: reload),
        if (rows.isEmpty) const Padding(padding: EdgeInsets.only(top: 60), child: Text('No orders in these dates.', textAlign: TextAlign.center, style: TextStyle(color: muted))),
        if (rows.isNotEmpty) Padding(padding: const EdgeInsets.only(bottom: 8), child: FigureRow('Invoiced, less refunds', rs(sales), strong: true)),
        for (final o in rows)
          DocRow(
            title: o['invoiceNo'] != null ? 'Invoice #${o['invoiceNo']}' : 'Order #${o['no']}',
            detail: [
              '${orderTypeLabel[o['type']] ?? o['type']}${o['table'] == null ? '' : ' · Table ${o['table']}'}',
              DateFormat('d MMM, h:mm a', 'en_US').format((DateTime.tryParse('${o['at']}') ?? DateTime.now()).toLocal()),
              if (o['cashier'] != null) '${o['cashier']}',
            ].join(' · '),
            amount: o['invoiceNo'] == null ? '' : '${o['refundOf'] == null ? '' : '-'}${rs(o['total'] as num)}',
            pill: o['refundOf'] != null ? const Pill('Refund', Color(0xFF6D28D9)) : Pill(_statuses[o['status']]?.$1 ?? '${o['status']}', _statuses[o['status']]?.$2 ?? muted),
            onTap: () => _open(o),
          ),
      ]),
    );
  }
}
