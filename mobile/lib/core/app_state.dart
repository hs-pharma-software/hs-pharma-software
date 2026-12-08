import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'api.dart';
import 'dist.dart';
import 'dist_sales.dart';
import 'duty.dart';
import 'fbr.dart';
import 'geo.dart';
import 'local_store.dart';
import 'models.dart';

enum AuthStatus { starting, signedOut, signedIn }

/// The signed-in session, the business's start-up details and the chosen
/// branch. The token is kept in Android's Keystore-backed storage, never in
/// plain files; nothing about the business is kept on disk.
class AppState extends ChangeNotifier {
  AppState({Api? api, FlutterSecureStorage? storage, LocalStore Function(String scope)? stores})
      : api = api ?? Api(),
        _storage = storage ?? const FlutterSecureStorage(),
        _stores = stores ?? FileStore.new {
    this.api.onSignedOut = () {
      if (status == AuthStatus.signedIn) signOut(message: 'Your session has ended. Sign in again.');
    };
  }

  final Api api;
  final FlutterSecureStorage _storage;
  final LocalStore Function(String scope) _stores;
  final Map<String, LocalStore> _opened = {};
  final Map<String, PurchaseQueue> _queues = {};

  LocalStore _store(String scope) => _opened.putIfAbsent(scope, () => _stores(scope));

  /// This login's records on this phone, for the branch in use.
  String get _scope => '${boot!.businessId}.${api.branchId ?? 'main'}.${boot!.userId}';
  LocalStore get localStore => _store(_scope);
  PurchaseQueue get purchaseQueue => _queues.putIfAbsent(_scope, () => PurchaseQueue(localStore, api));

  final Map<String, OrderQueue> _orderQueues = {};
  OrderQueue get orderQueue => _orderQueues.putIfAbsent(_scope, () => OrderQueue(localStore, api));

  final Map<String, DutyTracker> _duties = {};

  /// This login's duty on this phone (distributor salesmen). Not per branch: a duty is the person's.
  DutyTracker get duty => _duties.putIfAbsent('${boot!.businessId}.${boot!.userId}', () => DutyTracker(api: api, store: _store('${boot!.businessId}.duty.${boot!.userId}'), source: PhoneFixes()));

  /// Opened without internet from the details kept at the last connection.
  bool startedOffline = false;

  AuthStatus status = AuthStatus.starting;
  Bootstrap? boot;

  /// Shown on the sign-in screen after a forced sign-out.
  String? notice;

  /// The start-up details could not be read (no connection): the app shows a retry screen.
  ApiException? bootError;

  DateTime? _renewedAt;
  Dashboard? _dashboard;
  DateTime? _dashboardAt;

  static const _kToken = 'session_token';
  static const _kBranch = 'branch_id';
  static const _kLastUser = 'last_username';

  /// Filled in on the sign-in screen (the username only, never the password).
  String? lastUsername;

  /// On launch: a saved session is renewed and the business loaded, else the sign-in screen.
  Future<void> start() async {
    final token = await _storage.read(key: _kToken);
    lastUsername = await _storage.read(key: _kLastUser);
    if (token == null) {
      status = AuthStatus.signedOut;
      notifyListeners();
      return;
    }
    api.token = token;
    api.branchId = await _storage.read(key: _kBranch);
    status = AuthStatus.signedIn;
    await loadBootstrap();
    await renewIfDue();
  }

  Future<void> signIn(String username, String password) async {
    final r = await api.post('/api/auth/login/', {'username': username.trim(), 'password': password, 'client': 'android'});
    final token = r['token'] as String?;
    if (token == null) throw ApiException('MAVIN.pk did not start a session. Update the app and try again.');
    api.token = token;
    api.branchId = null;
    await _storage.write(key: _kToken, value: token);
    await _storage.delete(key: _kBranch);
    lastUsername = username.trim();
    await _storage.write(key: _kLastUser, value: lastUsername);
    notice = null;
    _renewedAt = DateTime.now();
    status = AuthStatus.signedIn;
    await loadBootstrap();
  }

  Future<void> loadBootstrap() async {
    bootError = null;
    try {
      final answer = await api.get('/api/app/bootstrap/');
      boot = Bootstrap.fromJson(answer);
      startedOffline = false;
      // The server's choice when ours is no longer allowed.
      if (boot!.activeBranch != null && boot!.activeBranch != api.branchId) api.branchId = boot!.activeBranch;
      await _keep(answer);
    } on ApiException catch (e) {
      if (e.signedOut) return;
      final kept = e.offline && boot == null ? await _kept() : null;
      if (kept != null) {
        boot = Bootstrap.fromJson(kept);
        startedOffline = true;
      } else {
        bootError = e;
      }
    }
    notifyListeners();
  }

  /// The menu and names of the signed-in business, so the app opens without internet. Removed at sign-out.
  Future<void> _keep(Map<String, dynamic> answer) async {
    try {
      await _store('device').write('bootstrap', {'for': api.branchId ?? '', 'answer': answer});
    } catch (_) {
      // Storage not available: the app only loses opening without internet.
    }
  }

  Future<Map<String, dynamic>?> _kept() async {
    try {
      final k = await _store('device').read('bootstrap');
      return k != null && k['for'] == (api.branchId ?? '') ? k['answer'] as Map<String, dynamic> : null;
    } catch (_) {
      return null;
    }
  }

  /// Keeps the sign-in alive: MAVIN.pk gives a fresh token for a session in use (at most hourly).
  Future<void> renewIfDue() async {
    if (status != AuthStatus.signedIn) return;
    if (_renewedAt != null && DateTime.now().difference(_renewedAt!) < const Duration(hours: 1)) return;
    try {
      final r = await api.post('/api/app/session/', const {});
      final fresh = r['token'] as String?;
      if (fresh != null) {
        api.token = fresh;
        await _storage.write(key: _kToken, value: fresh);
      }
      _renewedAt = DateTime.now();
    } on ApiException {
      // Offline: tried again next time the app is opened.
    }
  }

  Future<void> switchBranch(String id) async {
    api.branchId = id;
    await _storage.write(key: _kBranch, value: id);
    _dashboard = null;
    await loadBootstrap();
  }

  /// Home figures, read again after a minute or on pull-down.
  Future<Dashboard> dashboard({bool force = false}) async {
    if (!force && _dashboard != null && _dashboardAt != null && DateTime.now().difference(_dashboardAt!) < const Duration(seconds: 60)) {
      return _dashboard!;
    }
    _dashboard = Dashboard.fromJson(await api.get('/api/app/dashboard/'));
    _dashboardAt = DateTime.now();
    return _dashboard!;
  }

  Future<void> signOut({String? message}) async {
    final hadToken = api.token != null;
    // Signing out ends the duty while the session can still say so.
    for (final d in _duties.values) {
      await d.signingOut();
    }
    _duties.clear();
    if (hadToken && message == null) {
      try {
        await api.post('/api/auth/logout/', const {});
      } on ApiException {
        // Signed out on this phone anyway.
      }
    }
    api.token = null;
    api.branchId = null;
    boot = null;
    _queues.clear();
    _orderQueues.clear();
    startedOffline = false;
    try {
      await _store('device').delete('bootstrap');
    } catch (_) {}
    forgetFbrAvailability();
    _dashboard = null;
    _renewedAt = null;
    await _storage.delete(key: _kToken);
    await _storage.delete(key: _kBranch);
    notice = message;
    status = AuthStatus.signedOut;
    notifyListeners();
  }
}
