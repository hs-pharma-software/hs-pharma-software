import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

/// A release build talks to the live site; any other build to the development
/// server on this computer, as seen from the emulator. Another address can be
/// set when building: --dart-define=PRINTLY_URL=https://your-domain
const serverUrl = String.fromEnvironment(
  'PRINTLY_URL',
  defaultValue: bool.fromEnvironment('dart.vm.product') ? 'https://printley.mavin.pk' : 'http://10.0.2.2:3100',
);

class ApiError implements Exception {
  ApiError(this.message, this.code, this.status);
  final String message;
  final String code;
  final int status;
  @override
  String toString() => message;
}

/// The same API the website uses.
class Api {
  /// What one file can weigh. The same number the server and its web front door allow.
  static const maxUploadBytes = 50 * 1024 * 1024;

  /// A PDF may be bigger: the server writes it straight to disk.
  static const maxPdfBytes = 120 * 1024 * 1024;

  Api({http.Client? client, this.base = serverUrl}) : _http = client ?? http.Client();
  final http.Client _http;
  final String base;

  Future<dynamic> call(String path, {Object? body, Uint8List? bytes, Map<String, String> headers = const {}, String? method}) async {
    // The server takes a PDF up to 120 MB and anything else up to 50 MB; a bigger file would only be cut off and look like a lost connection.
    final isPdf = bytes != null && bytes.length > 4 && bytes[0] == 0x25 && bytes[1] == 0x50 && bytes[2] == 0x44 && bytes[3] == 0x46;
    final most = isPdf ? maxPdfBytes : maxUploadBytes;
    if (bytes != null && bytes.length > most) {
      final mb = (bytes.length / 1048576).toStringAsFixed(0);
      throw ApiError('This file is $mb MB, and PrintLey takes up to ${most ~/ 1048576} MB. Make the PDF smaller (compress it or send fewer pages) and try again.', 'too_big', 413);
    }
    final verb = method ?? (body != null || bytes != null ? 'POST' : 'GET');
    final request = http.Request(verb, Uri.parse('$base/api$path'))..headers.addAll(headers);
    if (body != null) {
      request.headers['content-type'] = 'application/json';
      request.body = jsonEncode(body);
    } else if (bytes != null) {
      request.bodyBytes = bytes;
    }
    final http.Response response;
    try {
      response = await http.Response.fromStream(await _http.send(request).timeout(const Duration(seconds: 60)));
    } catch (_) {
      throw ApiError("Can't reach PrintLey. Check your internet connection.", 'offline', 0);
    }
    dynamic data;
    try {
      data = jsonDecode(utf8.decode(response.bodyBytes));
    } catch (_) {
      data = null;
    }
    if (response.statusCode != 200) {
      final map = data is Map ? data : const {};
      throw ApiError(map['error']?.toString() ?? 'Something went wrong.', map['code']?.toString() ?? 'error', response.statusCode);
    }
    return data;
  }

  /// A picture or file, as bytes.
  Future<Uint8List> download(String path, {Map<String, String> headers = const {}}) async {
    final response = await _http.get(Uri.parse('$base/api$path'), headers: headers).timeout(const Duration(seconds: 60));
    if (response.statusCode != 200) throw ApiError('Something went wrong.', 'error', response.statusCode);
    return response.bodyBytes;
  }
}

String rupees(num paisa) => 'Rs ${(paisa / 100).toStringAsFixed(paisa % 100 == 0 ? 0 : 2)}';

/// The shop's address inside a scanned QR or a typed code. Only the last part
/// of a /p/ link is used: the app always talks to its own server.
String? shopSlug(String text) {
  final value = text.trim();
  final link = RegExp(r'/p/([a-z0-9-]{2,60})/?(?:\?.*)?$').firstMatch(value);
  if (link != null) return link.group(1);
  return RegExp(r'^[a-z0-9-]{2,60}$').hasMatch(value.toLowerCase()) ? value.toLowerCase() : null;
}
