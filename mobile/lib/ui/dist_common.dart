import 'package:material_ui/material_ui.dart';

import '../core/api.dart';
import '../core/dist_sales.dart';
import '../core/format.dart';
import '../main.dart';
import 'form_bits.dart';
import 'theme.dart';

/// Pieces the distributor's screens share.

class DistBanner extends StatelessWidget {
  const DistBanner(this.icon, this.text, {super.key, this.action, this.onAction});
  final IconData icon;
  final String text;
  final String? action;
  final VoidCallback? onAction;
  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(color: amberHi, borderRadius: BorderRadius.circular(12)),
        child: Row(children: [
          Icon(icon, size: 18, color: const Color(0xFF92400E)),
          const SizedBox(width: 8),
          Expanded(child: Text(text, style: const TextStyle(color: Color(0xFF92400E), fontSize: 12.5))),
          if (action != null) TextButton(onPressed: onAction, child: Text(action!)),
        ]),
      );
}

/// Choose one of many by typing part of its name.
Future<T?> pickFrom<T>(BuildContext context, String title, List<T> all, String Function(T) name, String Function(T) detail) => showModalBottomSheet<T>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _PickSheet<T>(title: title, all: all, name: name, detail: detail),
    );

class _PickSheet<T> extends StatefulWidget {
  const _PickSheet({required this.title, required this.all, required this.name, required this.detail});
  final String title;
  final List<T> all;
  final String Function(T) name;
  final String Function(T) detail;
  @override
  State<_PickSheet<T>> createState() => _PickSheetState<T>();
}

class _PickSheetState<T> extends State<_PickSheet<T>> {
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final q = _query.toLowerCase();
    final shown = widget.all.where((x) => '${widget.name(x)} ${widget.detail(x)}'.toLowerCase().contains(q)).take(60).toList();
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
          child: TextField(autofocus: true, decoration: InputDecoration(labelText: widget.title, prefixIcon: const Icon(Icons.search_rounded)), onChanged: (v) => setState(() => _query = v)),
        ),
        Expanded(
          child: shown.isEmpty
              ? const Center(child: Text('Nothing matches.'))
              : ListView.builder(
                  itemCount: shown.length,
                  itemBuilder: (_, i) => ListTile(
                    title: Text(widget.name(shown[i])),
                    subtitle: widget.detail(shown[i]).isEmpty ? null : Text(widget.detail(shown[i])),
                    onTap: () => Navigator.pop(context, shown[i]),
                  ),
                ),
        ),
      ]),
    );
  }
}

const payMethods = {'cash': 'Cash', 'bank': 'Bank', 'cheque': 'Cheque', 'digital': 'Digital'};

class MethodPicker extends StatelessWidget {
  const MethodPicker({super.key, required this.value, required this.onChanged});
  final String value;
  final ValueChanged<String>? onChanged;
  @override
  Widget build(BuildContext context) => DropdownButton<String>(
        value: value,
        items: [for (final m in payMethods.entries) DropdownMenuItem(value: m.key, child: Text(m.value))],
        onChanged: onChanged == null ? null : (v) => onChanged!(v!),
      );
}

/// A small coloured label: a status or a balance. The words carry the meaning, not the colour alone.
class Pill extends StatelessWidget {
  const Pill(this.text, this.color, {super.key});
  final String text;
  final Color color;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
        decoration: BoxDecoration(color: color.withValues(alpha: .12), borderRadius: BorderRadius.circular(20)),
        child: Text(text, style: TextStyle(color: color, fontSize: 11.5, fontWeight: FontWeight.w700)),
      );
}

/// A name and details on the left, an amount and its label on the right.
class DocRow extends StatelessWidget {
  const DocRow({super.key, required this.title, required this.detail, required this.amount, this.pill, this.onTap, this.footer});
  final String title, detail, amount;
  final Widget? pill, footer;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: WebCard(
          padding: EdgeInsets.zero,
          child: InkWell(
            onTap: onTap,
            borderRadius: BorderRadius.circular(16),
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                      const SizedBox(height: 2),
                      Text(detail, style: const TextStyle(color: muted, fontSize: 12.5)),
                    ]),
                  ),
                  const SizedBox(width: 10),
                  // A large amount or a long status shrinks rather than push the name off the card.
                  ConstrainedBox(
                    constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * .42),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                      FittedBox(fit: BoxFit.scaleDown, child: Text(amount, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14))),
                      if (pill != null) Padding(padding: const EdgeInsets.only(top: 4), child: FittedBox(fit: BoxFit.scaleDown, child: pill)),
                    ]),
                  ),
                ]),
                ?footer,
              ]),
            ),
          ),
        ),
      );
}

/// Label and figure pairs, the last ones bold.
class FigureRow extends StatelessWidget {
  const FigureRow(this.label, this.value, {super.key, this.strong = false});
  final String label, value;
  final bool strong;
  @override
  Widget build(BuildContext context) {
    final style = TextStyle(fontSize: strong ? 15 : 13, fontWeight: strong ? FontWeight.w800 : FontWeight.w500, color: strong ? ink : muted);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(children: [
        Expanded(child: Text(label, style: style)),
        const SizedBox(width: 8),
        Flexible(child: Text(value, style: style, textAlign: TextAlign.end)),
      ]),
    );
  }
}

/// A document waiting on this phone, or what became of it.
class QueuedCard extends StatelessWidget {
  const QueuedCard({super.key, required this.state, required this.done, required this.detail, this.error, this.note, this.onCorrect, this.onRetry, this.onOpen});
  final SendState state;

  /// The title once it is saved, e.g. "Invoice #12 saved".
  final String done, detail;
  final String? error, note;
  final VoidCallback? onCorrect, onRetry, onOpen;

  @override
  Widget build(BuildContext context) {
    final (icon, color, title) = switch (state) {
      SendState.synced => (Icons.cloud_done_rounded, note == null ? saleGreen : lowStock, done),
      SendState.pending => (Icons.cloud_upload_outlined, lowStock, 'Waiting to be sent'),
      SendState.conflict => (Icons.sync_problem_rounded, noStock, 'Needs a look (conflict)'),
      SendState.failed => (Icons.error_outline_rounded, noStock, 'Not saved'),
    };
    final refused = state == SendState.failed || state == SendState.conflict;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: WebCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Icon(icon, color: color),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
                Text(detail, style: const TextStyle(color: muted, fontSize: 12.5)),
                if (error != null) Text(error!, style: const TextStyle(color: noStock, fontSize: 12.5)),
                if (note != null) Text(note!, style: const TextStyle(color: Color(0xFF92400E), fontSize: 12.5)),
              ]),
            ),
          ]),
          if (state != SendState.synced || onOpen != null)
            Wrap(alignment: WrapAlignment.end, children: [
              // Only a refused document may be changed: MAVIN.pk saved nothing of it.
              if (refused && onCorrect != null) TextButton(onPressed: onCorrect, child: const Text('Open and correct')),
              if (state != SendState.synced && onRetry != null) TextButton(onPressed: onRetry, child: const Text('Send now')),
              if (state == SendState.synced && onOpen != null) TextButton(onPressed: onOpen, child: const Text('Open')),
            ]),
        ]),
      ),
    );
  }
}

Future<bool> _sheet(BuildContext context, Widget child) async =>
    await showModalBottomSheet<bool>(context: context, isScrollControlled: true, useSafeArea: true, builder: (_) => child) ?? false;

/// Receive money on an invoice; [settle] also closes its delivery. True when something was recorded.
Future<bool> takePayment(BuildContext context, {required String docId, required double balance, bool settle = false}) =>
    _sheet(context, _PaymentSheet(docId: docId, balance: balance, settle: settle));

class _PaymentSheet extends StatefulWidget {
  const _PaymentSheet({required this.docId, required this.balance, required this.settle});
  final String docId;
  final double balance;
  final bool settle;
  @override
  State<_PaymentSheet> createState() => _PaymentSheetState();
}

class _PaymentSheetState extends State<_PaymentSheet> {
  late final _state = AppScope.read(context);
  late final _send = OneSend(_state.localStore, _state.api, 'payment.${widget.docId}');
  late final _amount = TextEditingController(text: plain(widget.balance));
  final _reference = TextEditingController();
  String _method = 'cash';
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
        _amount.text = plain(input['amount'] as num);
        _method = '${input['method']}';
        _reference.text = '${input['reference'] ?? ''}';
      });
    });
  }

  @override
  void dispose() {
    _amount.dispose();
    _reference.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final amount = double.tryParse(_amount.text.trim()) ?? 0;
    if (amount <= 0) return setState(() => _error = 'Enter an amount.');
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await _send.send('payment', {'docId': widget.docId, 'amount': amount, 'method': _method, 'reference': _reference.text.trim(), 'settle': widget.settle});
      if (mounted) Navigator.pop(context, true);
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
  Widget build(BuildContext context) => Padding(
        padding: EdgeInsets.fromLTRB(16, 0, 16, 16 + MediaQuery.viewInsetsOf(context).bottom),
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('Receive payment · due ${rs(widget.balance)}', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
            const SizedBox(height: 12),
            if (_locked) const DistBanner(Icons.help_outline_rounded, 'This payment may not have reached MAVIN.pk. Send it again: it cannot be recorded twice.'),
            Row(children: [
              Expanded(
                child: TextField(
                  controller: _amount,
                  enabled: !_locked,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  inputFormatters: numberInput,
                  decoration: const InputDecoration(labelText: 'Amount'),
                ),
              ),
              const SizedBox(width: 10),
              MethodPicker(value: _method, onChanged: _locked ? null : (v) => setState(() => _method = v)),
            ]),
            const SizedBox(height: 10),
            TextField(controller: _reference, enabled: !_locked, decoration: const InputDecoration(labelText: 'Reference (cheque no., transaction id)')),
            if (_error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_error!, style: const TextStyle(color: noStock))),
            const SizedBox(height: 14),
            GradientButton(label: _locked ? 'Send again' : 'Save payment', icon: Icons.check_rounded, busy: _busy, expand: true, onPressed: _save),
          ]),
        ),
      );
}

/// Return goods of an invoice (a credit note). [delivery] is "returned" (the
/// whole delivery came back) or "deliver" (the rest was delivered).
Future<bool> makeReturn(BuildContext context, {required String docId, required List<Map<String, dynamic>> items, String? delivery, bool whole = false}) =>
    _sheet(context, _ReturnSheet(docId: docId, items: items, delivery: delivery, whole: whole));

class _ReturnSheet extends StatefulWidget {
  const _ReturnSheet({required this.docId, required this.items, required this.delivery, required this.whole});
  final String docId;
  final List<Map<String, dynamic>> items;
  final String? delivery;
  final bool whole;
  @override
  State<_ReturnSheet> createState() => _ReturnSheetState();
}

class _ReturnSheetState extends State<_ReturnSheet> {
  late final _state = AppScope.read(context);
  late final _send = OneSend(_state.localStore, _state.api, 'return.${widget.docId}');
  late final _items = widget.items.where((i) => (i['returnable'] as num) > 0).toList();
  late final Map<String, String> _qty = {for (final i in _items) '${i['id']}': widget.whole ? plain(i['returnable'] as num) : ''};
  final _reason = TextEditingController();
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
        _reason.text = '${input['reason'] ?? ''}';
        _qty.updateAll((_, _) => '');
        for (final l in (input['lines'] as List).cast<Map<String, dynamic>>()) {
          _qty['${l['itemId']}'] = plain(l['qty'] as num);
        }
      });
    });
  }

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final lines = [
      for (final e in _qty.entries)
        if ((double.tryParse(e.value) ?? 0) > 0) {'itemId': e.key, 'qty': double.parse(e.value)},
    ];
    if (lines.isEmpty) return setState(() => _error = 'Enter the quantity coming back.');
    if (_reason.text.trim().isEmpty) return setState(() => _error = 'Give the reason for the return.');
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await _send.send('return', {'invoiceId': widget.docId, 'lines': lines, 'reason': _reason.text.trim(), 'delivery': ?widget.delivery});
      if (mounted) Navigator.pop(context, true);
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
  Widget build(BuildContext context) => Padding(
        padding: EdgeInsets.fromLTRB(16, 0, 16, 16 + MediaQuery.viewInsetsOf(context).bottom),
        child: ListView(shrinkWrap: true, children: [
          Text(widget.whole ? 'Return the whole delivery' : 'Return items', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
          const SizedBox(height: 10),
          if (_locked) const DistBanner(Icons.help_outline_rounded, 'This return may not have reached MAVIN.pk. Send it again: it cannot be recorded twice.'),
          for (final i in _items)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(children: [
                Expanded(child: Text('${i['name']}\nCan return ${qty(i['returnable'] as num)} ${i['unit'] ?? ''}', style: const TextStyle(fontSize: 13))),
                const SizedBox(width: 10),
                SizedBox(
                  width: 96,
                  child: TextFormField(
                    key: ValueKey('${i['id']}.$_locked'),
                    initialValue: _qty['${i['id']}'],
                    enabled: !_locked && !widget.whole,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    inputFormatters: numberInput,
                    decoration: const InputDecoration(labelText: 'Quantity'),
                    onChanged: (v) => _qty['${i['id']}'] = v,
                  ),
                ),
              ]),
            ),
          TextField(controller: _reason, enabled: !_locked, decoration: const InputDecoration(labelText: 'Reason')),
          if (_error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_error!, style: const TextStyle(color: noStock))),
          const SizedBox(height: 14),
          GradientButton(label: _locked ? 'Send again' : 'Save return', icon: Icons.assignment_return_outlined, busy: _busy, expand: true, onPressed: _save),
        ]),
      );
}
