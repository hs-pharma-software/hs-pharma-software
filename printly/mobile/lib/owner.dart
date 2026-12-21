import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'enhance.dart';
import 'main.dart';
import 'pdftools.dart';
import 'preview.dart';
import 'shelf.dart';
import 'store.dart';
import 'tools.dart';

/// The shop owner's phone: today's figures, the queue, printer health, pause.
class OwnerHome extends StatefulWidget {
  const OwnerHome({super.key, required this.api, required this.store, required this.active});
  final Api api;
  final Store store;
  final bool active;

  @override
  State<OwnerHome> createState() => _OwnerHomeState();
}

class _OwnerHomeState extends State<OwnerHome> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  String? _token;
  Map<String, dynamic>? _overview;
  List<dynamic> _queue = [];
  List<dynamic> _printers = [];
  String? _branch;
  String _error = '';
  bool _busy = false;
  Timer? _timer;

  Map<String, String> get _auth => {'authorization': 'Bearer $_token'};
  String get _query => _branch == null ? '' : '?branch=$_branch';

  @override
  void initState() {
    super.initState();
    widget.store.ownerToken().then((token) {
      if (!mounted) return;
      setState(() => _token = token);
      if (widget.active) _load();
    });
    _timer = Timer.periodic(const Duration(seconds: 10), (_) {
      if (widget.active) _load();
    });
  }

  @override
  void didUpdateWidget(OwnerHome old) {
    super.didUpdateWidget(old);
    if (widget.active && !old.active) _load();
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    if (_token == null) return;
    try {
      final overview = await widget.api.call('/shop/overview$_query', headers: _auth) as Map<String, dynamic>;
      final queue = await widget.api.call('/shop/queue$_query', headers: _auth) as List;
      final devices = await widget.api.call('/shop/devices$_query', headers: _auth) as Map;
      if (!mounted) return;
      setState(() {
        _overview = overview;
        _queue = queue;
        _printers = devices['printers'] as List;
        _error = '';
      });
    } on ApiError catch (e) {
      if (e.status == 401) await _forget();
      if (mounted) setState(() => _error = e.message);
    }
  }

  Future<void> _signIn() async {
    setState(() {
      _busy = true;
      _error = '';
    });
    try {
      final out = await widget.api.call('/auth/login', body: {'email': _email.text, 'password': _password.text, 'client': 'app'}) as Map;
      if ((out['me'] as Map)['tenantId'] == null) throw ApiError('This sign-in is not a shop account.', 'not_shop', 403);
      _token = '${out['token']}';
      await widget.store.setOwnerToken(_token);
      _password.clear();
      await _load();
    } on ApiError catch (e) {
      _error = e.message;
    }
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _forget() async {
    await widget.store.setOwnerToken(null);
    if (!mounted) return;
    setState(() {
      _token = null;
      _overview = null;
      _queue = [];
      _printers = [];
      _branch = null;
    });
  }

  Future<void> _signOut() async {
    try {
      await widget.api.call('/auth/logout', body: const {}, headers: _auth);
    } on ApiError {
      // The phone forgets the sign-in either way.
    }
    await _forget();
  }

  Future<void> _send(String path, Object body) async {
    setState(() => _busy = true);
    try {
      await widget.api.call(path, body: body, headers: _auth);
      await _load();
    } on ApiError catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
    if (mounted) setState(() => _busy = false);
  }

  Future<bool> _confirm(String question, String yes) async =>
      await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          content: Text(question),
          actions: [
            TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('No')),
            TextButton(onPressed: () => Navigator.pop(context, true), child: Text(yes)),
          ],
        ),
      ) ??
      false;

  @override
  Widget build(BuildContext context) {
    if (_token == null) return _loginView();
    final o = _overview;
    return Scaffold(
      appBar: AppBar(
        title: Text(o == null ? 'My shop' : '${(o['branch'] as Map)['name']}'),
        actions: [IconButton(tooltip: 'Sign out', onPressed: _signOut, icon: const Icon(Icons.logout_rounded))],
      ),
      body: o == null
          ? Padding(padding: const EdgeInsets.all(16), child: _error.isEmpty ? const Center(child: CircularProgressIndicator()) : Problem(_error))
          : RefreshIndicator(onRefresh: _load, child: ListView(padding: const EdgeInsets.all(16), children: _shopView(o))),
    );
  }

  Widget _loginView() => Scaffold(
        appBar: AppBar(title: const Text('Shop sign in')),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          TextField(controller: _email, keyboardType: TextInputType.emailAddress, autofillHints: const [AutofillHints.username], decoration: const InputDecoration(labelText: 'Email', border: OutlineInputBorder())),
          const SizedBox(height: 12),
          TextField(controller: _password, obscureText: true, autofillHints: const [AutofillHints.password], decoration: const InputDecoration(labelText: 'Password', border: OutlineInputBorder())),
          const SizedBox(height: 12),
          Problem(_error),
          FilledButton(onPressed: _busy ? null : _signIn, child: const Text('Sign in')),
          TextButton(
            onPressed: _busy ? null : () => showDialog<void>(context: context, builder: (_) => ForgotPasswordDialog(api: widget.api, email: _email.text)),
            child: const Text('Forgot password?'),
          ),
        ]),
      );

  /// The same tools customers have, printing on the shop's own printer.
  Widget _shopTools() {
    final api = widget.api, store = widget.store, shelf = Shelf();
    void open(Widget screen) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
    final tools = <(IconData, String, VoidCallback)>[
      (Icons.auto_fix_high_rounded, 'Enhance & PDF', () => open(EnhanceScreen(api: api, store: store, shelf: shelf, shop: true))),
      (Icons.badge_rounded, 'CNIC copy', () => open(CardCopyScreen(api: api, store: store, shelf: shelf, shop: true))),
      (Icons.portrait_rounded, 'Passport photos', () => open(PassportScreen(api: api, store: store, shelf: shelf, shop: true))),
      (Icons.document_scanner_rounded, 'Scan to PDF', () => scanDocument(context, api, store, shelf, shop: true)),
      (Icons.picture_as_pdf_rounded, 'PDF tools', () => open(PdfToolsScreen(shelf: shelf, api: api, store: store, off: ((_overview?['tenant'] as Map?)?['tools_off'] as List?) ?? const []))),
    ];
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const Text('Shop tools', style: TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 4, children: [for (final (icon, label, tap) in tools) OutlinedButton.icon(onPressed: tap, icon: Icon(icon, size: 18), label: Text(label))]),
        ]),
      ),
    );
  }

  List<Widget> _shopView(Map<String, dynamic> o) {
    final jobs = o['jobs'] as Map;
    final branch = o['branch'] as Map;
    final branches = o['branches'] as List;
    final kiosk = o['kiosk'] as Map;
    final money = o['money'] as List?;
    // Counter staff get no money figures and no money decisions.
    final manages = money != null;
    final earned = (money ?? []).fold<num>(0, (sum, m) => sum + num.parse('${(m as Map)['paisa']}'));
    return [
      Problem(_error),
      if (branches.length > 1)
        DropdownButton<String>(
          isExpanded: true,
          value: '${branch['id']}',
          items: [for (final b in branches.cast<Map>()) DropdownMenuItem(value: '${b['id']}', child: Text('${b['name']}'))],
          onChanged: (v) {
            _branch = v;
            _load();
          },
        ),
      _shopTools(),
      Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(kiosk['open'] == true ? 'Taking prints' : '${kiosk['reason']}', style: const TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            Text('Today: ${jobs['printed']} printed, ${jobs['pages']} pages, ${jobs['waiting']} waiting, ${jobs['attention']} need you'),
            if (manages) Text('Money today: ${rupees(earned)}'),
            if (manages)
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('Pause online printing'),
                value: branch['paused'] == true,
                onChanged: _busy ? null : (v) => _send('/shop/branch', {'branchId': branch['id'], 'paused': v}),
              ),
          ]),
        ),
      ),
      for (final p in _printers.cast<Map>().where((p) => p['enabled'] == true))
        ListTile(
          leading: Icon(Icons.print_rounded, color: p['health'] == 'ready' ? const Color(0xFF067647) : const Color(0xFFB42318)),
          title: Text('${p['label']}'),
          subtitle: Text('${p['health']}'.replaceAll('_', ' ')),
        ),
      const SizedBox(height: 8),
      Text('Orders', style: Theme.of(context).textTheme.titleMedium),
      if (_queue.isEmpty) const Padding(padding: EdgeInsets.all(16), child: Text('No orders in the last two days.')),
      for (final order in _queue.cast<Map>()) _orderCard(order, manages),
    ];
  }

  /// One file: how it will print, a look at it, and a way to change the settings.
  List<Widget> _jobLines(Map j, String payState) {
    final changeable = j['state'] == 'held' && j['by_hand'] != true && (payState == 'awaiting_cash' || payState == 'paid');
    return [
      Padding(padding: const EdgeInsets.only(top: 8), child: Text('${j['file_name']}', style: const TextStyle(fontWeight: FontWeight.w600))),
      Text(jobSummary(j)),
      Wrap(spacing: 8, children: [
        if (j['can_view'] == true)
          TextButton.icon(
            onPressed: () => Navigator.of(context)
                .push(MaterialPageRoute(builder: (_) => PreviewScreen(api: widget.api, path: '/shop/jobs/${j['id']}/file', headers: _auth, name: '${j['file_name']}'))),
            icon: const Icon(Icons.visibility_rounded),
            label: const Text('View'),
          ),
        if (changeable) TextButton.icon(onPressed: _busy ? null : () => _settings(j), icon: const Icon(Icons.tune_rounded), label: const Text('Print settings')),
      ]),
    ];
  }

  Future<void> _settings(Map j) async {
    final presets = ((_overview?['branch'] as Map?)?['presets'] as Map?) ?? const {};
    final changes = await showModalBottomSheet<Map<String, dynamic>>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => JobSettingsSheet(job: j, presets: presets),
    );
    if (changes != null) await _send('/shop/jobs/${j['id']}/settings', changes);
  }

  Widget _orderCard(Map order, bool manages) {
    final total = order['total_paisa'] as num;
    final jobs = (order['jobs'] as List).cast<Map>();
    final state = '${order['pay_state']}';
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
            Text('${order['collection_code']}', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800, letterSpacing: 4)),
            Text(rupees(total), style: const TextStyle(fontWeight: FontWeight.w700)),
          ]),
          for (final j in jobs) ..._jobLines(j, state),
          for (final j in jobs.where((j) => j['by_hand'] == true && j['state'] == 'held')) ...[
            Text('${j['file_name']}', style: const TextStyle(fontWeight: FontWeight.w700)),
            Text(state == 'paid'
                ? 'The customer wants you to print this file. Download it on the shop computer, print it, then press Printed.'
                : 'The customer wants you to print this file. You can download it after it is paid.'),
            if (state == 'paid')
              OutlinedButton(
                onPressed: _busy
                    ? null
                    : () async {
                        if (await _confirm('Have you printed it? The file will be deleted.', 'Printed')) await _send('/shop/jobs/${j['id']}/printed', const {});
                      },
                child: const Text('Printed'),
              ),
          ],
          if (state == 'awaiting_cash')
            FilledButton(
              onPressed: _busy
                  ? null
                  : () async {
                      if (await _confirm('Have you received ${rupees(total)} cash?', 'Yes, print')) await _send('/shop/orders/${order['id']}/cash', {'amountPaisa': total});
                    },
              child: Text(jobs.every((j) => j['by_hand'] == true) ? 'Paid ${rupees(total)}' : 'Paid ${rupees(total)} & Print'),
            ),
          if (state == 'paid' && jobs.any((j) => j['state'] == 'held' && j['by_hand'] != true))
            FilledButton.icon(
              onPressed: _busy ? null : () => _send('/shop/orders/${order['id']}/print', const {}),
              icon: const Icon(Icons.print_rounded),
              label: const Text('Print · already paid'),
            ),
          if (state == 'verifying') ...[
            Text('Transfer reference: ${'${order['transfer_reference'] ?? ''}'.split(':').skip(1).join(':')}. Check your account first.'),
            if (manages)
              Row(children: [
                Expanded(child: FilledButton(onPressed: _busy ? null : () => _send('/shop/orders/${order['id']}/transfer', const {'approve': true}), child: const Text('Paid & Print'))),
                const SizedBox(width: 8),
                OutlinedButton(onPressed: _busy ? null : () => _send('/shop/orders/${order['id']}/transfer', const {'approve': false}), child: const Text('Not received')),
              ]),
          ],
          if (order['problem'] != null) ...[
            Text('Customer reports a problem: ${order['problem']}', style: const TextStyle(fontWeight: FontWeight.w700)),
            if (manages)
              Wrap(spacing: 8, children: [
                OutlinedButton(onPressed: _busy ? null : () => _send('/shop/orders/${order['id']}/problem/close', const {}), child: const Text('Sorted out')),
                OutlinedButton(
                  onPressed: _busy
                      ? null
                      : () async {
                          if (await _confirm('Give ${rupees(total)} back?', 'Refund')) await _send('/shop/orders/${order['id']}/refund', const {'reason': 'Customer reported a problem'});
                        },
                  child: const Text('Refund'),
                ),
              ]),
          ],
          if (state == 'refund_required') Text('Refund due: ${rupees(total)}', style: const TextStyle(color: Color(0xFFB42318))),
          if (manages)
            for (final j in jobs.where((j) => j['state'] == 'needs_attention' || j['state'] == 'failed'))
              Wrap(spacing: 8, children: [
                OutlinedButton(onPressed: () => _send('/shop/jobs/${j['id']}/resolve', const {'decision': 'printed'}), child: const Text('It did print')),
                OutlinedButton(
                  onPressed: () async {
                    if (await _confirm('Print again at no charge? Check that no pages came out.', 'Print again')) await _send('/shop/jobs/${j['id']}/resolve', const {'decision': 'reprint'});
                  },
                  child: const Text('Print again'),
                ),
                OutlinedButton(
                  onPressed: () async {
                    if (await _confirm('Give the money back?', 'Refund')) await _send('/shop/jobs/${j['id']}/resolve', const {'decision': 'refund'});
                  },
                  child: const Text('Refund'),
                ),
              ]),
        ]),
      ),
    );
  }
}

/// "Double sided · Colour · Photo paper", for the shop's queue.
String jobSummary(Map j) {
  final o = j['options'] as Map;
  final copies = (o['copies'] as num?)?.toInt() ?? 1;
  return [
    if (j['product'] == 'cnic') (j['product_count'] as num? ?? 1) > 1 ? '${j['product_count']} CNIC copies on a sheet' : 'CNIC copy',
    if (j['product'] == 'photos') '${j['product_count']} photos on a page',
    '${j['printed_pages']} page${j['printed_pages'] == 1 ? '' : 's'}',
    if (copies > 1) '$copies copies',
    '${o['paper']}',
    o['duplex'] == 'long' || o['duplex'] == 'short' ? 'Double sided' : 'Single side',
    o['colour'] == true ? 'Colour' : 'Black & white',
    o['media'] == 'photo' ? 'Photo paper' : 'Plain paper',
    if (o['quality'] == 'high') 'High quality',
    '${j['state']}'.replaceAll('_', ' '),
  ].join(' · ');
}

/// The shop changes how a waiting file prints. The server checks that a printer
/// can do it and works out the price again.
class JobSettingsSheet extends StatefulWidget {
  const JobSettingsSheet({super.key, required this.job, required this.presets});
  final Map job;

  /// Which special paper settings the shop has set up.
  final Map presets;

  @override
  State<JobSettingsSheet> createState() => _JobSettingsSheetState();
}

class _JobSettingsSheetState extends State<JobSettingsSheet> {
  late final Map _was = widget.job['options'] as Map;
  late bool _both = _was['duplex'] == 'long' || _was['duplex'] == 'short';
  late bool _colour = _was['colour'] == true;
  late String _media = _was['media'] == 'photo' ? 'photo' : 'plain';
  late String _quality = _was['quality'] == 'high' ? 'high' : 'normal';
  late int _copies = (_was['copies'] as num?)?.toInt() ?? 1;

  Widget _pick<T>(String label, List<(T, String)> options, T chosen, ValueChanged<T> pick) => Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: const TextStyle(fontWeight: FontWeight.w700)),
          Wrap(spacing: 8, children: [for (final (value, name) in options) ChoiceChip(label: Text(name), selected: chosen == value, onSelected: (_) => setState(() => pick(value)))]),
        ]),
      );

  @override
  Widget build(BuildContext context) {
    final pagesPerCopy = ((widget.job['printed_pages'] as num?) ?? 1) / ((_was['copies'] as num?) ?? 1);
    final photoPaper = widget.presets['photo_normal'] != null || _media == 'photo';
    final high = widget.presets['${_media}_high'] != null || _quality == 'high';
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
          if (pagesPerCopy > 1) _pick('Sides', const [(false, 'Single side'), (true, 'Double sided')], _both, (v) => _both = v),
          _pick('Colour', const [(false, 'Black & white'), (true, 'Colour')], _colour, (v) => _colour = v),
          if (photoPaper) _pick('Paper type', const [('plain', 'Plain paper'), ('photo', 'Photo paper')], _media, (v) => _media = v),
          if (high) _pick('Print quality', const [('normal', 'Normal'), ('high', 'High')], _quality, (v) => _quality = v),
          Row(children: [
            const Text('Copies', style: TextStyle(fontWeight: FontWeight.w700)),
            IconButton(tooltip: 'One copy less', onPressed: _copies > 1 ? () => setState(() => _copies--) : null, icon: const Icon(Icons.remove_circle_outline_rounded)),
            Text('$_copies'),
            IconButton(tooltip: 'One copy more', onPressed: _copies < 50 ? () => setState(() => _copies++) : null, icon: const Icon(Icons.add_circle_outline_rounded)),
          ]),
          const Text('If the customer has already paid, only changes that keep the same price are saved.'),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(<String, dynamic>{
              'colour': _colour,
              'media': _media,
              'quality': _quality,
              'copies': _copies,
              // A short-edge choice is kept unless the shop changes the sides.
              'duplex': !_both ? 'none' : (_was['duplex'] == 'short' ? 'short' : 'long'),
            }),
            child: const Text('Save settings'),
          ),
        ]),
      ),
    );
  }
}

/// "Forgot password": a code is emailed, then a new password is set with it.
class ForgotPasswordDialog extends StatefulWidget {
  const ForgotPasswordDialog({super.key, required this.api, required this.email});
  final Api api;
  final String email;

  @override
  State<ForgotPasswordDialog> createState() => _ForgotPasswordDialogState();
}

class _ForgotPasswordDialogState extends State<ForgotPasswordDialog> {
  late final _email = TextEditingController(text: widget.email);
  final _code = TextEditingController();
  final _password = TextEditingController();
  String? _requestId;
  String _error = '';
  bool _busy = false, _done = false;

  Future<void> _run(Future<void> Function() job) async {
    setState(() {
      _busy = true;
      _error = '';
    });
    try {
      await job();
    } on ApiError catch (e) {
      _error = e.message;
    }
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _ask() => _run(() async {
        final out = await widget.api.call('/auth/forgot', body: {'email': _email.text.trim()}) as Map;
        _requestId = '${out['requestId']}';
      });

  Future<void> _save() => _run(() async {
        if (_password.text.length < 8) throw ApiError('Use a password of at least 8 characters.', 'invalid', 400);
        await widget.api.call('/auth/forgot/reset', body: {'requestId': _requestId, 'code': _code.text.trim(), 'password': _password.text});
        _done = true;
      });

  @override
  Widget build(BuildContext context) {
    final asking = _requestId == null;
    return AlertDialog(
      title: const Text('Forgot password'),
      content: SingleChildScrollView(
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (_done)
            const Text('Your password is changed. Sign in with it now.')
          else if (asking) ...[
            const Text('Type your login email. We email you a 6-digit code. A username without an email can\'t get a code: ask your shop owner or PrintLey support.'),
            const SizedBox(height: 12),
            TextField(controller: _email, keyboardType: TextInputType.emailAddress, decoration: const InputDecoration(labelText: 'Email', border: OutlineInputBorder())),
          ] else ...[
            const Text('If that login has an email address, a code is on its way. It works for 10 minutes. Check the spam folder too.'),
            const SizedBox(height: 12),
            TextField(controller: _code, keyboardType: TextInputType.number, maxLength: 6, decoration: const InputDecoration(labelText: '6-digit code', border: OutlineInputBorder())),
            const SizedBox(height: 4),
            TextField(controller: _password, obscureText: true, decoration: const InputDecoration(labelText: 'New password (8 or more characters)', border: OutlineInputBorder())),
          ],
          if (_error.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 8), child: Problem(_error)),
        ]),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: Text(_done ? 'Close' : 'Cancel')),
        if (!_done) FilledButton(onPressed: _busy ? null : (asking ? _ask : _save), child: Text(asking ? 'Email me a code' : 'Save my password')),
      ],
    );
  }
}
