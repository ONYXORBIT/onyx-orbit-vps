# Onyx Orbit v0.8.0

## تثبيت جديد (Ubuntu 24.04، كـ root، والدومين موجه للسيرفر)
    unzip onyx-orbit-v0.8.0.zip && sudo bash vps/install.sh

## تحديث
من Settings في لوحة الأدمن (Update panel)، أو من التيرمنال:

    unzip onyx-orbit-v0.8.0.zip -d onyx-new && sudo bash onyx-new/vps/update.sh

## نسيت الباسورد أو ضاع موبايل الـ 2FA
    cd /opt/onyx-orbit && sudo node make-user.js

## التشغيل محلياً والاختبار
    docker build -t orbit-tools tools && node make-user.js && npm start
    sudo npm test      # محتاج Docker وصورتين node:22-alpine و orbit-tools

## لسه مش معمول
سيرفرات الـ Nodes: رفع وتنزيل الملفات، metrics، schedules، databases، SFTP، subusers، والنقل بين الـ Nodes.

## حدود مهمة
- بورتات Docker بتتخطى ufw.
- خد نسخة من فولدر data بره السيرفر.
- اللي عنده صلاحية users يقدر يغير باسورد المستخدمين العاديين.
