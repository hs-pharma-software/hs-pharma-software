import 'dart:typed_data';

import 'package:intl/intl.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import '../core/dist.dart' show plain;
import '../core/format.dart';
import '../core/rest.dart';

/// The receipt and the kitchen ticket on 80 mm roll paper, as the website
/// prints them. The built-in PDF font has Latin letters only.
String _when(Object? iso) {
  final at = DateTime.tryParse('${iso ?? ''}');
  return at == null ? '' : DateFormat('d MMM yyyy, h:mm a', 'en_US').format(at.toLocal());
}

const _roll = PdfPageFormat(80 * PdfPageFormat.mm, double.infinity, marginLeft: 4 * PdfPageFormat.mm, marginRight: 4 * PdfPageFormat.mm, marginTop: 3 * PdfPageFormat.mm, marginBottom: 6 * PdfPageFormat.mm);

pw.Widget _row(String a, String b, {bool bold = false, double size = 8.5}) {
  final style = pw.TextStyle(fontSize: size, fontWeight: bold ? pw.FontWeight.bold : pw.FontWeight.normal);
  return pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [pw.Expanded(child: pw.Text(a, style: style)), pw.SizedBox(width: 6), pw.Text(b, style: style)]);
}

pw.Widget _centre(String text, {bool bold = false, double size = 8.5}) =>
    pw.Center(child: pw.Text(text, textAlign: pw.TextAlign.center, style: pw.TextStyle(fontSize: size, fontWeight: bold ? pw.FontWeight.bold : pw.FontWeight.normal)));

pw.Widget _rule() => pw.Divider(height: 7, thickness: .5, borderStyle: pw.BorderStyle.dashed);

Future<Uint8List> restReceiptPdf(Map<String, dynamic> r, {double change = 0}) {
  num v(Object? x) => (x ?? 0) as num;
  final b = r['business'] as Map<String, dynamic>;
  final pra = r['pra'] as Map<String, dynamic>?;
  final credit = r['credit'] == true;
  const small = pw.TextStyle(fontSize: 8.5);
  final pdf = pw.Document();
  pdf.addPage(pw.Page(
    pageFormat: _roll,
    build: (_) => pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.stretch, mainAxisSize: pw.MainAxisSize.min, children: [
      _centre('${b['name']}', bold: true, size: 12),
      if (b['address'] != null) _centre('${b['address']}'),
      if (b['phone'] != null) _centre('Ph: ${b['phone']}'),
      if (b['pntn'] != null) _centre('PRA PNTN: ${b['pntn']}'),
      pw.SizedBox(height: 3),
      _centre(credit ? 'CREDIT NOTE / REFUND' : 'SALES INVOICE', bold: true, size: 9.5),
      _rule(),
      _row('Invoice #${r['invoiceNo'] ?? '-'}', _when(r['at'])),
      _row('${orderTypeLabel[r['type']] ?? r['type']}${r['table'] == null ? '' : ' · ${r['table']}'}', 'Order #${r['orderNo']}'),
      if (r['cashier'] != null) _row('Cashier', '${r['cashier']}'),
      if (r['customer'] != null) _row('Customer', '${r['customer']}'),
      if (credit && r['notes'] != null) pw.Text('${r['notes']}', style: small),
      _rule(),
      for (final l in maps(r['lines'])) ...[
        pw.Text('${l['name']}', style: pw.TextStyle(fontSize: 8.5, fontWeight: pw.FontWeight.bold)),
        if (((l['modifiers'] ?? const []) as List).isNotEmpty) pw.Text('  + ${(l['modifiers'] as List).join(', ')}', style: small),
        for (final p in maps(l['parts'])) pw.Text('  - ${qty(v(p['qty']))} x ${p['name']}', style: small),
        _row('  ${qty(v(l['qty']))} x ${v(l['price']).toStringAsFixed(2)}', v(l['total']).toStringAsFixed(2)),
      ],
      _rule(),
      _row('Total', v(r['gross']).toStringAsFixed(2)),
      for (final d in maps(r['discounts'])) _row('${d['label']}', '-${v(d['amount']).toStringAsFixed(2)}'),
      if (v(r['service']) > 0) _row('Service charge', v(r['service']).toStringAsFixed(2)),
      if (v(r['tax']) > 0) _row('Amount before tax', (v(r['total']) - v(r['tax'])).toStringAsFixed(2)),
      if (v(r['tax']) > 0) _row('Sales tax (${plain(v(r['taxRate']))}%)', v(r['tax']).toStringAsFixed(2)),
      _row(credit ? 'Refund total' : 'Grand total', v(r['total']).toStringAsFixed(2), bold: true, size: 10),
      for (final p in maps(r['payments'])) _row('Paid (${p['method']})', v(p['amount']).toStringAsFixed(2)),
      if (change > 0) _row('Change', change.toStringAsFixed(2)),
      if (pra != null) ...[
        pw.SizedBox(height: 6),
        _centre('PRA Invoice No', bold: true),
        _centre('${pra['no']}'),
        pw.SizedBox(height: 3),
        pw.Center(child: pw.BarcodeWidget(barcode: pw.Barcode.qrCode(), data: '${pra['qr']}', width: 74, height: 74)),
        _centre('Verify at PRA or the FBR Asaan app', size: 7),
      ] else if (r['praNote'] != null) ...[
        pw.SizedBox(height: 6),
        _centre('${r['praNote']}', size: 8),
      ],
      _rule(),
      _centre('Thank you!', size: 7.5),
      _centre('Powered by MAVIN', size: 7),
    ]),
  ));
  return pdf.save();
}

Future<void> shareReceipt(Map<String, dynamic> r, {double change = 0}) async =>
    Printing.sharePdf(bytes: await restReceiptPdf(r, change: change), filename: 'Receipt-${r['invoiceNo']}.pdf');

Future<void> printReceipt(Map<String, dynamic> r, {double change = 0}) async {
  final bytes = await restReceiptPdf(r, change: change);
  await Printing.layoutPdf(name: 'Receipt-${r['invoiceNo']}', format: _roll, onLayout: (_) async => bytes);
}

Future<Uint8List> kitchenTicketPdf(Map<String, dynamic> t) {
  final pdf = pw.Document();
  const small = pw.TextStyle(fontSize: 9);
  pdf.addPage(pw.Page(
    pageFormat: _roll,
    build: (_) => pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.stretch, mainAxisSize: pw.MainAxisSize.min, children: [
      _centre('KITCHEN ORDER #${t['kotNo']}', bold: true, size: 13),
      _centre('${t['station']}'),
      _rule(),
      _row(t['table'] == null ? orderTypeLabel[t['type']] ?? '${t['type']}' : 'Table ${t['table']}', 'Order #${t['orderNo']}', bold: true, size: 10),
      pw.Text(_when(t['sentAt']), style: small),
      _rule(),
      for (final i in maps(t['items'])) ...[
        pw.Text('${qty(i['qty'] as num)} x ${i['name']}', style: pw.TextStyle(fontSize: 12, fontWeight: pw.FontWeight.bold)),
        if (((i['modifiers'] ?? const []) as List).isNotEmpty) pw.Text('  + ${(i['modifiers'] as List).join(', ')}', style: small),
        if (i['notes'] != null) pw.Text('  Note: ${i['notes']}', style: small),
        pw.SizedBox(height: 3),
      ],
    ]),
  ));
  return pdf.save();
}

Future<void> printKitchenTicket(Map<String, dynamic> ticket) async {
  final bytes = await kitchenTicketPdf(ticket);
  await Printing.layoutPdf(name: 'KOT-${ticket['kotNo']}', format: _roll, onLayout: (_) async => bytes);
}
