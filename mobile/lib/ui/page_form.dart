import 'package:geolocator/geolocator.dart';
import 'package:material_ui/material_ui.dart';

import '../core/api.dart';
import '../core/pages.dart';
import '../core/rest.dart' show maps;
import '../main.dart';
import 'dist_common.dart';
import 'form_bits.dart';
import 'rest_common.dart';
import 'theme.dart';

/// Where the phone is now. Replaced in tests.
Future<Map<String, dynamic>> Function() phoneLocation = _phoneLocation;

Future<Map<String, dynamic>> _phoneLocation() async {
  var allowed = await Geolocator.checkPermission();
  if (allowed == LocationPermission.denied) allowed = await Geolocator.requestPermission();
  if (allowed == LocationPermission.denied || allowed == LocationPermission.deniedForever) throw 'Location was not allowed for MAVIN Business.';
  Future<Position> read(bool androidOnly) => Geolocator.getCurrentPosition(
        locationSettings: AndroidSettings(accuracy: LocationAccuracy.high, timeLimit: const Duration(seconds: 30), forceLocationManager: androidOnly),
      );
  try {
    final p = await read(false).onError<LocationServiceDisabledException>((_, _) => read(true));
    return {'lat': p.latitude, 'lng': p.longitude, 'accuracy': p.accuracy, 'source': 'device'};
  } catch (_) {
    throw 'The location could not be read. Turn location on and try again.';
  }
}

/// A value as typed text: 10.0 is "10".
String fieldText(Object? v) => v == null ? '' : (v is double && v == v.roundToDouble() ? '${v.toInt()}' : '$v');

String _two(int n) => '$n'.padLeft(2, '0');
String ymd(DateTime d) => '${d.year}-${_two(d.month)}-${_two(d.day)}';

const _months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/// "2026-12" as "December 2026".
String monthLabel(String m) {
  final month = int.tryParse(m.length >= 7 ? m.substring(5, 7) : '');
  return month == null || month < 1 || month > 12 ? m : '${_months[month - 1]} ${m.substring(0, 4)}';
}

Future<String?> pickDay(BuildContext context, String value) async {
  final now = DateTime.now();
  final d = await showDatePicker(context: context, initialDate: DateTime.tryParse(value) ?? now, firstDate: DateTime(2000), lastDate: DateTime(now.year + 20));
  return d == null ? null : ymd(d);
}

Future<String?> pickMonth(BuildContext context, String value) {
  final now = DateTime.now();
  final start = DateTime.tryParse('$value-01') ?? now;
  var year = start.year;
  return showDialog<String>(
    context: context,
    builder: (context) => StatefulBuilder(
      builder: (context, set) => AlertDialog(
        title: Row(children: [
          IconButton(tooltip: 'Earlier year', onPressed: () => set(() => year--), icon: const Icon(Icons.chevron_left_rounded)),
          Expanded(child: Text('$year', textAlign: TextAlign.center)),
          IconButton(tooltip: 'Later year', onPressed: () => set(() => year++), icon: const Icon(Icons.chevron_right_rounded)),
        ]),
        content: SingleChildScrollView(
          child: Wrap(spacing: 8, runSpacing: 8, alignment: WrapAlignment.center, children: [
            for (var i = 0; i < 12; i++)
              ChoiceChip(label: Text(_months[i].substring(0, 3)), selected: '$year-${_two(i + 1)}' == value, onSelected: (_) => Navigator.pop(context, '$year-${_two(i + 1)}')),
          ]),
        ),
      ),
    ),
  );
}

/// Choose one of a field's options: a searchable list.
Future<String?> pickOption(BuildContext context, Map<String, dynamic> field) async {
  final o = await pickFrom<Map<String, dynamic>>(context, '${field['label']}', maps(field['options']), (x) => '${x['label']}', (x) => '${x['detail'] ?? ''}');
  return o == null ? null : '${o['value']}';
}

String optionLabel(Map<String, dynamic> field, String value) {
  for (final o in maps(field['options'])) {
    if ('${o['value']}' == value) return '${o['label']}';
  }
  return '';
}

/// The form of an action. Pops with the server's answer.
class PageForm extends StatefulWidget {
  const PageForm({super.key, required this.page, required this.action});
  final String page;
  final Map<String, dynamic> action;
  @override
  State<PageForm> createState() => _PageFormState();
}

class _PageFormState extends State<PageForm> {
  late final _state = AppScope.read(context);
  late final _fields = maps(widget.action['fields']);
  late final _send = PageSend(_state.localStore, _state.api, widget.page, '${widget.action['op']}', (widget.action['args'] as Map?)?.cast<String, dynamic>() ?? const {});
  final Map<String, Object?> _values = {};
  final Map<String, String> _errors = {};
  bool _locked = false;
  bool _busy = false;
  String? _error;
  String? _locating;
  int _version = 0;

  @override
  void initState() {
    super.initState();
    for (final f in _fields) {
      final v = f['value'];
      _values['${f['key']}'] = switch (f['type']) {
        'switch' => v == true,
        'multi' => [for (final x in (v as List? ?? const [])) '$x'],
        'location' => null,
        'rows' => [
            for (final line in maps(v))
              <String, Object?>{for (final c in maps(f['columns'])) '${c['key']}': fieldText(line['${c['key']}'])},
          ],
        _ => fieldText(v),
      };
    }
    _send.unfinished().then((kept) {
      if (kept == null || !mounted) return;
      setState(() {
        _locked = true;
        _values.addAll(kept);
        _version++;
      });
    });
  }

  void _set(Map<String, Object?> into, String key, Object? v) => setState(() {
        into[key] = v;
        _errors.remove(key);
      });

  Future<void> _save() async {
    if (!_locked) {
      final missing = {
        for (final f in _fields)
          if (f['required'] == true && '${_values['${f['key']}'] ?? ''}'.trim().isEmpty) '${f['key']}': 'Enter the ${'${f['label']}'.toLowerCase()}.',
      };
      if (missing.isNotEmpty) {
        return setState(() {
          _errors
            ..clear()
            ..addAll(missing);
          _error = missing.values.first;
        });
      }
      final ask = widget.action['confirm'];
      if (ask != null && await confirmDo(context, '$ask', yes: '${widget.action['label']}') == null) return;
      if (!mounted) return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = await _send.send({
        for (final e in _values.entries)
          if (e.value != null) e.key: e.value,
      });
      if (mounted) Navigator.pop(context, r);
    } on ApiException catch (e) {
      final kept = await _send.unfinished();
      if (!mounted) return;
      setState(() {
        _busy = false;
        _locked = kept != null;
        _error = e.message;
      });
    }
  }

  Future<void> _locate(String key) async {
    setState(() {
      _locating = key;
      _error = null;
    });
    try {
      final at = await phoneLocation();
      if (mounted) _set(_values, key, at);
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _locating = null);
    }
  }

  Widget _tap(String key, String label, String shown, VoidCallback? onTap, {IconData icon = Icons.arrow_drop_down_rounded, VoidCallback? onClear}) => InkWell(
        onTap: onTap,
        child: InputDecorator(
          isEmpty: shown.isEmpty,
          decoration: InputDecoration(
            labelText: label,
            errorText: _errors[key],
            enabled: onTap != null,
            suffixIcon: onClear != null && shown.isNotEmpty ? IconButton(tooltip: 'Clear $label', onPressed: onClear, icon: const Icon(Icons.close_rounded)) : Icon(icon),
          ),
          child: shown.isEmpty ? null : Text(shown, maxLines: 2, overflow: TextOverflow.ellipsis),
        ),
      );

  /// A field of the form, or of one line of a list: [values] holds what is typed.
  Widget _lines(Map<String, dynamic> f, List lines, bool on) {
    final key = '${f['key']}';
    final columns = maps(f['columns']);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('${f['label']}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
      if (f['help'] != null) Text('${f['help']}', style: const TextStyle(color: muted, fontSize: 12.5)),
      const SizedBox(height: 8),
      for (var i = 0; i < lines.length; i++)
        Padding(
          // By the line itself, so removing one does not move what was typed to another.
          key: ObjectKey(lines[i]),
          padding: const EdgeInsets.only(bottom: 8),
          child: WebCard(
            padding: const EdgeInsets.fromLTRB(12, 4, 12, 12),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Row(children: [
                Expanded(child: Text('Line ${i + 1}', style: const TextStyle(color: muted, fontSize: 12.5))),
                IconButton(tooltip: 'Remove line ${i + 1}', onPressed: on ? () => _set(_values, key, [...lines]..removeAt(i)) : null, icon: const Icon(Icons.delete_outline_rounded)),
              ]),
              for (final c in columns) Padding(padding: const EdgeInsets.only(bottom: 8), child: _field(c, (lines[i] as Map).cast<String, Object?>())),
            ]),
          ),
        ),
      OutlinedButton.icon(
        onPressed: on ? () => _set(_values, key, [...lines, <String, Object?>{for (final c in columns) '${c['key']}': fieldText(c['value'])}]) : null,
        icon: const Icon(Icons.add_rounded),
        label: Text('Add to ${'${f['label']}'.toLowerCase()}'),
      ),
    ]);
  }

  Widget _field(Map<String, dynamic> f, Map<String, Object?> values) {
    final key = '${f['key']}';
    final label = '${f['label']}${f['required'] == true ? ' *' : ''}';
    final type = '${f['type']}';
    final on = !_locked;
    switch (type) {
      case 'switch':
        return SwitchListTile(contentPadding: EdgeInsets.zero, title: Text(label), value: values[key] == true, onChanged: on ? (v) => _set(values, key, v) : null);
      case 'date' || 'month' || 'time':
        final value = '${values[key] ?? ''}';
        return _tap(
          key,
          label,
          type == 'month' ? (value.isEmpty ? '' : monthLabel(value)) : value,
          on
              ? () async {
                  final String? v;
                  if (type == 'date') {
                    v = await pickDay(context, value);
                  } else if (type == 'month') {
                    v = await pickMonth(context, value);
                  } else {
                    final parts = value.split(':');
                    final t = await showTimePicker(context: context, initialTime: parts.length == 2 ? TimeOfDay(hour: int.tryParse(parts[0]) ?? 9, minute: int.tryParse(parts[1]) ?? 0) : TimeOfDay.now());
                    v = t == null ? null : '${_two(t.hour)}:${_two(t.minute)}';
                  }
                  if (v != null && mounted) _set(values, key, v);
                }
              : null,
          icon: type == 'time' ? Icons.schedule_rounded : Icons.calendar_today_outlined,
          onClear: on && f['required'] != true ? () => _set(values, key, '') : null,
        );
      case 'choice':
        return _tap(
          key,
          label,
          optionLabel(f, '${values[key] ?? ''}'),
          on
              ? () async {
                  final v = await pickOption(context, f);
                  if (v != null && mounted) _set(values, key, v);
                }
              : null,
        );
      case 'multi':
        final chosen = (values[key] as List? ?? const []).map((x) => '$x').toList();
        return _tap(
          key,
          label,
          chosen.map((v) => optionLabel(f, v)).join(', '),
          on
              ? () async {
                  final v = await Navigator.push<List<String>>(context, MaterialPageRoute(builder: (_) => _MultiPick(label: '${f['label']}', options: maps(f['options']), chosen: chosen)));
                  if (v != null && mounted) _set(values, key, v);
                }
              : null,
          icon: Icons.checklist_rounded,
        );
      case 'rows':
        return _lines(f, (values[key] as List? ?? const []), on);
      case 'location':
        final at = values[key] as Map?;
        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          OutlinedButton.icon(
            onPressed: on && _locating == null ? () => _locate(key) : null,
            icon: _locating == key ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.my_location_rounded),
            label: Text(_locating == key ? 'Reading location…' : at == null ? 'Capture ${'${f['label']}'.toLowerCase()}' : 'Capture again'),
          ),
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text(
              at == null ? '${f['help'] ?? ''}' : 'Captured ${(at['lat'] as num).toStringAsFixed(5)}, ${(at['lng'] as num).toStringAsFixed(5)} (±${(at['accuracy'] as num?)?.round() ?? 0} m)',
              style: const TextStyle(color: muted, fontSize: 12.5),
            ),
          ),
        ]);
      default:
        return TextFormField(
          key: ValueKey('$key.$_version'),
          initialValue: '${values[key] ?? ''}',
          enabled: on,
          keyboardType: switch (type) {
            'number' => const TextInputType.numberWithOptions(decimal: true),
            'phone' => TextInputType.phone,
            'multiline' => TextInputType.multiline,
            _ => TextInputType.text,
          },
          inputFormatters: type == 'number' ? numberInput : null,
          minLines: type == 'multiline' ? 2 : 1,
          maxLines: type == 'multiline' ? 4 : 1,
          textInputAction: type == 'multiline' ? TextInputAction.newline : TextInputAction.next,
          decoration: InputDecoration(labelText: label, errorText: _errors[key], helperText: f['help'] as String?, helperMaxLines: 3),
          onChanged: (v) {
            values[key] = v;
            if (_errors.containsKey(key)) setState(() => _errors.remove(key));
          },
        );
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text('${widget.action['label']}')),
        body: ListView(
          padding: EdgeInsets.fromLTRB(16, 16, 16, 24 + MediaQuery.paddingOf(context).bottom),
          // Every field stays built, so what was typed is not lost by scrolling.
          children: [
            Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              if (_locked) const DistBanner(Icons.help_outline_rounded, 'This may not have reached MAVIN.pk. Send it again: it cannot be recorded twice.'),
              for (final f in _fields) Padding(padding: const EdgeInsets.only(bottom: 14), child: _field(f, _values)),
              if (_error != null) Padding(padding: const EdgeInsets.only(bottom: 10), child: Text(_error!, style: const TextStyle(color: noStock))),
              GradientButton(label: _locked ? 'Send again' : 'Save', icon: Icons.check_rounded, busy: _busy, expand: true, onPressed: _save),
            ]),
          ],
        ),
      );
}

class _MultiPick extends StatefulWidget {
  const _MultiPick({required this.label, required this.options, required this.chosen});
  final String label;
  final List<Map<String, dynamic>> options;
  final List<String> chosen;
  @override
  State<_MultiPick> createState() => _MultiPickState();
}

class _MultiPickState extends State<_MultiPick> {
  late final _chosen = {...widget.chosen};

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.label), actions: [
          TextButton(onPressed: () => setState(_chosen.clear), child: const Text('Clear')),
        ]),
        body: ListView(children: [
          for (final o in widget.options)
            CheckboxListTile(
              controlAffinity: ListTileControlAffinity.leading,
              title: Text('${o['label']}'),
              value: _chosen.contains('${o['value']}'),
              onChanged: (v) => setState(() => v == true ? _chosen.add('${o['value']}') : _chosen.remove('${o['value']}')),
            ),
        ]),
        bottomNavigationBar: SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: GradientButton(label: 'Done (${_chosen.length})', icon: Icons.check_rounded, expand: true, onPressed: () => Navigator.pop(context, _chosen.toList())),
          ),
        ),
      );
}
