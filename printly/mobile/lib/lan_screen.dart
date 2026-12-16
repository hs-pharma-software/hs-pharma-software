import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import 'lan.dart';
import 'lan_net.dart';
import 'lan_store.dart';
import 'main.dart';
import 'store.dart';
import 'words.dart';

/// "Send to Nearby PrintLey": print a PDF at a shop computer over Wi-Fi, with no internet.
class LanScreen extends StatefulWidget {
  const LanScreen({super.key, required this.store});
  final Store store;

  @override
  State<LanScreen> createState() => _LanScreenState();
}

class _LanScreenState extends State<LanScreen> {
  late final LanStore _lan = LanStore(widget.store);
  List<Station> _stations = [];
  List<LanJob> _jobs = [];
  Station? _chosen;
  bool _busy = false;
  String _message = '';
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _load();
    _timer = Timer.periodic(const Duration(seconds: 3), (_) => _refresh());
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    final s = await _lan.stations();
    final j = await _lan.jobs();
    if (!mounted) return;
    setState(() {
      _stations = s;
      _jobs = j;
      _chosen = s.where((x) => x.id == _chosen?.id).firstOrNull ?? s.firstOrNull;
    });
  }

  Station? _station(String id) => _stations.where((s) => s.id == id).firstOrNull;

  /// Asks each computer about the jobs it has, without waking Wi-Fi more than needed.
  Future<void> _refresh() async {
    if (_busy || !mounted) return;
    final open = _jobs.where((j) => !lanStateFinal(j.state) && j.state != 'sending').toList();
    if (open.isEmpty) return;
    _busy = true;
    try {
      await LanNet.onWifi(() async {
        for (final job in open) {
          final s = _station(job.stationId);
          if (s == null) continue;
          try {
            final link = await connectTo(s);
            final st = await link.status(s, job.id);
            job.state = st['state'] as String;
            job.detail = (st['detail'] as String?) ?? '';
          } on LanError catch (e) {
            if (e.status == 404) {
              job.state = 'needs_attention';
              job.detail = 'The computer no longer has this job.';
            } else if (e.status == 401) {
              job.state = 'needs_attention';
              job.detail = 'This phone was removed from the computer.';
            }
          }
        }
      });
      await _lan.saveJobs(_jobs);
      await _lan.saveStations(_stations);
    } finally {
      _busy = false;
      if (mounted) setState(() {});
    }
  }

  void _say(String text) {
    if (mounted) setState(() => _message = text);
  }

  // ── Pairing ──
  Future<void> _pair() async {
    await LanNet.permission();
    if (!mounted) return;
    final text = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => const _PairScan()));
    if (text == null) return;
    final code = PairingCode.parse(text);
    if (code == null) return _say('That is not a PrintLey pairing code.');
    if (code.expires.isBefore(DateTime.now())) return _say('This pairing code has expired. Make a new one on the computer.');
    setState(() { _busy = true; _message = ''; });
    try {
      await LanNet.onWifi(() async {
        LanLink? link;
        for (final host in code.hosts) {
          final candidate = LanLink(host: host, port: code.port, fingerprint: code.fingerprint);
          try {
            final hi = await candidate.hello();
            if (hi['id'] == code.stationId) { link = candidate; break; }
          } on LanError {
            continue;
          }
        }
        if (link == null) throw LanError("Can't reach ${code.name}. Make sure this phone is on the shop's Wi-Fi.");
        final device = newJobId();
        final r = await link.pair(code.token, device, 'Phone');
        await _lan.addStation(Station(id: code.stationId, name: code.name, fingerprint: code.fingerprint, deviceId: device, secret: r['secret'] as String, hosts: [link.host, ...code.hosts.where((h) => h != link!.host)], port: code.port));
      });
      await _load();
      _say('Paired with ${code.name}.');
    } on LanError catch (e) {
      _say(e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _address(Station s) async {
    final field = TextEditingController(text: s.hosts.firstOrNull ?? '');
    final value = await showDialog<String>(
      context: context,
      builder: (d) => AlertDialog(
        title: Text('Address of ${s.name}'),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text("Use this only if the computer isn't found by itself. Its address is shown on its PrintLey Shop screen."),
          TextField(controller: field, autofocus: true, keyboardType: TextInputType.number, textDirection: TextDirection.ltr, decoration: const InputDecoration(hintText: '192.168.1.20')),
        ]),
        actions: [TextButton(onPressed: () => Navigator.of(d).pop(), child: Text(t('Cancel'))), TextButton(onPressed: () => Navigator.of(d).pop(field.text.trim()), child: const Text('Check')) ],
      ),
    );
    if (value == null || value.isEmpty) return;
    if (!isLocalAddress(value)) return _say('That is not an address on a home or shop network (like 192.168.1.20).');
    setState(() => _busy = true);
    try {
      await LanNet.onWifi(() async {
        final hi = await LanLink(host: value, port: s.port, fingerprint: s.fingerprint).hello();
        if (hi['id'] != s.id) throw LanError('That is a different computer.');
        s.hosts = [value, ...s.hosts.where((h) => h != value)];
      });
      await _lan.saveStations(_stations);
      _say('Found ${s.name} at $value.');
    } on LanError catch (e) {
      _say(e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  // ── Sending ──
  Future<void> _sendFile() async {
    final station = _chosen;
    if (station == null) return;
    await LanNet.permission();
    final picked = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: ['pdf']);
    if (picked.isEmpty) return;
    final file = picked.first;
    final Uint8List bytes = await file.readAsBytes();
    if (bytes.length > lanMaxBytes) return _say('That file is bigger than ${lanMaxBytes ~/ 1024 ~/ 1024} MB. Send a smaller one.');
    if (bytes.length < 8 || String.fromCharCodes(bytes.take(5)) != '%PDF-') return _say('Only PDF files can be sent this way.');
    if (!mounted) return;
    final options = await showModalBottomSheet<Map<String, String>>(context: context, isScrollControlled: true, builder: (_) => _Options(name: file.name));
    if (options == null) return;
    final id = newJobId();
    final job = LanJob(id: id, stationId: station.id, name: file.name, options: options, path: await _lan.keepFile(id, bytes));
    setState(() => _jobs = [job, ..._jobs]);
    await _lan.saveJobs(_jobs);
    await _transmit(job);
  }

  /// Sends (or sends again) a job under its own number. The computer returns what it already has for a number it has seen.
  Future<void> _transmit(LanJob job) async {
    final s = _station(job.stationId);
    if (s == null) return;
    setState(() { _busy = true; _message = ''; });
    try {
      final bytes = await File(job.path).readAsBytes();
      await LanNet.onWifi(() async {
        final link = await connectTo(s);
        final r = await link.send(s, job.id, bytes, job.name, job.options);
        job.state = r['state'] as String;
        job.detail = (r['detail'] as String?) ?? '';
      });
    } on LanError catch (e) {
      job.state = 'sending';
      job.detail = e.unreachable ? "Waiting for the computer. Tap Send again when you're on its Wi-Fi." : e.message;
      if (!e.unreachable) { job.state = 'needs_attention'; }
      _say(e.message);
    } finally {
      await _lan.saveJobs(_jobs);
      await _lan.saveStations(_stations);
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _cancel(LanJob job) async {
    final s = _station(job.stationId);
    if (s == null) return;
    try {
      await LanNet.onWifi(() async {
        final link = await connectTo(s);
        final r = await link.cancel(s, job.id);
        job.state = r['state'] as String;
      });
    } on LanError catch (e) {
      _say(e.message);
    }
    await _lan.saveJobs(_jobs);
    if (mounted) setState(() {});
  }

  Future<void> _forget(LanJob job) async {
    await _lan.dropFile(job);
    setState(() => _jobs = _jobs.where((j) => j.id != job.id).toList());
    await _lan.saveJobs(_jobs);
  }

  Future<void> _unpair(Station s) async {
    await _lan.removeStation(s.id);
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    final heading = Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800);
    return Scaffold(
      appBar: AppBar(title: Text(t('Send to nearby PrintLey'))),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Card(child: Padding(padding: const EdgeInsets.all(14), child: Row(children: [
          const Icon(Icons.wifi_tethering, color: brand),
          const SizedBox(width: 12),
          Expanded(child: Text(t("Works without internet. Your phone and the shop's computer only need to be on the same Wi-Fi."))),
        ]))),
        if (_message.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_message, style: TextStyle(color: Theme.of(context).colorScheme.error), semanticsLabel: _message)),
        const SizedBox(height: 12),
        Text(t('Computers'), style: heading),
        if (_stations.isEmpty) Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Text(t('Not paired yet. On the shop computer open PrintLey Shop, turn on Offline LAN printing and press Pair a phone.'))),
        for (final s in _stations)
          Card(child: ListTile(
            selected: s.id == _chosen?.id,
            leading: Icon(s.id == _chosen?.id ? Icons.radio_button_checked : Icons.computer_outlined),
            title: Text(s.name),
            subtitle: Text(s.hosts.firstOrNull ?? ''),
            onTap: () => setState(() => _chosen = s),
            trailing: PopupMenuButton<String>(
              onSelected: (v) => v == 'address' ? _address(s) : _unpair(s),
              itemBuilder: (_) => const [PopupMenuItem(value: 'address', child: Text('Type its address')), PopupMenuItem(value: 'unpair', child: Text('Forget this computer'))],
            ),
          )),
        const SizedBox(height: 4),
        OutlinedButton.icon(onPressed: _busy ? null : _pair, icon: const Icon(Icons.qr_code_scanner), label: Text(t('Pair with a computer (scan its QR)'))),
        const SizedBox(height: 12),
        FilledButton.icon(onPressed: _busy || _chosen == null ? null : _sendFile, icon: const Icon(Icons.picture_as_pdf_outlined), label: Text(t('Choose a PDF and send'))),
        if (_busy) const Padding(padding: EdgeInsets.only(top: 12), child: LinearProgressIndicator()),
        const SizedBox(height: 16),
        Text(t('Sent from this phone'), style: heading),
        if (_jobs.isEmpty) Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Text(t('Nothing sent yet.'))),
        for (final j in _jobs)
          Card(child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(child: Text(j.name, style: const TextStyle(fontWeight: FontWeight.w700), overflow: TextOverflow.ellipsis)),
              Chip(label: Text(lanStateLabel(j.state)), backgroundColor: j.state == 'printed' ? Colors.green.shade100 : j.state == 'needs_attention' ? Colors.orange.shade100 : null),
            ]),
            Text('${_station(j.stationId)?.name ?? 'Computer'} · ${j.options['copies']} ${j.options['copies'] == '1' ? 'copy' : 'copies'}${j.options['colour'] == '1' ? ' · colour' : ''}${j.options['pay'] == 'online' ? ' · online payment' : ''}'),
            if (j.detail.isNotEmpty) Text(j.detail, style: Theme.of(context).textTheme.bodySmall),
            Wrap(spacing: 8, children: [
              if (j.state == 'sending' || j.state == 'needs_attention' && j.detail.startsWith("Can't")) TextButton(onPressed: _busy ? null : () => _transmit(j), child: Text(t('Send again'))),
              if (const {'awaiting_approval', 'queued', 'on_hold_payment'}.contains(j.state)) TextButton(onPressed: () => _cancel(j), child: Text(t('Cancel'))),
              if (lanStateFinal(j.state) || j.state == 'sending') TextButton(onPressed: () => _forget(j), child: Text(t('Remove'))),
            ]),
          ]))),
      ]),
    );
  }
}

/// Copies, colour, sides and how the customer will pay.
class _Options extends StatefulWidget {
  const _Options({required this.name});
  final String name;
  @override
  State<_Options> createState() => _OptionsState();
}

class _OptionsState extends State<_Options> {
  int _copies = 1;
  bool _colour = false, _both = false, _online = false;

  @override
  Widget build(BuildContext context) => SafeArea(
        child: Padding(
          padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + MediaQuery.of(context).viewInsets.bottom),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(widget.name, style: const TextStyle(fontWeight: FontWeight.w800), overflow: TextOverflow.ellipsis),
            Row(children: [
              Text(t('Copies')),
              const Spacer(),
              IconButton(onPressed: _copies > 1 ? () => setState(() => _copies--) : null, icon: const Icon(Icons.remove_circle_outline), tooltip: 'Fewer'),
              Text('$_copies', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
              IconButton(onPressed: _copies < 99 ? () => setState(() => _copies++) : null, icon: const Icon(Icons.add_circle_outline), tooltip: 'More'),
            ]),
            SwitchListTile(contentPadding: EdgeInsets.zero, title: Text(t('Colour')), value: _colour, onChanged: (v) => setState(() => _colour = v)),
            SwitchListTile(contentPadding: EdgeInsets.zero, title: Text(t('Both sides')), value: _both, onChanged: (v) => setState(() => _both = v)),
            SegmentedButton<bool>(
              segments: [ButtonSegment(value: false, label: Text(t('Pay cash at the counter'))), ButtonSegment(value: true, label: Text(t('Pay online later')))],
              selected: {_online},
              onSelectionChanged: (v) => setState(() => _online = v.first),
            ),
            if (_online) Padding(padding: const EdgeInsets.only(top: 6), child: Text(t("Online payments can't be checked without internet, so the shop holds this print until they can."), style: Theme.of(context).textTheme.bodySmall)),
            const SizedBox(height: 12),
            FilledButton(onPressed: () => Navigator.of(context).pop({'copies': '$_copies', 'colour': _colour ? '1' : '0', 'duplex': _both ? 'long' : 'none', 'pay': _online ? 'online' : 'cash'}), child: Text(t('Send'))),
          ]),
        ),
      );
}

class _PairScan extends StatefulWidget {
  const _PairScan();
  @override
  State<_PairScan> createState() => _PairScanState();
}

class _PairScanState extends State<_PairScan> {
  final _camera = MobileScannerController();
  bool _done = false;
  @override
  void dispose() {
    _camera.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(title: Text(t('Scan the pairing code'))),
        body: Stack(fit: StackFit.expand, children: [
          MobileScanner(
            controller: _camera,
            onDetect: (capture) {
              final v = capture.barcodes.isEmpty ? null : capture.barcodes.first.rawValue;
              if (!_done && v != null && PairingCode.parse(v) != null) { _done = true; Navigator.of(context).pop(v); }
            },
          ),
          const IgnorePointer(child: Center(child: SizedBox(width: 260, height: 260, child: DecoratedBox(decoration: BoxDecoration(border: Border.fromBorderSide(BorderSide(color: Colors.white, width: 4)), borderRadius: BorderRadius.all(Radius.circular(28))))))),
          SafeArea(child: Align(alignment: Alignment.bottomCenter, child: Padding(padding: const EdgeInsets.all(16), child: Text(t("On the shop computer press Pair a phone, then point your camera at the code."), textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600))))),
        ]),
      );
}
