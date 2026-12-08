import 'dart:async';

import 'package:flutter/foundation.dart';

import 'api.dart';
import 'local_store.dart';

/// One location reading from the phone.
class Fix {
  const Fix({required this.lat, required this.lng, required this.accuracy, required this.takenAt});
  final double lat, lng, accuracy;
  final DateTime takenAt;
}

/// The phone's location service (Geolocator in the app, a stub in tests).
abstract class FixSource {
  /// Why location cannot be used, in words, or null when it can (asks for permission if needed).
  Future<String?> problem();

  /// Readings while on duty; on Android they continue with the screen off behind a visible notification.
  Stream<Fix> watch();
}

/// Opens `open(false)`; if it fails in a way `useSecond` accepts, carries on
/// with `open(true)`. Cancelling the result cancels whichever is running.
Stream<T> withFallback<T>(Stream<T> Function(bool second) open, Future<bool> Function(Object error) useSecond) {
  late final StreamController<T> out;
  StreamSubscription<T>? running;
  var cancelled = false;
  void listen(bool second) {
    running = open(second).listen(
      out.add,
      onError: (Object e, StackTrace s) async {
        if (!second && await useSecond(e)) {
          await running?.cancel();
          if (!cancelled) listen(true);
        } else if (!cancelled) {
          out.addError(e, s);
        }
      },
    );
  }

  out = StreamController<T>(
    onListen: () => listen(false),
    onCancel: () {
      cancelled = true;
      return running?.cancel();
    },
  );
  return out.stream;
}

/// A salesman's duty on this phone. Readings are kept on the phone first and
/// handed to MAVIN.pk in order, so a lost connection delays them but loses
/// none; the server ignores any it already has and judges "standing still".
class DutyTracker extends ChangeNotifier {
  DutyTracker({required this.api, required this.store, required this.source, DateTime Function()? clock, this.every = const Duration(seconds: 30)}) : _now = clock ?? DateTime.now;

  final Api api;
  final LocalStore store;
  final FixSource source;
  final DateTime Function() _now;
  final Duration every;

  bool onDuty = false;
  String? problem;
  DateTime? lastSentAt;
  int get waiting => _points.length;

  final List<Map<String, dynamic>> _points = [];
  bool _stopPending = false;
  bool _loaded = false;
  StreamSubscription<Fix>? _watch;
  Timer? _timer;
  Future<void>? _sending;

  /// Keeps at most about two days of readings when there is no connection for long.
  static const _keep = 5000;

  Future<void> _load() async {
    if (_loaded) return;
    _loaded = true;
    final k = await store.read('duty');
    if (k == null) return;
    onDuty = k['onDuty'] == true;
    _stopPending = k['stopPending'] == true;
    _points.addAll([for (final p in (k['points'] as List? ?? const [])) Map<String, dynamic>.from(p as Map)]);
  }

  Future<void> _save() => store.write('duty', {'onDuty': onDuty, 'stopPending': _stopPending, 'points': _points});

  /// After the app was closed: carry on if the salesman never went off duty.
  Future<void> restore() async {
    await _load();
    if (onDuty && _watch == null) await _listen();
    await send();
    notifyListeners();
  }

  /// Explicitly by the salesman. Needs the connection once, to open the session on MAVIN.pk.
  Future<void> start() async {
    await _load();
    problem = await source.problem();
    if (problem != null) return notifyListeners();
    try {
      // An earlier duty not yet closed on the server is finished first.
      await send();
      await api.post('/api/app/dist/', {'action': 'start'});
    } on ApiException catch (e) {
      problem = e.message;
      return notifyListeners();
    }
    onDuty = true;
    _stopPending = false;
    await _save();
    await _listen();
    notifyListeners();
  }

  Future<void> stop() async {
    await _load();
    await _quiet();
    onDuty = false;
    _stopPending = true;
    problem = null;
    await _save();
    notifyListeners();
    await send();
  }

  /// Signing out: no further readings; what is waiting stays for this login.
  Future<void> signingOut() async {
    if (onDuty) await stop();
    await _quiet();
  }

  Future<void> _listen() async {
    problem = await source.problem();
    if (problem != null) return;
    _watch = source.watch().listen(
      (f) async {
        _points.add({'lat': f.lat, 'lng': f.lng, 'accuracy': f.accuracy, 'deviceAt': f.takenAt.toUtc().toIso8601String()});
        if (_points.length > _keep) _points.removeRange(0, _points.length - _keep);
        await _save();
        await send();
      },
      onError: (Object e) {
        debugPrint('Duty location stopped: $e');
        problem = 'Location stopped: check that location is on and still allowed.';
        _quiet();
        notifyListeners();
      },
    );
    _timer = Timer.periodic(every, (_) => send());
  }

  Future<void> _quiet() async {
    _timer?.cancel();
    _timer = null;
    final w = _watch;
    _watch = null;
    await w?.cancel();
  }

  Future<void> send() => _sending ??= _send().whenComplete(() => _sending = null);

  Future<void> _send() async {
    try {
      while (_points.isNotEmpty) {
        final batch = _points.take(200).toList();
        final now = _now().toUtc();
        await api.post('/api/app/dist/', {
          'action': 'points',
          // Age on this phone's own clock: the server places each reading on its clock.
          'points': [for (final p in batch) {...p, 'ageSeconds': now.difference(DateTime.parse('${p['deviceAt']}')).inSeconds}],
        });
        _points.removeRange(0, batch.length);
        lastSentAt = _now();
        await _save();
        notifyListeners();
      }
      if (_stopPending) {
        await api.post('/api/app/dist/', {'action': 'stop'});
        _stopPending = false;
        await _save();
      }
    } on ApiException catch (e) {
      // The server says the session is over (closed elsewhere): these readings belong to no duty.
      if (e.status == 409) {
        _points.clear();
        _stopPending = false;
        if (onDuty) {
          onDuty = false;
          problem = e.message;
          await _quiet();
        }
        await _save();
      }
      // Otherwise offline or a fault: kept, tried again.
    }
    notifyListeners();
  }

  @override
  void dispose() {
    _quiet();
    super.dispose();
  }
}
