import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../core/api.dart';
import '../core/models.dart';
import '../main.dart';
import 'form_bits.dart';
import 'scanner_page.dart';

/// Add Product: name, barcode (typed, or scanned as a barcode or QR code), unit, prices and opening stock.
/// The server saves it as the website's Add Product form does.
class AddProductScreen extends StatefulWidget {
  const AddProductScreen({super.key, this.camera, this.firstCode});

  /// Replaces the camera in tests.
  final Widget Function(void Function(String code) detected)? camera;

  /// A code already scanned (from the Products search), so the form opens with it filled in.
  final String? firstCode;

  @override
  State<AddProductScreen> createState() => _AddProductScreenState();
}

class _AddProductScreenState extends State<AddProductScreen> {
  final _name = TextEditingController();
  final _barcode = TextEditingController();
  final _company = TextEditingController();
  final _sale = TextEditingController();
  final _mrp = TextEditingController();
  final _qty = TextEditingController();
  final _purchase = TextEditingController();
  final _batch = TextEditingController();
  DateTime? _expiry;
  List<({String id, String name})> _units = const [];
  String? _unit;
  List<String>? _classes;
  String _class = 'pharma';
  bool _mayPurchase = true;
  bool _loading = true;
  bool _saving = false;
  String? _error;
  String? _nameError;

  @override
  void initState() {
    super.initState();
    if (widget.firstCode != null) _barcode.text = widget.firstCode!;
    _options();
  }

  @override
  void dispose() {
    for (final c in [_name, _barcode, _company, _sale, _mrp, _qty, _purchase, _batch]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _options() async {
    try {
      final j = await AppScope.read(context).api.get('/api/app/products/', {'options': '1'});
      final units = [for (final u in (j['units'] as List? ?? const [])) (id: '${(u as Map)['id']}', name: '${u['name']}')];
      if (!mounted) return;
      setState(() {
        _units = units;
        _unit = units.where((u) => RegExp(r'^(pcs|piece|pieces|unit)$', caseSensitive: false).hasMatch(u.name.trim())).firstOrNull?.id ?? units.firstOrNull?.id;
        _classes = (j['classes'] as List?)?.map((e) => '$e').toList();
        _mayPurchase = j['purchaseRate'] != false;
        _loading = false;
      });
    } on ApiException catch (e) {
      if (mounted) setState(() => (_error = e.message, _loading = false));
    }
  }

  Future<void> _scan() async {
    FocusScope.of(context).unfocus();
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (ctx) => ScannerPage(
          camera: widget.camera,
          // The first code read is the barcode; the camera closes.
          onCode: (code) async {
            _barcode.text = code;
            if (ctx.mounted) Navigator.of(ctx).pop();
            return (message: code, found: true);
          },
        ),
      ),
    );
    if (mounted && _barcode.text.isNotEmpty) HapticFeedback.selectionClick();
    if (mounted) setState(() {});
  }

  Future<void> _pickExpiry() async {
    final now = DateTime.now();
    final d = await showDatePicker(context: context, initialDate: _expiry ?? DateTime(now.year + 1, now.month, 1), firstDate: DateTime(now.year - 1), lastDate: DateTime(now.year + 15));
    if (d != null) setState(() => _expiry = d);
  }

  String? _date(DateTime? d) => d == null ? null : '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  Future<void> _save() async {
    if (_saving) return;
    final name = _name.text.trim();
    if (name.isEmpty) {
      setState(() => _nameError = 'Enter the product name.');
      return;
    }
    setState(() => (_saving = true, _nameError = null, _error = null));
    try {
      final j = await AppScope.read(context).api.post('/api/app/products/', {
        'name': name,
        'barcode': _barcode.text.trim(),
        'company': _company.text.trim(),
        'unitId': _unit,
        if (_classes != null) 'classification': _class,
        'salePrice': numOf(_sale),
        'mrp': numOf(_mrp),
        'qty': numOf(_qty),
        if (_mayPurchase) 'purchasePrice': numOf(_purchase),
        'batchNo': _batch.text.trim(),
        'expiry': _date(_expiry),
      });
      if (!mounted) return;
      Navigator.of(context).pop(ProductRow.fromJson(j['row'] as Map<String, dynamic>));
    } on ApiException catch (e) {
      if (mounted) setState(() => (_error = e.message, _saving = false));
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Add Product')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : SafeArea(
              child: Column(children: [
                Expanded(
                  child: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 16), keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag, children: [
                    if (_error != null) Container(margin: const EdgeInsets.only(bottom: 10), padding: const EdgeInsets.all(12), decoration: BoxDecoration(color: const Color(0xFFFDECEA), borderRadius: BorderRadius.circular(10)), child: Text(_error!, style: const TextStyle(color: Color(0xFF9D1C1C)))),
                    const SectionLabel('Barcode or QR code'),
                    TextField(
                      controller: _barcode,
                      textInputAction: TextInputAction.next,
                      decoration: InputDecoration(
                        labelText: 'Barcode (optional)',
                        suffixIcon: IconButton(tooltip: 'Scan barcode or QR code', icon: const Icon(Icons.qr_code_scanner_rounded), onPressed: _scan),
                      ),
                    ),
                    const SectionLabel('Product'),
                    TextField(controller: _name, textCapitalization: TextCapitalization.words, textInputAction: TextInputAction.next, decoration: InputDecoration(labelText: 'Product name *', errorText: _nameError)),
                    const SizedBox(height: 12),
                    TextField(controller: _company, textCapitalization: TextCapitalization.words, textInputAction: TextInputAction.next, decoration: const InputDecoration(labelText: 'Company (optional)')),
                    if (_classes != null) ...[
                      const SizedBox(height: 12),
                      SegmentedButton<String>(
                        segments: const [ButtonSegment(value: 'pharma', label: Text('Medicine')), ButtonSegment(value: 'general_store', label: Text('General store'))],
                        selected: {_class},
                        onSelectionChanged: (v) => setState(() => _class = v.first),
                      ),
                    ],
                    if (_units.length > 1) ...[
                      const SizedBox(height: 12),
                      DropdownButtonFormField<String>(
                        initialValue: _unit,
                        isExpanded: true,
                        decoration: const InputDecoration(labelText: 'Unit'),
                        items: [for (final u in _units) DropdownMenuItem(value: u.id, child: Text(u.name))],
                        onChanged: (v) => setState(() => _unit = v),
                      ),
                    ],
                    const SectionLabel('Prices'),
                    Row(children: [
                      Expanded(child: NumField(controller: _sale, label: 'Sale price')),
                      const SizedBox(width: 10),
                      Expanded(child: NumField(controller: _mrp, label: 'MRP (optional)')),
                    ]),
                    const SectionLabel('Opening stock (optional)'),
                    Row(children: [
                      Expanded(child: NumField(controller: _qty, label: 'Quantity')),
                      const SizedBox(width: 10),
                      if (_mayPurchase) Expanded(child: NumField(controller: _purchase, label: 'Purchase price')),
                    ]),
                    const SizedBox(height: 12),
                    Row(children: [
                      Expanded(child: TextField(controller: _batch, textInputAction: TextInputAction.done, decoration: const InputDecoration(labelText: 'Batch no (optional)'))),
                      const SizedBox(width: 10),
                      Expanded(
                        child: InkWell(
                          onTap: _pickExpiry,
                          child: InputDecorator(
                            decoration: InputDecoration(labelText: 'Expiry (optional)', suffixIcon: _expiry == null ? const Icon(Icons.calendar_today_outlined, size: 18) : IconButton(icon: const Icon(Icons.close_rounded, size: 18), onPressed: () => setState(() => _expiry = null))),
                            child: Text(_date(_expiry) ?? '', style: const TextStyle(fontSize: 15)),
                          ),
                        ),
                      ),
                    ]),
                  ]),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
                  child: SizedBox(width: double.infinity, height: 50, child: FilledButton(onPressed: _saving ? null : _save, child: Text(_saving ? 'Saving…' : 'Save product'))),
                ),
              ]),
            ),
    );
  }
}
