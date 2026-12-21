import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:gal/gal.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:url_launcher/url_launcher.dart';

import 'account.dart';
import 'editor.dart';
import 'api.dart';
import 'compress.dart';
import 'lan_screen.dart';
import 'main.dart';
import 'pages.dart';
import 'preview.dart';
import 'shelf.dart';
import 'tools.dart';
import 'store.dart';
import 'words.dart';

/// The Print button: find the shop (QR or typed code), then open it, taking any chosen files along.
Future<void> startPrint(BuildContext context, Api api, Store store, {List<File> files = const []}) async {
  // Opens the connection to PrintLey while the camera looks for the code, so the shop loads at once after it.
  unawaited(api.call('/health').then((_) {}, onError: (_) {}));
  final text = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => ScanScreen(store: store, waiting: files.isEmpty ? null : fileName(files.first))));
  if (text == null || !context.mounted) return;
  final slug = shopSlug(text);
  if (slug == null) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t("That isn't a PrintLey shop code."))));
    return;
  }
  await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ShopScreen(api: api, store: store, slug: slug, initial: files)));
}

class ScanScreen extends StatefulWidget {
  const ScanScreen({super.key, this.waiting, this.store});

  /// With a store, the screen also offers printing over the shop's Wi-Fi when the internet is down.
  final Store? store;

  /// The name of a file waiting to be printed.
  final String? waiting;

  @override
  State<ScanScreen> createState() => _ScanScreenState();
}

class _ScanScreenState extends State<ScanScreen> {
  // Only QR codes, checked on every camera frame: that is the quickest to read.
  final _camera = MobileScannerController(formats: const [BarcodeFormat.qrCode], detectionSpeed: DetectionSpeed.unrestricted, returnImage: false, autoZoom: true);
  bool _done = false;

  @override
  void dispose() {
    _camera.dispose();
    super.dispose();
  }

  void _finish(String value) {
    if (_done) return;
    _done = true;
    Navigator.of(context).pop(value);
  }

  Future<void> _type() async {
    final code = TextEditingController();
    final value = await showDialog<String>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: Text(t('Shop code')),
        content: TextField(controller: code, autofocus: true, textDirection: TextDirection.ltr, onSubmitted: (v) => Navigator.of(dialog).pop(v)),
        actions: [
          TextButton(onPressed: () => Navigator.of(dialog).pop(), child: Text(t('Cancel'))),
          TextButton(onPressed: () => Navigator.of(dialog).pop(code.text), child: Text(t('Open shop'))),
        ],
      ),
    );
    if (value != null && value.trim().isNotEmpty && mounted) _finish(value);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(
          title: Text(t("Scan the shop's QR code")),
          actions: [IconButton(tooltip: t('Torch'), onPressed: _camera.toggleTorch, icon: const Icon(Icons.flashlight_on_rounded))],
        ),
        body: Stack(fit: StackFit.expand, children: [
          MobileScanner(
            controller: _camera,
            onDetect: (capture) {
              final value = capture.barcodes.isEmpty ? null : capture.barcodes.first.rawValue;
              if (value != null && shopSlug(value) != null) _finish(value);
            },
          ),
          IgnorePointer(
            child: Center(
              child: Container(width: 240, height: 240, decoration: BoxDecoration(border: Border.all(color: Colors.white, width: 4), borderRadius: BorderRadius.circular(28))),
            ),
          ),
          SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(children: [
                if (widget.waiting != null)
                  Card(child: ListTile(leading: const Icon(Icons.description_rounded), title: Text('${t('Ready to print:')} ${widget.waiting}'))),
                const Spacer(),
                Text(t('Point your camera at the QR on the counter.'),
                    textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600, shadows: [Shadow(blurRadius: 6)])),
                const SizedBox(height: 12),
                FilledButton.icon(
                  style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: brandDeep),
                  onPressed: _type,
                  icon: const Icon(Icons.keyboard_rounded),
                  label: Text(t('Type the shop code instead')),
                ),
                if (widget.store != null)
                  TextButton.icon(
                    style: TextButton.styleFrom(foregroundColor: Colors.white),
                    onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => LanScreen(store: widget.store!))),
                    icon: const Icon(Icons.wifi_tethering_rounded),
                    label: Text(t('No internet? Send to nearby PrintLey')),
                  ),
              ]),
            ),
          ),
        ]),
      );
}

class PrintFile {
  PrintFile(this.id, this.name, this.pages, this.status, this.error);
  final String id;
  final String name;
  int pages;
  String status;
  String error;
  bool colour = false;
  bool bothSides = false;

  /// `plain` or `photo` paper, and `normal` or `high` quality.
  String media = 'plain';
  String quality = 'normal';

  /// `cnic` or `photos` when the app laid the file out, otherwise empty.
  String product = '';
  int copies = 1;
  String range = '';
  String kind = '';
  bool shopPrints = false;

  /// The customer has seen the preview of a converted file and chosen.
  bool checked = false;

  bool get isOffice => const ['docx', 'xlsx', 'pptx'].contains(kind);
  bool get needsCheck => status == 'ready' && isOffice && !checked;

  /// What the shop's printers can do on the chosen paper.
  Map _can(Map services) => media == 'photo' ? (services['photoPaper'] as Map? ?? const {}) : services;

  bool offersColour(Map services) => _can(services)['colour'] == true;
  bool offersBothSides(Map services) => _can(services)['duplex'] == true;
  bool offersHigh(Map services) => (services['highQuality'] as Map?)?[media] == true;

  /// Turns off whatever the shop can't do after a choice is changed.
  void fit(Map services) {
    if (media == 'photo' && services['photoPaper'] == null) media = 'plain';
    if (!offersColour(services)) colour = false;
    if (!offersBothSides(services)) bothSides = false;
    if (!offersHigh(services)) quality = 'normal';
  }

  /// The choices that suit what the file is, when it has just been added.
  void suggest(Map services, String localName) {
    if (product == 'photos') {
      if (services['photoPaper'] != null) media = 'photo';
      colour = true;
    }
    if (product == 'cnic') bothSides = localName.startsWith(cardCopyTwoSidedName);
    fit(services);
  }

  /// A4 when the shop has it, otherwise the first size it does have.
  String paperFor(Map services) {
    final list = (_can(services)['paper'] as List?) ?? const [];
    return list.isEmpty || list.contains('A4') ? 'A4' : '${list.first}';
  }

  Map<String, dynamic> item(Map services) => {
        'documentId': id,
        'options': {
          'paper': paperFor(services),
          'media': media,
          'quality': quality,
          'colour': colour,
          'duplex': bothSides && pages > 1 ? 'long' : 'none',
          'copies': copies,
          'pages': range.trim().isEmpty ? 'all' : range.trim(),
        },
      };
}

class ShopScreen extends StatefulWidget {
  const ShopScreen({super.key, required this.api, required this.store, required this.slug, this.initial = const []});
  final Api api;
  final Store store;
  final String slug;

  /// Files from the phone's shelf, uploaded as soon as the shop opens.
  final List<File> initial;

  @override
  State<ShopScreen> createState() => _ShopScreenState();
}

class _ShopScreenState extends State<ShopScreen> {
  Map<String, dynamic>? _shop;
  String? _session;
  final List<PrintFile> _files = [];
  int? _total;
  String? _method;
  Map<String, dynamic>? _me;
  String _error = '';
  bool _busy = false;
  String _note = '';
  bool _deleteAfter = false;
  Timer? _converting;
  int _quoteNo = 0;

  @override
  void initState() {
    super.initState();
    _loadMe();
    _run(() async {
      // The shop's details and the upload session are asked for together, not one after the other.
      final session = widget.api.call('/public/shops/${widget.slug}/sessions', method: 'POST').then<String?>((s) => (s as Map)['token'] as String, onError: (_) => null);
      final shop = await widget.api.call('/public/shops/${widget.slug}') as Map<String, dynamic>;
      _session ??= await session;
      _shop = shop;
      final payments = shop['payments'] as Map;
      if (payments['cash'] == true && payments['transfer'] != true) _method = 'cash';
      if (shop['open'] == true && widget.initial.isNotEmpty) {
        for (final file in widget.initial) {
          await _upload(fileName(file), await file.readAsBytes());
        }
        await _price();
      }
    });
  }

  Future<void> _loadMe() async {
    final me = await loadMe(widget.api, widget.store);
    if (mounted) setState(() => _me = me);
  }

  /// Wallet chosen: sign in or top up first if that's what is missing.
  Future<void> _useWallet() async {
    if (_me == null) {
      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => SignInScreen(api: widget.api, store: widget.store)));
      await _loadMe();
    }
    if (_me != null && mounted) setState(() => _method = 'wallet');
  }

  bool get _short => _method == 'wallet' && _total != null && ((_me?['balancePaisa'] as num?) ?? 0) < _total!;

  @override
  void dispose() {
    _converting?.cancel();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action) async {
    setState(() {
      _busy = true;
      _error = '';
    });
    try {
      await action();
    } on ApiError catch (e) {
      _error = e.message;
    } catch (_) {
      _error = 'That did not work. Please try again.';
    }
    if (mounted) setState(() => _busy = false);
  }

  Map<String, String> get _auth => {'x-upload-token': _session ?? ''};

  Map get _services => (_shop?['services'] as Map?) ?? const {};

  Future<void> _upload(String name, Uint8List bytes) async {
    // A big PDF is made smaller first (same pages, same paper size), so it fits and travels fast.
    if (name.toLowerCase().endsWith('.pdf') && bytes.length >= compressAbove) {
      if (mounted) setState(() => _note = t('Making the file smaller…'));
      try {
        final smaller = await compressPdf(bytes, target: Api.maxPdfBytes * 9 ~/ 10, onPage: (n) {
          if (mounted) setState(() => _note = '${t('Making the file smaller…')} $n');
        });
        if (smaller != null) bytes = smaller;
      } catch (_) {
        // Keep the original; the size check says so if it is still too big.
      }
      if (mounted) setState(() => _note = '');
    }
    _session ??= (await widget.api.call('/public/shops/${widget.slug}/sessions', method: 'POST') as Map)['token'] as String;
    final tag = productTag(name);
    final doc = await widget.api.call('/public/documents', bytes: bytes, headers: {..._auth, 'x-file-name': Uri.encodeComponent(name), if (tag.isNotEmpty) 'x-product': tag}) as Map;
    _files.add(PrintFile('${doc['id']}', '${doc['fileName']}', (doc['pages'] as num?)?.toInt() ?? 0, '${doc['status']}', '')
      ..kind = '${doc['kind']}'
      ..product = '${doc['product'] ?? ''}'
      ..suggest(_services, name));
    if (doc['status'] == 'converting') _converting ??= Timer.periodic(const Duration(seconds: 3), (_) => _checkConversion());
  }

  Future<void> _checkConversion() async {
    try {
      final docs = await widget.api.call('/public/documents', headers: _auth) as List;
      for (final d in docs.cast<Map>()) {
        for (final f in _files.where((f) => f.id == d['id'])) {
          f.status = '${d['status']}';
          f.pages = (d['pages'] as num?)?.toInt() ?? 0;
          f.error = '${d['error'] ?? ''}';
        }
      }
      if (_files.every((f) => f.status != 'converting')) {
        _converting?.cancel();
        _converting = null;
        await _price();
      }
      if (mounted) setState(() {});
    } on ApiError {
      // Tried again on the next tick.
    }
  }

  Future<void> _pickFiles() => _run(() async {
        final picked = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: ['pdf', 'docx', 'xlsx', 'pptx', 'jpg', 'jpeg', 'png']);
        for (final file in picked) {
          await _upload(file.name, await file.readAsBytes());
        }
        await _price();
      });

  Future<void> _takePhoto() => _run(() async {
        final photo = await ImagePicker().pickImage(source: ImageSource.camera, maxWidth: 2480, maxHeight: 3508, imageQuality: 90);
        if (photo == null) return;
        await _upload('photo.jpg', await photo.readAsBytes());
        await _price();
      });

  /// Scans pages at the counter, lets the customer fix them, then sends them to this shop.
  Future<void> _scanHere() async {
    final pages = await scanPages(context);
    if (pages == null || !mounted) return;
    final edited = await Navigator.push<List<Uint8List>>(
      context,
      MaterialPageRoute(builder: (_) => PageEditorScreen(pages: pages, retake: (c) async => (await scanPages(c))?.firstOrNull)),
    );
    if (edited == null || !mounted) return;
    await _run(() async {
      final name = '${stamp('Scan')}.pdf';
      final bytes = await scanPdf(edited);
      await Shelf().add(name, bytes);
      await _upload(name, bytes);
      await _price();
    });
  }

  /// CNIC copy made here: the finished sheet goes straight into this order.
  Future<void> _cnicHere() => Navigator.of(context).push(MaterialPageRoute(
        builder: (_) => CardCopyScreen(
          api: widget.api,
          store: widget.store,
          shelf: Shelf(),
          sendTo: (name, bytes) async {
            await _run(() async {
              await _upload(name, bytes);
              await _price();
            });
          },
        ),
      ));

  /// Files already on this phone's shelf.
  Future<void> _fromShelf() async {
    final files = await Shelf().list();
    if (!mounted) return;
    if (files.isEmpty) {
      setState(() => _error = t('No files yet'));
      return;
    }
    final chosen = await showModalBottomSheet<List<File>>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (sheet) {
        final picked = <File>{};
        return StatefulBuilder(
          builder: (context, set) => SafeArea(
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Text(t('My files'), style: Theme.of(context).textTheme.titleLarge),
              Flexible(
                child: ListView(shrinkWrap: true, children: [
                  for (final f in files)
                    CheckboxListTile(
                      value: picked.contains(f),
                      title: Text(fileName(f), maxLines: 2, overflow: TextOverflow.ellipsis),
                      subtitle: Text(fileSize(f.lengthSync())),
                      onChanged: (v) => set(() => v == true ? picked.add(f) : picked.remove(f)),
                    ),
                ]),
              ),
              Padding(
                padding: const EdgeInsets.all(12),
                child: FilledButton(onPressed: picked.isEmpty ? null : () => Navigator.pop(sheet, picked.toList()), child: Text(t('Send to this shop'))),
              ),
            ]),
          ),
        );
      },
    );
    if (chosen == null || !mounted) return;
    await _run(() async {
      for (final f in chosen) {
        await _upload(fileName(f), await f.readAsBytes());
      }
      await _price();
    });
  }

  List<Map<String, dynamic>> get _items => [for (final f in _files.where((f) => f.status == 'ready')) f.item(_services)];

  /// The server's price. An older answer arriving late is ignored.
  Future<void> _price() async {
    final mine = ++_quoteNo;
    if (mounted) setState(() => _total = null);
    if (_items.isEmpty) return;
    try {
      final quote = await widget.api.call('/public/quote', body: {'items': _items}, headers: _auth) as Map;
      if (mine == _quoteNo && mounted) {
        setState(() {
          _total = (quote['totalPaisa'] as num).toInt();
          _error = '';
        });
      }
    } on ApiError catch (e) {
      if (mine == _quoteNo && mounted) setState(() => _error = e.message);
    }
  }

  void _change(VoidCallback change) {
    setState(change);
    _price();
  }

  Future<void> _remove(PrintFile file) => _run(() async {
        await widget.api.call('/public/documents/${file.id}', method: 'DELETE', headers: _auth);
        _files.remove(file);
        await _price();
      });

  Future<void> _preview(PrintFile file) async {
    final shopPrints = await Navigator.of(context)
        .push<bool>(MaterialPageRoute(builder: (_) => PreviewScreen(api: widget.api, path: '/public/documents/${file.id}/preview', headers: _auth, name: file.name, ask: file.isOffice)));
    if (shopPrints == null || !mounted) return;
    await _run(() async {
      if (shopPrints != file.shopPrints) {
        await widget.api.call('/public/documents/${file.id}/shop-print', body: {'on': shopPrints}, headers: _auth);
        file.shopPrints = shopPrints;
      }
      file.checked = true;
      await _price();
    });
  }

  Future<void> _order() => _run(() async {
        try {
          // Signed in, the order counts towards the account (and a friend's invite reward).
          final token = await customerToken(widget.store);
          final order = await widget.api.call('/public/orders',
              body: {'items': _items, 'payMethod': _method, 'expectedTotalPaisa': _total, if (_deleteAfter) 'deleteAfterPrint': true}, headers: {..._auth, if (token != null) ...customerAuth(token)}) as Map;
          await widget.store.addOrder(shop: '${_shop!['name']}', code: '${order['collectionCode']}', token: '${order['trackingToken']}');
          if (mounted) {
            await Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => TrackScreen(api: widget.api, token: '${order['trackingToken']}')));
          }
        } on ApiError catch (e) {
          if (e.code == 'price_changed') await _price();
          rethrow;
        }
      });

  @override
  Widget build(BuildContext context) {
    final shop = _shop;
    if (shop == null) {
      return Scaffold(appBar: AppBar(), body: Padding(padding: const EdgeInsets.all(16), child: _busy ? const Center(child: CircularProgressIndicator()) : Problem(_error)));
    }
    final services = shop['services'] as Map;
    final payments = shop['payments'] as Map;
    return Scaffold(
      appBar: AppBar(title: Text('${shop['name']}')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        if (shop['open'] != true)
          Card(child: Padding(padding: const EdgeInsets.all(16), child: Text('${shop['reason']}')))
        else ...[
          Row(children: [
            Expanded(child: FilledButton.icon(onPressed: _busy ? null : _pickFiles, icon: const Icon(Icons.upload_file_rounded), label: const Text('Choose files'))),
            const SizedBox(width: 8),
            OutlinedButton.icon(onPressed: _busy ? null : _takePhoto, icon: const Icon(Icons.photo_camera_rounded), label: const Text('Photo')),
          ]),
          const SizedBox(height: 8),
          Wrap(spacing: 8, children: [
            ActionChip(avatar: const Icon(Icons.document_scanner_rounded, size: 18), label: Text(t('Scan documents')), onPressed: _busy ? null : _scanHere),
            ActionChip(avatar: const Icon(Icons.badge_rounded, size: 18), label: Text(t('CNIC copy')), onPressed: _busy ? null : _cnicHere),
            ActionChip(avatar: const Icon(Icons.folder_rounded, size: 18), label: Text(t('My files')), onPressed: _busy ? null : _fromShelf),
          ]),
          if (_busy) const Padding(padding: EdgeInsets.only(top: 12), child: LinearProgressIndicator()),
          if (_busy && _note.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text(_note)),
          const SizedBox(height: 12),
          Problem(_error),
          for (final file in _files) _fileCard(file, services),
          if (_items.isNotEmpty) ...[
            const SizedBox(height: 8),
            Text(t('The shop can view your file to check it before printing.'), style: Theme.of(context).textTheme.bodySmall),
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              value: _deleteAfter,
              onChanged: (v) => setState(() => _deleteAfter = v),
              title: Text(t('Delete my files as soon as they are printed')),
              subtitle: Text(t('Otherwise they are kept private for one hour, then deleted.')),
            ),
            const SizedBox(height: 8),
            Text('How will you pay?', style: Theme.of(context).textTheme.titleMedium),
            Wrap(spacing: 8, children: [
              if (payments['cash'] == true) ChoiceChip(label: const Text('Cash at the counter'), selected: _method == 'cash', onSelected: (_) => setState(() => _method = 'cash')),
              if (payments['transfer'] == true) ChoiceChip(label: const Text('Bank / wallet transfer'), selected: _method == 'transfer', onSelected: (_) => setState(() => _method = 'transfer')),
              if (payments['wallet'] == true)
                ChoiceChip(
                  avatar: const Icon(Icons.account_balance_wallet_rounded, size: 18),
                  label: Text(_me == null ? t('PrintLey Wallet') : '${t('PrintLey Wallet')} (${rupees(_me!['balancePaisa'] as num)})'),
                  selected: _method == 'wallet',
                  onSelected: (_) => _useWallet(),
                ),
            ]),
            const SizedBox(height: 12),
            Text(_total == null ? 'Working out the price…' : 'Total ${rupees(_total!)}', style: Theme.of(context).textTheme.headlineSmall),
            const SizedBox(height: 8),
            if (_short) ...[
              Text(t('Your wallet doesn’t have enough for this print.')),
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: () async {
                  await Navigator.of(context).push(MaterialPageRoute(builder: (_) => WalletScreen(api: widget.api, store: widget.store)));
                  await _loadMe();
                },
                icon: const Icon(Icons.add_rounded),
                label: Text(t('Add money')),
              ),
              const SizedBox(height: 8),
            ],
            if (_files.any((f) => f.needsCheck)) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(t('Check the preview of your files before ordering.'))),
            FilledButton(onPressed: _busy || _total == null || _method == null || _short || _files.any((f) => f.needsCheck) ? null : _order, child: Text(_method == 'wallet' ? t('Pay & Print') : 'Place order')),
          ],
        ],
      ]),
    );
  }

  /// One setting, with its choices side by side.
  Widget _choice(String label, List<(String, String)> options, String chosen, ValueChanged<String> pick) => Padding(
        padding: const EdgeInsets.only(top: 6),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(t(label), style: const TextStyle(fontWeight: FontWeight.w600)),
          Wrap(spacing: 8, children: [for (final (value, name) in options) ChoiceChip(label: Text(t(name)), selected: chosen == value, onSelected: (_) => pick(value))]),
        ]),
      );

  Widget _fileCard(PrintFile file, Map services) => Card(
        key: ValueKey(file.id),
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(child: Text(file.name, style: const TextStyle(fontWeight: FontWeight.w600))),
              IconButton(tooltip: 'Remove file', onPressed: () => _remove(file), icon: const Icon(Icons.delete_outline_rounded)),
            ]),
            if (file.status == 'converting') const Text('Preparing…'),
            if (file.status == 'failed') Text(file.error, style: const TextStyle(color: Color(0xFFB42318))),
            if (file.status == 'ready') ...[
              Text('${file.pages} page${file.pages == 1 ? '' : 's'}'),
              if (file.needsCheck) ...[
                Text(t('This file was converted to PDF. Check the preview before ordering.')),
                const SizedBox(height: 6),
                FilledButton.icon(onPressed: _busy ? null : () => _preview(file), icon: const Icon(Icons.visibility_rounded), label: Text(t('Check the preview'))),
              ] else ...[
                if (file.shopPrints) Text(t('The shop will print this file for you.')),
                TextButton.icon(onPressed: _busy ? null : () => _preview(file), icon: const Icon(Icons.visibility_rounded), label: Text(t('Preview'))),
              ],
              if (services['photoPaper'] != null)
                _choice('Paper type', const [('plain', 'Plain paper'), ('photo', 'Photo paper')], file.media, (v) => _change(() {
                  file.media = v;
                  file.fit(services);
                })),
              if (file.offersColour(services)) _choice('Colour', const [('bw', 'Black & white'), ('colour', 'Colour')], file.colour ? 'colour' : 'bw', (v) => _change(() => file.colour = v == 'colour')),
              if (file.offersBothSides(services) && file.pages > 1)
                _choice('Sides', const [('one', 'Single side'), ('both', 'Double sided')], file.bothSides ? 'both' : 'one', (v) => _change(() => file.bothSides = v == 'both')),
              if (file.product == 'cnic' && file.pages > 1 && !file.offersBothSides(services))
                Text(t('This shop can’t print double sided, so the front and back come on two sheets.')),
              if (file.offersHigh(services)) _choice('Print quality', const [('normal', 'Normal'), ('high', 'High')], file.quality, (v) => _change(() => file.quality = v)),
              Row(children: [
                const Text('Copies'),
                IconButton(tooltip: 'One copy less', onPressed: file.copies > 1 ? () => _change(() => file.copies--) : null, icon: const Icon(Icons.remove_circle_outline_rounded)),
                Text('${file.copies}'),
                IconButton(tooltip: 'One copy more', onPressed: file.copies < 50 ? () => _change(() => file.copies++) : null, icon: const Icon(Icons.add_circle_outline_rounded)),
              ]),
              if (file.pages > 1)
                TextFormField(
                  initialValue: file.range,
                  decoration: const InputDecoration(labelText: 'Pages (empty = all)', hintText: '1-3,5'),
                  onChanged: (v) => _change(() => file.range = v),
                ),
            ],
          ]),
        ),
      );
}

const statusWords = {
  'awaiting_payment': 'Waiting for payment',
  'verifying_payment': 'The shop is checking your payment',
  'awaiting_cash_approval': 'Pay cash at the counter',
  'queued': 'In the print queue',
  'downloading': 'Sending to the printer',
  'submitted_to_printer': 'Sent to the printer',
  'printing': 'Printing',
  'completed': 'Printed. Collect your pages.',
  'needs_attention': 'The shop needs to check the printer',
  'failed': 'Printing failed. Please ask at the counter.',
  'cancelled': 'Cancelled',
  'expired': 'This order timed out',
  'refund_due': 'Not printed. The shop owes you a refund.',
  'refunded': 'Refunded',
};

/// The shop's phone in the form wa.me needs, or null if it isn't a Pakistani mobile.
String? whatsappNumber(String phone) {
  final digits = phone.replaceAll(RegExp(r'\D'), '').replaceFirst(RegExp(r'^00'), '').replaceFirst(RegExp(r'^0'), '92');
  return RegExp(r'^923\d{9}$').hasMatch(digits) ? digits : null;
}

class TrackScreen extends StatefulWidget {
  const TrackScreen({super.key, required this.api, required this.token});
  final Api api;
  final String token;

  @override
  State<TrackScreen> createState() => _TrackScreenState();
}

class _TrackScreenState extends State<TrackScreen> {
  Map<String, dynamic>? _order;
  String _error = '';
  final _reference = TextEditingController();
  Timer? _timer;

  Map<String, String> get _auth => {'x-tracking-token': widget.token};

  @override
  void initState() {
    super.initState();
    _load();
    _timer = Timer.periodic(const Duration(seconds: 5), (_) => _load());
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final order = await widget.api.call('/public/order', headers: _auth) as Map<String, dynamic>;
      if (!mounted) return;
      setState(() {
        _order = order;
        _error = '';
      });
      if (const ['completed', 'cancelled', 'expired', 'refunded'].contains(order['status'])) _timer?.cancel();
    } on ApiError catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  Future<void> _send(String path, Object body) async {
    try {
      await widget.api.call(path, body: body, headers: _auth);
      await _load();
    } on ApiError catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  Future<void> _report() async {
    var message = '';
    final send = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(t('Something went wrong?')),
        content: TextField(autofocus: true, maxLength: 300, minLines: 2, maxLines: 4, onChanged: (v) => message = v, decoration: InputDecoration(helperText: t('The shop will see this.'))),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: Text(t('Cancel'))),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: Text(t('Send to the shop'))),
        ],
      ),
    );
    if (send == true && message.trim().isNotEmpty) await _send('/public/order/problem', {'message': message});
  }

  List<Widget> _help(Map<String, dynamic> order) {
    final problem = order['problem'] as Map?;
    final phone = '${(order['shop'] as Map)['phone'] ?? ''}';
    final whatsapp = whatsappNumber(phone);
    return [
      if (problem != null) ...[
        const SizedBox(height: 12),
        Text('${t(problem['closed'] == true ? 'The shop marked this as sorted out:' : 'The shop has your message:')} ${problem['message']}'),
      ],
      if (order['canReport'] == true) ...[
        const SizedBox(height: 12),
        OutlinedButton.icon(onPressed: _report, icon: const Icon(Icons.report_problem_rounded), label: Text(t('Something went wrong?'))),
      ],
      if (phone.isNotEmpty) ...[
        const SizedBox(height: 12),
        Row(children: [
          if (whatsapp != null) ...[
            Expanded(
              child: OutlinedButton.icon(
                onPressed: () => launchUrl(Uri.https('wa.me', '/$whatsapp', {'text': 'PrintLey order ${order['collectionCode']}'}), mode: LaunchMode.externalApplication),
                icon: const Icon(Icons.chat_rounded),
                label: const Text('WhatsApp'),
              ),
            ),
            const SizedBox(width: 8),
          ],
          Expanded(
            child: OutlinedButton.icon(
              onPressed: () => launchUrl(Uri(scheme: 'tel', path: phone.replaceAll(RegExp(r'[^\d+]'), ''))),
              icon: const Icon(Icons.call_rounded),
              label: Text(t('Call the shop')),
            ),
          ),
        ]),
      ],
    ];
  }

  /// Saves the shop's QR to the gallery, so a banking app can read it from there.
  Future<void> _saveQr(String slug, String kind) async {
    String message;
    try {
      await Gal.putImageBytes(await widget.api.download('/public/shops/$slug/qr/$kind'), name: 'PrintLey-$slug-$kind');
      message = t('QR saved to your gallery');
    } catch (_) {
      message = t("Couldn't save it. Allow photo access and try again.");
    }
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  List<Widget> _qrCodes(Map<String, dynamic> order) {
    final slug = '${(order['shop'] as Map)['slug']}';
    return [
      for (final kind in (order['qr'] as List? ?? const []))
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(children: [
              Text(const {'jazzcash': 'JazzCash', 'easypaisa': 'Easypaisa', 'bank': 'Bank'}[kind] ?? '$kind', style: const TextStyle(fontWeight: FontWeight.w800)),
              const SizedBox(height: 8),
              Image.network('${widget.api.base}/api/public/shops/$slug/qr/$kind', height: 220, semanticLabel: 'QR', errorBuilder: (_, _, _) => const SizedBox(height: 80, child: Icon(Icons.qr_code_2_rounded, size: 48))),
              const SizedBox(height: 8),
              OutlinedButton.icon(onPressed: () => _saveQr(slug, '$kind'), icon: const Icon(Icons.download_rounded), label: Text(t('Save to gallery'))),
            ]),
          ),
        ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final order = _order;
    return Scaffold(
      appBar: AppBar(title: Text(order == null ? 'Your print' : '${(order['shop'] as Map)['name']}')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Problem(_error),
        if (order != null) ...[
          Card(
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(children: [
                Text(statusWords[order['status']] ?? '${order['status']}', textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleLarge),
                const SizedBox(height: 16),
                const Text('Your collection code'),
                Text('${order['collectionCode']}', style: const TextStyle(fontSize: 40, fontWeight: FontWeight.w800, letterSpacing: 8)),
                Text(rupees(order['totalPaisa'] as num), style: Theme.of(context).textTheme.headlineSmall),
              ]),
            ),
          ),
          if (order['transferDetails'] != null || (order['qr'] as List? ?? const []).isNotEmpty) ...[
            const SizedBox(height: 12),
            const Text('Send the exact amount to'),
            if ('${order['transferDetails'] ?? ''}'.isNotEmpty) Text('${order['transferDetails']}', style: const TextStyle(fontWeight: FontWeight.w600)),
            ..._qrCodes(order),
            TextField(controller: _reference, decoration: const InputDecoration(labelText: 'Transaction reference')),
            const SizedBox(height: 8),
            FilledButton(onPressed: () => _send('/public/order/transfer', {'reference': _reference.text}), child: const Text('I have sent it')),
          ],
          if (const ['awaiting_cash', 'unpaid'].contains(order['payState'])) ...[
            const SizedBox(height: 12),
            OutlinedButton(onPressed: () => _send('/public/order/cancel', const {}), child: const Text('Cancel order')),
          ],
          ..._help(order),
        ],
      ]),
    );
  }
}
