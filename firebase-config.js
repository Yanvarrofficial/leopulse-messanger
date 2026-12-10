/* Настройки Leopulse для вашего проекта Firebase.
   1) Firebase Console → ⚙ Project settings → General → Your apps → Web app → SDK setup and configuration → Config.
      Скопируйте значения в блок firebase ниже.
   2) В ownerEmail впишите свою почту Google — этот аккаунт станет владельцем (админ-панель).
      Ту же почту впишите в файл firestore.rules (строка OWNER_EMAIL). */
window.LEO_CONFIG = {
  firebase: {
    apiKey: "AIzaSyCKogbG05pE8sA7xPc2A-DwaS-ryszkF9g",
    authDomain: "leopulse-75cc8.firebaseapp.com",
    projectId: "leopulse-75cc8",
    storageBucket: "leopulse-75cc8.firebasestorage.app",
    messagingSenderId: "1096430261539",
    appId: "1:1096430261539:web:9c101daa84acac0b156896"
  },
  ownerEmail: "yanvarryt@gmail.com",

  // false — фото, видео и голосовые хранятся прямо в Firestore (бесплатно, без карты, файл до 15 МБ).
  // true  — в Cloud Storage (нужен тариф Blaze с картой; файлы до 32 МБ, быстрее). Тогда задеплойте и storage.rules.
  useStorage: false,

  // Для звонков между разными сетями (мобильный интернет ↔ Wi-Fi) может понадобиться TURN-сервер.
  // Пример: [{urls:"stun:stun.l.google.com:19302"},{urls:"turn:ВАШ_TURN:3478",username:"user",credential:"pass"}]
  iceServers: null,

  // Лео ИИ: адрес вашего Cloudflare Worker (см. leo-ai-worker.js). Пусто — ИИ выключен.
  aiUrl: "https://leo-ai.bogdik990.workers.dev",

  // Push-уведомления: Firebase → Project settings → Cloud Messaging → Web Push certificates → Generate key pair.
  // Скопируйте «Key pair» (длинная строка) сюда.
  vapidKey: "BLNuVAT7pu117w8oywD-klMMqTol1u5OOL6O3Sw70W6Cq4owcDd5DE3DAjViwe9qaiOAoElMFPaC2bKR8MX22-g"
};
