import 'dart:async';

import 'package:app_links/app_links.dart';
import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'customer.dart';
import 'files.dart';
import 'home.dart';
import 'pdftools.dart';
import 'settings.dart';
import 'shelf.dart';
import 'store.dart';
import 'tools_tab.dart';
import 'words.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final store = Store();
  try {
    language.value = Lang.values.asNameMap()[await store.read('lang')] ?? Lang.en;
    darkMode.value = await store.read('dark') == '1';
  } catch (_) {
    // A phone that can't read its settings still opens, in English and light.
  }
  final api = Api();
  runApp(PrintlyApp(api: api, store: store, shelf: Shelf()));
  unawaited(refreshPrintLogo(api, store));
}

// The logo's colours.
const brand = Color(0xFF007677);
const brandDeep = Color(0xFF005456);
const brandLight = Color(0xFF00898A);
const ink = Color(0xFF2B3040);
const goldGradient = LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFFFFD54F), Color(0xFFE0A100)]);
const brandGradient = LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [brandDeep, brandLight]);

ThemeData appTheme({required bool dark, required bool urdu}) {
  final scheme = ColorScheme.fromSeed(
    seedColor: brand,
    brightness: dark ? Brightness.dark : Brightness.light,
    primary: dark ? const Color(0xFF6FD6D7) : brand,
    onSurface: dark ? const Color(0xFFE9F4F4) : ink,
    surface: dark ? const Color(0xFF172526) : Colors.white,
  );
  final line = dark ? const Color(0xFF2C4243) : const Color(0xFFDCEBEB);
  final field = dark ? const Color(0xFF213435) : const Color(0xFFEDF6F6);
  final face = urdu ? 'Nastaliq' : 'Jakarta';
  RoundedRectangleBorder round(double r) => RoundedRectangleBorder(borderRadius: BorderRadius.circular(r));
  OutlineInputBorder edge(Color c, [double w = 1]) => OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c, width: w));
  return ThemeData(
    colorScheme: scheme,
    useMaterial3: true,
    fontFamily: urdu ? 'Nastaliq' : 'Jakarta',
    // Urdu words inside an English screen still come out in Nastaliq.
    fontFamilyFallback: const ['Nastaliq'],
    scaffoldBackgroundColor: dark ? const Color(0xFF0F1A1B) : const Color(0xFFF6FBFB),
    dividerColor: line,
    appBarTheme: AppBarTheme(
      backgroundColor: scheme.surface,
      foregroundColor: scheme.onSurface,
      surfaceTintColor: Colors.transparent,
      scrolledUnderElevation: 0,
      titleTextStyle: TextStyle(fontFamily: urdu ? 'Nastaliq' : 'Jakarta', fontSize: 19, fontWeight: FontWeight.w800, color: scheme.onSurface),
    ),
    // A soft teal shadow lifts each card off the page, as on the website.
    cardTheme: CardThemeData(
      color: scheme.surface,
      elevation: dark ? 0 : 1.5,
      shadowColor: dark ? Colors.transparent : const Color(0x2E005456),
      surfaceTintColor: Colors.transparent,
      margin: const EdgeInsets.symmetric(vertical: 6),
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18), side: BorderSide(color: line)),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: field,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      border: edge(line),
      enabledBorder: edge(line),
      focusedBorder: edge(scheme.primary, 2),
      errorBorder: edge(const Color(0xFFB42318)),
      focusedErrorBorder: edge(const Color(0xFFB42318), 2),
    ),
    chipTheme: ChipThemeData(shape: const StadiumBorder(), side: BorderSide(color: line), backgroundColor: scheme.surface),
    snackBarTheme: SnackBarThemeData(behavior: SnackBarBehavior.floating, shape: round(14)),
    dialogTheme: DialogThemeData(backgroundColor: scheme.surface, surfaceTintColor: Colors.transparent, shape: round(22)),
    bottomSheetTheme: BottomSheetThemeData(
      backgroundColor: scheme.surface,
      surfaceTintColor: Colors.transparent,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
    ),
    listTileTheme: ListTileThemeData(shape: round(14)),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: scheme.surface,
      surfaceTintColor: Colors.transparent,
      elevation: 8,
      shadowColor: const Color(0x33005456),
      indicatorColor: dark ? const Color(0xFF1F4A4B) : const Color(0xFFD3ECEC),
      labelTextStyle: WidgetStateProperty.resolveWith((s) => TextStyle(fontSize: 12, fontWeight: s.contains(WidgetState.selected) ? FontWeight.w700 : FontWeight.w600)),
    ),
    filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52), textStyle: TextStyle(fontFamily: face, fontWeight: FontWeight.w700, fontSize: 15.5), shape: round(14))),
    outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(minimumSize: const Size(48, 48), side: BorderSide(color: scheme.primary.withValues(alpha: 0.45)), textStyle: TextStyle(fontFamily: face, fontWeight: FontWeight.w700), shape: round(14))),
    textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(minimumSize: const Size(48, 48), textStyle: TextStyle(fontFamily: face, fontWeight: FontWeight.w700))),
  );
}

class PrintlyApp extends StatefulWidget {
  const PrintlyApp({super.key, required this.api, required this.store, required this.shelf});
  final Api api;
  final Store store;
  final Shelf shelf;

  @override
  State<PrintlyApp> createState() => _PrintlyAppState();
}

class _PrintlyAppState extends State<PrintlyApp> {
  final _navigator = GlobalKey<NavigatorState>();
  StreamSubscription<Uri>? _links;

  Api get api => widget.api;
  Store get store => widget.store;
  Shelf get shelf => widget.shelf;

  @override
  void initState() {
    super.initState();
    // A shop's QR code scanned with the phone's own camera opens the app, straight to that shop.
    try {
      final links = AppLinks();
      links.getInitialLink().then(_open, onError: (_) {});
      _links = links.uriLinkStream.listen(_open, onError: (_) {});
    } catch (_) {
      // No link handling here (a test, or an unusual phone): the app still works.
    }
  }

  @override
  void dispose() {
    _links?.cancel();
    super.dispose();
  }

  void _open(Uri? link) {
    if (link == null || link.host != 'printley.mavin.pk') return;
    final slug = shopSlug(link.toString());
    if (slug == null) return;
    // On a cold start the navigator isn't there yet: try again once the first screen is drawn.
    void push() {
      final nav = _navigator.currentState;
      if (nav == null) return;
      nav.push(MaterialPageRoute(builder: (_) => ShopScreen(api: api, store: store, slug: slug)));
    }

    if (_navigator.currentState != null) {
      push();
    } else {
      WidgetsBinding.instance.addPostFrameCallback((_) => push());
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: Listenable.merge([language, darkMode]),
        builder: (context, _) => MaterialApp(
          navigatorKey: _navigator,
          title: 'PrintLey',
          debugShowCheckedModeBanner: false,
          theme: appTheme(dark: darkMode.value, urdu: language.value == Lang.ur),
          builder: (context, child) => Directionality(textDirection: language.value == Lang.ur ? TextDirection.rtl : TextDirection.ltr, child: child!),
          home: Home(api: api, store: store, shelf: shelf),
        ),
      );
}

class Home extends StatefulWidget {
  const Home({super.key, required this.api, required this.store, required this.shelf});
  final Api api;
  final Store store;
  final Shelf shelf;

  @override
  State<Home> createState() => _HomeState();
}

class _HomeState extends State<Home> {
  /// 0 Home, 1 Files, 3 Tools, 4 Settings. 2 is the Print button. My prints is inside Settings.
  int _tab = 0;

  /// Bumped after a print so the open tab reads the new order.
  int _visit = 0;

  Future<void> _go(int tab) async {
    if (tab != 2) {
      setState(() => _tab = tab);
      return;
    }
    await startPrint(context, widget.api, widget.store);
    if (mounted) setState(() => _visit++);
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: Listenable.merge([language, darkMode]),
        builder: (context, _) => Scaffold(
          body: SafeArea(
            bottom: false,
            // Only the open tab is built, so each one reads the phone's latest files and orders.
            child: KeyedSubtree(
              key: ValueKey(_visit),
              child: switch (_tab) {
                1 => FilesTab(api: widget.api, store: widget.store, shelf: widget.shelf),
                3 => ToolsTab(api: widget.api, store: widget.store, shelf: widget.shelf),
                4 => SettingsTab(api: widget.api, store: widget.store, shelf: widget.shelf),
                _ => HomeTab(api: widget.api, store: widget.store, shelf: widget.shelf, onTab: _go),
              },
            ),
          ),
          bottomNavigationBar: NavigationBar(
            selectedIndex: _tab,
            onDestinationSelected: _go,
            destinations: [
              NavigationDestination(icon: const Icon(Icons.home_outlined), selectedIcon: const Icon(Icons.home_rounded), label: t('Home')),
              NavigationDestination(icon: const Icon(Icons.folder_outlined), selectedIcon: const Icon(Icons.folder_rounded), label: t('Files')),
              NavigationDestination(
                icon: Container(
                  width: 52,
                  height: 36,
                  decoration: BoxDecoration(gradient: brandGradient, borderRadius: BorderRadius.circular(18)),
                  child: const Icon(Icons.qr_code_scanner_rounded, color: Colors.white),
                ),
                label: t('Print'),
              ),
              NavigationDestination(icon: const Icon(Icons.apps_outlined), selectedIcon: const Icon(Icons.apps_rounded), label: t('Tools')),
              NavigationDestination(icon: const Icon(Icons.settings_outlined), selectedIcon: const Icon(Icons.settings_rounded), label: t('Settings')),
            ],
          ),
        ),
      );
}

/// An error where the person is looking.
class Problem extends StatelessWidget {
  const Problem(this.text, {super.key});
  final String text;

  @override
  Widget build(BuildContext context) => text.isEmpty
      ? const SizedBox.shrink()
      : Container(
          width: double.infinity,
          margin: const EdgeInsets.only(bottom: 12),
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color: const Color(0xFFFDECEB), borderRadius: BorderRadius.circular(10)),
          child: Text(text, style: const TextStyle(color: Color(0xFFB42318))),
        );
}

/// A soft square with an icon in it, used for lists and tool buttons.
class IconChip extends StatelessWidget {
  const IconChip(this.icon, {super.key, this.size = 44, this.solid = false});
  final IconData icon;
  final double size;

  /// A teal gradient square with a white icon, for the main actions.
  final bool solid;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: solid ? null : scheme.primary.withValues(alpha: 0.12),
        gradient: solid ? brandGradient : null,
        borderRadius: BorderRadius.circular(size * 0.3),
      ),
      child: Icon(icon, color: solid ? Colors.white : scheme.primary, size: size * 0.52),
    );
  }
}

/// A friendly "nothing here" with an icon.
class Nothing extends StatelessWidget {
  const Nothing(this.icon, this.title, this.detail, {super.key});
  final IconData icon;
  final String title;
  final String detail;

  @override
  Widget build(BuildContext context) => Card(
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Column(children: [
            IconChip(icon, size: 56),
            const SizedBox(height: 12),
            Text(title, textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleMedium),
            if (detail.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text(detail, textAlign: TextAlign.center)),
          ]),
        ),
      );
}
