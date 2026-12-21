import 'package:material_ui/material_ui.dart';

class AppColors {
  static const navy = Color(0xFF0F2854);
  static const trustBlue = Color(0xFF1C4D8D);
  static const softIce = Color(0xFFEBF7FC);
  static const borderIce = Color(0xFFBDE8F5);
  static const canvas = Color(0xFFF8FAFC);
  static const emerald = Color(0xFF059669);
  static const amber = Color(0xFFD97706);
  static const crimson = Color(0xFFDC2626);
}

class AppStrings {
  final String lang;
  const AppStrings(this.lang);

  bool get isRtl => lang == 'ar';
  TextDirection get direction => isRtl ? TextDirection.rtl : TextDirection.ltr;

  String tr(String ar, String fr, String en) {
    if (lang == 'fr') return fr;
    if (lang == 'en') return en;
    return ar;
  }

  String get brand => 'QashFlow Rewards';
  String get tagline => tr(
    'منصة التجارة بالعمولة والمكافآت',
    'E-Commerce & Affiliation',
    'Social Commerce & Affiliate Platform',
  );
  String get complianceBanner => tr(
    'العمولات تُحتسب حصراً على المبيعات والتحويلات المؤهلة عبر دفتر محاسبي مزدوج — صفر عمولات على التسجيل أو الإيداع.',
    'Commissions uniquement sur ventes réelles vérifiées via grand livre en partie double.',
    'Commissions strictly earned from verified sales & conversions via Double-Entry Ledger.',
  );

  // Navigation Tabs
  String get navHome => tr('الرئيسية', 'Accueil', 'Home');
  String get navMarket => tr('المتجر', 'Marché', 'Market');
  String get navEarn => tr('الفريق وCPA', 'Équipe & CPA', 'Team & CPA');
  String get navWallet => tr('المحفظة', 'Portefeuille', 'Wallet');
  String get navProfile => tr('حسابي', 'Profil', 'Profile');

  // Auth
  String get login => tr('تسجيل الدخول', 'Connexion', 'Sign In');
  String get register => tr('إنشاء حساب مسوّق', 'Créer un compte', 'Create Account');
  String get logout => tr('تسجيل الخروج', 'Déconnexion', 'Sign Out');
  String get fullName => tr('الاسم الكامل', 'Nom complet', 'Full Name');
  String get email => tr('البريد الإلكتروني', 'E-mail', 'Email Address');
  String get password => tr('كلمة المرور (8+ أحرف)', 'Mot de passe (8+)', 'Password (8+ chars)');
  String get refCodeOpt => tr('كود الداعي (اختياري)', 'Code parrain (opt.)', 'Sponsor Code (optional)');

  // Wallet buckets
  String get available => tr('الرصيد المتاح', 'Disponible', 'Available');
  String get pending => tr('الأرباح المعلقة', 'En attente', 'Pending');
  String get reversed => tr('العمولات المعكوسة', 'Annulées', 'Reversed');
  String get points => tr('النقاط', 'Points', 'Points');
}

String formatUsdMinor(
  int usdMinor, {
  required String currencyCode,
  required String symbolAr,
  required String symbolLatin,
  required int decimals,
  required double ratePerUsd,
  required String lang,
}) {
  final major = (usdMinor / 100.0) * (ratePerUsd <= 0 ? 1.0 : ratePerUsd);
  final dec = decimals.clamp(0, 4);
  final numStr = major.toStringAsFixed(dec);
  final sym = lang == 'ar' ? symbolAr : symbolLatin;
  return lang == 'ar' ? '$numStr $sym' : '$sym $numStr';
}
