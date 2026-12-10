import 'package:material_ui/material_ui.dart';

import '../core/models.dart';
import '../main.dart';
import 'shell.dart' show openNewInvoice, openNewPurchase, AccountPanel;
import 'books_screen.dart';
import 'dist_bookings_screen.dart';
import 'dist_sales_screen.dart';
import 'duty_screen.dart';
import 'list_screen.dart';
import 'page_screen.dart';
import 'products_screen.dart';
import 'reports_screen.dart';
import 'rest_floor_screen.dart';
import 'rest_invoices_screen.dart';
import 'rest_kitchen_screen.dart';
import 'sales_screen.dart';
import 'theme.dart';
import 'web_section.dart';

/// The app's own screen for a website page (by its path), or null: that page opens the website inside the app.
Widget? nativePageFor(String title, String path, [List<String> screens = const []]) {
  final p = path.endsWith('/') && path.length > 1 ? path.substring(0, path.length - 1) : path;
  if (p.startsWith('/reports/')) return ReportPage(reportKey: p.substring('/reports/'.length), title: title);
  return switch (p) {
    '/reports' => Scaffold(appBar: AppBar(title: const Text('Reports')), body: const ReportsScreen()),
    '/customers' => const PartiesScreen(kind: 'customer', dueOnly: false),
    '/customers/receivable' || '/customers/outstanding' => const PartiesScreen(kind: 'customer'),
    '/suppliers' => const PartiesScreen(kind: 'supplier', dueOnly: false),
    '/suppliers/payable' || '/suppliers/outstanding' => const PartiesScreen(kind: 'supplier'),
    '/cash-register' => const CashRegisterScreen(),
    '/expenses' => const ExpensesScreen(),
    '/invoices' => const SalesScreen(),
    '/dist/invoices' => const DistSalesScreen(),
    '/dist/bookings' => const DistBookingsScreen(),
    '/dist/field' => const DistBookingsScreen(field: true),
    '/restaurant' => const RestFloorScreen(),
    '/restaurant/orders' => const RestInvoicesScreen(),
    '/restaurant/kitchen' => const RestKitchenScreen(),
    '/products' || '/stock' => Scaffold(appBar: AppBar(title: Text(title)), body: const ProductsScreen()),
    _ when screens.contains(p) => PageScreen(page: p, title: title),
    _ => switch (_lists[p]) { final key? => ListPageScreen(listKey: key, title: title), _ => null },
  };
}

/// Website pages shown as the app's list page (src/server/appLists.ts keys).
const _lists = {
  '/invoices/returns': 'invoice-returns',
  '/invoices/memorized': 'memorized',
  '/quotations': 'quotations',
  '/orders': 'orders',
  '/purchases': 'purchases',
  '/purchases/returns': 'purchase-returns',
  '/products/price-list': 'price-list',
  '/products/uom': 'uom',
  '/products/categories': 'categories',
  '/products/companies': 'companies',
  '/customers/narcotics': 'narcotics',
  '/staff': 'staff',
  '/banks': 'banks',
  '/salesman': 'salesmen',
  '/other-revenue': 'other-revenue',
  '/other-revenue/categories': 'revenue-categories',
  '/expenses/categories': 'expense-categories',
  '/tasks': 'tasks',
};

/// More: the website's menu as tiles, with this login's sections in the
/// website's order. A section with several pages lists them in a sheet.
/// Sections the app shows itself are on the bottom tabs.
class MoreScreen extends StatefulWidget {
  const MoreScreen({super.key, required this.tabbed});

  /// Tab ids already on the bottom bar.
  final Set<String> tabbed;

  @override
  State<MoreScreen> createState() => _MoreScreenState();
}

class _MoreScreenState extends State<MoreScreen> {
  final _search = TextEditingController();

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  static const _tabKeys = {'home': 'dashboard', 'sale': null, 'rest_kitchen': 'restaurant_kitchen', 'reports': 'reports'};

  static const _icons = <String, IconData>{
    'dashboard': Icons.space_dashboard_outlined,
    'invoices': Icons.description_outlined,
    'quotation': Icons.request_quote_outlined,
    'order': Icons.assignment_outlined,
    'purchase': Icons.shopping_cart_outlined,
    'products': Icons.inventory_2_outlined,
    'stock': Icons.warehouse_outlined,
    'customers': Icons.groups_outlined,
    'suppliers': Icons.local_shipping_outlined,
    'staff': Icons.badge_outlined,
    'cash_register': Icons.point_of_sale_outlined,
    'banks': Icons.account_balance_outlined,
    'expenses': Icons.payments_outlined,
    'other_revenue': Icons.savings_outlined,
    'tasks': Icons.task_alt_outlined,
    'salesman': Icons.person_pin_outlined,
    'reports': Icons.bar_chart_rounded,
    'utilities': Icons.build_outlined,
  };

  /// Tile colours, taken in turn so neighbours differ.
  static const _colors = [mavinAccent, saleGreen, Color(0xFF7C3AED), Color(0xFFC2410C), Color(0xFF0F766E), Color(0xFFBE123C), purchaseBlue, Color(0xFF92400E)];

  @override
  Widget build(BuildContext context) {
    final b = AppScope.of(context).boot!;
    final hidden = {for (final t in widget.tabbed) _tabKeys[t]}..remove(null);
    final sections = b.sections.where((s) => !hidden.contains(s.key)).toList();
    void open(String title, String path) => Navigator.push(context, MaterialPageRoute(builder: (_) => nativePageFor(title, path, b.screens) ?? WebSectionPage(title: title, path: path)));

    return ListView(
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      padding: const EdgeInsets.fromLTRB(12, 12, 12, 24),
      children: [
        _profile(context, b),
        if (b.canSell || b.canBuy)
          Padding(
            padding: const EdgeInsets.only(top: 12),
            child: Row(children: [
              if (b.canSell)
                Expanded(child: GradientButton(label: 'Invoice', icon: Icons.add_rounded, colors: const [Color(0xFF047857), saleGreen], onPressed: () => openNewInvoice(context))),
              if (b.canSell && b.canBuy) const SizedBox(width: 10),
              if (b.canBuy)
                Expanded(child: GradientButton(label: 'Purchase', icon: Icons.add_rounded, colors: const [Color(0xFF1D4ED8), purchaseBlue], onPressed: () => openNewPurchase(context))),
            ]),
          ),
        if (b.businessType == 'distributor' && (b.hasPage('/dist/field') || b.hasPage('/dist/live-map')))
          Padding(
            padding: const EdgeInsets.only(top: 10),
            child: GradientButton(
              label: 'Duty & team',
              icon: Icons.person_pin_circle_outlined,
              expand: true,
              onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const DutyScreen())),
            ),
          ),
        // Finds a page by name: a hospital login has about a hundred of them.
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 12),
          child: TextField(
            controller: _search,
            onChanged: (_) => setState(() {}),
            textInputAction: TextInputAction.search,
            decoration: InputDecoration(
              hintText: 'Search menu',
              prefixIcon: const Icon(Icons.search_rounded),
              suffixIcon: _search.text.isEmpty ? null : IconButton(tooltip: 'Clear search', icon: const Icon(Icons.close_rounded), onPressed: () => setState(_search.clear)),
            ),
          ),
        ),
        if (_search.text.trim().isNotEmpty)
          ..._matches(b.sections, _search.text, open)
        else if (sections.isEmpty)
          const Padding(padding: EdgeInsets.all(16), child: Text('No other sections for this login.', style: TextStyle(color: muted)))
        else
          _grid(sections, open),
      ],
    );
  }

  /// The login (the website's profile panel opens from here too).
  Widget _profile(BuildContext context, Bootstrap b) => DecoratedBox(
        decoration: BoxDecoration(
          gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [mavinNavy, mavinNavyDeep]),
          borderRadius: BorderRadius.circular(cardRadius),
        ),
        child: Material(
          type: MaterialType.transparency,
          child: InkWell(
            borderRadius: BorderRadius.circular(cardRadius),
            onTap: () => showModalBottomSheet<void>(context: context, builder: (_) => SafeArea(child: AccountPanel(boot: b))),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Row(children: [
                CircleAvatar(radius: 22, backgroundColor: mavinAccent, child: Text(b.userName.isEmpty ? '?' : b.userName.trim()[0].toUpperCase(), style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700))),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(b.userName.isEmpty ? 'Signed in' : b.userName, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 16)),
                    Text('${b.businessName} · ${b.businessTypeLabel}', maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Color(0xCCFFFFFF), fontSize: 12.5)),
                  ]),
                ),
                const Icon(Icons.chevron_right_rounded, color: Color(0xB3FFFFFF)),
              ]),
            ),
          ),
        ),
      );

  /// Three tiles a row on a phone, more on a tablet; one fewer with large text.
  Widget _grid(List<Section> sections, void Function(String, String) open) => LayoutBuilder(builder: (context, box) {
        final large = MediaQuery.textScalerOf(context).scale(10) > 12.5;
        final columns = (box.maxWidth / (large ? 150 : 112)).floor().clamp(2, 6);
        final width = (box.maxWidth - (columns - 1) * 8) / columns;
        return Wrap(spacing: 8, runSpacing: 8, children: [
          for (var i = 0; i < sections.length; i++) SizedBox(width: width, child: _tile(sections[i], _colors[i % _colors.length], open)),
        ]);
      });

  Widget _tile(Section s, Color color, void Function(String, String) open) {
    final hasChildren = s.children.length > 1;
    return WebCard(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 12),
      onTap: () => hasChildren ? _pages(s, color, open) : open(s.label, s.children.length == 1 ? s.children.first.path : s.path),
      child: Column(children: [
        Container(
          width: 44,
          height: 44,
          decoration: BoxDecoration(color: color.withValues(alpha: .10), borderRadius: BorderRadius.circular(14)),
          child: Icon(_icons[s.key] ?? Icons.folder_outlined, size: 23, color: color),
        ),
        const SizedBox(height: 8),
        // Two lines kept for every name, so the tiles in a row are as tall as each other.
        SizedBox(
          height: MediaQuery.textScalerOf(context).scale(12.5) * 2.5,
          child: Text(s.label, maxLines: 2, overflow: TextOverflow.ellipsis, textAlign: TextAlign.center, style: const TextStyle(fontSize: 12.5, height: 1.2, fontWeight: FontWeight.w600)),
        ),
      ]),
    );
  }

  /// The pages of one section.
  Future<void> _pages(Section s, Color color, void Function(String, String) open) async {
    final chosen = await showModalBottomSheet<(String, String)>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => SafeArea(
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(ctx).height * .75),
          child: ListView(shrinkWrap: true, padding: const EdgeInsets.only(bottom: 12), children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
              child: Row(children: [
                Icon(_icons[s.key] ?? Icons.folder_outlined, color: color),
                const SizedBox(width: 10),
                Expanded(child: Text(s.label, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700))),
              ]),
            ),
            for (final c in s.children)
              ListTile(
                title: Text(c.label, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500)),
                trailing: const Icon(Icons.chevron_right_rounded, size: 20),
                onTap: () => Navigator.pop(ctx, (c.label, c.path)),
              ),
          ]),
        ),
      ),
    );
    if (chosen != null && mounted) open(chosen.$1, chosen.$2);
  }

  /// Pages whose own name or section name holds every typed word. Searches every
  /// section of this login, the ones on the bottom tabs too.
  List<Widget> _matches(List<Section> all, String query, void Function(String, String) open) {
    final words = query.toLowerCase().split(RegExp(r'\s+')).where((w) => w.isNotEmpty).toList();
    final found = <(String, String, String)>[
      for (final s in all)
        for (final (label, path) in s.children.isEmpty ? [(s.label, s.path)] : [for (final c in s.children) (c.label, c.path)])
          if (words.every((w) => '${s.label} $label'.toLowerCase().contains(w))) (s.label, label, path),
    ];
    if (found.isEmpty) return const [Padding(padding: EdgeInsets.all(16), child: Text('No page has that name.', style: TextStyle(color: muted)))];
    return [
      for (final (section, label, path) in found)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: WebCard(
            padding: const EdgeInsets.fromLTRB(14, 11, 10, 11),
            onTap: () => open(label, path),
            child: Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(label, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
                  Text(section, style: const TextStyle(color: muted, fontSize: 12)),
                ]),
              ),
              const Icon(Icons.chevron_right_rounded, size: 20, color: muted),
            ]),
          ),
        ),
    ];
  }
}
