import 'dart:async';
import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import 'lan.dart';
import 'lan_net.dart';
import 'lan_store.dart';
import 'lan_upload.dart';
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
    final open = _jobs.where((j) => !lanStateFinal(j.state) && !const {'sending', 'paused', 'restart'}.contains(j.state)).toList();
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
  final Set<String> _stop = {};

  Future<void> _sendFile() async {
    final station = _chosen;
    if (station == null) return;
    await LanNet.permission();
    final picked = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: ['pdf']);
    if (picked.isEmpty) return;
    final file = picked.first;
    final size = file.lengthSync() ?? await file.length() ?? 0;
    if (size > lanMaxBytes) return _say('That file is bigger than ${lanMaxBytes ~/ 1000000} MB (${lanBytes(size)}). Send a smaller one.');
    if (size < 8) return _say('That file is empty.');
    final head = <int>[];
    await for (final c in file.readAsByteStream()) {
      head.addAll(c);
      if (head.length >= 5) break;
    }
    if (String.fromCharCodes(head.take(5)) != '%PDF-') return _say('Only PDF files can be sent this way.');
    if (!mounted) return;
    final options = await showModalBottomSheet<Map<String, String>>(context: context, isScrollControlled: true, builder: (_) => _Options(name: file.name));
    if (options == null) return;
    final id = newJobId();
    final job = LanJob(id: id, stationId: station.id, name: file.name, options: options, path: '', detail: 'Getting the file ready…', size: size);
    job.running = true;
    setState(() { _jobs = [job, ..._jobs]; _message = ''; });
    try {
      // The file is copied (and its checksum worked out) a piece at a time, so a big file needs no more memory than a small one.
      final kept = await keepStreamed(_lan, id, file.readAsByteStream());
      final copy = LanJob(id: id, stationId: station.id, name: file.name, options: options, path: kept.path, size: kept.size, sha: kept.sha);
      _jobs = [copy, ..._jobs.where((j) => j.id != id)];
    } on LanError catch (e) {
      _jobs = _jobs.where((j) => j.id != id).toList();
      if (mounted) setState(() {});
      return _say(e.message);
    }
    await _lan.saveJobs(_jobs);
    await _transmit(_jobs.firstWhere((j) => j.id == id));
  }

  /// Sends (or carries on sending) a job under its own number. The computer says where it has got to, so only what is missing travels.
  Future<void> _transmit(LanJob job, {bool restart = false}) async {
    final s = _station(job.stationId);
    if (s == null || job.running) return;
    _stop.remove(job.id);
    job.running = true;
    job.state = 'sending';
    job.detail = 'Connecting…';
    if (restart) job.sent = 0;
    if (mounted) setState(() => _message = '');
    var attempt = 0;
    try {
      while (true) {
        try {
          await LanNet.onWifi(() async {
            final link = await connectTo(s);
            Map<String, dynamic> r;
            if (link.version >= 2) {
              var last = DateTime.now();
              r = await uploadJob(link, s, job, restart: restart && attempt == 0, cancelled: () => _stop.contains(job.id), onProgress: (p) {
                job.speed = p.bytesPerSecond;
                job.sent = p.sent;
                job.detail = '';
                final now = DateTime.now();
                if (mounted && now.difference(last).inMilliseconds > 250) { last = now; setState(() {}); }
              });
            } else {
              if (job.size > lanLegacyMaxBytes) throw LanError("This computer's PrintLey Shop is an older one and takes files up to ${lanLegacyMaxBytes ~/ 1024 ~/ 1024} MB. Update PrintLey Shop on it to send bigger files.");
              final bytes = await File(job.path).readAsBytes();
              r = await link.send(s, job.id, bytes, job.name, job.options);
            }
            job.state = r['state'] as String;
            job.detail = (r['detail'] as String?) ?? '';
            job.sent = job.size;
          });
          break;
        } on LanError catch (e) {
          if (e.unreachable && attempt < 2 && !_stop.contains(job.id)) {
            attempt++;
            job.detail = 'Wi-Fi was interrupted. Trying again…';
            if (mounted) setState(() {});
            await Future<void>.delayed(const Duration(seconds: 3));
            continue;
          }
          rethrow;
        }
      }
    } on LanCancelled {
      await _finishCancel(job, s);
    } on LanRestart catch (e) {
      job.state = 'restart';
      job.detail = e.message;
      job.sent = 0;
    } on LanError catch (e) {
      if (e.unreachable) {
        job.state = 'paused';
        job.detail = job.size > 0 ? 'Stopped at ${(job.sent * 100 / job.size).floor()}%. Tap Resume when you are on the shop\'s Wi-Fi.' : "Waiting for the computer. Tap Resume when you're on its Wi-Fi.";
      } else {
        job.state = 'needs_attention';
        job.detail = e.message;
      }
      _say(e.message);
    } finally {
      job.running = false;
      job.speed = 0;
      _stop.remove(job.id);
      await _lan.saveJobs(_jobs);
      await _lan.saveStations(_stations);
      if (mounted) setState(() {});
    }
  }

  /// Stops a send and asks the computer to throw away what it received.
  Future<void> _finishCancel(LanJob job, Station s) async {
    try {
      await LanNet.onWifi(() async {
        final link = await connectTo(s);
        await link.dropUpload(s, job.id);
      });
    } on LanError {
      // It tidies forgotten partial files by itself.
    }
    job.state = 'cancelled';
    job.detail = 'Cancelled';
    await _lan.dropFile(job);
  }

  Future<void> _cancel(LanJob job) async {
    final s = _station(job.stationId);
    if (s == null) return;
    if (job.running) {
      setState(() => _stop.add(job.id)); // the sending loop stops at the next piece and tidies up
      return;
    }
    if (const {'paused', 'restart', 'sending'}.contains(job.state)) {
      await _finishCancel(job, s);
    } else {
      try {
        await LanNet.onWifi(() async {
          final link = await connectTo(s);
          final r = await link.cancel(s, job.id);
          job.state = r['state'] as String;
        });
      } on LanError catch (e) {
        _say(e.message);
      }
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
            if (j.running && j.size > 0 && j.state == 'sending') ...[
              const SizedBox(height: 6),
              LinearProgressIndicator(value: j.sent == 0 ? null : j.sent / j.size, semanticsLabel: 'Sending ${j.name}'),
              Text('${lanBytes(j.sent)} of ${lanBytes(j.size)} · ${(j.sent * 100 / j.size).floor()}%${j.speed > 0 ? ' · ${lanSpeed(j.speed)}' : ''}', style: Theme.of(context).textTheme.bodySmall),
            ] else if (const {'paused', 'restart'}.contains(j.state) && j.size > 0)
              Text('${lanBytes(j.sent)} of ${lanBytes(j.size)} · ${(j.sent * 100 / j.size).floor()}%', style: Theme.of(context).textTheme.bodySmall),
            if (j.detail.isNotEmpty) Text(j.detail, style: Theme.of(context).textTheme.bodySmall),
            Wrap(spacing: 8, children: [
              if (!j.running && (j.state == 'paused' || j.state == 'sending')) TextButton(onPressed: () => _transmit(j), child: Text(t('Resume'))),
              if (!j.running && j.state == 'restart') TextButton(onPressed: () => _transmit(j, restart: true), child: Text(t('Restart'))),
              if (!j.running && j.state == 'needs_attention' && j.path.isNotEmpty && j.detail.startsWith("Can't")) TextButton(onPressed: () => _transmit(j), child: Text(t('Send again'))),
              if ((j.running && j.path.isNotEmpty) || const {'awaiting_approval', 'queued', 'on_hold_payment', 'paused', 'restart'}.contains(j.state)) TextButton(onPressed: _stop.contains(j.id) ? null : () => _cancel(j), child: Text(_stop.contains(j.id) ? t('Cancelling…') : t('Cancel'))),
              if (!j.running && (lanStateFinal(j.state) || const {'sending', 'paused', 'restart'}.contains(j.state))) TextButton(onPressed: () => _forget(j), child: Text(t('Remove'))),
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
