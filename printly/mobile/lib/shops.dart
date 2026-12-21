import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api.dart';
import 'customer.dart';
import 'main.dart';
import 'store.dart';
import 'words.dart';

/// Shops that print with PrintLey, by city, with a price check before going there.
class ShopsScreen extends StatefulWidget {
  const ShopsScreen({super.key, required this.api, required this.store, this.files = const []});
  final Api api;
  final Store store;
  final List<File> files;

  @override
  State<ShopsScreen> createState() => _ShopsScreenState();
}

class _ShopsScreenState extends State<ShopsScreen> {
  final _city = TextEditingController();
  List<Map<String, dynamic>>? _shops;
  String _error = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _shops = null;
      _error = '';
    });
    try {
      final list = await widget.api.call('/public/shops?city=${Uri.encodeQueryComponent(_city.text.trim())}') as List;
      if (mounted) setState(() => _shops = list.cast<Map<String, dynamic>>());
    } on ApiError catch (e) {
      if (mounted) {
        setState(() {
          _shops = [];
          _error = e.message;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(t('Find shops'))),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          TextField(
            controller: _city,
            textInputAction: TextInputAction.search,
            onSubmitted: (_) => _load(),
            decoration: InputDecoration(labelText: t('City'), border: const OutlineInputBorder(), suffixIcon: IconButton(tooltip: t('Search'), onPressed: _load, icon: const Icon(Icons.search_rounded))),
          ),
          const SizedBox(height: 8),
          Problem(_error),
          if (_shops == null) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
          if (_shops != null && _shops!.isEmpty && _error.isEmpty) Nothing(Icons.storefront_rounded, t('No shops found yet'), ''),
          for (final shop in _shops ?? const <Map<String, dynamic>>[]) _card(shop),
        ]),
      );

  Widget _card(Map<String, dynamic> shop) {
    final open = shop['open'] == true;
    final from = shop['fromPaisa'] as num?;
    final colour = open ? const Color(0xFF15803D) : const Color(0xFF8A8F99);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            const IconChip(Icons.storefront_rounded),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${shop['name']}', style: const TextStyle(fontWeight: FontWeight.w700)),
                Text([shop['address'], shop['city']].where((v) => '${v ?? ''}'.isNotEmpty).join(', ')),
              ]),
            ),
          ]),
          const SizedBox(height: 8),
          Row(children: [
            Icon(Icons.circle_rounded, size: 10, color: colour),
            const SizedBox(width: 6),
            Text(open ? t('Open now') : t('Closed'), style: TextStyle(color: colour, fontWeight: FontWeight.w600)),
            const Spacer(),
            if (from != null) Text('${t('From')} ${rupees(from)} ${t('per page')}'),
          ]),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            OutlinedButton.icon(
              onPressed: () => launchUrl(
                Uri.https('www.google.com', '/maps/search/', {'api': '1', 'query': '${shop['name']} ${shop['address'] ?? ''} ${shop['city']}'}),
                mode: LaunchMode.externalApplication,
              ),
              icon: const Icon(Icons.directions_rounded),
              label: Text(t('Directions')),
            ),
            OutlinedButton.icon(
              onPressed: () => showModalBottomSheet<void>(context: context, showDragHandle: true, isScrollControlled: true, builder: (_) => PriceCheck(api: widget.api, slug: '${shop['slug']}')),
              icon: const Icon(Icons.calculate_rounded),
              label: Text(t('Price check')),
            ),
            if (open)
              FilledButton(
                style: FilledButton.styleFrom(minimumSize: const Size(120, 48)),
                onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ShopScreen(api: widget.api, store: widget.store, slug: '${shop['slug']}', initial: widget.files))),
                child: Text(t('Print here')),
              ),
          ]),
        ]),
      ),
    );
  }
}

/// The shop's own rate multiplied out. The final price is the server's, from the real file.
class PriceCheck extends StatefulWidget {
  const PriceCheck({super.key, required this.api, required this.slug});
  final Api api;
  final String slug;

  @override
  State<PriceCheck> createState() => _PriceCheckState();
}

class _PriceCheckState extends State<PriceCheck> {
  List<Map<String, dynamic>>? _rates;
  String _error = '';
  int _pages = 1;
  int _copies = 1;
  bool _colour = false;

  @override
  void initState() {
    super.initState();
    widget.api.call('/public/shops/${widget.slug}').then((shop) {
      if (mounted) setState(() => _rates = ((shop as Map)['rates'] as List).cast<Map<String, dynamic>>());
    }).catchError((Object e) {
      if (mounted) setState(() => _error = '$e');
    });
  }

  Widget _counter(String label, int value, void Function(int) set) => Row(children: [
        Expanded(child: Text(t(label))),
        IconButton(tooltip: '-', onPressed: value > 1 ? () => setState(() => set(value - 1)) : null, icon: const Icon(Icons.remove_circle_outline_rounded)),
        SizedBox(width: 36, child: Text('$value', textAlign: TextAlign.center)),
        IconButton(tooltip: '+', onPressed: value < 200 ? () => setState(() => set(value + 1)) : null, icon: const Icon(Icons.add_circle_outline_rounded)),
      ]);

  @override
  Widget build(BuildContext context) {
    // One-sided A4 if the shop has it, else its first rate of that colour.
    final matching = (_rates ?? const []).where((r) => r['colour'] == _colour).toList();
    final rate = matching.where((r) => r['paper'] == 'A4' && r['duplex'] != true).firstOrNull ?? matching.firstOrNull;
    final each = (rate?['per_page_paisa'] as num?)?.toInt();
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(t('Price check'), style: Theme.of(context).textTheme.titleLarge),
          Problem(_error),
          const SizedBox(height: 8),
          Wrap(spacing: 8, children: [
            ChoiceChip(label: Text(t('Black & white')), selected: !_colour, onSelected: (_) => setState(() => _colour = false)),
            ChoiceChip(label: Text(t('Colour')), selected: _colour, onSelected: (_) => setState(() => _colour = true)),
          ]),
          _counter('Pages', _pages, (v) => _pages = v),
          _counter('Copies', _copies, (v) => _copies = v),
          const SizedBox(height: 8),
          Text(each == null ? '—' : '${t('About')} ${rupees(each * _pages * _copies)}', textAlign: TextAlign.center, style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800)),
        ]),
      ),
    );
  }
}
