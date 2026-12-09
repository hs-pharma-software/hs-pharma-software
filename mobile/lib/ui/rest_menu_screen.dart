import 'package:material_ui/material_ui.dart';

import '../core/api.dart';
import '../core/format.dart';
import '../core/rest.dart';
import '../main.dart';
import 'states.dart';
import 'theme.dart';

/// Choose dishes into [cart]. The menu is kept on the phone, so it opens at once.
class RestMenuScreen extends StatefulWidget {
  const RestMenuScreen({super.key, required this.cart, required this.orderType});
  final Cart cart;
  final String orderType;
  @override
  State<RestMenuScreen> createState() => _RestMenuScreenState();
}

class _RestMenuScreenState extends State<RestMenuScreen> {
  Map<String, dynamic>? _menu;
  ApiException? _failed;
  String _tab = 'all';
  String _query = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final state = AppScope.read(context);
    final kept = await state.localStore.read('rest.menu');
    if (kept != null && mounted) setState(() => _menu = kept);
    try {
      final fresh = await restGet(state.api, 'menu');
      await state.localStore.write('rest.menu', fresh);
      if (mounted) {
        setState(() {
          _menu = fresh;
          _failed = null;
        });
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => _failed = e);
    }
  }

  double _priceOf(Map<String, dynamic> m) {
    final away = m['takeawayPrice'] as num?;
    return ((widget.orderType != 'dine_in' && away != null && away > 0 ? away : m['price']) as num).toDouble();
  }

  Future<void> _add(CartLine line) async {
    setState(() => widget.cart.add(line));
    await widget.cart.save();
  }

  Future<void> _dish(Map<String, dynamic> m) async {
    if (maps(m['variants']).isEmpty && maps(m['modifiers']).isEmpty) {
      return _add(CartLine(menuItemId: '${m['id']}', name: '${m['name']}', price: _priceOf(m)));
    }
    await _options(m);
  }

  Future<void> _options(Map<String, dynamic> m) async {
    final line = await showModalBottomSheet<CartLine>(context: context, isScrollControlled: true, useSafeArea: true, builder: (_) => _Options(dish: m, base: _priceOf(m)));
    if (line != null) await _add(line);
  }

  int _chosen(String id) => widget.cart.lines.where((l) => l.menuItemId == id || l.dealId == id).fold(0, (s, l) => s + l.qty);

  @override
  Widget build(BuildContext context) {
    final cart = widget.cart;
    return Scaffold(
      appBar: AppBar(title: const Text('Add dishes')),
      body: _menu == null ? (_failed != null ? StateMessage.error(_failed!, onRetry: _load) : const LoadingRows()) : _list(),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 8, 14, 10),
          child: GradientButton(
            label: cart.lines.isEmpty ? 'Done' : 'Done · ${cart.count} ${cart.count == 1 ? 'dish' : 'dishes'} · ${rs(cart.total)}',
            icon: Icons.check_rounded,
            expand: true,
            onPressed: () => Navigator.pop(context),
          ),
        ),
      ),
    );
  }

  Widget _list() {
    final categories = maps(_menu!['categories']);
    final deals = maps(_menu!['deals']);
    final q = _query.trim().toLowerCase();
    final items = maps(_menu!['items']).where((m) => (q.isNotEmpty || _tab == 'all' || m['categoryId'] == _tab) && '${m['name']} ${m['code']}'.toLowerCase().contains(q)).toList();
    final showDeals = q.isEmpty && _tab == 'deals';
    return Column(children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 6),
        child: TextField(decoration: const InputDecoration(hintText: 'Search dish or code', prefixIcon: Icon(Icons.search_rounded)), onChanged: (v) => setState(() => _query = v)),
      ),
      SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 14),
        child: Row(children: [
          for (final c in [
            {'id': 'all', 'name': 'All'},
            ...categories,
            if (deals.isNotEmpty) {'id': 'deals', 'name': 'Deals'},
          ])
            Padding(
              padding: const EdgeInsets.only(right: 8),
              child: ChoiceChip(label: Text('${c['name']}'), selected: _tab == c['id'], onSelected: (_) => setState(() => _tab = '${c['id']}')),
            ),
        ]),
      ),
      Expanded(
        child: showDeals
            ? ListView(padding: const EdgeInsets.all(14), children: [
                for (final d in deals)
                  _DishTile(
                    name: '${d['name']}',
                    detail: '${d['code']}',
                    price: (d['price'] as num).toDouble(),
                    count: _chosen('${d['id']}'),
                    onTap: () => _add(CartLine(dealId: '${d['id']}', name: 'Deal: ${d['name']}', price: (d['price'] as num).toDouble())),
                  ),
              ])
            : items.isEmpty
                ? Center(child: Text(q.isEmpty ? 'No dishes in this category.' : 'No dishes match.'))
                : ListView.builder(
                    padding: const EdgeInsets.all(14),
                    itemCount: items.length,
                    itemBuilder: (_, i) {
                      final m = items[i];
                      final options = maps(m['variants']).isNotEmpty || maps(m['modifiers']).isNotEmpty;
                      return _DishTile(
                        name: '${m['name']}',
                        detail: '${m['code']}${options ? ' · sizes / add-ons' : ''}',
                        price: _priceOf(m),
                        count: _chosen('${m['id']}'),
                        onTap: () => _dish(m),
                        onLongPress: () => _options(m),
                      );
                    },
                  ),
      ),
    ]);
  }
}

class _DishTile extends StatelessWidget {
  const _DishTile({required this.name, required this.detail, required this.price, required this.count, required this.onTap, this.onLongPress});
  final String name, detail;
  final double price;
  final int count;
  final VoidCallback onTap;
  final VoidCallback? onLongPress;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: WebCard(
          padding: EdgeInsets.zero,
          child: InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: onTap,
            onLongPress: onLongPress,
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Row(children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(name, style: const TextStyle(fontWeight: FontWeight.w700)),
                    Text('$detail · ${rs(price)}', style: const TextStyle(color: muted, fontSize: 12.5)),
                  ]),
                ),
                if (count > 0) ...[const SizedBox(width: 8), Text('×$count', style: const TextStyle(fontWeight: FontWeight.w800, color: mavinAccent, fontSize: 15))],
                const SizedBox(width: 8),
                const Icon(Icons.add_circle_rounded, color: mavinAccent, size: 28),
              ]),
            ),
          ),
        ),
      );
}

/// Size, add-ons, quantity and a note for the kitchen.
class _Options extends StatefulWidget {
  const _Options({required this.dish, required this.base});
  final Map<String, dynamic> dish;
  final double base;
  @override
  State<_Options> createState() => _OptionsState();
}

class _OptionsState extends State<_Options> {
  String? _variant;
  final Set<String> _modifiers = {};
  int _qty = 1;
  final _notes = TextEditingController();

  @override
  void dispose() {
    _notes.dispose();
    super.dispose();
  }

  double get _unit {
    final variants = maps(widget.dish['variants']);
    final base = _variant == null ? widget.base : (variants.firstWhere((v) => v['name'] == _variant)['price'] as num).toDouble();
    return base + maps(widget.dish['modifiers']).where((m) => _modifiers.contains(m['name'])).fold(0.0, (s, m) => s + (m['price'] as num));
  }

  @override
  Widget build(BuildContext context) {
    final variants = maps(widget.dish['variants']);
    final modifiers = maps(widget.dish['modifiers']);
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 0, 16, 16 + MediaQuery.viewInsetsOf(context).bottom),
      child: ListView(shrinkWrap: true, children: [
        Text('${widget.dish['name']}', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
        if (variants.isNotEmpty) ...[
          const SizedBox(height: 12),
          const SmallCaps('Size'),
          const SizedBox(height: 6),
          Wrap(spacing: 8, runSpacing: 8, children: [
            ChoiceChip(label: Text('Regular · ${rs(widget.base)}'), selected: _variant == null, onSelected: (_) => setState(() => _variant = null)),
            for (final v in variants) ChoiceChip(label: Text('${v['name']} · ${rs(v['price'] as num)}'), selected: _variant == v['name'], onSelected: (_) => setState(() => _variant = '${v['name']}')),
          ]),
        ],
        if (modifiers.isNotEmpty) ...[
          const SizedBox(height: 12),
          const SmallCaps('Add-ons'),
          for (final m in modifiers)
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              controlAffinity: ListTileControlAffinity.leading,
              title: Text('${m['name']}'),
              secondary: Text('+${rs(m['price'] as num)}'),
              value: _modifiers.contains(m['name']),
              onChanged: (on) => setState(() => on == true ? _modifiers.add('${m['name']}') : _modifiers.remove(m['name'])),
            ),
        ],
        const SizedBox(height: 10),
        TextField(controller: _notes, textCapitalization: TextCapitalization.sentences, decoration: const InputDecoration(labelText: 'Kitchen note, e.g. less spicy')),
        const SizedBox(height: 10),
        Row(children: [
          IconButton.filledTonal(tooltip: 'One less', onPressed: _qty > 1 ? () => setState(() => _qty--) : null, icon: const Icon(Icons.remove_rounded)),
          SizedBox(width: 44, child: Text('$_qty', textAlign: TextAlign.center, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800))),
          IconButton.filledTonal(tooltip: 'One more', onPressed: _qty < 99 ? () => setState(() => _qty++) : null, icon: const Icon(Icons.add_rounded)),
        ]),
        const SizedBox(height: 12),
        GradientButton(
          label: 'Add · ${rs(_unit * _qty)}',
          icon: Icons.add_rounded,
          expand: true,
          onPressed: () {
            final mods = [for (final m in modifiers) if (_modifiers.contains(m['name'])) '${m['name']}'];
            Navigator.pop(
              context,
              CartLine(
                menuItemId: '${widget.dish['id']}',
                name: _variant == null ? '${widget.dish['name']}' : '${widget.dish['name']} ($_variant)',
                price: _unit,
                qty: _qty,
                variant: _variant,
                modifiers: mods,
                notes: _notes.text.trim(),
              ),
            );
          },
        ),
      ]),
    );
  }
}
