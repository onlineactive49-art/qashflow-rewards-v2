import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import '../core/i18n.dart';
import '../core/session_store.dart';

class EarnTeamTab extends StatefulWidget {
  final AppSession session;
  const EarnTeamTab({super.key, required this.session});

  @override
  State<EarnTeamTab> createState() => _EarnTeamTabState();
}

class _EarnTeamTabState extends State<EarnTeamTab> with SingleTickerProviderStateMixin {
  late final TabController _tabs;
  Map<String, dynamic>? _refSummary;
  Map<String, dynamic>? _refTree;
  List<Map<String, dynamic>> _cpaOffers = [];
  bool _cpaEnabledInCountry = true;
  bool _loading = true;
  int _selectedLevel = 1;

  @override
  void initState() {
    super.initState();
    _tabs = TabController(length: 2, vsync: this);
    _load();
  }

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final res = await Future.wait([
        widget.session.api.request('/referrals/summary', auth: true),
        widget.session.api.request('/referrals/tree', auth: true),
        widget.session.api.request('/cpa/offers', auth: true),
      ]);
      if (!mounted) return;
      final cpaMap = res[2] as Map<String, dynamic>? ?? {};
      setState(() {
        _refSummary = res[0] as Map<String, dynamic>?;
        _refTree = res[1] as Map<String, dynamic>?;
        _cpaEnabledInCountry = cpaMap['cpaEnabledInCountry'] != false;
        _cpaOffers = List<Map<String, dynamic>>.from(cpaMap['offers'] as List? ?? []);
      });
    } catch (_) {
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = AppStrings(widget.session.lang);
    return Column(
      children: [
        Material(
          color: Colors.white,
          child: TabBar(
            controller: _tabs,
            labelColor: AppColors.navy,
            indicatorColor: AppColors.trustBlue,
            tabs: [
              Tab(text: s.tr('فريقي (3 مستويات)', 'Mon Équipe (3L)', 'My Team (3L)')),
              Tab(text: s.tr('مهام CPA', 'Missions CPA', 'CPA Offerwall')),
            ],
          ),
        ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : TabBarView(
                  controller: _tabs,
                  children: [_buildTeamView(), _buildCpaView()],
                ),
        ),
      ],
    );
  }

  Widget _buildTeamView() {
    final s = AppStrings(widget.session.lang);
    final levels = List<Map<String, dynamic>>.from(_refSummary?['levels'] as List? ?? []);
    final refCode = (_refSummary?['referralCode'] ?? '').toString();
    final nodesKey = 'level$_selectedLevel';
    final nodes = List<Map<String, dynamic>>.from(_refTree?[nodesKey] as List? ?? []);

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: const Color(0xFFECFDF5),
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: const Color(0xFFA7F3D0)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  s.tr(
                    'برنامج إحالة للمبيعات الحقيقية (3 مستويات)',
                    'Programme d’affiliation ventes vérifiées (3 niveaux)',
                    'Verified-Sales Affiliate Program (3 Levels)',
                  ),
                  style: const TextStyle(fontWeight: FontWeight.w800, color: AppColors.emerald, fontSize: 13),
                ),
                const SizedBox(height: 4),
                Text(
                  s.complianceBanner,
                  style: const TextStyle(fontSize: 11, color: Colors.black87),
                ),
                const SizedBox(height: 10),
                FilledButton.icon(
                  style: FilledButton.styleFrom(backgroundColor: AppColors.navy),
                  onPressed: () {
                    Clipboard.setData(ClipboardData(text: refCode));
                    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(refCode)));
                  },
                  icon: const Icon(Icons.copy, size: 16),
                  label: Text('${s.tr('نسخ كود الدعوة:', 'Copier code :', 'Copy Code:')} $refCode'),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: levels.map((lvl) {
              final lNum = (lvl['level'] as num?)?.toInt() ?? 1;
              final active = lNum == _selectedLevel;
              return Expanded(
                child: GestureDetector(
                  onTap: () => setState(() => _selectedLevel = lNum),
                  child: Container(
                    margin: const EdgeInsets.symmetric(horizontal: 3),
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: active ? AppColors.navy : Colors.white,
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: active ? AppColors.navy : const Color(0xFFE2E8F0)),
                    ),
                    child: Column(
                      children: [
                        Text(
                          'L$lNum (${lvl['ratePct']}%)',
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w800,
                            color: active ? AppColors.borderIce : AppColors.trustBlue,
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          '${lvl['membersCount'] ?? 0}',
                          style: TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.w800,
                            color: active ? Colors.white : AppColors.navy,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              );
            }).toList(),
          ),
          const SizedBox(height: 14),
          Text(
            '${s.tr('أعضاء المستوى', 'Membres Niveau', 'Level')} $_selectedLevel',
            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14, color: AppColors.navy),
          ),
          const SizedBox(height: 8),
          if (nodes.isEmpty)
            Text(
              s.tr('لا يوجد أعضاء في هذا المستوى بعد.', 'Aucun membre à ce niveau.', 'No members at this level yet.'),
              style: const TextStyle(fontSize: 12, color: Colors.black54),
            )
          else
            ...nodes.map(
              (n) => Card(
                color: Colors.white,
                elevation: 0,
                child: ListTile(
                  dense: true,
                  title: Text((n['displayName'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
                  subtitle: Text('${n['countryCode']} · Sales: ${n['verifiedSalesCount']}', style: const TextStyle(fontSize: 11)),
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _buildCpaView() {
    final s = AppStrings(widget.session.lang);
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          if (!_cpaEnabledInCountry)
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: const Color(0xFFFFFBEB),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: const Color(0xFFFDE68A)),
              ),
              child: Text(
                s.tr(
                  'عروض CPA معطلة حالياً في بلدك — يمكنك تحقيق دخل أعلى من تسويق المنتجات الملموسة والرقمية.',
                  'CPA désactivé dans votre pays.',
                  'CPA offers are currently disabled in your country.',
                ),
                style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: AppColors.amber),
              ),
            )
          else if (_cpaOffers.isEmpty)
            Center(
              child: Padding(
                padding: const EdgeInsets.all(32),
                child: Text(
                  s.tr('لا توجد عروض CPA نشطة لدولتك حالياً.', 'Aucune offre CPA active.', 'No active CPA offers right now.'),
                  style: const TextStyle(color: Colors.black54),
                ),
              ),
            )
          else
            ..._cpaOffers.map((o) {
              final title = widget.session.lang == 'ar' ? o['titleAr'] : o['titleEn'];
              return Card(
                color: Colors.white,
                elevation: 0,
                margin: const EdgeInsets.only(bottom: 10),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(16),
                  side: const BorderSide(color: Color(0xFFE2E8F0)),
                ),
                child: ListTile(
                  title: Text(title.toString(), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
                  subtitle: Text('${o['networkName']} · Hold ${o['holdDays']}d', style: const TextStyle(fontSize: 11)),
                  trailing: FilledButton(
                    style: FilledButton.styleFrom(backgroundColor: AppColors.emerald),
                    onPressed: () async {
                      try {
                        final res = await widget.session.api.request(
                          '/cpa/offers/${o['id']}/start',
                          method: 'POST',
                          auth: true,
                        ) as Map<String, dynamic>;
                        final url = (res['trackingUrl'] ?? '').toString();
                        await Clipboard.setData(ClipboardData(text: url));
                        if (!mounted) return;
                        ScaffoldMessenger.of(context).showSnackBar(
                          SnackBar(content: Text('${s.tr('تم نسخ رابط المهمة:', 'Lien copié :', 'Task URL copied:')} $url')),
                        );
                      } catch (e) {
                        if (mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
                        }
                      }
                    },
                    child: Text((o['userRewardFormatted'] ?? '').toString(), style: const TextStyle(fontSize: 12)),
                  ),
                ),
              );
            }),
        ],
      ),
    );
  }
}
