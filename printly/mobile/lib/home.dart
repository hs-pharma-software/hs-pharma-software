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
    final groups = <(String, List<(IconData, String, VoidCallback)>)>[
      ('Scan & photos', [
        (Icons.document_scanner_outlined, 'Scan document', () => scanDocument(context, api, store, shelf)),
        (Icons.badge_outlined, 'CNIC copy', () => _open(CardCopyScreen(api: api, store: store, shelf: shelf))),
        (Icons.portrait_outlined, 'Passport photos', () => _open(PassportScreen(api: api, store: store, shelf: shelf))),
        (Icons.auto_fix_high, 'Enhance picture', () => _open(EnhanceScreen(api: api, store: store, shelf: shelf))),
      ]),
      ('PDF & text', [
        (Icons.picture_as_pdf_outlined, 'PDF tools', () async {
              await openPdfTools(context, api, store, shelf);
              await _load();
            }),
        (Icons.text_snippet_outlined, 'Extract text', () => _open(const ExtractTextScreen())),
        (Icons.folder_outlined, 'My files', () => widget.onTab(1)),
      ]),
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
        decoration: BoxDecoration(
          gradient: brandGradient,
          borderRadius: BorderRadius.circular(24),
          boxShadow: const [BoxShadow(color: Color(0x554B0487), blurRadius: 24, offset: Offset(0, 10))],
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.18), borderRadius: BorderRadius.circular(99)),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                const Icon(Icons.qr_code_2, color: Colors.white, size: 16),
                const SizedBox(width: 6),
                Flexible(child: Text(t('QR self-service printing'), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w700))),
              ]),
            ),
          ),
          const SizedBox(height: 12),
          Text(t('Scan, Pay, Print'), style: Theme.of(context).textTheme.headlineMedium?.copyWith(color: Colors.white, fontWeight: FontWeight.w800, letterSpacing: -0.5)),
          const SizedBox(height: 4),
          Text(t('Print at a shop from your phone'), style: const TextStyle(color: Colors.white)),
          const SizedBox(height: 18),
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
      const SizedBox(height: 8),
      // The shop-Wi-Fi route, for when there is no internet.
      Card(
        child: InkWell(
          onTap: () => _open(LanScreen(store: store)),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Row(children: [
              const IconChip(Icons.wifi_tethering, size: 48, solid: true),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(t('Send to nearby PrintLey'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5)),
                  const SizedBox(height: 2),
                  Text(t('No internet? Send files up to 500 MB over the shop Wi-Fi.'), style: Theme.of(context).textTheme.bodySmall),
                ]),
              ),
              const Icon(Icons.chevron_right),
            ]),
          ),
        ),
      ),
      Card(
        child: InkWell(
          onTap: () => _open(ShopsScreen(api: api, store: store)),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Row(children: [
              const IconChip(Icons.storefront_outlined, size: 48),
              const SizedBox(width: 12),
              Expanded(child: Text(t('Find shops'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5))),
              const Icon(Icons.chevron_right),
            ]),
          ),
        ),
      ),
      for (final (title, items) in groups) ...[
        const SizedBox(height: 12),
        Text(t(title), style: heading),
        const SizedBox(height: 4),
        LayoutBuilder(
          builder: (context, box) {
            final width = (box.maxWidth - 16) / 3;
            return Wrap(spacing: 8, children: [
              for (final (icon, label, action) in items)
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
      ],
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
