import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/api.dart';
import '../core/dist_sales.dart';
import '../core/format.dart';
import '../main.dart';
import 'dist_common.dart';
import 'dist_order_screen.dart';
import 'dist_sales_screen.dart';
import 'duty_screen.dart';
import 'form_bits.dart';
import 'states.dart';
import 'theme.dart';
import 'web_section.dart';

/// The website's booking statuses in its words.
const _status = {
  'draft': ('Draft', muted),
  'submitted': ('Submitted', lowStock),
  'pending_approval': ('Waiting (store keeper)', lowStock),
  'approved': ('Proceeded', mavinAccent),
  'converted': ('Invoiced', saleGreen),
  'rejected': ('Rejected', noStock),
  'cancelled': ('Cancelled', noStock),
};
const _deliveryStatus = {'': ('To collect', lowStock), 'collected': ('On the way', mavinAccent), 'delivered': ('Delivered', saleGreen), 'returned': ('Returned', noStock), 'settled': ('Closed', muted)};

Pill _pill(Map<String, (String, Color)> words, String status) {
  final (label, color) = words[status] ?? (status, muted);
  return Pill(label, color);
}

void _map(Object? lat, Object? lng) => launchUrl(Uri.parse('https://www.google.com/maps?q=$lat,$lng'), mode: LaunchMode.externalApplication);

/// Bookings and, for the supply person, deliveries.
class DistBookingsScreen extends StatelessWidget {
  const DistBookingsScreen({super.key, this.embedded = false, this.field = false});
  final bool embedded;

  /// Opened as the salesman's field page: his target is one tap away.
  final bool field;

  @override
  Widget build(BuildContext context) {
    void push(Widget page) => Navigator.push(context, MaterialPageRoute(builder: (_) => page));
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: embedded
            ? null
            : AppBar(title: Text(field ? 'Field work' : 'Bookings'), actions: [
                if (field) IconButton(tooltip: 'My target', onPressed: () => push(const WebSectionPage(title: 'Field work', path: '/dist/field')), icon: const Icon(Icons.flag_outlined)),
                IconButton(tooltip: 'Duty and team', onPressed: () => push(const DutyScreen()), icon: const Icon(Icons.location_on_outlined)),
              ]),
        body: const Column(children: [
          Material(color: Colors.white, child: TabBar(tabs: [Tab(text: 'Bookings'), Tab(text: 'Deliveries')])),
          Expanded(child: TabBarView(children: [_Bookings(), _Deliveries()])),
        ]),
      ),
    );
  }
}

class _Chips extends StatelessWidget {
  const _Chips({required this.choices, required this.value, required this.onChanged});
  final Map<String, String> choices;
  final String value;
  final ValueChanged<String> onChanged;
  @override
  Widget build(BuildContext context) => SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
        child: Row(children: [
          for (final c in choices.entries)
            Padding(padding: const EdgeInsets.only(right: 8), child: ChoiceChip(label: Text(c.value), selected: value == c.key, onSelected: (_) => onChanged(c.key))),
        ]),
      );
}

class _Bookings extends StatefulWidget {
  const _Bookings();
  @override
  State<_Bookings> createState() => _BookingsState();
}

class _BookingsState extends State<_Bookings> with AutomaticKeepAliveClientMixin {
  String _filter = '';
  List<Map<String, dynamic>>? _rows;
  Object? _error;
  int _waiting = 0;
  int _asked = 0;
  late final _state = AppScope.read(context);

  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();
    _load();
    _flush();
  }

  Future<void> _flush() async {
    final queue = _state.orderQueue;
    await queue.send();
    final n = (await queue.items()).where((q) => q.draft.kind == OrderKind.booking && q.state != SendState.synced).length;
    if (mounted) setState(() => _waiting = n);
  }

  Future<void> _load() async {
    final asked = ++_asked;
    try {
      final r = await _state.api.get('/api/app/dist/', {'what': 'bookings', if (_filter.isNotEmpty) 'status': _filter});
      if (!mounted || asked != _asked) return;
      setState(() {
        _rows = (r['rows'] as List? ?? const []).cast<Map<String, dynamic>>();
        _error = null;
      });
    } on ApiException catch (e) {
      if (mounted && asked == _asked) setState(() => _error = e);
    }
  }

  Future<void> _open(Widget page) async {
    await Navigator.push(context, MaterialPageRoute(builder: (_) => page));
    if (!mounted) return;
    await _flush();
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final rows = _rows;
    return Scaffold(
      floatingActionButton: FloatingActionButton.extended(
        heroTag: null,
        onPressed: () => _open(const DistOrderScreen(kind: OrderKind.booking)),
        icon: const Icon(Icons.add_rounded),
        label: const Text('New booking'),
      ),
      body: Column(children: [
        _Chips(
          choices: {'': 'All', for (final s in _status.entries) if (s.key != 'submitted') s.key: s.value.$1},
          value: _filter,
          onChanged: (v) {
            setState(() {
              _filter = v;
              _rows = null;
            });
            _load();
          },
        ),
        Expanded(
          child: rows == null
              ? (_error == null ? const LoadingRows() : StateMessage.error(_error!, onRetry: _load))
              : RefreshIndicator(
                  onRefresh: () async {
                    await _flush();
                    await _load();
                  },
                  child: ListView(padding: const EdgeInsets.fromLTRB(12, 10, 12, 90), children: [
                    if (_waiting > 0)
                      DistBanner(Icons.cloud_upload_outlined, '$_waiting booking(s) on this phone not yet saved.', action: 'Show', onAction: () => _open(const DistOrderScreen(kind: OrderKind.booking))),
                    if (_error != null) DistBanner(Icons.wifi_off_rounded, '$_error'),
                    if (rows.isEmpty) const Padding(padding: EdgeInsets.all(32), child: Center(child: Text('No bookings here.', style: TextStyle(color: muted)))),
                    for (final b in rows)
                      DocRow(
                        title: '${b['party']}',
                        detail: ['#${b['no']}', dayMonthYear('${b['date']}'), ?b['salesman']].join(' · '),
                        amount: rs(b['total'] as num),
                        pill: _pill(_status, '${b['status']}'),
                        onTap: () => _open(DistBookingScreen(id: '${b['id']}')),
                      ),
                  ]),
                ),
        ),
      ]),
    );
  }
}

/// Asks for a note; null when closed without one.
Future<String?> _askNote(BuildContext context, String title, String action) => showDialog<String>(context: context, builder: (_) => _NoteDialog(title: title, action: action));

class _NoteDialog extends StatefulWidget {
  const _NoteDialog({required this.title, required this.action});
  final String title, action;
  @override
  State<_NoteDialog> createState() => _NoteDialogState();
}

class _NoteDialogState extends State<_NoteDialog> {
  final _text = TextEditingController();
  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text(widget.title),
        content: TextField(controller: _text, autofocus: true, decoration: const InputDecoration(labelText: 'Reason'), onChanged: (_) => setState(() {})),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Back')),
          FilledButton(onPressed: _text.text.trim().isEmpty ? null : () => Navigator.pop(context, _text.text.trim()), child: Text(widget.action)),
        ],
      );
}

class DistBookingScreen extends StatefulWidget {
  const DistBookingScreen({super.key, required this.id});
  final String id;
  @override
  State<DistBookingScreen> createState() => _DistBookingScreenState();
}

class _DistBookingScreenState extends State<DistBookingScreen> {
  Map<String, dynamic>? _data;
  Object? _error;
  bool _busy = false;
  late final _state = AppScope.read(context);

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final d = await _state.api.get('/api/app/dist/', {'what': 'booking', 'id': widget.id});
      if (mounted) {
        setState(() {
          _data = d;
          _error = null;
        });
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  void _say(String text) => ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));

  Future<void> _step(String step, {String note = ''}) async {
    setState(() => _busy = true);
    try {
      await _state.api.post('/api/app/dist/', {'action': 'booking-step', 'id': widget.id, 'step': step, 'note': note});
    } on ApiException catch (e) {
      if (mounted) _say(e.message);
    }
    await _load();
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _convert(bool mayPay, bool mayRate) async {
    final id = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _ConvertSheet(bookingId: widget.id, mayPay: mayPay, mayRate: mayRate),
    );
    await _load();
    if (id != null && mounted) await Navigator.push(context, MaterialPageRoute(builder: (_) => DistDocScreen(id: id)));
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    if (data == null) {
      return Scaffold(
        appBar: AppBar(title: const Text('Booking')),
        body: _error == null ? const Center(child: CircularProgressIndicator()) : StateMessage.error(_error!, onRetry: _load),
      );
    }
    final b = data['booking'] as Map<String, dynamic>;
    final items = (data['items'] as List).cast<Map<String, dynamic>>();
    final events = (data['events'] as List).cast<Map<String, dynamic>>();
    final can = data['can'] as Map<String, dynamic>;
    final status = '${b['status']}';
    final mobile = '${b['mobile'] ?? ''}';
    final waiting = status == 'pending_approval' || status == 'submitted';
    return Scaffold(
      appBar: AppBar(title: Text('Booking #${b['no']}')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.all(12), children: [
          WebCard(
            child: Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${b['party']}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                  Text(dayMonthYear('${b['date']}'), style: const TextStyle(color: muted, fontSize: 12.5)),
                  if (b['address'] != null) Text('${b['address']}', style: const TextStyle(color: muted, fontSize: 12.5)),
                  if (b['notes'] != null) Text('${b['notes']}', style: const TextStyle(fontSize: 12.5)),
                  const SizedBox(height: 6),
                  _pill(_status, status),
                ]),
              ),
              if (mobile.isNotEmpty) IconButton(tooltip: 'Call $mobile', onPressed: () => launchUrl(Uri.parse('tel:$mobile')), icon: const Icon(Icons.call_outlined)),
              if (b['lat'] != null) IconButton(tooltip: 'Where it was booked', onPressed: () => _map(b['lat'], b['lng']), icon: const Icon(Icons.map_outlined)),
            ]),
          ),
          if (b['distance'] != null)
            Padding(padding: const EdgeInsets.fromLTRB(4, 6, 4, 0), child: Text('Booked ${plain(b['distance'] as num)} m from the shop', style: const TextStyle(color: muted, fontSize: 12.5))),
          const SizedBox(height: 10),
          for (final i in items)
            DocRow(
              title: '${i['name']}',
              detail: '${qty(i['qty'] as num)} ${i['unit'] ?? ''}${(i['bonus'] as num) > 0 ? ' +${qty(i['bonus'] as num)} free' : ''} @ ${plain(i['price'] as num)}${(i['discount'] as num) > 0 ? ' · discount ${rs(i['discount'] as num)}' : ''}',
              amount: rs(i['total'] as num),
            ),
          WebCard(child: FigureRow('Total', rs(b['total'] as num), strong: true)),
          const SizedBox(height: 12),
          if (status == 'draft' && can['bookings.submit'] == true)
            GradientButton(label: 'Submit', icon: Icons.send_rounded, expand: true, busy: _busy, onPressed: () => _step('submit')),
          if (waiting && can['bookings.approve'] == true) ...[
            GradientButton(label: 'Proceed', icon: Icons.check_rounded, expand: true, busy: _busy, onPressed: () => _step('approve')),
            const SizedBox(height: 8),
            OutlinedButton.icon(
              icon: const Icon(Icons.block_rounded),
              label: const Text('Reject'),
              onPressed: _busy
                  ? null
                  : () async {
                      final note = await _askNote(context, 'Reject this booking?', 'Reject');
                      if (note != null) await _step('reject', note: note);
                    },
            ),
          ],
          if (status == 'approved' && can['invoices.create'] == true)
            GradientButton(
              label: 'Generate invoice',
              icon: Icons.receipt_long_rounded,
              expand: true,
              busy: _busy,
              onPressed: () => _convert(can['payments.receive'] == true, can['invoices.edit_wht_rate'] == true),
            ),
          if (b['invoiceId'] != null)
            OutlinedButton.icon(
              icon: const Icon(Icons.receipt_long_outlined),
              label: const Text('Open the invoice'),
              onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => DistDocScreen(id: '${b['invoiceId']}'))),
            ),
          if (can['cancel'] == true)
            TextButton(
              style: TextButton.styleFrom(foregroundColor: noStock),
              onPressed: _busy
                  ? null
                  : () async {
                      final note = await _askNote(context, 'Cancel this booking?', 'Cancel booking');
                      if (note != null) await _step('cancel', note: note);
                    },
              child: const Text('Cancel booking'),
            ),
          const SizedBox(height: 14),
          const SmallCaps('History'),
          for (final e in events)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text('${_status['${e['to']}']?.$1 ?? e['to']} · ${e['by'] ?? ''} · ${dayMonthYear('${e['at']}')}${e['note'] == null ? '' : '\n${e['note']}'}', style: const TextStyle(color: muted, fontSize: 12.5)),
            ),
        ]),
      ),
    );
  }
}

/// Approved booking to invoice: the withholding, any money received, then Generate.
class _ConvertSheet extends StatefulWidget {
  const _ConvertSheet({required this.bookingId, required this.mayPay, required this.mayRate});
  final String bookingId;
  final bool mayPay, mayRate;
  @override
  State<_ConvertSheet> createState() => _ConvertSheetState();
}

class _ConvertSheetState extends State<_ConvertSheet> {
  late final _state = AppScope.read(context);
  Map<String, dynamic>? _preview;
  String _paid = '', _rate = '', _reason = '', _method = 'cash';
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _state.api.get('/api/app/dist/', {'what': 'convert', 'id': widget.bookingId}).then(
      (r) {
        if (mounted) setState(() => _preview = r);
      },
      onError: (Object e) {
        if (mounted) setState(() => _error = '$e');
      },
    );
  }

  Future<void> _generate() async {
    if (_rate.isNotEmpty && _reason.trim().isEmpty) return setState(() => _error = 'Give the reason for changing the withholding rate.');
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      // The server invoices a booking once only: pressing again after a lost answer returns that invoice.
      final r = await _state.api.post('/api/app/dist/', {
        'action': 'convert',
        'id': widget.bookingId,
        'input': {'paid': double.tryParse(_paid) ?? 0, 'method': _method, 'whtRate': double.tryParse(_rate), 'reason': _reason.trim()},
      });
      if (mounted) Navigator.pop(context, '${r['id']}');
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = e.message;
        });
      }
    }
  }

  Widget _field(String label, ValueChanged<String> set, {bool number = true}) => Padding(
        padding: const EdgeInsets.only(top: 10),
        child: TextField(
          keyboardType: number ? const TextInputType.numberWithOptions(decimal: true) : TextInputType.text,
          inputFormatters: number ? numberInput : null,
          decoration: InputDecoration(labelText: label),
          onChanged: (v) => setState(() => set(v)),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final p = _preview;
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 0, 16, 16 + MediaQuery.viewInsetsOf(context).bottom),
      child: ListView(shrinkWrap: true, children: [
        const Text('Generate invoice', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
        const SizedBox(height: 10),
        if (p == null && _error == null) const Center(child: Padding(padding: EdgeInsets.all(20), child: CircularProgressIndicator())),
        if (p != null) ...[
          FigureRow('Goods', rs(p['goods'] as num)),
          FigureRow('Withholding ${p['section'] ?? ''} (${plain(p['rate'] as num)}%, ${p['status']})', rs(p['wht'] as num)),
          FigureRow('Payable', rs(p['payable'] as num), strong: true),
          if (p['note'] != null && '${p['note']}'.isNotEmpty) Text('${p['note']}', style: const TextStyle(color: muted, fontSize: 12.5)),
          if (widget.mayRate) _field('Withholding % (blank: automatic)', (v) => _rate = v),
          if (_rate.isNotEmpty) _field('Reason for the rate', (v) => _reason = v, number: false),
          if (widget.mayPay)
            Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
              Expanded(child: _field('Received now', (v) => _paid = v)),
              const SizedBox(width: 10),
              MethodPicker(value: _method, onChanged: (v) => setState(() => _method = v)),
            ]),
        ],
        if (_error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_error!, style: const TextStyle(color: noStock))),
        const SizedBox(height: 14),
        if (p != null) GradientButton(label: 'Generate', icon: Icons.check_rounded, busy: _busy, expand: true, onPressed: _generate),
      ]),
    );
  }
}

class _Deliveries extends StatefulWidget {
  const _Deliveries();
  @override
  State<_Deliveries> createState() => _DeliveriesState();
}

class _DeliveriesState extends State<_Deliveries> with AutomaticKeepAliveClientMixin {
  String _filter = 'open';
  List<Map<String, dynamic>>? _rows;
  bool _may = false;
  Object? _error;
  bool _busy = false;
  int _asked = 0;
  late final _state = AppScope.read(context);

  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final asked = ++_asked;
    try {
      final r = await _state.api.get('/api/app/dist/', {'what': 'deliveries', 'status': _filter});
      if (!mounted || asked != _asked) return;
      setState(() {
        _rows = (r['rows'] as List? ?? const []).cast<Map<String, dynamic>>();
        _may = r['can'] == true;
        _error = null;
      });
    } on ApiException catch (e) {
      if (mounted && asked == _asked) setState(() => _error = e);
    }
  }

  void _say(String text) => ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));

  Future<void> _step(String id, String step) async {
    setState(() => _busy = true);
    try {
      await _state.api.post('/api/app/dist/', {'action': 'delivery', 'id': id, 'step': step});
    } on ApiException catch (e) {
      if (mounted) _say(e.message);
    }
    await _load();
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _return(String id, {required bool whole}) async {
    try {
      final doc = await _state.api.get('/api/app/dist/', {'what': 'doc', 'id': id});
      if (!mounted) return;
      final done = await makeReturn(context, docId: id, items: (doc['items'] as List).cast<Map<String, dynamic>>(), whole: whole, delivery: whole ? 'returned' : 'deliver');
      if (done) await _load();
    } on ApiException catch (e) {
      if (mounted) _say(e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final rows = _rows;
    return Column(children: [
      _Chips(
        choices: const {'open': 'To do', 'settled': 'Closed', 'all': 'All'},
        value: _filter,
        onChanged: (v) {
          setState(() {
            _filter = v;
            _rows = null;
          });
          _load();
        },
      ),
      Expanded(
        child: rows == null
            ? (_error == null ? const LoadingRows() : StateMessage.error(_error!, onRetry: _load))
            : RefreshIndicator(
                onRefresh: _load,
                child: ListView(padding: const EdgeInsets.fromLTRB(12, 10, 12, 24), children: [
                  if (_error != null) DistBanner(Icons.wifi_off_rounded, '$_error'),
                  if (rows.isEmpty) const Padding(padding: EdgeInsets.all(32), child: Center(child: Text('No deliveries here.', style: TextStyle(color: muted)))),
                  for (final d in rows) _card(d),
                ]),
              ),
      ),
    ]);
  }

  Widget _card(Map<String, dynamic> d) {
    final id = '${d['id']}';
    final status = '${d['status']}';
    final balance = d['balance'] as num;
    final mobile = '${d['mobile'] ?? ''}';
    final actions = <Widget>[
      if (mobile.isNotEmpty) IconButton(tooltip: 'Call $mobile', onPressed: () => launchUrl(Uri.parse('tel:$mobile')), icon: const Icon(Icons.call_outlined)),
      if (_may && status == '') FilledButton(onPressed: _busy ? null : () => _step(id, 'collect'), child: const Text('Collect')),
      if (_may && status == 'collected') ...[
        TextButton(onPressed: () => _return(id, whole: true), child: const Text('All came back')),
        TextButton(onPressed: () => _return(id, whole: false), child: const Text('Some came back')),
        FilledButton(onPressed: _busy ? null : () => _step(id, 'deliver'), child: const Text('Delivered')),
      ],
      if (_may && (status == 'delivered' || status == 'returned'))
        if (balance > 0)
          FilledButton(
            onPressed: () async {
              if (await takePayment(context, docId: id, balance: balance.toDouble(), settle: true)) await _load();
            },
            child: const Text('Payment received'),
          )
        else
          FilledButton(onPressed: _busy ? null : () => _step(id, 'settle'), child: const Text('Close')),
    ];
    return DocRow(
      title: '${d['party']}',
      detail: ['Invoice #${d['no']}${d['booking'] == null ? '' : ' · booking #${d['booking']}'}', ?d['address'], if (balance > 0) 'due ${rs(balance)}'].join('\n'),
      amount: rs(d['payable'] as num),
      pill: _pill(_deliveryStatus, status),
      onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => DistDocScreen(id: id))).then((_) => _load()),
      footer: actions.isEmpty ? null : Padding(padding: const EdgeInsets.only(top: 6), child: Wrap(alignment: WrapAlignment.end, crossAxisAlignment: WrapCrossAlignment.center, spacing: 6, children: actions)),
    );
  }
}
