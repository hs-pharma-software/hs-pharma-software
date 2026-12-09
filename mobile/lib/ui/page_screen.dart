import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/api.dart';
import '../core/pages.dart';
import '../core/rest.dart' show maps;
import '../main.dart';
import 'dist_common.dart';
import 'dist_purchase_screen.dart';
import 'dist_sales_screen.dart';
import 'page_form.dart';
import 'rest_common.dart';
import 'theme.dart';

/// A page described by MAVIN.pk: summary figures, a list, and what can be done.
class PageScreen extends StatefulWidget {
  const PageScreen({super.key, required this.page, required this.title, this.params = const {}});
  final String page, title;
  final Map<String, String> params;
  @override
  State<PageScreen> createState() => _PageScreenState();
}

const _tones = {'good': saleGreen, 'warn': lowStock, 'bad': noStock, 'info': purchaseBlue, 'muted': muted};

const _icons = {
  'add': Icons.add_rounded, 'edit': Icons.edit_outlined, 'delete': Icons.delete_outline_rounded, 'money': Icons.payments_outlined,
  'check': Icons.check_circle_outline_rounded, 'close': Icons.cancel_outlined, 'call': Icons.call_outlined, 'map': Icons.map_outlined,
  'print': Icons.description_outlined, 'send': Icons.send_outlined, 'people': Icons.people_outline_rounded, 'box': Icons.inventory_2_outlined,
};

class _PageScreenState extends State<PageScreen> {
  late final Map<String, String> _params = {...widget.params};
  final _search = TextEditingController();
  Map<String, dynamic>? _data;
  ApiException? _failed;
  Timer? _typing, _refresh;
  int _asked = 0;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  @override
  void dispose() {
    _typing?.cancel();
    _refresh?.cancel();
    _search.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    if (!mounted) return;
    // Only the newest request is shown: an older search may answer later.
    final mine = ++_asked;
    try {
      final r = await screenGet(AppScope.read(context).api, widget.page, _params);
      if (!mounted || mine != _asked) return;
      setState(() {
        _data = r;
        _failed = null;
      });
      final every = r['refresh'] as num?;
      if (every != null) {
        _refresh ??= Timer.periodic(Duration(seconds: every.toInt()), (_) {
          final life = WidgetsBinding.instance.lifecycleState;
          if (!mounted || (life != null && life != AppLifecycleState.resumed)) return;
          if (ModalRoute.of(context)?.isCurrent ?? true) _load();
        });
      }
    } on ApiException catch (e) {
      if (mounted && mine == _asked) setState(() => _failed = e);
    }
  }

  void _filter(String key, String value) {
    setState(() => _params[key] = value);
    _load();
  }

  Future<void> _open(Map link) async {
    final page = '${link['page']}';
    final params = {for (final e in (link['params'] as Map? ?? const {}).entries) '${e.key}': '${e.value}'};
    // The same page with other parameters is a list narrowed down, still a page of its own.
    final to = switch (page) {
      'app:dist-purchase' => const DistPurchaseScreen(),
      'app:dist-doc' => DistDocScreen(id: params['id']!),
      _ => PageScreen(page: page, params: params, title: ''),
    };
    await Navigator.push(context, MaterialPageRoute(builder: (_) => to as Widget));
    _load();
  }

  Future<void> _done(Map<String, dynamic> r) async {
    if (!mounted) return;
    final message = r['message'] as String?;
    if (message != null) say(context, message);
    if (r['back'] == true) return Navigator.pop(context);
    final open = r['open'] as Map?;
    if (open != null) return _open(open);
    await _load();
  }

  Future<void> _press(Map<String, dynamic> a) async {
    if (a['call'] != null) {
      await launchUrl(Uri.parse('tel:${a['call']}'));
      return;
    }
    if (a['url'] != null) {
      await launchUrl(Uri.parse('${a['url']}'), mode: LaunchMode.externalApplication);
      return;
    }
    if (a['open'] != null) return _open(a['open'] as Map);
    if (a['fields'] != null) {
      final r = await Navigator.push<Map<String, dynamic>>(context, MaterialPageRoute(builder: (_) => PageForm(page: widget.page, action: a)));
      return r == null ? _load() : _done(r);
    }
    if (a['confirm'] != null && await confirmDo(context, '${a['confirm']}', yes: '${a['label']}') == null) return;
    if (!mounted || _busy) return;
    setState(() => _busy = true);
    final state = AppScope.read(context);
    final send = PageSend(state.localStore, state.api, widget.page, '${a['op']}', (a['args'] as Map?)?.cast<String, dynamic>() ?? const {});
    try {
      final r = await send.send();
      await _done(r);
    } on ApiException catch (e) {
      if (mounted) say(context, e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _actions(List<Map<String, dynamic>> actions) => Wrap(spacing: 8, runSpacing: 4, children: [
        for (final a in actions)
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(minimumSize: const Size(48, 44), foregroundColor: a['danger'] == true ? noStock : null),
            onPressed: _busy ? null : () => _press(a),
            icon: Icon(_icons[a['icon']] ?? Icons.chevron_right_rounded, size: 18),
            label: Text('${a['label']}'),
          ),
      ]);

  Widget _filterChip(Map<String, dynamic> f) {
    final key = '${f['key']}';
    final label = '${f['label']}';
    if (f['type'] == 'switch') {
      return FilterChip(label: Text(label), selected: f['value'] == true, onSelected: (v) => _filter(key, v ? '1' : ''));
    }
    final value = '${f['value'] ?? ''}';
    final shown = switch (f['type']) {
      'choice' => optionLabel(f, value),
      'month' => monthLabel(value),
      _ => value,
    };
    return ActionChip(
      avatar: Icon(f['type'] == 'choice' ? Icons.filter_list_rounded : Icons.calendar_today_outlined, size: 16),
      label: Text('$label: $shown', overflow: TextOverflow.ellipsis),
      onPressed: () async {
        final v = await switch (f['type']) {
          'date' => pickDay(context, value),
          'month' => pickMonth(context, value),
          _ => pickOption(context, f),
        };
        if (v != null && mounted) _filter(key, v);
      },
    );
  }

  Widget _row(Map<String, dynamic> r) {
    final pill = r['pill'] as Map?;
    final actions = maps(r['actions']);
    return DocRow(
      title: '${r['title']}',
      detail: '${r['detail'] ?? ''}',
      amount: '${r['amount'] ?? ''}',
      pill: pill == null ? null : Pill('${pill['text']}', _tones[pill['tone']] ?? muted),
      onTap: r['open'] == null ? null : () => _open(r['open'] as Map),
      footer: actions.isEmpty ? null : Padding(padding: const EdgeInsets.only(top: 8), child: _actions(actions)),
    );
  }

  List<Widget> _section(Map<String, dynamic> s) {
    final figures = maps(s['figures']);
    final rows = maps(s['rows']);
    final actions = maps(s['actions']);
    return [
      if (s['title'] != null) Padding(padding: const EdgeInsets.fromLTRB(4, 8, 4, 8), child: SmallCaps('${s['title']}')),
      if (figures.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: WebCard(
            child: Column(children: [for (final f in figures) FigureRow('${f['label']}', '${f['value']}', strong: f['strong'] == true)]),
          ),
        ),
      if (actions.isNotEmpty) Padding(padding: const EdgeInsets.only(bottom: 8), child: _actions(actions)),
      if (s['note'] != null) Padding(padding: const EdgeInsets.fromLTRB(4, 0, 4, 8), child: Text('${s['note']}', style: const TextStyle(color: muted, fontSize: 12.5))),
      for (final r in rows) _row(r),
      if (s['rows'] != null && rows.isEmpty && s['empty'] != null)
        Padding(padding: const EdgeInsets.symmetric(vertical: 20), child: Text('${s['empty']}', textAlign: TextAlign.center, style: const TextStyle(color: muted))),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    final title = '${data?['title'] ?? widget.title}';
    final filters = maps(data?['filters']);
    final actions = maps(data?['actions']);
    final search = data?['search'] as String?;
    return Scaffold(
      appBar: AppBar(
        title: Text(title),
        bottom: _busy || (data == null && _failed == null) ? const PreferredSize(preferredSize: Size.fromHeight(3), child: LinearProgressIndicator(minHeight: 3)) : null,
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
          padding: EdgeInsets.fromLTRB(12, 12, 12, 24 + MediaQuery.paddingOf(context).bottom),
          children: [
            if (_failed != null)
              DistBanner(_failed!.offline ? Icons.cloud_off_rounded : Icons.error_outline_rounded, _failed!.message, action: 'Try again', onAction: _load),
            if (search != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: TextField(
                  key: const ValueKey('page-search'),
                  controller: _search,
                  textInputAction: TextInputAction.search,
                  decoration: InputDecoration(hintText: search, prefixIcon: const Icon(Icons.search_rounded)),
                  onChanged: (v) {
                    _typing?.cancel();
                    _typing = Timer(const Duration(milliseconds: 400), () => _filter('q', v.trim()));
                  },
                ),
              ),
            if (filters.isNotEmpty) Padding(padding: const EdgeInsets.only(bottom: 8), child: Wrap(spacing: 8, runSpacing: 4, children: [for (final f in filters) _filterChip(f)])),
            if (actions.isNotEmpty) Padding(padding: const EdgeInsets.only(bottom: 10), child: _actions(actions)),
            for (final s in maps(data?['sections'])) ..._section(s),
          ],
        ),
      ),
    );
  }
}
