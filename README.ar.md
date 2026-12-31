<div align="center">

<a href="README.md"><img src="https://img.shields.io/badge/English-lightgrey?style=for-the-badge" alt="English"></a> <a href="README.ar.md"><img src="https://img.shields.io/badge/%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-blue?style=for-the-badge" alt="العربية"></a>

<img src="public/logo.png" width="96" alt="Onyx Orbit">

# Onyx Orbit (VPS)

لوحة تحكم للسيرفرات والبوتات، كل سيرفر معزول في Docker.

<p>
<img src="https://img.shields.io/badge/release-v0.6.0-blue?style=for-the-badge&logo=github" alt="release">
</p>

<p>
<img src="https://img.shields.io/badge/Node.js-%3E%3D18.15-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js">
<img src="https://img.shields.io/badge/JavaScript-ES2022-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black" alt="JavaScript">
<img src="https://img.shields.io/badge/Docker-isolated-2496ED?style=for-the-badge&logo=docker&logoColor=white" alt="Docker">
<img src="https://img.shields.io/badge/Caddy-HTTPS-1F88C0?style=for-the-badge&logo=caddy&logoColor=white" alt="Caddy">
<img src="https://img.shields.io/badge/Ubuntu-24.04-E95420?style=for-the-badge&logo=ubuntu&logoColor=white" alt="Ubuntu">
</p>

<img src="docs/dashboard.png" width="800" alt="Dashboard">

</div>

<div dir="rtl">

## المتطلبات

- Ubuntu 24.04 وصلاحية root
- دومين موجه لـ IP السيرفر
- البورتين 80 و 443 مفتوحين

## التثبيت

```bash
git clone https://github.com/ONYXORBIT/onyx-orbit-vps.git
cd onyx-orbit-vps
sudo bash install.sh
```

السكربت هيسألك على الدومين، وينزّل Docker و Node.js و Caddy، ويخليك تعمل حساب الأدمن. بعدها افتح `https://your-domain`.

> `install.sh` بيستبدل `/etc/caddy/Caddyfile` (وبيسيب نسخة `Caddyfile.before-orbit`). لو عندك مواقع تانية على نفس السيرفر راجعه.

### التحديث

```bash
git clone https://github.com/ONYXORBIT/onyx-orbit-vps.git onyx-new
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

</div>
