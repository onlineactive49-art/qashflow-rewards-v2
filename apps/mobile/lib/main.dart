import 'package:material_ui/material_ui.dart';
import 'core/i18n.dart';
import 'core/session_store.dart';
import 'screens/auth_screen.dart';
import 'screens/earn_team_tab.dart';
import 'screens/home_tab.dart';
import 'screens/marketplace_tab.dart';
import 'screens/profile_support_tab.dart';
import 'screens/wallet_tab.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  final session = AppSession();
  session.init();
  runApp(QashFlowApp(session: session));
}

class QashFlowApp extends StatelessWidget {
  final AppSession session;
  const QashFlowApp({super.key, required this.session});

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: session,
      builder: (context, _) {
        final s = AppStrings(session.lang);
        return MaterialApp(
          title: 'QashFlow Rewards',
          debugShowCheckedModeBanner: false,
          locale: Locale(session.lang),
          supportedLocales: const [Locale('ar'), Locale('fr'), Locale('en')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          theme: ThemeData(
            useMaterial3: true,
            colorScheme: ColorScheme.fromSeed(
              seedColor: AppColors.trustBlue,
              primary: AppColors.navy,
              secondary: AppColors.trustBlue,
              surface: AppColors.canvas,
            ),
            scaffoldBackgroundColor: AppColors.canvas,
          ),
          builder: (context, child) {
            return Directionality(
              textDirection: s.direction,
              child: child ?? const SizedBox.shrink(),
            );
          },
          home: !session.initialized
              ? const Scaffold(
                  body: Center(
                    child: CircularProgressIndicator(color: AppColors.navy),
                  ),
                )
              : session.isAuthenticated
                  ? MainShell(session: session)
                  : AuthScreen(session: session),
        );
      },
    );
  }
}

class MainShell extends StatefulWidget {
  final AppSession session;
  const MainShell({super.key, required this.session});

  @override
  State<MainShell> createState() => _MainShellState();
}

class _MainShellState extends State<MainShell> {
  int _index = 0;

  @override
  Widget build(BuildContext context) {
    final s = AppStrings(widget.session.lang);
    final screens = [
      HomeTab(session: widget.session, onOpenMarket: () => setState(() => _index = 1)),
      MarketplaceTab(session: widget.session),
      EarnTeamTab(session: widget.session),
      WalletTab(session: widget.session),
      ProfileSupportTab(session: widget.session),
    ];

    return Scaffold(
      body: SafeArea(child: screens[_index]),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _index,
        backgroundColor: Colors.white,
        indicatorColor: AppColors.softIce,
        onDestinationSelected: (i) => setState(() => _index = i),
        destinations: [
          NavigationDestination(icon: const Icon(Icons.home_outlined), selectedIcon: const Icon(Icons.home), label: s.navHome),
          NavigationDestination(icon: const Icon(Icons.storefront_outlined), selectedIcon: const Icon(Icons.storefront), label: s.navMarket),
          NavigationDestination(icon: const Icon(Icons.groups_outlined), selectedIcon: const Icon(Icons.groups), label: s.navEarn),
          NavigationDestination(icon: const Icon(Icons.account_balance_wallet_outlined), selectedIcon: const Icon(Icons.account_balance_wallet), label: s.navWallet),
          NavigationDestination(icon: const Icon(Icons.person_outline), selectedIcon: const Icon(Icons.person), label: s.navProfile),
        ],
      ),
    );
  }
}
