import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import 'screens/home_screen.dart';
import 'screens/login_screen.dart';
import 'state/library.dart';
import 'state/session.dart';

final navigatorKey = GlobalKey<NavigatorState>();

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  final session = Session()..load();
  // If the session ends while a detail screen is open, go back to the root (login) screen.
  session.addListener(() {
    if (session.ready && !session.signedIn) {
      navigatorKey.currentState?.popUntil((route) => route.isFirst);
    }
  });
  runApp(LinkvaultApp(session: session));
}

const seedColor = Color(0xFF4F46E5);

class LinkvaultApp extends StatelessWidget {
  const LinkvaultApp({super.key, required this.session});

  final Session session;

  @override
  Widget build(BuildContext context) {
    return MultiProvider(
      providers: [
        ChangeNotifierProvider<Session>.value(value: session),
        ChangeNotifierProvider<Library>(create: (_) => Library(session)),
      ],
      child: MaterialApp(
        navigatorKey: navigatorKey,
        title: 'Linkvault',
        debugShowCheckedModeBanner: false,
        theme: ThemeData(colorSchemeSeed: seedColor, brightness: Brightness.light, useMaterial3: true),
        darkTheme: ThemeData(colorSchemeSeed: seedColor, brightness: Brightness.dark, useMaterial3: true),
        home: const _Root(),
      ),
    );
  }
}

class _Root extends StatelessWidget {
  const _Root();

  @override
  Widget build(BuildContext context) {
    final session = context.watch<Session>();
    if (!session.ready) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    // Keyed by user so all screen state resets on sign-out / account switch.
    return session.signedIn
        ? HomeScreen(key: ValueKey(session.user!.id))
        : const LoginScreen();
  }
}
