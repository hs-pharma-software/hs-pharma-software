import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'main.dart';
import 'store.dart';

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
        actions: [IconButton(tooltip: 'Sign out', onPressed: _signOut, icon: const Icon(Icons.logout))],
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
        ]),
      );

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
          leading: Icon(Icons.print, color: p['health'] == 'ready' ? const Color(0xFF067647) : const Color(0xFFB42318)),
          title: Text('${p['label']}'),
          subtitle: Text('${p['health']}'.replaceAll('_', ' ')),
        ),
      const SizedBox(height: 8),
      Text('Orders', style: Theme.of(context).textTheme.titleMedium),
      if (_queue.isEmpty) const Padding(padding: EdgeInsets.all(16), child: Text('No orders in the last two days.')),
      for (final order in _queue.cast<Map>()) _orderCard(order, manages),
    ];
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
          for (final j in jobs) Text('${j['printed_pages']} pages · ${(j['options'] as Map)['paper']} · ${'${j['state']}'.replaceAll('_', ' ')}'),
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
              icon: const Icon(Icons.print),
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
