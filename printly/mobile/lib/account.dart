import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api.dart';
import 'crown.dart';
import 'main.dart';
import 'store.dart';
import 'words.dart';

/// The signed-in customer's key, or null. A phone that can't read it is signed out.
Future<String?> customerToken(Store store) async {
  try {
    final token = await store.read('customer');
    return token == null || token.isEmpty ? null : token;
  } catch (_) {
    return null;
  }
}

Map<String, String> customerAuth(String token) => {'x-customer-token': token};

/// The account with its balance, or null when signed out or unreachable.
Future<Map<String, dynamic>?> loadMe(Api api, Store store) async {
  final token = await customerToken(store);
  if (token == null) return null;
  try {
    return await api.call('/customer/me', headers: customerAuth(token)) as Map<String, dynamic>;
  } on ApiError catch (e) {
    if (e.status == 401) await store.write('customer', '');
    return null;
  }
}

void _say(BuildContext context, String message) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));

Future<void> _copy(BuildContext context, String text) async {
  await Clipboard.setData(ClipboardData(text: text));
  if (context.mounted) _say(context, t('Copied'));
}

/// Name, user ID and balance in the brand colours.
class ProfileCard extends StatelessWidget {
  const ProfileCard({super.key, required this.me, required this.onWallet, required this.onSignIn});
  final Map<String, dynamic>? me;
  final VoidCallback onWallet;
  final VoidCallback onSignIn;

  @override
  Widget build(BuildContext context) {
    final account = me;
    final gold = account?['crown'] == true;
    // A premium customer has a gold card, with a gold crown on the first letter of the name.
    final fg = gold ? const Color(0xFF3B2A00) : Colors.white;
    final white = TextStyle(color: fg);
    final campaign = account?['campaign'] as Map?;
    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(gradient: gold ? goldGradient : brandGradient, borderRadius: BorderRadius.circular(22)),
      child: account == null
          ? Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text(t('Your PrintLey account'), style: Theme.of(context).textTheme.titleLarge?.copyWith(color: Colors.white, fontWeight: FontWeight.w800)),
              const SizedBox(height: 4),
              Text(t('Sign in to use the wallet and earn rewards.'), style: white),
              const SizedBox(height: 14),
              FilledButton(
                style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: brandDeep),
                onPressed: onSignIn,
                child: Text(t('Sign in or create account')),
              ),
            ])
          : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Row(children: [
                Stack(clipBehavior: Clip.none, children: [
                  CircleAvatar(
                    radius: 26,
                    backgroundColor: Colors.white,
                    child: Text('${account['name']}'.characters.first.toUpperCase(), style: const TextStyle(color: brandDeep, fontSize: 22, fontWeight: FontWeight.w800)),
                  ),
                  if (gold) const Positioned(top: -22, left: -6, right: -6, child: Center(child: CrownIcon(size: 32))),
                ]),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('${account['name']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.titleLarge?.copyWith(color: fg, fontWeight: FontWeight.w800)),
                    Text('${account['phone']}', textDirection: TextDirection.ltr, style: white),
                  ]),
                ),
              ]),
              if (campaign != null) ...[
                const SizedBox(height: 10),
                ClipRRect(borderRadius: BorderRadius.circular(6), child: LinearProgressIndicator(minHeight: 8, value: campaign['next'] == null ? 1.0 : ((campaign['done'] as num) / (campaign['next'] as num)).clamp(0, 1).toDouble(), backgroundColor: gold ? const Color(0x33000000) : const Color(0x44FFFFFF), color: gold ? const Color(0xFF3B2A00) : Colors.white)),
                const SizedBox(height: 6),
                Text('${campaign['name']}: ${campaign['line']}', style: white),
              ],
              const SizedBox(height: 12),
              InkWell(
                onTap: () => _copy(context, '${account['userId']}'),
                borderRadius: BorderRadius.circular(10),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Row(children: [
                    Expanded(child: Text('${t('User ID')}: ${account['userId']}', style: TextStyle(color: fg, fontWeight: FontWeight.w700))),
                    Icon(Icons.copy_rounded, color: fg, size: 18, semanticLabel: t('Copy')),
                  ]),
                ),
              ),
              if (account['walletOn'] == true) ...[
                const SizedBox(height: 8),
                FilledButton.icon(
                  style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: brandDeep),
                  onPressed: onWallet,
                  icon: const Icon(Icons.account_balance_wallet_rounded),
                  label: Text('${t('Wallet')}: ${rupees(account['balancePaisa'] as num)}'),
                ),
              ],
            ]),
    );
  }
}

class SignInScreen extends StatefulWidget {
  const SignInScreen({super.key, required this.api, required this.store});
  final Api api;
  final Store store;

  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  final _name = TextEditingController(), _phone = TextEditingController(), _password = TextEditingController(), _invite = TextEditingController();
  bool _creating = true;
  bool _busy = false;
  bool _hidden = true;
  String _error = '';

  Future<void> _go() async {
    setState(() {
      _busy = true;
      _error = '';
    });
    try {
      final reply = await widget.api.call(_creating ? '/customer/signup' : '/customer/login', body: {
        'phone': _phone.text,
        'password': _password.text,
        if (_creating) 'name': _name.text,
        if (_creating) 'inviteCode': _invite.text,
      }) as Map;
      await widget.store.write('customer', '${reply['token']}');
      if (mounted) Navigator.of(context).pop(true);
    } on ApiError catch (e) {
      if (mounted) {
        setState(() {
          _error = e.message;
          _busy = false;
        });
      }
    }
  }

  Widget _field(TextEditingController controller, String label, {TextInputType? type, bool password = false, IconData? icon}) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: TextField(
          controller: controller,
          keyboardType: type,
          obscureText: password && _hidden,
          decoration: InputDecoration(
            labelText: t(label),
            prefixIcon: Icon(icon),
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
            suffixIcon: password
                ? IconButton(tooltip: t('Show password'), onPressed: () => setState(() => _hidden = !_hidden), icon: Icon(_hidden ? Icons.visibility_rounded : Icons.visibility_off_rounded))
                : null,
          ),
        ),
      );

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(t(_creating ? 'Create account' : 'Sign in'))),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          if (_creating) _field(_name, 'Your name', icon: Icons.person_outline_rounded),
          _field(_phone, 'Mobile number', type: TextInputType.phone, icon: Icons.phone_android_rounded),
          _field(_password, 'Password', password: true, icon: Icons.lock_outline_rounded),
          if (_creating) _field(_invite, 'Invite code (if you have one)', icon: Icons.card_giftcard_rounded),
          Problem(_error),
          FilledButton(onPressed: _busy ? null : _go, child: Text(t(_creating ? 'Create account' : 'Sign in'))),
          const SizedBox(height: 8),
          TextButton(
            onPressed: () => setState(() {
              _creating = !_creating;
              _error = '';
            }),
            child: Text(t(_creating ? 'I already have an account' : 'Create a new account')),
          ),
          if (!_creating) Text(t('Forgot your password? Contact PrintLey support for a temporary one.'), textAlign: TextAlign.center),
        ]),
      );
}

class PasswordScreen extends StatefulWidget {
  const PasswordScreen({super.key, required this.api, required this.store});
  final Api api;
  final Store store;

  @override
  State<PasswordScreen> createState() => _PasswordScreenState();
}

class _PasswordScreenState extends State<PasswordScreen> {
  final _current = TextEditingController(), _next = TextEditingController();
  bool _busy = false;
  String _error = '';

  Future<void> _save() async {
    final token = await customerToken(widget.store);
    if (token == null) return;
    setState(() {
      _busy = true;
      _error = '';
    });
    try {
      await widget.api.call('/customer/password', body: {'current': _current.text, 'password': _next.text}, headers: customerAuth(token));
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t('Password changed'))));
      Navigator.of(context).pop();
    } on ApiError catch (e) {
      if (mounted) {
        setState(() {
          _error = e.message;
          _busy = false;
        });
      }
    }
  }

  Widget _field(TextEditingController controller, String label) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: TextField(
          controller: controller,
          obscureText: true,
          decoration: InputDecoration(labelText: t(label), prefixIcon: const Icon(Icons.lock_outline_rounded), border: OutlineInputBorder(borderRadius: BorderRadius.circular(14))),
        ),
      );

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(t('Change password'))),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          _field(_current, 'Current password'),
          _field(_next, 'New password'),
          Problem(_error),
          FilledButton(onPressed: _busy ? null : _save, child: Text(t('Change password'))),
        ]),
      );
}

const _methodNames = {'jazzcash': 'JazzCash', 'easypaisa': 'Easypaisa', 'bank': 'Bank'};

class WalletScreen extends StatefulWidget {
  const WalletScreen({super.key, required this.api, required this.store});
  final Api api;
  final Store store;

  @override
  State<WalletScreen> createState() => _WalletScreenState();
}

class _WalletScreenState extends State<WalletScreen> {
  Map<String, dynamic>? _me;
  List _entries = const [];
  List _topups = const [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final me = await loadMe(widget.api, widget.store);
    final token = await customerToken(widget.store);
    Map? history;
    if (token != null) {
      try {
        history = await widget.api.call('/customer/history', headers: customerAuth(token)) as Map;
      } on ApiError {
        // The balance still shows.
      }
    }
    if (!mounted) return;
    setState(() {
      _me = me;
      _entries = history?['entries'] as List? ?? const [];
      _topups = history?['topups'] as List? ?? const [];
      _loading = false;
    });
  }

  static const _kinds = {
    'topup': ('Money added', Icons.add_card_rounded),
    'print': ('Print', Icons.print_rounded),
    'refund': ('Refund', Icons.undo_rounded),
    'invite': ('Invite reward', Icons.card_giftcard_rounded),
    'follow': ('Follow reward', Icons.favorite_outline_rounded),
  };

  @override
  Widget build(BuildContext context) {
    final me = _me;
    final heading = Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800);
    final waiting = _topups.cast<Map>().where((x) => x['status'] != 'approved').toList();
    return Scaffold(
      appBar: AppBar(title: Text(t('Wallet'))),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : me == null
              ? Padding(padding: const EdgeInsets.all(16), child: Nothing(Icons.cloud_off_rounded, t("Can't open your wallet"), t('Check your internet and try again.')))
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView(padding: const EdgeInsets.all(16), children: [
                    Container(
                      padding: const EdgeInsets.all(22),
                      decoration: BoxDecoration(gradient: brandGradient, borderRadius: BorderRadius.circular(22)),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                        Text(t('PrintLey Wallet balance'), style: const TextStyle(color: Colors.white)),
                        const SizedBox(height: 4),
                        Text(rupees(me['balancePaisa'] as num),
                            textDirection: TextDirection.ltr, style: Theme.of(context).textTheme.displaySmall?.copyWith(color: Colors.white, fontWeight: FontWeight.w800)),
                        const SizedBox(height: 14),
                        FilledButton.icon(
                          style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: brandDeep),
                          onPressed: () async {
                            await Navigator.of(context).push(MaterialPageRoute(builder: (_) => TopUpScreen(api: widget.api, store: widget.store, accounts: me['accounts'] as Map)));
                            await _load();
                          },
                          icon: const Icon(Icons.add_rounded),
                          label: Text(t('Add money')),
                        ),
                      ]),
                    ),
                    if (waiting.isNotEmpty) ...[
                      const SizedBox(height: 16),
                      Text(t('Top-ups'), style: heading),
                      for (final x in waiting)
                        Card(
                          child: ListTile(
                            leading: IconChip(x['status'] == 'pending' ? Icons.hourglass_top_rounded : Icons.block_rounded, size: 40),
                            title: Text('${_methodNames[x['method']]} · ${rupees(x['amount_paisa'] as num)}'),
                            subtitle: Text(t(x['status'] == 'pending' ? 'Being checked' : 'Not received')),
                          ),
                        ),
                    ],
                    const SizedBox(height: 16),
                    Text(t('History'), style: heading),
                    if (_entries.isEmpty) Nothing(Icons.account_balance_wallet_rounded, t('Nothing yet'), t('Money you add and spend shows here.')),
                    for (final e in _entries.cast<Map>())
                      Card(
                        child: ListTile(
                          leading: IconChip(_kinds[e['kind']]?.$2 ?? Icons.swap_horiz_rounded, size: 40),
                          title: Text(t(_kinds[e['kind']]?.$1 ?? '${e['kind']}')),
                          subtitle: Text('${e['created_at']}'.split('T').first),
                          trailing: Text(
                            '${(e['amount_paisa'] as num) > 0 ? '+' : '−'} ${rupees((e['amount_paisa'] as num).abs())}',
                            textDirection: TextDirection.ltr,
                            style: TextStyle(fontWeight: FontWeight.w800, color: (e['amount_paisa'] as num) > 0 ? const Color(0xFF0A8A52) : null),
                          ),
                        ),
                      ),
                  ]),
                ),
    );
  }
}

class TopUpScreen extends StatefulWidget {
  const TopUpScreen({super.key, required this.api, required this.store, required this.accounts});
  final Api api;
  final Store store;

  /// PrintLey's own accounts, by method; empty ones aren't offered.
  final Map accounts;

  @override
  State<TopUpScreen> createState() => _TopUpScreenState();
}

class _TopUpScreenState extends State<TopUpScreen> {
  final _amount = TextEditingController(text: '200'), _reference = TextEditingController();
  late final List<String> _methods = [for (final k in _methodNames.keys) if ('${widget.accounts[k] ?? ''}'.isNotEmpty) k];
  late String? _method = _methods.firstOrNull;
  String _error = '';
  bool _busy = false;

  Future<void> _send() async {
    final rupeesTyped = int.tryParse(_amount.text.trim());
    if (rupeesTyped == null || rupeesTyped < 50 || rupeesTyped > 10000) {
      setState(() => _error = t('Enter an amount from Rs 50 to Rs 10,000.'));
      return;
    }
    setState(() {
      _busy = true;
      _error = '';
    });
    try {
      final token = await customerToken(widget.store) ?? '';
      await widget.api.call('/customer/topups', body: {'method': _method, 'amountPaisa': rupeesTyped * 100, 'reference': _reference.text}, headers: customerAuth(token));
      if (!mounted) return;
      _say(context, t('Sent. The money appears after we check it.'));
      Navigator.of(context).pop();
    } on ApiError catch (e) {
      if (mounted) {
        setState(() {
          _error = e.message;
          _busy = false;
        });
      }
    }
  }

  Widget _step(int n, String title) => Padding(
        padding: const EdgeInsets.only(top: 18, bottom: 8),
        child: Row(children: [
          CircleAvatar(radius: 13, backgroundColor: brand, child: Text('$n', style: const TextStyle(color: Colors.white, fontSize: 13, fontWeight: FontWeight.w700))),
          const SizedBox(width: 10),
          Expanded(child: Text(t(title), style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700))),
        ]),
      );

  @override
  Widget build(BuildContext context) {
    final account = '${widget.accounts[_method] ?? ''}';
    final border = OutlineInputBorder(borderRadius: BorderRadius.circular(14));
    return Scaffold(
      appBar: AppBar(title: Text(t('Add money'))),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 0, 16, 24), children: [
        _step(1, 'How much?'),
        Wrap(spacing: 8, children: [
          for (final v in const [100, 200, 500, 1000]) ChoiceChip(label: Text('Rs $v'), selected: _amount.text == '$v', onSelected: (_) => setState(() => _amount.text = '$v')),
        ]),
        const SizedBox(height: 8),
        TextField(controller: _amount, keyboardType: TextInputType.number, onChanged: (_) => setState(() {}), decoration: InputDecoration(labelText: t('Amount (Rs)'), border: border)),
        _step(2, 'Send it to PrintLey'),
        Wrap(spacing: 8, children: [
          for (final m in _methods) ChoiceChip(label: Text(_methodNames[m]!), selected: _method == m, onSelected: (_) => setState(() => _method = m)),
        ]),
        Card(
          child: ListTile(
            title: Text(account, textDirection: TextDirection.ltr, style: const TextStyle(fontWeight: FontWeight.w700)),
            subtitle: Text(t('Use your own banking app to send the money.')),
            trailing: IconButton(tooltip: t('Copy'), onPressed: () => _copy(context, account), icon: const Icon(Icons.copy_rounded)),
          ),
        ),
        _step(3, 'Type the transaction ID'),
        TextField(controller: _reference, onChanged: (_) => setState(() {}), decoration: InputDecoration(labelText: t('Transaction ID'), helperText: t('It is on the receipt after you pay.'), border: border)),
        const SizedBox(height: 16),
        Problem(_error),
        FilledButton(onPressed: _busy || _method == null || _reference.text.trim().isEmpty ? null : _send, child: Text(t('I have sent it'))),
      ]),
    );
  }
}

class InviteScreen extends StatelessWidget {
  const InviteScreen({super.key, required this.invite, required this.link});
  final Map invite;
  final String link;

  @override
  Widget build(BuildContext context) {
    final reward = rupees(invite['rewardPaisa'] as num);
    final code = '${invite['code']}';
    final message = 'Print from your phone with PrintLey. Use my invite code $code when you create your account. $link';
    return Scaffold(
      appBar: AppBar(title: Text(t('Invite & Earn'))),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Container(
          padding: const EdgeInsets.all(22),
          decoration: BoxDecoration(gradient: brandGradient, borderRadius: BorderRadius.circular(22)),
          child: Column(children: [
            const Icon(Icons.card_giftcard_rounded, color: Colors.white, size: 44),
            const SizedBox(height: 8),
            Text('${t('Earn')} $reward ${t('for each friend')}',
                textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleLarge?.copyWith(color: Colors.white, fontWeight: FontWeight.w800)),
            const SizedBox(height: 14),
            Text(t('Your invite code'), style: const TextStyle(color: Colors.white)),
            Text(code, textDirection: TextDirection.ltr, style: const TextStyle(color: Colors.white, fontSize: 30, fontWeight: FontWeight.w800, letterSpacing: 3)),
            const SizedBox(height: 14),
            FilledButton.icon(
              style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: brandDeep),
              onPressed: () => SharePlus.instance.share(ShareParams(text: message)),
              icon: const Icon(Icons.share_rounded),
              label: Text(t('Share with friends')),
            ),
            TextButton.icon(
              style: TextButton.styleFrom(foregroundColor: Colors.white),
              onPressed: () => _copy(context, code),
              icon: const Icon(Icons.copy_rounded),
              label: Text(t('Copy code')),
            ),
          ]),
        ),
        const SizedBox(height: 12),
        for (final (i, step) in const ['Share your code', 'Your friend creates an account with it', 'When they pay for their first print, you get the money'].indexed)
          ListTile(leading: CircleAvatar(radius: 14, backgroundColor: brand, child: Text('${i + 1}', style: const TextStyle(color: Colors.white, fontSize: 13))), title: Text(t(step))),
        Card(
          child: ListTile(
            leading: const IconChip(Icons.group_rounded, size: 40),
            title: Text('${t('Friends joined')}: ${invite['joined']}'),
            subtitle: Text('${t('Rewards earned')}: ${invite['rewarded']}'),
          ),
        ),
      ]),
    );
  }
}

const _pages = {
  'facebook': ('Facebook', Icons.facebook_rounded),
  'instagram': ('Instagram', Icons.photo_camera_rounded),
  'youtube': ('YouTube', Icons.play_circle_outline_rounded),
  'tiktok': ('TikTok', Icons.music_note_rounded),
  'whatsapp': ('WhatsApp', Icons.chat_rounded),
};

/// "Follow and get money": open the page first, then collect. Each pays once.
class FollowCard extends StatefulWidget {
  const FollowCard({super.key, required this.api, required this.store, required this.pages, required this.onEarned});
  final Api api;
  final Store store;
  final List pages;
  final VoidCallback onEarned;

  @override
  State<FollowCard> createState() => _FollowCardState();
}

class _FollowCardState extends State<FollowCard> {
  final _opened = <String>{};
  String? _busy;

  Future<void> _open(String key, String url) async {
    await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
    if (mounted) setState(() => _opened.add(key));
  }

  Future<void> _claim(String key) async {
    setState(() => _busy = key);
    try {
      final token = await customerToken(widget.store) ?? '';
      await widget.api.call('/customer/follow/$key', method: 'POST', body: const {}, headers: customerAuth(token));
      if (mounted) _say(context, t('Added to your wallet'));
      widget.onEarned();
    } on ApiError catch (e) {
      if (mounted) _say(context, e.message);
    }
    if (mounted) setState(() => _busy = null);
  }

  @override
  Widget build(BuildContext context) => Card(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 2),
            child: Text(t('Follow us & earn'), style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
          ),
          for (final page in widget.pages.cast<Map>())
            ListTile(
              leading: IconChip(_pages[page['key']]?.$2 ?? Icons.public_rounded, size: 40),
              title: Text(_pages[page['key']]?.$1 ?? '${page['key']}'),
              subtitle: Text(page['claimed'] == true ? t('Reward received') : '+ ${rupees(page['rewardPaisa'] as num)}'),
              trailing: page['claimed'] == true
                  ? Icon(Icons.check_circle_rounded, color: const Color(0xFF0A8A52), semanticLabel: t('Reward received'))
                  : _opened.contains(page['key'])
                      ? FilledButton(
                          style: FilledButton.styleFrom(minimumSize: const Size(88, 44)),
                          onPressed: _busy == null ? () => _claim('${page['key']}') : null,
                          child: Text(t('Collect')),
                        )
                      : OutlinedButton(onPressed: () => _open('${page['key']}', '${page['url']}'), child: Text(t('Follow'))),
            ),
        ]),
      );
}

/// Deletes the customer's account: asks for the password again, warns about money left in the wallet.
class DeleteAccountScreen extends StatefulWidget {
  const DeleteAccountScreen({super.key, required this.api, required this.store, required this.phone});
  final Api api;
  final Store store;
  final String phone;

  @override
  State<DeleteAccountScreen> createState() => _DeleteAccountScreenState();
}

class _DeleteAccountScreenState extends State<DeleteAccountScreen> {
  final _password = TextEditingController();
  bool _busy = false;
  bool _askLoss = false;
  bool _lose = false;
  String _error = '';

  Future<void> _delete() async {
    setState(() {
      _busy = true;
      _error = '';
    });
    try {
      await widget.api.call('/customer/delete-account', body: {'phone': widget.phone, 'password': _password.text, 'confirmBalance': _lose});
      await widget.store.write('customer', '');
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t('Your account has been deleted.'))));
      Navigator.of(context).pop();
    } on ApiError catch (e) {
      if (mounted) {
        setState(() {
          _error = e.message;
          if (e.code == 'balance_left') _askLoss = true;
          _busy = false;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _error = t('That did not work. Please try again.');
          _busy = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(t('Delete my account'))),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          Text(t('This removes your name, mobile number and password. Order and wallet records stay without them, because print shops need them for their accounts. Money left in your wallet is lost. This cannot be undone.')),
          const SizedBox(height: 16),
          TextField(
            controller: _password,
            obscureText: true,
            decoration: InputDecoration(labelText: t('Your password'), prefixIcon: const Icon(Icons.lock_outline_rounded), border: OutlineInputBorder(borderRadius: BorderRadius.circular(14))),
          ),
          if (_askLoss) CheckboxListTile(contentPadding: EdgeInsets.zero, value: _lose, onChanged: (v) => setState(() => _lose = v == true), title: Text(t('I understand the money left in my wallet will be lost'))),
          Problem(_error),
          const SizedBox(height: 8),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Theme.of(context).colorScheme.error),
            onPressed: _busy || (_askLoss && !_lose) ? null : _delete,
            child: Text(t('Delete my account')),
          ),
        ]),
      );
}
