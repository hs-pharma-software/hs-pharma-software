import 'dart:async';

import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/api.dart';
import '../core/duty.dart';
import '../main.dart';
import 'states.dart';
import 'theme.dart';

/// A salesman goes on and off duty here; an owner (or staff allowed to see
/// locations) sees where the team is and who has been standing still.
class DutyScreen extends StatefulWidget {
  const DutyScreen({super.key});
  @override
  State<DutyScreen> createState() => _DutyScreenState();
}

class _DutyScreenState extends State<DutyScreen> {
  Map<String, dynamic>? _data;
  Object? _error;
  Timer? _timer;
  bool _busy = false;
  late final DutyTracker _duty = AppScope.read(context).duty;

  @override
  void initState() {
    super.initState();
    _duty.addListener(_repaint);
    _duty.restore();
    _load();
    _timer = Timer.periodic(const Duration(seconds: 20), (_) => _load());
  }

  @override
  void dispose() {
    _timer?.cancel();
    _duty.removeListener(_repaint);
    super.dispose();
  }

  void _repaint() {
    if (mounted) setState(() {});
  }

  Future<void> _load() async {
    try {
      final d = await AppScope.read(context).api.get('/api/app/dist/', {'what': 'duty'});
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

  Future<void> _toggle() async {
    setState(() => _busy = true);
    await (_duty.onDuty ? _duty.stop() : _duty.start());
    await _load();
    if (mounted) setState(() => _busy = false);
  }

  static String _when(String? iso) {
    final d = DateTime.tryParse(iso ?? '')?.toLocal();
    return d == null ? 'no reading yet' : DateFormat('d MMM, h:mm a', 'en_US').format(d);
  }

  void _map(Object? lat, Object? lng) => launchUrl(Uri.parse('https://www.google.com/maps?q=$lat,$lng'), mode: LaunchMode.externalApplication);

  @override
  Widget build(BuildContext context) {
    final data = _data;
    final salesman = data?['salesman'] as Map<String, dynamic>?;
    final team = (data?['team'] as List? ?? const []).cast<Map<String, dynamic>>();
    final alerts = (data?['alerts'] as List?)?.cast<Map<String, dynamic>>();
    // A salesman already on duty keeps the controls even when the server cannot be reached.
    final mine = salesman != null || _duty.onDuty;
    return Scaffold(
      appBar: AppBar(title: const Text('Duty & team')),
      body: data == null && !mine
          ? (_error == null ? const Center(child: CircularProgressIndicator()) : StateMessage.error(_error!, onRetry: _load))
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(padding: const EdgeInsets.all(12), children: [
                if (mine) _mine(),
                if (alerts != null) ...[
                  const Padding(padding: EdgeInsets.fromLTRB(4, 14, 4, 8), child: SmallCaps('Standing still while on duty')),
                  if (alerts.isEmpty) const WebCard(child: Text('No alerts.', style: TextStyle(color: muted))),
                  for (final a in alerts)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: WebCard(
                        onTap: () => _map(a['lat'], a['lng']),
                        child: Row(children: [
                          const Icon(Icons.pause_circle_outline_rounded, color: lowStock),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text('${a['salesman']}: ${((a['seconds'] as num) / 60).round()} minutes in one place', style: const TextStyle(fontWeight: FontWeight.w700)),
                              Text('From ${_when('${a['since']}')}${a['delayed'] == true ? ' · received late' : ''}', style: const TextStyle(color: muted, fontSize: 12.5)),
                            ]),
                          ),
                          const Icon(Icons.map_outlined, color: mavinAccent, semanticLabel: 'Open map'),
                        ]),
                      ),
                    ),
                ],
                if (team.isNotEmpty) ...[
                  const Padding(padding: EdgeInsets.fromLTRB(4, 14, 4, 8), child: SmallCaps('Salesmen')),
                  for (final s in team)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: WebCard(
                        onTap: s['lat'] == null ? null : () => _map(s['lat'], s['lng']),
                        child: Row(children: [
                          Icon(Icons.circle, size: 12, color: switch (s['state']) { 'live' => saleGreen, 'stale' => lowStock, _ => faint }),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text('${s['name']}', style: const TextStyle(fontWeight: FontWeight.w700)),
                              Text(
                                '${switch (s['state']) { 'live' => 'Live', 'stale' => 'No fresh update', 'stopped' => 'Off duty', _ => 'Never on duty' }}'
                                '${s['lastAt'] == null ? '' : ' · last ${_when('${s['lastAt']}')}'}'
                                '${s['accuracy'] == null ? '' : ' · ±${(s['accuracy'] as num).round()} m'}',
                                style: const TextStyle(color: muted, fontSize: 12.5),
                              ),
                            ]),
                          ),
                          if (s['lat'] != null) const Icon(Icons.map_outlined, color: mavinAccent, semanticLabel: 'Open map'),
                        ]),
                      ),
                    ),
                ],
              ]),
            ),
    );
  }

  Widget _mine() {
    final on = _duty.onDuty;
    return WebCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Icon(on ? Icons.location_on_rounded : Icons.location_off_outlined, color: on ? saleGreen : muted, size: 30),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(on ? 'You are on duty' : 'You are off duty', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
              Text(
                on ? 'Your location is shared with the owner until you go off duty.' : 'Your location is not shared.',
                style: const TextStyle(color: muted, fontSize: 12.5),
              ),
            ]),
          ),
        ]),
        if (_duty.problem != null) Padding(padding: const EdgeInsets.only(top: 10), child: Text(_duty.problem!, style: const TextStyle(color: noStock))),
        if (_duty.waiting > 0) Padding(padding: const EdgeInsets.only(top: 10), child: Text('${_duty.waiting} reading(s) waiting to be sent.', style: const TextStyle(color: lowStock))),
        if (_duty.lastSentAt != null)
          Padding(padding: const EdgeInsets.only(top: 6), child: Text('Last sent ${DateFormat('h:mm a', 'en_US').format(_duty.lastSentAt!)}', style: const TextStyle(color: muted, fontSize: 12.5))),
        // Still on duty but no readings: the salesman can start them again once location is allowed and on.
        if (on && _duty.problem != null)
          Padding(
            padding: const EdgeInsets.only(top: 10),
            child: OutlinedButton.icon(onPressed: () => _duty.restore(), icon: const Icon(Icons.refresh_rounded), label: const Text('Try location again')),
          ),
        const SizedBox(height: 14),
        GradientButton(
          label: on ? 'Go off duty' : 'Go on duty',
          icon: on ? Icons.stop_circle_outlined : Icons.play_circle_outline_rounded,
          colors: on ? const [Color(0xFFBE123C), noStock] : const [Color(0xFF047857), saleGreen],
          expand: true,
          busy: _busy,
          onPressed: _toggle,
        ),
      ]),
    );
  }
}
