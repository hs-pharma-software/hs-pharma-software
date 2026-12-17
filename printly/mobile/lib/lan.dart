import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';

/// Offline LAN printing: talking straight to a PrintLey Shop computer on the
/// same Wi-Fi. Nothing here touches the internet or PrintLey's servers.
///
/// The computer proves who it is by its certificate: the pairing QR carries the
/// certificate's fingerprint and the phone accepts that certificate and no other.

const lanBeaconPort = 47651;
/// The most one file may weigh over the shop's Wi-Fi: exactly 500,000,000 bytes is accepted, one byte more is not.
/// Cloud and WhatsApp files have their own limits.
const lanMaxBytes = 500000000;

/// What a computer running an older PrintLey Shop (before 0.3.16) takes, in one piece.
const lanLegacyMaxBytes = 300 * 1024 * 1024;

/// The size of each piece sent to the computer. Only one piece is ever in memory.
const lanPiece = 2 * 1024 * 1024;

/// A computer this phone is paired with.
class Station {
  Station({required this.id, required this.name, required this.fingerprint, required this.deviceId, required this.secret, required this.hosts, this.port = 47650});
  final String id;
  String name;
  final String fingerprint;
  final String deviceId;
  final String secret;

  /// Addresses that worked or were in the QR, newest first.
  List<String> hosts;
  int port;

  Map<String, dynamic> toJson() => {'id': id, 'name': name, 'fp': fingerprint, 'device': deviceId, 'secret': secret, 'hosts': hosts, 'port': port};
  factory Station.fromJson(Map<String, dynamic> j) => Station(
        id: j['id'] as String,
        name: j['name'] as String,
        fingerprint: j['fp'] as String,
        deviceId: j['device'] as String,
        secret: j['secret'] as String,
        hosts: (j['hosts'] as List).cast<String>(),
        port: (j['port'] as num?)?.toInt() ?? 47650,
      );
}

/// What a scanned pairing QR holds.
class PairingCode {
  PairingCode({required this.stationId, required this.name, required this.fingerprint, required this.hosts, required this.port, required this.token, required this.expires});
  final String stationId, name, fingerprint, token;
  final List<String> hosts;
  final int port;
  final DateTime expires;

  /// Null when the text isn't a PrintLey pairing code.
  static PairingCode? parse(String text) {
    final uri = Uri.tryParse(text.trim());
    if (uri == null || uri.scheme != 'printleylan' || uri.host != 'pair') return null;
    try {
      final data = jsonDecode(utf8.decode(base64Url.decode(base64Url.normalize(uri.queryParameters['d'] ?? '')))) as Map<String, dynamic>;
      final fp = data['fp'] as String;
      if (data['v'] != 1 || !RegExp(r'^[0-9a-f]{64}$').hasMatch(fp)) return null;
      final hosts = (data['h'] as List).cast<String>().where(isLocalAddress).toList();
      return PairingCode(
        stationId: data['id'] as String,
        name: data['n'] as String,
        fingerprint: fp,
        hosts: hosts,
        port: (data['p'] as num).toInt(),
        token: data['t'] as String,
        expires: DateTime.fromMillisecondsSinceEpoch((data['e'] as num).toInt()),
      );
    } catch (_) {
      return null;
    }
  }
}

/// Only addresses on a home or shop network are ever contacted.
bool isLocalAddress(String ip) {
  final p = ip.split('.').map(int.tryParse).toList();
  if (p.length != 4 || p.any((n) => n == null || n < 0 || n > 255)) return false;
  return p[0] == 10 || (p[0] == 172 && p[1]! >= 16 && p[1]! <= 31) || (p[0] == 192 && p[1] == 168) || (p[0] == 169 && p[1] == 254);
}

class LanError implements Exception {
  LanError(this.message, {this.status = 0, this.unreachable = false, this.data = const {}});
  final String message;
  final int status;

  /// What the computer answered, for example the place it wants the next piece from.
  final Map<String, dynamic> data;

  /// The computer couldn't be reached at all, so it is worth trying again.
  final bool unreachable;
  @override
  String toString() => message;
}

/// What the computer says about a job, in the words the customer sees.
String lanStateLabel(String state) => switch (state) {
      'receiving' || 'sending' => 'Sending',
      'paused' => 'Paused',
      'restart' => 'Needs restart',
      'queued' => 'Queued on Desktop',
      'awaiting_approval' => 'Awaiting Approval',
      'on_hold_payment' => 'Awaiting Approval',
      'submitting' || 'sent' => 'Sent to Printer',
      'printed' => 'Printed',
      'needs_attention' => 'Needs Attention',
      'cancelled' => 'Cancelled',
      'rejected' => 'Rejected',
      _ => 'Needs Attention',
    };

bool lanStateFinal(String state) => const {'printed', 'cancelled', 'rejected'}.contains(state);

/// A random job number the computer can recognise if the same one comes twice.
String newJobId([Random? random]) {
  final r = random ?? Random.secure();
  final b = List<int>.generate(16, (_) => r.nextInt(256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  final h = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-${h.substring(16, 20)}-${h.substring(20)}';
}

/// A connection that trusts one certificate only.
HttpClient pinnedClient(String fingerprint) {
  final client = HttpClient(context: SecurityContext(withTrustedRoots: false));
  client.badCertificateCallback = (cert, host, port) => sha256.convert(cert.der).toString() == fingerprint;
  client.connectionTimeout = const Duration(seconds: 4);
  client.idleTimeout = const Duration(seconds: 5);
  return client;
}

/// One conversation with a computer.
class LanLink {
  LanLink({required this.host, required this.port, required this.fingerprint});
  final String host;
  final int port;
  final String fingerprint;

  /// 2 when the computer takes files in resumable pieces (Shop 0.3.16 and newer), otherwise 1.
  int version = 1;

  Future<Map<String, dynamic>> _call(String method, String path, {Map<String, String> headers = const {}, Object? json, Uint8List? bytes, Duration timeout = const Duration(seconds: 15), HttpClient? shared, String binaryType = 'application/pdf'}) async {
    final client = shared ?? pinnedClient(fingerprint);
    try {
      final request = await client.openUrl(method, Uri(scheme: 'https', host: host, port: port, path: path.split('?').first, query: path.contains('?') ? path.split('?').skip(1).join('?') : null)).timeout(const Duration(seconds: 6));
      headers.forEach(request.headers.set);
      if (json != null) {
        final body = utf8.encode(jsonEncode(json));
        request.headers.contentType = ContentType.json;
        request.contentLength = body.length;
        request.add(body);
      } else if (bytes != null) {
        request.headers.contentType = ContentType.parse(binaryType);
        request.contentLength = bytes.length;
        // In pieces, so a slow Wi-Fi shows progress and a cut shows at once.
        for (var i = 0; i < bytes.length; i += 64 * 1024) {
          request.add(Uint8List.sublistView(bytes, i, min(i + 64 * 1024, bytes.length)));
        }
      }
      final response = await request.close().timeout(timeout);
      final text = await utf8.decodeStream(response).timeout(timeout);
      Map<String, dynamic> data = {};
      try {
        data = jsonDecode(text) as Map<String, dynamic>;
      } catch (_) {}
      if (response.statusCode >= 400) throw LanError(data['error']?.toString() ?? 'The computer refused this (${response.statusCode}).', status: response.statusCode, data: data);
      return data;
    } on LanError {
      rethrow;
    } on HandshakeException {
      throw LanError("This isn't the computer you paired with. Pair again from its screen.", unreachable: false);
    } catch (_) {
      throw LanError("Can't reach the computer on this Wi-Fi.", unreachable: true);
    } finally {
      if (shared == null) client.close(force: true);
    }
  }

  Future<Map<String, dynamic>> hello() async {
    final r = await _call('GET', '/v1/hello');
    version = (r['v'] as num?)?.toInt() ?? 1;
    return r;
  }

  Future<Map<String, dynamic>> pair(String token, String deviceId, String deviceName) => _call('POST', '/v1/pair', json: {'token': token, 'deviceId': deviceId, 'deviceName': deviceName});

  Future<Map<String, dynamic>> send(Station s, String jobId, Uint8List pdf, String name, Map<String, String> options) {
    final query = Uri(queryParameters: {'name': name, ...options}).query;
    return _call('PUT', '/v1/jobs/$jobId?$query', headers: {'authorization': 'Device ${s.deviceId}.${s.secret}', 'x-sha256': sha256.convert(pdf).toString()}, bytes: pdf, timeout: const Duration(minutes: 3));
  }

  Map<String, String> _auth(Station s) => {'authorization': 'Device ${s.deviceId}.${s.secret}'};

  /// Tells the computer about a file before its pieces come. Returns where to start, or the job when it already has the whole file.
  Future<Map<String, dynamic>> beginUpload(Station s, String id, int size, String sha, String name, Map<String, String> options, HttpClient client) =>
      _call('POST', '/v1/uploads/$id', headers: _auth(s), json: {'size': size, 'sha256': sha, 'name': name, 'options': options}, shared: client);

  /// Where the computer says it has got to. A 404 means it no longer has the part it received.
  Future<Map<String, dynamic>?> uploadPlace(Station s, String id, HttpClient client) async {
    try {
      return await _call('GET', '/v1/uploads/$id', headers: _auth(s), shared: client);
    } on LanError catch (e) {
      if (e.status == 404) return null;
      rethrow;
    }
  }

  Future<Map<String, dynamic>> sendPiece(Station s, String id, int offset, Uint8List piece, HttpClient client) =>
      _call('PATCH', '/v1/uploads/$id', headers: {..._auth(s), 'x-offset': '$offset'}, bytes: piece, binaryType: 'application/octet-stream', timeout: const Duration(seconds: 60), shared: client);

  /// The computer checks the whole file (a few seconds for a big one), then makes the one queue entry.
  Future<Map<String, dynamic>> finishUpload(Station s, String id, HttpClient client) =>
      _call('POST', '/v1/uploads/$id/complete', headers: _auth(s), json: const {}, timeout: const Duration(minutes: 3), shared: client);

  Future<void> dropUpload(Station s, String id) async {
    try {
      await _call('DELETE', '/v1/uploads/$id', headers: _auth(s));
    } on LanError {
      // The computer removes forgotten partial files by itself.
    }
  }

  Future<Map<String, dynamic>> status(Station s, String jobId) => _call('GET', '/v1/jobs/$jobId', headers: {'authorization': 'Device ${s.deviceId}.${s.secret}'});
  Future<Map<String, dynamic>> cancel(Station s, String jobId) => _call('POST', '/v1/jobs/$jobId/cancel', headers: {'authorization': 'Device ${s.deviceId}.${s.secret}'}, json: const {});
}

/// Listens for the computers' "I'm here" broadcasts, for a few seconds.
Future<Map<String, String>> discoverStations({Duration listenFor = const Duration(seconds: 5), int port = lanBeaconPort}) async {
  final found = <String, String>{};
  RawDatagramSocket? socket;
  try {
    socket = await RawDatagramSocket.bind(InternetAddress.anyIPv4, port, reuseAddress: true);
    final done = Completer<void>();
    socket.listen((event) {
      if (event != RawSocketEvent.read) return;
      final d = socket!.receive();
      if (d == null || !isLocalAddress(d.address.address)) return;
      try {
        final m = jsonDecode(utf8.decode(d.data)) as Map<String, dynamic>;
        if (m['t'] == 'printley-lan' && m['id'] is String) found[m['id'] as String] = d.address.address;
      } catch (_) {}
    }, onDone: () => done.complete());
    await Future.any([done.future, Future<void>.delayed(listenFor)]);
  } catch (_) {
    // Some networks forbid listening; the saved and typed addresses still work.
  } finally {
    socket?.close();
  }
  return found;
}

/// Finds a working address for a paired computer: the one that worked last, a
/// broadcast heard just now, then the other saved ones. Every candidate must show
/// the pinned certificate, so a stranger at the same address is never trusted.
Future<LanLink> connectTo(Station s, {Future<Map<String, String>> Function()? discover}) async {
  Future<LanLink?> tryHost(String host) async {
    final link = LanLink(host: host, port: s.port, fingerprint: s.fingerprint);
    try {
      final hi = await link.hello();
      if (hi['id'] != s.id) return null;
      s.hosts = [host, ...s.hosts.where((h) => h != host)];
      return link;
    } on LanError {
      return null;
    }
  }

  for (final h in s.hosts.toList()) {
    final link = await tryHost(h);
    if (link != null) return link;
  }
  final heard = (await (discover ?? discoverStations)())[s.id];
  if (heard != null) {
    final link = await tryHost(heard);
    if (link != null) return link;
  }
  throw LanError("Can't find ${s.name} on this Wi-Fi. Check that both are on the same network, or type its address.", unreachable: true);
}
