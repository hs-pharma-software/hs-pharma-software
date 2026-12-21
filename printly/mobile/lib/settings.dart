import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import 'account.dart';
import 'crown.dart';
import 'api.dart';
import 'customer.dart';
import 'files.dart';
import 'main.dart';
import 'owner.dart';
import 'shelf.dart';
import 'store.dart';
import 'words.dart';

/// Orders placed from this phone, with their collection codes.
class HistoryTab extends StatefulWidget {
  const HistoryTab({super.key, required this.api, required this.store});
  final Api api;
  final Store store;

  @override
  State<HistoryTab> createState() => _HistoryTabState();
}

class _HistoryTabState extends State<HistoryTab> {
  List<Map<String, dynamic>>? _orders;

  @override
  void initState() {
    super.initState();
    widget.store.orders().then((orders) {
      if (mounted) setState(() => _orders = orders);
    });
  }

  String _when(String? iso) {
    final d = DateTime.tryParse(iso ?? '');
    return d == null ? '' : '${d.day}/${d.month}/${d.year}';
  }

  @override
  Widget build(BuildContext context) => ListView(padding: const EdgeInsets.all(16), children: [
        Text(t('My prints'), style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800)),
        const SizedBox(height: 8),
        if (_orders != null && _orders!.isEmpty) Nothing(Icons.receipt_long_rounded, t('No prints yet'), t('Your orders and collection codes show here. They are kept on this phone only.')),
        for (final order in _orders ?? const <Map<String, dynamic>>[])
          Card(
            child: ListTile(
              leading: const IconChip(Icons.print_rounded),
              title: Text('${order['shop']}'),
              subtitle: Text('${t('Code')} ${order['code']} · ${_when(order['at'] as String?)}'),
              trailing: const Icon(Icons.chevron_right_rounded),
              onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => TrackScreen(api: widget.api, token: '${order['token']}'))),
            ),
          ),
      ]);
}

/// My prints as its own screen, opened from Settings.
class HistoryScreen extends StatelessWidget {
  const HistoryScreen({super.key, required this.api, required this.store});
  final Api api;
  final Store store;

  @override
  Widget build(BuildContext context) => Scaffold(appBar: AppBar(), body: HistoryTab(api: api, store: store));
}

class SettingsTab extends StatefulWidget {
  const SettingsTab({super.key, required this.api, required this.store, required this.shelf});
  final Api api;
  final Store store;
  final Shelf shelf;

  @override
  State<SettingsTab> createState() => _SettingsTabState();
}

class _SettingsTabState extends State<SettingsTab> {
  Map<String, dynamic>? _me;

  Api get api => widget.api;
  Store get store => widget.store;
  Shelf get shelf => widget.shelf;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final me = await loadMe(api, store);
    if (mounted) setState(() => _me = me);
    if (me != null && mounted) await _nearDialog(me);
  }

  /// Once for each step, when the customer is a couple of friends away from Premium.
  Future<void> _nearDialog(Map<String, dynamic> me) async {
    final c = me['campaign'] as Map?;
    if (c == null || c['next'] == null) return;
    final left = (c['left'] as num).toInt();
    if (left <= 0 || left > 2) return;
    final key = '${me['userId']}:${c['name']}:${c['next']}:$left:${DateTime.now().month}';
    if (await store.read('near') == key) return;
    await store.write('near', key);
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (d) => AlertDialog(
        icon: const CrownIcon(size: 44),
        title: Text(t('You are almost there!')),
        content: Text('${c['line']}'),
        actions: [TextButton(onPressed: () => Navigator.of(d).pop(), child: Text(t('OK')))],
      ),
    );
  }

  Future<void> _visit(Widget screen) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
    await _load();
  }

  Future<void> _signOut() async {
    if (!await confirm(context, t('Sign out of your account?'), t('Sign out'))) return;
    final token = await customerToken(store);
    if (token != null) {
      try {
        await api.call('/customer/logout', body: const {}, headers: customerAuth(token));
      } on ApiError {
        // The phone forgets the sign-in either way.
      }
    }
    await store.write('customer', '');
    if (mounted) setState(() => _me = null);
  }

  void _open(BuildContext context, Widget screen) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));

  Widget _row(IconData icon, String title, VoidCallback tap, [String? detail]) => ListTile(
        leading: IconChip(icon, size: 40),
        title: Text(t(title)),
        subtitle: detail == null ? null : Text(t(detail)),
        trailing: const Icon(Icons.chevron_right_rounded),
        onTap: tap,
      );

  Future<void> _wipe(BuildContext context, String title, Future<void> Function() action) async {
    if (!await confirm(context, t(title), t('Clear'))) return;
    await action();
    if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t('Done'))));
  }

  @override
  Widget build(BuildContext context) => ListView(padding: const EdgeInsets.all(16), children: [
        Text(t('Settings'), style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800)),
        const SizedBox(height: 8),
        ProfileCard(me: _me, onSignIn: () => _visit(SignInScreen(api: api, store: store)), onWallet: () => _visit(WalletScreen(api: api, store: store))),
        const SizedBox(height: 8),
        if (_me != null && _me!['walletOn'] == true && ((_me!['invite'] as Map)['rewardPaisa'] as num) > 0)
          Card(
            child: _row(Icons.card_giftcard_rounded, 'Invite & Earn', () => _visit(InviteScreen(invite: _me!['invite'] as Map, link: api.base)),
                '${t('Earn')} ${rupees((_me!['invite'] as Map)['rewardPaisa'] as num)} ${t('for each friend')}'),
          ),
        if (_me != null && _me!['walletOn'] == true && (_me!['follow'] as List).isNotEmpty) FollowCard(api: api, store: store, pages: _me!['follow'] as List, onEarned: _load),
        Card(
          child: Column(children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
              child: Row(children: [
                const IconChip(Icons.translate_rounded, size: 40),
                const SizedBox(width: 16),
                Expanded(child: Text(t('Language'))),
              ]),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Wrap(spacing: 8, children: [
                for (final (value, label) in const [(Lang.en, 'English'), (Lang.roman, 'Roman Urdu'), (Lang.ur, 'اردو')])
                  ChoiceChip(
                    label: Text(label),
                    selected: language.value == value,
                    onSelected: (_) {
                      language.value = value;
                      store.write('lang', value.name);
                    },
                  ),
              ]),
            ),
            SwitchListTile(
              secondary: const IconChip(Icons.dark_mode_rounded, size: 40),
              title: Text(t('Dark mode')),
              value: darkMode.value,
              onChanged: (on) {
                darkMode.value = on;
                store.write('dark', on ? '1' : '0');
              },
            ),
          ]),
        ),
        Card(child: _row(Icons.receipt_long_rounded, 'My prints', () => _open(context, HistoryScreen(api: api, store: store)), 'Your orders and collection codes')),
        Card(
          child: Column(children: [
            _row(Icons.storefront_rounded, 'My shop', () => _open(context, OwnerHome(api: api, store: store, active: true)), 'Run your counter from your phone'),
            _row(Icons.add_business_rounded, 'Register your shop', () => launchUrl(Uri.parse('${api.base}/signup'), mode: LaunchMode.externalApplication), 'Opens the PrintLey website'),
          ]),
        ),
        Card(
          child: Column(children: [
            _row(Icons.help_outline_rounded, 'Help', () => _open(context, const HelpScreen())),
            _row(Icons.shield_rounded, 'Privacy', () => _open(context, const PrivacyScreen())),
          ]),
        ),
        if (_me != null)
          Card(
            child: Column(children: [
              _row(Icons.lock_reset_rounded, 'Change password', () => _visit(PasswordScreen(api: api, store: store))),
              _row(Icons.logout_rounded, 'Sign out', _signOut),
              _row(Icons.person_remove_rounded, 'Delete my account', () => _visit(DeleteAccountScreen(api: api, store: store, phone: '${_me!['phone']}'))),
            ]),
          ),
        Card(
          child: Column(children: [
            _row(Icons.folder_delete_rounded, 'Delete saved files', () => _wipe(context, 'Delete saved files', shelf.clear)),
            _row(Icons.history_toggle_off_rounded, 'Clear print history', () => _wipe(context, 'Clear print history', store.clearOrders)),
          ]),
        ),
      ]);
}

class HelpScreen extends StatelessWidget {
  const HelpScreen({super.key});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(t('Help'))),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          for (final (question, answer) in const [
            ('Do I need an account?', 'No. Scan the shop’s QR and print.'),
            ('What is the PrintLey wallet?', 'Money you add once and spend on prints. It can only be used for printing.'),
            ('What files can I print?', 'PDF, Word (DOCX), JPG and PNG.'),
            ('How do I pay?', 'Cash at the counter, or a bank or wallet transfer if the shop offers it.'),
            ('What happens to my file?', 'It is deleted from our server after printing. If you never pay, it is deleted after 30 minutes.'),
            ('I paid but nothing printed', 'Show your collection code at the counter. The shop can print it again or return your money.'),
          ])
            Card(
              child: ExpansionTile(
                leading: const Icon(Icons.help_outline_rounded),
                shape: const Border(),
                title: Text(t(question)),
                childrenPadding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
                expandedCrossAxisAlignment: CrossAxisAlignment.start,
                children: [Text(t(answer))],
              ),
            ),
        ]),
      );
}

/// A plain summary of how the system behaves. The legal policy is the business's to write.
class PrivacyScreen extends StatelessWidget {
  const PrivacyScreen({super.key});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(t('Privacy'))),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          Text(t('What we keep'), style: Theme.of(context).textTheme.titleLarge),
          for (final (icon, title, detail) in const [
            (Icons.description_rounded, 'Your documents', 'Sent only to the shop you choose, to be printed. Deleted from our server after printing.'),
            (Icons.phone_android_rounded, 'On this phone', 'Your saved files and print codes. Scanning and reading text happen on the phone.'),
            (Icons.payments_rounded, 'Payments', 'This app never asks for a card number, wallet PIN or OTP.'),
          ])
            Card(child: ListTile(leading: IconChip(icon, size: 40), title: Text(t(title)), subtitle: Text(t(detail)))),
        ]),
      );
}
