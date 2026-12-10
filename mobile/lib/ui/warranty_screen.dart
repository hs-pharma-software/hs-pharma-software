import 'dart:convert';
import 'dart:typed_data';

import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:printing/printing.dart';

import '../core/api.dart';
import '../core/format.dart';
import '../core/models.dart';
import '../main.dart';
import 'page_form.dart' show pickDay;
import 'states.dart';
import 'theme.dart';
import 'warranty_pdf.dart';

const _api = '/api/invoices/warranty/';

/// Product warranties of one invoice (the website's Product Warranty): the ones
/// issued, a new one, and its certificate to share or print.
class WarrantyScreen extends StatefulWidget {
  const WarrantyScreen({super.key, required this.invoice});
  final InvoiceDetail invoice;
  @override
  State<WarrantyScreen> createState() => _WarrantyScreenState();
}

class _WarrantyScreenState extends State<WarrantyScreen> {
  List<Map<String, dynamic>>? _list;
  Object? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<Object?> _ask(Map<String, Object?> body) async =>
      (await AppScope.read(context).api.post(_api, {'invoiceId': widget.invoice.head.id, ...body}))['result'];

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final r = await _ask({'action': 'list'});
      if (mounted) setState(() => _list = [for (final x in (r as List? ?? const [])) (x as Map).cast<String, dynamic>()]);
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  /// The certificate of one warranty, to the share sheet or the printer.
  Future<void> _certificate(String id, {required bool print}) async {
    if (_busy) return;
    setState(() => _busy = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      final w = ((await _ask({'action': 'get', 'id': id})) as Map).cast<String, dynamic>();
      final Uint8List bytes = await warrantyPdf(w, customer: widget.invoice.head.customer, invoiceNo: widget.invoice.head.no);
      final name = 'Warranty-${w['purchaseNo']}.pdf';
      if (print) {
        await Printing.layoutPdf(onLayout: (_) async => bytes, name: name);
      } else {
        await Printing.sharePdf(bytes: bytes, filename: name);
      }
    } on ApiException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _new() async {
    final issued = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => _WarrantyForm(invoice: widget.invoice)));
    if (issued == true) _load();
  }

  @override
  Widget build(BuildContext context) {
    final list = _list;
    Widget body;
    if (_error != null) {
      body = StateMessage.error(_error!, onRetry: _load);
    } else if (list == null) {
      body = const Center(child: CircularProgressIndicator());
    } else if (list.isEmpty) {
      body = StateMessage(icon: Icons.workspace_premium_outlined, title: 'No warranty on this invoice yet', detail: 'Issue one for a product that was sold.', action: 'New warranty', onAction: _new);
    } else {
      body = ListView(padding: const EdgeInsets.fromLTRB(12, 12, 12, 96), children: [
        for (final w in list)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: WebCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Text('${w['productName']}', style: const TextStyle(fontWeight: FontWeight.w700)),
                const SizedBox(height: 2),
                Text('Serial ${w['serialNo']} · Purchase no. ${w['purchaseNo']}', style: const TextStyle(color: muted, fontSize: 12.5)),
                const SizedBox(height: 10),
                Row(children: [
                  Expanded(child: OutlinedButton.icon(onPressed: _busy ? null : () => _certificate('${w['id']}', print: false), icon: const Icon(Icons.ios_share_rounded, size: 18), label: const Text('Share'))),
                  const SizedBox(width: 8),
                  Expanded(child: OutlinedButton.icon(onPressed: _busy ? null : () => _certificate('${w['id']}', print: true), icon: const Icon(Icons.print_outlined, size: 18), label: const Text('Print'))),
                ]),
              ]),
            ),
          ),
      ]);
    }
    final no = widget.invoice.head.no;
    return Scaffold(
      appBar: AppBar(
        title: Text('Warranty${no == null ? '' : ' · invoice #$no'}'),
        bottom: _busy ? const PreferredSize(preferredSize: Size.fromHeight(3), child: LinearProgressIndicator(minHeight: 3)) : null,
      ),
      body: body,
      floatingActionButton: list == null || list.isEmpty ? null : FloatingActionButton.extended(onPressed: _new, icon: const Icon(Icons.add_rounded), label: const Text('New warranty')),
    );
  }
}

class _WarrantyForm extends StatefulWidget {
  const _WarrantyForm({required this.invoice});
  final InvoiceDetail invoice;
  @override
  State<_WarrantyForm> createState() => _WarrantyFormState();
}

class _WarrantyFormState extends State<_WarrantyForm> {
  final _form = GlobalKey<FormState>();
  final _dealer = TextEditingController();
  final _model = TextEditingController();
  final _serial = TextEditingController();
  final _statement = TextEditingController();
  final _period = TextEditingController();
  late final Map<String, String> _products = {
    for (final i in widget.invoice.items)
      if (i.productId != null && i.qty > 0) i.productId!: i.product,
  };
  late String? _product = _products.length == 1 ? _products.keys.first : null;
  String _unit = 'months';
  String _start = DateTime.now().toIso8601String().substring(0, 10);
  Uint8List? _logo;
  String? _logoType;
  String? _error;
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_dealer, _model, _serial, _statement, _period]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _pickLogo() async {
    // Made smaller on the phone: the server takes up to 1 MB.
    final file = await ImagePicker().pickImage(source: ImageSource.gallery, maxWidth: 600, maxHeight: 600, imageQuality: 85);
    if (file == null) return;
    final bytes = await file.readAsBytes();
    final png = bytes.length > 4 && bytes[0] == 0x89 && bytes[1] == 0x50;
    final jpeg = bytes.length > 2 && bytes[0] == 0xFF && bytes[1] == 0xD8;
    if (!mounted) return;
    setState(() {
      if (!png && !jpeg) {
        _error = 'Choose a PNG or JPEG picture.';
      } else if (bytes.length > 1024 * 1024) {
        _error = 'That picture is too large. Choose one under 1 MB.';
      } else {
        _logo = bytes;
        _logoType = png ? 'png' : 'jpeg';
        _error = null;
      }
    });
  }

  Future<void> _issue() async {
    if (_busy) return;
    if (!_form.currentState!.validate()) return;
    if (_logo == null) return setState(() => _error = 'Add the product company\'s logo.');
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await AppScope.read(context).api.post(_api, {
        'action': 'issue',
        'invoiceId': widget.invoice.head.id,
        'productId': _product,
        'dealer': _dealer.text.trim(),
        'model': _model.text.trim(),
        'serialNo': _serial.text.trim(),
        'statement': _statement.text.trim(),
        'period': int.parse(_period.text.trim()),
        'unit': _unit,
        'start': _start,
        'companyLogo': 'data:image/$_logoType;base64,${base64Encode(_logo!)}',
      });
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _text(String label, TextEditingController c, {int max = 120, int lines = 1}) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: LabeledField(
          label: label,
          required: true,
          child: TextFormField(
            controller: c,
            maxLines: lines,
            maxLength: max,
            textCapitalization: TextCapitalization.sentences,
            decoration: const InputDecoration(counterText: ''),
            validator: (v) => (v ?? '').trim().isEmpty ? 'Enter ${label.toLowerCase()}.' : null,
          ),
        ),
      );

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('New warranty')),
        body: Form(
          key: _form,
          child: ListView(padding: const EdgeInsets.fromLTRB(16, 14, 16, 24), children: [
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: LabeledField(
                label: 'Product',
                required: true,
                child: DropdownButtonFormField<String>(
                  initialValue: _product,
                  isExpanded: true,
                  items: [for (final e in _products.entries) DropdownMenuItem(value: e.key, child: Text(e.value, overflow: TextOverflow.ellipsis))],
                  onChanged: (v) => setState(() => _product = v),
                  validator: (v) => v == null ? 'Choose a product.' : null,
                ),
              ),
            ),
            _text('Dealer purchased from', _dealer, max: 200),
            _text('Model no.', _model),
            _text('Serial no.', _serial),
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: LabeledField(
                label: 'Product company logo',
                required: true,
                child: OutlinedButton(
                  onPressed: _pickLogo,
                  style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(64), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(fieldRadius))),
                  child: _logo == null
                      ? const Row(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(Icons.add_photo_alternate_outlined), SizedBox(width: 8), Text('Choose a picture')])
                      : Padding(padding: const EdgeInsets.all(8), child: Image.memory(_logo!, height: 56, fit: BoxFit.contain, semanticLabel: 'Chosen logo. Tap to change.')),
                ),
              ),
            ),
            _text('Warranty statement', _statement, max: 1500, lines: 3),
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Expanded(
                  child: LabeledField(
                    label: 'Period',
                    required: true,
                    child: TextFormField(
                      controller: _period,
                      keyboardType: TextInputType.number,
                      validator: (v) {
                        final n = int.tryParse((v ?? '').trim());
                        return n == null || n < 1 || n > 99999 ? 'Enter a number.' : null;
                      },
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: LabeledField(
                    label: 'In',
                    child: DropdownButtonFormField<String>(
                      initialValue: _unit,
                      items: const [DropdownMenuItem(value: 'days', child: Text('Days')), DropdownMenuItem(value: 'months', child: Text('Months')), DropdownMenuItem(value: 'years', child: Text('Years'))],
                      onChanged: (v) => setState(() => _unit = v ?? _unit),
                    ),
                  ),
                ),
              ]),
            ),
            LabeledField(
              label: 'Starts on',
              required: true,
              child: OutlinedButton.icon(
                onPressed: () async {
                  final v = await pickDay(context, _start);
                  if (v != null && mounted) setState(() => _start = v);
                },
                icon: const Icon(Icons.calendar_today_outlined, size: 18),
                label: Text(dayMonthYear(_start)),
              ),
            ),
            if (_error != null) Padding(padding: const EdgeInsets.only(top: 12), child: Semantics(liveRegion: true, child: Text(_error!, style: const TextStyle(color: noStock, fontWeight: FontWeight.w600)))),
            const SizedBox(height: 18),
            GradientButton(label: _busy ? 'Issuing…' : 'Issue warranty', icon: Icons.workspace_premium_rounded, busy: _busy, expand: true, height: 52, onPressed: _issue),
          ]),
        ),
      );
}
