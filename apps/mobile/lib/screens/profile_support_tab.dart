import 'package:material_ui/material_ui.dart';
import '../core/i18n.dart';
import '../core/session_store.dart';

class ProfileSupportTab extends StatefulWidget {
  final AppSession session;
  const ProfileSupportTab({super.key, required this.session});

  @override
  State<ProfileSupportTab> createState() => _ProfileSupportTabState();
}

class _ProfileSupportTabState extends State<ProfileSupportTab> {
  final _nameCtrl = TextEditingController();
  final _subjectCtrl = TextEditingController();
  final _msgCtrl = TextEditingController();
  String _country = 'TN';
  String _currency = 'TND';
  bool _saving = false;
  List<Map<String, dynamic>> _tickets = [];

  @override
  void initState() {
    super.initState();
    _syncFromSession();
    _loadTickets();
  }

  void _syncFromSession() {
    final p = widget.session.profile;
    _nameCtrl.text = (p['fullName'] ?? '').toString();
    _country = (p['countryCode'] ?? 'TN').toString();
    _currency = (p['preferredCurrencyCode'] ?? 'TND').toString();
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _subjectCtrl.dispose();
    _msgCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadTickets() async {
    try {
      final list = await widget.session.api.request('/support/tickets', auth: true);
      if (mounted) {
        setState(() => _tickets = List<Map<String, dynamic>>.from(list as List? ?? []));
      }
    } catch (_) {}
  }

  Future<void> _saveProfile() async {
    setState(() => _saving = true);
    try {
      await widget.session.api.request(
        '/me/profile',
        method: 'PATCH',
        auth: true,
        body: {
          'fullName': _nameCtrl.text.trim(),
          'languageCode': widget.session.lang,
          'countryCode': _country,
          'preferredCurrencyCode': _currency,
        },
      );
      await widget.session.refreshHome();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            AppStrings(widget.session.lang).tr('تم حفظ إعدادات الحساب والعملة', 'Profil mis à jour', 'Profile & currency updated'),
          ),
        ),
      );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _submitTicket() async {
    if (_subjectCtrl.text.trim().length < 3 || _msgCtrl.text.trim().length < 5) return;
    try {
      await widget.session.api.request(
        '/support/tickets',
        method: 'POST',
        auth: true,
        body: {
          'category': 'payout',
          'subject': _subjectCtrl.text.trim(),
          'message': _msgCtrl.text.trim(),
        },
      );
      _subjectCtrl.clear();
      _msgCtrl.clear();
      await _loadTickets();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            AppStrings(widget.session.lang).tr('تم إرسال تذكرة الدعم بنجاح', 'Ticket envoyé', 'Support ticket submitted'),
          ),
        ),
      );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = AppStrings(widget.session.lang);
    final countries = widget.session.countries;
    final currencies = widget.session.currencies;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(
          color: Colors.white,
          elevation: 0,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(20),
            side: const BorderSide(color: Color(0xFFE2E8F0)),
          ),
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  s.tr('الملف الشخصي والعملة واللغة', 'Profil, Devise & Langue', 'Profile, Currency & Language'),
                  style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: AppColors.navy),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _nameCtrl,
                  decoration: InputDecoration(labelText: s.fullName, border: const OutlineInputBorder()),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  key: ValueKey('lang_${widget.session.lang}'),
                  isExpanded: true,
                  initialValue: widget.session.lang,
                  decoration: InputDecoration(
                    labelText: s.tr('اللغة', 'Langue', 'Language'),
                    border: const OutlineInputBorder(),
                  ),
                  items: const [
                    DropdownMenuItem(value: 'ar', child: Text('العربية (RTL)', overflow: TextOverflow.ellipsis)),
                    DropdownMenuItem(value: 'fr', child: Text('Français (LTR)', overflow: TextOverflow.ellipsis)),
                    DropdownMenuItem(value: 'en', child: Text('English (LTR)', overflow: TextOverflow.ellipsis)),
                  ],
                  onChanged: (v) {
                    if (v != null) widget.session.setLanguage(v);
                  },
                ),
                if (countries.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  DropdownButtonFormField<String>(
                    key: ValueKey('ctry_${widget.session.lang}_$_country'),
                    isExpanded: true,
                    initialValue: countries.any((c) => c['code'] == _country) ? _country : countries.first['code'].toString(),
                    decoration: InputDecoration(
                      labelText: s.tr('الدولة', 'Pays', 'Country'),
                      border: const OutlineInputBorder(),
                    ),
                    items: countries
                        .map((c) => DropdownMenuItem<String>(
                              value: c['code'].toString(),
                              child: Text(
                                '${widget.session.lang == 'ar' ? c['nameAr'] : c['nameEn']} (${c['code']})',
                                overflow: TextOverflow.ellipsis,
                              ),
                            ))
                        .toList(),
                    onChanged: (v) {
                      if (v == null) return;
                      final match = countries.firstWhere((c) => c['code'] == v, orElse: () => {});
                      setState(() {
                        _country = v;
                        if (match['defaultCurrencyCode'] != null) {
                          _currency = match['defaultCurrencyCode'].toString();
                        }
                      });
                    },
                  ),
                ],
                if (currencies.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  DropdownButtonFormField<String>(
                    key: ValueKey('curr_${widget.session.lang}_$_currency'),
                    isExpanded: true,
                    initialValue: currencies.any((c) => c['code'] == _currency) ? _currency : currencies.first['code'].toString(),
                    decoration: InputDecoration(
                      labelText: s.tr('العملة', 'Devise', 'Currency'),
                      border: const OutlineInputBorder(),
                    ),
                    items: currencies
                        .map((c) => DropdownMenuItem<String>(
                              value: c['code'].toString(),
                              child: Text(
                                '${c['code']} — ${widget.session.lang == 'ar' ? c['nameAr'] : c['nameEn']}',
                                overflow: TextOverflow.ellipsis,
                              ),
                            ))
                        .toList(),
                    onChanged: (v) {
                      if (v != null) setState(() => _currency = v);
                    },
                  ),
                ],
                const SizedBox(height: 14),
                FilledButton(
                  style: FilledButton.styleFrom(backgroundColor: AppColors.trustBlue),
                  onPressed: _saving ? null : _saveProfile,
                  child: Text(_saving ? '...' : s.tr('حفظ التغييرات', 'Enregistrer', 'Save Preferences')),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 16),
        Card(
          color: Colors.white,
          elevation: 0,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(20),
            side: const BorderSide(color: Color(0xFFE2E8F0)),
          ),
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  s.tr('مركز الدعم الفني', 'Centre de Support', 'Support Center'),
                  style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: AppColors.navy),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _subjectCtrl,
                  decoration: InputDecoration(
                    labelText: s.tr('عنوان التذكرة', 'Objet', 'Subject'),
                    border: const OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _msgCtrl,
                  maxLines: 3,
                  decoration: InputDecoration(
                    labelText: s.tr('الرسالة', 'Message', 'Message'),
                    border: const OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 12),
                FilledButton(
                  style: FilledButton.styleFrom(backgroundColor: AppColors.navy),
                  onPressed: _submitTicket,
                  child: Text(s.tr('إرسال للدعم', 'Envoyer', 'Send Ticket')),
                ),
                if (_tickets.isNotEmpty) ...[
                  const Divider(height: 24),
                  ..._tickets.map(
                    (tk) => ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: Text('${tk['ticketNumber']} · ${tk['subject']}', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 12)),
                      subtitle: Text(
                        (tk['adminReply'] ?? tk['status']).toString(),
                        style: const TextStyle(fontSize: 11),
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 16),
        OutlinedButton.icon(
          style: OutlinedButton.styleFrom(
            foregroundColor: AppColors.crimson,
            side: const BorderSide(color: AppColors.crimson),
            padding: const EdgeInsets.symmetric(vertical: 14),
          ),
          onPressed: widget.session.logout,
          icon: const Icon(Icons.logout),
          label: Text(s.logout, style: const TextStyle(fontWeight: FontWeight.bold)),
        ),
      ],
    );
  }
}
