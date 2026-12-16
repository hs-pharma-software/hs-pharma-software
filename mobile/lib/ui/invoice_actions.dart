import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:printing/printing.dart';

import '../core/api.dart';
import '../core/format.dart';
import '../core/models.dart';
import '../core/pages.dart';
import '../main.dart';
import 'invoice_share.dart';
import 'page_form.dart' show pickDay;
import 'rest_common.dart';
import 'theme.dart';
import 'warranty_screen.dart';
import 'web_section.dart';

/// Where MAVIN.pk runs an invoice's actions (src/server/appScreens/common-invoice.ts).
const invoiceActionsPage = '/invoices/actions';

/// One thing that can be done with an invoice.
class InvoiceAction {
  const InvoiceAction(this.label, this.icon, this.color, this.run);
  final String label;
  final IconData icon;
  final Color color;

  /// True when the invoice changed (the screen reloads), null when it is gone.
  final Future<bool?> Function(BuildContext context) run;
}

/// The website's actions this login has on this invoice, without Mark paid and
/// Delete, which each screen places by itself.
List<InvoiceAction> invoiceActions(InvoiceDetail d) {
  final id = d.head.id;
  final no = d.head.no;
  return [
    if (d.can.contains('whatsapp'))
      InvoiceAction('WhatsApp', Icons.chat_rounded, whatsappGreen, (c) async {
        await shareInvoice(c, invoiceId: id);
        return false;
      }),
    if (d.can.contains('pdf'))
      InvoiceAction('PDF', Icons.picture_as_pdf_outlined, noStock, (c) async {
        await shareInvoicePdf(c, invoiceId: id);
        return false;
      }),
    if (d.can.contains('pdf'))
      InvoiceAction('Print', Icons.print_outlined, ink, (c) async {
        await printInvoice(c, id);
        return false;
      }),
    if (d.can.contains('edit')) InvoiceAction('Edit', Icons.edit_outlined, mavinAccent, (c) => openInvoiceForm(c, id, no: no)),
    if (d.can.contains('clone')) InvoiceAction('Clone', Icons.copy_rounded, purchaseBlue, (c) => openInvoiceForm(c, id, no: no, clone: true)),
    if (d.can.contains('challan'))
      InvoiceAction('Delivery challan', Icons.local_shipping_outlined, lowStock, (c) => showChallan(c, d)),
    if (d.can.contains('warranty'))
      InvoiceAction('Warranty', Icons.workspace_premium_outlined, const Color(0xFF7C3AED), (c) async {
        await Navigator.push(c, MaterialPageRoute(builder: (_) => WarrantyScreen(invoice: d)));
        return false;
      }),
  ];
}

/// Edit (or copy) the invoice in the website's own form, so nothing on it is
/// lost. True when it was saved.
Future<bool> openInvoiceForm(BuildContext context, String id, {int? no, bool clone = false}) async {
  final saved = await Navigator.push<bool>(
    context,
    MaterialPageRoute(
      builder: (_) => WebSectionPage(
        title: clone ? 'Clone invoice${no == null ? '' : ' #$no'}' : 'Edit invoice${no == null ? '' : ' #$no'}',
        path: '/invoices/open',
        query: {clone ? 'clone' : 'edit': id},
      ),
    ),
  );
  if (saved == true && context.mounted) say(context, clone ? 'New invoice saved.' : 'Invoice saved.');
  // Also after Back: the form may have saved before the page was left.
  return true;
}

Future<void> printInvoice(BuildContext context, String id, {bool challan = false}) async {
  final api = AppScope.read(context).api;
  final messenger = ScaffoldMessenger.of(context);
  messenger.showSnackBar(const SnackBar(content: Text('Preparing to print…'), duration: Duration(seconds: 2)));
  try {
    final bytes = Uint8List.fromList(await api.postBytes('/api/invoices/share/', {'action': 'pdf', 'invoiceId': id, 'purpose': 'download', if (challan) 'deliveryChallan': true}));
    await Printing.layoutPdf(onLayout: (_) async => bytes, name: challan ? 'Delivery challan' : 'Invoice');
  } on ApiException catch (e) {
    messenger.showSnackBar(SnackBar(content: Text(e.message)));
  }
}

/// Sends one action to MAVIN.pk; true when it was done.
Future<bool> _send(BuildContext context, String op, String id, [Map<String, dynamic> values = const {}]) async {
  final state = AppScope.read(context);
  final messenger = ScaffoldMessenger.of(context);
  try {
    final r = await PageSend(state.localStore, state.api, invoiceActionsPage, op, {'id': id}).send(values);
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text('${r['message'] ?? 'Saved.'}')));
    return true;
  } on ApiException catch (e) {
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(e.offline ? 'No internet. Try again when you are connected: it will not be done twice.' : e.message)));
    return false;
  }
}

/// Mark paid: shows what will be recorded, and asks how it was received for a surgery bill.
Future<bool> markPaid(BuildContext context, InvoiceDetail d) async {
  final surgery = d.type == 'hospital_surgery';
  final method = await showModalBottomSheet<String>(
    context: context,
    isScrollControlled: true,
    builder: (_) => _MarkPaidSheet(d: d, surgery: surgery),
  );
  if (method == null || !context.mounted) return false;
  return _send(context, 'markPaid', d.head.id, {'method': method});
}

class _MarkPaidSheet extends StatefulWidget {
  const _MarkPaidSheet({required this.d, required this.surgery});
  final InvoiceDetail d;
  final bool surgery;
  @override
  State<_MarkPaidSheet> createState() => _MarkPaidSheetState();
}

class _MarkPaidSheetState extends State<_MarkPaidSheet> {
  String _method = 'cash';

  @override
  Widget build(BuildContext context) {
    final h = widget.d.head;
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text('Mark invoice${h.no == null ? '' : ' #${h.no}'} paid', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
          const SizedBox(height: 4),
          Text('${h.customer} · bill ${rs(h.payable)}, paid ${rs(h.paid)}', style: const TextStyle(color: muted)),
          const SizedBox(height: 16),
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(color: const Color(0xFFECFDF5), borderRadius: BorderRadius.circular(16)),
            child: Column(children: [
              const Text('Recorded as received', style: TextStyle(color: Color(0xFF047857), fontSize: 12.5, fontWeight: FontWeight.w600)),
              const SizedBox(height: 4),
              FittedBox(child: Text(rs(h.balance), style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w800, color: Color(0xFF047857)))),
            ]),
          ),
          if (widget.surgery) ...[
            const SizedBox(height: 14),
            const Text('Received by', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: muted)),
            const SizedBox(height: 6),
            Wrap(spacing: 8, children: [
              for (final (value, label) in const [('cash', 'Cash'), ('card', 'Card'), ('online', 'Online transfer'), ('bank', 'Bank deposit')])
                ChoiceChip(label: Text(label), selected: _method == value, onSelected: (_) => setState(() => _method = value)),
            ]),
          ],
          const SizedBox(height: 18),
          GradientButton(label: 'Mark paid', icon: Icons.check_circle_rounded, expand: true, height: 52, colors: const [Color(0xFF059669), Color(0xFF047857)], onPressed: () => Navigator.pop(context, _method)),
          const SizedBox(height: 6),
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        ]),
      ),
    );
  }
}

/// Delete with the reason, which goes to Delete History. True when deleted.
Future<bool> deleteInvoice(BuildContext context, InvoiceDetail d) async {
  final no = d.head.no;
  final reason = await confirmDo(
    context,
    'Delete invoice${no == null ? '' : ' #$no'}?',
    detail: '${d.head.customer} · ${rs(d.head.payable)}. Its stock goes back.',
    yes: 'Delete invoice',
    reason: true,
  );
  if (reason == null || !context.mounted) return false;
  return _send(context, 'delete', d.head.id, {'reason': reason});
}

/// The delivery challan: issue it with a date, then send or print it.
Future<bool> showChallan(BuildContext context, InvoiceDetail d) async {
  final id = d.head.id;
  final date = d.challanDate;
  if (date == null) {
    if (!d.can.contains('issueChallan')) {
      say(context, 'Your login cannot issue a delivery challan. It needs permission to edit invoices.');
      return false;
    }
    final today = DateTime.now().toIso8601String().substring(0, 10);
    if (d.printWithoutDate) return _send(context, 'challan', id, {'date': today});
    return _issueChallan(context, id, today);
  }
  final choice = await showModalBottomSheet<String>(
    context: context,
    builder: (ctx) => SafeArea(
      child: ListView(shrinkWrap: true, children: [
        ListTile(title: const Text('Delivery challan', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)), subtitle: Text(d.printWithoutDate ? 'Prints with a blank date' : 'Dated ${dayMonthYear(date)}')),
        if (d.can.contains('whatsapp')) ListTile(leading: const Icon(Icons.chat_rounded, color: whatsappGreen), title: const Text('Send on WhatsApp'), onTap: () => Navigator.pop(ctx, 'wa')),
        if (d.can.contains('pdf')) ListTile(leading: const Icon(Icons.picture_as_pdf_outlined), title: const Text('Share PDF'), onTap: () => Navigator.pop(ctx, 'pdf')),
        if (d.can.contains('pdf')) ListTile(leading: const Icon(Icons.print_outlined), title: const Text('Print'), onTap: () => Navigator.pop(ctx, 'print')),
        if (!d.can.contains('pdf') && !d.can.contains('whatsapp'))
          const Padding(padding: EdgeInsets.fromLTRB(16, 4, 16, 8), child: Text('Invoice PDF and WhatsApp are not switched on for this business. Print the challan from the website.', style: TextStyle(color: muted))),
        if (d.can.contains('issueChallan')) ListTile(leading: const Icon(Icons.edit_calendar_outlined), title: const Text('Change date'), onTap: () => Navigator.pop(ctx, 'date')),
      ]),
    ),
  );
  if (!context.mounted) return false;
  switch (choice) {
    case 'wa':
      await shareInvoice(context, invoiceId: id, challan: true);
    case 'pdf':
      await shareInvoicePdf(context, invoiceId: id, challan: true);
    case 'print':
      await printInvoice(context, id, challan: true);
    case 'date':
      return _issueChallan(context, id, date);
  }
  return false;
}

Future<bool> _issueChallan(BuildContext context, String id, String start) async {
  final date = await pickDay(context, start);
  if (date == null || !context.mounted) return false;
  return _send(context, 'challan', id, {'date': date});
}

/// The actions as large labelled buttons, three or four to a row.
class ActionGrid extends StatelessWidget {
  const ActionGrid({super.key, required this.actions, required this.onPressed});
  final List<InvoiceAction> actions;
  final void Function(InvoiceAction action) onPressed;

  @override
  Widget build(BuildContext context) => LayoutBuilder(builder: (context, box) {
        final columns = box.maxWidth >= 480 ? 4 : 3;
        final width = (box.maxWidth - (columns - 1) * 8) / columns;
        return Wrap(spacing: 8, runSpacing: 8, children: [
          for (final a in actions)
            SizedBox(
              width: width,
              child: WebCard(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 12),
                onTap: () => onPressed(a),
                child: Column(children: [
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(color: a.color.withValues(alpha: .10), borderRadius: BorderRadius.circular(12)),
                    child: Icon(a.icon, color: a.color, size: 22),
                  ),
                  const SizedBox(height: 6),
                  Text(a.label, maxLines: 1, overflow: TextOverflow.ellipsis, textAlign: TextAlign.center, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
                ]),
              ),
            ),
        ]);
      });
}
