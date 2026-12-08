import 'dart:typed_data';

import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import '../core/dist_sales.dart';
import '../core/format.dart';

/// The distributor's sales invoice or credit note on A4, from the server's own
/// figures (the website's print). The built-in PDF font has Latin letters only.
Future<Uint8List> distDocPdf(String business, Map<String, dynamic> doc, List<Map<String, dynamic>> items) {
  num v(Object? x) => (x ?? 0) as num;
  String s(Object? x) => x == null ? '' : '$x';
  final sale = doc['type'] == 'sale';
  final tax = v(doc['tax']) > 0;
  final pdf = pw.Document();
  const small = pw.TextStyle(fontSize: 9);
  final bold = pw.TextStyle(fontSize: 10, fontWeight: pw.FontWeight.bold);
  pw.Widget total(String label, num value, {bool strong = false}) => pw.Padding(
        padding: const pw.EdgeInsets.symmetric(vertical: 1),
        child: pw.Row(children: [pw.Expanded(child: pw.Text(label, style: strong ? bold : small)), pw.Text(rs(value), style: strong ? bold : small)]),
      );
  pdf.addPage(pw.MultiPage(
    pageFormat: PdfPageFormat.a4,
    margin: const pw.EdgeInsets.all(28),
    footer: (c) => pw.Align(alignment: pw.Alignment.centerRight, child: pw.Text('Page ${c.pageNumber} of ${c.pagesCount}', style: small)),
    build: (_) => [
      pw.Text(business, style: pw.TextStyle(fontSize: 16, fontWeight: pw.FontWeight.bold)),
      pw.SizedBox(height: 2),
      pw.Text('${sale ? 'SALES INVOICE' : 'CREDIT NOTE (SALES RETURN)'}  #${doc['no']}', style: bold),
      pw.Text('Date: ${dayMonthYear(s(doc['date']))}', style: small),
      pw.SizedBox(height: 8),
      pw.Text(s(doc['party']), style: bold),
      if (s(doc['address']).isNotEmpty) pw.Text(s(doc['address']), style: small),
      if (s(doc['ntn']).isNotEmpty || s(doc['cnic']).isNotEmpty)
        pw.Text([if (s(doc['ntn']).isNotEmpty) 'NTN ${doc['ntn']}', if (s(doc['cnic']).isNotEmpty) 'CNIC ${doc['cnic']}'].join('   '), style: small),
      if (s(doc['description']).isNotEmpty) pw.Text(s(doc['description']), style: small),
      pw.SizedBox(height: 8),
      pw.TableHelper.fromTextArray(
        headerStyle: pw.TextStyle(fontSize: 8.5, fontWeight: pw.FontWeight.bold),
        cellStyle: const pw.TextStyle(fontSize: 8.5),
        headerDecoration: const pw.BoxDecoration(color: PdfColors.grey200),
        cellAlignments: {for (var i = 3; i < (tax ? 9 : 8); i++) i: pw.Alignment.centerRight},
        columnWidths: {0: const pw.FixedColumnWidth(18), 1: const pw.FlexColumnWidth(3), 2: const pw.FlexColumnWidth(1.6)},
        headers: ['#', 'Product', 'Batch / Expiry', 'Qty', 'Bonus', 'Rate', 'Discount', if (tax) 'Sales tax', 'Amount'],
        data: [
          for (var i = 0; i < items.length; i++)
            [
              '${i + 1}',
              s(items[i]['name']),
              [s(items[i]['batch']), s(items[i]['expiry'])].where((x) => x.isNotEmpty).join(' / '),
              qty(v(items[i]['qty'])),
              qty(v(items[i]['bonus'])),
              plain(v(items[i]['price'])),
              plain(v(items[i]['discount'])),
              if (tax) plain(v(items[i]['tax'])),
              rs(v(items[i]['total'])),
            ],
        ],
      ),
      pw.SizedBox(height: 10),
      pw.Row(children: [
        pw.Spacer(),
        pw.SizedBox(
          width: 250,
          child: pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.stretch, children: [
            total('Gross', v(doc['gross'])),
            total('Discount', v(doc['discount'])),
            if (tax) total('Sales tax', v(doc['tax'])),
            total('Total', v(doc['goods'])),
            if (v(doc['wht']) > 0) total('Withholding tax ${s(doc['whtSection'])} @ ${plain(v(doc['whtRate']))}%', v(doc['wht'])),
            pw.Divider(height: 6),
            total(sale ? 'Payable' : 'Credit', v(doc['payable']), strong: true),
            if (sale) total('Paid', v(doc['paid'])),
            if (sale) total('Balance', v(doc['balance']), strong: true),
          ]),
        ),
      ]),
      if (v(doc['wht']) > 0) ...[
        pw.SizedBox(height: 8),
        pw.Text('Withholding basis: NTN ${s(doc['ntn']).isEmpty ? 'none' : doc['ntn']}, ATL status ${s(doc['whtStatus'])}, on ${rs(v(doc['whtBase']))}', style: small),
      ],
    ],
  ));
  return pdf.save();
}

String _name(Map<String, dynamic> doc) => '${doc['type'] == 'sale' ? 'Invoice' : 'Credit-note'}-${doc['no']}.pdf';

Future<void> shareDistDoc(String business, Map<String, dynamic> doc, List<Map<String, dynamic>> items) async =>
    Printing.sharePdf(bytes: await distDocPdf(business, doc, items), filename: _name(doc));

Future<void> printDistDoc(String business, Map<String, dynamic> doc, List<Map<String, dynamic>> items) async {
  final bytes = await distDocPdf(business, doc, items);
  await Printing.layoutPdf(name: _name(doc), format: PdfPageFormat.a4, onLayout: (_) async => bytes);
}
