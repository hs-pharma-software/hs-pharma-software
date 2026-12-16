import 'package:material_ui/material_ui.dart';

import 'account.dart';
import 'api.dart';
import 'customer.dart';
import 'enhance.dart';
import 'lan_screen.dart';
import 'main.dart';
import 'pdftools.dart';
import 'shelf.dart';
import 'shops.dart';
import 'store.dart';
import 'tools.dart';
import 'words.dart';

class HomeTab extends StatefulWidget {
  const HomeTab({super.key, required this.api, required this.store, required this.shelf, required this.onTab});
  final Api api;
  final Store store;
  final Shelf shelf;
  final void Function(int tab) onTab;

  @override
  State<HomeTab> createState() => _HomeTabState();
}

class _HomeTabState extends State<HomeTab> {
  Map<String, dynamic>? _last;
  Map<String, dynamic>? _me;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final orders = await widget.store.orders();
    if (mounted) setState(() => _last = orders.firstOrNull);
    final me = await loadMe(widget.api, widget.store);
    if (mounted) setState(() => _me = me);
  }

  Future<void> _open(Widget screen) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    final api = widget.api, store = widget.store, shelf = widget.shelf;
    final heading = Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800);
    final tools = <(IconData, String, VoidCallback)>[
      (Icons.document_scanner_outlined, 'Scan document', () => scanDocument(context, api, store, shelf)),
      (Icons.badge_outlined, 'CNIC copy', () => _open(CardCopyScreen(api: api, store: store, shelf: shelf))),
      (Icons.portrait_outlined, 'Passport photos', () => _open(PassportScreen(api: api, store: store, shelf: shelf))),
      (Icons.auto_fix_high, 'Enhance picture', () => _open(EnhanceScreen(api: api, store: store, shelf: shelf))),
      (Icons.picture_as_pdf_outlined, 'PDF tools', () async {
            await openPdfTools(context, api, store, shelf);
            await _load();
          }),
      (Icons.text_snippet_outlined, 'Extract text', () => _open(const ExtractTextScreen())),
      (Icons.wifi_tethering, 'Send to nearby PrintLey', () => _open(LanScreen(store: store))),
      (Icons.storefront_outlined, 'Find shops', () => _open(ShopsScreen(api: api, store: store))),
      (Icons.folder_outlined, 'My files', () => widget.onTab(1)),
    ];
    return ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 24), children: [
      Row(children: [
        Image.asset('assets/mark.png', height: 36, excludeFromSemantics: true),
        const SizedBox(width: 8),
        // The wordmark is dark ink, so it gets a white pill on a dark screen.
        Container(
          padding: darkMode.value ? const EdgeInsets.symmetric(horizontal: 8, vertical: 4) : EdgeInsets.zero,
          decoration: darkMode.value ? BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(8)) : null,
          child: Image.asset('assets/wordmark.png', height: 22, semanticLabel: 'PrintLey'),
        ),
        const Spacer(),
        if (_me?['walletOn'] == true)
          ActionChip(
            avatar: const Icon(Icons.account_balance_wallet_outlined, size: 18),
            label: Text(rupees(_me!['balancePaisa'] as num), textDirection: TextDirection.ltr, style: const TextStyle(fontWeight: FontWeight.w700)),
            tooltip: t('Wallet'),
            onPressed: () => _open(WalletScreen(api: api, store: store)),
          ),
      ]),
      const SizedBox(height: 14),
      Container(
        padding: const EdgeInsets.all(20),
        decoration: BoxDecoration(gradient: brandGradient, borderRadius: BorderRadius.circular(22)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(t('Scan, Pay, Print'), style: Theme.of(context).textTheme.headlineSmall?.copyWith(color: Colors.white, fontWeight: FontWeight.w800)),
          const SizedBox(height: 4),
          Text(t('Print at a shop from your phone'), style: const TextStyle(color: Colors.white)),
          const SizedBox(height: 16),
          FilledButton.icon(
            style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: brandDeep),
            onPressed: () => widget.onTab(2),
            icon: const Icon(Icons.qr_code_scanner),
            label: Text(t("Scan the shop's QR code")),
          ),
        ]),
      ),
      if (_last != null)
        Card(
          child: ListTile(
            leading: const IconChip(Icons.receipt_long_outlined),
            title: Text('${t('Last print')} · ${_last!['shop']}'),
            subtitle: Text('${t('Code')} ${_last!['code']}'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => _open(TrackScreen(api: api, token: '${_last!['token']}')),
          ),
        ),
      const SizedBox(height: 16),
      Text(t('Tools'), style: heading),
      const SizedBox(height: 4),
      LayoutBuilder(
        builder: (context, box) {
          final width = (box.maxWidth - 16) / 3;
          return Wrap(spacing: 8, children: [
            for (final (icon, label, action) in tools)
              SizedBox(
                width: width,
                child: Card(
                  child: InkWell(
                    onTap: action,
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(minHeight: 108),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 14),
                        child: Column(children: [
                          IconChip(icon),
                          const SizedBox(height: 8),
                          Text(t(label), textAlign: TextAlign.center, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                        ]),
                      ),
                    ),
                  ),
                ),
              ),
          ]);
        },
      ),
      const SizedBox(height: 16),
      Text(t('How it works'), style: heading),
      Card(
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: Column(children: [
            for (final (i, step) in const ['Scan the QR at the shop', 'Add your file', 'Choose colour, sides and copies', 'Pay the shop', 'Collect with your code'].indexed)
              ListTile(
                dense: true,
                leading: CircleAvatar(radius: 14, backgroundColor: brand, child: Text('${i + 1}', style: const TextStyle(color: Colors.white, fontSize: 13, fontWeight: FontWeight.w700))),
                title: Text(t(step)),
              ),
          ]),
        ),
      ),
      const SizedBox(height: 16),
      Text(t('Your privacy'), style: heading),
      Card(
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: Column(children: [
            for (final (icon, line) in const [
              (Icons.delete_outline, 'Your file is deleted from our server after printing.'),
              (Icons.lock_outline, 'Files you keep stay on this phone.'),
              (Icons.sell_outlined, 'You see the price before you pay.'),
              (Icons.person_off_outlined, 'No account needed to print.'),
            ])
              ListTile(leading: IconChip(icon, size: 36), title: Text(t(line))),
          ]),
        ),
      ),
    ]);
  }
}
