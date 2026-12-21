import 'package:material_ui/material_ui.dart';
import '../core/i18n.dart';
import '../core/session_store.dart';

class AuthScreen extends StatefulWidget {
  final AppSession session;
  const AuthScreen({super.key, required this.session});

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  bool _isRegister = true;
  bool _busy = false;
  String? _error;

  final _nameCtrl = TextEditingController();
  final _emailCtrl = TextEditingController();
  final _passCtrl = TextEditingController();
  final _refCtrl = TextEditingController();

  @override
  void dispose() {
    _nameCtrl.dispose();
    _emailCtrl.dispose();
    _passCtrl.dispose();
    _refCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (_isRegister) {
        await widget.session.register(
          fullName: _nameCtrl.text,
          email: _emailCtrl.text,
          password: _passCtrl.text,
          countryCode: widget.session.detectedCountry,
          referralCode: _refCtrl.text,
        );
      } else {
        await widget.session.login(
          email: _emailCtrl.text,
          password: _passCtrl.text,
        );
      }
    } catch (e) {
      if (mounted) {
        setState(() => _error = e.toString());
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _editServerDialog() async {
    final ctrl = TextEditingController(text: widget.session.api.baseUrl);
    final saved = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('API Server URL'),
        content: TextField(
          controller: ctrl,
          textDirection: TextDirection.ltr,
          decoration: const InputDecoration(
            hintText: 'https://api.qashflow.app/api/v1',
            border: OutlineInputBorder(),
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, ctrl.text), child: const Text('Save')),
        ],
      ),
    );
    ctrl.dispose();
    if (saved != null && saved.trim().isNotEmpty) {
      await widget.session.setApiBaseUrl(saved);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = AppStrings(widget.session.lang);
    final countries = widget.session.countries;
    final selectedCountry = countries.any((c) => c['code'] == widget.session.detectedCountry)
        ? widget.session.detectedCountry
        : (countries.isNotEmpty ? countries.first['code'].toString() : 'TN');

    return Scaffold(
      backgroundColor: AppColors.canvas,
      appBar: AppBar(
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        title: Row(
          children: [
            Container(
              width: 34,
              height: 34,
              decoration: BoxDecoration(
                color: AppColors.navy,
                borderRadius: BorderRadius.circular(10),
              ),
              alignment: Alignment.center,
              child: const Text(
                'Q',
                style: TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 18),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                s.brand,
                style: const TextStyle(color: AppColors.navy, fontWeight: FontWeight.w800, fontSize: 16),
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
        ),
        actions: [
          IconButton(
            tooltip: 'API Endpoint',
            icon: const Icon(Icons.dns_outlined, color: AppColors.trustBlue),
            onPressed: _editServerDialog,
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 8),
            child: ActionChip(
              backgroundColor: AppColors.trustBlue,
              label: Text(
                widget.session.lang.toUpperCase(),
                style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 12),
              ),
              onPressed: () {
                final next = widget.session.lang == 'ar'
                    ? 'fr'
                    : widget.session.lang == 'fr'
                        ? 'en'
                        : 'ar';
                widget.session.setLanguage(next);
              },
            ),
          ),
        ],
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Container(
              padding: const EdgeInsets.all(20),
              decoration: BoxDecoration(
                color: AppColors.navy,
                borderRadius: BorderRadius.circular(24),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(20),
                    ),
                    child: const Text(
                      'QashFlow V2.0 · Android',
                      style: TextStyle(color: AppColors.borderIce, fontSize: 11, fontWeight: FontWeight.bold),
                    ),
                  ),
                  const SizedBox(height: 12),
                  Text(
                    s.tagline,
                    style: const TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.w800),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    s.complianceBanner,
                    style: TextStyle(color: AppColors.borderIce.withValues(alpha: 0.9), fontSize: 12, height: 1.5),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 16),
            Card(
              color: Colors.white,
              elevation: 0,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(24),
                side: const BorderSide(color: Color(0xFFE2E8F0)),
              ),
              child: Padding(
                padding: const EdgeInsets.all(20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    SegmentedButton<bool>(
                      segments: [
                        ButtonSegment(value: true, label: Text(s.register)),
                        ButtonSegment(value: false, label: Text(s.login)),
                      ],
                      selected: {_isRegister},
                      onSelectionChanged: (v) => setState(() {
                        _isRegister = v.first;
                        _error = null;
                      }),
                    ),
                    const SizedBox(height: 16),
                    if (_error != null) ...[
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: const Color(0xFFFEF2F2),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(color: const Color(0xFFFECACA)),
                        ),
                        child: Text(
                          _error!,
                          style: const TextStyle(color: AppColors.crimson, fontSize: 12, fontWeight: FontWeight.bold),
                        ),
                      ),
                      const SizedBox(height: 12),
                    ],
                    if (_isRegister) ...[
                      TextField(
                        controller: _nameCtrl,
                        decoration: InputDecoration(labelText: s.fullName, border: const OutlineInputBorder()),
                      ),
                      const SizedBox(height: 12),
                    ],
                    TextField(
                      controller: _emailCtrl,
                      keyboardType: TextInputType.emailAddress,
                      textDirection: TextDirection.ltr,
                      decoration: InputDecoration(labelText: s.email, border: const OutlineInputBorder()),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: _passCtrl,
                      obscureText: true,
                      textDirection: TextDirection.ltr,
                      decoration: InputDecoration(labelText: s.password, border: const OutlineInputBorder()),
                    ),
                    if (_isRegister) ...[
                      const SizedBox(height: 12),
                      if (countries.isNotEmpty)
                        DropdownButtonFormField<String>(
                          key: ValueKey('auth_ctry_${widget.session.lang}_$selectedCountry'),
                          isExpanded: true,
                          initialValue: selectedCountry,
                          decoration: InputDecoration(
                            labelText: s.tr('الدولة والعملة', 'Pays & Devise', 'Country & Currency'),
                            border: const OutlineInputBorder(),
                          ),
                          items: countries.map((c) {
                            final name = widget.session.lang == 'ar'
                                ? c['nameAr']
                                : widget.session.lang == 'fr'
                                    ? c['nameFr']
                                    : c['nameEn'];
                            return DropdownMenuItem<String>(
                              value: c['code'].toString(),
                              child: Text('$name (${c['defaultCurrencyCode']})', overflow: TextOverflow.ellipsis),
                            );
                          }).toList(),
                          onChanged: (val) {
                            if (val != null) {
                              setState(() => widget.session.detectedCountry = val);
                            }
                          },
                        ),
                      const SizedBox(height: 12),
                      TextField(
                        controller: _refCtrl,
                        textDirection: TextDirection.ltr,
                        decoration: InputDecoration(
                          labelText: s.refCodeOpt,
                          hintText: 'QF...',
                          border: const OutlineInputBorder(),
                        ),
                      ),
                    ],
                    const SizedBox(height: 18),
                    FilledButton(
                      style: FilledButton.styleFrom(
                        backgroundColor: AppColors.trustBlue,
                        padding: const EdgeInsets.symmetric(vertical: 14),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                      ),
                      onPressed: _busy ? null : _submit,
                      child: _busy
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                            )
                          : Text(
                              _isRegister ? s.register : s.login,
                              style: const TextStyle(fontWeight: FontWeight.w800),
                            ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
