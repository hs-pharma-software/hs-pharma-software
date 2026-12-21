import 'dart:convert';
import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:pdf/pdf.dart';
import 'package:printing/printing.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';

import 'account.dart';
import 'api.dart';
import 'files.dart';
import 'main.dart';
import 'pages.dart';
import 'shelf.dart';
import 'store.dart';
import 'view.dart';
import 'words.dart';

/// The PDF and picture tools of PrintLey Shop, running on the phone. The screens
/// are the same ones the computer app uses, carried inside this app, so they work
/// without the internet and no file leaves the phone.
const pdfTools = <(String, String, IconData)>[
  ('merge', 'Merge PDF', Icons.merge_rounded),
  ('split', 'Split PDF', Icons.call_split_rounded),
  ('organize', 'Organize pages', Icons.swap_vert_rounded),
  ('compress', 'Compress PDF', Icons.compress_rounded),
  ('convert', 'Convert PDF', Icons.swap_horiz_rounded),
  ('ocr', 'OCR PDF', Icons.text_snippet_rounded),
  ('crop', 'Crop PDF', Icons.crop_rounded),
  ('sign', 'Sign PDF', Icons.draw_rounded),
  ('watermark', 'Watermark', Icons.water_drop_rounded),
  ('numbers', 'Page numbers', Icons.format_list_numbered_rounded),
  ('forms', 'PDF forms', Icons.checklist_rounded),
  ('protect', 'Protect PDF', Icons.lock_outline_rounded),
  ('unlock', 'Unlock PDF', Icons.lock_open_rounded),
  ('link', 'PDF from a link', Icons.link_rounded),
  ('html', 'HTML to PDF', Icons.language_rounded),
  ('pictures', 'Enhance pictures', Icons.auto_fix_high_rounded),
  ('compress-jpg', 'Compress JPG', Icons.photo_size_select_small_rounded),
  ('convert-jpg', 'Convert pictures', Icons.image_rounded),
];

/// Whether this phone's customer has paid before. Once the server says so it is
/// remembered for that sign-in, so the tools open without the internet.
Future<bool> isPaidCustomer(Api api, Store store) async {
  final token = await customerToken(store);
  if (token == null) return false;
  if (await store.read('paid') == token) return true;
  final me = await loadMe(api, store);
  // A premium customer (marked by the Super Admin) is treated like a paying one: no PrintLey logo on their prints.
  final paid = me?['paid'] == true || me?['premium'] == true;
  if (paid) await store.write('paid', token);
  return paid;
}

/// Puts the PrintLey logo on the sheets the app lays out, unless the customer is premium or has paid.
Future<void> refreshPrintLogo(Api api, Store store) async {
  try {
    final bytes = (await rootBundle.load('assets/wordmark.png')).buffer.asUint8List();
    printLogo = bytes;
    final token = await customerToken(store);
    if (token == null) return;
    final me = await loadMe(api, store);
    // Online the server decides (so removing premium takes effect); offline the last answer is used.
    final exempt = me != null ? (me['paid'] == true || me['premium'] == true) : await store.read('exempt') == token;
    if (me != null) await store.write('exempt', exempt ? token : '');
    if (exempt) printLogo = null;
  } catch (_) {
    // Without the logo or the server the sheets are made the same, just with the logo (or without it, if it could not load).
  }
}

/// The PDF tools are free for everyone. To make them paid again later, set this to false:
/// the paid-customer check and its "how to unlock" screen below are kept ready.
const pdfToolsFree = true;

/// From the home screen: the tools (free for everyone), or, if they are ever paid, how to get them.
Future<void> openPdfTools(BuildContext context, Api api, Store store, Shelf shelf) async {
  final paid = pdfToolsFree || await isPaidCustomer(api, store);
  // If the tools are ever paid, a campaign level can still open some of them.
  final unlocked = paid ? null : ((await loadMe(api, store))?['unlocked'] as List?)?.map((e) => '$e').toList() ?? const <String>[];
  if (!context.mounted) return;
  final open = paid || (unlocked != null && unlocked.any(pdfTools.map((tool) => tool.$1).contains));
  await Navigator.of(context).push(MaterialPageRoute(builder: (_) => open ? PdfToolsScreen(shelf: shelf, api: api, store: store, unlocked: unlocked) : PdfToolsLocked(api: api, store: store, shelf: shelf)));
}

class PdfToolsLocked extends StatefulWidget {
  const PdfToolsLocked({super.key, required this.api, required this.store, required this.shelf});
  final Api api;
  final Store store;
  final Shelf shelf;

  @override
  State<PdfToolsLocked> createState() => _PdfToolsLockedState();
}

class _PdfToolsLockedState extends State<PdfToolsLocked> {
  bool _checking = false;

  Future<void> _check() async {
    setState(() => _checking = true);
    final paid = await isPaidCustomer(widget.api, widget.store);
    if (!mounted) return;
    setState(() => _checking = false);
    if (paid) {
      await Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => PdfToolsScreen(shelf: widget.shelf, api: widget.api, store: widget.store)));
    } else {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t('No payment found yet. Sign in with the account you paid with.'))));
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(t('PDF tools'))),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          const Center(child: IconChip(Icons.workspace_premium_rounded, size: 72)),
          const SizedBox(height: 16),
          Text(t('Free for our paying customers'), textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
          const SizedBox(height: 8),
          Text(t('Sign in, then pay for any print or add money to your wallet. The tools unlock by themselves.'), textAlign: TextAlign.center),
          const SizedBox(height: 16),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Wrap(spacing: 8, runSpacing: 8, children: [for (final (_, title, icon) in pdfTools) Chip(avatar: Icon(icon, size: 16), label: Text(title))]),
            ),
          ),
          const SizedBox(height: 16),
          FilledButton.icon(
            onPressed: () async {
              await Navigator.of(context).push(MaterialPageRoute(builder: (_) => WalletScreen(api: widget.api, store: widget.store)));
              if (mounted) await _check();
            },
            icon: const Icon(Icons.account_balance_wallet_rounded),
            label: Text(t('Sign in or open wallet')),
          ),
          const SizedBox(height: 8),
          OutlinedButton(onPressed: _checking ? null : _check, child: Text(t('I have paid, check again'))),
        ]),
      );
}

/// Every PDF tool as a tile, three to a row.
class PdfToolTiles extends StatelessWidget {
  const PdfToolTiles({super.key, required this.tools, required this.unlocked, required this.shelf, required this.api, required this.store});
  final List<(String, String, IconData)> tools;
  final List<String>? unlocked;
  final Shelf shelf;
  final Api api;
  final Store store;

  @override
  Widget build(BuildContext context) => LayoutBuilder(builder: (context, box) {
        final width = (box.maxWidth - 16) / 3;
        return Wrap(spacing: 8, children: [
          for (final (id, title, icon) in tools)
            SizedBox(
              width: width,
              child: Card(
                child: InkWell(
                  onTap: unlocked != null && !unlocked!.contains(id)
                      ? () => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t('This tool opens at a higher level. See your progress in Settings.'))))
                      : () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => PdfToolScreen(id: id, title: t(title), shelf: shelf, api: api, store: store))),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 108),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 14),
                      child: Column(children: [
                        IconChip(unlocked != null && !unlocked!.contains(id) ? Icons.lock_outline_rounded : icon),
                        const SizedBox(height: 8),
                        Text(t(title), textAlign: TextAlign.center, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                      ]),
                    ),
                  ),
                ),
              ),
            ),
        ]);
      });
}


class PdfToolsScreen extends StatelessWidget {
  const PdfToolsScreen({super.key, required this.shelf, required this.api, required this.store, this.off = const [], this.unlocked});
  final Shelf shelf;
  final Api api;
  final Store store;

  /// The tools a campaign level has opened; null when every tool is open.
  final List<String>? unlocked;

  /// Tools PrintLey has switched off for this shop. Customers have them all.
  final List<dynamic> off;

  @override
  Widget build(BuildContext context) {
    final tools = [for (final tool in pdfTools) if (!off.contains(tool.$1)) tool];
    return Scaffold(
      appBar: AppBar(title: Text(t('PDF tools'))),
      body: ListView(padding: const EdgeInsets.all(12), children: [
        if (tools.isEmpty) Padding(padding: const EdgeInsets.all(12), child: Text(t('PrintLey has switched these tools off for your shop.'))),
        PdfToolTiles(tools: tools, unlocked: unlocked, shelf: shelf, api: api, store: store),
        Padding(padding: const EdgeInsets.all(12), child: Text(t('Finished files are saved in My files. Everything happens on this phone.'))),
      ]),
    );
  }
}

HttpServer? _server;

/// Serves the tools that came inside the app, to this phone only. A web view
/// can't run them straight from the app's files.
Future<String> _toolsAddress() async {
  if (_server == null) {
    _server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    _server!.listen(_serve);
  }
  return 'http://127.0.0.1:${_server!.port}';
}

Future<void> _serve(HttpRequest request) async {
  var path = request.uri.path;
  // See desktop/scripts/build-tools.cjs: Android would unpack a .gz file.
  if (path.endsWith('.gz')) path = '${path}ip';
  const types = {'html': 'text/html', 'js': 'text/javascript', 'mjs': 'text/javascript', 'css': 'text/css', 'wasm': 'application/wasm'};
  try {
    final data = await rootBundle.load('assets/tools$path');
    final type = types[path.split('.').last] ?? 'application/octet-stream';
    request.response.headers.set(HttpHeaders.contentTypeHeader, type.startsWith('text/') ? '$type; charset=utf-8' : type);
    request.response.add(data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes));
  } catch (_) {
    request.response.statusCode = HttpStatus.notFound;
  }
  await request.response.close();
}

class PdfToolScreen extends StatefulWidget {
  const PdfToolScreen({super.key, required this.id, required this.title, required this.shelf, required this.api, required this.store});
  final String id;
  final String title;
  final Shelf shelf;
  final Api api;
  final Store store;

  @override
  State<PdfToolScreen> createState() => _PdfToolScreenState();
}

class _PdfToolScreenState extends State<PdfToolScreen> {
  WebViewController? _web;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _open();
  }

  Future<void> _open() async {
    final address = await _toolsAddress();
    final web = WebViewController();
    await web.setJavaScriptMode(JavaScriptMode.unrestricted);
    // This view shows our own tools and goes nowhere else.
    await web.setNavigationDelegate(NavigationDelegate(
      onNavigationRequest: (r) => r.url.startsWith('$address/') ? NavigationDecision.navigate : NavigationDecision.prevent,
      onPageFinished: (_) {
        if (mounted) setState(() => _loading = false);
      },
    ));
    await web.addJavaScriptChannel('PrintLeyApp', onMessageReceived: (m) => _message(m.message));
    final platform = web.platform;
    if (platform is AndroidWebViewController) await platform.setOnShowFileSelector(_choose);
    await web.loadRequest(Uri.parse('$address/index.html#${widget.id}'));
    if (mounted) setState(() => _web = web);
  }

  /// The page asked for a file.
  Future<List<String>> _choose(FileSelectorParams params) async {
    final accept = params.acceptTypes.join(',');
    var type = FileType.any;
    List<String>? allowed;
    // OCR takes PDFs and photos alike; Android's picker greys one of them out
    // when asked for both, so it shows everything and the tool checks.
    if (widget.id != 'ocr') {
      if (accept.contains('.pdf')) {
        (type, allowed) = (FileType.custom, ['pdf']);
      } else if (accept.contains('.htm')) {
        (type, allowed) = (FileType.custom, ['html', 'htm']);
      } else if (accept.contains('image/')) {
        type = FileType.image;
      }
    }
    if (params.mode == FileSelectorMode.openMultiple) {
      return [for (final file in await FilePicker.pickFiles(type: type, allowedExtensions: allowed)) file.uri.toString()];
    }
    final file = await FilePicker.pickFile(type: type, allowedExtensions: allowed);
    return file == null ? [] : [file.uri.toString()];
  }

  /// The page asked the app to do something a web page can't.
  Future<void> _message(String message) async {
    final ask = jsonDecode(message) as Map<String, dynamic>;
    Object? answer;
    String? problem;
    try {
      if (ask['method'] == 'save') {
        final file = await widget.shelf.add('${ask['name']}', base64Decode('${ask['data']}'));
        answer = 'My files › ${fileName(file)}';
        if (mounted) {
          final messenger = ScaffoldMessenger.of(context)..clearSnackBars();
          messenger.showSnackBar(SnackBar(content: Text('${t('Saved to My files')}: ${fileName(file)}'), persist: false, action: SnackBarAction(label: t('Share'), onPressed: () => shareFile(file))));
        }
      } else if (ask['method'] == 'htmlToPdf') {
        answer = base64Encode(await _htmlToPdf(ask['url'] as String?, ask['html'] as String?));
      } else if (ask['method'] == 'fetchUrl') {
        answer = await _fetchUrl('${ask['url']}');
      } else if (ask['method'] == 'showFile') {
        await _showFile('${ask['name']}');
        answer = true;
      }
    } catch (_) {
      problem = switch (ask['method']) {
        'save' => 'The file could not be saved. Check the space on the phone.',
        'fetchUrl' => 'That link could not be opened. Check the link and the internet. Pages that need a login cannot be saved.',
        'showFile' => 'That file is not in My files any more.',
        _ => 'That page could not be turned into a PDF. Check the address and the internet.',
      };
    }
    await _web?.runJavaScript('window.plReply(${ask['id']}, ${jsonEncode(answer)}, ${jsonEncode(problem)})');
  }

  /// A link's file or page, fetched by the app because the tool page itself may not reach other sites.
  Future<Map<String, String>> _fetchUrl(String address) async {
    final uri = Uri.parse(address.contains('://') ? address : 'https://$address');
    if (!uri.isScheme('http') && !uri.isScheme('https')) throw const FormatException('not a web address');
    final response = await http.get(uri).timeout(const Duration(seconds: 45));
    if (response.statusCode >= 400) throw const HttpException('not found');
    if (response.bodyBytes.length > 120 * 1024 * 1024) throw const FormatException('too big');
    return {'data': base64Encode(response.bodyBytes), 'type': response.headers['content-type'] ?? ''};
  }

  /// A file a tool has just saved, opened in the app's own viewer (pages, edit, print, share).
  Future<void> _showFile(String name) async {
    final wanted = safeName(name);
    final file = (await widget.shelf.list()).where((f) => fileName(f) == wanted).firstOrNull;
    if (file == null || !mounted) throw const FileSystemException('missing');
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => FileViewScreen(api: widget.api, store: widget.store, shelf: widget.shelf, file: file)));
  }

  Future<List<int>> _htmlToPdf(String? url, String? html) async {
    var page = html;
    String? address;
    if (url != null) {
      final uri = Uri.parse(url.contains('://') ? url : 'https://$url');
      if (!uri.isScheme('http') && !uri.isScheme('https')) throw const FormatException('not a web address');
      address = '$uri';
      final response = await http.get(uri).timeout(const Duration(seconds: 30));
      if (response.statusCode >= 400) throw const HttpException('not found');
      page = response.body;
    }
    // Android's own converter. The package marks it as old, but nothing replaces it.
    // ignore: deprecated_member_use
    return Printing.convertHtml(html: page!, baseUrl: address, format: PdfPageFormat.a4);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.title)),
        // The spinner covers the page until the tool has started.
        body: Stack(children: [
          if (_web != null) WebViewWidget(controller: _web!),
          if (_loading) ColoredBox(color: Theme.of(context).scaffoldBackgroundColor, child: const Center(child: CircularProgressIndicator())),
        ]),
      );
}
