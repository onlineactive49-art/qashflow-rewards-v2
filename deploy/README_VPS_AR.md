# دليل النشر السريع على خادم VPS (Docker Compose + Cloudflare Full Strict SSL)

يوفّر هذا الدليل الخطوات الكاملة والمُختبرة فعلياً لتشغيل منصة **QashFlow Rewards V2.0** بالكامل على أي خادم Ubuntu 22.04 أو 24.04 VPS (مثل Hetzner أو DigitalOcean أو Contabo أو OVH) بحد أدنى **2 vCPU / 2–4 GB RAM**.

---

## الخطوة 1: تهيئة خادم الـ VPS لأول مرة

بعد رفع مجلد المشروع `qashflow-v2` إلى الخادم (مثلاً في `/opt/qashflow-v2`) والدخول عبر SSH:

```bash
cd /opt/qashflow-v2
sudo bash deploy/vps-bootstrap.sh
```

يقوم هذا السكربت تلقائياً بـ:
- تثبيت **Docker Engine** و**Docker Compose v2**.
- تفعيل جدار الحماية **UFW** والسماح فقط بالمنافذ `22` (SSH) و`80` (HTTP) و`443` (HTTPS).
- تفعيل حماية **Fail2ban** ضد هجمات التخمين على SSH.
- إنشاء ملف **Swap 2GB** تلقائياً إذا كانت الذاكرة أقل من 4GB.

---

## الخطوة 2: توليد ملف البيئة والأسرار المشفّرة (`.env.production`)

```bash
bash deploy/setup-env.sh
```

أو بوضع غير تفاعلي مباشر:
```bash
bash deploy/setup-env.sh \
  --non-interactive \
  --domain app.yourdomain.com \
  --admin-email admin@yourdomain.com \
  --country TN
```

- يولّد عشوائياً عبر `openssl` مفاتيح مستقلة لـ `JWT_ACCESS_SECRET` و`JWT_REFRESH_SECRET` ومفتاح التشفير `SECRETS_ENCRYPTION_KEY` (64 محرف Hex) وكلمات مرور قوية لـ PostgreSQL وRedis وحساب Super Admin الأولي.
- يغلق صلاحيات الملف على `chmod 600`.
- **مهم**: انسخ `ADMIN_BOOTSTRAP_PASSWORD` من `.env.production` إلى مدير كلمات مرور آمن، واحذفه من الملف بعد إتمام التشغيل الأول.

---

## الخطوة 3: إعداد Cloudflare DNS وFull (Strict) SSL (مُوصى به)

1. في لوحة **Cloudflare** للنطاق الخاص بك:
   - أنشئ سجل `A` للنطاق الفرعي (مثل `app`) يشير إلى عنوان **IP** الخاص بخادم الـ VPS مع تفعيل السحابة البرتقالية (**Proxied**).
   - من **SSL/TLS → Overview**: اختر الوضع **Full (strict)**.
   - من **SSL/TLS → Origin Server → Create Certificate**: أنشئ شهادة Origin Certificate (صالحة لـ 15 سنة).
   - من **Rules / Network**: تأكد أن ترويسة **IP Geolocation** (`CF-IPCountry`) مفعّلة (مفعّلة افتراضياً في Cloudflare) لاكتشاف بلد المستخدم وعملته تلقائياً دون Google Maps.
2. على الخادم، احفظ الشهادة والمفتاح الخاص داخل `infra/certs/`:
   ```bash
   nano infra/certs/origin.pem   # الصق Origin Certificate
   nano infra/certs/origin.key   # الصق Private Key
   chmod 600 infra/certs/origin.key
   ```
   > **ملاحظة**: إذا لم تضع الشهادة بعد، سيعمل `deploy.sh` تلقائياً على منفذ `80` (`qashflow.conf`)، وبمجرد وضع `origin.pem` و`origin.key` وإعادة تشغيل `deploy.sh` يتحول تلقائياً إلى HTTPS مع إعادة توجيه `301` وإعدادات `qashflow-ssl.conf`!

---

## الخطوة 4: الإطلاق الشامل بأمر واحد

```bash
bash deploy/deploy.sh
```

يقوم `deploy.sh` تلقائياً بـ:
1. التحقق من خلوّ `.env.production` من القيم الافتراضية.
2. اختيار إعداد Nginx المناسب (`qashflow-ssl.conf` أو `qashflow.conf`) مع استعادة IP الحقيقي للزائر من Cloudflare (`CF-Connecting-IP`).
3. بناء الحاويات الإنتاجية (`qashflow-v2-api` و`qashflow-v2-web`) وتشغيل PostgreSQL 16 وRedis 7.
4. تنفيذ هجرات قاعدة البيانات (`migrate.js`) والبذور الأساسية (`seed.js`: 16 دولة، 15 عملة، 6 أدوار RBAC، حسابات الدفتر النظامية، كتالوج البداية، مزودو الدفع).
5. **تفعيل حساب Super Admin الأولي تلقائياً** عبر الشبكة الداخلية لإغلاق نافذة السباق قبل وصول أي زائر.
6. التحقق من جاهزية `/api/v1/health/ready` وتشغيل مدقق ميزان المراجعة الكلي (`verify-trial-balance.mjs`).

---

## الخطوة 5: تفعيل النسخ الاحتياطي اليومي والتدقيق المحاسبي الساعي

```bash
bash deploy/install-cron.sh
```

يجدول مهمتين تلقائيتين:
- **كل ساعة**: فحص توازن الدفتر المزدوج (`verify-trial-balance.mjs`) وتسجيل النتيجة في `backups/logs/ledger-audit.log`.
- **يومياً الساعة 03:00 UTC**: نسخ احتياطي مضغوط لقاعدة PostgreSQL (`deploy/backup-postgres.sh`) داخل `backups/postgres/` مع احتفاظ تلقائي لمدة 14 يوماً.

---

## الخطوة 6 (اختيارية): استضافة ملف Android APK للتجربة المغلقة

لبناء نسخة أندرويد مرتبطة بنطاقك الإنتاجي مباشرة:
```bash
cd apps/mobile
flutter build apk --release --split-per-abi --dart-define=API_BASE_URL=https://app.yourdomain.com/api/v1
cp build/app/outputs/flutter-apk/app-arm64-v8a-release.apk ../../infra/downloads/qashflow-v2-arm64.apk
```
سيصبح ملف التحميل المباشر متاحاً فوراً على:
`https://app.yourdomain.com/downloads/qashflow-v2-arm64.apk`

---

## أوامر الصيانة اليومية

```bash
# متابعة السجلات الحية
docker compose -f docker-compose.prod.yml --env-file .env.production logs -f api web nginx

# تحديث الكود وإعادة النشر بدون فقدان البيانات (Volumes محفوظة)
git pull && bash deploy/deploy.sh

# نسخ احتياطي فوري يدوي
bash deploy/backup-postgres.sh

# استعادة نسخة احتياطية
gunzip -c backups/postgres/qashflow_v2_YYYYMMDD_HHMMSSZ.sql.gz \
  | docker compose -f docker-compose.prod.yml --env-file .env.production exec -T postgres \
    psql -U qashflow_prod -d qashflow_v2_prod
```
