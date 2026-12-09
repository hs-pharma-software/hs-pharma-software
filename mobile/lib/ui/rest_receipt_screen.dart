import 'package:material_ui/material_ui.dart';

import '../core/api.dart';
import '../core/dist_sales.dart' show OneSend;
import '../core/format.dart';
import '../core/rest.dart';
import '../main.dart';
import 'dist_common.dart';
import 'rest_common.dart';
import 'rest_pdf.dart';
import 'states.dart';
import 'theme.dart';

/// A paid invoice (or a credit note): view, print, share, refund.
class RestReceiptScreen extends StatefulWidget {
  const RestReceiptScreen({super.key, required this.orderId, this.change = 0, this.canRefund = false});
  final String orderId;
  final double change;
  final bool canRefund;
  @override
  State<RestReceiptScreen> createState() => _RestReceiptScreenState();
}

class _RestReceiptScreenState extends State<RestReceiptScreen> with LiveData {
  @override
  Future<Map<String, dynamic>> fetch() => restGet(AppScope.read(context).api, 'receipt', {'id': widget.orderId});

  Future<void> _refund() async {
    final lines = maps(data!['lines']).where((l) => l['refunded'] != true).toList();
    final done = await showModalBottomSheet<String>(context: context, isScrollControlled: true, useSafeArea: true, builder: (_) => _RefundSheet(orderId: widget.orderId, lines: lines));
    if (done == null || !mounted) return;
    say(context, done);
    await reload();
  }

  @override
  Widget build(BuildContext context) {
    final r = data;
    return Scaffold(
      appBar: AppBar(
        title: Text(r == null ? 'Invoice' : '${r['credit'] == true ? 'Credit note' : 'Invoice'} #${r['invoiceNo']}'),
        actions: [
          if (r != null) IconButton(tooltip: 'Share', onPressed: () => shareReceipt(r, change: widget.change), icon: const Icon(Icons.share_outlined)),
        ],
      ),
      body: r == null ? (failed != null ? StateMessage.error(failed!, onRetry: reload) : const LoadingRows()) : _body(r),
      bottomNavigationBar: r == null
          ? null
          : SafeArea(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(14, 8, 14, 10),
                child: GradientButton(label: 'Print receipt', icon: Icons.print_rounded, expand: true, onPressed: () => printReceipt(r, change: widget.change)),
              ),
            ),
    );
  }

  Widget _body(Map<String, dynamic> r) {
    num v(Object? x) => (x ?? 0) as num;
    final lines = maps(r['lines']);
    final refundable = widget.canRefund && r['credit'] != true && lines.any((l) => l['refunded'] != true);
    return ListView(padding: const EdgeInsets.all(14), children: [
      if (widget.change > 0) DistBanner(Icons.payments_rounded, 'Give change: ${rs(widget.change)}'),
      WebCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(
            '${orderTypeLabel[r['type']] ?? r['type']}${r['table'] == null ? '' : ' · Table ${r['table']}'} · Order #${r['orderNo']}',
            style: const TextStyle(fontWeight: FontWeight.w700),
          ),
          if (r['customer'] != null) Text('${r['customer']}', style: const TextStyle(color: muted)),
          if (r['notes'] != null) Text('${r['notes']}', style: const TextStyle(color: muted, fontSize: 12.5)),
          const Divider(),
          for (final l in lines) FigureRow('${qty(v(l['qty']))} × ${l['name']}${l['refunded'] == true && r['credit'] != true ? ' (refunded)' : ''}', rs(v(l['total']))),
          const Divider(),
          FigureRow('Total', rs(v(r['gross']))),
          for (final d in maps(r['discounts'])) FigureRow('${d['label']}', '-${rs(v(d['amount']))}'),
          if (v(r['service']) > 0) FigureRow('Service charge', rs(v(r['service']))),
          if (v(r['tax']) > 0) FigureRow('Sales tax', rs(v(r['tax']))),
          FigureRow(r['credit'] == true ? 'Refund total' : 'Grand total', rs(v(r['total'])), strong: true),
          for (final p in maps(r['payments'])) FigureRow('Paid (${p['method']})', rs(v(p['amount']))),
          if (r['pra'] != null) FigureRow('PRA invoice', '${(r['pra'] as Map)['no']}'),
        ]),
      ),
      if (refundable) ...[
        const SizedBox(height: 14),
        OutlinedButton.icon(onPressed: _refund, style: OutlinedButton.styleFrom(foregroundColor: noStock), icon: const Icon(Icons.undo_rounded), label: const Text('Refund')),
      ],
    ]);
  }
}

class _RefundSheet extends StatefulWidget {
  const _RefundSheet({required this.orderId, required this.lines});
  final String orderId;
  final List<Map<String, dynamic>> lines;
  @override
  State<_RefundSheet> createState() => _RefundSheetState();
}

class _RefundSheetState extends State<_RefundSheet> {
  late final _state = AppScope.read(context);
  late final _send = OneSend(_state.localStore, _state.api, 'rest.refund.${widget.orderId}', path: restPath);
  final Set<String> _chosen = {};
  final _reason = TextEditingController();
  String _method = 'cash';

  /// A refund sent with no answer: it is sent again as it was.
  bool _locked = false;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _send.unfinished().then((kept) {
      final input = kept?['input'] as Map<String, dynamic>?;
      if (input == null || !mounted) return;
      setState(() {
        _locked = true;
        _chosen.addAll(((input['itemIds'] ?? const []) as List).cast<String>());
        _reason.text = '${input['reason'] ?? ''}';
        _method = '${input['method']}';
      });
    });
  }

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_chosen.isEmpty) return setState(() => _error = 'Choose what is refunded.');
    if (_reason.text.trim().isEmpty) return setState(() => _error = 'Give the reason.');
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = await _send.send('refund', {'orderId': widget.orderId, 'itemIds': _chosen.toList(), 'reason': _reason.text.trim(), 'method': _method});
      if (mounted) Navigator.pop(context, 'Credit note #${r['invoiceNo']}: give back ${rs(r['total'] as num)}');
    } on ApiException catch (e) {
      final kept = await _send.unfinished();
      if (!mounted) return;
      setState(() {
        _busy = false;
        _locked = kept != null;
        _error = e.message;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final amount = widget.lines.where((l) => _chosen.contains(l['id'])).fold(0.0, (s, l) => s + (l['refundable'] as num));
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 0, 16, 16 + MediaQuery.viewInsetsOf(context).bottom),
      child: ListView(shrinkWrap: true, children: [
        const Text('Refund', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
        const SizedBox(height: 6),
        if (_locked) const DistBanner(Icons.help_outline_rounded, 'This refund may not have reached MAVIN.pk. Send it again: it cannot be made twice.'),
        for (final l in widget.lines)
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            controlAffinity: ListTileControlAffinity.leading,
            title: Text('${qty(l['qty'] as num)} × ${l['name']}'),
            secondary: Text(rs(l['refundable'] as num)),
            value: _chosen.contains(l['id']),
            onChanged: _locked ? null : (on) => setState(() => on == true ? _chosen.add('${l['id']}') : _chosen.remove(l['id'])),
          ),
        TextField(controller: _reason, enabled: !_locked, textCapitalization: TextCapitalization.sentences, decoration: const InputDecoration(labelText: 'Reason')),
        const SizedBox(height: 10),
        DropdownButtonFormField<String>(
          initialValue: _method,
          key: ValueKey(_method),
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'Money given back by'),
          items: [for (final m in restMethods.entries) DropdownMenuItem(value: m.key, child: Text(m.value))],
          onChanged: _locked ? null : (v) => setState(() => _method = v!),
        ),
        if (_error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_error!, style: const TextStyle(color: noStock))),
        const SizedBox(height: 14),
        GradientButton(
          label: _locked ? 'Send again' : 'Refund ${rs(amount)}',
          icon: Icons.undo_rounded,
          busy: _busy,
          expand: true,
          colors: const [Color(0xFFF43F5E), Color(0xFFE11D48)],
          onPressed: _save,
        ),
      ]),
    );
  }
}
