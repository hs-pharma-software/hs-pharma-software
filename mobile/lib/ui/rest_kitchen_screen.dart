import 'package:material_ui/material_ui.dart';

import '../core/api.dart';
import '../core/format.dart';
import '../core/rest.dart';
import '../main.dart';
import 'dist_common.dart';
import 'rest_common.dart';
import 'rest_pdf.dart';
import 'states.dart';
import 'theme.dart';

/// The kitchen display: one card per ticket, oldest first.
class RestKitchenScreen extends StatefulWidget {
  const RestKitchenScreen({super.key, this.embedded = false});
  final bool embedded;
  @override
  State<RestKitchenScreen> createState() => _RestKitchenScreenState();
}

class _RestKitchenScreenState extends State<RestKitchenScreen> with LiveData {
  String? _station;
  bool _busy = false;

  @override
  Duration? get every => const Duration(seconds: 10);

  @override
  Future<Map<String, dynamic>> fetch() => restGet(AppScope.read(context).api, 'kitchen');

  Future<void> _move(List<Map<String, dynamic>> items, String to) async {
    setState(() => _busy = true);
    try {
      await restPost(AppScope.read(context).api, 'kitchen', {'itemIds': [for (final i in items) i['id']], 'to': to});
    } on ApiException catch (e) {
      if (mounted) say(context, e.message);
    }
    await reload();
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final body = _body();
    if (widget.embedded) return body;
    return Scaffold(appBar: AppBar(title: const Text('Kitchen')), body: body);
  }

  Widget _body() {
    final d = data;
    if (d == null) return failed != null ? StateMessage.error(failed!, onRetry: reload) : const LoadingRows();
    final all = maps(d['tickets']);
    final stations = ({for (final t in all) '${t['station']}'}.toList()..sort());
    final station = stations.contains(_station) ? _station : null;
    final tickets = all.where((t) => station == null || t['station'] == station).toList();
    return RefreshIndicator(
      onRefresh: reload,
      child: ListView(padding: const EdgeInsets.all(14), children: [
        if (failed != null) DistBanner(Icons.wifi_off_rounded, 'Not up to date: ${failed!.message}', action: 'Try again', onAction: reload),
        if (stations.length > 1)
          Wrap(spacing: 8, children: [
            ChoiceChip(label: const Text('All stations'), selected: station == null, onSelected: (_) => setState(() => _station = null)),
            for (final s in stations) ChoiceChip(label: Text(s), selected: station == s, onSelected: (_) => setState(() => _station = s)),
          ]),
        if (tickets.isEmpty) const Padding(padding: EdgeInsets.only(top: 60), child: Text('No dishes waiting.\nOrders sent to the kitchen appear here.', textAlign: TextAlign.center, style: TextStyle(color: muted))),
        for (final t in tickets) _ticket(t),
      ]),
    );
  }

  Widget _ticket(Map<String, dynamic> t) {
    final items = maps(t['items']);
    final age = minutesSince(t['sentAt']);
    final late = age >= 20;
    List<Map<String, dynamic>> at(bool Function(String) f) => items.where((i) => f('${i['status']}')).toList();
    final waiting = at((s) => s == 'sent');
    final cooking = at((s) => s != 'ready');
    final ready = at((s) => s == 'ready');
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: WebCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(t['table'] == null ? orderTypeLabel[t['type']] ?? '${t['type']}' : 'Table ${t['table']}', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                Text('Order #${t['orderNo']} · KOT ${t['kotNo']} · ${t['station']}', style: const TextStyle(color: muted, fontSize: 12.5)),
              ]),
            ),
            ConstrainedBox(constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * .28), child: FittedBox(fit: BoxFit.scaleDown, child: Pill(late ? '${waited(age)} · late' : waited(age), late ? noStock : muted))),
            IconButton(tooltip: 'Print ticket', onPressed: () => printKitchenTicket(t), icon: const Icon(Icons.print_outlined)),
          ]),
          for (final i in items) ...[
            const Divider(),
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${qty(i['qty'] as num)} × ${i['name']}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
                  if (((i['modifiers'] ?? const []) as List).isNotEmpty) Text('+ ${(i['modifiers'] as List).join(', ')}', style: const TextStyle(color: muted)),
                  if (i['notes'] != null) Text('Note: ${i['notes']}', style: const TextStyle(color: Color(0xFF92400E), fontWeight: FontWeight.w700)),
                ]),
              ),
              const SizedBox(width: 8),
              Pill(kitchenStates[i['status']]?.$1 ?? '${i['status']}', kitchenStates[i['status']]?.$2 ?? muted),
            ]),
          ],
          const SizedBox(height: 10),
          Wrap(alignment: WrapAlignment.end, spacing: 8, runSpacing: 8, children: [
            if (waiting.isNotEmpty) OutlinedButton(onPressed: _busy ? null : () => _move(waiting, 'preparing'), child: const Text('Start')),
            if (cooking.isNotEmpty) FilledButton.tonal(onPressed: _busy ? null : () => _move(cooking, 'ready'), child: const Text('Ready')),
            if (ready.isNotEmpty) FilledButton(onPressed: _busy ? null : () => _move(ready, 'served'), child: const Text('Served')),
          ]),
        ]),
      ),
    );
  }
}
