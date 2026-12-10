import 'dart:convert';
import 'dart:typed_data';

import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;

/// The warranty certificate on A4, with what the website prints. The built-in
/// PDF font has Latin letters only.
Future<Uint8List> warrantyPdf(Map<String, dynamic> w, {required String customer, int? invoiceNo}) {
  String t(Object? v) => '${v ?? ''}'
      .replaceAll(RegExp(r'[‘’]'), "'")
      .replaceAll(RegExp(r'[“”]'), '"')
      .replaceAll(RegExp(r'[^\x20-\x7E\xA0-\xFF\n]'), '?');
  final n = (w['period'] as num?)?.toInt() ?? 0;
  final unit = '${w['unit'] ?? ''}';
  final period = '$n ${n == 1 && unit.endsWith('s') ? unit.substring(0, unit.length - 1) : unit}';
  pw.ImageProvider? logo;
  final data = '${w['companyLogo'] ?? ''}';
  final comma = data.indexOf(',');
  if (comma > 0) {
    try {
      logo = pw.MemoryImage(base64Decode(data.substring(comma + 1)));
    } catch (_) {
      // A picture this printer library cannot read: the certificate goes without it.
    }
  }
  pw.Widget pair(String label, Object? value) => pw.Padding(
        padding: const pw.EdgeInsets.only(bottom: 8),
        child: pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
          pw.Text(label, style: pw.TextStyle(fontSize: 10, fontWeight: pw.FontWeight.bold)),
          pw.Text(t(value), style: const pw.TextStyle(fontSize: 11)),
        ]),
      );
  final blue = PdfColor.fromHex('#1e3a8a');
  final doc = pw.Document();
  doc.addPage(pw.MultiPage(
    pageFormat: PdfPageFormat.a4,
    margin: const pw.EdgeInsets.all(12 * PdfPageFormat.mm),
    build: (_) => [
      pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.start, mainAxisAlignment: pw.MainAxisAlignment.spaceBetween, children: [
        logo == null ? pw.SizedBox(width: 10) : pw.SizedBox(width: 130, height: 56, child: pw.Image(logo, fit: pw.BoxFit.contain, alignment: pw.Alignment.centerLeft)),
        pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.end, children: [
          pw.Text('Product Warranty', style: pw.TextStyle(fontSize: 20, fontWeight: pw.FontWeight.bold)),
          pw.Text('Purchase No. ${t(w['purchaseNo'])}', style: const pw.TextStyle(fontSize: 11)),
          if (invoiceNo != null) pw.Text('Invoice #$invoiceNo', style: const pw.TextStyle(fontSize: 11)),
        ]),
      ]),
      pw.Divider(color: PdfColors.grey400, height: 22),
      pair('Customer', customer),
      pair('Dealer purchased from', w['dealer']),
      pair('Product', w['productName']),
      pair('Model No.', w['model']),
      pair('Serial No.', w['serialNo']),
      pw.Divider(color: PdfColors.grey400),
      pw.Text('Warranty period $period  ·  From ${t(w['start'])}  ·  To ${t(w['end'])}', style: pw.TextStyle(fontSize: 11, fontWeight: pw.FontWeight.bold)),
      pw.Divider(color: PdfColors.grey400),
      pw.SizedBox(height: 8),
      pw.Text(t(w['statement']), style: const pw.TextStyle(fontSize: 11, lineSpacing: 2)),
      pw.SizedBox(height: 24),
      pw.Align(
        alignment: pw.Alignment.centerRight,
        child: pw.Container(
          width: 100,
          height: 100,
          alignment: pw.Alignment.center,
          decoration: pw.BoxDecoration(shape: pw.BoxShape.circle, border: pw.Border.all(color: blue, width: 3)),
          child: pw.Column(mainAxisSize: pw.MainAxisSize.min, children: [
            pw.Text('WARRANTY', style: pw.TextStyle(fontSize: 9, fontWeight: pw.FontWeight.bold, color: blue)),
            pw.SizedBox(height: 4),
            pw.Text(period.toUpperCase(), textAlign: pw.TextAlign.center, style: pw.TextStyle(fontSize: 12, fontWeight: pw.FontWeight.bold, color: blue)),
            pw.SizedBox(height: 4),
            pw.Text('WARRANTY', style: pw.TextStyle(fontSize: 9, fontWeight: pw.FontWeight.bold, color: blue)),
          ]),
        ),
      ),
    ],
  ));
  return doc.save();
}
