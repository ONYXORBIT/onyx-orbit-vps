<div align="center">

<img src="public/logo.png" width="96" alt="Onyx Orbit">

# Onyx Orbit (VPS)

لوحة تحكم للسيرفرات والبوتات، كل سيرفر معزول في Docker.

![version](https://img.shields.io/badge/version-0.6.0-blue) ![node](https://img.shields.io/badge/node-%3E%3D18.15-green)

<img src="docs/dashboard.png" width="800" alt="Dashboard">

</div>

## المتطلبات

- Ubuntu 24.04 وصلاحية root
- دومين موجه لـ IP السيرفر
- البورتين 80 و 443 مفتوحين

## التثبيت

```bash
git clone https://github.com/USERNAME/onyx-orbit-vps.git
cd onyx-orbit-vps
sudo bash install.sh
```

السكربت هيسألك على الدومين، وينزّل Docker و Node.js و Caddy، ويخليك تعمل حساب الأدمن. بعدها افتح `https://your-domain`.

> `install.sh` بيستبدل `/etc/caddy/Caddyfile` (وبيسيب نسخة `Caddyfile.before-orbit`). لو عندك مواقع تانية على نفس السيرفر راجعه.

### التحديث

```bash
git clone https://github.com/USERNAME/onyx-orbit-vps.git onyx-new
sudo bash onyx-new/update.sh
```

بيحفظ نسخة في `/opt/onyx-orbit-backups` ولو النسخة الجديدة ما قامتش بيرجع القديمة.

## أول استخدام

1. ادخل بحساب الأدمن اللي عملته.
2. فعّل 2FA من صفحة Security.
3. من `/admin` اعمل سيرفر جديد واختار القالب.
4. ارفع ملفاتك من Files، وبعدين دوس Start من Console.

## صور

### تسجيل الدخول
![تسجيل الدخول](docs/login.png)

### السيرفرات
![السيرفرات](docs/dashboard.png)

### الكونسول
![الكونسول](docs/console.png)

### مدير الملفات
![مدير الملفات](docs/files.png)

### لوحة الأدمن
![لوحة الأدمن](docs/admin.png)

## نسيت الباسورد أو ضاع موبايل الـ 2FA

`cd /opt/onyx-orbit && sudo node make-user.js`

## حدود مهمة

- مفيش حد لمساحة القرص لكل سيرفر.
- السيرفرات عندها إنترنت، فاقفل وصولها لـ `169.254.169.254`.
- بورتات Docker بتتخطى `ufw`.
- البيانات ملفات JSON، مناسبة لعدد صغير. خد نسخة من فولدر `data` بره السيرفر.
- صلاحية `users` بتسمح بتغيير باسورد المستخدمين العاديين.

## الاختبارات

```bash
docker build -t orbit-tools tools && docker pull node:22-alpine
sudo npm test
```

## المساعدة والدعم

- لقيت مشكلة أو عندك اقتراح؟ افتح [Issue](../../issues).
- عجبك المشروع؟ اضغط ⭐ فوق.
